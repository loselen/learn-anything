import { describe, expect, test } from "bun:test";
import { due, frontier, needsRecheck, next, pendingTransfers, pickRecheck, pickReview } from "./frontier.ts";
import { goalSubgraph, type EdgeLike } from "./graph.ts";
import { newMastery } from "./mastery.ts";
import type { Evidence, Goal, Mastery, TopicState } from "./types.ts";

const e = (topicId: string, prereqId: string): EdgeLike => ({ topicId, prereqId });
const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000);
const m = (topicId: string, state: TopicState, over: Partial<Mastery> = {}): Mastery => ({
  ...newMastery(topicId),
  state,
  ...over,
});
const map = (...ms: Mastery[]) => new Map(ms.map((x) => [x.topicId, x]));
/** Every topic has 2 stages. */
const counts = new Map(["a", "b", "c", "t", "u", "v", "w", "x", "y"].map((id) => [id, 2]));
const lastPass = (topicId: string, at: Date): Evidence => ({
  topicId,
  at,
  source: "lesson",
  kind: "stage",
  stage: 1,
  score: "full",
  hintsUsed: 0,
  note: "",
});
const ctx = (now: Date = day(0), history: [string, Evidence[]][] = []) => ({
  stageCounts: counts,
  history: new Map(history),
  now,
});

const chainEdges = [e("b", "a"), e("c", "b")];
const chain = goalSubgraph(chainEdges, "c");

describe("frontier", () => {
  test("nothing known: only the root", () => {
    expect(frontier(chain, new Map(), counts)).toEqual(["a"]);
  });
  test("mastered prerequisites unlock dependents; mastered topics drop out", () => {
    expect(frontier(chain, map(m("a", "mastered")), counts)).toEqual(["b"]);
  });
  test("inferred-known prerequisites unlock dependents and are not re-taught", () => {
    expect(frontier(chain, map(m("a", "inferred-known")), counts)).toEqual(["b"]);
  });
  test("inferred-unknown and learning prerequisites block", () => {
    expect(frontier(chain, map(m("a", "inferred-unknown")), counts)).toEqual(["a"]);
    expect(frontier(chain, map(m("a", "learning")), counts)).toEqual(["a"]);
    expect(frontier(chain, map(m("a", "learning", { currentStage: 1 })), counts)).toEqual(["a"]);
  });
  test("a learning prerequisite with every stage passed unlocks dependents and leaves the frontier", () => {
    expect(frontier(chain, map(m("a", "learning", { currentStage: 2 })), counts)).toEqual(["b"]);
  });
  test("a topic without a known stage count never counts as all stages passed", () => {
    expect(frontier(chain, map(m("a", "learning", { currentStage: 2 })), new Map())).toEqual(["a"]);
  });
  test("learning topics come first, then shallow, then more dependents", () => {
    // t requires x, y, w; w requires v. y is learning. x also unlocks u.
    const g = goalSubgraph([e("t", "x"), e("t", "y"), e("t", "w"), e("w", "v"), e("t", "u"), e("u", "x")], "t");
    const ms = map(m("y", "learning"), m("v", "mastered"));
    // candidates: y (learning), x (depth 0, 2 dependents), w (depth 1). u blocked by x.
    expect(frontier(g, ms, counts)).toEqual(["y", "x", "w"]);
  });
  test("everything mastered: empty", () => {
    expect(frontier(chain, map(m("a", "mastered"), m("b", "mastered"), m("c", "mastered")), counts)).toEqual([]);
  });
});

describe("next", () => {
  const goal: Goal = {
    id: "g",
    targetId: "c",
    why: "",
    target: "",
    depth: "use",
    bloom: "apply-analyze",
    createdAt: day(0),
    lastTouchedAt: day(0),
  };
  test("first frontier topic with its current stage", () => {
    const ms = map(m("a", "mastered"), m("b", "learning", { currentStage: 1 }));
    expect(next(goal, chainEdges, ms, ctx())).toEqual({ topicId: "b", stage: 1 });
  });
  test("unknown topic starts at stage 0", () => {
    expect(next(goal, chainEdges, new Map(), ctx())).toEqual({ topicId: "a", stage: 0 });
  });
  test("goal complete: null", () => {
    expect(next(goal, chainEdges, map(m("a", "mastered"), m("b", "mastered"), m("c", "mastered")), ctx())).toBeNull();
  });
  test("skips inferred-known topics on the frontier", () => {
    expect(next(goal, chainEdges, map(m("a", "inferred-known")), ctx())).toEqual({ topicId: "b", stage: 0 });
  });
  test("a ready transfer comes first, at stage = stage count", () => {
    const ms = map(m("a", "learning", { currentStage: 2 }), m("b", "learning", { currentStage: 1 }));
    const history: [string, Evidence[]][] = [["a", [lastPass("a", day(0))]]];
    expect(next(goal, chainEdges, ms, ctx(day(1), history))).toEqual({ topicId: "a", stage: 2 });
  });
  test("a same-day transfer is not offered: the next frontier topic instead", () => {
    const ms = map(m("a", "learning", { currentStage: 2 }));
    const history: [string, Evidence[]][] = [["a", [lastPass("a", day(0))]]];
    expect(next(goal, chainEdges, ms, ctx(day(0.5), history))).toEqual({ topicId: "b", stage: 0 });
  });
  test("only a same-day transfer left: null", () => {
    const ms = map(m("a", "mastered"), m("b", "mastered"), m("c", "learning", { currentStage: 2 }));
    const history: [string, Evidence[]][] = [["c", [lastPass("c", day(0))]]];
    expect(next(goal, chainEdges, ms, ctx(day(0), history))).toBeNull();
  });
  test("only inferred-known left: deepest one, to confirm it", () => {
    const ms = map(m("a", "inferred-known"), m("b", "inferred-known"), m("c", "inferred-known"));
    expect(next(goal, chainEdges, ms, ctx())).toEqual({ topicId: "c", stage: 0 });
  });
});

