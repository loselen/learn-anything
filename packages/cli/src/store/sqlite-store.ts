// SQLite implementation of the core Store interface (bun:sqlite).
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  CheckSession,
  Edge,
  Evidence,
  Goal,
  GoalId,
  Mastery,
  Profile,
  RoadmapSnapshot,
  Source,
  SourceId,
  Store,
  Topic,
  TopicId,
  TopicSourceLink,
  TopicSourceRole,
} from "@learn-anything/core";
import { migrate } from "./schema.ts";

interface TopicRow {
  id: string;
  title: string;
  can_do: string;
  subject: string;
  stages: string;
  created_at: string;
  merged_into: string | null;
}
interface EdgeRow {
  topic_id: string;
  prereq_id: string;
  source_id: string | null;
  locator: string | null;
  quote: string | null;
  encompass: number;
}
interface GoalRow {
  id: string;
  target_id: string;
  why: string;
  target: string;
  depth: Goal["depth"];
  bloom: Goal["bloom"];
  created_at: string;
  last_touched_at: string;
}
interface SourceRow {
  id: string;
  title: string;
  authors: string;
  url: string;
  license: string | null;
  tier: Source["tier"];
  locator: string | null;
  archive_url: string | null;
  outline: string | null;
  page_text: string | null;
  accessed_at: string;
}
interface LinkRow {
  topic_id: string;
  source_id: string;
  role: TopicSourceLink["role"];
  locator: string | null;
}
interface MasteryRow {
  topic_id: string;
  state: Mastery["state"];
  current_stage: number;
  stability: number | null;
  difficulty: number;
  last_review: string | null;
}
interface EvidenceRow {
  topic_id: string;
  at: string;
  source: Evidence["source"];
  kind: Evidence["kind"];
  stage: number | null;
  score: Evidence["score"];
  hints_used: number;
  note: string;
}
interface CheckRow {
  goal_id: string;
  started_at: string;
  self_rating: CheckSession["selfRating"];
  probes: string;
  ended_at: string | null;
  stop_reason: CheckSession["stopReason"];
}
interface RoadmapRow {
  goal_id: string;
  version: number;
  topic_ids: string;
  reason: string;
  at: string;
}

const iso = (date: Date) => date.toISOString();
const date = (text: string) => new Date(text);

const toTopic = (r: TopicRow): Topic => ({
  id: r.id,
  canDo: r.can_do,
  title: r.title,
  subject: r.subject,
  stages: JSON.parse(r.stages) as string[],
  createdAt: date(r.created_at),
  mergedInto: r.merged_into,
});
const toEdge = (r: EdgeRow): Edge => ({
  topicId: r.topic_id,
  prereqId: r.prereq_id,
  evidence: r.source_id === null ? null : { sourceId: r.source_id, locator: r.locator ?? "", quote: r.quote },
  encompass: r.encompass,
});
const toGoal = (r: GoalRow): Goal => ({
  id: r.id,
  targetId: r.target_id,
  why: r.why,
  target: r.target,
  depth: r.depth,
  bloom: r.bloom,
  createdAt: date(r.created_at),
  lastTouchedAt: date(r.last_touched_at),
});
const toSource = (r: SourceRow): Source => ({
  id: r.id,
  title: r.title,
  authors: r.authors,
  url: r.url,
  license: r.license,
  tier: r.tier,
  locator: r.locator,
  archiveUrl: r.archive_url,
  outline: r.outline,
  pageText: r.page_text,
  accessedAt: date(r.accessed_at),
});
const toLink = (r: LinkRow): TopicSourceLink => ({
  topicId: r.topic_id,
  sourceId: r.source_id,
  role: r.role,
  locator: r.locator,
});
const toMastery = (r: MasteryRow): Mastery => ({
  topicId: r.topic_id,
  state: r.state,
  currentStage: r.current_stage,
  stability: r.stability,
  difficulty: r.difficulty,
  lastReview: r.last_review === null ? null : date(r.last_review),
});
const toEvidence = (r: EvidenceRow): Evidence => ({
  topicId: r.topic_id,
  at: date(r.at),
  source: r.source,
  kind: r.kind,
  stage: r.stage,
  score: r.score,
  hintsUsed: r.hints_used,
  note: r.note,
});
const toRoadmap = (r: RoadmapRow): RoadmapSnapshot => ({
  goalId: r.goal_id,
  version: r.version,
  topicIds: JSON.parse(r.topic_ids) as TopicId[],
  reason: r.reason,
  at: date(r.at),
});

