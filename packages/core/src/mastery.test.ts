import { describe, expect, test } from "bun:test";
import { applyEvidence, effectiveScore, newMastery, transferReadiness } from "./mastery.ts";
import type { Evidence, Mastery } from "./types.ts";

const at = (iso: string) => new Date(iso);
const D1 = at("2026-03-01T10:00:00Z");
const D2 = at("2026-03-02T10:00:00Z");

const ev = (over: Partial<Evidence> = {}): Evidence => ({
  topicId: "t",
  at: D1,
  source: "lesson",
  kind: "stage",
  stage: 0,
  score: "full",
  hintsUsed: 0,
  note: "",
  ...over,
});

const learning = (over: Partial<Mastery> = {}): Mastery => ({
  ...newMastery("t"),
  state: "learning",
  ...over,
});

const ctx = (history: Evidence[] = [], stageCount = 3) => ({ stageCount, history });

describe("effectiveScore", () => {
  test("a full pass that needed hints counts as partial", () => {
    expect(effectiveScore(ev({ hintsUsed: 1 }))).toBe("partial");
    expect(effectiveScore(ev({ hintsUsed: 0 }))).toBe("full");
    expect(effectiveScore(ev({ score: "misconception", hintsUsed: 2 }))).toBe("misconception");
  });
});

describe("newMastery", () => {
  test("defaults: unknown, stage 0, no stability, difficulty 5", () => {
    expect(newMastery("x")).toEqual({
      topicId: "x",
      state: "unknown",
      currentStage: 0,
      stability: null,
      difficulty: 5,
      lastReview: null,
    });
  });
});

describe("applyEvidence: learning stages", () => {
  test("first lesson evidence moves any non-mastered state to learning", () => {
    for (const state of ["unknown", "inferred-known", "inferred-unknown"] as const) {
      const r = applyEvidence({ ...newMastery("t"), state }, ev({ score: "unsure" }), D1, ctx());
      expect(r.mastery.state).toBe("learning");
    }
  });
  test("full on the current stage advances the stage", () => {
    expect(applyEvidence(learning(), ev(), D1, ctx()).mastery.currentStage).toBe(1);
  });
  test("full with hints is partial and does not advance", () => {
    expect(applyEvidence(learning(), ev({ hintsUsed: 1 }), D1, ctx()).mastery.currentStage).toBe(0);
  });
  test("partial and failures stay on the stage", () => {
    for (const score of ["partial", "misconception", "unsure"] as const) {
      expect(applyEvidence(learning(), ev({ score }), D1, ctx()).mastery.currentStage).toBe(0);
    }
  });
  test("passing an earlier stage again does not move the current stage", () => {
    const r = applyEvidence(learning({ currentStage: 2 }), ev({ stage: 0 }), D1, ctx());
    expect(r.mastery.currentStage).toBe(2);
  });
  test("passing the last stage reaches stageCount but is not mastery", () => {
    const r = applyEvidence(learning({ currentStage: 2 }), ev({ stage: 2 }), D1, ctx());
    expect(r.mastery.currentStage).toBe(3);
    expect(r.mastery.state).toBe("learning");
  });
  test("stage is capped at stageCount", () => {
    const r = applyEvidence(learning({ currentStage: 3 }), ev({ stage: 3 }), D1, ctx());
    expect(r.mastery.currentStage).toBe(3);
  });
  test("evidence without a stage applies to the current stage", () => {
    const r = applyEvidence(learning({ currentStage: 1 }), ev({ stage: null }), D1, ctx());
    expect(r.mastery.currentStage).toBe(2);
  });
});

