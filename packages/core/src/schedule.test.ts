import { describe, expect, test } from "bun:test";
import {
  dueAt,
  implicitCredit,
  isDue,
  retrievability,
  retrievabilityAt,
  reviewUpdate,
} from "./schedule.ts";
import type { Edge, Mastery } from "./types.ts";

const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000);

const mastered = (over: Partial<Mastery> = {}): Mastery => ({
  topicId: "t",
  state: "mastered",
  currentStage: 3,
  stability: 3,
  difficulty: 5,
  lastReview: day(0),
  ...over,
});

const edge = (topicId: string, prereqId: string, encompass: number): Edge => ({
  topicId,
  prereqId,
  evidence: null,
  encompass,
});

describe("retrievability", () => {
  test("is 1 right after review and 0.9 after S days", () => {
    expect(retrievability(0, 3)).toBe(1);
    expect(retrievability(3, 3)).toBeCloseTo(0.9, 10);
    expect(retrievability(30, 30)).toBeCloseTo(0.9, 10);
  });
  test("decays monotonically", () => {
    expect(retrievability(10, 3)).toBeLessThan(retrievability(5, 3));
  });
  test("retrievabilityAt is null without a review history", () => {
    expect(retrievabilityAt(mastered({ stability: null, lastReview: null }), day(1))).toBeNull();
    expect(retrievabilityAt(mastered(), day(3))).toBeCloseTo(0.9, 10);
  });
});

describe("dueAt / isDue", () => {
  test("due S days after the last review", () => {
    expect(dueAt(mastered())).toEqual(day(3));
    expect(isDue(mastered(), day(2.9))).toBe(false);
    expect(isDue(mastered(), day(3.1))).toBe(true);
  });
  test("never due when not mastered or never reviewed", () => {
    expect(dueAt(mastered({ stability: null, lastReview: null }))).toBeNull();
    expect(isDue(mastered({ state: "learning" }), day(100))).toBe(false);
  });
});

describe("reviewUpdate", () => {
  test("full review on time: S *= 1 + 2*(11-D)/10, D -= 0.5", () => {
    const m = reviewUpdate(mastered(), "full", day(3));
    expect(m.stability).toBeCloseTo(6.6, 10);
    expect(m.difficulty).toBe(4.5);
    expect(m.lastReview).toEqual(day(3));
  });
  test("late review earns no more than an on-time one", () => {
    expect(reviewUpdate(mastered(), "full", day(9)).stability).toBeCloseTo(6.6, 10);
  });
  test("early review earns proportionally less growth", () => {
    // half way: growth 1 + 1.2 * 0.5 = 1.6
    expect(reviewUpdate(mastered(), "full", day(1.5)).stability).toBeCloseTo(4.8, 10);
    // immediately: no growth
    expect(reviewUpdate(mastered(), "full", day(0)).stability).toBeCloseTo(3, 10);
  });
  test("partial review: growth 1.2, difficulty unchanged", () => {
    const m = reviewUpdate(mastered(), "partial", day(3));
    expect(m.stability).toBeCloseTo(3.6, 10);
    expect(m.difficulty).toBe(5);
  });
  test("failure: S *= 0.3 with a 0.5-day floor, D += 1", () => {
    const m = reviewUpdate(mastered(), "misconception", day(3));
    expect(m.stability).toBeCloseTo(0.9, 10);
    expect(m.difficulty).toBe(6);
    expect(reviewUpdate(mastered({ stability: 1 }), "unsure", day(1)).stability).toBe(0.5);
  });
  test("difficulty is clamped to 1–10", () => {
    expect(reviewUpdate(mastered({ difficulty: 10 }), "unsure", day(3)).difficulty).toBe(10);
    expect(reviewUpdate(mastered({ difficulty: 1 }), "full", day(3)).difficulty).toBe(1);
  });
  test("full at difficulty 1 grows more than at difficulty 10", () => {
    const easy = reviewUpdate(mastered({ difficulty: 1 }), "full", day(3)).stability ?? 0;
    const hard = reviewUpdate(mastered({ difficulty: 10 }), "full", day(3)).stability ?? 0;
    expect(easy).toBeCloseTo(9, 10); // 1 + 2*10/10 = 3
    expect(hard).toBeCloseTo(3.6, 10); // 1 + 2*1/10 = 1.2
  });
});