const toCheck = (r: CheckRow): CheckSession => ({
  goalId: r.goal_id,
  startedAt: date(r.started_at),
  selfRating: r.self_rating,
  probes: JSON.parse(r.probes) as CheckSession["probes"],
  endedAt: r.ended_at === null ? null : date(r.ended_at),
  stopReason: r.stop_reason,
});
const optionalIso = (d: Date | null) => (d === null ? null : iso(d));

/** Words of 3+ characters as quoted FTS5 strings, OR-ed (trigram cannot match shorter strings). */
function ftsQuery(text: string): string | null {
  const words = new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => [...w].length >= 3),
  );
  return words.size === 0 ? null : [...words].map((w) => `"${w}"`).join(" OR ");
}

const TOPIC_COLUMNS = "t.id, t.title, t.can_do, t.subject, t.stages, t.created_at, t.merged_into";

export class SqliteStore implements Store {
  readonly db: Database;

  /** Opens (creating if needed) the database at `path` and applies pending migrations. */
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path, { create: true });
    this.db.exec("PRAGMA busy_timeout = 5000");
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA synchronous = NORMAL");
    this.db.exec("PRAGMA foreign_keys = ON");
    migrate(this.db);
  }

  close(): void {
    this.db.close();
  }

  /** Recomputes the topic search index from the topics table. */
  rebuildSearchIndex(): void {
    this.db.run("INSERT INTO topic_fts(topic_fts) VALUES ('rebuild')");
  }

  transaction<T>(fn: () => T): T {
    // IMMEDIATE takes the write lock up front, so busy_timeout applies instead of a later upgrade failing.
    return this.db.transaction(fn).immediate();
  }

  addTopic(topic: Topic): void {
    this.db
      .query(
        "INSERT INTO topics (id, title, can_do, subject, stages, created_at, merged_into) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(topic.id, topic.title, topic.canDo, topic.subject, JSON.stringify(topic.stages), iso(topic.createdAt), topic.mergedInto);
  }

  getTopic(id: TopicId): Topic | null {
    const row = this.db.query<TopicRow, [string]>(`SELECT ${TOPIC_COLUMNS} FROM topics t WHERE t.id = ?`).get(id);
    return row === null ? null : toTopic(row);
  }

  updateTopic(topic: Topic): void {
    const { changes } = this.db
      .query(
        "UPDATE topics SET title = ?, can_do = ?, subject = ?, stages = ?, created_at = ?, merged_into = ? WHERE id = ?",
      )
      .run(
        topic.title,
        topic.canDo,
        topic.subject,
        JSON.stringify(topic.stages),
        iso(topic.createdAt),
        topic.mergedInto,
        topic.id,
      );
    if (changes === 0) throw new Error(`topic ${topic.id} not found`);
  }

  findTopicCandidates(text: string, limit = 10): Topic[] {
    const query = ftsQuery(text);
    if (query === null) return [];
    return this.db
      .query<TopicRow, [string, number]>(
        `SELECT ${TOPIC_COLUMNS} FROM topic_fts f JOIN topics t ON t.pk = f.rowid
         WHERE topic_fts MATCH ? AND t.merged_into IS NULL ORDER BY bm25(topic_fts), t.id LIMIT ?`,
      )
      .all(query, limit)
      .map(toTopic);
  }

  listTopics(ids: readonly TopicId[]): Topic[] {
    const rows = this.db
      .query<TopicRow, [string]>(`SELECT ${TOPIC_COLUMNS} FROM topics t WHERE t.id IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(ids));
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.flatMap((id) => {
      const row = byId.get(id);
      return row === undefined ? [] : [toTopic(row)];
    });
  }

  listAllTopics(): Topic[] {
    return this.db.query<TopicRow, []>(`SELECT ${TOPIC_COLUMNS} FROM topics t ORDER BY t.id`).all().map(toTopic);
  }

  addEdge(edge: Edge): void {
    this.transaction(() => {
      const cycle = this.db
        .query<unknown, [string, string]>(
          `WITH RECURSIVE ancestors(id) AS (
             SELECT ?1 UNION SELECT e.prereq_id FROM edges e JOIN ancestors a ON e.topic_id = a.id
           )
           SELECT 1 FROM ancestors WHERE id = ?2 LIMIT 1`,
        )
        .get(edge.prereqId, edge.topicId);
      if (cycle !== null) throw new Error(`edge ${edge.topicId} → ${edge.prereqId} would create a cycle`);
      this.db
        .query(
          `INSERT INTO edges (topic_id, prereq_id, source_id, locator, quote, encompass) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (topic_id, prereq_id) DO UPDATE SET
             source_id = excluded.source_id, locator = excluded.locator, quote = excluded.quote, encompass = excluded.encompass`,
        )
        .run(
          edge.topicId,
          edge.prereqId,
          edge.evidence?.sourceId ?? null,
          edge.evidence?.locator ?? null,
          edge.evidence?.quote ?? null,
          edge.encompass,
        );
    });
  }

  removeEdge(topicId: TopicId, prereqId: TopicId): boolean {
    return this.db.query("DELETE FROM edges WHERE topic_id = ? AND prereq_id = ?").run(topicId, prereqId).changes > 0;
  }

  listEdgesFor(ids: readonly TopicId[]): Edge[] {
    return this.db
      .query<EdgeRow, [string]>(
        "SELECT * FROM edges WHERE topic_id IN (SELECT value FROM json_each(?)) ORDER BY topic_id, prereq_id",
      )
      .all(JSON.stringify(ids))
      .map(toEdge);
  }

  listAllEdges(): Edge[] {
    return this.db.query<EdgeRow, []>("SELECT * FROM edges ORDER BY topic_id, prereq_id").all().map(toEdge);
  }

  addGoal(goal: Goal): void {
    this.db
      .query(
        `INSERT INTO goals (id, target_id, why, target, depth, bloom, created_at, last_touched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(goal.id, goal.targetId, goal.why, goal.target, goal.depth, goal.bloom, iso(goal.createdAt), iso(goal.lastTouchedAt));
  }

  getGoal(id: GoalId): Goal | null {
    const row = this.db.query<GoalRow, [string]>("SELECT * FROM goals WHERE id = ?").get(id);
    return row === null ? null : toGoal(row);
  }

  listGoals(): Goal[] {
    return this.db.query<GoalRow, []>("SELECT * FROM goals ORDER BY last_touched_at DESC").all().map(toGoal);
  }

  touchGoal(id: GoalId, at: Date): void {
    const { changes } = this.db.query("UPDATE goals SET last_touched_at = ? WHERE id = ?").run(iso(at), id);
    if (changes === 0) throw new Error(`goal ${id} not found`);
  }

  addSource(source: Source): void {
    this.db
      .query(
        `INSERT INTO sources (id, title, authors, url, license, tier, locator, archive_url, outline, page_text, accessed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        source.id,
        source.title,
        source.authors,
        source.url,
        source.license,
        source.tier,
        source.locator,
        source.archiveUrl,
        source.outline ?? null,
        source.pageText ?? null,
        iso(source.accessedAt),
      );
  }

  updateSource(source: Source): void {
    const { changes } = this.db
      .query(
        `UPDATE sources SET title = ?, authors = ?, url = ?, license = ?, tier = ?, locator = ?, archive_url = ?, outline = ?,
         page_text = ?, accessed_at = ? WHERE id = ?`,
      )
      .run(
        source.title,
        source.authors,
        source.url,
        source.license,
        source.tier,
        source.locator,
        source.archiveUrl,
        source.outline ?? null,
        source.pageText ?? null,
        iso(source.accessedAt),
        source.id,
      );
    if (changes === 0) throw new Error(`source ${source.id} not found`);
  }

  getSource(id: SourceId): Source | null {
    const row = this.db.query<SourceRow, [string]>("SELECT * FROM sources WHERE id = ?").get(id);
    return row === null ? null : toSource(row);
  }

  listSources(): Source[] {
    return this.db.query<SourceRow, []>("SELECT * FROM sources ORDER BY id").all().map(toSource);
  }

  unlinkTopicSource(topicId: TopicId, sourceId: SourceId, role: TopicSourceRole): boolean {
    return (
      this.db
        .query("DELETE FROM topic_sources WHERE topic_id = ? AND source_id = ? AND role = ?")
        .run(topicId, sourceId, role).changes > 0
    );
  }

  listAllTopicSources(): TopicSourceLink[] {
    return this.db.query<LinkRow, []>("SELECT * FROM topic_sources ORDER BY id").all().map(toLink);
  }

  linkTopicSource(link: TopicSourceLink): void {
    this.db
      .query("INSERT INTO topic_sources (topic_id, source_id, role, locator) VALUES (?, ?, ?, ?)")
      .run(link.topicId, link.sourceId, link.role, link.locator);
  }

  listTopicSources(topicId: TopicId): TopicSourceLink[] {
    return this.db
      .query<LinkRow, [string]>("SELECT * FROM topic_sources WHERE topic_id = ? ORDER BY id")
      .all(topicId)
      .map(toLink);
  }

  getMastery(topicId: TopicId): Mastery | null {
    const row = this.db.query<MasteryRow, [string]>("SELECT * FROM mastery WHERE topic_id = ?").get(topicId);
    return row === null ? null : toMastery(row);
  }

  upsertMastery(m: Mastery): void {
    this.db
      .query(
        `INSERT INTO mastery (topic_id, state, current_stage, stability, difficulty, last_review) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (topic_id) DO UPDATE SET state = excluded.state, current_stage = excluded.current_stage,
           stability = excluded.stability, difficulty = excluded.difficulty, last_review = excluded.last_review`,
      )
      .run(m.topicId, m.state, m.currentStage, m.stability, m.difficulty, m.lastReview === null ? null : iso(m.lastReview));
  }

  listMastery(ids?: readonly TopicId[]): Mastery[] {
    const rows =
      ids === undefined
        ? this.db.query<MasteryRow, []>("SELECT * FROM mastery ORDER BY topic_id").all()
        : this.db
            .query<MasteryRow, [string]>(
              "SELECT * FROM mastery WHERE topic_id IN (SELECT value FROM json_each(?)) ORDER BY topic_id",
            )
            .all(JSON.stringify(ids));
    return rows.map(toMastery);
  }

  appendEvidence(e: Evidence): void {
    this.db
      .query(
        `INSERT INTO evidence (topic_id, at, source, kind, stage, score, hints_used, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(e.topicId, iso(e.at), e.source, e.kind, e.stage, e.score, e.hintsUsed, e.note);
  }

  listEvidence(topicId: TopicId): Evidence[] {
    return this.db
      .query<EvidenceRow, [string]>("SELECT * FROM evidence WHERE topic_id = ? ORDER BY at, id")
      .all(topicId)
      .map(toEvidence);
  }

  listAllEvidence(): Evidence[] {
    return this.db.query<EvidenceRow, []>("SELECT * FROM evidence ORDER BY at, id").all().map(toEvidence);
  }

  latestRoadmap(goalId: GoalId): RoadmapSnapshot | null {
    const row = this.db
      .query<RoadmapRow, [string]>("SELECT * FROM roadmaps WHERE goal_id = ? ORDER BY version DESC LIMIT 1")
      .get(goalId);
    return row === null ? null : toRoadmap(row);
  }

  addRoadmap(s: RoadmapSnapshot): void {
    this.db
      .query("INSERT INTO roadmaps (goal_id, version, topic_ids, reason, at) VALUES (?, ?, ?, ?, ?)")
      .run(s.goalId, s.version, JSON.stringify(s.topicIds), s.reason, iso(s.at));
  }

  listRoadmaps(): RoadmapSnapshot[] {
    return this.db.query<RoadmapRow, []>("SELECT * FROM roadmaps ORDER BY goal_id, version").all().map(toRoadmap);
  }

  saveCheck(c: CheckSession): void {
    this.db
      .query(
        `INSERT INTO checks (goal_id, started_at, self_rating, probes, ended_at, stop_reason) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (goal_id, started_at) DO UPDATE SET self_rating = excluded.self_rating,
           probes = excluded.probes, ended_at = excluded.ended_at, stop_reason = excluded.stop_reason`,
      )
      .run(c.goalId, iso(c.startedAt), c.selfRating, JSON.stringify(c.probes), optionalIso(c.endedAt), c.stopReason);
  }

  openCheck(goalId: GoalId): CheckSession | null {
    const row = this.db
      .query<CheckRow, [string]>(
        "SELECT * FROM checks WHERE goal_id = ? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1",
      )
      .get(goalId);
    return row === null ? null : toCheck(row);
  }

  listChecks(): CheckSession[] {
    return this.db.query<CheckRow, []>("SELECT * FROM checks ORDER BY started_at, goal_id").all().map(toCheck);
  }

  getProfile(): Profile {
    const row = this.db.query<{ language: string | null }, []>("SELECT language FROM profile WHERE id = 1").get();
    return { language: row?.language ?? null };
  }

  setProfile(profile: Profile): void {
    this.db.query("UPDATE profile SET language = ? WHERE id = 1").run(profile.language);
  }
}
