//! `status`: the session-start summary (hard cap 25 lines).

use chrono::{DateTime, Utc};
use serde_json::json;

use crate::core::graph::goal_subgraph;
use crate::core::types::{Edge, Goal, GoalId};
use crate::quote::EdgeVerifier;
use crate::store::SqliteStore;

use crate::cli::output::{f, line, output, CliError, Output};
use crate::cli::shared::{due_list, goal_view, recheck, resolve_topic_id};

use super::goal::{goal_summary, next_step, plan_fields, plan_json};

const SHOWN_GOALS: usize = 5;

/// Goals with no edge in their subgraph whose quote is verified in its source, in goal-list order.
fn ungrounded_goals(
    store: &SqliteStore,
    goals: &[Goal],
    edges: &[Edge],
) -> Result<Vec<GoalId>, CliError> {
    let edge_map: std::collections::HashMap<(&str, &str), &Edge> = edges
        .iter()
        .map(|e| ((e.topic_id.as_str(), e.prereq_id.as_str()), e))
        .collect();
    let mut verifier = EdgeVerifier::new(store);
    let mut out = Vec::new();
    for g in goals {
        let target_id = resolve_topic_id(store, &g.target_id)?;
        let sub = goal_subgraph(edges, &target_id);
        let grounded = sub.edges.iter().any(|(t, p)| {
            edge_map
                .get(&(t.as_str(), p.as_str()))
                .is_some_and(|e| verifier.is_verified(e))
        });
        if !grounded {
            out.push(g.id.clone());
        }
    }
    Ok(out)
}

pub fn status(store: &SqliteStore, now: DateTime<Utc>) -> Result<Output, CliError> {
    let goals = store.list_goals()?;
    if goals.is_empty() {
        return Ok(output(
            vec!["no goals yet (create one with: learn goal add)".to_string()],
            json!({ "goals": [], "next": null, "due": 0, "recheck": false, "language": null }),
        ));
    }

    let edges = store.list_all_edges()?;
    let shown = &goals[..goals.len().min(SHOWN_GOALS)];
    let mut views = Vec::with_capacity(shown.len());
    for g in shown {
        views.push(goal_view(store, g.clone(), Some(edges.clone()))?);
    }
    let summaries: Vec<_> = views.iter().map(|v| goal_summary(v, now)).collect();
    let latest = views.first();
    let plan = match latest {
        Some(v) => Some(next_step(store, v, now)?),
        None => None,
    };
    let due_count = due_list(store, now)?.len();
    let needs_recheck = recheck(store, due_count, now)?;
    let language = store.get_profile()?.language;
    let more = goals.len() - views.len();
    let ungrounded = ungrounded_goals(store, &goals, &edges)?;

    let mut lines: Vec<String> = summaries
        .iter()
        .map(|g| {
            let mastered = format!("{}/{}", g.mastered, g.total);
            line(
                "goal",
                &[
                    f("id", g.id.as_str()),
                    f("target", g.target.as_str()),
                    f("touched", g.touched.as_str()),
                    f("mastered", mastered),
                ],
            )
        })
        .collect();
    if more > 0 {
        lines.push(format!(
            "{} (see: learn goal list)",
            line("", &[f("more_goals", more)])
        ));
    }
    if let (Some(latest_view), Some(ref p)) = (latest, &plan) {
        let mut fields = vec![f("goal", latest_view.goal.id.as_str())];
        fields.extend(plan_fields(p));
        lines.push(line("next", &fields));
    }
    if !ungrounded.is_empty() {
        lines.push(line("", &[f("ungrounded", ungrounded.join(","))]));
    }
    lines.push(line("", &[f("due", due_count)]));
    if needs_recheck {
        lines.push(line("", &[f("recheck", true)]));
    }
    if let Some(ref lang) = language {
        lines.push(line("", &[f("language", lang.as_str())]));
    }

    let next_json = match (latest, &plan) {
        (Some(latest_view), Some(p)) if p.step.is_some() => {
            let mut obj = plan_json(p)["next"].clone();
            if let Some(map) = obj.as_object_mut() {
                map.insert("goalId".into(), json!(latest_view.goal.id));
            }
            obj
        }
        _ => serde_json::Value::Null,
    };
    let transfer_pending = match &plan {
        Some(p) => plan_json(p)["transferPending"].clone(),
        None => json!([]),
    };

    Ok(output(
        lines,
        json!({
            "goals": summaries,
            "moreGoals": more,
            "next": next_json,
            "transferPending": transfer_pending,
            "ungrounded": ungrounded,
            "due": due_count,
            "recheck": needs_recheck,
            "language": language,
        }),
    ))
}
