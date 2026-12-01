import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { frontier, goalSubgraph, newMastery, type Mastery, type Topic } from "@learn-anything/core";
import { storeContract } from "@learn-anything/core/store.contract";
import { Database } from "bun:sqlite";
import { MIGRATIONS } from "./schema.ts";
import { SqliteStore } from "./sqlite-store.ts";

storeContract("SqliteStore", () => new SqliteStore(":memory:"));

const T0 = new Date("2026-03-01T10:00:00Z");
const topic = (id: string, canDo = `can do ${id}`, title = id): Topic => ({
  id,
  canDo,
  title,
  subject: "math",
  stages: ["s1", "s2"],
  createdAt: T0,
  mergedInto: null,
});

const tempDirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "learn-test-"));
  tempDirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("SqliteStore on disk", () => {
  test("creates the parent directory and sets the pragmas", () => {
    const path = join(tempDir(), "nested", "dir", "learn.db");
    const store = new SqliteStore(path);
    expect(existsSync(path)).toBe(true);
    const pragma = (name: string) => Object.values(store.db.query(`PRAGMA ${name}`).get() as object)[0];
    expect(pragma("journal_mode")).toBe("wal");
    expect(pragma("busy_timeout")).toBe(5000);
    expect(pragma("foreign_keys")).toBe(1);
    expect(pragma("synchronous")).toBe(1); // NORMAL
    store.close();
  });

  test("migrations run once and data survives reopening", () => {
    const path = join(tempDir(), "learn.db");
    const first = new SqliteStore(path);
    expect(first.db.query("PRAGMA user_version").get()).toEqual({ user_version: MIGRATIONS.length });
    first.addTopic(topic("a"));
    first.close();

    const second = new SqliteStore(path);
    expect(second.db.query("PRAGMA user_version").get()).toEqual({ user_version: MIGRATIONS.length });
    expect(second.getTopic("a")).toEqual(topic("a"));
    expect(second.findTopicCandidates("can do a").map((t) => t.id)).toEqual(["a"]);
    second.close();
  });

  test("edges from a v1 database keep their source and get no quote", () => {
    const path = join(tempDir(), "learn.db");
    const v1 = new Database(path);
    v1.exec(MIGRATIONS[0] ?? "");
    v1.exec("PRAGMA user_version = 1");
    v1.exec(`INSERT INTO topics (id, title, can_do, subject, stages, created_at) VALUES
      ('a', 'a', 'can do a', 'math', '[]', '${T0.toISOString()}'), ('b', 'b', 'can do b', 'math', '[]', '${T0.toISOString()}')`);
    v1.exec(`INSERT INTO sources (id, title, authors, url, tier, accessed_at) VALUES ('s', 'S', '', 'u', 'A', '${T0.toISOString()}')`);
    v1.exec("INSERT INTO edges (topic_id, prereq_id, source_id, locator) VALUES ('b', 'a', 's', '§1')");
    v1.close();
    const store = new SqliteStore(path);
    expect(store.listAllEdges()).toEqual([
      { topicId: "b", prereqId: "a", evidence: { sourceId: "s", locator: "§1", quote: null }, encompass: 0 },
    ]);
    store.close();
  });

  test("sources from a v2 database get no outline", () => {
    const path = join(tempDir(), "learn.db");
    const v2 = new Database(path);
    v2.exec(MIGRATIONS[0] ?? "");
    v2.exec(MIGRATIONS[1] ?? "");
    v2.exec("PRAGMA user_version = 2");
    v2.exec(`INSERT INTO sources (id, title, authors, url, tier, accessed_at) VALUES ('s', 'S', '', 'u', 'A', '${T0.toISOString()}')`);
    v2.close();
    const store = new SqliteStore(path);
    expect(store.getSource("s")?.outline).toBeNull();
    store.close();
  });

  test("sources from a v3 database get no page text", () => {
    const path = join(tempDir(), "learn.db");
    const v3 = new Database(path);
    for (const sql of MIGRATIONS.slice(0, 3)) v3.exec(sql);
    v3.exec("PRAGMA user_version = 3");
    v3.exec(`INSERT INTO sources (id, title, authors, url, tier, outline, accessed_at) VALUES ('s', 'S', '', 'u', 'A', 'o', '${T0.toISOString()}')`);
    v3.close();
    const store = new SqliteStore(path);
    expect(store.getSource("s")?.pageText).toBeNull();
    expect(store.getSource("s")?.outline).toBe("o");
    store.close();
  });
});

