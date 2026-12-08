//! `goal add | list | show | delete`, plus the next-step summary shared with `status`.

use std::collections::HashMap;

use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::json;

use crate::core::constants::depth_bloom;
use crate::core::frontier::{next, pending_transfers, PendingTransfer};
use crate::core::types::{Goal, GoalDepth, Topic, TopicState};
use crate::store::SqliteStore;

use crate::cli::output::{f, line, output, CliError, Output, Val};
use crate::cli::shared::{
    days_ago, get_active_topic, get_goal, get_topic, goal_view, stage_label, state_of, unique_id,
    GoalView,
};

const STATES: [TopicState; 5] = [
    TopicState::Mastered,
    TopicState::Learning,
    TopicState::InferredKnown,
    TopicState::InferredUnknown,
    TopicState::Unknown,
];

pub struct StepSummary {
    pub topic: Topic,
    pub stage: usize,
    pub label: String,
}

pub struct GoalPlan {
    pub step: Option<StepSummary>,
    pub waiting: Vec<PendingTransfer>,
}

/// The goal's next step plus the transfers still waiting; complete when both are empty.
pub fn next_step(
    store: &SqliteStore,
    view: &GoalView,
    now: DateTime<Utc>,
) -> Result<GoalPlan, CliError> {
    let ctx = view.plan_context(now);
    let waiting: Vec<PendingTransfer> = pending_transfers(&view.subgraph, &view.masteries, &ctx)
        .into_iter()
        .filter(|p| !p.ready)
        .collect();
    let step = next(&view.target_id, &view.edges, &view.masteries, &ctx);
    let Some(step) = step else {
        return Ok(GoalPlan {
            step: None,
            waiting,
        });
    };
    let topic = get_topic(store, &step.topic_id)?;
    let label = stage_label(view.masteries.get(&topic.id), topic.stages.len());
    Ok(GoalPlan {
        step: Some(StepSummary {
            topic,
            stage: step.stage,
            label,
        }),
        waiting,
    })
}

pub fn plan_fields<'a>(plan: &'a GoalPlan) -> Vec<(&'a str, Option<Val<'a>>)> {
    if let Some(ref step) = plan.step {
        return vec![
            f("topic", step.topic.id.as_str()),
            f("title", step.topic.title.as_str()),
            f("stage", step.label.as_str()),
        ];
    }
    if let Some(first) = plan.waiting.first() {
        return vec![
            f("transfer_pending", first.topic_id.as_str()),
            f("ready", first.ready_on.as_str()),
        ];
    }
    vec![f("complete", true)]
}

