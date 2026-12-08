//! What to learn next, and what to review.

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Utc};

use crate::core::constants::{MAX_PROBES, RECHECK_DUE_COUNT, RECHECK_GAP_DAYS};
use crate::core::graph::{
    ancestors, cmp_by_depth_then_dependents, dependent_counts, depths, goal_subgraph, EdgeLike,
    Subgraph,
};
use crate::core::mastery::{awaiting_transfer, transfer_readiness, EvidenceContext};
use crate::core::schedule::{is_due, retrievability_at};
use crate::core::types::{Evidence, Mastery, TopicId, TopicState};

pub type StageCounts = HashMap<TopicId, usize>;

pub struct PlanContext<'a> {
    pub stage_counts: &'a StageCounts,
    /// Evidence rows per topic, oldest first. Must cover every topic awaiting transfer.
    pub history: &'a HashMap<TopicId, Vec<Evidence>>,
    pub now: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingTransfer {
    pub topic_id: TopicId,
    pub ready: bool,
    pub ready_on: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NextStep {
    pub topic_id: TopicId,
    /// Stage index to teach; equals the stage count when only the transfer task remains.
    pub stage: usize,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DueItem {
    pub topic_id: TopicId,
    pub retrievability: f64,
}

/// Topics in the goal subgraph that are not mastered, inferred-known or awaiting transfer, and
/// whose prerequisites are all mastered, inferred-known or awaiting transfer (every stage passed).
/// Order: learning first, then depth, then more dependents.
pub fn frontier(
    subgraph: &Subgraph,
    masteries: &HashMap<TopicId, Mastery>,
    stage_counts: &StageCounts,
) -> Vec<TopicId> {
    let state_of = |id: &str| {
        masteries
            .get(id)
            .map_or(TopicState::Unknown, |m| m.state)
    };
    let unlocks = |id: &str| {
        matches!(state_of(id), TopicState::Mastered | TopicState::InferredKnown)
            || awaiting_transfer(
                masteries.get(id),
                stage_counts.get(id).copied().unwrap_or(usize::MAX),
            )
    };
    let depth = depths(subgraph);
    let dep_counts = dependent_counts(subgraph);
    let learning_first = |id: &str| if state_of(id) == TopicState::Learning { 0 } else { 1 };

    let mut blocked = HashSet::new();
    for (topic_id, prereq_id) in &subgraph.edges {
        if !unlocks(prereq_id) {
            blocked.insert(topic_id.as_str());
        }
    }

    let mut result: Vec<TopicId> = subgraph
        .nodes
        .iter()
        .filter(|id| !unlocks(id) && !blocked.contains(id.as_str()))
        .cloned()
        .collect();
    result.sort_by(|a, b| {
        learning_first(a)
            .cmp(&learning_first(b))
            .then_with(|| cmp_by_depth_then_dependents(&depth, &dep_counts, a, b))
    });
    result
}

/// Topics in the subgraph awaiting their transfer task, with readiness.
/// Order: depth, then more dependents.
pub fn pending_transfers(
    subgraph: &Subgraph,
    masteries: &HashMap<TopicId, Mastery>,
    context: &PlanContext,
) -> Vec<PendingTransfer> {
    let depth = depths(subgraph);
    let dep_counts = dependent_counts(subgraph);
    let mut nodes: Vec<&TopicId> = subgraph.nodes.iter().collect();
    nodes.sort_by(|a, b| cmp_by_depth_then_dependents(&depth, &dep_counts, a, b));

    let mut pending = Vec::new();
    for topic_id in nodes {
        let Some(&stage_count) = context.stage_counts.get(topic_id) else {
            continue;
        };
        let history = context
            .history
            .get(topic_id)
            .map_or(&[][..], |v| v.as_slice());
        if let Some(readiness) = transfer_readiness(
            masteries.get(topic_id),
            context.now,
            &EvidenceContext {
                stage_count,
                history,
            },
        ) {
            pending.push(PendingTransfer {
                topic_id: topic_id.clone(),
                ready: readiness.ready,
                ready_on: readiness.ready_on,
            });
        }
    }
    pending
}

/// The next step for a goal: a transfer task that is ready now, else the first frontier topic.
/// When only inferred-known topics remain, the deepest one is returned so teaching can confirm it.
pub fn next<E: EdgeLike>(
    target_id: &str,
    edges: &[E],
    masteries: &HashMap<TopicId, Mastery>,
    context: &PlanContext,
) -> Option<NextStep> {
    let subgraph = goal_subgraph(edges, target_id);
    let stage_of = |id: &str| masteries.get(id).map_or(0, |m| m.current_stage);

    if let Some(ready) = pending_transfers(&subgraph, masteries, context)
        .into_iter()
        .find(|p| p.ready)
    {
        let stage = stage_of(&ready.topic_id);
        return Some(NextStep {
            topic_id: ready.topic_id,
            stage,
        });
    }

    if let Some(topic_id) = frontier(&subgraph, masteries, context.stage_counts)
        .into_iter()
        .next()
    {
        let stage = stage_of(&topic_id);
        return Some(NextStep { topic_id, stage });
    }

    let d = depths(&subgraph);
    let mut inferred: Vec<&TopicId> = subgraph
        .nodes
        .iter()
        .filter(|id| {
            masteries
                .get(id.as_str())
                .is_some_and(|m| m.state == TopicState::InferredKnown)
        })
        .collect();
    inferred.sort_by(|a, b| {
        d.get(b.as_str())
            .copied()
            .unwrap_or(0)
            .cmp(&d.get(a.as_str()).copied().unwrap_or(0))
            .then_with(|| a.cmp(b))
    });
    inferred.first().map(|id| NextStep {
        topic_id: (*id).clone(),
        stage: stage_of(id),
    })
}

/// Mastered topics whose retrievability fell below the threshold, lowest R first.
pub fn due<'a>(
    masteries: impl IntoIterator<Item = &'a Mastery>,
    now: DateTime<Utc>,
) -> Vec<DueItem> {
    let mut items = Vec::new();
    for m in masteries {
        if let Some(r) = retrievability_at(m, now) {
            if is_due(m, now) {
                items.push(DueItem {
                    topic_id: m.topic_id.clone(),
                    retrievability: r,
                });
            }
        }
    }
    items.sort_by(|a, b| a.retrievability.total_cmp(&b.retrievability));
    items
}

fn lowest_r(items: &[DueItem]) -> Option<DueItem> {
    items
        .iter()
        .min_by(|a, b| a.retrievability.total_cmp(&b.retrievability))
        .cloned()
}

/// At most one review: a due topic the current frontier topic builds on (so learning ahead
/// covers it), else the lowest R.
pub fn pick_review(
    due_list: &[DueItem],
    subgraph: &Subgraph,
    frontier_topics: &[TopicId],
) -> Option<DueItem> {
    if let Some(current) = frontier_topics.first() {
        let covered = ancestors(&subgraph.edges, current);
        let filtered: Vec<DueItem> = due_list
            .iter()
            .filter(|d| covered.contains(&d.topic_id))
            .cloned()
            .collect();
        if let Some(hit) = lowest_r(&filtered) {
            return Some(hit);
        }
    }
    lowest_r(due_list)
}

/// After a long gap or with many topics due, run a short re-check instead of reviews.
pub fn needs_recheck(due_count: usize, days_since_last_activity: f64) -> bool {
    due_count >= RECHECK_DUE_COUNT || days_since_last_activity >= RECHECK_GAP_DAYS
}

/// Topics for a re-check after a long gap: at most `MAX_PROBES` due topics of the goal, deepest
/// first, then lowest R. When none of the goal's topics is due, due topics overall, lowest R first.
pub fn pick_recheck(due_list: &[DueItem], subgraph: &Subgraph) -> Vec<DueItem> {
    let depth = depths(subgraph);
    let mut in_goal: Vec<DueItem> = due_list
        .iter()
        .filter(|d| subgraph.nodes.contains(&d.topic_id))
        .cloned()
        .collect();
    if !in_goal.is_empty() {
        in_goal.sort_by(|a, b| {
            depth
                .get(&b.topic_id)
                .copied()
                .unwrap_or(0)
                .cmp(&depth.get(&a.topic_id).copied().unwrap_or(0))
                .then_with(|| a.retrievability.total_cmp(&b.retrievability))
        });
        in_goal.truncate(MAX_PROBES);
        return in_goal;
    }
    let mut all = due_list.to_vec();
    all.sort_by(|a, b| a.retrievability.total_cmp(&b.retrievability));
    all.truncate(MAX_PROBES);
    all
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{Duration, TimeZone};

    fn day(n: i64) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap() + Duration::days(n)
    }

    fn m(id: &str, state: TopicState, stage: usize) -> Mastery {
        Mastery {
            topic_id: id.into(),
            state,
            current_stage: stage,
            stability: if state == TopicState::Mastered {
                Some(3.0)
            } else {
                None
            },
            difficulty: 5.0,
            last_review: if state == TopicState::Mastered {
                Some(day(0))
            } else {
                None
            },
        }
    }

    #[test]
    fn frontier_and_next_prefer_ready_transfer_then_learning_then_unconfirmed() {
        let edges = [("b", "a"), ("c", "b")];
        let mut stage_counts = StageCounts::new();
        stage_counts.insert("a".into(), 2);
        stage_counts.insert("b".into(), 2);
        stage_counts.insert("c".into(), 2);

        let mut masteries = HashMap::new();
        masteries.insert("a".into(), m("a", TopicState::InferredKnown, 0));
        masteries.insert("b".into(), m("b", TopicState::Unknown, 0));

        let history = HashMap::new();
        let ctx = PlanContext {
            stage_counts: &stage_counts,
            history: &history,
            now: day(1),
        };

        assert_eq!(
            next("c", &edges, &masteries, &ctx),
            Some(NextStep {
                topic_id: "b".into(),
                stage: 0
            })
        );

        masteries.insert("b".into(), m("b", TopicState::Mastered, 2));
        masteries.insert("c".into(), m("c", TopicState::Mastered, 2));
        assert_eq!(
            next("c", &edges, &masteries, &ctx),
            Some(NextStep {
                topic_id: "a".into(),
                stage: 0
            })
        );
    }

    #[test]
    fn due_and_pick_review_prefers_frontier_ancestor() {
        let edges = [("c", "a"), ("d", "b")];
        let sub = goal_subgraph(&edges, "c");
        let mut ma = m("a", TopicState::Mastered, 2);
        ma.last_review = Some(day(0));
        ma.stability = Some(3.0);
        let mut mb = m("b", TopicState::Mastered, 2);
        mb.last_review = Some(day(0));
        mb.stability = Some(1.0);

        let due_list = due([&ma, &mb], day(5));
        assert_eq!(due_list.len(), 2);
        assert_eq!(due_list[0].topic_id, "b");

        let picked = pick_review(&due_list, &sub, &["c".to_string()]).unwrap();
        assert_eq!(picked.topic_id, "a");
    }
}
