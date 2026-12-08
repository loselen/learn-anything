//! `topic add | find | show | split | merge`

use serde_json::json;

use crate::core::graph::would_create_cycle;
use crate::core::schedule::{due_at, retrievability_at};
use crate::core::types::{Edge, Topic, TopicId};
use crate::quote::EdgeVerifier;
use crate::store::SqliteStore;

use crate::cli::output::{f, f_opt, line, output, CliError, Output};
use crate::cli::shared::{
    day, get_active_topic, get_topic, mastery_map, stage_label, state_of, unique_id,
};
use chrono::{DateTime, Utc};

pub fn validate_stages(list: Vec<String>, name: &str) -> Result<Vec<String>, CliError> {
    if list.len() < 2 || list.len() > 3 || list.iter().any(|s| s.trim().is_empty()) {
        return Err(CliError::new(format!(
            "give 2–3 --{name} values (stages of increasing difficulty), got {}",
            list.len()
        )));
    }
    Ok(list)
}

pub fn create_topic(
    store: &SqliteStore,
    title: String,
    can_do: String,
    subject: String,
    stages: Vec<String>,
    now: DateTime<Utc>,
) -> Result<Topic, CliError> {
    let id = unique_id(&title, "topic", |x| {
        store.get_topic(x).ok().flatten().is_some()
    });
    let topic = Topic {
        id,
        title,
        can_do,
        subject,
        stages,
        created_at: now,
        merged_into: None,
    };
    store.add_topic(&topic)?;
    Ok(topic)
}

pub fn topic_add(
    store: &SqliteStore,
    title: String,
    can_do: String,
    subject: String,
    stages: Vec<String>,
    now: DateTime<Utc>,
) -> Result<Output, CliError> {
    let stages = validate_stages(stages, "stage")?;
    let topic = create_topic(store, title, can_do, subject, stages, now)?;
    Ok(output(
        vec![line("", &[f("id", topic.id.as_str())])],
        json!({ "id": topic.id }),
    ))
}

pub fn topic_find(store: &SqliteStore, text: &str) -> Result<Output, CliError> {
    if text.trim().is_empty() {
        return Err(CliError::new("missing <text>"));
    }
    let found = store.find_topic_candidates(text, 5)?;
    let ids: Vec<TopicId> = found.iter().map(|t| t.id.clone()).collect();
    let masteries = mastery_map(store, Some(&ids))?;
    let items: Vec<_> = found
        .iter()
        .map(|t| {
            let state = state_of(&masteries, &t.id);
            json!({
                "id": t.id,
                "title": t.title,
                "canDo": t.can_do,
                "state": state.as_str(),
            })
        })
        .collect();
    let lines: Vec<String> = if items.is_empty() {
        vec!["no matches".to_string()]
    } else {
        found
            .iter()
            .map(|t| {
                let state = state_of(&masteries, &t.id);
                line(
                    "topic",
                    &[
                        f("id", t.id.as_str()),
                        f("title", t.title.as_str()),
                        f("can_do", t.can_do.as_str()),
                        f("state", state.as_str()),
                    ],
                )
            })
            .collect()
    };
    Ok(output(lines, serde_json::Value::Array(items)))
}

