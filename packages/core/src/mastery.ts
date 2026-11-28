// Applying one graded result to a topic's mastery record.
import { DEFAULT_DIFFICULTY, INITIAL_STABILITY, MS_PER_DAY } from "./constants.ts";
import { reviewUpdate } from "./schedule.ts";
import type { Evidence, Mastery, Score, TopicId, TopicState } from "./types.ts";

export function newMastery(topicId: TopicId): Mastery {
  return {
    topicId,
    state: "unknown",
    currentStage: 0,
    stability: null,
    difficulty: DEFAULT_DIFFICULTY,
    lastReview: null,
  };
}

/** A full pass that needed hints counts as partial. */
export function effectiveScore(evidence: Pick<Evidence, "score" | "hintsUsed">): Score {
  return evidence.score === "full" && evidence.hintsUsed > 0 ? "partial" : evidence.score;
}

export const isMiss = (score: Score) => score === "misconception" || score === "unsure";

export interface EvidenceContext {
  /** Number of stages of the topic. */
  stageCount: number;
  /** Earlier evidence rows for this topic, oldest first (excluding the one being applied). */
  history: readonly Evidence[];
}

export interface EvidenceFlags {
  /** Failed the same stage twice in a row, or lapsed on a mastered topic: diagnose prerequisites. */
  prereqsToCheck: boolean;
}

export interface ApplyResult {
  mastery: Mastery;
  flags: EvidenceFlags;
}

const isDirect = (e: Evidence) => e.source === "lesson" || e.source === "review";
const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/** States a "confirm" activity applies to: topics no direct evidence has verified yet. */
export const CONFIRMABLE_STATES: readonly TopicState[] = ["unknown", "inferred-known", "inferred-unknown"];

/** Every stage is passed but the transfer task that masters the topic is still to do. */
export function awaitingTransfer(mastery: Mastery | undefined, stageCount: number): boolean {
  return mastery?.state === "learning" && mastery.currentStage >= stageCount;
}

/**
 * The later-day rule: a transfer task counts only on a later UTC calendar day than the latest
 * last-stage pass (or when there is none on record).
 */
function laterDayThanLastPass(context: EvidenceContext, at: Date): boolean {
  const pass = lastStagePass(context);
  return pass === undefined || utcDay(at) > utcDay(pass.at);
}

export interface TransferReadiness {
  /** The transfer task would count now. */
  ready: boolean;
  /** UTC day (YYYY-MM-DD) from which it counts. */
  readyOn: string;
}

/** Whether a topic's transfer task can master it now; null when the topic is not awaiting transfer. */
export function transferReadiness(mastery: Mastery | undefined, now: Date, context: EvidenceContext): TransferReadiness | null {
  if (!awaitingTransfer(mastery, context.stageCount)) return null;
  const pass = lastStagePass(context);
  const readyOn = pass === undefined ? utcDay(now) : utcDay(new Date(pass.at.getTime() + MS_PER_DAY));
  return { ready: laterDayThanLastPass(context, now), readyOn };
}

/**
 * Apply one graded attempt. Only direct evidence (lesson / review) changes mastery here;
 * check evidence is handled by check.ts and implicit credit by schedule.ts.
 */
export function applyEvidence(
  mastery: Mastery,
  evidence: Evidence,
  now: Date,
  context: EvidenceContext,
): ApplyResult {
  const noFlags: EvidenceFlags = { prereqsToCheck: false };
  if (!isDirect(evidence)) return { mastery, flags: noFlags };
  const score = effectiveScore(evidence);

  if (evidence.kind === "confirm") return { mastery: applyConfirm(mastery, score, now), flags: noFlags };

  if (mastery.state === "mastered") {
    const updated = reviewUpdate(mastery, score, now);
    if (isMiss(score)) {
      return { mastery: { ...updated, state: "learning" }, flags: { prereqsToCheck: true } };
    }
    return { mastery: updated, flags: noFlags };
  }

  const next: Mastery = { ...mastery, state: "learning" };

  if (evidence.kind === "transfer") {
    if (score === "full" && next.currentStage >= context.stageCount) {
      if (laterDayThanLastPass(context, evidence.at)) {
        next.state = "mastered";
        next.stability = INITIAL_STABILITY;
        next.lastReview = now;
      }
    }
    return { mastery: next, flags: noFlags };
  }

  const stage = evidence.stage ?? mastery.currentStage;
  if (stage !== mastery.currentStage) return { mastery: next, flags: noFlags };

  if (score === "full") {
    next.currentStage = Math.min(context.stageCount, mastery.currentStage + 1);
    return { mastery: next, flags: noFlags };
  }
  if (isMiss(score)) {
    const previous = context.history.filter((e) => isDirect(e) && e.kind === "stage").at(-1);
    const repeated =
      previous !== undefined &&
      isMiss(effectiveScore(previous)) &&
      (previous.stage ?? stage) === stage;
    return { mastery: next, flags: { prereqsToCheck: repeated } };
  }
  return { mastery: next, flags: noFlags };
}

/** Confirm an unverified topic in passing: full masters it, a miss starts it at stage 1, partial changes nothing. */
function applyConfirm(mastery: Mastery, score: Score, now: Date): Mastery {
  if (!CONFIRMABLE_STATES.includes(mastery.state)) {
    throw new Error(`confirm applies only to ${CONFIRMABLE_STATES.join("|")} topics, not ${mastery.state}`);
  }
  if (score === "full") return { ...mastery, state: "mastered", stability: INITIAL_STABILITY, lastReview: now };
  if (isMiss(score)) return { ...mastery, state: "learning", currentStage: 0 };
  return mastery;
}

function lastStagePass(context: EvidenceContext): Evidence | undefined {
  const last = context.stageCount - 1;
  return context.history
    .filter((e) => isDirect(e) && e.kind === "stage" && e.stage === last && effectiveScore(e) === "full")
    .at(-1);
}
