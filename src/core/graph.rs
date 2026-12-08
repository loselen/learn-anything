//! Prerequisite DAG queries. An edge means `topic_id` requires `prereq_id`.

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use crate::core::types::{Edge, TopicId};

pub trait EdgeLike {
    fn topic_id(&self) -> &str;
    fn prereq_id(&self) -> &str;
}

impl EdgeLike for Edge {
    fn topic_id(&self) -> &str {
        &self.topic_id
    }
    fn prereq_id(&self) -> &str {
        &self.prereq_id
    }
}

impl EdgeLike for (TopicId, TopicId) {
    fn topic_id(&self) -> &str {
        &self.0
    }
    fn prereq_id(&self) -> &str {
        &self.1
    }
}

impl EdgeLike for (&str, &str) {
    fn topic_id(&self) -> &str {
        self.0
    }
    fn prereq_id(&self) -> &str {
        self.1
    }
}

/// A goal's target topic plus all of its transitive prerequisites.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Subgraph {
    pub target: TopicId,
    pub nodes: HashSet<TopicId>,
    /// Only edges `(topic_id, prereq_id)` with both ends inside `nodes`.
    pub edges: Vec<(TopicId, TopicId)>,
}

fn adjacency<E: EdgeLike>(edges: &[E], from_topic: bool) -> HashMap<String, Vec<String>> {
    let mut index: HashMap<String, Vec<String>> = HashMap::new();
    for edge in edges {
        let (from, to) = if from_topic {
            (edge.topic_id(), edge.prereq_id())
        } else {
            (edge.prereq_id(), edge.topic_id())
        };
        index
            .entry(from.to_string())
            .or_default()
            .push(to.to_string());
    }
    index
}

fn walk<E: EdgeLike>(edges: &[E], start: &str, from_topic: bool) -> HashSet<TopicId> {
    let index = adjacency(edges, from_topic);
    let mut seen = HashSet::new();
    let mut stack = vec![start.to_string()];
    while let Some(node) = stack.pop() {
        if let Some(neighbors) = index.get(&node) {
            for next in neighbors {
                if seen.insert(next.clone()) {
                    stack.push(next.clone());
                }
            }
        }
    }
    seen.remove(start);
    seen
}

/// Transitive prerequisites of `id` (excluding `id`).
pub fn ancestors<E: EdgeLike>(edges: &[E], id: &str) -> HashSet<TopicId> {
    walk(edges, id, true)
}

/// Transitive dependents of `id` (excluding `id`).
pub fn descendants<E: EdgeLike>(edges: &[E], id: &str) -> HashSet<TopicId> {
    walk(edges, id, false)
}

/// True if adding "`topic_id` requires `prereq_id`" would close a cycle.
pub fn would_create_cycle<E: EdgeLike>(edges: &[E], topic_id: &str, prereq_id: &str) -> bool {
    topic_id == prereq_id || ancestors(edges, prereq_id).contains(topic_id)
}

pub fn goal_subgraph<E: EdgeLike>(edges: &[E], target_id: &str) -> Subgraph {
    let mut nodes = ancestors(edges, target_id);
    nodes.insert(target_id.to_string());
    let sub_edges = edges
        .iter()
        .filter(|e| nodes.contains(e.topic_id()) && nodes.contains(e.prereq_id()))
        .map(|e| (e.topic_id().to_string(), e.prereq_id().to_string()))
        .collect();
    Subgraph {
        target: target_id.to_string(),
        nodes,
        edges: sub_edges,
    }
}

/// Longest path length from a root (a node with no prerequisites in the subgraph).
pub fn depths(subgraph: &Subgraph) -> HashMap<TopicId, usize> {
    let mut result = HashMap::new();
    let prereqs = adjacency(&subgraph.edges, true);
    let mut visiting = HashSet::new();

    fn visit(
        id: &str,
        prereqs: &HashMap<String, Vec<String>>,
        result: &mut HashMap<TopicId, usize>,
        visiting: &mut HashSet<String>,
    ) -> usize {
        if let Some(&known) = result.get(id) {
            return known;
        }
        if !visiting.insert(id.to_string()) {
            return 0;
        }
        let mut depth = 0;
        if let Some(ps) = prereqs.get(id) {
            for prereq in ps {
                depth = depth.max(visit(prereq, prereqs, result, visiting) + 1);
            }
        }
        visiting.remove(id);
        result.insert(id.to_string(), depth);
        depth
    }

    for id in &subgraph.nodes {
        visit(id, &prereqs, &mut result, &mut visiting);
    }
    result
}