describe("applyEvidence: failing the same stage twice", () => {
  const miss = (over: Partial<Evidence> = {}) => ev({ score: "misconception", ...over });
  test("one miss: no diagnosis flag", () => {
    expect(applyEvidence(learning(), miss(), D1, ctx()).flags.prereqsToCheck).toBe(false);
  });
  test("second consecutive miss on the same stage flags prerequisites to check", () => {
    const r = applyEvidence(learning(), ev({ score: "unsure" }), D1, ctx([miss()]));
    expect(r.flags.prereqsToCheck).toBe(true);
  });
  test("a partial in between breaks the streak", () => {
    const history = [miss(), ev({ score: "partial" })];
    expect(applyEvidence(learning(), miss(), D1, ctx(history)).flags.prereqsToCheck).toBe(false);
  });
  test("a miss on a different stage does not count", () => {
    const r = applyEvidence(learning({ currentStage: 1 }), miss({ stage: 1 }), D1, ctx([miss({ stage: 0 })]));
    expect(r.flags.prereqsToCheck).toBe(false);
  });
  test("check and implicit rows in between are ignored", () => {
    const history = [miss(), ev({ source: "check", stage: null, score: "full" }), ev({ source: "implicit", stage: null })];
    expect(applyEvidence(learning(), miss(), D1, ctx(history)).flags.prereqsToCheck).toBe(true);
  });
});

describe("applyEvidence: mastery needs a transfer task on a later day", () => {
  const lastPass = ev({ stage: 2, at: D1 });
  const transfer = (over: Partial<Evidence> = {}) => ev({ kind: "transfer", stage: null, at: D2, ...over });
  const done = learning({ currentStage: 3 });

  test("transfer passed on a later day → mastered with initial stability", () => {
    const r = applyEvidence(done, transfer(), D2, ctx([lastPass]));
    expect(r.mastery.state).toBe("mastered");
    expect(r.mastery.stability).toBe(3);
    expect(r.mastery.lastReview).toEqual(D2);
  });
  test("transfer on the same UTC day as the last-stage pass is not enough", () => {
    const r = applyEvidence(done, transfer({ at: at("2026-03-01T22:00:00Z") }), D2, ctx([lastPass]));
    expect(r.mastery.state).toBe("learning");
  });
  test("calendar day is UTC: 23:30 then 00:30 counts as a later day", () => {
    const late = ev({ stage: 2, at: at("2026-03-01T23:30:00Z") });
    const r = applyEvidence(done, transfer({ at: at("2026-03-02T00:30:00Z") }), D2, ctx([late]));
    expect(r.mastery.state).toBe("mastered");
  });
  test("transfer before all stages are passed does not master", () => {
    const r = applyEvidence(learning({ currentStage: 2 }), transfer(), D2, ctx([lastPass]));
    expect(r.mastery.state).toBe("learning");
  });
  test("transfer with hints or partial does not master", () => {
    expect(applyEvidence(done, transfer({ hintsUsed: 1 }), D2, ctx([lastPass])).mastery.state).toBe("learning");
    expect(applyEvidence(done, transfer({ score: "partial" }), D2, ctx([lastPass])).mastery.state).toBe("learning");
  });
  test("uses the most recent last-stage pass", () => {
    const history = [ev({ stage: 2, at: at("2026-02-01T10:00:00Z") }), lastPass];
    const r = applyEvidence(done, transfer({ at: at("2026-03-01T18:00:00Z") }), D2, ctx(history));
    expect(r.mastery.state).toBe("learning");
  });
});

describe("transferReadiness", () => {
  const done = learning({ currentStage: 3 });
  const lastPass = ev({ stage: 2, at: at("2026-03-01T23:30:00Z") });
  test("not awaiting transfer: null", () => {
    expect(transferReadiness(learning({ currentStage: 2 }), D2, ctx([lastPass]))).toBeNull();
    expect(transferReadiness({ ...done, state: "mastered" }, D2, ctx([lastPass]))).toBeNull();
  });
  test("same UTC day as the last-stage pass: not ready, ready the next UTC day", () => {
    expect(transferReadiness(done, at("2026-03-01T23:59:00Z"), ctx([lastPass]))).toEqual({ ready: false, readyOn: "2026-03-02" });
    expect(transferReadiness(done, at("2026-03-02T00:01:00Z"), ctx([lastPass]))).toEqual({ ready: true, readyOn: "2026-03-02" });
  });
  test("no last-stage pass on record: ready now", () => {
    expect(transferReadiness(done, D1, ctx())).toEqual({ ready: true, readyOn: "2026-03-01" });
  });
});

