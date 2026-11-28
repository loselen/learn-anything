// FSRS-like forgetting curve and review scheduling, plus FIRe-style implicit credit.
import {
  DIFFICULTY_DELTA_FAILURE,
  DIFFICULTY_DELTA_FULL,
  DIFFICULTY_DELTA_PARTIAL,
  FAILURE_FACTOR,
  FORGETTING_DECAY,
  FORGETTING_FACTOR,
  GROWTH_BASE,
  IMPLICIT_CREDIT_CUTOFF,
  INITIAL_STABILITY,
  MAX_DIFFICULTY,
  MIN_DIFFICULTY,
  MIN_STABILITY,
  MS_PER_DAY,
  PARTIAL_GROWTH,
} from "./constants.ts";
import type { Edge, Evidence, Mastery, Score, TopicId } from "./types.ts";

/** Probability of recall `t` days after review at stability `s` days. R(s, s) = 0.9. */
export function retrievability(t: number, s: number): number {
  return (1 + (FORGETTING_FACTOR * t) / s) ** FORGETTING_DECAY;
}

export function daysBetween(from: Date, to: Date): number {
  return (to.getTime() - from.getTime()) / MS_PER_DAY;
}

/** Current retrievability, or null if the topic has no review history. */
export function retrievabilityAt(mastery: Mastery, now: Date): number | null {
  if (mastery.stability === null || mastery.lastReview === null) return null;
  return retrievability(Math.max(0, daysBetween(mastery.lastReview, now)), mastery.stability);
}

/** When R drops to the review threshold (0.9): lastReview + S days. */
export function dueAt(mastery: Mastery): Date | null {
  if (mastery.stability === null || mastery.lastReview === null) return null;
  return new Date(mastery.lastReview.getTime() + mastery.stability * MS_PER_DAY);
}

/** Only mastered topics are ever due. */
export function isDue(mastery: Mastery, now: Date): boolean {
  if (mastery.state !== "mastered") return false;
  const due = dueAt(mastery);
  return due !== null && now.getTime() >= due.getTime();
}

const clampDifficulty = (d: number) => Math.min(MAX_DIFFICULTY, Math.max(MIN_DIFFICULTY, d));

/** Growth scaled down for early reviews (elapsed < S). */
function effectiveGrowth(growth: number, elapsedDays: number, stability: number): number {
  return 1 + (growth - 1) * Math.min(1, Math.max(0, elapsedDays) / stability);
}

const fullGrowth = (difficulty: number) => 1 + (GROWTH_BASE * (11 - difficulty)) / 10;

/** Update stability/difficulty for one graded review (score already hint-adjusted). */
export function reviewUpdate(mastery: Mastery, score: Score, now: Date): Mastery {
  const s = mastery.stability ?? INITIAL_STABILITY;
  const elapsed = mastery.lastReview === null ? s : daysBetween(mastery.lastReview, now);
  let stability: number;
  let delta: number;
  if (score === "full") {
    stability = s * effectiveGrowth(fullGrowth(mastery.difficulty), elapsed, s);
    delta = DIFFICULTY_DELTA_FULL;
  } else if (score === "partial") {
    stability = s * effectiveGrowth(PARTIAL_GROWTH, elapsed, s);
    delta = DIFFICULTY_DELTA_PARTIAL;
  } else {
    stability = Math.max(MIN_STABILITY, s * FAILURE_FACTOR);
    delta = DIFFICULTY_DELTA_FAILURE;
  }
  return {
    ...mastery,
    stability,
    difficulty: clampDifficulty(mastery.difficulty + delta),
    lastReview: now,
  };
}

export interface ImplicitCreditResult {
  /** Updated masteries of credited (mastered) prerequisites. */
  masteries: Mastery[];
  /** One "implicit" evidence row per credited prerequisite. */
  evidence: Evidence[];
}

/**
 * FIRe-style implicit review: a full pass of `passedTopicId` flows credit down prerequisite
 * edges with encompass > 0 (credit = product of weights along the path, max over paths).
 * Mastered prerequisites get full-review growth scaled by credit; lastReview and difficulty
 * stay as they are. Credit below the cutoff is dropped and not propagated further.
 */
export function implicitCredit(
  edges: readonly Edge[],
  masteries: ReadonlyMap<TopicId, Mastery>,
  passedTopicId: TopicId,
  now: Date,
): ImplicitCreditResult {
  const best = new Map<TopicId, number>();
  const stack: [TopicId, number][] = [[passedTopicId, 1]];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const [node, credit] = item;
    for (const edge of edges) {
      if (edge.topicId !== node || edge.encompass <= 0) continue;
      const next = credit * edge.encompass;
      if (next < IMPLICIT_CREDIT_CUTOFF || next <= (best.get(edge.prereqId) ?? 0)) continue;
      best.set(edge.prereqId, next);
      stack.push([edge.prereqId, next]);
    }
  }

  const result: ImplicitCreditResult = { masteries: [], evidence: [] };
  for (const [topicId, credit] of best) {
    const m = masteries.get(topicId);
    if (m === undefined || m.state !== "mastered" || m.stability === null) continue;
    const elapsed = m.lastReview === null ? m.stability : daysBetween(m.lastReview, now);
    const growth = effectiveGrowth(fullGrowth(m.difficulty), elapsed, m.stability);
    result.masteries.push({ ...m, stability: m.stability * (1 + (growth - 1) * credit) });
    result.evidence.push({
      topicId,
      at: now,
      source: "implicit",
      kind: "stage",
      stage: null,
      score: "partial",
      hintsUsed: 0,
      note: `implicit credit ${credit.toFixed(2)} from ${passedTopicId}`,
    });
  }
  return result;
}
