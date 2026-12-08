//! FSRS-like forgetting curve and review scheduling, plus FIRe-style implicit credit.

use std::collections::HashMap;

use chrono::{DateTime, Duration, Utc};

use crate::core::constants::{
    DIFFICULTY_DELTA_FAILURE, DIFFICULTY_DELTA_FULL, DIFFICULTY_DELTA_PARTIAL, FAILURE_FACTOR,
    FORGETTING_DECAY, FORGETTING_FACTOR, GROWTH_BASE, IMPLICIT_CREDIT_CUTOFF, INITIAL_STABILITY,
    MAX_DIFFICULTY, MIN_DIFFICULTY, MIN_STABILITY, MS_PER_DAY, PARTIAL_GROWTH,
};
use crate::core::types::{
    ActivityKind, Edge, Evidence, EvidenceSource, Mastery, Score, TopicId, TopicState,
};

/// Probability of recall `t` days after review at stability `s` days. R(s, s) = 0.9.
pub fn retrievability(t: f64, s: f64) -> f64 {
    (1.0 + (FORGETTING_FACTOR * t) / s).powf(FORGETTING_DECAY)
}

pub fn days_between(from: DateTime<Utc>, to: DateTime<Utc>) -> f64 {
    (to - from).num_milliseconds() as f64 / MS_PER_DAY as f64
}

/// Current retrievability, or `None` if the topic has no review history.
pub fn retrievability_at(mastery: &Mastery, now: DateTime<Utc>) -> Option<f64> {
    let s = mastery.stability?;
    let last_review = mastery.last_review?;
    Some(retrievability(days_between(last_review, now).max(0.0), s))
}

/// When R drops to the review threshold (0.9): `last_review + S` days.
pub fn due_at(mastery: &Mastery) -> Option<DateTime<Utc>> {
    let s = mastery.stability?;
    let last_review = mastery.last_review?;
    let ms = (s * MS_PER_DAY as f64).round() as i64;
    Some(last_review + Duration::milliseconds(ms))
}

/// Only mastered topics are ever due.
pub fn is_due(mastery: &Mastery, now: DateTime<Utc>) -> bool {
    if mastery.state != TopicState::Mastered {
        return false;
    }
    due_at(mastery).is_some_and(|due| now >= due)
}

fn clamp_difficulty(d: f64) -> f64 {
    d.clamp(MIN_DIFFICULTY, MAX_DIFFICULTY)
}

/// Growth scaled down for early reviews (`elapsed < S`).
fn effective_growth(growth: f64, elapsed_days: f64, stability: f64) -> f64 {
    1.0 + (growth - 1.0) * (elapsed_days.max(0.0) / stability).min(1.0)
}

fn full_growth(difficulty: f64) -> f64 {
    1.0 + (GROWTH_BASE * (11.0 - difficulty)) / 10.0
}