describe("SqliteStore schema", () => {
  test("stores timestamps as ISO-8601 UTC text", () => {
    const store = new SqliteStore(":memory:");
    store.addTopic({ ...topic("a"), createdAt: new Date("2026-03-01T10:00:00.5+02:00") });
    expect(store.db.query("SELECT created_at FROM topics").get()).toEqual({ created_at: "2026-03-01T08:00:00.500Z" });
  });

  test("enforces referential integrity", () => {
    const store = new SqliteStore(":memory:");
    store.addTopic(topic("a"));
    expect(() => store.addEdge({ topicId: "a", prereqId: "missing", evidence: null, encompass: 0 })).toThrow();
    expect(() => store.upsertMastery(newMastery("missing"))).toThrow();
    expect(() =>
      store.addEdge({ topicId: "a", prereqId: "a", evidence: { sourceId: "nope", locator: "x", quote: null }, encompass: 0 }),
    ).toThrow();
  });

  test("evidence rows cannot be changed or deleted", () => {
    const store = new SqliteStore(":memory:");
    store.addTopic(topic("a"));
    store.appendEvidence({ topicId: "a", at: T0, source: "lesson", kind: "stage", stage: 0, score: "full", hintsUsed: 0, note: "" });
    expect(() => store.db.run("UPDATE evidence SET note = 'x'")).toThrow(/append-only/);
    expect(() => store.db.run("DELETE FROM evidence")).toThrow(/append-only/);
  });

  test("has indexes for the hot queries", () => {
    const store = new SqliteStore(":memory:");
    const plan = (sql: string) =>
      (store.db.query(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail).join("\n");
    expect(plan("SELECT * FROM edges WHERE topic_id = 'a'")).toContain("USING");
    expect(plan("SELECT * FROM edges WHERE prereq_id = 'a'")).toContain("USING");
    expect(plan("SELECT * FROM evidence WHERE topic_id = 'a' ORDER BY at")).toMatch(/USING INDEX evidence_by_topic_at(?![\s\S]*TEMP B-TREE)/);
    expect(plan("SELECT * FROM goals ORDER BY last_touched_at DESC")).toMatch(/USING INDEX goals_by_last_touched(?![\s\S]*TEMP B-TREE)/);
  });
});

describe("SqliteStore topic search (FTS5 trigram)", () => {
  const seeded = () => {
    const store = new SqliteStore(":memory:");
    store.addTopic(topic("frac", "Given two fractions, add them", "Adding fractions"));
    store.addTopic(topic("int", "Given two integers, add them", "Integer addition"));
    store.addTopic(topic("chord", "Play a C major chord", "C major"));
    return store;
  };

  test("matches inside words, so 'add' finds 'adding' and 'addition'", () => {
    const store = seeded();
    expect(store.findTopicCandidates("addi").map((t) => t.id).sort()).toEqual(["frac", "int"]);
    expect(store.findTopicCandidates("fraction").map((t) => t.id)).toEqual(["frac"]);
  });

  test("ignores query words shorter than three characters", () => {
    const store = seeded();
    expect(store.findTopicCandidates("C")).toEqual([]);
    expect(store.findTopicCandidates("a C major").map((t) => t.id)).toEqual(["chord"]);
  });

  test("the search index is derived and can be rebuilt from the topics table", () => {
    const store = seeded();
    store.db.run("INSERT INTO topic_fts(topic_fts) VALUES ('delete-all')");
    expect(store.findTopicCandidates("fractions")).toEqual([]);
    store.rebuildSearchIndex();
    expect(store.findTopicCandidates("fractions").map((t) => t.id)).toEqual(["frac"]);
  });
});

describe("SqliteStore performance", () => {
  // A shared map: 20 goal areas of 100 topics, each topic requiring the previous one and one
  // random earlier topic in its area; areas 1–19 also build on a shared foundation (area 0).
  test("goal subgraph fetch + frontier on ~2,000 topics / ~4,000 edges stays well under 100 ms", () => {
    const store = new SqliteStore(":memory:");
    let seed = 42;
    const random = (n: number) => Math.floor((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31 * n);
    const AREAS = 20;
    const SIZE = 100;
    const id = (area: number, i: number) => `a${area}-${i}`;
    let edges = 0;
    const require = (topicId: string, prereqId: string) => {
      store.addEdge({ topicId, prereqId, evidence: null, encompass: 0 });
      edges++;
    };
    store.transaction(() => {
      for (let a = 0; a < AREAS; a++) {
        for (let i = 0; i < SIZE; i++) store.addTopic(topic(id(a, i)));
        for (let i = 1; i < SIZE; i++) {
          require(id(a, i), id(a, i - 1));
          if (i > 1) require(id(a, i), id(a, random(i - 1)));
        }
        if (a > 0) for (let k = 0; k < 5; k++) require(id(a, random(SIZE)), id(0, random(SIZE)));
        for (let i = 0; i < (a === 0 ? SIZE : SIZE / 2); i++) store.upsertMastery({ ...newMastery(id(a, i)), state: "mastered" });
      }
    });
    expect(edges).toBeGreaterThanOrEqual(3900);

    const target = id(AREAS - 1, SIZE - 1);
    const start = performance.now();
    const subgraph = goalSubgraph(store.listAllEdges(), target);
    const masteries = new Map<string, Mastery>(store.listMastery([...subgraph.nodes]).map((m) => [m.topicId, m]));
    const result = frontier(subgraph, masteries, new Map([...subgraph.nodes].map((n) => [n, 2])));
    const elapsed = performance.now() - start;
    console.log(`perf: ${edges} edges; subgraph ${subgraph.nodes.size} nodes / ${subgraph.edges.length} edges + frontier in ${elapsed.toFixed(1)} ms`);

    expect(result).toEqual([id(AREAS - 1, SIZE / 2)]);
    expect(elapsed).toBeLessThan(100);
  });

  // Worst case: one long chain plus skip edges, so the goal pulls in every topic. Seeded via
  // raw SQL because per-edge cycle checks would dominate setup time.
  test("worst-case goal spanning all ~2,000 topics / ~4,000 edges stays under 100 ms", () => {
    const store = new SqliteStore(":memory:");
    const N = 2000;
    const id = (i: number) => `c${i}`;
    store.transaction(() => {
      for (let i = 0; i < N; i++) store.addTopic(topic(id(i)));
      const insert = store.db.prepare("INSERT INTO edges (topic_id, prereq_id, encompass) VALUES (?, ?, 0)");
      for (let i = 1; i < N; i++) {
        insert.run(id(i), id(i - 1));
        if (i > 1) insert.run(id(i), id(i - 2));
      }
      for (let i = 0; i < N / 2; i++) store.upsertMastery({ ...newMastery(id(i)), state: "mastered" });
    });

    const start = performance.now();
    const subgraph = goalSubgraph(store.listAllEdges(), id(N - 1));
    const masteries = new Map<string, Mastery>(store.listMastery([...subgraph.nodes]).map((m) => [m.topicId, m]));
    const result = frontier(subgraph, masteries, new Map([...subgraph.nodes].map((n) => [n, 2])));
    const elapsed = performance.now() - start;
    console.log(`perf (worst case): subgraph ${subgraph.nodes.size} nodes / ${subgraph.edges.length} edges + frontier in ${elapsed.toFixed(1)} ms`);

    expect(subgraph.nodes.size).toBe(N);
    expect(result).toEqual([id(N / 2)]);
    expect(elapsed).toBeLessThan(100);
  });
});

describe("schema version guard", () => {
  test("refuses a database whose schema is newer than this binary", () => {
    const dir = mkdtempSync(join(tmpdir(), "learn-guard-"));
    try {
      const file = join(dir, "learn.db");
      const store = new SqliteStore(file);
      store.db.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`);
      store.close();
      expect(() => new SqliteStore(file)).toThrow(/newer than this learn binary/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