pub fn topic_show(
    store: &SqliteStore,
    topic_id: &str,
    now: DateTime<Utc>,
) -> Result<Output, CliError> {
    let topic = get_topic(store, topic_id)?;
    let mastery = store.get_mastery(&topic.id)?;
    let state = mastery
        .as_ref()
        .map(|m| m.state.as_str())
        .unwrap_or("unknown");
    let stage = stage_label(mastery.as_ref(), topic.stages.len());
    let current = mastery.as_ref().map(|m| m.current_stage).unwrap_or(0);
    let stage_text = if state != "mastered" {
        topic.stages.get(current).cloned()
    } else {
        None
    };

    let edges = store.list_all_edges()?;
    let prereq_edges: Vec<&Edge> = edges.iter().filter(|e| e.topic_id == topic.id).collect();
    let dependent_ids: Vec<String> = edges
        .iter()
        .filter(|e| e.prereq_id == topic.id)
        .map(|e| e.topic_id.clone())
        .collect();
    let mut related_ids: Vec<String> = prereq_edges.iter().map(|e| e.prereq_id.clone()).collect();
    related_ids.extend(dependent_ids.iter().cloned());
    let masteries = mastery_map(store, Some(&related_ids))?;

    struct PrereqView {
        id: String,
        state: crate::core::types::TopicState,
        edge: String,
        unverified: bool,
    }

    let mut verifier = EdgeVerifier::new(store);
    let prereqs: Vec<PrereqView> = prereq_edges
        .iter()
        .map(|e| {
            let edge_src = e
                .evidence
                .as_ref()
                .map(|ev| ev.source_id.as_str())
                .unwrap_or("inferred");
            let unverified = e.evidence.is_some() && !verifier.is_verified(e);
            PrereqView {
                id: e.prereq_id.clone(),
                state: state_of(&masteries, &e.prereq_id),
                edge: edge_src.to_string(),
                unverified,
            }
        })
        .collect();

    let dependents: Vec<_> = dependent_ids
        .iter()
        .map(|id| (id.clone(), state_of(&masteries, id)))
        .collect();
    let sources = store.list_topic_sources(&topic.id)?;
    let all_ev = store.list_evidence(&topic.id)?;
    let evidence = if all_ev.len() > 5 {
        &all_ev[all_ev.len() - 5..]
    } else {
        &all_ev[..]
    };

    let r = mastery.as_ref().and_then(|m| retrievability_at(m, now));
    let due_date = mastery.as_ref().and_then(due_at);
    let memory = if state == "mastered" {
        mastery.as_ref().and_then(|m| {
            m.stability.map(|s| {
                json!({
                    "stability": s,
                    "retrievability": r,
                    "due": due_date,
                })
            })
        })
    } else {
        None
    };

    let mut lines = vec![
        line(
            "topic",
            &[
                f("id", topic.id.as_str()),
                f("title", topic.title.as_str()),
                f("subject", topic.subject.as_str()),
                f("state", state),
                f("stage", stage.as_str()),
            ],
        ),
        line("", &[f("can_do", topic.can_do.as_str())]),
    ];
    if let Some(ref merged) = topic.merged_into {
        lines.push(line("", &[f("merged_into", merged.as_str())]));
    }
    if let Some(ref st) = stage_text {
        lines.push(line("", &[f("stage_text", st.as_str())]));
    }
    if let Some(ref mem) = memory {
        let stab = format!("{:.2}", mem["stability"].as_f64().unwrap_or(0.0));
        let retr = r.map(|v| format!("{v:.2}"));
        let due_str = due_date.map(day);
        lines.push(line(
            "memory",
            &[
                f("stability", stab),
                f_opt("retrievability", retr),
                f_opt("due", due_str),
            ],
        ));
    }
    for p in &prereqs {
        let mut l = line(
            "prereq",
            &[
                f("id", p.id.as_str()),
                f("state", p.state.as_str()),
                f("edge", p.edge.as_str()),
            ],
        );
        if p.unverified {
            l.push_str(" unverified");
        }
        lines.push(l);
    }
    for (id, st) in &dependents {
        lines.push(line(
            "dependent",
            &[f("id", id.as_str()), f("state", st.as_str())],
        ));
    }
    for s in &sources {
        lines.push(line(
            "source",
            &[
                f("id", s.source_id.as_str()),
                f("role", s.role.as_str()),
                f_opt("locator", s.locator.as_deref()),
            ],
        ));
    }
    for e in evidence {
        let at_str = day(e.at);
        let stage_num = e.stage.map(|s| s + 1);
        let note = if e.note.is_empty() {
            None
        } else {
            Some(e.note.as_str())
        };
        lines.push(line(
            "evidence",
            &[
                f("at", at_str),
                f("source", e.source.as_str()),
                f("kind", e.kind.as_str()),
                f_opt("stage", stage_num),
                f("score", e.score.as_str()),
                f("hints", e.hints_used),
                f_opt("note", note),
            ],
        ));
    }

    let prereqs_json: Vec<_> = prereqs
        .iter()
        .map(|p| {
            json!({
                "id": p.id,
                "state": p.state.as_str(),
                "edge": p.edge,
                "unverified": p.unverified,
            })
        })
        .collect();
    let dependents_json: Vec<_> = dependents
        .iter()
        .map(|(id, st)| json!({ "id": id, "state": st.as_str() }))
        .collect();

    let mut obj = serde_json::to_value(&topic).unwrap();
    let map = obj.as_object_mut().unwrap();
    map.insert("state".into(), json!(state));
    map.insert("stage".into(), json!(stage));
    map.insert("stageText".into(), json!(stage_text));
    map.insert("memory".into(), memory.unwrap_or(serde_json::Value::Null));
    map.insert("prereqs".into(), json!(prereqs_json));
    map.insert("dependents".into(), json!(dependents_json));
    map.insert("sources".into(), serde_json::to_value(&sources).unwrap());
    map.insert("evidence".into(), serde_json::to_value(evidence).unwrap());
    Ok(output(lines, obj))
}

