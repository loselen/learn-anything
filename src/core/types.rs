//! Domain types for learn-anything. Timestamps are UTC `DateTime<Utc>`.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

pub type TopicId = String;
pub type GoalId = String;
pub type SourceId = String;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TopicState {
    Unknown,
    InferredKnown,
    InferredUnknown,
    Learning,
    Mastered,
}

impl TopicState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Unknown => "unknown",
            Self::InferredKnown => "inferred-known",
            Self::InferredUnknown => "inferred-unknown",
            Self::Learning => "learning",
            Self::Mastered => "mastered",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "unknown" => Some(Self::Unknown),
            "inferred-known" => Some(Self::InferredKnown),
            "inferred-unknown" => Some(Self::InferredUnknown),
            "learning" => Some(Self::Learning),
            "mastered" => Some(Self::Mastered),
            _ => None,
        }
    }
}

/// Grade of one attempt.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Score {
    Full,
    Partial,
    Misconception,
    Unsure,
}

impl Score {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::Partial => "partial",
            Self::Misconception => "misconception",
            Self::Unsure => "unsure",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "full" => Some(Self::Full),
            "partial" => Some(Self::Partial),
            "misconception" => Some(Self::Misconception),
            "unsure" => Some(Self::Unsure),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum EvidenceSource {
    Check,
    Lesson,
    Review,
    Implicit,
}

impl EvidenceSource {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Check => "check",
            Self::Lesson => "lesson",
            Self::Review => "review",
            Self::Implicit => "implicit",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "check" => Some(Self::Check),
            "lesson" => Some(Self::Lesson),
            "review" => Some(Self::Review),
            "implicit" => Some(Self::Implicit),
            _ => None,
        }
    }
}

/// `"transfer"` = Polya look-back / transfer task. `"confirm"` = a quick question confirming an
/// unverified (`unknown` / `inferred-*`) topic in passing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ActivityKind {
    Stage,
    Transfer,
    Confirm,
}

impl ActivityKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Stage => "stage",
            Self::Transfer => "transfer",
            Self::Confirm => "confirm",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "stage" => Some(Self::Stage),
            "transfer" => Some(Self::Transfer),
            "confirm" => Some(Self::Confirm),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Topic {
    pub id: TopicId,
    /// "Given X, the learner does Y."
    pub can_do: String,
    pub title: String,
    pub subject: String,
    /// At least 1 internal stage description, increasing difficulty.
    pub stages: Vec<String>,
    pub created_at: DateTime<Utc>,
    /// Set when this topic was merged into another; merged topics are hidden from search and planning.
    pub merged_into: Option<TopicId>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EdgeEvidence {
    pub source_id: SourceId,
    pub locator: String,
    /// Verbatim text from the source; None on edges recorded before quotes were required.
    pub quote: Option<String>,
}

/// `topic_id` requires `prereq_id`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Edge {
    pub topic_id: TopicId,
    pub prereq_id: TopicId,
    /// None => inferred edge (no source evidence yet).
    pub evidence: Option<EdgeEvidence>,
    /// 0-1 weight for implicit review credit (FIRe). 0 = no credit.
    pub encompass: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GoalDepth {
    Gist,
    Use,
    Master,
}

impl GoalDepth {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Gist => "gist",
            Self::Use => "use",
            Self::Master => "master",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "gist" => Some(Self::Gist),
            "use" => Some(Self::Use),
            "master" => Some(Self::Master),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BloomLevel {
    Understand,
    ApplyAnalyze,
    EvaluateCreate,
}

impl BloomLevel {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Understand => "understand",
            Self::ApplyAnalyze => "apply-analyze",
            Self::EvaluateCreate => "evaluate-create",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "understand" => Some(Self::Understand),
            "apply-analyze" => Some(Self::ApplyAnalyze),
            "evaluate-create" => Some(Self::EvaluateCreate),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Goal {
    pub id: GoalId,
    pub target_id: TopicId,
    pub why: String,
    /// Can-do sentence.
    pub target: String,
    pub depth: GoalDepth,
    pub bloom: BloomLevel,
    pub created_at: DateTime<Utc>,
    pub last_touched_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mastery {
    pub topic_id: TopicId,
    pub state: TopicState,
    /// 0-based index of the next stage to learn; equals stage count when all stages are passed.
    pub current_stage: usize,
    /// Days. None until first mastered.
    pub stability: Option<f64>,
    /// 1-10.
    pub difficulty: f64,
    pub last_review: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Evidence {
    pub topic_id: TopicId,
    pub at: DateTime<Utc>,
    pub source: EvidenceSource,
    pub kind: ActivityKind,
    pub stage: Option<usize>,
    pub score: Score,
    pub hints_used: usize,
    pub note: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SourceTier {
    A,
    B,
    C,
}

impl SourceTier {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::A => "A",
            Self::B => "B",
            Self::C => "C",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "A" => Some(Self::A),
            "B" => Some(Self::B),
            "C" => Some(Self::C),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub id: SourceId,
    pub title: String,
    /// Authors or institution.
    pub authors: String,
    pub url: String,
    pub license: Option<String>,
    pub tier: SourceTier,
    /// Section / page locator.
    pub locator: Option<String>,
    /// archive.org snapshot URL.
    pub archive_url: Option<String>,
    /// Table of contents or unit order as extracted.
    pub outline: Option<String>,
    /// Plain text of the page as fetched by `source add` / `source read --save`.
    pub page_text: Option<String>,
    pub accessed_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TopicSourceRole {
    Defines,
    Teaches,
    PrereqEvidence,
    Exercise,
}

impl TopicSourceRole {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Defines => "defines",
            Self::Teaches => "teaches",
            Self::PrereqEvidence => "prereq_evidence",
            Self::Exercise => "exercise",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "defines" => Some(Self::Defines),
            "teaches" => Some(Self::Teaches),
            "prereq_evidence" => Some(Self::PrereqEvidence),
            "exercise" => Some(Self::Exercise),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TopicSourceLink {
    pub topic_id: TopicId,
    pub source_id: SourceId,
    pub role: TopicSourceRole,
    pub locator: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoadmapSnapshot {
    pub goal_id: GoalId,
    pub version: i64,
    pub topic_ids: Vec<TopicId>,
    pub reason: String,
    pub at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    /// Language override; None = teach in the learner's language.
    pub language: Option<String>,
}
