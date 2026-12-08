//! SQLite implementation of the core Store (`rusqlite` with bundled SQLite + FTS5).

use std::collections::{HashMap, HashSet};
use std::path::Path;

use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Row};
use thiserror::Error;

use crate::core::types::{
    ActivityKind, BloomLevel, Edge, EdgeEvidence, Evidence, EvidenceSource, Goal, GoalDepth,
    Mastery, Profile, RoadmapSnapshot, Score, Source, SourceTier, Topic, TopicId, TopicSourceLink,
    TopicSourceRole, TopicState,
};
use crate::store::schema::migrate;

#[derive(Debug, Error)]
pub enum StoreError {
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("database schema v{found} is newer than this learn binary supports (v{supported}); update learn")]
    UnsupportedSchema { found: usize, supported: usize },
    #[error("topic {0} not found")]
    TopicNotFound(String),
    #[error("goal {0} not found")]
    GoalNotFound(String),
    #[error("source {0} not found")]
    SourceNotFound(String),
    #[error("edge {topic_id} -> {prereq_id} would create a cycle")]
    CycleDetected { topic_id: String, prereq_id: String },
    #[error("invalid {kind} value in database: {value}")]
    InvalidData { kind: &'static str, value: String },
}

const TOPIC_COLUMNS: &str =
    "t.id, t.title, t.can_do, t.subject, t.stages, t.created_at, t.merged_into";
const EDGE_COLUMNS: &str = "topic_id, prereq_id, source_id, locator, quote, encompass";
const GOAL_COLUMNS: &str =
    "id, target_id, why, target, depth, bloom, created_at, last_touched_at";
const SOURCE_COLUMNS: &str =
    "id, title, authors, url, license, tier, locator, archive_url, outline, page_text, accessed_at";
const MASTERY_COLUMNS: &str =
    "topic_id, state, current_stage, stability, difficulty, last_review";
const EVIDENCE_COLUMNS: &str =
    "topic_id, at, source, kind, stage, score, hints_used, note";

