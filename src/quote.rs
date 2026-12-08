//! Quote checks against a source's saved page text.

use std::collections::HashMap;

use crate::core::types::{Edge, TopicId};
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

/// A sourced edge is verified when its quote appears in its source's saved text.
pub fn edge_verified(store: &SqliteStore, edge: &Edge) -> bool {
    let mut verifier = EdgeVerifier::new(store);
    verifier.is_verified(edge)
}

/// Caches `edges.quote_verified` and normalized `sources.page_text` across multiple edge checks.
pub struct EdgeVerifier<'a> {
    store: &'a SqliteStore,
    cached_edges: HashMap<(TopicId, TopicId), bool>,
    normalised_sources: HashMap<String, Option<String>>,
}

impl<'a> EdgeVerifier<'a> {
    pub fn new(store: &'a SqliteStore) -> Self {
        let cached_edges = store.list_edge_quote_verified().unwrap_or_default();
        Self {
            store,
            cached_edges,
            normalised_sources: HashMap::new(),
        }
    }

    pub fn is_verified(&mut self, edge: &Edge) -> bool {
        let Some(ev) = &edge.evidence else {
            return false;
        };
        let Some(quote) = &ev.quote else {
            return false;
        };
        let key = (edge.topic_id.clone(), edge.prereq_id.clone());
        if let Some(&cached) = self.cached_edges.get(&key) {
            return cached;
        }
        let norm_page = self
            .normalised_sources
            .entry(ev.source_id.clone())
            .or_insert_with(|| {
                self.store
                    .get_source_page_text(&ev.source_id)
                    .ok()
                    .flatten()
                    .map(|t| normalise_text(&t))
            });
        let verified = norm_page
            .as_deref()
            .is_some_and(|page| page.contains(&normalise_text(quote)));
        let _ = self
            .store
            .set_edge_quote_verified(&edge.topic_id, &edge.prereq_id, verified);
        self.cached_edges.insert(key, verified);
        verified
    }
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
