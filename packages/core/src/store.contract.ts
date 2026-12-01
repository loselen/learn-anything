// Behaviour every Store implementation must share. Run it from each implementation's test file.
import { beforeEach, describe, expect, test } from "bun:test";
import type { CheckSession } from "./check.ts";
import { newMastery } from "./mastery.ts";
import type { Store } from "./store.ts";
import type { Edge, Evidence, Goal, Mastery, Source, Topic } from "./types.ts";

const T0 = new Date("2026-03-01T10:00:00Z");
const T1 = new Date("2026-03-02T10:00:00Z");
const T2 = new Date("2026-03-03T10:00:00.123Z");

const topic = (id: string, canDo = `can do ${id}`, title = id): Topic => ({
  id,
  canDo,
  title,
  subject: "math",
  stages: ["s1", "s2"],
  createdAt: T0,
  mergedInto: null,
});
const edge = (topicId: string, prereqId: string): Edge => ({ topicId, prereqId, evidence: null, encompass: 0 });
const goal = (id: string, lastTouchedAt: Date, targetId = "a"): Goal => ({
  id,
  targetId,
  why: "w",
  target: "x",
  depth: "use",
  bloom: "apply-analyze",
  createdAt: T0,
  lastTouchedAt,
});
const source = (id: string): Source => ({
  id,
  title: "Open textbook",
  authors: "Uni",
  url: "https://example.org",
  license: "CC BY",
  tier: "A",
  locator: null,
  archiveUrl: null,
  outline: "1 Basics; 2 Applications",
  pageText: "Chapter 1. Basics come before applications.",
  accessedAt: T0,
});
const evidence = (topicId: string, note: string): Evidence => ({
  topicId,
  at: T0,
  source: "lesson",
  kind: "stage",
  stage: 0,
  score: "full",
  hintsUsed: 0,
  note,
});
const byEdge = (a: Edge, b: Edge) =>
  a.topicId.localeCompare(b.topicId) || a.prereqId.localeCompare(b.prereqId);

/**
 * Registers the shared Store test suite. `makeStore` must return a fresh, empty store.
 * Tests create the topics, goals and sources they reference, so stores that enforce
 * referential integrity pass too.
 */
