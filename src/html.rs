//! HTML to plain text for saved source pages: one line per block, no markup, entities decoded.

fn named_entity(name: &str) -> Option<&'static str> {
    match name {
        "amp" => Some("&"),
        "lt" => Some("<"),
        "gt" => Some(">"),
        "quot" => Some("\""),
        "apos" => Some("'"),
        "nbsp" | "thinsp" | "ensp" | "emsp" => Some(" "),
        "ndash" => Some("–"),
        "mdash" => Some("—"),
        "lsquo" => Some("‘"),
        "rsquo" => Some("’"),
        "sbquo" => Some("‚"),
        "ldquo" => Some("“"),
        "rdquo" => Some("”"),
        "bdquo" => Some("„"),
        "hellip" => Some("…"),
        "middot" => Some("·"),
        "bull" => Some("•"),
        "laquo" => Some("«"),
        "raquo" => Some("»"),
        "lsaquo" => Some("‹"),
        "rsaquo" => Some("›"),
        "copy" => Some("©"),
        "reg" => Some("®"),
        "trade" => Some("™"),
        "deg" => Some("°"),
        "plusmn" => Some("±"),
        "times" => Some("×"),
        "divide" => Some("÷"),
        "minus" => Some("−"),
        "le" => Some("≤"),
        "ge" => Some("≥"),
        "ne" => Some("≠"),
        "sect" => Some("§"),
        "para" => Some("¶"),
        "shy" | "zwj" | "zwnj" => Some(""),
        _ => None,
    }
}

fn decode_entity_inner(inner: &str) -> Option<String> {
    if let Some(rest) = inner.strip_prefix('#') {
        let code = if let Some(hex) = rest.strip_prefix('x').or_else(|| rest.strip_prefix('X')) {
            if hex.is_empty() || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
                return None;
            }
            u32::from_str_radix(hex, 16).ok()?
        } else {
            if rest.is_empty() || !rest.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            rest.parse::<u32>().ok()?
        };
        if code == 0 || code > 0x10_ffff {
            return None;
        }
        return char::from_u32(code).map(|c| c.to_string());
    }
    let mut chars = inner.chars();
    let first = chars.next()?;
    if !first.is_ascii_alphabetic() || !chars.all(|c| c.is_ascii_alphanumeric()) {
        return None;
    }
    if let Some(s) = named_entity(inner) {
        return Some(s.to_string());
    }
    named_entity(&inner.to_ascii_lowercase()).map(str::to_string)
}

/// Decodes numeric entities and the common named ones; unknown entities stay as written.
pub fn decode_entities(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while let Some(rel_amp) = text[i..].find('&') {
        let amp = i + rel_amp;
        out.push_str(&text[i..amp]);
        if let Some(rel_semi) = text[amp + 1..].find(';') {
            let semi = amp + 1 + rel_semi;
            let inner = &text[amp + 1..semi];
            if !inner.contains('&') && !inner.contains('<') {
                if let Some(decoded) = decode_entity_inner(inner) {
                    out.push_str(&decoded);
                    i = semi + 1;
                    continue;
                }
            }
        }
        out.push('&');
        i = amp + 1;
    }
    out.push_str(&text[i..]);
    out
}

const HIDDEN_TAGS: &[&str] = &[
    "head", "script", "style", "noscript", "template", "svg", "math", "iframe", "object",
    "canvas", "select", "button",
];

fn is_block_tag(tag_lower: &str) -> bool {
    matches!(
        tag_lower,
        "address"
            | "article"
            | "aside"
            | "blockquote"
            | "br"
            | "caption"
            | "dd"
            | "details"
            | "div"
            | "dl"
            | "dt"
            | "figcaption"
            | "figure"
            | "footer"
            | "form"
            | "h1"
            | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
            | "header"
            | "hr"
            | "li"
            | "main"
            | "nav"
            | "ol"
            | "p"
            | "pre"
            | "section"
            | "summary"
            | "table"
            | "td"
            | "th"
            | "tr"
            | "ul"
    )
}

