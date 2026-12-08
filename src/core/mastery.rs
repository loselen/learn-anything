//! Applying one graded result to a topic's mastery record.

use chrono::{DateTime, Duration, Utc};
use thiserror::Error;

use crate::core::constants::{DEFAULT_DIFFICULTY, INITIAL_STABILITY};
use crate::core::schedule::review_update;
use crate::core::types::{ActivityKind, Evidence, EvidenceSource, Mastery, Score, TopicState};

#[derive(Debug, Error, PartialEq, Eq)]
pub enum MasteryError {
    #[error("confirm applies only to unknown|inferred-known|inferred-unknown topics, not {0}")]
    InvalidConfirmState(&'static str),
}

pub fn new_mastery(topic_id: impl Into<String>) -> Mastery {
    Mastery {
        topic_id: topic_id.into(),
        state: TopicState::Unknown,
        current_stage: 0,
        stability: None,
        difficulty: DEFAULT_DIFFICULTY,
        last_review: None,
    }
}

/// A full pass that needed hints counts as partial.
pub fn effective_score(score: Score, hints_used: usize) -> Score {
    if score == Score::Full && hints_used > 0 {
        Score::Partial
    } else {
        score
    }
}

pub fn is_miss(score: Score) -> bool {
    matches!(score, Score::Misconception | Score::Unsure)
}

pub struct EvidenceContext<'a> {
    pub stage_count: usize,
    /// Earlier evidence rows for this topic, oldest first (excluding the one being applied).
    pub history: &'a [Evidence],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EvidenceFlags {
    /// Failed the same stage twice in a row, or lapsed on a mastered topic: diagnose prerequisites.
    pub prereqs_to_check: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ApplyResult {
    pub mastery: Mastery,
    pub flags: EvidenceFlags,
}

fn is_direct(e: &Evidence) -> bool {
    matches!(e.source, EvidenceSource::Lesson | EvidenceSource::Review)
}

fn utc_day(d: DateTime<Utc>) -> String {
    d.format("%Y-%m-%d").to_string()
}

/// States a `"confirm"` activity applies to: topics no direct evidence has verified yet.
pub const CONFIRMABLE_STATES: [TopicState; 3] = [
    TopicState::Unknown,
    TopicState::InferredKnown,
    TopicState::InferredUnknown,
];

/// Every stage is passed but the transfer task that masters the topic is still to do.
pub fn awaiting_transfer(mastery: Option<&Mastery>, stage_count: usize) -> bool {
    mastery.is_some_and(|m| m.state == TopicState::Learning && m.current_stage >= stage_count)
}

fn last_stage_pass<'a>(context: &'a EvidenceContext<'a>) -> Option<&'a Evidence> {
    let last = context.stage_count.checked_sub(1)?;
    context.history.iter().rev().find(|e| {
        is_direct(e)
            && e.kind == ActivityKind::Stage
            && e.stage == Some(last)
            && effective_score(e.score, e.hints_used) == Score::Full
    })
}

fn later_day_than_last_pass(context: &EvidenceContext, at: DateTime<Utc>) -> bool {
    last_stage_pass(context).is_none_or(|pass| utc_day(at) > utc_day(pass.at))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransferReadiness {
    /// The transfer task would count now.
    pub ready: bool,
    /// UTC day (`YYYY-MM-DD`) from which it counts.
    pub ready_on: String,
}

/// Whether a topic's transfer task can master it now; `None` when the topic is not awaiting transfer.
pub fn transfer_readiness(
    mastery: Option<&Mastery>,
    now: DateTime<Utc>,
    context: &EvidenceContext,
) -> Option<TransferReadiness> {
    if !awaiting_transfer(mastery, context.stage_count) {
        return None;
    }
    let ready_on = match last_stage_pass(context) {
        None => utc_day(now),
        Some(pass) => utc_day(pass.at + Duration::days(1)),
    };
    Some(TransferReadiness {
        ready: later_day_than_last_pass(context, now),
        ready_on,
    })
}

/// Apply one graded attempt. Only direct evidence (lesson / review) changes mastery here;
/// implicit credit is handled by `schedule.rs`.
pub fn apply_evidence(
    mastery: &Mastery,
    evidence: &Evidence,
    now: DateTime<Utc>,
    context: &EvidenceContext,
) -> Result<ApplyResult, MasteryError> {
    let no_flags = EvidenceFlags {
        prereqs_to_check: false,
    };
    if !is_direct(evidence) {
        return Ok(ApplyResult {
            mastery: mastery.clone(),
            flags: no_flags,
        });
    }
    let score = effective_score(evidence.score, evidence.hints_used);

    if evidence.kind == ActivityKind::Confirm {
        return Ok(ApplyResult {
            mastery: apply_confirm(mastery, score, now)?,
            flags: no_flags,
        });
    }

    if mastery.state == TopicState::Mastered {
        let mut updated = review_update(mastery, score, now);
        if is_miss(score) {
            updated.state = TopicState::Learning;
            return Ok(ApplyResult {
                mastery: updated,
                flags: EvidenceFlags {
                    prereqs_to_check: true,
                },
            });
        }
        return Ok(ApplyResult {
            mastery: updated,
            flags: no_flags,
        });
    }

    let mut next = mastery.clone();
    next.state = TopicState::Learning;

    if evidence.kind == ActivityKind::Transfer {
        if score == Score::Full
            && next.current_stage >= context.stage_count
            && later_day_than_last_pass(context, evidence.at)
        {
            next.state = TopicState::Mastered;
            next.stability = Some(INITIAL_STABILITY);
            next.last_review = Some(now);
        }
        return Ok(ApplyResult {
            mastery: next,
            flags: no_flags,
        });
    }

    let stage = evidence.stage.unwrap_or(mastery.current_stage);
    if stage != mastery.current_stage {
        return Ok(ApplyResult {
            mastery: next,
            flags: no_flags,
        });
    }

    if score == Score::Full {
        next.current_stage = context.stage_count.min(mastery.current_stage + 1);
        return Ok(ApplyResult {
            mastery: next,
            flags: no_flags,
        });
    }
    if is_miss(score) {
        let previous = context
            .history
            .iter()
            .rev()
            .find(|e| is_direct(e) && e.kind == ActivityKind::Stage);
        let repeated = previous.is_some_and(|prev| {
            is_miss(effective_score(prev.score, prev.hints_used))
                && prev.stage.unwrap_or(stage) == stage
        });
        return Ok(ApplyResult {
            mastery: next,
            flags: EvidenceFlags {
                prereqs_to_check: repeated,
            },
        });
    }
    Ok(ApplyResult {
        mastery: next,
        flags: no_flags,
    })
}

fn apply_confirm(mastery: &Mastery, score: Score, now: DateTime<Utc>) -> Result<Mastery, MasteryError> {
    if !CONFIRMABLE_STATES.contains(&mastery.state) {
        return Err(MasteryError::InvalidConfirmState(mastery.state.as_str()));
    }
    let mut next = mastery.clone();
    if score == Score::Full {
        next.state = TopicState::Mastered;
        next.stability = Some(INITIAL_STABILITY);
        next.last_review = Some(now);
    } else if is_miss(score) {
        next.state = TopicState::Learning;
        next.current_stage = 0;
    }
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn at(y: i32, m: u32, d: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(y, m, d, 10, 0, 0).unwrap()
    }

    fn ev(score: Score, kind: ActivityKind, stage: Option<usize>, at: DateTime<Utc>) -> Evidence {
        Evidence {
            topic_id: "t".into(),
            at,
            source: EvidenceSource::Lesson,
            kind,
            stage,
            score,
            hints_used: 0,
            note: String::new(),
        }
    }

    #[test]
    fn stage_progression_and_repeated_miss_flag() {
        let d1 = at(2026, 3, 1);
        let m0 = new_mastery("t");
        let r1 = apply_evidence(
            &m0,
            &ev(Score::Full, ActivityKind::Stage, Some(0), d1),
            d1,
            &EvidenceContext {
                stage_count: 3,
                history: &[],
            },
        )
        .unwrap();
        assert_eq!(r1.mastery.state, TopicState::Learning);
        assert_eq!(r1.mastery.current_stage, 1);
        assert!(!r1.flags.prereqs_to_check);

        let miss1 = ev(Score::Misconception, ActivityKind::Stage, Some(1), d1);
        let miss2 = ev(Score::Unsure, ActivityKind::Stage, Some(1), d1);
        let r2 = apply_evidence(
            &r1.mastery,
            &miss2,
            d1,
            &EvidenceContext {
                stage_count: 3,
                history: &[miss1],
            },
        )
        .unwrap();
        assert!(r2.flags.prereqs_to_check);
    }

    #[test]
    fn transfer_requires_later_utc_day_than_last_stage_pass() {
        let d1 = at(2026, 3, 1);
        let d2 = at(2026, 3, 2);
        let mut m = new_mastery("t");
        m.state = TopicState::Learning;
        m.current_stage = 3;

        let last_pass = ev(Score::Full, ActivityKind::Stage, Some(2), d1);
        let ctx = EvidenceContext {
            stage_count: 3,
            history: &[last_pass],
        };

        let same_day = transfer_readiness(Some(&m), d1, &ctx).unwrap();
        assert!(!same_day.ready);
        assert_eq!(same_day.ready_on, "2026-03-02");

        let next_day = transfer_readiness(Some(&m), d2, &ctx).unwrap();
        assert!(next_day.ready);

        let r_same = apply_evidence(
            &m,
            &ev(Score::Full, ActivityKind::Transfer, None, d1),
            d1,
            &ctx,
        )
        .unwrap();
        assert_eq!(r_same.mastery.state, TopicState::Learning);

        let r_next = apply_evidence(
            &m,
            &ev(Score::Full, ActivityKind::Transfer, None, d2),
            d2,
            &ctx,
        )
        .unwrap();
        assert_eq!(r_next.mastery.state, TopicState::Mastered);
        assert_eq!(r_next.mastery.stability, Some(INITIAL_STABILITY));
    }

    #[test]
    fn confirm_only_applies_to_unverified_states() {
        let d1 = at(2026, 3, 1);
        let ctx = EvidenceContext {
            stage_count: 3,
            history: &[],
        };
        let mut m = new_mastery("t");
        m.state = TopicState::InferredKnown;
        let r = apply_evidence(
            &m,
            &ev(Score::Full, ActivityKind::Confirm, None, d1),
            d1,
            &ctx,
        )
        .unwrap();
        assert_eq!(r.mastery.state, TopicState::Mastered);

        let mut learning = new_mastery("t");
        learning.state = TopicState::Learning;
        let err = apply_evidence(
            &learning,
            &ev(Score::Full, ActivityKind::Confirm, None, d1),
            d1,
            &ctx,
        )
        .unwrap_err();
        assert_eq!(err, MasteryError::InvalidConfirmState("learning"));
    }
}