describe("pendingTransfers", () => {
  const g = goalSubgraph(chainEdges, "c");
  test("topics awaiting transfer with readiness and the UTC day they become ready", () => {
    const ms = map(m("a", "learning", { currentStage: 2 }), m("b", "learning", { currentStage: 2 }), m("c", "learning"));
    const history: [string, Evidence[]][] = [
      ["a", [lastPass("a", new Date("2025-12-31T23:30:00Z"))]],
      ["b", [lastPass("b", new Date("2026-01-01T08:00:00Z"))]],
    ];
    expect(pendingTransfers(g, ms, ctx(new Date("2026-01-01T10:00:00Z"), history))).toEqual([
      { topicId: "a", ready: true, readyOn: "2026-01-01" },
      { topicId: "b", ready: false, readyOn: "2026-01-02" },
    ]);
  });
  test("mastered topics and topics mid-stage are not pending", () => {
    expect(pendingTransfers(g, map(m("a", "mastered", { currentStage: 2 }), m("b", "learning", { currentStage: 1 })), ctx())).toEqual([]);
  });
});

describe("due", () => {
  const rev = (id: string, stability: number, state: TopicState = "mastered") =>
    m(id, state, { stability, lastReview: day(0) });
  test("mastered topics below R 0.9, lowest R first", () => {
    const list = due([rev("a", 2), rev("b", 1), rev("c", 10), rev("d", 1, "learning")], day(3));
    expect(list.map((d) => d.topicId)).toEqual(["b", "a"]);
    expect(list[0]?.retrievability).toBeLessThan(list[1]?.retrievability ?? 0);
  });
  test("nothing due right after a review", () => {
    expect(due([rev("a", 2)], day(0))).toEqual([]);
  });
});

describe("pickReview", () => {
  const g = goalSubgraph([e("b", "a"), e("c", "b"), e("c", "z")], "c");
  test("prefers a due ancestor of the current frontier topic", () => {
    const list = [
      { topicId: "q", retrievability: 0.5 },
      { topicId: "a", retrievability: 0.8 },
    ];
    expect(pickReview(list, g, ["c"])).toEqual({ topicId: "a", retrievability: 0.8 });
  });
  test("otherwise the lowest R", () => {
    const list = [
      { topicId: "q", retrievability: 0.5 },
      { topicId: "r", retrievability: 0.7 },
    ];
    expect(pickReview(list, g, ["c"])?.topicId).toBe("q");
    expect(pickReview(list, g, [])?.topicId).toBe("q");
  });
  test("lowest R among covered ancestors", () => {
    const list = [
      { topicId: "a", retrievability: 0.8 },
      { topicId: "z", retrievability: 0.6 },
    ];
    expect(pickReview(list, g, ["c"])?.topicId).toBe("z");
  });
  test("nothing due: null", () => {
    expect(pickReview([], g, ["c"])).toBeNull();
  });
});

describe("needsRecheck", () => {
  test("after many due topics or a long gap", () => {
    expect(needsRecheck(4, 29)).toBe(false);
    expect(needsRecheck(5, 0)).toBe(true);
    expect(needsRecheck(0, 30)).toBe(true);
  });
});

describe("pickRecheck", () => {
  // d requires c requires b requires a; x is outside the goal.
  const g = goalSubgraph([e("b", "a"), e("c", "b"), e("d", "c")], "d");
  test("due topics in the goal, deepest first, then lowest retrievability", () => {
    const list = [
      { topicId: "a", retrievability: 0.5 },
      { topicId: "x", retrievability: 0.1 },
      { topicId: "c", retrievability: 0.8 },
      { topicId: "b", retrievability: 0.7 },
    ];
    expect(pickRecheck(list, g).map((d) => d.topicId)).toEqual(["c", "b", "a"]);
  });
  test("ties in depth: lowest retrievability first", () => {
    const diamond = goalSubgraph([e("t", "p"), e("t", "q")], "t");
    const list = [{ topicId: "p", retrievability: 0.8 }, { topicId: "q", retrievability: 0.6 }];
    expect(pickRecheck(list, diamond).map((d) => d.topicId)).toEqual(["q", "p"]);
  });
  test("at most MAX_PROBES (5) topics", () => {
    const ids = ["a", "b", "c", "d", "e", "f", "g"];
    const long = goalSubgraph(ids.slice(1).map((id, i) => e(id, ids[i] ?? "")), "g");
    const list = ids.map((topicId) => ({ topicId, retrievability: 0.5 }));
    expect(pickRecheck(list, long).map((d) => d.topicId)).toEqual(["g", "f", "e", "d", "c"]);
  });
  test("no due topic in the goal: due topics overall, lowest retrievability first", () => {
    const list = [{ topicId: "y", retrievability: 0.7 }, { topicId: "x", retrievability: 0.2 }];
    expect(pickRecheck(list, g).map((d) => d.topicId)).toEqual(["x", "y"]);
    expect(pickRecheck([], g)).toEqual([]);
  });
});
