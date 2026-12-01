// Versioned schema migrations. Migration i (0-based) brings `PRAGMA user_version` from i to i + 1.
// Never edit a released migration; append a new one.
// Timestamps are ISO-8601 UTC text (Date#toISOString). Lists (stages, roadmap topic ids) are JSON text.
import type { Database } from "bun:sqlite";

export const MIGRATIONS: readonly string[] = [
  /* 1: initial schema */ `
  CREATE TABLE topics (
    pk          INTEGER PRIMARY KEY, -- stable rowid for the external-content FTS index
    id          TEXT NOT NULL UNIQUE,
    title       TEXT NOT NULL,
    can_do      TEXT NOT NULL,
    subject     TEXT NOT NULL,
    stages      TEXT NOT NULL,       -- JSON array of stage descriptions
    created_at  TEXT NOT NULL,
    merged_into TEXT REFERENCES topics(id) -- set once merged; hidden from search and planning
  );

  CREATE TABLE sources (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    authors     TEXT NOT NULL,
    url         TEXT NOT NULL,
    license     TEXT,
    tier        TEXT NOT NULL CHECK (tier IN ('A', 'B', 'C')),
    locator     TEXT,
    archive_url TEXT,
    accessed_at TEXT NOT NULL
  );

  -- topic_id requires prereq_id. source_id NULL = inferred edge.
  CREATE TABLE edges (
    topic_id  TEXT NOT NULL REFERENCES topics(id),
    prereq_id TEXT NOT NULL REFERENCES topics(id),
    source_id TEXT REFERENCES sources(id),
    locator   TEXT,
    encompass REAL NOT NULL DEFAULT 0 CHECK (encompass BETWEEN 0 AND 1),
    PRIMARY KEY (topic_id, prereq_id),
    CHECK (topic_id <> prereq_id),
    CHECK ((source_id IS NULL) = (locator IS NULL))
  ) WITHOUT ROWID;
  -- edges by topic: the primary key.
  CREATE INDEX edges_by_prereq ON edges(prereq_id, topic_id);

  CREATE TABLE goals (
    id              TEXT PRIMARY KEY,
    target_id       TEXT NOT NULL REFERENCES topics(id),
    why             TEXT NOT NULL,
    target          TEXT NOT NULL,
    depth           TEXT NOT NULL CHECK (depth IN ('gist', 'use', 'master')),
    bloom           TEXT NOT NULL CHECK (bloom IN ('understand', 'apply-analyze', 'evaluate-create')),
    created_at      TEXT NOT NULL,
    last_touched_at TEXT NOT NULL
  );
  CREATE INDEX goals_by_last_touched ON goals(last_touched_at);

  CREATE TABLE topic_sources (
    id        INTEGER PRIMARY KEY,
    topic_id  TEXT NOT NULL REFERENCES topics(id),
    source_id TEXT NOT NULL REFERENCES sources(id),
    role      TEXT NOT NULL CHECK (role IN ('defines', 'teaches', 'prereq_evidence', 'exercise')),
    locator   TEXT
  );
  CREATE INDEX topic_sources_by_topic ON topic_sources(topic_id);
  CREATE INDEX topic_sources_by_source ON topic_sources(source_id);

  CREATE TABLE mastery (
    topic_id      TEXT PRIMARY KEY REFERENCES topics(id),
    state         TEXT NOT NULL CHECK (state IN ('unknown', 'inferred-known', 'inferred-unknown', 'learning', 'mastered')),
    current_stage INTEGER NOT NULL,
    stability     REAL,
    difficulty    REAL NOT NULL,
    last_review   TEXT
  );

  CREATE TABLE evidence (
    id         INTEGER PRIMARY KEY,
    topic_id   TEXT NOT NULL REFERENCES topics(id),
    at         TEXT NOT NULL,
    source     TEXT NOT NULL CHECK (source IN ('check', 'lesson', 'review', 'implicit')),
    kind       TEXT NOT NULL CHECK (kind IN ('stage', 'transfer', 'confirm')),
    stage      INTEGER,
    score      TEXT NOT NULL CHECK (score IN ('full', 'partial', 'misconception', 'unsure')),
    hints_used INTEGER NOT NULL,
    note       TEXT NOT NULL
  );
  CREATE INDEX evidence_by_topic_at ON evidence(topic_id, at, id);
  CREATE TRIGGER evidence_no_update BEFORE UPDATE ON evidence
    BEGIN SELECT RAISE(ABORT, 'evidence is append-only'); END;
  CREATE TRIGGER evidence_no_delete BEFORE DELETE ON evidence
    BEGIN SELECT RAISE(ABORT, 'evidence is append-only'); END;

  CREATE TABLE roadmaps (
    goal_id   TEXT NOT NULL REFERENCES goals(id),
    version   INTEGER NOT NULL,
    topic_ids TEXT NOT NULL, -- JSON array, in roadmap order
    reason    TEXT NOT NULL,
    at        TEXT NOT NULL,
    PRIMARY KEY (goal_id, version)
  ) WITHOUT ROWID;

  -- A check spans several CLI calls; its probes are kept here between them. ended_at NULL = in progress.
  CREATE TABLE checks (
    goal_id     TEXT NOT NULL REFERENCES goals(id),
    started_at  TEXT NOT NULL,
    self_rating TEXT CHECK (self_rating IN ('low', 'mid', 'high')),
    probes      TEXT NOT NULL, -- JSON array of {topicId, score}, in probe order
    ended_at    TEXT,
    stop_reason TEXT CHECK (stop_reason IN ('max-probes', 'max-misses', 'defer-to-teaching', 'boundary-found', 'skipped')),
    PRIMARY KEY (goal_id, started_at)
  ) WITHOUT ROWID;

  CREATE TABLE profile (
    id       INTEGER PRIMARY KEY CHECK (id = 1),
    language TEXT
  );
  INSERT INTO profile (id, language) VALUES (1, NULL);

  -- Derived search index over topics; rebuild with INSERT INTO topic_fts(topic_fts) VALUES ('rebuild').
  CREATE VIRTUAL TABLE topic_fts USING fts5(
    title, can_do, content = 'topics', content_rowid = 'pk', tokenize = 'trigram'
  );
  CREATE TRIGGER topics_fts_insert AFTER INSERT ON topics BEGIN
    INSERT INTO topic_fts (rowid, title, can_do) VALUES (new.pk, new.title, new.can_do);
  END;
  CREATE TRIGGER topics_fts_delete AFTER DELETE ON topics BEGIN
    INSERT INTO topic_fts (topic_fts, rowid, title, can_do) VALUES ('delete', old.pk, old.title, old.can_do);
  END;
  CREATE TRIGGER topics_fts_update AFTER UPDATE OF title, can_do ON topics BEGIN
    INSERT INTO topic_fts (topic_fts, rowid, title, can_do) VALUES ('delete', old.pk, old.title, old.can_do);
    INSERT INTO topic_fts (rowid, title, can_do) VALUES (new.pk, new.title, new.can_do);
  END;
  `,
  /* 2: verbatim quote on sourced edges; NULL on edges recorded before it was required */ `
  ALTER TABLE edges ADD COLUMN quote TEXT;
  `,
  /* 3: outline on sources; NULL on sources recorded before it was required */ `
  ALTER TABLE sources ADD COLUMN outline TEXT;
  `,
  /* 4: plain text of the fetched page on sources; NULL on sources recorded before pages were saved */ `
  ALTER TABLE sources ADD COLUMN page_text TEXT;
  `,
];

/** Applies every migration newer than the database's `user_version`, each in its own transaction. */
export function migrate(db: Database): void {
  const { user_version: current } = db.query("PRAGMA user_version").get() as { user_version: number };
  if (current > MIGRATIONS.length) {
    throw new Error(
      `database schema v${current} is newer than this learn binary supports (v${MIGRATIONS.length}); update learn`,
    );
  }
  MIGRATIONS.slice(current).forEach((sql, i) => {
    db.transaction(() => {
      db.exec(sql);
      db.exec(`PRAGMA user_version = ${current + i + 1}`);
    }).immediate();
  });
}
