//! Argument helpers, lookups, ID generation, and read models shared by commands.

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Utc};
use unicode_normalization::char::is_combining_mark;
use unicode_normalization::UnicodeNormalization;

use crate::core::frontier::{due, needs_recheck, DueItem, PlanContext, StageCounts};
use crate::core::graph::{goal_subgraph, Subgraph};
use crate::core::mastery::awaiting_transfer;
use crate::core::schedule::days_between;
use crate::core::types::{
    Edge, Evidence, Goal, Mastery, Source, Topic, TopicId, TopicState,
};
use crate::page::{http_fetch, FetchedPage, DEFAULT_FETCH_LIMITS};
use crate::store::SqliteStore;

use super::output::CliError;

pub trait PageFetcher {
    fn fetch(&self, url: &str) -> Result<FetchedPage, String>;
}

pub struct RealPageFetcher;

impl PageFetcher for RealPageFetcher {
    fn fetch(&self, url: &str) -> Result<FetchedPage, String> {
        http_fetch(url, DEFAULT_FETCH_LIMITS)
    }
}

/// Short kebab-case slug: up to 40 characters, cut at a word boundary.
pub fn slugify(text: &str, fallback: &str) -> String {
    let cleaned: String = text
        .nfkd()
        .filter(|&c| !is_combining_mark(c))
        .collect::<String>()
        .to_lowercase();
    let mut slug = String::new();
    for word in cleaned.split(|c: char| !c.is_alphanumeric()) {
        if word.is_empty() {
            continue;
        }
        let next = if slug.is_empty() {
            word.to_string()
        } else {
            format!("{slug}-{word}")
        };
        if next.chars().count() > 40 && !slug.is_empty() {
            break;
        }
        slug = next.chars().take(40).collect();
    }
    if slug.is_empty() {
        fallback.to_string()
    } else {
        slug
    }
}

/// Slug from `text`, made unique with -2, -3, ...
pub fn unique_id<F>(text: &str, fallback: &str, mut exists: F) -> String
where
    F: FnMut(&str) -> bool,
{
    let base = slugify(text, fallback);
    let mut id = base.clone();
    let mut n = 2usize;
    while exists(&id) {
        id = format!("{base}-{n}");
        n += 1;
    }
    id
}

pub fn get_topic(store: &SqliteStore, id: &str) -> Result<Topic, CliError> {
    store.get_topic(id)?.ok_or_else(|| {
        CliError::new(format!(
            "no topic '{id}' (find ids with: learn topic find <text>)"
        ))
    })
}

pub fn get_active_topic(store: &SqliteStore, id: &str) -> Result<Topic, CliError> {
    let topic = get_topic(store, id)?;
    if let Some(ref merged) = topic.merged_into {
        return Err(CliError::new(format!(
            "topic '{id}' was merged into '{merged}'; use that id"
        )));
    }
    Ok(topic)
}

pub fn get_goal(store: &SqliteStore, id: &str) -> Result<Goal, CliError> {
    store.get_goal(id)?.ok_or_else(|| {
        CliError::new(format!("no goal '{id}' (list them with: learn goal list)"))
    })
}

pub fn get_source(store: &SqliteStore, id: &str) -> Result<Source, CliError> {
    store
        .get_source(id)?
        .ok_or_else(|| CliError::new(format!("no source '{id}'")))
}

/// Follows merges, so goals and links that named a merged topic reach the kept one.
pub fn resolve_topic_id(store: &SqliteStore, id: &str) -> Result<TopicId, CliError> {
    let mut seen = HashSet::new();
    let mut current = id.to_string();
    while let Some(topic) = store.get_topic(&current)? {
        let Some(merged) = topic.merged_into else {
            break;
        };
        if !seen.insert(current.clone()) {
            break;
        }
        current = merged;
    }
    Ok(current)
}

pub fn mastery_map(
    store: &SqliteStore,
    ids: Option<&[TopicId]>,
) -> Result<HashMap<TopicId, Mastery>, CliError> {
    let list = store.list_mastery(ids)?;
    Ok(list.into_iter().map(|m| (m.topic_id.clone(), m)).collect())
}

