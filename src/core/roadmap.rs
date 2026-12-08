//! Roadmap snapshots: an ordered topic list per goal, and what changed between versions.

use std::collections::HashSet;

use crate::core::graph::{topo_order, Subgraph};
use crate::core::types::TopicId;

pub fn build_roadmap(subgraph: &Subgraph) -> Vec<TopicId> {
    topo_order(subgraph)
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoadmapMove {
    pub topic_id: TopicId,
    /// Index in the previous roadmap.
    pub from: usize,
    /// Index in the new roadmap.
    pub to: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoadmapDiff {
    pub added: Vec<TopicId>,
    pub removed: Vec<TopicId>,
    /// Topics whose order relative to the others changed (minimal set, via longest common subsequence).
    pub moved: Vec<RoadmapMove>,
}

pub fn diff_roadmap(prev: &[TopicId], next: &[TopicId]) -> RoadmapDiff {
    let in_prev: HashSet<&str> = prev.iter().map(String::as_str).collect();
    let in_next: HashSet<&str> = next.iter().map(String::as_str).collect();
    let a: Vec<&str> = prev
        .iter()
        .map(String::as_str)
        .filter(|id| in_next.contains(id))
        .collect();
    let b: Vec<&str> = next
        .iter()
        .map(String::as_str)
        .filter(|id| in_prev.contains(id))
        .collect();
    let stable = longest_common_subsequence(&a, &b);

    let added = next
        .iter()
        .filter(|id| !in_prev.contains(id.as_str()))
        .cloned()
        .collect();
    let removed = prev
        .iter()
        .filter(|id| !in_next.contains(id.as_str()))
        .cloned()
        .collect();
    let moved = b
        .into_iter()
        .filter(|id| !stable.contains(id))
        .filter_map(|id| {
            let from = prev.iter().position(|x| x == id)?;
            let to = next.iter().position(|x| x == id)?;
            Some(RoadmapMove {
                topic_id: id.to_string(),
                from,
                to,
            })
        })
        .collect();

    RoadmapDiff {
        added,
        removed,
        moved,
    }
}

fn longest_common_subsequence<'a>(a: &[&'a str], b: &[&'a str]) -> HashSet<&'a str> {
    let mut table = vec![vec![0usize; b.len() + 1]; a.len() + 1];
    for i in (0..a.len()).rev() {
        for j in (0..b.len()).rev() {
            table[i][j] = if a[i] == b[j] {
                table[i + 1][j + 1] + 1
            } else {
                table[i + 1][j].max(table[i][j + 1])
            };
        }
    }
    let mut result = HashSet::new();
    let (mut i, mut j) = (0, 0);
    while i < a.len() && j < b.len() {
        if a[i] == b[j] {
            result.insert(a[i]);
            i += 1;
            j += 1;
        } else if table[i + 1][j] >= table[i][j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diff_roadmap_detects_added_removed_and_minimal_moves() {
        let prev = vec!["a".into(), "b".into(), "c".into(), "d".into()];
        let next = vec!["a".into(), "c".into(), "b".into(), "e".into()];
        let diff = diff_roadmap(&prev, &next);
        assert_eq!(diff.added, vec!["e"]);
        assert_eq!(diff.removed, vec!["d"]);
        assert_eq!(diff.moved.len(), 1);
    }
}