pub fn topic_split(
    store: &SqliteStore,
    topic_id: &str,
    stage_num: usize,
    title: String,
    can_do: String,
    stage_texts: Vec<String>,
    now: DateTime<Utc>,
) -> Result<Output, CliError> {
    let stage_texts = validate_stages(stage_texts, "stage-text")?;
    store.transaction_with(|s| {
        let original = get_active_topic(s, topic_id)?;
        let count = original.stages.len();
        if count < 2 {
            return Err(CliError::new(format!(
                "topic '{}' has only one stage left; nothing to split",
                original.id
            )));
        }
        if stage_num < 1 || stage_num > count {
            return Err(CliError::new(format!(
                "--stage must be 1–{count} for topic '{}', got {stage_num}",
                original.id
            )));
        }
        let removed = stage_num - 1;
        let promoted = create_topic(
            s,
            title,
            can_do,
            original.subject.clone(),
            stage_texts,
            now,
        )?;
        let remaining: Vec<String> = original
            .stages
            .iter()
            .enumerate()
            .filter(|&(i, _)| i != removed)
            .map(|(_, st)| st.clone())
            .collect();
        let mut updated_topic = original.clone();
        updated_topic.stages = remaining.clone();
        s.update_topic(&updated_topic)?;
        if let Some(mut mastery) = s.get_mastery(&original.id)? {
            if removed < mastery.current_stage {
                mastery.current_stage -= 1;
                s.upsert_mastery(&mastery)?;
            }
        }
        s.add_edge(&Edge {
            topic_id: original.id.clone(),
            prereq_id: promoted.id.clone(),
            evidence: None,
            encompass: 0.0,
        })?;
        let updated_mastery = s.get_mastery(&original.id)?;
        let stage = stage_label(updated_mastery.as_ref(), remaining.len());
        Ok(output(
            vec![
                line("", &[f("id", promoted.id.as_str())]),
                line(
                    "topic",
                    &[
                        f("id", original.id.as_str()),
                        f("stages", remaining.len()),
                        f("stage", stage.as_str()),
                    ],
                ),
            ],
            json!({
                "id": promoted.id,
                "original": {
                    "id": original.id,
                    "stages": remaining,
                    "stage": stage,
                }
            }),
        ))
    })
}

