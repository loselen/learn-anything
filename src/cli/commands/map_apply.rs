//! `map apply`: batch JSON import for sources, topics, links, edges, goal, and initial mastery/evidence in one transaction.

use std::collections::{HashMap, HashSet};
use std::fs;

use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::json;

use crate::core::constants::{depth_bloom, DEFAULT_DIFFICULTY};
use crate::core::mastery::{apply_evidence, new_mastery, EvidenceContext};
use crate::core::roadmap::build_roadmap;
use crate::core::types::{
    ActivityKind, Edge, EdgeEvidence, Evidence, EvidenceSource, Goal, GoalDepth, Mastery,
    RoadmapSnapshot, Score, Source, SourceTier, Topic, TopicSourceLink, TopicSourceRole,
    TopicState,
};
use crate::page::read_page;
use crate::store::SqliteStore;

use crate::cli::output::{f, line, output, CliError, Output};
use crate::cli::shared::{goal_view, unique_id, PageFetcher};

use super::graph::{check_no_cycle, join_authors, validate_edge_evidence_args, validate_edge_quote};
use super::topic::validate_stages;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapApplyInput {
    #[serde(default)]
    pub sources: Vec<MapApplySource>,
    #[serde(default)]
    pub topics: Vec<MapApplyTopic>,
    #[serde(default)]
    pub links: Vec<MapApplyLink>,
    #[serde(default)]
    pub edges: Vec<MapApplyEdge>,
    pub goal: Option<MapApplyGoal>,
    #[serde(default)]
    pub mastery: Vec<MapApplyMastery>,
    #[serde(default)]
    pub evidence: Vec<MapApplyEvidence>,
    pub roadmap_reason: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapApplySource {
    pub id: Option<String>,
    pub title: String,
    pub url: String,
    pub tier: SourceTier,
    pub outline: String,
    #[serde(default)]
    pub authors: String,
    pub publisher: Option<String>,
    pub license: Option<String>,
    pub archive_url: Option<String>,
    pub locator: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapApplyTopic {
    pub id: Option<String>,
    pub title: String,
    pub can_do: String,
    pub subject: String,
    pub stages: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapApplyLink {
    pub topic_id: String,
    pub source_id: String,
    pub role: TopicSourceRole,
    pub locator: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapApplyEdge {
    pub topic_id: String,
    pub prereq_id: String,
    pub source_id: Option<String>,
    pub locator: Option<String>,
    pub quote: Option<String>,
    #[serde(default)]
    pub encompass: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapApplyGoal {
    pub target_id: String,
    pub text: String,
    pub why: String,
    pub depth: GoalDepth,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapApplyMastery {
    pub topic_id: String,
    pub state: TopicState,
    #[serde(default)]
    pub current_stage: usize,
    pub stability: Option<f64>,
    pub difficulty: Option<f64>,
    pub last_review: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapApplyEvidence {
    pub topic_id: String,
    #[serde(default = "default_ev_source")]
    pub source: EvidenceSource,
    #[serde(default = "default_ev_kind")]
    pub kind: ActivityKind,
    pub stage: Option<usize>,
    pub score: Score,
    #[serde(default)]
    pub hints_used: usize,
    #[serde(default)]
    pub note: String,
}

fn default_ev_source() -> EvidenceSource {
    EvidenceSource::Check
}

fn default_ev_kind() -> ActivityKind {
    ActivityKind::Confirm
}

pub fn map_apply(
    store: &SqliteStore,
    fetcher: &dyn PageFetcher,
    file: Option<String>,
    stdin_text: Option<&str>,
    now: DateTime<Utc>,
) -> Result<Output, CliError> {
    let raw = match file {
        Some(ref path) => fs::read_to_string(path)
            .map_err(|e| CliError::new(format!("cannot read {path}: {e}")))?,
        None => stdin_text
            .map(ToString::to_string)
            .ok_or_else(|| CliError::new("missing JSON input (pass --file <path> or pipe to stdin)"))?,
    };
    if raw.trim().is_empty() {
        return Err(CliError::new("empty JSON input for map apply"));
    }
    let input: MapApplyInput = serde_json::from_str(&raw)
        .map_err(|e| CliError::new(format!("invalid map apply JSON: {e}")))?;

    // Validate topics and edges upfront before any network I/O.
    for t in &input.topics {
        if t.title.trim().is_empty() || t.can_do.trim().is_empty() || t.subject.trim().is_empty() {
            return Err(CliError::new("topic title, canDo, and subject must be non-empty"));
        }
        validate_stages(
            t.stages.clone(),
            &format!("\"stages\" entry for topic '{}'", t.title),
        )?;
    }
    for e in &input.edges {
        if !(0.0..=1.0).contains(&e.encompass) {
            return Err(CliError::new(format!(
                "encompass must be 0..=1, got {}",
                e.encompass
            )));
        }
        validate_edge_evidence_args(&e.source_id, &e.locator, &e.quote)?;
    }

    // Fetch page_text only for sources not already saved in DB (e.g. by `source read --save`).
    let mut fetched_pages: Vec<(Option<Source>, String)> = Vec::with_capacity(input.sources.len());
    for s in &input.sources {
        let existing = store.get_source_by_url(&s.url)?;
        let page_text = match existing.as_ref().and_then(|ex| ex.page_text.clone()) {
            Some(saved) => saved,
            None => read_page(|u| fetcher.fetch(u), &s.url)?,
        };
        fetched_pages.push((existing, page_text));
    }

    store.transaction_with(|s| {
        let mut source_aliases: HashMap<String, String> = HashMap::new();
        let mut resolved_sources: HashMap<String, Source> = HashMap::new();
        let mut created_source_ids: Vec<String> = Vec::new();

        for (src_in, (existing, page_text)) in input.sources.iter().zip(fetched_pages) {
            let joined_authors = join_authors(Some(&src_in.authors), src_in.publisher.as_deref());
            let id = if let Some(ref ex) = existing {
                ex.id.clone()
            } else if let Some(ref req_id) = src_in.id {
                if !req_id.trim().is_empty() && s.get_source(req_id)?.is_none() {
                    req_id.clone()
                } else {
                    unique_id(&src_in.title, "source", |x| {
                        s.get_source(x).ok().flatten().is_some()
                    })
                }
            } else {
                unique_id(&src_in.title, "source", |x| {
                    s.get_source(x).ok().flatten().is_some()
                })
            };

            let source = Source {
                id: id.clone(),
                title: src_in.title.clone(),
                authors: joined_authors,
                url: src_in.url.clone(),
                license: src_in.license.clone(),
                tier: src_in.tier,
                locator: src_in.locator.clone(),
                archive_url: src_in.archive_url.clone(),
                outline: Some(src_in.outline.clone()),
                page_text: Some(page_text),
                accessed_at: now,
            };
            if existing.is_none() {
                s.add_source(&source)?;
            } else {
                s.update_source(&source)?;
            }
            if let Some(ref alias) = src_in.id {
                source_aliases.insert(alias.clone(), id.clone());
            }
            source_aliases.insert(src_in.url.clone(), id.clone());
            resolved_sources.insert(id.clone(), source);
            created_source_ids.push(id);
        }

        let mut topic_aliases: HashMap<String, String> = HashMap::new();
        let mut created_topic_ids: Vec<String> = Vec::new();
        for t_in in &input.topics {
            let id = if let Some(ref req_id) = t_in.id {
                if !req_id.trim().is_empty() && s.get_topic(req_id)?.is_none() {
                    req_id.clone()
                } else {
                    unique_id(&t_in.title, "topic", |x| {
                        s.get_topic(x).ok().flatten().is_some()
                    })
                }
            } else {
                unique_id(&t_in.title, "topic", |x| {
                    s.get_topic(x).ok().flatten().is_some()
                })
            };
            let topic = Topic {
                id: id.clone(),
                title: t_in.title.clone(),
                can_do: t_in.can_do.clone(),
                subject: t_in.subject.clone(),
                stages: t_in.stages.clone(),
                created_at: now,
                merged_into: None,
            };
            s.add_topic(&topic)?;
            if let Some(ref alias) = t_in.id {
                topic_aliases.insert(alias.clone(), id.clone());
            }
            created_topic_ids.push(id);
        }

        let resolve_topic = |ref_id: &str| -> Result<String, CliError> {
            let id = topic_aliases
                .get(ref_id)
                .map(String::as_str)
                .unwrap_or(ref_id);
            let t = s
                .get_topic(id)?
                .ok_or_else(|| CliError::new(format!("no topic '{ref_id}'")))?;
            if let Some(ref merged) = t.merged_into {
                return Err(CliError::new(format!(
                    "topic '{id}' was merged into '{merged}'; use that id"
                )));
            }
            Ok(t.id)
        };

        let resolve_source = |ref_id: &str| -> Result<Source, CliError> {
            let id = source_aliases
                .get(ref_id)
                .map(String::as_str)
                .unwrap_or(ref_id);
            if let Some(src) = resolved_sources.get(id) {
                return Ok(src.clone());
            }
            s.get_source(id)?
                .ok_or_else(|| CliError::new(format!("no source '{ref_id}'")))
        };

        for l in &input.links {
            let tid = resolve_topic(&l.topic_id)?;
            let src = resolve_source(&l.source_id)?;
            s.link_topic_source(&TopicSourceLink {
                topic_id: tid,
                source_id: src.id,
                role: l.role,
                locator: l.locator.clone(),
            })?;
        }

        let mut all_edges = s.list_all_edges()?;
        for e in &input.edges {
            let tid = resolve_topic(&e.topic_id)?;
            let pid = resolve_topic(&e.prereq_id)?;
            check_no_cycle(&all_edges, &tid, &pid)?;
            let evidence = match (&e.source_id, &e.locator, &e.quote) {
                (Some(sid_ref), Some(loc), Some(q)) => {
                    let src = resolve_source(sid_ref)?;
                    validate_edge_quote(&src, loc, q)?;
                    Some(EdgeEvidence {
                        source_id: src.id,
                        locator: loc.clone(),
                        quote: Some(q.clone()),
                    })
                }
                _ => None,
            };
            let edge = Edge {
                topic_id: tid,
                prereq_id: pid,
                evidence,
                encompass: e.encompass,
            };
            s.add_edge(&edge)?;
            all_edges.push(edge);
        }

        let mut explicit_mastery_topics = HashSet::new();
        for m_in in &input.mastery {
            let tid = resolve_topic(&m_in.topic_id)?;
            explicit_mastery_topics.insert(tid.clone());
            s.upsert_mastery(&Mastery {
                topic_id: tid,
                state: m_in.state,
                current_stage: m_in.current_stage,
                stability: m_in.stability,
                difficulty: m_in.difficulty.unwrap_or(DEFAULT_DIFFICULTY),
                last_review: m_in.last_review,
            })?;
        }

        for ev_in in &input.evidence {
            let tid = resolve_topic(&ev_in.topic_id)?;
            let ev = Evidence {
                topic_id: tid.clone(),
                at: now,
                source: ev_in.source,
                kind: ev_in.kind,
                stage: ev_in.stage,
                score: ev_in.score,
                hints_used: ev_in.hints_used,
                note: ev_in.note.clone(),
            };
            s.append_evidence(&ev)?;
            if !explicit_mastery_topics.contains(&tid) {
                let topic = s.get_topic(&tid)?.unwrap();
                let before = s.get_mastery(&tid)?.unwrap_or_else(|| new_mastery(&tid));
                let history = s.list_evidence(&tid)?;
                let res = apply_evidence(
                    &before,
                    &ev,
                    now,
                    &EvidenceContext {
                        stage_count: topic.stages.len(),
                        history: &history,
                    },
                )?;
                s.upsert_mastery(&res.mastery)?;
            }
        }

        let created_goal = match &input.goal {
            Some(g_in) => {
                let target_id = resolve_topic(&g_in.target_id)?;
                let id = unique_id(&g_in.text, "goal", |x| {
                    s.get_goal(x).ok().flatten().is_some()
                });
                let bloom = depth_bloom(g_in.depth);
                let goal = Goal {
                    id,
                    target_id,
                    why: g_in.why.clone(),
                    target: g_in.text.clone(),
                    depth: g_in.depth,
                    bloom,
                    created_at: now,
                    last_touched_at: now,
                };
                s.add_goal(&goal)?;
                Some(goal)
            }
            None => None,
        };

        let roadmap_version = match (&created_goal, &input.roadmap_reason) {
            (Some(goal), Some(reason)) => {
                let view = goal_view(s, goal.clone(), Some(all_edges))?;
                let order = build_roadmap(&view.subgraph);
                let version = s
                    .latest_roadmap(&goal.id)?
                    .map(|r| r.version + 1)
                    .unwrap_or(1);
                s.add_roadmap(&RoadmapSnapshot {
                    goal_id: goal.id.clone(),
                    version,
                    topic_ids: order,
                    reason: reason.clone(),
                    at: now,
                })?;
                Some(version)
            }
            _ => None,
        };

        let goal_id_str = created_goal.as_ref().map(|g| g.id.as_str());
        let mut lines = vec![line(
            "applied",
            &[
                f("sources", created_source_ids.len()),
                f("topics", created_topic_ids.len()),
                f("links", input.links.len()),
                f("edges", input.edges.len()),
                f("goal", goal_id_str),
                f("mastery", input.mastery.len()),
                f("evidence", input.evidence.len()),
            ],
        )];
        if let Some(ref g) = created_goal {
            lines.push(line(
                "goal",
                &[f("id", g.id.as_str()), f("bloom", g.bloom.as_str())],
            ));
        }

        Ok(output(
            lines,
            json!({
                "sources": created_source_ids,
                "topics": created_topic_ids,
                "links": input.links.len(),
                "edges": input.edges.len(),
                "goal": created_goal.as_ref().map(|g| json!({ "id": g.id, "bloom": g.bloom.as_str() })),
                "mastery": input.mastery.len(),
                "evidence": input.evidence.len(),
                "roadmapVersion": roadmap_version,
            }),
        ))
    })
}