pub fn plan_json(plan: &GoalPlan) -> serde_json::Value {
    let next_val = plan.step.as_ref().map(|step| {
        json!({
            "topicId": step.topic.id,
            "title": step.topic.title,
            "stage": step.label,
        })
    });
    let waiting_val: Vec<_> = plan
        .waiting
        .iter()
        .map(|p| {
            json!({
                "topicId": p.topic_id,
                "readyOn": p.ready_on,
            })
        })
        .collect();
    json!({
        "next": next_val,
        "transferPending": waiting_val,
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoalSummary {
    pub id: String,
    pub target: String,
    pub depth: GoalDepth,
    pub last_touched_at: DateTime<Utc>,
    pub touched: String,
    pub mastered: usize,
    pub total: usize,
}

pub fn goal_summary(view: &GoalView, now: DateTime<Utc>) -> GoalSummary {
    GoalSummary {
        id: view.goal.id.clone(),
        target: view.goal.target.clone(),
        depth: view.goal.depth,
        last_touched_at: view.goal.last_touched_at,
        touched: days_ago(view.goal.last_touched_at, now),
        mastered: view.mastered_count(),
        total: view.subgraph.nodes.len(),
    }
}

pub fn parse_depth(raw: &str) -> Result<GoalDepth, CliError> {
    GoalDepth::parse(raw).ok_or_else(|| {
        CliError::new(format!("--depth must be one of gist|use|master, got '{raw}'"))
    })
}

pub fn goal_add(
    store: &SqliteStore,
    target: &str,
    text: &str,
    why: &str,
    depth: GoalDepth,
    now: DateTime<Utc>,
) -> Result<Output, CliError> {
    let target_topic = get_active_topic(store, target)?;
    let id = unique_id(text, "goal", |x| store.get_goal(x).ok().flatten().is_some());
    let bloom = depth_bloom(depth);
    let goal = Goal {
        id: id.clone(),
        target_id: target_topic.id,
        why: why.to_string(),
        target: text.to_string(),
        depth,
        bloom,
        created_at: now,
        last_touched_at: now,
    };
    store.add_goal(&goal)?;
    Ok(output(
        vec![line("", &[f("id", id.as_str()), f("bloom", bloom.as_str())])],
        json!({ "id": id, "bloom": bloom.as_str() }),
    ))
}

pub fn goal_list(store: &SqliteStore, now: DateTime<Utc>) -> Result<Output, CliError> {
    let edges = store.list_all_edges()?;
    let goals = store.list_goals()?;
    let mut summaries = Vec::with_capacity(goals.len());
    for g in goals {
        let view = goal_view(store, g, Some(edges.clone()))?;
        summaries.push(goal_summary(&view, now));
    }
    let lines: Vec<String> = if summaries.is_empty() {
        vec!["no goals yet".to_string()]
    } else {
        summaries
            .iter()
            .map(|g| {
                let mastered = format!("{}/{}", g.mastered, g.total);
                line(
                    "goal",
                    &[
                        f("id", g.id.as_str()),
                        f("target", g.target.as_str()),
                        f("depth", g.depth.as_str()),
                        f("touched", g.touched.as_str()),
                        f("mastered", mastered),
                    ],
                )
            })
            .collect()
    };
    Ok(output(lines, serde_json::to_value(&summaries).unwrap()))
}

pub fn goal_show(store: &SqliteStore, goal_id: &str, now: DateTime<Utc>) -> Result<Output, CliError> {
    let goal = get_goal(store, goal_id)?;
    let view = goal_view(store, goal.clone(), None)?;
    let mut counts: HashMap<&'static str, usize> = HashMap::new();
    counts.insert("total", view.subgraph.nodes.len());
    for s in STATES {
        counts.insert(s.as_str(), 0);
    }
    for id in &view.subgraph.nodes {
        let st = state_of(&view.masteries, id).as_str();
        *counts.entry(st).or_insert(0) += 1;
    }
    let plan = next_step(store, &view, now)?;
    let touched = days_ago(goal.last_touched_at, now);
    let lines = vec![
        line(
            "goal",
            &[
                f("id", goal.id.as_str()),
                f("topic", view.target_id.as_str()),
                f("depth", goal.depth.as_str()),
                f("bloom", goal.bloom.as_str()),
                f("touched", touched),
            ],
        ),
        line("", &[f("target", goal.target.as_str())]),
        line("", &[f("why", goal.why.as_str())]),
        line(
            "states",
            &[
                f("total", counts["total"]),
                f("mastered", counts["mastered"]),
                f("learning", counts["learning"]),
                f("inferred-known", counts["inferred-known"]),
                f("inferred-unknown", counts["inferred-unknown"]),
                f("unknown", counts["unknown"]),
            ],
        ),
        line("next", &plan_fields(&plan)),
    ];
    let mut json_obj = serde_json::to_value(&goal).unwrap();
    let map = json_obj.as_object_mut().unwrap();
    map.insert("targetId".into(), json!(view.target_id));
    map.insert("states".into(), json!(counts));
    let pj = plan_json(&plan);
    map.insert("next".into(), pj["next"].clone());
    map.insert("transferPending".into(), pj["transferPending"].clone());
    Ok(output(lines, json_obj))
}

pub fn goal_delete(store: &SqliteStore, goal_id: &str) -> Result<Output, CliError> {
    if !store.delete_goal(goal_id)? {
        return Err(CliError::new(format!(
            "no goal '{goal_id}' (list them with: learn goal list)"
        )));
    }
    Ok(output(
        vec![line("deleted", &[f("id", goal_id)])],
        json!({ "id": goal_id, "deleted": true }),
    ))
}