export function storeContract(name: string, makeStore: () => Store): void {
  describe(`Store contract: ${name}`, () => {
    let store: Store;
    const addTopics = (...ids: string[]) => ids.forEach((id) => store.addTopic(topic(id)));

    beforeEach(() => {
      store = makeStore();
    });

    describe("topics", () => {
      test("add, get, update", () => {
        store.addTopic(topic("a"));
        expect(store.getTopic("a")).toEqual(topic("a"));
        store.updateTopic({ ...topic("a"), title: "A", stages: ["x", "y", "z"] });
        expect(store.getTopic("a")).toEqual({ ...topic("a"), title: "A", stages: ["x", "y", "z"] });
        expect(store.getTopic("missing")).toBeNull();
      });
      test("adding a duplicate id or updating a missing topic throws", () => {
        store.addTopic(topic("a"));
        expect(() => store.addTopic(topic("a"))).toThrow();
        expect(() => store.updateTopic(topic("b"))).toThrow();
      });
      test("returned objects are copies", () => {
        store.addTopic(topic("a"));
        const got = store.getTopic("a");
        got?.stages.push("mutated");
        got?.createdAt.setTime(0);
        expect(store.getTopic("a")).toEqual(topic("a"));
      });
      test("stored objects are copies of the argument", () => {
        const input = topic("a");
        store.addTopic(input);
        input.stages.push("mutated");
        input.title = "changed";
        expect(store.getTopic("a")).toEqual(topic("a"));
      });
      test("timestamps round-trip with millisecond precision", () => {
        store.addTopic({ ...topic("a"), createdAt: T2 });
        expect(store.getTopic("a")?.createdAt).toEqual(T2);
      });
      test("mergedInto round-trips through add and update", () => {
        addTopics("a", "b");
        store.updateTopic({ ...topic("b"), mergedInto: "a" });
        expect(store.getTopic("b")?.mergedInto).toBe("a");
        store.addTopic({ ...topic("c"), mergedInto: "a" });
        expect(store.getTopic("c")?.mergedInto).toBe("a");
      });
      test("listAllTopics returns every topic, merged ones included, by id", () => {
        addTopics("b", "a");
        store.updateTopic({ ...topic("b"), mergedInto: "a" });
        expect(store.listAllTopics().map((t) => t.id)).toEqual(["a", "b"]);
      });
      test("listTopics returns the requested ids in order, skipping missing", () => {
        addTopics("a", "b");
        expect(store.listTopics(["b", "x", "a"]).map((t) => t.id)).toEqual(["b", "a"]);
        expect(store.listTopics([])).toEqual([]);
      });
    });

    describe("findTopicCandidates", () => {
      beforeEach(() => {
        store.addTopic(topic("frac", "Given two fractions, add them", "Adding fractions"));
        store.addTopic(topic("int", "Given two integers, add them", "Integer addition"));
        store.addTopic(topic("chord", "Play a C major chord", "C major"));
      });
      test("finds topics sharing words with the query, best match first", () => {
        const ids = store.findTopicCandidates("add fractions").map((t) => t.id);
        expect(ids[0]).toBe("frac");
        expect(ids).toContain("int");
        expect(ids).not.toContain("chord");
      });
      test("matches the title as well as the can-do statement", () => {
        expect(store.findTopicCandidates("integer").map((t) => t.id)).toEqual(["int"]);
      });
      test("is case-insensitive and respects the limit", () => {
        expect(store.findTopicCandidates("ADD", 1)).toHaveLength(1);
        expect(store.findTopicCandidates("MAJOR CHORD").map((t) => t.id)).toEqual(["chord"]);
      });
      test("returns nothing when no words match", () => {
        expect(store.findTopicCandidates("violin")).toEqual([]);
        expect(store.findTopicCandidates("")).toEqual([]);
      });
      test("reflects updated topics", () => {
        store.updateTopic({ ...topic("chord"), title: "Violin bowing", canDo: "Bow an open string" });
        expect(store.findTopicCandidates("violin").map((t) => t.id)).toEqual(["chord"]);
        expect(store.findTopicCandidates("major")).toEqual([]);
      });
      test("skips merged topics", () => {
        store.updateTopic({ ...topic("int", "Given two integers, add them", "Integer addition"), mergedInto: "frac" });
        expect(store.findTopicCandidates("add").map((t) => t.id)).toEqual(["frac"]);
      });
      test("treats query punctuation as plain text", () => {
        expect(store.findTopicCandidates(`"fractions" OR (NOT* chord:`).map((t) => t.id)).toContain("frac");
      });
    });

    describe("edges", () => {
      beforeEach(() => addTopics("a", "b", "c", "d"));
      test("add, list for topics, list all, remove", () => {
        store.addEdge(edge("b", "a"));
        store.addEdge(edge("c", "b"));
        expect(store.listEdgesFor(["c"])).toEqual([edge("c", "b")]);
        expect(store.listEdgesFor(["b", "c"]).sort(byEdge)).toEqual([edge("b", "a"), edge("c", "b")]);
        expect(store.listEdgesFor([])).toEqual([]);
        expect(store.listAllEdges()).toHaveLength(2);
        expect(store.removeEdge("c", "b")).toBe(true);
        expect(store.removeEdge("c", "b")).toBe(false);
        expect(store.listAllEdges()).toEqual([edge("b", "a")]);
      });
      test("adding an edge that would create a cycle is refused", () => {
        store.addEdge(edge("b", "a"));
        store.addEdge(edge("c", "b"));
        store.addEdge(edge("d", "c"));
        expect(() => store.addEdge(edge("a", "d"))).toThrow(/cycle/);
        expect(() => store.addEdge(edge("a", "c"))).toThrow(/cycle/);
        expect(() => store.addEdge(edge("a", "a"))).toThrow(/cycle/);
        expect(store.listAllEdges()).toHaveLength(3);
      });
      test("diamonds are not cycles", () => {
        store.addEdge(edge("b", "a"));
        store.addEdge(edge("c", "a"));
        store.addEdge(edge("d", "b"));
        store.addEdge(edge("d", "c"));
        store.addEdge(edge("d", "a"));
        expect(store.listAllEdges()).toHaveLength(5);
      });
      test("re-adding an existing edge replaces its evidence and weight", () => {
        store.addSource(source("s"));
        store.addEdge(edge("b", "a"));
        const updated: Edge = { ...edge("b", "a"), evidence: { sourceId: "s", locator: "§2.1", quote: "A verbatim prerequisite quote." }, encompass: 0.5 };
        store.addEdge(updated);
        expect(store.listAllEdges()).toEqual([updated]);
        store.addEdge(edge("b", "a"));
        expect(store.listAllEdges()).toEqual([edge("b", "a")]);
      });
      test("returned and stored edges are copies", () => {
        store.addSource(source("s"));
        const input: Edge = { ...edge("b", "a"), evidence: { sourceId: "s", locator: "p. 1", quote: null } };
        store.addEdge(input);
        if (input.evidence) input.evidence.locator = "mutated";
        const [got] = store.listAllEdges();
        if (got?.evidence) got.evidence.locator = "mutated";
        expect(store.listAllEdges()[0]?.evidence?.locator).toBe("p. 1");
      });
    });

    describe("goals", () => {
      beforeEach(() => addTopics("a"));
      test("add, get, list most recently touched first, touch", () => {
        store.addGoal(goal("g1", T0));
        store.addGoal(goal("g2", T1));
        expect(store.getGoal("g1")).toEqual(goal("g1", T0));
        expect(store.listGoals().map((g) => g.id)).toEqual(["g2", "g1"]);
        store.touchGoal("g1", T2);
        expect(store.listGoals().map((g) => g.id)).toEqual(["g1", "g2"]);
        expect(store.getGoal("g1")?.lastTouchedAt).toEqual(T2);
        expect(store.getGoal("nope")).toBeNull();
      });
      test("adding a duplicate id or touching a missing goal throws", () => {
        store.addGoal(goal("g1", T0));
        expect(() => store.addGoal(goal("g1", T1))).toThrow();
        expect(() => store.touchGoal("nope", T1)).toThrow();
      });
    });

    describe("sources and links", () => {
      beforeEach(() => addTopics("a", "b"));
      test("add source, link to topic, list links", () => {
        const full: Source = { ...source("s"), locator: "ch. 1", archiveUrl: "https://web.archive.org/x", license: null };
        store.addSource(full);
        store.linkTopicSource({ topicId: "a", sourceId: "s", role: "teaches", locator: "ch. 2" });
        expect(store.getSource("s")).toEqual(full);
        expect(store.getSource("nope")).toBeNull();
        expect(store.listTopicSources("a")).toEqual([{ topicId: "a", sourceId: "s", role: "teaches", locator: "ch. 2" }]);
        expect(store.listTopicSources("b")).toEqual([]);
      });
      test("updateSource replaces every field but the id; a missing source throws", () => {
        store.addSource(source("s"));
        const updated: Source = { ...source("s"), title: "Second edition", tier: "B", outline: null, pageText: null, accessedAt: T1 };
        store.updateSource(updated);
        expect(store.getSource("s")).toEqual(updated);
        expect(() => store.updateSource(source("nope"))).toThrow();
      });
      test("links are listed in the order they were added", () => {
        store.addSource(source("s"));
        store.addSource(source("t"));
        store.linkTopicSource({ topicId: "a", sourceId: "t", role: "defines", locator: null });
        store.linkTopicSource({ topicId: "a", sourceId: "s", role: "exercise", locator: "q. 3" });
        expect(store.listTopicSources("a").map((l) => l.sourceId)).toEqual(["t", "s"]);
      });
      test("listSources by id; listAllTopicSources in the order added", () => {
        store.addSource(source("t"));
        store.addSource(source("s"));
        store.linkTopicSource({ topicId: "b", sourceId: "t", role: "defines", locator: null });
        store.linkTopicSource({ topicId: "a", sourceId: "s", role: "exercise", locator: "q. 3" });
        expect(store.listSources().map((x) => x.id)).toEqual(["s", "t"]);
        expect(store.listAllTopicSources().map((l) => l.topicId)).toEqual(["b", "a"]);
      });
      test("unlinkTopicSource removes the matching links only", () => {
        store.addSource(source("s"));
        store.linkTopicSource({ topicId: "a", sourceId: "s", role: "teaches", locator: null });
        store.linkTopicSource({ topicId: "a", sourceId: "s", role: "exercise", locator: null });
        store.linkTopicSource({ topicId: "b", sourceId: "s", role: "teaches", locator: null });
        expect(store.unlinkTopicSource("a", "s", "teaches")).toBe(true);
        expect(store.unlinkTopicSource("a", "s", "teaches")).toBe(false);
        expect(store.listTopicSources("a").map((l) => l.role)).toEqual(["exercise"]);
        expect(store.listTopicSources("b")).toHaveLength(1);
      });
      test("adding a duplicate source id throws", () => {
        store.addSource(source("s"));
        expect(() => store.addSource(source("s"))).toThrow();
      });
    });

    describe("mastery and evidence", () => {
      beforeEach(() => addTopics("a", "b"));
      test("mastery get / upsert / list", () => {
        expect(store.getMastery("a")).toBeNull();
        store.upsertMastery(newMastery("a"));
        store.upsertMastery({ ...newMastery("a"), state: "learning" });
        store.upsertMastery(newMastery("b"));
        expect(store.getMastery("a")?.state).toBe("learning");
        expect(store.listMastery().map((m) => m.topicId).sort()).toEqual(["a", "b"]);
        expect(store.listMastery(["b"]).map((m) => m.topicId)).toEqual(["b"]);
        expect(store.listMastery([])).toEqual([]);
      });
      test("every mastery field round-trips", () => {
        const m: Mastery = { topicId: "a", state: "mastered", currentStage: 2, stability: 3.25, difficulty: 6.5, lastReview: T2 };
        store.upsertMastery(m);
        expect(store.getMastery("a")).toEqual(m);
      });
      test("evidence is append-only and listed oldest first per topic", () => {
        store.appendEvidence(evidence("a", "1"));
        store.appendEvidence(evidence("b", "x"));
        store.appendEvidence(evidence("a", "2"));
        expect(store.listEvidence("a").map((e) => e.note)).toEqual(["1", "2"]);
      });
      test("listAllEvidence: every topic, oldest first, ties in insertion order", () => {
        store.appendEvidence({ ...evidence("b", "late"), at: T1 });
        store.appendEvidence(evidence("b", "1"));
        store.appendEvidence(evidence("a", "2"));
        expect(store.listAllEvidence().map((e) => e.note)).toEqual(["1", "2", "late"]);
      });
      test("every evidence field round-trips", () => {
        const e: Evidence = { topicId: "a", at: T2, source: "check", kind: "transfer", stage: null, score: "misconception", hintsUsed: 2, note: "mixed up" };
        store.appendEvidence(e);
        expect(store.listEvidence("a")).toEqual([e]);
      });
    });

    describe("roadmaps and profile", () => {
      beforeEach(() => {
        addTopics("a", "b", "z");
        store.addGoal(goal("g", T0));
        store.addGoal(goal("h", T0));
      });
      test("latest roadmap snapshot per goal", () => {
        expect(store.latestRoadmap("g")).toBeNull();
        store.addRoadmap({ goalId: "g", version: 1, topicIds: ["a"], reason: "initial", at: T0 });
        store.addRoadmap({ goalId: "g", version: 2, topicIds: ["b", "a"], reason: "edge added", at: T1 });
        store.addRoadmap({ goalId: "h", version: 1, topicIds: ["z"], reason: "initial", at: T1 });
        expect(store.latestRoadmap("g")).toEqual({ goalId: "g", version: 2, topicIds: ["b", "a"], reason: "edge added", at: T1 });
      });
      test("listRoadmaps: every snapshot by goal, then version", () => {
        store.addRoadmap({ goalId: "h", version: 1, topicIds: ["z"], reason: "initial", at: T1 });
        store.addRoadmap({ goalId: "g", version: 2, topicIds: ["b"], reason: "edit", at: T1 });
        store.addRoadmap({ goalId: "g", version: 1, topicIds: ["a"], reason: "initial", at: T0 });
        expect(store.listRoadmaps().map((r) => `${r.goalId}${r.version}`)).toEqual(["g1", "g2", "h1"]);
      });
      test("adding the same roadmap version twice throws", () => {
        store.addRoadmap({ goalId: "g", version: 1, topicIds: ["a"], reason: "initial", at: T0 });
        expect(() => store.addRoadmap({ goalId: "g", version: 1, topicIds: ["b"], reason: "again", at: T1 })).toThrow();
      });
      test("profile defaults to no language override", () => {
        expect(store.getProfile()).toEqual({ language: null });
        store.setProfile({ language: "de" });
        expect(store.getProfile()).toEqual({ language: "de" });
        store.setProfile({ language: null });
        expect(store.getProfile()).toEqual({ language: null });
      });
    });

    describe("checks", () => {
      const check = (goalId: string, startedAt: Date, extra: Partial<CheckSession> = {}): CheckSession => ({
        goalId,
        startedAt,
        selfRating: null,
        probes: [],
        endedAt: null,
        stopReason: null,
        ...extra,
      });
      beforeEach(() => {
        addTopics("a", "b");
        store.addGoal(goal("g", T0));
        store.addGoal(goal("h", T0));
      });
      test("save, open, update in place", () => {
        expect(store.openCheck("g")).toBeNull();
        store.saveCheck(check("g", T0, { selfRating: "low" }));
        expect(store.openCheck("g")).toEqual(check("g", T0, { selfRating: "low" }));
        const probed = check("g", T0, { selfRating: "low", probes: [{ topicId: "a", score: "partial" }] });
        store.saveCheck(probed);
        expect(store.openCheck("g")).toEqual(probed);
        expect(store.openCheck("h")).toBeNull();
        expect(store.listChecks()).toHaveLength(1);
      });
      test("an ended check is no longer open; the newest open one is returned", () => {
        store.saveCheck(check("g", T0, { endedAt: T1, stopReason: "max-misses" }));
        expect(store.openCheck("g")).toBeNull();
        store.saveCheck(check("g", T1));
        store.saveCheck(check("g", T2));
        expect(store.openCheck("g")?.startedAt).toEqual(T2);
      });
      test("listChecks returns every check, oldest first, all fields round-tripping", () => {
        const ended = check("h", T1, { selfRating: "high", probes: [{ topicId: "b", score: "unsure" }], endedAt: T2, stopReason: "skipped" });
        store.saveCheck(ended);
        store.saveCheck(check("g", T0));
        expect(store.listChecks()).toEqual([check("g", T0), ended]);
      });
      test("stored and returned checks are copies", () => {
        const input = check("g", T0);
        store.saveCheck(input);
        input.probes.push({ topicId: "a", score: "full" });
        store.openCheck("g")?.probes.push({ topicId: "b", score: "full" });
        expect(store.openCheck("g")?.probes).toEqual([]);
      });
    });

    describe("transaction", () => {
      test("returns the function's value and keeps its changes", () => {
        expect(store.transaction(() => 42)).toBe(42);
        store.transaction(() => store.addTopic(topic("a")));
        expect(store.getTopic("a")).not.toBeNull();
      });
      test("rolls back every change when the function throws", () => {
        addTopics("a", "b");
        store.addEdge(edge("b", "a"));
        expect(() =>
          store.transaction(() => {
            store.addTopic(topic("c"));
            store.upsertMastery(newMastery("a"));
            store.removeEdge("b", "a");
            store.addGoal(goal("g", T0));
            store.appendEvidence(evidence("a", "1"));
            store.setProfile({ language: "fr" });
            throw new Error("boom");
          }),
        ).toThrow("boom");
        expect(store.getTopic("c")).toBeNull();
        expect(store.getMastery("a")).toBeNull();
        expect(store.listAllEdges()).toEqual([edge("b", "a")]);
        expect(store.getGoal("g")).toBeNull();
        expect(store.listEvidence("a")).toEqual([]);
        expect(store.getProfile()).toEqual({ language: null });
        expect(store.getTopic("a")).not.toBeNull();
      });
      test("a refused edge inside a transaction can be caught without losing other changes", () => {
        addTopics("a", "b");
        store.transaction(() => {
          store.addEdge(edge("b", "a"));
          expect(() => store.addEdge(edge("a", "b"))).toThrow(/cycle/);
          store.upsertMastery(newMastery("a"));
        });
        expect(store.listAllEdges()).toEqual([edge("b", "a")]);
        expect(store.getMastery("a")).not.toBeNull();
      });
      test("a nested transaction that throws rolls back only its own changes", () => {
        store.transaction(() => {
          store.addTopic(topic("a"));
          expect(() =>
            store.transaction(() => {
              store.addTopic(topic("b"));
              throw new Error("inner");
            }),
          ).toThrow("inner");
        });
        expect(store.getTopic("a")).not.toBeNull();
        expect(store.getTopic("b")).toBeNull();
      });
    });
  });
}
