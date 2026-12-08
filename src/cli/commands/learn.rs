//! `evidence add`, `next`, `due`, `roadmap`

use std::collections::HashMap;

use chrono::{DateTime, Utc};
use serde_json::json;

use crate::core::frontier::{frontier, pick_recheck, pick_review, DueItem};
use crate::core::mastery::{
    apply_evidence, effective_score, new_mastery, EvidenceContext, CONFIRMABLE_STATES,
};
use crate::core::roadmap::{build_roadmap, diff_roadmap};
use crate::core::schedule::implicit_credit;
use crate::core::types::{
    ActivityKind, Evidence, EvidenceSource, RoadmapSnapshot, Score, TopicId, TopicState,
};
use crate::store::SqliteStore;

use crate::cli::output::{f, f_opt, line, output, CliError, Output};
use crate::cli::shared::{
    due_list, get_active_topic, get_goal, get_source, get_topic, goal_view, mastery_map,
    recheck, stage_label, state_of,
};

use super::goal::next_step;

const MAX_MISSES: usize = 2;

pub fn parse_score(raw: &str) -> Result<Score, CliError> {
    Score::parse(raw).ok_or_else(|| {
        CliError::new(format!(
            "--score must be one of full|partial|misconception|unsure, got '{raw}'"
        ))
    })
}

pub fn parse_kind(raw: &str) -> Result<ActivityKind, CliError> {
    ActivityKind::parse(raw).ok_or_else(|| {
        CliError::new(format!(
            "--kind must be one of stage|transfer|confirm, got '{raw}'"
        ))
    })
}

pub fn parse_direct_source(raw: &str) -> Result<EvidenceSource, CliError> {
    match raw {
        "lesson" => Ok(EvidenceSource::Lesson),
        "review" => Ok(EvidenceSource::Review),
        _ => Err(CliError::new(format!(
            "--source must be one of lesson|review, got '{raw}'"
        ))),
    }
}

