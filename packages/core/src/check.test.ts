import { describe, expect, test } from "bun:test";
import {
  applyProbe,
  checkCandidates,
  newCheck,
  nextProbe,
  progressLabel,
  shouldSkipCheck,
  shouldStop,
  startPercentile,
  type CheckState,
} from "./check.ts";
import { goalSubgraph, type EdgeLike } from "./graph.ts";
import { applyEvidence, newMastery } from "./mastery.ts";
import type { Mastery, Score, TopicState } from "./types.ts";

const NOW = new Date("2026-03-01T10:00:00Z");
const e = (topicId: string, prereqId: string): EdgeLike => ({ topicId, prereqId });

// Chain a ← b ← c ← … ← k (k is the target, 11 topics).
const ids = "abcdefghijk".split("");
const chainEdges = ids.slice(1).map((id, i) => e(id, ids[i] ?? ""));
const chain = goalSubgraph(chainEdges, "k");

const stateOf = (s: CheckState, id: string): TopicState => s.masteries.get(id)?.state ?? "unknown";
const probe = (s: CheckState, id: string, score: Score) => applyProbe(s, id, score, NOW).state;

describe("shouldSkipCheck / startPercentile / progressLabel", () => {
  test("skip when the goal chain has ≤ 3 topics", () => {
    expect(shouldSkipCheck(3)).toBe(true);
    expect(shouldSkipCheck(4)).toBe(false);
  });
  test("self-rating picks the start percentile", () => {
    expect(startPercentile("low")).toBe(0.2);
    expect(startPercentile("mid")).toBe(0.35);
    expect(startPercentile("high")).toBe(0.5);
    expect(startPercentile(null)).toBe(0.35);
  });
  test("progress label", () => {
    expect(progressLabel(2)).toBe("2 of up to 5");
  });
});

describe("nextProbe", () => {
  test("first probe sits a little below the middle, by self-rating", () => {
    expect(nextProbe(newCheck(chain, new Map(), null))).toBe("d");
    expect(nextProbe(newCheck(chain, new Map(), "low"))).toBe("c");
    expect(nextProbe(newCheck(chain, new Map(), "high"))).toBe("f");
  });
  test("later probes bisect below the middle of the remaining unknown region", () => {
    const s = probe(newCheck(chain, new Map(), "high"), "f", "full"); // a–f known
    expect(checkCandidates(s)).toEqual(["g", "h", "i", "j", "k"]);
    expect(nextProbe(s)).toBe("h"); // floor(0.35 * 4) = 1
  });
  test("ties at equal depth: more descendants first, then id", () => {
    // t requires z, a, u; u requires z → z has 2 descendants, a has 1.
    const g = goalSubgraph([e("t", "z"), e("t", "a"), e("t", "u"), e("u", "z")], "t");
    const s = newCheck(g, new Map(), "low");
    expect(checkCandidates(s)).toEqual(["z", "a", "u", "t"]);
    expect(nextProbe(s)).toBe("z");
  });
  test("topics with inferred or direct states are not candidates", () => {
    const ms = new Map<string, Mastery>([
      ["a", { ...newMastery("a"), state: "learning" }],
      ["b", { ...newMastery("b"), state: "inferred-known" }],
      ["c", { ...newMastery("c"), state: "mastered" }],
    ]);
    expect(checkCandidates(newCheck(chain, ms, null))[0]).toBe("d");
  });
  test("null when nothing is left to probe", () => {
    const s = probe(newCheck(chain, new Map(), null), "k", "full");
    expect(nextProbe(s)).toBeNull();
  });
});

