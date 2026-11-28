// All numeric parameters of the domain logic, each with its origin.
import type { BloomLevel, GoalDepth } from "./types.ts";

export const MS_PER_DAY = 86_400_000; // unit conversion

// --- Goals ---
/** Goal depth → Bloom level. */ // spec decision (gist / use it / master it → Understand / Apply–Analyze / Evaluate–Create)
export const DEPTH_BLOOM: Readonly<Record<GoalDepth, BloomLevel>> = {
  gist: "understand",
  use: "apply-analyze",
  master: "evaluate-create",
};

// --- Scoring ---
/** Numeric value per score. */ // spec decision (full/partial/misconception/not sure)
export const SCORE_VALUE = { full: 1, partial: 0.5, misconception: 0, unsure: 0 } as const;

// --- Forgetting curve / scheduling ---
export const FORGETTING_FACTOR = 19 / 81; // FSRS-4.5+ power curve factor F, so R(S, S) = 0.9
export const FORGETTING_DECAY = -0.5; // FSRS-4.5+ power curve decay C
export const REVIEW_THRESHOLD = 0.9; // FSRS default desired retention
export const INITIAL_STABILITY = 3; // spec decision: days of stability on first mastery
export const GROWTH_BASE = 2.0; // FSRS-like: max extra growth on a full review at difficulty 1
export const PARTIAL_GROWTH = 1.2; // spec decision: stability growth for a partial review
export const FAILURE_FACTOR = 0.3; // FSRS-like post-lapse stability shrink
export const MIN_STABILITY = 0.5; // FSRS-like floor on stability after a lapse (days)
export const DEFAULT_DIFFICULTY = 5; // FSRS-like neutral difficulty
export const MIN_DIFFICULTY = 1; // FSRS difficulty range lower bound
export const MAX_DIFFICULTY = 10; // FSRS difficulty range upper bound
export const DIFFICULTY_DELTA_FULL = -0.5; // FSRS-like: success makes the topic easier
export const DIFFICULTY_DELTA_PARTIAL = 0; // FSRS-like: "hard" leaves difficulty unchanged
export const DIFFICULTY_DELTA_FAILURE = 1; // FSRS-like: lapse makes the topic harder

// --- Implicit review ---
export const IMPLICIT_CREDIT_CUTOFF = 0.1; // Math Academy FIRe: stop flowing credit below this

// --- Check ---
export const MAX_PROBES = 5; // spec decision: at most 5 probes
export const MAX_MISSES = 2; // spec decision: stop after 2 misses
export const SKIP_CHECK_MAX_TOPICS = 3; // spec decision: skip the check for chains of ≤ 3 topics
export const SELF_RATING_PERCENTILE = { low: 0.2, mid: 0.35, high: 0.5 } as const; // spec decision: start a little below the middle
export const DEFAULT_START_PERCENTILE = 0.35; // spec decision: no self-rating = "mid"
export const FOLLOWUP_PROBE_PERCENTILE = 0.35; // KST/ALEKS-style below-middle bisection of the uncertain region

// --- Re-check after a gap ---
export const RECHECK_DUE_COUNT = 5; // spec decision: "many topics due"
export const RECHECK_GAP_DAYS = 30; // spec decision: "long gap"