#[allow(clippy::too_many_arguments)]
pub fn evidence_add(
    store: &SqliteStore,
    topic_id: &str,
    score: Score,
    kind: ActivityKind,
    source: EvidenceSource,
    hints_used: usize,
    note: String,
    goal_id: Option<String>,
    now: DateTime<Utc>,
) -> Result<Output, CliError> {
    store.transaction_with(|s| {
        let topic = get_active_topic(s, topic_id)?;
        if let Some(ref gid) = goal_id {
            get_goal(s, gid)?;
        }
        let before = s
            .get_mastery(&topic.id)?
            .unwrap_or_else(|| new_mastery(&topic.id));
        if kind == ActivityKind::Confirm && !CONFIRMABLE_STATES.contains(&before.state) {
            return Err(CliError::new(format!(
                "--kind confirm is only for unverified topics (unknown|inferred-known|inferred-unknown); '{}' is {}",
                topic.id,
                before.state.as_str()
            )));
        }
        let history = s.list_evidence(&topic.id)?;
        let stage = if kind == ActivityKind::Stage && before.state != TopicState::Mastered {
            Some(before.current_stage)
        } else {
            None
        };
        let ev = Evidence {
            topic_id: topic.id.clone(),
            at: now,
            source,
            kind,
            stage,
            score,
            hints_used,
            note,
        };
        s.append_evidence(&ev)?;
        let res = apply_evidence(
            &before,
            &ev,
            now,
            &EvidenceContext {
                stage_count: topic.stages.len(),
                history: &history,
            },
        )?;
        let mastery = res.mastery;
        s.upsert_mastery(&mastery)?;

        let mut credited = Vec::new();
        if effective_score(ev.score, ev.hints_used) == Score::Full {
            let all_edges = s.list_all_edges()?;
            let masteries = mastery_map(s, None)?;
            let credit = implicit_credit(&all_edges, &masteries, &topic.id, now);
            for m in &credit.masteries {
                credited.push(m.topic_id.clone());
                s.upsert_mastery(m)?;
            }
            for e in &credit.evidence {
                s.append_evidence(e)?;
            }
        }
        if let Some(ref gid) = goal_id {
            s.touch_goal(gid, now)?;
        }

        let became_mastered =
            before.state != TopicState::Mastered && mastery.state == TopicState::Mastered;
        let stage_str = stage_label(Some(&mastery), topic.stages.len());
        let mut lines = vec![line(
            "topic",
            &[
                f("id", topic.id.as_str()),
                f("state", mastery.state.as_str()),
                f("stage", stage_str.as_str()),
            ],
        )];
        if became_mastered {
            lines.push(line("", &[f("mastered", true)]));
        }

        let mut prereqs_json = Vec::new();
        if res.flags.prereqs_to_check {
            let edges = s.list_edges_for(std::slice::from_ref(&topic.id))?;
            let prereq_ids: Vec<TopicId> = edges.iter().map(|e| e.prereq_id.clone()).collect();
            let states = mastery_map(s, Some(&prereq_ids))?;
            lines.push(line("", &[f("prereqs_to_check", true)]));
            for e in edges {
                let st = state_of(&states, &e.prereq_id);
                let edge_src = e
                    .evidence
                    .as_ref()
                    .map(|ev| ev.source_id.as_str())
                    .unwrap_or("inferred");
                if st != TopicState::Mastered || edge_src == "inferred" {
                    lines.push(line(
                        "prereq",
                        &[
                            f("id", e.prereq_id.as_str()),
                            f("state", st.as_str()),
                            f("edge", edge_src),
                        ],
                    ));
                    prereqs_json.push(json!({
                        "id": e.prereq_id,
                        "state": st.as_str(),
                        "edge": edge_src,
                    }));
                }
            }
        }
        for id in &credited {
            lines.push(line("credited", &[f("id", id.as_str())]));
        }

        Ok(output(
            lines,
            json!({
                "topicId": topic.id,
                "state": mastery.state.as_str(),
                "stage": stage_str,
                "mastered": became_mastered,
                "prereqsToCheck": res.flags.prereqs_to_check,
                "prereqs": prereqs_json,
                "credited": credited,
            }),
        ))
    })
}

fn review_line(store: &SqliteStore, item: &DueItem) -> Result<String, CliError> {
    let title = get_topic(store, &item.topic_id)?.title;
    let r = format!("{:.2}", item.retrievability);
    Ok(line(
        "review",
        &[
            f("id", item.topic_id.as_str()),
            f("title", title.as_str()),
            f("retrievability", r),
        ],
    ))
}

