//! All numeric parameters of the domain logic, each with its origin.

use crate::core::types::{BloomLevel, GoalDepth};

pub const MS_PER_DAY: i64 = 86_400_000;

/// Goal depth -> Bloom level.
pub fn depth_bloom(depth: GoalDepth) -> BloomLevel {
    match depth {
        GoalDepth::Gist => BloomLevel::Understand,
        GoalDepth::Use => BloomLevel::ApplyAnalyze,
        GoalDepth::Master => BloomLevel::EvaluateCreate,
    }
}

// --- Scoring ---
pub const SCORE_FULL: f64 = 1.0;
pub const SCORE_PARTIAL: f64 = 0.5;
pub const SCORE_MISCONCEPTION: f64 = 0.0;
pub const SCORE_UNSURE: f64 = 0.0;

// --- Forgetting curve / scheduling ---
pub const FORGETTING_FACTOR: f64 = 19.0 / 81.0; // FSRS-4.5+ power curve factor F, so R(S, S) = 0.9
pub const FORGETTING_DECAY: f64 = -0.5; // FSRS-4.5+ power curve decay C
pub const REVIEW_THRESHOLD: f64 = 0.9; // FSRS default desired retention
pub const INITIAL_STABILITY: f64 = 3.0; // days of stability on first mastery
pub const GROWTH_BASE: f64 = 2.0; // FSRS-like: max extra growth on a full review at difficulty 1
pub const PARTIAL_GROWTH: f64 = 1.2; // stability growth for a partial review
pub const FAILURE_FACTOR: f64 = 0.3; // FSRS-like post-lapse stability shrink
pub const MIN_STABILITY: f64 = 0.5; // FSRS-like floor on stability after a lapse (days)
pub const DEFAULT_DIFFICULTY: f64 = 5.0; // FSRS-like neutral difficulty
pub const MIN_DIFFICULTY: f64 = 1.0; // FSRS difficulty range lower bound
pub const MAX_DIFFICULTY: f64 = 10.0; // FSRS difficulty range upper bound
pub const DIFFICULTY_DELTA_FULL: f64 = -0.5; // success makes the topic easier
pub const DIFFICULTY_DELTA_PARTIAL: f64 = 0.0; // "hard" leaves difficulty unchanged
pub const DIFFICULTY_DELTA_FAILURE: f64 = 1.0; // lapse makes the topic harder

// --- Implicit review ---
pub const IMPLICIT_CREDIT_CUTOFF: f64 = 0.1; // Math Academy FIRe: stop flowing credit below this

// --- Check / Recheck ---
pub const MAX_PROBES: usize = 5;
pub const RECHECK_DUE_COUNT: usize = 5;
pub const RECHECK_GAP_DAYS: f64 = 30.0;
