// Domain types for learn-anything. Timestamps are Date objects; storage adapters convert.

export type TopicId = string;
export type GoalId = string;
export type SourceId = string;

export type TopicState =
  | "unknown"
  | "inferred-known"
  | "inferred-unknown"
  | "learning"
  | "mastered";

/** Grade of one attempt. Numeric values: see SCORE_VALUE. */
export type Score = "full" | "partial" | "misconception" | "unsure";

export type EvidenceSource = "check" | "lesson" | "review" | "implicit";

/**
 * "transfer" = Pólya look-back / transfer task. "confirm" = a quick question confirming an
 * unverified (unknown / inferred-*) topic in passing.
 */
export type ActivityKind = "stage" | "transfer" | "confirm";

export interface Topic {
  id: TopicId;
  /** "Given X, the learner does Y." */
  canDo: string;
  title: string;
  subject: string;
  /** 2–3 internal stage descriptions, increasing difficulty. */
  stages: string[];
  createdAt: Date;
  /** Set when this topic was merged into another; merged topics are hidden from search and planning. */
  mergedInto: TopicId | null;
}

export interface EdgeEvidence {
  sourceId: SourceId;
  locator: string;
  /** Verbatim text from the source; null on edges recorded before quotes were required. Verified only when it appears in the source's saved page text. */
  quote: string | null;
}

/** `topicId` requires `prereqId`. */
export interface Edge {
  topicId: TopicId;
  prereqId: TopicId;
  /** null ⇒ inferred edge (no source evidence yet). */
  evidence: EdgeEvidence | null;
  /** 0–1 weight for implicit review credit (FIRe). 0 = no credit. */
  encompass: number;
}

export type GoalDepth = "gist" | "use" | "master";
export type BloomLevel = "understand" | "apply-analyze" | "evaluate-create";

export interface Goal {
  id: GoalId;
  targetId: TopicId;
  why: string;
  /** Can-do sentence. */
  target: string;
  depth: GoalDepth;
  bloom: BloomLevel;
  createdAt: Date;
  lastTouchedAt: Date;
}

export interface Mastery {
  topicId: TopicId;
  state: TopicState;
  /** 0-based index of the next stage to learn; equals stage count when all stages are passed. */
  currentStage: number;
  /** Days. null until first mastered. */
  stability: number | null;
  /** 1–10. */
  difficulty: number;
  lastReview: Date | null;
}

export interface Evidence {
  topicId: TopicId;
  at: Date;
  source: EvidenceSource;
  kind: ActivityKind;
  stage: number | null;
  score: Score;
  hintsUsed: number;
  note: string;
}

export type SourceTier = "A" | "B" | "C";

export interface Source {
  id: SourceId;
  title: string;
  /** Authors or institution. */
  authors: string;
  url: string;
  license: string | null;
  tier: SourceTier;
  /** Section / page locator. */
  locator: string | null;
  /** archive.org snapshot URL. */
  archiveUrl: string | null;
  /** Table of contents or unit order as extracted; null on sources recorded before outlines were required. */
  outline: string | null;
  /** Plain text of the page as fetched by `source add`; null on sources recorded before pages were saved. */
  pageText: string | null;
  accessedAt: Date;
}

export type TopicSourceRole = "defines" | "teaches" | "prereq_evidence" | "exercise";

export interface TopicSourceLink {
  topicId: TopicId;
  sourceId: SourceId;
  role: TopicSourceRole;
  locator: string | null;
}

export interface RoadmapSnapshot {
  goalId: GoalId;
  version: number;
  topicIds: TopicId[];
  reason: string;
  at: Date;
}

export interface Profile {
  /** Language override; null = teach in the learner's language. */
  language: string | null;
}