pub fn next_cmd(
    store: &SqliteStore,
    goal_id: &str,
    now: DateTime<Utc>,
) -> Result<Output, CliError> {
    let goal = get_goal(store, goal_id)?;
    let view = goal_view(store, goal.clone(), None)?;
    let due_items = due_list(store, now)?;
    let needs_recheck = recheck(store, due_items.len(), now)?;
    let recheck_items = if needs_recheck {
        pick_recheck(&due_items, &view.subgraph)
    } else {
        Vec::new()
    };
    let front = frontier(&view.subgraph, &view.masteries, &view.stage_counts);
    let review = if needs_recheck {
        None
    } else {
        pick_review(&due_items, &view.subgraph, &front)
    };
    let plan = next_step(store, &view, now)?;
    let transfer_pending: Vec<_> = plan
        .waiting
        .iter()
        .map(|p| {
            json!({
                "topicId": p.topic_id,
                "readyOn": p.ready_on,
            })
        })
        .collect();

    let mut lines = Vec::new();
    if needs_recheck {
        lines.push(line("", &[f("recheck", true)]));
    }
    for d in &recheck_items {
        let title = get_topic(store, &d.topic_id)?.title;
        let r = format!("{:.2}", d.retrievability);
        lines.push(line(
            "recheck",
            &[
                f("id", d.topic_id.as_str()),
                f("title", title.as_str()),
                f("r", r),
            ],
        ));
    }
    if !recheck_items.is_empty() {
        lines.push(line("", &[f("recheck_stop_after_misses", MAX_MISSES)]));
    }
    if let Some(ref rev) = review {
        lines.push(review_line(store, rev)?);
    }
    for p in &plan.waiting {
        lines.push(line(
            "transfer_pending",
            &[
                f("id", p.topic_id.as_str()),
                f("ready", p.ready_on.as_str()),
            ],
        ));
    }
    let recheck_json = if needs_recheck {
        json!({
            "topics": recheck_items,
            "stopAfterMisses": MAX_MISSES,
        })
    } else {
        serde_json::Value::Null
    };

    let Some(step) = plan.step else {
        let complete = plan.waiting.is_empty();
        if complete {
            lines.push(line("goal complete", &[f("id", goal.id.as_str())]));
        }
        return Ok(output(
            lines,
            json!({
                "goalId": goal.id,
                "recheck": recheck_json,
                "review": review,
                "transferPending": transfer_pending,
                "complete": complete,
                "next": null,
            }),
        ));
    };

    let topic = step.topic;
    let label = step.label;
    let stage_text = if label == "transfer" {
        None
    } else {
        topic.stages.get(step.stage).cloned()
    };
    let prereq_ids: Vec<String> = view
        .edges
        .iter()
        .filter(|e| e.topic_id == topic.id)
        .map(|e| e.prereq_id.clone())
        .collect();
    let confirm_ids: Vec<TopicId> = prereq_ids
        .into_iter()
        .filter(|id| state_of(&view.masteries, id) == TopicState::InferredKnown)
        .collect();
    let confirm_topics = store.list_topics(&confirm_ids)?;
    let confirm_json: Vec<_> = confirm_topics
        .iter()
        .map(|t| json!({ "id": t.id, "title": t.title }))
        .collect();

    struct SourceView {
        id: String,
        role: crate::core::types::TopicSourceRole,
        title: String,
        url: String,
        locator: Option<String>,
    }

    let links = store.list_topic_sources(&topic.id)?;
    let mut sources_json = Vec::with_capacity(links.len());
    for l in &links {
        let s = get_source(store, &l.source_id)?;
        let loc = l.locator.clone().or(s.locator.clone());
        sources_json.push(SourceView {
            id: s.id,
            role: l.role,
            title: s.title,
            url: s.url,
            locator: loc,
        });
    }

    lines.push(line(
        "next",
        &[
            f("topic", topic.id.as_str()),
            f("title", topic.title.as_str()),
            f("stage", label.as_str()),
        ],
    ));
    lines.push(line("", &[f("can_do", topic.can_do.as_str())]));
    if let Some(ref st) = stage_text {
        lines.push(line("", &[f("stage_text", st.as_str())]));
    }
    for c in &confirm_topics {
        lines.push(line(
            "confirm",
            &[
                f("id", c.id.as_str()),
                f("title", c.title.as_str()),
                f("state", "inferred-known"),
            ],
        ));
    }
    for s in &sources_json {
        lines.push(line(
            "source",
            &[
                f("id", s.id.as_str()),
                f("role", s.role.as_str()),
                f("title", s.title.as_str()),
                f("url", s.url.as_str()),
                f_opt("locator", s.locator.as_deref()),
            ],
        ));
    }

    let sources_val: Vec<_> = sources_json
        .iter()
        .map(|s| {
            json!({
                "id": s.id,
                "role": s.role.as_str(),
                "title": s.title,
                "url": s.url,
                "locator": s.locator,
            })
        })
        .collect();

    Ok(output(
        lines,
        json!({
            "goalId": goal.id,
            "recheck": recheck_json,
            "review": review,
            "transferPending": transfer_pending,
            "complete": false,
            "next": {
                "topicId": topic.id,
                "title": topic.title,
                "canDo": topic.can_do,
                "stage": label,
                "stageText": stage_text,
                "confirm": confirm_json,
                "sources": sources_val,
            },
        }),
    ))
}

