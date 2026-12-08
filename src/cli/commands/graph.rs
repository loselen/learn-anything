//! `edge add | remove`, `source add | read | link`

use chrono::{DateTime, Utc};
use serde_json::json;

use crate::core::graph::would_create_cycle;
use crate::core::types::{Edge, EdgeEvidence, Source, SourceTier, TopicSourceLink, TopicSourceRole};
use crate::page::read_page;
use crate::quote::quote_in_text;
use crate::store::SqliteStore;

use crate::cli::output::{f, f_opt, line, output, CliError, Output};
use crate::cli::shared::{get_active_topic, get_source, unique_id, PageFetcher};

const MIN_QUOTE_LENGTH: usize = 20;

pub fn parse_tier(raw: &str) -> Result<SourceTier, CliError> {
    SourceTier::parse(raw).ok_or_else(|| {
        CliError::new(format!("--tier must be one of A|B|C, got '{raw}'"))
    })
}

pub fn parse_role(raw: &str) -> Result<TopicSourceRole, CliError> {
    TopicSourceRole::parse(raw).ok_or_else(|| {
        CliError::new(format!(
            "--role must be one of defines|teaches|prereq_evidence|exercise, got '{raw}'"
        ))
    })
}

pub fn saved_text(source: &Source) -> Result<&str, CliError> {
    source.page_text.as_deref().ok_or_else(|| {
        CliError::new(format!(
            "source '{}' has no saved page text; run learn source add again with its URL ({}) first",
            source.id, source.url
        ))
    })
}

pub fn validate_edge_quote(
    source: &Source,
    locator: &str,
    quote: &str,
) -> Result<(), CliError> {
    let text = quote.trim();
    if text.chars().count() < MIN_QUOTE_LENGTH {
        return Err(CliError::new(format!(
            "--quote must be at least {MIN_QUOTE_LENGTH} characters of verbatim source text"
        )));
    }
    if text == source.title.trim() || text == locator.trim() {
        return Err(CliError::new(
            "--quote must be text from the source, not its title or the locator",
        ));
    }
    if !quote_in_text(saved_text(source)?, text) {
        return Err(CliError::new(format!(
            "--quote is not in the saved text of source '{}'; copy it verbatim from: learn source read {}",
            source.id, source.id
        )));
    }
    Ok(())
}

pub fn validate_edge_evidence_args(
    source_id: &Option<String>,
    locator: &Option<String>,
    quote: &Option<String>,
) -> Result<(), CliError> {
    if source_id.is_some() && locator.is_none() {
        return Err(CliError::new("--source needs --locator (section or page)"));
    }
    if locator.is_some() && source_id.is_none() {
        return Err(CliError::new("--locator needs --source"));
    }
    if source_id.is_some() && quote.is_none() {
        return Err(CliError::new(
            "--source needs --quote (verbatim text from the source)",
        ));
    }
    if quote.is_some() && source_id.is_none() {
        return Err(CliError::new("--quote needs --source"));
    }
    Ok(())
}

pub fn check_no_cycle(edges: &[Edge], topic_id: &str, prereq_id: &str) -> Result<(), CliError> {
    if would_create_cycle(edges, topic_id, prereq_id) {
        let why = if topic_id == prereq_id {
            "a topic cannot require itself".to_string()
        } else {
            format!("{prereq_id} already requires {topic_id}")
        };
        return Err(CliError::new(format!(
            "refused: {topic_id} → {prereq_id} would create a cycle ({why})"
        )));
    }
    Ok(())
}

pub fn join_authors(authors: Option<&str>, publisher: Option<&str>) -> String {
    [authors, publisher]
        .into_iter()
        .flatten()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("; ")
}

#[allow(clippy::too_many_arguments)]
pub fn edge_add(
    store: &SqliteStore,
    topic_id: &str,
    prereq_id: &str,
    source_id: Option<String>,
    locator: Option<String>,
    quote: Option<String>,
    encompass_text: Option<String>,
) -> Result<Output, CliError> {
    let topic = get_active_topic(store, topic_id)?;
    let prereq = get_active_topic(store, prereq_id)?;

    validate_edge_evidence_args(&source_id, &locator, &quote)?;
    let source = match source_id.as_deref() {
        Some(sid) => Some(get_source(store, sid)?),
        None => None,
    };
    if let (Some(ref src), Some(ref loc), Some(ref q)) = (&source, &locator, &quote) {
        validate_edge_quote(src, loc, q)?;
    }

    let encompass = match encompass_text {
        Some(ref raw) => {
            let trimmed = raw.trim();
            let parsed = trimmed.parse::<f64>().ok().filter(|v| !trimmed.is_empty() && (0.0..=1.0).contains(v));
            parsed.ok_or_else(|| {
                CliError::new(format!("--encompass must be a number from 0 to 1, got '{raw}'"))
            })?
        }
        None => 0.0,
    };

    let all_edges = store.list_all_edges()?;
    check_no_cycle(&all_edges, &topic.id, &prereq.id)?;

    let evidence = match (source_id, locator) {
        (Some(sid), Some(loc)) => Some(EdgeEvidence {
            source_id: sid,
            locator: loc,
            quote,
        }),
        _ => None,
    };
    let edge = Edge {
        topic_id: topic.id.clone(),
        prereq_id: prereq.id.clone(),
        evidence,
        encompass,
    };
    store.add_edge(&edge)?;

    let text_line = match &edge.evidence {
        None => line(
            "edge",
            &[
                f("topic", topic.id.as_str()),
                f("prereq", prereq.id.as_str()),
                f("evidence", "inferred"),
                f("encompass", encompass),
            ],
        ),
        Some(ev) => line(
            "edge",
            &[
                f("topic", topic.id.as_str()),
                f("prereq", prereq.id.as_str()),
                f("evidence", ev.source_id.as_str()),
                f("locator", ev.locator.as_str()),
                f("encompass", encompass),
            ],
        ),
    };
    Ok(output(vec![text_line], serde_json::to_value(&edge).unwrap()))
}

