//! Quote checks against a source's saved page text.

use crate::core::types::Edge;
use crate::html::decode_entities;
use crate::store::SqliteStore;

/// Text as compared for quotes: entities decoded, lowercase, curly quotes and long dashes
/// made plain, all whitespace collapsed to one space.
pub fn normalise_text(text: &str) -> String {
    let decoded = decode_entities(text).to_lowercase();
    let mut out = String::with_capacity(decoded.len());
    let mut prev_space = true; // trims leading whitespace
    for ch in decoded.chars() {
        let mapped = match ch {
            '‘' | '’' | '‚' | '‛' | '′' => '\'',
            '“' | '”' | '„' | '‟' | '″' => '"',
            '‐' | '‑' | '‒' | '–' | '—' | '―' | '−' => '-',
            c if c.is_whitespace() => {
                if !prev_space {
                    out.push(' ');
                    prev_space = true;
                }
                continue;
            }
            c => c,
        };
        out.push(mapped);
        prev_space = false;
    }
    if out.ends_with(' ') {
        out.pop();
    }
    out
}

/// Whether `quote` appears in `page_text` once both are normalised the same way.
pub fn quote_in_text(page_text: &str, quote: &str) -> bool {
    normalise_text(page_text).contains(&normalise_text(quote))
}

/// A sourced edge is verified when its quote appears in its source's saved text; derived on every read.
pub fn edge_verified(store: &SqliteStore, edge: &Edge) -> bool {
    let Some(ev) = &edge.evidence else {
        return false;
    };
    let Some(quote) = &ev.quote else {
        return false;
    };
    let Ok(Some(source)) = store.get_source(&ev.source_id) else {
        return false;
    };
    let Some(page_text) = &source.page_text else {
        return false;
    };
    quote_in_text(page_text, quote)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalises_entities_quotes_dashes_and_whitespace() {
        let page = "Euler&rsquo;s formula —  e^{i\u{03c0}} + 1 = 0  — is “fundamental”.";
        let q = "euler's formula - e^{i\u{03c0}} + 1 = 0 - is \"fundamental\".";
        assert!(quote_in_text(page, q));
        assert!(!quote_in_text(page, "something else"));
    }
}