pub fn due_cmd(
    store: &SqliteStore,
    goal_id: Option<String>,
    now: DateTime<Utc>,
) -> Result<Output, CliError> {
    let goal = match goal_id {
        Some(ref gid) => Some(get_goal(store, gid)?),
        None => None,
    };
    let items = due_list(store, now)?;
    let ids: Vec<TopicId> = items.iter().map(|d| d.topic_id.clone()).collect();
    let titles: HashMap<TopicId, String> = store
        .list_topics(&ids)?
        .into_iter()
        .map(|t| (t.id, t.title))
        .collect();

    let mut lines = vec![line("", &[f("due", items.len())])];
    for d in &items {
        let title = titles.get(&d.topic_id).unwrap_or(&d.topic_id);
        let r = format!("{:.2}", d.retrievability);
        lines.push(line(
            "topic",
            &[
                f("id", d.topic_id.as_str()),
                f("title", title.as_str()),
                f("retrievability", r),
            ],
        ));
    }

    let mut review = None;
    if let Some(g) = goal {
        let view = goal_view(store, g, None)?;
        let front = frontier(&view.subgraph, &view.masteries, &view.stage_counts);
        review = pick_review(&items, &view.subgraph, &front);
        if let Some(ref rev) = review {
            lines.push(review_line(store, rev)?);
        }
    }

    Ok(output(
        lines,
        json!({ "due": items, "review": review }),
    ))
}

pub fn roadmap_cmd(
    store: &SqliteStore,
    goal_id: &str,
    save: bool,
    reason: Option<String>,
    now: DateTime<Utc>,
) -> Result<Output, CliError> {
    let goal = get_goal(store, goal_id)?;
    let reason = if save {
        let r = reason.filter(|s| !s.trim().is_empty()).ok_or_else(|| {
            CliError::new("missing --reason")
        })?;
        Some(r)
    } else {
        None
    };

    let view = goal_view(store, goal.clone(), None)?;
    let order = build_roadmap(&view.subgraph);
    let topics = store.list_topics(&order)?;
    let items: Vec<_> = topics
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let st = state_of(&view.masteries, &t.id);
            json!({
                "n": i + 1,
                "id": t.id,
                "state": st.as_str(),
                "title": t.title,
            })
        })
        .collect();
    let mut lines: Vec<String> = topics
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let tag = (i + 1).to_string();
            let st = state_of(&view.masteries, &t.id);
            line(
                &tag,
                &[
                    f("id", t.id.as_str()),
                    f("state", st.as_str()),
                    f("title", t.title.as_str()),
                ],
            )
        })
        .collect();

    let Some(reason) = reason else {
        return Ok(output(
            lines,
            json!({ "goalId": goal.id, "topics": items }),
        ));
    };

    store.transaction_with(|s| {
        let previous = s.latest_roadmap(&goal.id)?;
        let version = previous.as_ref().map(|p| p.version + 1).unwrap_or(1);
        s.add_roadmap(&RoadmapSnapshot {
            goal_id: goal.id.clone(),
            version,
            topic_ids: order.clone(),
            reason: reason.clone(),
            at: now,
        })?;
        lines.push(line(
            "saved",
            &[f("version", version), f("reason", reason.as_str())],
        ));
        let diff = previous
            .as_ref()
            .map(|prev| diff_roadmap(&prev.topic_ids, &order));
        if let Some(ref d) = diff {
            for id in &d.added {
                lines.push(line("added", &[f("id", id.as_str())]));
            }
            for id in &d.removed {
                lines.push(line("removed", &[f("id", id.as_str())]));
            }
            for m in &d.moved {
                lines.push(line(
                    "moved",
                    &[
                        f("id", m.topic_id.as_str()),
                        f("from", m.from + 1),
                        f("to", m.to + 1),
                    ],
                ));
            }
            if d.added.is_empty() && d.removed.is_empty() && d.moved.is_empty() {
                lines.push(line("", &[f("changes", "none")]));
            }
        }
        Ok(output(
            lines,
            json!({
                "goalId": goal.id,
                "topics": items,
                "saved": { "version": version, "reason": reason },
                "diff": diff,
            }),
        ))
    })
}