describe("applyProbe", () => {
  const diamond = goalSubgraph([e("b", "a"), e("c", "a"), e("d", "b"), e("d", "c"), e("x", "d")], "x");
  const start = () => newCheck(diamond, new Map(), null);

  test("full: the topic and all its ancestors become inferred-known", () => {
    const s = probe(start(), "b", "full");
    expect(stateOf(s, "b")).toBe("inferred-known");
    expect(stateOf(s, "a")).toBe("inferred-known");
    expect(stateOf(s, "c")).toBe("unknown");
    expect(stateOf(s, "d")).toBe("unknown");
  });
  test("partial: ancestors inferred-known, the topic and its descendants inferred-unknown", () => {
    const s = probe(start(), "b", "partial");
    expect(stateOf(s, "a")).toBe("inferred-known");
    for (const id of ["b", "d", "x"]) expect(stateOf(s, id)).toBe("inferred-unknown");
    expect(stateOf(s, "c")).toBe("unknown");
  });
  test("miss: the topic and all its descendants become inferred-unknown", () => {
    for (const score of ["misconception", "unsure"] as const) {
      const s = probe(start(), "b", score);
      for (const id of ["b", "d", "x"]) expect(stateOf(s, id)).toBe("inferred-unknown");
      expect(stateOf(s, "a")).toBe("unknown");
      expect(stateOf(s, "c")).toBe("unknown");
    }
  });
  test("never overwrites learning or mastered topics", () => {
    const ms = new Map<string, Mastery>([
      ["a", { ...newMastery("a"), state: "learning", currentStage: 1 }],
      ["x", { ...newMastery("x"), state: "mastered", stability: 3 }],
    ]);
    const s1 = probe(newCheck(diamond, ms, null), "d", "full");
    expect(s1.masteries.get("a")).toEqual(ms.get("a"));
    const s2 = probe(newCheck(diamond, ms, null), "b", "misconception");
    expect(s2.masteries.get("x")).toEqual(ms.get("x"));
  });
  test("direct lesson evidence wins over a later inference", () => {
    const lesson = applyEvidence(
      newMastery("a"),
      { topicId: "a", at: NOW, source: "lesson", kind: "stage", stage: 0, score: "misconception", hintsUsed: 0, note: "" },
      NOW,
      { stageCount: 3, history: [] },
    ).mastery;
    const s = probe(newCheck(diamond, new Map([["a", lesson]]), null), "d", "full");
    expect(stateOf(s, "a")).toBe("learning");
  });
  test("records a check evidence row and the probe", () => {
    const r = applyProbe(start(), "b", "partial", NOW);
    expect(r.evidence).toEqual({
      topicId: "b",
      at: NOW,
      source: "check",
      kind: "stage",
      stage: null,
      score: "partial",
      hintsUsed: 0,
      note: "",
    });
    expect(r.state.probes).toEqual([{ topicId: "b", score: "partial" }]);
  });
  test("does not mutate the input state", () => {
    const s = start();
    probe(s, "b", "full");
    expect(s.masteries.size).toBe(0);
    expect(s.probes).toEqual([]);
  });
});

describe("shouldStop", () => {
  const base = () => newCheck(chain, new Map(), null);
  test("continues at the start", () => {
    expect(shouldStop(base())).toEqual({ stop: false, reason: null });
  });
  test("first probe missed → defer to teaching", () => {
    expect(shouldStop(probe(base(), "d", "unsure"))).toEqual({ stop: true, reason: "defer-to-teaching" });
  });
  test("two misses → stop", () => {
    let s = probe(base(), "c", "full");
    s = probe(s, "h", "misconception");
    expect(shouldStop(s).stop).toBe(false);
    s = probe(s, "e", "unsure");
    expect(shouldStop(s)).toEqual({ stop: true, reason: "max-misses" });
  });
  test("five probes → stop", () => {
    let s = base();
    for (const id of ["a", "b", "c", "d", "e"]) s = probe(s, id, "partial");
    expect(shouldStop(s)).toEqual({ stop: true, reason: "max-probes" });
  });
  test("no candidates left → boundary found", () => {
    let s = probe(base(), "e", "full");
    s = probe(s, "f", "misconception");
    expect(shouldStop(s)).toEqual({ stop: true, reason: "boundary-found" });
  });
  test("graph already fully known → boundary found before any probe", () => {
    const ms = new Map(ids.map((id) => [id, { ...newMastery(id), state: "mastered" as const }]));
    expect(shouldStop(newCheck(chain, ms, null)).reason).toBe("boundary-found");
  });
});
