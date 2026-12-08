//! Reading web pages for sources: HTTP fetcher and content checks.

use std::io::Read;
use std::time::Duration;

use thiserror::Error;

use crate::html::html_to_text;
use crate::pdf::pdf_to_text;

const MB: usize = 1024 * 1024;
const PDF_MAGIC: &[u8] = b"%PDF-";
const MIN_TEXT_LENGTH: usize = 100;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum PageError {
    #[error("cannot read {url}: {why}; pick another source")]
    Refused { url: String, why: String },
}

#[derive(Debug, Clone)]
pub enum PageBody {
    Text(String),
    Pdf(Vec<u8>),
}

#[derive(Debug, Clone)]
pub struct FetchedPage {
    pub status: u16,
    pub content_type: String,
    pub body: PageBody,
}

#[derive(Debug, Clone, Copy)]
pub struct FetchLimits {
    pub timeout_ms: u64,
    pub max_bytes: usize,
    pub max_pdf_bytes: usize,
}

pub const DEFAULT_FETCH_LIMITS: FetchLimits = FetchLimits {
    timeout_ms: 15_000,
    max_bytes: 5 * MB,
    max_pdf_bytes: 25 * MB,
};

fn format_size(bytes: usize) -> String {
    if bytes.is_multiple_of(MB) {
        format!("{} MB", bytes / MB)
    } else {
        format!("{bytes} bytes")
    }
}

fn check_limit(len: usize, limit: usize) -> Result<(), String> {
    if len > limit {
        Err(format!("page is larger than {}", format_size(limit)))
    } else {
        Ok(())
    }
}

fn decode_text_body(bytes: &[u8], content_type: &str) -> String {
    let lower = content_type.to_ascii_lowercase();
    if lower.contains("iso-8859-1") || lower.contains("latin1") || lower.contains("latin-1") {
        return bytes.iter().map(|&b| char::from(b)).collect();
    }
    String::from_utf8_lossy(bytes).into_owned()
}
fn media_type(content_type: &str) -> String {
    content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
}

fn is_pdf(content_type: &str, start: &[u8]) -> bool {
    media_type(content_type) == "application/pdf" || start.starts_with(PDF_MAGIC)
}

/// Fetches `url` over HTTP, following redirects and enforcing size/timeout limits.
pub fn http_fetch(url: &str, limits: FetchLimits) -> Result<FetchedPage, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_millis(limits.timeout_ms))
        .build();
    let user_agent = concat!("learn-anything/", env!("CARGO_PKG_VERSION"));
    let response = match agent.get(url).set("User-Agent", user_agent).call() {
        Ok(resp) => resp,
        Err(ureq::Error::Status(status, resp)) => {
            let content_type = resp.header("content-type").unwrap_or("").to_string();
            return Ok(FetchedPage {
                status,
                content_type,
                body: PageBody::Text(String::new()),
            });
        }
        Err(ureq::Error::Transport(t)) => {
            if t.kind() == ureq::ErrorKind::Io && t.to_string().to_ascii_lowercase().contains("timed out") {
                return Err(format!("no answer within {} s", limits.timeout_ms / 1000));
            }
            return Err(t.to_string());
        }
    };

    let status = response.status();
    let content_type = response.header("content-type").unwrap_or("").to_string();
    let content_length = response
        .header("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);

    let mut pdf_detected: Option<bool> = None;
    let mut reader = response.into_reader();
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];

    loop {
        let n = reader.read(&mut chunk).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        if pdf_detected.is_none() && buf.len() >= PDF_MAGIC.len() {
            let is_pdf_body = is_pdf(&content_type, &buf);
            pdf_detected = Some(is_pdf_body);
            let limit = if is_pdf_body {
                limits.max_pdf_bytes
            } else {
                limits.max_bytes
            };
            check_limit(content_length, limit)?;
        }
        let limit = match pdf_detected {
            Some(true) => limits.max_pdf_bytes,
            Some(false) => limits.max_bytes,
            None => limits.max_pdf_bytes.max(limits.max_bytes),
        };
        check_limit(buf.len(), limit)?;
    }

    let is_pdf_body = pdf_detected.unwrap_or_else(|| is_pdf(&content_type, &buf));
    let limit = if is_pdf_body {
        limits.max_pdf_bytes
    } else {
        limits.max_bytes
    };
    check_limit(buf.len(), limit)?;

    if is_pdf_body {
        Ok(FetchedPage {
            status,
            content_type,
            body: PageBody::Pdf(buf),
        })
    } else {
        Ok(FetchedPage {
            status,
            content_type: content_type.clone(),
            body: PageBody::Text(decode_text_body(&buf, &content_type)),
        })
    }
}

/// Fetches `url` and returns its plain text, or refuses with a `PageError` naming why.
pub fn read_page<F>(fetch: F, url: &str) -> Result<String, PageError>
where
    F: FnOnce(&str) -> Result<FetchedPage, String>,
{
    let refuse = |why: String| PageError::Refused {
        url: url.to_string(),
        why,
    };
    let page = fetch(url).map_err(refuse)?;
    if page.status >= 400 {
        return Err(refuse(format!("HTTP {}", page.status)));
    }
    match page.body {
        PageBody::Pdf(bytes) => {
            let extracted = pdf_to_text(&bytes)
                .map_err(|e| refuse(format!("cannot parse the PDF ({e})")))?;
            if extracted.text_length < MIN_TEXT_LENGTH {
                return Err(refuse(
                    "no readable text (the PDF may be scanned images)".to_string(),
                ));
            }
            Ok(extracted.text)
        }
        PageBody::Text(raw) => {
            let ty = media_type(&page.content_type);
            let is_html = ty == "text/html" || ty == "application/xhtml+xml";
            if !is_html && ty != "text/plain" {
                let label = if ty.is_empty() { "unknown" } else { &ty };
                return Err(refuse(format!(
                    "content type {label} is not HTML, plain text or PDF"
                )));
            }
            let text = if is_html {
                html_to_text(&raw)
            } else {
                raw.trim().to_string()
            };
            if text.chars().count() < MIN_TEXT_LENGTH {
                return Err(refuse(
                    "no readable text (the page may need JavaScript)".to_string(),
                ));
            }
            Ok(text)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_http_errors_and_short_pages_and_reads_valid_html() {
        let err = read_page(
            |_| {
                Ok(FetchedPage {
                    status: 404,
                    content_type: "text/html".into(),
                    body: PageBody::Text("not found".into()),
                })
            },
            "https://example.com/404",
        )
        .unwrap_err();
        assert!(err.to_string().contains("HTTP 404"));

        let short_err = read_page(
            |_| {
                Ok(FetchedPage {
                    status: 200,
                    content_type: "text/html".into(),
                    body: PageBody::Text("<p>Too short</p>".into()),
                })
            },
            "https://example.com/short",
        )
        .unwrap_err();
        assert!(short_err.to_string().contains("no readable text"));

        let long_body = format!("<p>{}</p>", "a ".repeat(80));
        let text = read_page(
            |_| {
                Ok(FetchedPage {
                    status: 200,
                    content_type: "text/html; charset=utf-8".into(),
                    body: PageBody::Text(long_body),
                })
            },
            "https://example.com/ok",
        )
        .unwrap();
        assert!(text.len() >= 100);
    }
}