pub fn state_of(masteries: &HashMap<TopicId, Mastery>, id: &str) -> TopicState {
    masteries
        .get(id)
        .map(|m| m.state)
        .unwrap_or(TopicState::Unknown)
}

pub struct GoalView {
    pub goal: Goal,
    pub target_id: TopicId,
    pub edges: Vec<Edge>,
    pub subgraph: Subgraph,
    pub masteries: HashMap<TopicId, Mastery>,
    pub stage_counts: StageCounts,
    pub history: HashMap<TopicId, Vec<Evidence>>,
}

impl GoalView {
    pub fn plan_context(&self, now: DateTime<Utc>) -> PlanContext<'_> {
        PlanContext {
            stage_counts: &self.stage_counts,
            history: &self.history,
            now,
        }
    }

    pub fn mastered_count(&self) -> usize {
        self.subgraph
            .nodes
            .iter()
            .filter(|id| state_of(&self.masteries, id) == TopicState::Mastered)
            .count()
    }
}

pub fn goal_view(
    store: &SqliteStore,
    goal: Goal,
    edges: Option<Vec<Edge>>,
) -> Result<GoalView, CliError> {
    let edges = match edges {
        Some(e) => e,
        None => store.list_all_edges()?,
    };
    let target_id = resolve_topic_id(store, &goal.target_id)?;
    let subgraph = goal_subgraph(&edges, &target_id);
    let node_ids: Vec<TopicId> = subgraph.nodes.iter().cloned().collect();
    let masteries = mastery_map(store, Some(&node_ids))?;
    let topics = store.list_topics(&node_ids)?;
    let stage_counts: StageCounts = topics
        .into_iter()
        .map(|t| (t.id, t.stages.len()))
        .collect();
    let mut history = HashMap::new();
    for (id, &count) in &stage_counts {
        if awaiting_transfer(masteries.get(id), count) {
            history.insert(id.clone(), store.list_evidence(id)?);
        }
    }
    Ok(GoalView {
        goal,
        target_id,
        edges,
        subgraph,
        masteries,
        stage_counts,
        history,
    })
}

/// Due reviews over every unmerged topic.
pub fn due_list(store: &SqliteStore, now: DateTime<Utc>) -> Result<Vec<DueItem>, CliError> {
    let merged: HashSet<TopicId> = store
        .list_all_topics()?
        .into_iter()
        .filter(|t| t.merged_into.is_some())
        .map(|t| t.id)
        .collect();
    let masteries: Vec<Mastery> = store
        .list_mastery(None)?
        .into_iter()
        .filter(|m| !merged.contains(&m.topic_id))
        .collect();
    Ok(due(&masteries, now))
}

/// Days since the latest evidence row using `LIMIT 1`; 0 when there is none.
pub fn days_since_last_activity(store: &SqliteStore, now: DateTime<Utc>) -> Result<f64, CliError> {
    Ok(match store.last_evidence_at()? {
        Some(at) => days_between(at, now).max(0.0),
        None => 0.0,
    })
}

pub fn recheck(store: &SqliteStore, due_count: usize, now: DateTime<Utc>) -> Result<bool, CliError> {
    Ok(needs_recheck(due_count, days_since_last_activity(store, now)?))
}

/// "n/total" for the next stage, "transfer" once every stage is passed, "done" when mastered.
pub fn stage_label(mastery: Option<&Mastery>, stage_count: usize) -> String {
    if mastery.is_some_and(|m| m.state == TopicState::Mastered) {
        return "done".to_string();
    }
    let current = mastery.map(|m| m.current_stage).unwrap_or(0);
    if current >= stage_count {
        "transfer".to_string()
    } else {
        format!("{}/{}", current + 1, stage_count)
    }
}

pub fn days_ago(then: DateTime<Utc>, now: DateTime<Utc>) -> String {
    format!("{}d", days_between(then, now).floor().max(0.0) as i64)
}

pub fn day(d: DateTime<Utc>) -> String {
    d.format("%Y-%m-%d").to_string()
}