pub fn edge_remove(
    store: &SqliteStore,
    topic_id: &str,
    prereq_id: &str,
) -> Result<Output, CliError> {
    if !store.remove_edge(topic_id, prereq_id)? {
        return Err(CliError::new(format!("no edge {topic_id} → {prereq_id}")));
    }
    Ok(output(
        vec![line(
            "removed",
            &[f("topic", topic_id), f("prereq", prereq_id)],
        )],
        json!({ "topicId": topic_id, "prereqId": prereq_id }),
    ))
}

#[allow(clippy::too_many_arguments)]
pub fn source_add(
    store: &SqliteStore,
    fetcher: &dyn PageFetcher,
    title: String,
    url: String,
    tier: SourceTier,
    outline: String,
    authors: Option<String>,
    publisher: Option<String>,
    license: Option<String>,
    archive_url: Option<String>,
    locator: Option<String>,
    now: DateTime<Utc>,
) -> Result<Output, CliError> {
    let joined_authors = join_authors(authors.as_deref(), publisher.as_deref());
    let page_text = read_page(|u| fetcher.fetch(u), &url)?;
    let saved = store.get_source_by_url(&url)?;
    let id = saved
        .as_ref()
        .map(|s| s.id.clone())
        .unwrap_or_else(|| {
            unique_id(&title, "source", |x| {
                store.get_source(x).ok().flatten().is_some()
            })
        });
    let source = Source {
        id: id.clone(),
        title,
        authors: joined_authors,
        url,
        license,
        tier,
        locator,
        archive_url,
        outline: Some(outline),
        page_text: Some(page_text),
        accessed_at: now,
    };
    if saved.is_none() {
        store.add_source(&source)?;
    } else {
        store.update_source(&source)?;
    }
    Ok(output(
        vec![line("", &[f("id", id.as_str())])],
        json!({ "id": id }),
    ))
}

pub fn source_read(
    store: &SqliteStore,
    fetcher: &dyn PageFetcher,
    reference: &str,
    save: bool,
    now: DateTime<Utc>,
) -> Result<Output, CliError> {
    if let Some(mut saved) = store.get_source(reference)? {
        if save {
            let text = read_page(|u| fetcher.fetch(u), &saved.url)?;
            saved.page_text = Some(text.clone());
            saved.accessed_at = now;
            store.update_source(&saved)?;
            return Ok(output(
                vec![text.clone()],
                json!({ "id": saved.id, "url": saved.url, "text": text, "saved": true }),
            ));
        }
        let text = saved_text(&saved)?.to_string();
        return Ok(output(
            vec![text.clone()],
            json!({ "id": saved.id, "url": saved.url, "text": text }),
        ));
    }

    let lower = reference.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return Err(CliError::new(format!("no source '{reference}'")));
    }

    let text = read_page(|u| fetcher.fetch(u), reference)?;
    if save {
        let id = if let Some(mut existing) = store.get_source_by_url(reference)? {
            existing.page_text = Some(text.clone());
            existing.accessed_at = now;
            store.update_source(&existing)?;
            existing.id
        } else {
            let id = unique_id(reference, "source", |x| {
                store.get_source(x).ok().flatten().is_some()
            });
            let src = Source {
                id: id.clone(),
                title: reference.to_string(),
                authors: String::new(),
                url: reference.to_string(),
                license: None,
                tier: SourceTier::C,
                locator: None,
                archive_url: None,
                outline: None,
                page_text: Some(text.clone()),
                accessed_at: now,
            };
            store.add_source(&src)?;
            id
        };
        return Ok(output(
            vec![text.clone()],
            json!({ "id": id, "url": reference, "text": text, "saved": true }),
        ));
    }

    Ok(output(
        vec![text.clone()],
        json!({ "url": reference, "text": text }),
    ))
}

pub fn source_link(
    store: &SqliteStore,
    topic_id: &str,
    source_id: &str,
    role: TopicSourceRole,
    locator: Option<String>,
) -> Result<Output, CliError> {
    let topic = get_active_topic(store, topic_id)?;
    let source = get_source(store, source_id)?;
    store.link_topic_source(&TopicSourceLink {
        topic_id: topic.id.clone(),
        source_id: source.id.clone(),
        role,
        locator: locator.clone(),
    })?;
    Ok(output(
        vec![line(
            "linked",
            &[
                f("topic", topic.id.as_str()),
                f("source", source.id.as_str()),
                f("role", role.as_str()),
                f_opt("locator", locator.as_deref()),
            ],
        )],
        json!({
            "topicId": topic.id,
            "sourceId": source.id,
            "role": role.as_str(),
            "locator": locator,
        }),
    ))
}