fn iso(dt: DateTime<Utc>) -> String {
    dt.to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn parse_dt(text: &str) -> Result<DateTime<Utc>, StoreError> {
    DateTime::parse_from_rfc3339(text)
        .map(|dt| dt.with_timezone(&Utc))
        .map_err(|_| StoreError::InvalidData {
            kind: "timestamp",
            value: text.to_string(),
        })
}

fn parse_enum<T>(kind: &'static str, raw: String, parser: fn(&str) -> Option<T>) -> Result<T, StoreError> {
    parser(&raw).ok_or(StoreError::InvalidData { kind, value: raw })
}

fn row_to_topic(row: &Row<'_>) -> Result<Topic, StoreError> {
    let stages_json: String = row.get(4)?;
    let created_str: String = row.get(5)?;
    Ok(Topic {
        id: row.get(0)?,
        title: row.get(1)?,
        can_do: row.get(2)?,
        subject: row.get(3)?,
        stages: serde_json::from_str(&stages_json)?,
        created_at: parse_dt(&created_str)?,
        merged_into: row.get(6)?,
    })
}

fn row_to_edge(row: &Row<'_>) -> Result<Edge, StoreError> {
    let source_id: Option<String> = row.get(2)?;
    let locator: Option<String> = row.get(3)?;
    let quote: Option<String> = row.get(4)?;
    Ok(Edge {
        topic_id: row.get(0)?,
        prereq_id: row.get(1)?,
        evidence: source_id.map(|sid| EdgeEvidence {
            source_id: sid,
            locator: locator.unwrap_or_default(),
            quote,
        }),
        encompass: row.get(5)?,
    })
}

fn row_to_goal(row: &Row<'_>) -> Result<Goal, StoreError> {
    let depth_str: String = row.get(4)?;
    let bloom_str: String = row.get(5)?;
    let created_str: String = row.get(6)?;
    let touched_str: String = row.get(7)?;
    Ok(Goal {
        id: row.get(0)?,
        target_id: row.get(1)?,
        why: row.get(2)?,
        target: row.get(3)?,
        depth: parse_enum("goal depth", depth_str, GoalDepth::parse)?,
        bloom: parse_enum("bloom level", bloom_str, BloomLevel::parse)?,
        created_at: parse_dt(&created_str)?,
        last_touched_at: parse_dt(&touched_str)?,
    })
}

fn row_to_source(row: &Row<'_>) -> Result<Source, StoreError> {
    let tier_str: String = row.get(5)?;
    let accessed_str: String = row.get(10)?;
    Ok(Source {
        id: row.get(0)?,
        title: row.get(1)?,
        authors: row.get(2)?,
        url: row.get(3)?,
        license: row.get(4)?,
        tier: parse_enum("source tier", tier_str, SourceTier::parse)?,
        locator: row.get(6)?,
        archive_url: row.get(7)?,
        outline: row.get(8)?,
        page_text: row.get(9)?,
        accessed_at: parse_dt(&accessed_str)?,
    })
}

fn row_to_link(row: &Row<'_>) -> Result<TopicSourceLink, StoreError> {
    let role_str: String = row.get(2)?;
    Ok(TopicSourceLink {
        topic_id: row.get(0)?,
        source_id: row.get(1)?,
        role: parse_enum("topic_source role", role_str, TopicSourceRole::parse)?,
        locator: row.get(3)?,
    })
}

fn row_to_mastery(row: &Row<'_>) -> Result<Mastery, StoreError> {
    let state_str: String = row.get(1)?;
    let current_stage: i64 = row.get(2)?;
    let last_review_str: Option<String> = row.get(5)?;
    Ok(Mastery {
        topic_id: row.get(0)?,
        state: parse_enum("topic state", state_str, TopicState::parse)?,
        current_stage: current_stage.max(0) as usize,
        stability: row.get(3)?,
        difficulty: row.get(4)?,
        last_review: last_review_str.as_deref().map(parse_dt).transpose()?,
    })
}

fn row_to_evidence(row: &Row<'_>) -> Result<Evidence, StoreError> {
    let at_str: String = row.get(1)?;
    let source_str: String = row.get(2)?;
    let kind_str: String = row.get(3)?;
    let stage: Option<i64> = row.get(4)?;
    let score_str: String = row.get(5)?;
    let hints_used: i64 = row.get(6)?;
    Ok(Evidence {
        topic_id: row.get(0)?,
        at: parse_dt(&at_str)?,
        source: parse_enum("evidence source", source_str, EvidenceSource::parse)?,
        kind: parse_enum("activity kind", kind_str, ActivityKind::parse)?,
        stage: stage.map(|s| s.max(0) as usize),
        score: parse_enum("score", score_str, Score::parse)?,
        hints_used: hints_used.max(0) as usize,
        note: row.get(7)?,
    })
}

fn row_to_roadmap(row: &Row<'_>) -> Result<RoadmapSnapshot, StoreError> {
    let ids_json: String = row.get(2)?;
    let at_str: String = row.get(4)?;
    Ok(RoadmapSnapshot {
        goal_id: row.get(0)?,
        version: row.get(1)?,
        topic_ids: serde_json::from_str(&ids_json)?,
        reason: row.get(3)?,
        at: parse_dt(&at_str)?,
    })
}

/// Words of 3+ characters as quoted FTS5 strings, OR-ed (trigram cannot match shorter strings).
fn fts_query(text: &str) -> Option<String> {
    let lower = text.to_lowercase();
    let mut seen = HashSet::new();
    let mut words = Vec::new();
    for word in lower.split(|c: char| !c.is_alphanumeric()) {
        if word.chars().count() >= 3 && seen.insert(word) {
            words.push(format!("\"{word}\""));
        }
    }
    if words.is_empty() {
        None
    } else {
        Some(words.join(" OR "))
    }
}

fn collect_one<T, F>(
    mut stmt: rusqlite::Statement<'_>,
    params: impl rusqlite::Params,
    map: F,
) -> Result<Option<T>, StoreError>
where
    F: Fn(&Row<'_>) -> Result<T, StoreError>,
{
    let mut rows = stmt.query(params)?;
    match rows.next()? {
        Some(row) => Ok(Some(map(row)?)),
        None => Ok(None),
    }
}

fn collect_rows<T, F>(mut stmt: rusqlite::Statement<'_>, params: impl rusqlite::Params, map: F) -> Result<Vec<T>, StoreError>
where
    F: Fn(&Row<'_>) -> Result<T, StoreError>,
{
    let mut rows = stmt.query(params)?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        out.push(map(row)?);
    }
    Ok(out)
}

pub struct SqliteStore {
    conn: Connection,
}

impl SqliteStore {
    /// Opens (creating if needed) the database at `path` and applies pending migrations.
    pub fn open(path: &Path) -> Result<Self, StoreError> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)?;
            }
        }
        let conn = Connection::open(path)?;
        Self::init(conn)
    }

    pub fn open_in_memory() -> Result<Self, StoreError> {
        let conn = Connection::open_in_memory()?;
        Self::init(conn)
    }

    fn init(conn: Connection) -> Result<Self, StoreError> {
        conn.execute_batch(
            "PRAGMA busy_timeout = 5000;
             PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;",
        )?;
        migrate(&conn)?;
        Ok(Self { conn })
    }

    /// Recomputes the topic search index from the topics table.
    pub fn rebuild_search_index(&self) -> Result<(), StoreError> {
        self.conn
            .execute("INSERT INTO topic_fts(topic_fts) VALUES ('rebuild')", [])?;
        Ok(())
    }

    pub fn transaction<T, F>(&self, f: F) -> Result<T, StoreError>
    where
        F: FnOnce(&Self) -> Result<T, StoreError>,
    {
        self.transaction_with(f)
    }

    pub fn transaction_with<T, E, F>(&self, f: F) -> Result<T, E>
    where
        E: From<rusqlite::Error>,
        F: FnOnce(&Self) -> Result<T, E>,
    {
        if self.conn.is_autocommit() {
            self.conn.execute_batch("BEGIN IMMEDIATE;")?;
            match f(self) {
                Ok(val) => {
                    self.conn.execute_batch("COMMIT;")?;
                    Ok(val)
                }
                Err(e) => {
                    let _ = self.conn.execute_batch("ROLLBACK;");
                    Err(e)
                }
            }
        } else {
            self.conn.execute_batch("SAVEPOINT sp_nested;")?;
            match f(self) {
                Ok(val) => {
                    self.conn.execute_batch("RELEASE SAVEPOINT sp_nested;")?;
                    Ok(val)
                }
                Err(e) => {
                    let _ = self
                        .conn
                        .execute_batch("ROLLBACK TO SAVEPOINT sp_nested; RELEASE SAVEPOINT sp_nested;");
                    Err(e)
                }
            }
        }
    }

    // --- Topics ---

    pub fn add_topic(&self, topic: &Topic) -> Result<(), StoreError> {
        let stages = serde_json::to_string(&topic.stages)?;
        self.conn.execute(
            "INSERT INTO topics (id, title, can_do, subject, stages, created_at, merged_into) VALUES (?, ?, ?, ?, ?, ?, ?)",
            params![topic.id, topic.title, topic.can_do, topic.subject, stages, iso(topic.created_at), topic.merged_into],
        )?;
        Ok(())
    }

    pub fn get_topic(&self, id: &str) -> Result<Option<Topic>, StoreError> {
        let sql = format!("SELECT {TOPIC_COLUMNS} FROM topics t WHERE t.id = ?");
        let stmt = self.conn.prepare(&sql)?;
        collect_one(stmt, params![id], row_to_topic)
    }

    pub fn update_topic(&self, topic: &Topic) -> Result<(), StoreError> {
        let stages = serde_json::to_string(&topic.stages)?;
        let changes = self.conn.execute(
            "UPDATE topics SET title = ?, can_do = ?, subject = ?, stages = ?, created_at = ?, merged_into = ? WHERE id = ?",
            params![topic.title, topic.can_do, topic.subject, stages, iso(topic.created_at), topic.merged_into, topic.id],
        )?;
        if changes == 0 {
            return Err(StoreError::TopicNotFound(topic.id.clone()));
        }
        Ok(())
    }

    pub fn find_topic_candidates(&self, text: &str, limit: usize) -> Result<Vec<Topic>, StoreError> {
        let Some(query) = fts_query(text) else {
            return Ok(Vec::new());
        };
        let sql = format!(
            "SELECT {TOPIC_COLUMNS} FROM topic_fts f JOIN topics t ON t.pk = f.rowid
             WHERE topic_fts MATCH ? AND t.merged_into IS NULL ORDER BY bm25(topic_fts), t.id LIMIT ?"
        );
        let stmt = self.conn.prepare(&sql)?;
        collect_rows(stmt, params![query, limit as i64], row_to_topic)
    }

    pub fn list_topics(&self, ids: &[TopicId]) -> Result<Vec<Topic>, StoreError> {
        let json_ids = serde_json::to_string(ids)?;
        let sql = format!(
            "SELECT {TOPIC_COLUMNS} FROM topics t WHERE t.id IN (SELECT value FROM json_each(?))"
        );
        let stmt = self.conn.prepare(&sql)?;
        let rows = collect_rows(stmt, params![json_ids], row_to_topic)?;
        let by_id: HashMap<String, Topic> = rows.into_iter().map(|t| (t.id.clone(), t)).collect();
        Ok(ids.iter().filter_map(|id| by_id.get(id).cloned()).collect())
    }

    pub fn list_all_topics(&self) -> Result<Vec<Topic>, StoreError> {
        let sql = format!("SELECT {TOPIC_COLUMNS} FROM topics t ORDER BY t.id");
        let stmt = self.conn.prepare(&sql)?;
        collect_rows(stmt, [], row_to_topic)
    }

    // --- Edges ---

    pub fn add_edge(&self, edge: &Edge) -> Result<(), StoreError> {
        self.transaction(|s| {
            let cycle: Option<i64> = s
                .conn
                .query_row(
                    "WITH RECURSIVE ancestors(id) AS (
                       SELECT ?1 UNION SELECT e.prereq_id FROM edges e JOIN ancestors a ON e.topic_id = a.id
                     )
                     SELECT 1 FROM ancestors WHERE id = ?2 LIMIT 1",
                    params![edge.prereq_id, edge.topic_id],
                    |row| row.get(0),
                )
                .optional()?;
            if cycle.is_some() {
                return Err(StoreError::CycleDetected {
                    topic_id: edge.topic_id.clone(),
                    prereq_id: edge.prereq_id.clone(),
                });
            }
            s.conn.execute(
                "INSERT INTO edges (topic_id, prereq_id, source_id, locator, quote, encompass, quote_verified) VALUES (?, ?, ?, ?, ?, ?, NULL)
                 ON CONFLICT (topic_id, prereq_id) DO UPDATE SET
                   source_id = excluded.source_id, locator = excluded.locator, quote = excluded.quote, encompass = excluded.encompass, quote_verified = NULL",
                params![
                    edge.topic_id,
                    edge.prereq_id,
                    edge.evidence.as_ref().map(|e| e.source_id.as_str()),
                    edge.evidence.as_ref().map(|e| e.locator.as_str()),
                    edge.evidence.as_ref().and_then(|e| e.quote.as_deref()),
                    edge.encompass,
                ],
            )?;
            Ok(())
        })
    }

    pub fn remove_edge(&self, topic_id: &str, prereq_id: &str) -> Result<bool, StoreError> {
        let changes = self.conn.execute(
            "DELETE FROM edges WHERE topic_id = ? AND prereq_id = ?",
            params![topic_id, prereq_id],
        )?;
        Ok(changes > 0)
    }

    pub fn list_edges_for(&self, ids: &[TopicId]) -> Result<Vec<Edge>, StoreError> {
        let json_ids = serde_json::to_string(ids)?;
        let sql = format!(
            "SELECT {EDGE_COLUMNS} FROM edges WHERE topic_id IN (SELECT value FROM json_each(?)) ORDER BY topic_id, prereq_id"
        );
        let stmt = self.conn.prepare(&sql)?;
        collect_rows(stmt, params![json_ids], row_to_edge)
    }

    pub fn list_all_edges(&self) -> Result<Vec<Edge>, StoreError> {
        let sql = format!("SELECT {EDGE_COLUMNS} FROM edges ORDER BY topic_id, prereq_id");
        let stmt = self.conn.prepare(&sql)?;
        collect_rows(stmt, [], row_to_edge)
    }

    // --- Goals ---

    pub fn add_goal(&self, goal: &Goal) -> Result<(), StoreError> {
        self.conn.execute(
            "INSERT INTO goals (id, target_id, why, target, depth, bloom, created_at, last_touched_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                goal.id,
                goal.target_id,
                goal.why,
                goal.target,
                goal.depth.as_str(),
                goal.bloom.as_str(),
                iso(goal.created_at),
                iso(goal.last_touched_at),
            ],
        )?;
        Ok(())
    }

    pub fn get_goal(&self, id: &str) -> Result<Option<Goal>, StoreError> {
        let sql = format!("SELECT {GOAL_COLUMNS} FROM goals WHERE id = ?");
        let stmt = self.conn.prepare(&sql)?;
        collect_one(stmt, params![id], row_to_goal)
    }

    pub fn list_goals(&self) -> Result<Vec<Goal>, StoreError> {
        let sql = format!("SELECT {GOAL_COLUMNS} FROM goals ORDER BY last_touched_at DESC");
        let stmt = self.conn.prepare(&sql)?;
        collect_rows(stmt, [], row_to_goal)
    }

    pub fn touch_goal(&self, id: &str, at: DateTime<Utc>) -> Result<(), StoreError> {
        let changes = self.conn.execute(
            "UPDATE goals SET last_touched_at = ? WHERE id = ?",
            params![iso(at), id],
        )?;
        if changes == 0 {
            return Err(StoreError::GoalNotFound(id.to_string()));
        }
        Ok(())
    }

    /// Deletes a single goal and its roadmap snapshots. Returns `true` if the goal existed.
    pub fn delete_goal(&self, id: &str) -> Result<bool, StoreError> {
        self.transaction(|s| {
            s.conn
                .execute("DELETE FROM roadmaps WHERE goal_id = ?", params![id])?;
            let changes = s
                .conn
                .execute("DELETE FROM goals WHERE id = ?", params![id])?;
            Ok(changes > 0)
        })
    }

    // --- Sources ---

    pub fn add_source(&self, source: &Source) -> Result<(), StoreError> {
        self.conn.execute(
            "INSERT INTO sources (id, title, authors, url, license, tier, locator, archive_url, outline, page_text, accessed_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                source.id,
                source.title,
                source.authors,
                source.url,
                source.license,
                source.tier.as_str(),
                source.locator,
                source.archive_url,
                source.outline,
                source.page_text,
                iso(source.accessed_at),
            ],
        )?;
        Ok(())
    }

    pub fn update_source(&self, source: &Source) -> Result<(), StoreError> {
        let changes = self.conn.execute(
            "UPDATE sources SET title = ?, authors = ?, url = ?, license = ?, tier = ?, locator = ?, archive_url = ?, outline = ?,
             page_text = ?, accessed_at = ? WHERE id = ?",
            params![
                source.title,
                source.authors,
                source.url,
                source.license,
                source.tier.as_str(),
                source.locator,
                source.archive_url,
                source.outline,
                source.page_text,
                iso(source.accessed_at),
                source.id,
            ],
        )?;
        if changes == 0 {
            return Err(StoreError::SourceNotFound(source.id.clone()));
        }
        self.conn.execute(
            "UPDATE edges SET quote_verified = NULL WHERE source_id = ?",
            params![source.id],
        )?;
        Ok(())
    }

    pub fn get_source(&self, id: &str) -> Result<Option<Source>, StoreError> {
        let sql = format!("SELECT {SOURCE_COLUMNS} FROM sources WHERE id = ?");
        let stmt = self.conn.prepare(&sql)?;
        collect_one(stmt, params![id], row_to_source)
    }

    pub fn get_source_by_url(&self, url: &str) -> Result<Option<Source>, StoreError> {
        let sql = format!("SELECT {SOURCE_COLUMNS} FROM sources WHERE url = ? LIMIT 1");
        let stmt = self.conn.prepare(&sql)?;
        collect_one(stmt, params![url], row_to_source)
    }

    pub fn get_source_page_text(&self, id: &str) -> Result<Option<String>, StoreError> {
        let text: Option<Option<String>> = self
            .conn
            .query_row("SELECT page_text FROM sources WHERE id = ?", params![id], |row| row.get(0))
            .optional()?;
        Ok(text.flatten())
    }

    pub fn list_edge_quote_verified(&self) -> Result<HashMap<(TopicId, TopicId), bool>, StoreError> {
        let mut stmt = self.conn.prepare(
            "SELECT topic_id, prereq_id, quote_verified FROM edges WHERE quote_verified IS NOT NULL",
        )?;
        let mut rows = stmt.query([])?;
        let mut out = HashMap::new();
        while let Some(row) = rows.next()? {
            let topic_id: String = row.get(0)?;
            let prereq_id: String = row.get(1)?;
            let verified: i64 = row.get(2)?;
            out.insert((topic_id, prereq_id), verified != 0);
        }
        Ok(out)
    }

    pub fn set_edge_quote_verified(
        &self,
        topic_id: &str,
        prereq_id: &str,
        verified: bool,
    ) -> Result<(), StoreError> {
        self.conn.execute(
            "UPDATE edges SET quote_verified = ? WHERE topic_id = ? AND prereq_id = ?",
            params![i64::from(verified), topic_id, prereq_id],
        )?;
        Ok(())
    }

    pub fn list_sources(&self) -> Result<Vec<Source>, StoreError> {
        let sql = format!("SELECT {SOURCE_COLUMNS} FROM sources ORDER BY id");
        let stmt = self.conn.prepare(&sql)?;
        collect_rows(stmt, [], row_to_source)
    }

    pub fn link_topic_source(&self, link: &TopicSourceLink) -> Result<(), StoreError> {
        self.conn.execute(
            "INSERT INTO topic_sources (topic_id, source_id, role, locator) VALUES (?, ?, ?, ?)",
            params![link.topic_id, link.source_id, link.role.as_str(), link.locator],
        )?;
        Ok(())
    }

    pub fn unlink_topic_source(
        &self,
        topic_id: &str,
        source_id: &str,
        role: TopicSourceRole,
    ) -> Result<bool, StoreError> {
        let changes = self.conn.execute(
            "DELETE FROM topic_sources WHERE topic_id = ? AND source_id = ? AND role = ?",
            params![topic_id, source_id, role.as_str()],
        )?;
        Ok(changes > 0)
    }

    pub fn list_topic_sources(&self, topic_id: &str) -> Result<Vec<TopicSourceLink>, StoreError> {
        let stmt = self.conn.prepare(
            "SELECT topic_id, source_id, role, locator FROM topic_sources WHERE topic_id = ? ORDER BY id",
        )?;
        collect_rows(stmt, params![topic_id], row_to_link)
    }

    pub fn list_all_topic_sources(&self) -> Result<Vec<TopicSourceLink>, StoreError> {
        let stmt = self.conn.prepare(
            "SELECT topic_id, source_id, role, locator FROM topic_sources ORDER BY id",
        )?;
        collect_rows(stmt, [], row_to_link)
    }

    // --- Mastery ---

    pub fn get_mastery(&self, topic_id: &str) -> Result<Option<Mastery>, StoreError> {
        let sql = format!("SELECT {MASTERY_COLUMNS} FROM mastery WHERE topic_id = ?");
        let stmt = self.conn.prepare(&sql)?;
        collect_one(stmt, params![topic_id], row_to_mastery)
    }

    pub fn upsert_mastery(&self, m: &Mastery) -> Result<(), StoreError> {
        self.conn.execute(
            "INSERT INTO mastery (topic_id, state, current_stage, stability, difficulty, last_review) VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT (topic_id) DO UPDATE SET state = excluded.state, current_stage = excluded.current_stage,
               stability = excluded.stability, difficulty = excluded.difficulty, last_review = excluded.last_review",
            params![
                m.topic_id,
                m.state.as_str(),
                m.current_stage as i64,
                m.stability,
                m.difficulty,
                m.last_review.map(iso),
            ],
        )?;
        Ok(())
    }

    pub fn list_mastery(&self, ids: Option<&[TopicId]>) -> Result<Vec<Mastery>, StoreError> {
        match ids {
            None => {
                let sql = format!("SELECT {MASTERY_COLUMNS} FROM mastery ORDER BY topic_id");
                let stmt = self.conn.prepare(&sql)?;
                collect_rows(stmt, [], row_to_mastery)
            }
            Some(ids) => {
                let json_ids = serde_json::to_string(ids)?;
                let sql = format!(
                    "SELECT {MASTERY_COLUMNS} FROM mastery WHERE topic_id IN (SELECT value FROM json_each(?)) ORDER BY topic_id"
                );
                let stmt = self.conn.prepare(&sql)?;
                collect_rows(stmt, params![json_ids], row_to_mastery)
            }
        }
    }

    // --- Evidence ---

    pub fn append_evidence(&self, e: &Evidence) -> Result<(), StoreError> {
        self.conn.execute(
            "INSERT INTO evidence (topic_id, at, source, kind, stage, score, hints_used, note)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                e.topic_id,
                iso(e.at),
                e.source.as_str(),
                e.kind.as_str(),
                e.stage.map(|s| s as i64),
                e.score.as_str(),
                e.hints_used as i64,
                e.note,
            ],
        )?;
        Ok(())
    }

    pub fn list_evidence(&self, topic_id: &str) -> Result<Vec<Evidence>, StoreError> {
        let sql = format!("SELECT {EVIDENCE_COLUMNS} FROM evidence WHERE topic_id = ? ORDER BY at, id");
        let stmt = self.conn.prepare(&sql)?;
        collect_rows(stmt, params![topic_id], row_to_evidence)
    }

    pub fn list_all_evidence(&self) -> Result<Vec<Evidence>, StoreError> {
        let sql = format!("SELECT {EVIDENCE_COLUMNS} FROM evidence ORDER BY at, id");
        let stmt = self.conn.prepare(&sql)?;
        collect_rows(stmt, [], row_to_evidence)
    }

    /// Timestamp of the most recent evidence row using `LIMIT 1` (avoids full-table scan).
    pub fn last_evidence_at(&self) -> Result<Option<DateTime<Utc>>, StoreError> {
        let at_str: Option<String> = self
            .conn
            .query_row(
                "SELECT at FROM evidence ORDER BY at DESC, id DESC LIMIT 1",
                [],
                |row| row.get(0),
            )
            .optional()?;
        at_str.as_deref().map(parse_dt).transpose()
    }

    // --- Roadmaps ---

    pub fn latest_roadmap(&self, goal_id: &str) -> Result<Option<RoadmapSnapshot>, StoreError> {
        let stmt = self.conn.prepare(
            "SELECT goal_id, version, topic_ids, reason, at FROM roadmaps WHERE goal_id = ? ORDER BY version DESC LIMIT 1",
        )?;
        collect_one(stmt, params![goal_id], row_to_roadmap)
    }

    pub fn add_roadmap(&self, s: &RoadmapSnapshot) -> Result<(), StoreError> {
        let topic_ids = serde_json::to_string(&s.topic_ids)?;
        self.conn.execute(
            "INSERT INTO roadmaps (goal_id, version, topic_ids, reason, at) VALUES (?, ?, ?, ?, ?)",
            params![s.goal_id, s.version, topic_ids, s.reason, iso(s.at)],
        )?;
        Ok(())
    }

    pub fn list_roadmaps(&self) -> Result<Vec<RoadmapSnapshot>, StoreError> {
        let stmt = self.conn.prepare(
            "SELECT goal_id, version, topic_ids, reason, at FROM roadmaps ORDER BY goal_id, version",
        )?;
        collect_rows(stmt, [], row_to_roadmap)
    }

    // --- Profile ---

    pub fn get_profile(&self) -> Result<Profile, StoreError> {
        let language: Option<String> = self
            .conn
            .query_row("SELECT language FROM profile WHERE id = 1", [], |row| row.get(0))
            .optional()?
            .flatten();
        Ok(Profile { language })
    }

    pub fn set_profile(&self, profile: &Profile) -> Result<(), StoreError> {
        self.conn.execute(
            "UPDATE profile SET language = ? WHERE id = 1",
            params![profile.language],
        )?;
        Ok(())
    }

    /// Clears all learner tables while preserving the schema and default profile row.
    pub fn reset(&self) -> Result<(), StoreError> {
        self.transaction(|s| {
            s.conn.execute_batch(
                "DROP TRIGGER IF EXISTS evidence_no_delete;
                 DELETE FROM roadmaps;
                 DELETE FROM evidence;
                 DELETE FROM mastery;
                 DELETE FROM topic_sources;
                 DELETE FROM edges;
                 DELETE FROM goals;
                 DELETE FROM sources;
                 UPDATE topics SET merged_into = NULL;
                 DELETE FROM topics;
                 DELETE FROM profile;
                 INSERT INTO profile (id, language) VALUES (1, NULL);
                 CREATE TRIGGER evidence_no_delete BEFORE DELETE ON evidence
                   BEGIN SELECT RAISE(ABORT, 'evidence is append-only'); END;",
            )?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn now() -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 3, 1, 12, 0, 0).unwrap()
    }

    fn topic(id: &str, title: &str, can_do: &str) -> Topic {
        Topic {
            id: id.into(),
            title: title.into(),
            can_do: can_do.into(),
            subject: "math".into(),
            stages: vec!["s1".into(), "s2".into()],
            created_at: now(),
            merged_into: None,
        }
    }

    #[test]
    fn topic_crud_and_fts5_trigram_search() {
        let store = SqliteStore::open_in_memory().unwrap();
        store
            .add_topic(&topic(
                "calc-deriv",
                "Derivatives",
                "Compute derivatives of polynomials",
            ))
            .unwrap();
        let mut merged = topic("calc-deriv-old", "Derivatives old", "Old derivatives");
        merged.merged_into = Some("calc-deriv".into());
        store.add_topic(&merged).unwrap();

        let fetched = store.get_topic("calc-deriv").unwrap().unwrap();
        assert_eq!(fetched.title, "Derivatives");

        let hits = store.find_topic_candidates("derivatives", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, "calc-deriv");
    }

    #[test]
    fn edge_cycle_rejection_and_last_evidence_limit_1() {
        let store = SqliteStore::open_in_memory().unwrap();
        store.add_topic(&topic("a", "A", "A")).unwrap();
        store.add_topic(&topic("b", "B", "B")).unwrap();
        store
            .add_edge(&Edge {
                topic_id: "b".into(),
                prereq_id: "a".into(),
                evidence: None,
                encompass: 0.5,
            })
            .unwrap();
        let err = store
            .add_edge(&Edge {
                topic_id: "a".into(),
                prereq_id: "b".into(),
                evidence: None,
                encompass: 0.5,
            })
            .unwrap_err();
        assert!(matches!(err, StoreError::CycleDetected { .. }));

        let t1 = now();
        let t2 = now() + chrono::Duration::hours(2);
        store
            .append_evidence(&Evidence {
                topic_id: "a".into(),
                at: t1,
                source: EvidenceSource::Lesson,
                kind: ActivityKind::Stage,
                stage: Some(0),
                score: Score::Full,
                hints_used: 0,
                note: String::new(),
            })
            .unwrap();
        store
            .append_evidence(&Evidence {
                topic_id: "a".into(),
                at: t2,
                source: EvidenceSource::Lesson,
                kind: ActivityKind::Stage,
                stage: Some(1),
                score: Score::Full,
                hints_used: 0,
                note: String::new(),
            })
            .unwrap();
        assert_eq!(store.last_evidence_at().unwrap(), Some(t2));
    }

    #[test]
    fn delete_goal_and_reset_keep_schema() {
        let store = SqliteStore::open_in_memory().unwrap();
        store.add_topic(&topic("a", "A", "A")).unwrap();
        store
            .add_goal(&Goal {
                id: "g1".into(),
                target_id: "a".into(),
                why: "why".into(),
                target: "A".into(),
                depth: GoalDepth::Use,
                bloom: BloomLevel::ApplyAnalyze,
                created_at: now(),
                last_touched_at: now(),
            })
            .unwrap();
        store
            .add_roadmap(&RoadmapSnapshot {
                goal_id: "g1".into(),
                version: 1,
                topic_ids: vec!["a".into()],
                reason: "init".into(),
                at: now(),
            })
            .unwrap();

        assert!(store.delete_goal("g1").unwrap());
        assert!(!store.delete_goal("g1").unwrap());
        assert!(store.get_goal("g1").unwrap().is_none());
        assert!(store.latest_roadmap("g1").unwrap().is_none());

        store
            .append_evidence(&Evidence {
                topic_id: "a".into(),
                at: now(),
                source: EvidenceSource::Lesson,
                kind: ActivityKind::Stage,
                stage: Some(0),
                score: Score::Full,
                hints_used: 0,
                note: String::new(),
            })
            .unwrap();

        let mut merged = topic("a-old", "A old", "A old");
        merged.merged_into = Some("a".into());
        store.add_topic(&merged).unwrap();

        store.reset().unwrap();
        assert!(store.get_topic("a").unwrap().is_none());
        assert_eq!(store.last_evidence_at().unwrap(), None);
        store.add_topic(&topic("b", "B", "B")).unwrap();
        assert!(store.get_topic("b").unwrap().is_some());
    }

    #[test]
    fn quote_verified_cache_is_invalidated_on_source_update() {
        let store = SqliteStore::open_in_memory().unwrap();
        store.add_topic(&topic("a", "A", "A")).unwrap();
        store.add_topic(&topic("b", "B", "B")).unwrap();
        let mut src = Source {
            id: "s1".into(),
            title: "Book".into(),
            authors: "Auth".into(),
            url: "https://example.com/book".into(),
            license: None,
            tier: SourceTier::A,
            locator: None,
            archive_url: None,
            outline: Some("ch1".into()),
            page_text: Some("A requires B before continuing.".into()),
            accessed_at: now(),
        };
        store.add_source(&src).unwrap();
        store
            .add_edge(&Edge {
                topic_id: "b".into(),
                prereq_id: "a".into(),
                evidence: Some(EdgeEvidence {
                    source_id: "s1".into(),
                    locator: "ch1".into(),
                    quote: Some("A requires B before continuing.".into()),
                }),
                encompass: 0.0,
            })
            .unwrap();

        assert!(store.list_edge_quote_verified().unwrap().is_empty());
        store.set_edge_quote_verified("b", "a", true).unwrap();
        assert_eq!(
            store.list_edge_quote_verified().unwrap().get(&("b".into(), "a".into())),
            Some(&true)
        );

        src.page_text = Some("Completely different text".into());
        store.update_source(&src).unwrap();
        assert!(store.list_edge_quote_verified().unwrap().is_empty());
    }
}