fn find_ascii_ci(haystack: &str, needle: &str) -> Option<usize> {
    let h = haystack.as_bytes();
    let n = needle.as_bytes();
    if n.is_empty() || h.len() < n.len() {
        return None;
    }
    h.windows(n.len()).position(|w| w.eq_ignore_ascii_case(n))
}

fn push_collapsed_ws(out: &mut String, text: &str) {
    for ch in text.chars() {
        if ch.is_whitespace() {
            if !out.ends_with(' ') && !out.ends_with('\n') {
                out.push(' ');
            }
        } else {
            out.push(ch);
        }
    }
}

/// Plain text of an HTML page: one line per block, hidden content dropped, entities decoded.
pub fn html_to_text(html: &str) -> String {
    let mut raw = String::with_capacity(html.len());
    let mut i = 0;
    while i < html.len() {
        let Some(rel_lt) = html[i..].find('<') else {
            push_collapsed_ws(&mut raw, &html[i..]);
            break;
        };
        let lt = i + rel_lt;
        push_collapsed_ws(&mut raw, &html[i..lt]);
        let rest = &html[lt..];

        // HTML comment
        if let Some(after_comment) = rest.strip_prefix("<!--") {
            raw.push(' ');
            i = match after_comment.find("-->") {
                Some(end) => lt + 4 + end + 3,
                None => html.len(),
            };
            continue;
        }

        // Tag name
        let Some(rel_gt) = rest.find('>') else {
            raw.push('<');
            i = lt + 1;
            continue;
        };
        let tag_body = &rest[1..rel_gt];
        let trimmed = tag_body.trim_start();
        let is_closing = trimmed.starts_with('/');
        let name_start = if is_closing {
            trimmed[1..].trim_start()
        } else {
            trimmed
        };
        let name_end = name_start
            .find(|c: char| !c.is_ascii_alphanumeric())
            .unwrap_or(name_start.len());
        let tag_name = name_start[..name_end].to_ascii_lowercase();

        if !is_closing && HIDDEN_TAGS.contains(&tag_name.as_str()) {
            raw.push(' ');
            let close_pat = format!("</{tag_name}");
            let after_open = lt + rel_gt + 1;
            let mut search_from = after_open;
            let mut closed_at = None;
            while let Some(rel_close) = find_ascii_ci(&html[search_from..], &close_pat) {
                let pos = search_from + rel_close;
                let after_name = &html[pos + close_pat.len()..];
                if let Some(gt) = after_name.find('>') {
                    if after_name[..gt].bytes().all(|b| b.is_ascii_whitespace()) {
                        closed_at = Some(pos + close_pat.len() + gt + 1);
                        break;
                    }
                }
                search_from = pos + close_pat.len();
            }
            i = closed_at.unwrap_or(html.len());
            continue;
        }

        if is_block_tag(&tag_name) {
            raw.push('\n');
        } else {
            raw.push(' ');
        }
        i = lt + rel_gt + 1;
    }

    let decoded = decode_entities(&raw);
    decoded
        .split('\n')
        .map(|line| line.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_named_and_numeric_entities() {
        assert_eq!(
            decode_entities("a &amp; b &lt; c &#65; &#x42; &unknown;"),
            "a & b < c A B &unknown;"
        );
        assert_eq!(
            decode_entities("1 &ndash; 2 &mdash; 3 &ldquo;hi&rdquo;"),
            "1 – 2 — 3 “hi”"
        );
    }

    #[test]
    fn strips_hidden_tags_and_splits_blocks() {
        let html = r#"<html><head><title>Ignored</title><script>var x=1;</script></head>
            <body><!-- comment --><h1>Title</h1><p>First
            line<br>Second &amp; line</p>
            <style>.a{}</style><button>Click</button><div>Footer</div></body></html>"#;
        assert_eq!(
            html_to_text(html),
            "Title\nFirst line\nSecond & line\nFooter"
        );
    }
}