describe("implicitCredit", () => {
  const masteries = (...ms: Mastery[]) => new Map(ms.map((m) => [m.topicId, m]));
  const tenDays = (id: string, over: Partial<Mastery> = {}) =>
    mastered({ topicId: id, stability: 10, lastReview: day(0), ...over });

  test("credit flows down the chain as the product of encompass weights", () => {
    const edges = [edge("c", "b", 0.5), edge("b", "a", 0.5)];
    const r = implicitCredit(edges, masteries(tenDays("a"), tenDays("b")), "c", day(10));
    const byId = new Map(r.masteries.map((m) => [m.topicId, m]));
    expect(byId.get("b")?.stability).toBeCloseTo(16, 10); // 10 * (1 + 1.2 * 0.5)
    expect(byId.get("a")?.stability).toBeCloseTo(13, 10); // 10 * (1 + 1.2 * 0.25)
  });
  test("keeps lastReview and difficulty; writes implicit evidence rows", () => {
    const r = implicitCredit([edge("c", "b", 0.5)], masteries(tenDays("b")), "c", day(10));
    expect(r.masteries[0]?.lastReview).toEqual(day(0));
    expect(r.masteries[0]?.difficulty).toBe(5);
    expect(r.evidence).toHaveLength(1);
    expect(r.evidence[0]).toMatchObject({ topicId: "b", source: "implicit", at: day(10) });
  });
  test("stops once credit falls below 0.1", () => {
    const edges = [edge("c", "b", 0.3), edge("b", "a", 0.3)]; // a would get 0.09
    const r = implicitCredit(edges, masteries(tenDays("a"), tenDays("b")), "c", day(10));
    expect(r.masteries.map((m) => m.topicId)).toEqual(["b"]);
  });
  test("ignores edges with encompass 0 and non-mastered prerequisites", () => {
    const edges = [edge("c", "b", 0), edge("c", "l", 1)];
    const ms = masteries(tenDays("b"), tenDays("l", { state: "learning" }));
    expect(implicitCredit(edges, ms, "c", day(10)).masteries).toEqual([]);
  });
  test("walks through a non-mastered prerequisite to mastered ones below", () => {
    const edges = [edge("c", "l", 1), edge("l", "a", 0.5)];
    const ms = masteries(tenDays("l", { state: "learning" }), tenDays("a"));
    expect(implicitCredit(edges, ms, "c", day(10)).masteries.map((m) => m.topicId)).toEqual(["a"]);
  });
  test("diamond: each prerequisite credited once, with the maximum path credit", () => {
    // d→b 0.8, b→a 0.5 (path 0.4); d→c 0.2, c→a 1.0 (path 0.2)
    const edges = [edge("d", "b", 0.8), edge("d", "c", 0.2), edge("b", "a", 0.5), edge("c", "a", 1)];
    const r = implicitCredit(edges, masteries(tenDays("a")), "d", day(10));
    expect(r.masteries).toHaveLength(1);
    expect(r.evidence).toHaveLength(1);
    expect(r.masteries[0]?.stability).toBeCloseTo(10 * (1 + 1.2 * 0.4), 10);
  });
  test("early implicit credit is reduced like an early review", () => {
    const r = implicitCredit([edge("c", "b", 1)], masteries(tenDays("b")), "c", day(5));
    expect(r.masteries[0]?.stability).toBeCloseTo(10 * (1 + 1.2 * 0.5), 10);
  });
});