describe("applyEvidence: confirming an unverified topic", () => {
  const confirm = (over: Partial<Evidence> = {}) => ev({ kind: "confirm", stage: null, ...over });
  const unverified = ["inferred-known", "inferred-unknown", "unknown"] as const;
  test("full → mastered with initial stability", () => {
    for (const state of unverified) {
      const r = applyEvidence({ ...newMastery("t"), state }, confirm(), D1, ctx());
      expect(r.mastery).toMatchObject({ state: "mastered", stability: 3, lastReview: D1 });
    }
  });
  test("partial or a hinted full leaves the topic unchanged", () => {
    for (const state of unverified) {
      const m = { ...newMastery("t"), state };
      expect(applyEvidence(m, confirm({ score: "partial" }), D1, ctx()).mastery).toEqual(m);
      expect(applyEvidence(m, confirm({ hintsUsed: 1 }), D1, ctx()).mastery).toEqual(m);
    }
  });
  test("misconception or unsure → learning at the first stage", () => {
    for (const score of ["misconception", "unsure"] as const) {
      const r = applyEvidence({ ...newMastery("t"), state: "inferred-known", currentStage: 2 }, confirm({ score }), D1, ctx());
      expect(r.mastery).toMatchObject({ state: "learning", currentStage: 0 });
      expect(r.flags.prereqsToCheck).toBe(false);
    }
  });
  test("learning or mastered topics are rejected", () => {
    expect(() => applyEvidence(learning(), confirm(), D1, ctx())).toThrow(/confirm/);
    expect(() => applyEvidence({ ...learning(), state: "mastered", stability: 3 }, confirm(), D1, ctx())).toThrow(/confirm/);
  });
});

describe("applyEvidence: reviewing a mastered topic", () => {
  const m: Mastery = { ...newMastery("t"), state: "mastered", currentStage: 3, stability: 3, lastReview: D1 };
  const later = at("2026-03-04T10:00:00Z"); // 3 days later
  const review = (score: Evidence["score"]) => ev({ source: "review", stage: null, score, at: later });

  test("full review grows stability and stays mastered", () => {
    const r = applyEvidence(m, review("full"), later, ctx());
    expect(r.mastery.state).toBe("mastered");
    expect(r.mastery.stability).toBeCloseTo(6.6, 10);
    expect(r.mastery.lastReview).toEqual(later);
    expect(r.flags.prereqsToCheck).toBe(false);
  });
  test("a failed review drops to learning, shrinks stability, flags prerequisites", () => {
    for (const score of ["misconception", "unsure"] as const) {
      const r = applyEvidence(m, review(score), later, ctx());
      expect(r.mastery.state).toBe("learning");
      expect(r.mastery.stability).toBeCloseTo(0.9, 10);
      expect(r.flags.prereqsToCheck).toBe(true);
    }
  });
  test("the activity kind does not change a review", () => {
    for (const score of ["full", "partial", "misconception"] as const) {
      const asStage = applyEvidence(m, ev({ source: "review", stage: null, score, at: later }), later, ctx());
      const asTransfer = applyEvidence(m, ev({ source: "review", kind: "transfer", stage: null, score, at: later }), later, ctx());
      expect(asTransfer).toEqual(asStage);
    }
  });
  test("partial review stays mastered", () => {
    expect(applyEvidence(m, review("partial"), later, ctx()).mastery.state).toBe("mastered");
  });
});

describe("applyEvidence: non-direct sources", () => {
  test("check and implicit evidence leave mastery untouched", () => {
    const m = newMastery("t");
    expect(applyEvidence(m, ev({ source: "check" }), D1, ctx()).mastery).toEqual(m);
    expect(applyEvidence(m, ev({ source: "implicit" }), D1, ctx()).mastery).toEqual(m);
  });
});
