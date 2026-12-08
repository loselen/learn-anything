//! `profile set | show`, `export`, `import`, `reset`

use std::fs;

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::core::types::{
    Edge, Evidence, Goal, Mastery, Profile, RoadmapSnapshot, Source, Topic, TopicSourceLink,
};
use crate::store::SqliteStore;

use crate::cli::output::{f, line, output, CliError, Output};

pub fn profile_set(store: &SqliteStore, language: Option<String>) -> Result<Output, CliError> {
    let Some(lang) = language else {
        return Err(CliError::new(
            "missing --language (a language code; \"\" clears it)",
        ));
    };
    let trimmed = lang.trim();
    let profile = Profile {
        language: if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        },
    };
    store.set_profile(&profile)?;
    Ok(output(
        vec![line("", &[f("language", profile.language.as_deref())])],
        serde_json::to_value(&profile).unwrap(),
    ))
}

pub fn profile_show(store: &SqliteStore) -> Result<Output, CliError> {
    let profile = store.get_profile()?;
    Ok(output(
        vec![line("", &[f("language", profile.language.as_deref())])],
        serde_json::to_value(&profile).unwrap(),
    ))
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Dump {
    pub format: String,
    pub version: u32,
    pub profile: Profile,
    pub topics: Vec<Topic>,
    pub sources: Vec<Source>,
    pub edges: Vec<Edge>,
    pub goals: Vec<Goal>,
    pub links: Vec<TopicSourceLink>,
    pub mastery: Vec<Mastery>,
    pub evidence: Vec<Evidence>,
    pub roadmaps: Vec<RoadmapSnapshot>,
}

fn build_dump(store: &SqliteStore) -> Result<Dump, CliError> {
    let mut goals = store.list_goals()?;
    goals.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(Dump {
        format: "learn".to_string(),
        version: 1,
        profile: store.get_profile()?,
        topics: store.list_all_topics()?,
        sources: store.list_sources()?,
        edges: store.list_all_edges()?,
        goals,
        links: store.list_all_topic_sources()?,
        mastery: store.list_mastery(None)?,
        evidence: store.list_all_evidence()?,
        roadmaps: store.list_roadmaps()?,
    })
}

pub fn export_cmd(store: &SqliteStore, out: Option<String>) -> Result<Output, CliError> {
    let data = build_dump(store)?;
    let text = serde_json::to_string_pretty(&data).unwrap();
    let Some(path) = out else {
        return Ok(output(vec![text], serde_json::to_value(&data).unwrap()));
    };
    fs::write(&path, format!("{text}\n"))
        .map_err(|e| CliError::new(format!("cannot write {path}: {e}")))?;
    Ok(output(
        vec![line("exported", &[f("to", path.as_str())])],
        json!({ "out": path }),
    ))
}

pub fn import_cmd(store: &SqliteStore, file: &str) -> Result<Output, CliError> {
    let text = fs::read_to_string(file)
        .map_err(|e| CliError::new(format!("cannot read {file}: {e}")))?;
    let raw: serde_json::Value = serde_json::from_str(&text)
        .map_err(|_| CliError::new(format!("{file} is not a learn export (invalid JSON)")))?;
    let obj = raw
        .as_object()
        .ok_or_else(|| CliError::new(format!("{file} is not a learn export")))?;
    if obj.get("format").and_then(|v| v.as_str()) != Some("learn") || !obj.contains_key("profile") {
        return Err(CliError::new(format!("{file} is not a learn export")));
    }
    let version = obj.get("version").and_then(|v| v.as_u64());
    if version != Some(1) {
        let v_str = obj
            .get("version")
            .map(|v| v.to_string())
            .unwrap_or_else(|| "undefined".to_string());
        return Err(CliError::new(format!(
            "{file} has export version {v_str}; this learn reads version 1"
        )));
    }
    let data: Dump = serde_json::from_value(raw)
        .map_err(|_| CliError::new(format!("{file} is not a learn export")))?;

    if !store.list_all_topics()?.is_empty()
        || !store.list_goals()?.is_empty()
        || !store.list_sources()?.is_empty()
    {
        return Err(CliError::new(
            "import works only into an empty database; this one already has topics, goals or sources",
        ));
    }

    store.transaction_with(|s| {
        // Topics first without merge pointers, so a topic can point at one imported after it.
        for t in &data.topics {
            let mut initial = t.clone();
            initial.merged_into = None;
            s.add_topic(&initial)?;
        }
        for t in &data.topics {
            if t.merged_into.is_some() {
                s.update_topic(t)?;
            }
        }
        for src in &data.sources {
            s.add_source(src)?;
        }
        for e in &data.edges {
            s.add_edge(e)?;
        }
        for g in &data.goals {
            s.add_goal(g)?;
        }
        for l in &data.links {
            s.link_topic_source(l)?;
        }
        for m in &data.mastery {
            s.upsert_mastery(m)?;
        }
        for ev in &data.evidence {
            s.append_evidence(ev)?;
        }
        for r in &data.roadmaps {
            s.add_roadmap(r)?;
        }
        s.set_profile(&data.profile)?;
        Ok::<(), CliError>(())
    })?;

    let topics = data.topics.len();
    let edges = data.edges.len();
    let goals = data.goals.len();
    let sources = data.sources.len();
    let links = data.links.len();
    let mastery = data.mastery.len();
    let evidence = data.evidence.len();
    let roadmaps = data.roadmaps.len();

    Ok(output(
        vec![line(
            "imported",
            &[
                f("topics", topics),
                f("edges", edges),
                f("goals", goals),
                f("sources", sources),
                f("links", links),
                f("mastery", mastery),
                f("evidence", evidence),
                f("roadmaps", roadmaps),
            ],
        )],
        json!({
            "topics": topics,
            "sources": sources,
            "edges": edges,
            "goals": goals,
            "links": links,
            "mastery": mastery,
            "evidence": evidence,
            "roadmaps": roadmaps,
        }),
    ))
}

pub fn reset_cmd(store: &SqliteStore, confirm: bool) -> Result<Output, CliError> {
    if !confirm {
        return Err(CliError::new(
            "reset wipes all learner data; pass --confirm to proceed",
        ));
    }
    store.reset()?;
    Ok(output(
        vec![line("reset", &[f("ok", true)])],
        json!({ "reset": true }),
    ))
}