/// Update stability/difficulty for one graded review (score already hint-adjusted).
pub fn review_update(mastery: &Mastery, score: Score, now: DateTime<Utc>) -> Mastery {
    let s = mastery.stability.unwrap_or(INITIAL_STABILITY);
    let elapsed = mastery
        .last_review
        .map_or(s, |last| days_between(last, now));
    let (stability, delta) = match score {
        Score::Full => (
            s * effective_growth(full_growth(mastery.difficulty), elapsed, s),
            DIFFICULTY_DELTA_FULL,
        ),
        Score::Partial => (
            s * effective_growth(PARTIAL_GROWTH, elapsed, s),
            DIFFICULTY_DELTA_PARTIAL,
        ),
        Score::Misconception | Score::Unsure => (
            (s * FAILURE_FACTOR).max(MIN_STABILITY),
            DIFFICULTY_DELTA_FAILURE,
        ),
    };
    Mastery {
        topic_id: mastery.topic_id.clone(),
        state: mastery.state,
        current_stage: mastery.current_stage,
        stability: Some(stability),
        difficulty: clamp_difficulty(mastery.difficulty + delta),
        last_review: Some(now),
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ImplicitCreditResult {
    /// Updated masteries of credited (mastered) prerequisites.
    pub masteries: Vec<Mastery>,
    /// One `"implicit"` evidence row per credited prerequisite.
    pub evidence: Vec<Evidence>,
}

/// FIRe-style implicit review: a full pass of `passed_topic_id` flows credit down prerequisite
/// edges with `encompass > 0` (credit = product of weights along the path, max over paths).
/// Mastered prerequisites get full-review growth scaled by credit; `last_review` and `difficulty`
/// stay as they are. Credit below the cutoff is dropped and not propagated further.
pub fn implicit_credit(
    edges: &[Edge],
    masteries: &HashMap<TopicId, Mastery>,
    passed_topic_id: &str,
    now: DateTime<Utc>,
) -> ImplicitCreditResult {
    let mut best: HashMap<TopicId, f64> = HashMap::new();
    let mut stack: Vec<(String, f64)> = vec![(passed_topic_id.to_string(), 1.0)];
    while let Some((node, credit)) = stack.pop() {
        for edge in edges {
            if edge.topic_id != node || edge.encompass <= 0.0 {
                continue;
            }
            let next = credit * edge.encompass;
            if next < IMPLICIT_CREDIT_CUTOFF
                || next <= best.get(&edge.prereq_id).copied().unwrap_or(0.0)
            {
                continue;
            }
            best.insert(edge.prereq_id.clone(), next);
            stack.push((edge.prereq_id.clone(), next));
        }
    }

    let mut out_masteries = Vec::new();
    let mut out_evidence = Vec::new();
    for (topic_id, credit) in best {
        let Some(m) = masteries.get(&topic_id) else {
            continue;
        };
        if m.state != TopicState::Mastered {
            continue;
        }
        let Some(s) = m.stability else {
            continue;
        };
        let elapsed = m.last_review.map_or(s, |last| days_between(last, now));
        let growth = effective_growth(full_growth(m.difficulty), elapsed, s);
        let mut updated = m.clone();
        updated.stability = Some(s * (1.0 + (growth - 1.0) * credit));
        out_masteries.push(updated);
        out_evidence.push(Evidence {
            topic_id,
            at: now,
            source: EvidenceSource::Implicit,
            kind: ActivityKind::Stage,
            stage: None,
            score: Score::Partial,
            hints_used: 0,
            note: format!("implicit credit {credit:.2} from {passed_topic_id}"),
        });
    }
    ImplicitCreditResult {
        masteries: out_masteries,
        evidence: out_evidence,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn day(n: i64) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap() + Duration::days(n)
    }

    fn mastered(id: &str) -> Mastery {
        Mastery {
            topic_id: id.to_string(),
            state: TopicState::Mastered,
            current_stage: 3,
            stability: Some(3.0),
            difficulty: 5.0,
            last_review: Some(day(0)),
        }
    }

    #[test]
    fn retrievability_and_due_checks() {
        assert!((retrievability(0.0, 3.0) - 1.0).abs() < 1e-12);
        assert!((retrievability(3.0, 3.0) - 0.9).abs() < 1e-10);
        assert!(retrievability(10.0, 3.0) < retrievability(5.0, 3.0));

        let m = mastered("t");
        assert_eq!(due_at(&m), Some(day(3)));
        assert!(!is_due(&m, day(2)));
        assert!(is_due(&m, day(3)));
        assert!(is_due(&m, day(4)));
    }

    #[test]
    fn review_update_stability_and_difficulty() {
        let m = review_update(&mastered("t"), Score::Full, day(3));
        assert!((m.stability.unwrap() - 6.6).abs() < 1e-10);
        assert_eq!(m.difficulty, 4.5);
        assert_eq!(m.last_review, Some(day(3)));

        let m_late = review_update(&mastered("t"), Score::Full, day(9));
        assert!((m_late.stability.unwrap() - 6.6).abs() < 1e-10);

        let m_fail = review_update(&mastered("t"), Score::Misconception, day(3));
        assert!((m_fail.stability.unwrap() - 0.9).abs() < 1e-10);
        assert_eq!(m_fail.difficulty, 6.0);
    }

    #[test]
    fn implicit_credit_flows_with_cutoff_and_max_path() {
        let edges = vec![
            Edge {
                topic_id: "c".into(),
                prereq_id: "b".into(),
                evidence: None,
                encompass: 0.5,
            },
            Edge {
                topic_id: "b".into(),
                prereq_id: "a".into(),
                evidence: None,
                encompass: 0.5,
            },
            Edge {
                topic_id: "c".into(),
                prereq_id: "d".into(),
                evidence: None,
                encompass: 0.05,
            },
        ];
        let mut ma = mastered("a");
        ma.stability = Some(10.0);
        let mut mb = mastered("b");
        mb.stability = Some(10.0);
        let mut md = mastered("d");
        md.stability = Some(10.0);

        let mut map = HashMap::new();
        map.insert("a".into(), ma);
        map.insert("b".into(), mb);
        map.insert("d".into(), md);

        let res = implicit_credit(&edges, &map, "c", day(10));
        assert_eq!(res.masteries.len(), 2);
        let b_out = res.masteries.iter().find(|m| m.topic_id == "b").unwrap();
        assert!((b_out.stability.unwrap() - 16.0).abs() < 1e-10);
    }
}
