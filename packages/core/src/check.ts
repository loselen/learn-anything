// Short adaptive check (spec Phase 3): find the knowledge boundary in ≤ 5 probes.
import {
  DEFAULT_START_PERCENTILE,
  FOLLOWUP_PROBE_PERCENTILE,
  MAX_MISSES,
  MAX_PROBES,
  SELF_RATING_PERCENTILE,
  SKIP_CHECK_MAX_TOPICS,
} from "./constants.ts";
import { ancestors, depths, descendants, type Subgraph } from "./graph.ts";
import { isMiss, newMastery } from "./mastery.ts";
import type { Evidence, GoalId, Mastery, Score, TopicId, TopicState } from "./types.ts";

export type SelfRating = "low" | "mid" | "high" | null;

export interface Probe {
  topicId: TopicId;
  score: Score;
}

export interface CheckState {
  subgraph: Subgraph;
  masteries: ReadonlyMap<TopicId, Mastery>;
  probes: readonly Probe[];
  selfRating: SelfRating;
}

export type StopReason =
  | "max-probes"
  | "max-misses"
  | "defer-to-teaching"
  | "boundary-found"
  /** The learner said "skip" / "let's just start"; decided by the caller. */
  | "skipped";

/** A persisted check: it spans several CLI calls, so its probes are stored between them. */
export interface CheckSession {
  goalId: GoalId;
  startedAt: Date;
  selfRating: SelfRating;
  probes: Probe[];
  /** null while the check is in progress. */
  endedAt: Date | null;
  stopReason: StopReason | null;
}

export function newCheck(
  subgraph: Subgraph,
  masteries: ReadonlyMap<TopicId, Mastery>,
  selfRating: SelfRating,
): CheckState {
  return { subgraph, masteries, probes: [], selfRating };
}

export function shouldSkipCheck(subgraphSize: number): boolean {
  return subgraphSize <= SKIP_CHECK_MAX_TOPICS;
}

export function startPercentile(rating: SelfRating): number {
  return rating === null ? DEFAULT_START_PERCENTILE : SELF_RATING_PERCENTILE[rating];
}

export function progressLabel(probeNumber: number): string {
  return `${probeNumber} of up to ${MAX_PROBES}`;
}

const stateOf = (s: CheckState, id: TopicId): TopicState => s.masteries.get(id)?.state ?? "unknown";

/** Topics still "unknown", ordered by depth, then more descendants first, then id. */
export function checkCandidates(state: CheckState): TopicId[] {
  const depth = depths(state.subgraph);
  const below = (id: TopicId) => descendants(state.subgraph.edges, id).size;
  return [...state.subgraph.nodes]
    .filter((id) => stateOf(state, id) === "unknown")
    .sort(
      (a, b) =>
        (depth.get(a) ?? 0) - (depth.get(b) ?? 0) ||
        below(b) - below(a) ||
        (a < b ? -1 : a > b ? 1 : 0),
    );
}

/** The next topic to probe, or null if none is left. */
export function nextProbe(state: CheckState): TopicId | null {
  const candidates = checkCandidates(state);
  const p = state.probes.length === 0 ? startPercentile(state.selfRating) : FOLLOWUP_PROBE_PERCENTILE;
  return candidates[Math.floor(p * (candidates.length - 1))] ?? null;
}

export interface ProbeResult {
  state: CheckState;
  evidence: Evidence;
}

/** Record a probe result and infer states. Topics with direct evidence are never overwritten. */
export function applyProbe(state: CheckState, topicId: TopicId, score: Score, now: Date): ProbeResult {
  const masteries = new Map(state.masteries);
  const infer = (ids: Iterable<TopicId>, to: TopicState) => {
    for (const id of ids) {
      if (!state.subgraph.nodes.has(id)) continue;
      const current = masteries.get(id) ?? newMastery(id);
      if (current.state === "learning" || current.state === "mastered") continue;
      masteries.set(id, { ...current, state: to });
    }
  };
  const above = ancestors(state.subgraph.edges, topicId);
  if (score === "full") {
    infer([topicId, ...above], "inferred-known");
  } else if (score === "partial") {
    // Some knowledge: prerequisites are known, but this topic (and so everything built on it) is not solid yet.
    infer(above, "inferred-known");
    infer([topicId, ...descendants(state.subgraph.edges, topicId)], "inferred-unknown");
  } else {
    infer([topicId, ...descendants(state.subgraph.edges, topicId)], "inferred-unknown");
  }
  return {
    state: { ...state, masteries, probes: [...state.probes, { topicId, score }] },
    evidence: {
      topicId,
      at: now,
      source: "check",
      kind: "stage",
      stage: null,
      score,
      hintsUsed: 0,
      note: "",
    },
  };
}

export interface StopDecision {
  stop: boolean;
  reason: StopReason | null;
}

export function shouldStop(state: CheckState): StopDecision {
  const first = state.probes[0];
  if (first !== undefined && isMiss(first.score)) return { stop: true, reason: "defer-to-teaching" };
  if (state.probes.filter((p) => isMiss(p.score)).length >= MAX_MISSES) {
    return { stop: true, reason: "max-misses" };
  }
  if (state.probes.length >= MAX_PROBES) return { stop: true, reason: "max-probes" };
  if (checkCandidates(state).length === 0) return { stop: true, reason: "boundary-found" };
  return { stop: false, reason: null };
}