/// Helper to run a closure inside `store.transaction` while returning `CliError`.
/// Note: `SqliteStore::transaction` requires `Err(StoreError)`, so we use `topic_split` / `topic_merge`
/// with explicit `CliError` or a transaction helper.
pub fn topic_merge(store: &SqliteStore, keep_id: &str, drop_id: &str) -> Result<Output, CliError> {
    let keep = get_active_topic(store, keep_id)?;
    let drop = get_active_topic(store, drop_id)?;
    if keep.id == drop.id {
        return Err(CliError::new("cannot merge a topic into itself"));
    }

    store.transaction_with(|s| {
            let all = s.list_all_edges()?;
            let touching: Vec<Edge> = all
                .into_iter()
                .filter(|e| e.topic_id == drop.id || e.prereq_id == drop.id)
                .collect();
            for e in &touching {
                s.remove_edge(&e.topic_id, &e.prereq_id)?;
            }

            let mut repointed: Vec<Edge> = Vec::new();
            let mut skipped: Vec<(String, String, &'static str)> = Vec::new();
            for e in touching {
                let moved = Edge {
                    topic_id: if e.topic_id == drop.id {
                        keep.id.clone()
                    } else {
                        e.topic_id
                    },
                    prereq_id: if e.prereq_id == drop.id {
                        keep.id.clone()
                    } else {
                        e.prereq_id
                    },
                    evidence: e.evidence,
                    encompass: e.encompass,
                };
                let current = s.list_all_edges()?;
                let reason: Option<&'static str> = if moved.topic_id == moved.prereq_id {
                    Some("self")
                } else if current
                    .iter()
                    .any(|x| x.topic_id == moved.topic_id && x.prereq_id == moved.prereq_id)
                {
                    Some("duplicate")
                } else if would_create_cycle(&current, &moved.topic_id, &moved.prereq_id) {
                    Some("cycle")
                } else {
                    None
                };
                match reason {
                    None => {
                        s.add_edge(&moved)?;
                        repointed.push(moved);
                    }
                    Some(r) => {
                        skipped.push((moved.topic_id, moved.prereq_id, r));
                    }
                }
            }

            let keep_links = s.list_topic_sources(&keep.id)?;
            let links = s.list_topic_sources(&drop.id)?;
            let mut moved_links = Vec::new();
            for l in &links {
                let already_in_keep = keep_links
                    .iter()
                    .any(|k| k.source_id == l.source_id && k.role == l.role);
                let already_in_moved = moved_links
                    .iter()
                    .any(|k: &crate::core::types::TopicSourceLink| {
                        k.source_id == l.source_id && k.role == l.role
                    });
                if !already_in_keep && !already_in_moved {
                    let mut nl = l.clone();
                    nl.topic_id = keep.id.clone();
                    moved_links.push(nl);
                }
            }
            for l in &links {
                s.unlink_topic_source(&drop.id, &l.source_id, l.role)?;
            }
            for l in &moved_links {
                s.link_topic_source(l)?;
            }

            let keep_mastery = s.get_mastery(&keep.id)?;
            let drop_mastery = s.get_mastery(&drop.id)?;
            let mastery_copied = drop_mastery.is_some()
                && (keep_mastery.is_none()
                    || keep_mastery.as_ref().is_some_and(|m| m.state == crate::core::types::TopicState::Unknown));
            if mastery_copied {
                if let Some(mut dm) = drop_mastery.clone() {
                    dm.topic_id = keep.id.clone();
                    s.upsert_mastery(&dm)?;
                }
            }

            let mut updated_drop = drop.clone();
            updated_drop.merged_into = Some(keep.id.clone());
            s.update_topic(&updated_drop)?;

            let mut lines = vec![line(
                "merged",
                &[f("drop", drop.id.as_str()), f("into", keep.id.as_str())],
            )];
            for e in &repointed {
                lines.push(line(
                    "edge",
                    &[f("topic", e.topic_id.as_str()), f("prereq", e.prereq_id.as_str())],
                ));
            }
            for (t, p, r) in &skipped {
                lines.push(line(
                    "skipped",
                    &[f("topic", t.as_str()), f("prereq", p.as_str()), f("reason", *r)],
                ));
            }
            for l in &moved_links {
                lines.push(line(
                    "link",
                    &[f("source", l.source_id.as_str()), f("role", l.role.as_str())],
                ));
            }
            if mastery_copied {
                if let Some(ref dm) = drop_mastery {
                    lines.push(line(
                        "mastery",
                        &[f("from", drop.id.as_str()), f("state", dm.state.as_str())],
                    ));
                }
            }

            Ok(output(
                lines,
                json!({
                    "masteryCopied": mastery_copied,
                    "drop": drop.id,
                    "into": keep.id,
                    "edges": repointed.iter().map(|e| json!({ "topicId": e.topic_id, "prereqId": e.prereq_id })).collect::<Vec<_>>(),
                    "skipped": skipped.iter().map(|(t, p, r)| json!({ "topicId": t, "prereqId": p, "reason": r })).collect::<Vec<_>>(),
                    "links": moved_links.iter().map(|l| json!({ "sourceId": l.source_id, "role": l.role.as_str() })).collect::<Vec<_>>(),
                }),
            ))
        })
}