/// Number of direct dependents of each node within the subgraph.
pub fn dependent_counts(subgraph: &Subgraph) -> HashMap<TopicId, usize> {
    let mut counts: HashMap<TopicId, usize> =
        subgraph.nodes.iter().map(|id| (id.clone(), 0)).collect();
    for (_, prereq_id) in &subgraph.edges {
        *counts.entry(prereq_id.clone()).or_insert(0) += 1;
    }
    counts
}

/// Comparator: depth ascending, then more direct dependents first, then id.
pub fn cmp_by_depth_then_dependents(
    depths: &HashMap<TopicId, usize>,
    dependents: &HashMap<TopicId, usize>,
    a: &str,
    b: &str,
) -> Ordering {
    let da = depths.get(a).copied().unwrap_or(0);
    let db = depths.get(b).copied().unwrap_or(0);
    da.cmp(&db)
        .then_with(|| {
            let dep_a = dependents.get(a).copied().unwrap_or(0);
            let dep_b = dependents.get(b).copied().unwrap_or(0);
            dep_b.cmp(&dep_a)
        })
        .then_with(|| a.cmp(b))
}

/// Prerequisites before dependents; ties by depth, then more dependents first, then id.
pub fn topo_order(subgraph: &Subgraph) -> Vec<TopicId> {
    let depth = depths(subgraph);
    let dep_counts = dependent_counts(subgraph);
    let dependents = adjacency(&subgraph.edges, false);
    let mut remaining: HashMap<TopicId, usize> =
        subgraph.nodes.iter().map(|id| (id.clone(), 0)).collect();
    for (topic_id, _) in &subgraph.edges {
        *remaining.entry(topic_id.clone()).or_insert(0) += 1;
    }

    let mut order = Vec::with_capacity(subgraph.nodes.len());
    let mut ready: Vec<TopicId> = remaining
        .iter()
        .filter_map(|(id, &n)| if n == 0 { Some(id.clone()) } else { None })
        .collect();

    while !ready.is_empty() {
        ready.sort_by(|a, b| cmp_by_depth_then_dependents(&depth, &dep_counts, a, b));
        let next = ready.remove(0);
        order.push(next.clone());
        if let Some(deps) = dependents.get(&next) {
            for dependent in deps {
                if let Some(left) = remaining.get_mut(dependent) {
                    *left = left.saturating_sub(1);
                    if *left == 0 {
                        ready.push(dependent.clone());
                    }
                }
            }
        }
    }
    order
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ancestors_and_descendants_and_cycle_detection() {
        let edges = [("c", "b"), ("b", "a"), ("d", "b")];
        assert_eq!(
            ancestors(&edges, "c"),
            HashSet::from(["a".to_string(), "b".to_string()])
        );
        assert_eq!(
            descendants(&edges, "a"),
            HashSet::from(["b".to_string(), "c".to_string(), "d".to_string()])
        );
        assert!(would_create_cycle(&edges, "a", "c"));
        assert!(would_create_cycle(&edges, "a", "a"));
        assert!(!would_create_cycle(&edges, "c", "a"));
    }

    #[test]
    fn goal_subgraph_and_topo_order_tie_breaking() {
        let edges = [("b", "a"), ("c", "b"), ("d", "a"), ("z", "y")];
        let sub = goal_subgraph(&edges, "c");
        assert_eq!(
            sub.nodes,
            HashSet::from(["a".to_string(), "b".to_string(), "c".to_string()])
        );
        assert_eq!(sub.edges.len(), 2);

        let edges2 = [("b", "a"), ("c", "b"), ("d", "a"), ("e", "c"), ("e", "d")];
        let sub2 = goal_subgraph(&edges2, "e");
        assert_eq!(topo_order(&sub2), vec!["a", "b", "d", "c", "e"]);
    }
}
