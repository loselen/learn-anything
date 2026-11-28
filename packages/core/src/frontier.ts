// What to learn next, and what to review.
import { MAX_PROBES, RECHECK_DUE_COUNT, RECHECK_GAP_DAYS } from "./constants.ts";
import { ancestors, byDepthThenDependents, depths, goalSubgraph, type EdgeLike, type Subgraph } from "./graph.ts";
import { awaitingTransfer, transferReadiness, type TransferReadiness } from "./mastery.ts";
import { isDue, retrievabilityAt } from "./schedule.ts";
import type { Evidence, Goal, Mastery, TopicId, TopicState } from "./types.ts";

const UNLOCKING: readonly TopicState[] = ["mastered", "inferred-known"];

/** Stage count per topic. A topic missing from the map never counts as having passed every stage. */
export type StageCounts = ReadonlyMap<TopicId, number>;

/**
 * Topics in the goal subgraph that are not mastered, inferred-known or awaiting transfer, and
 * whose prerequisites are all mastered, inferred-known or awaiting transfer (every stage passed).
 * Inferred-known topics unlock dependents but are not re-taught; teaching confirms them in
 * passing. Topics awaiting transfer get their transfer task from `next`, on a later day.
 * Order: learning first, then depth, then more dependents.
 */
export function frontier(subgraph: Subgraph, masteries: ReadonlyMap<TopicId, Mastery>, stageCounts: StageCounts): TopicId[] {
  const stateOf = (id: TopicId): TopicState => masteries.get(id)?.state ?? "unknown";
  const unlocks = (id: TopicId) =>
    UNLOCKING.includes(stateOf(id)) || awaitingTransfer(masteries.get(id), stageCounts.get(id) ?? Infinity);
  const compare = byDepthThenDependents(subgraph);
  const learningFirst = (id: TopicId) => (stateOf(id) === "learning" ? 0 : 1);
  const blocked = new Set<TopicId>();
  for (const e of subgraph.edges) if (!unlocks(e.prereqId)) blocked.add(e.topicId);
  return [...subgraph.nodes]
    .filter((id) => !unlocks(id) && !blocked.has(id))
    .sort((a, b) => learningFirst(a) - learningFirst(b) || compare(a, b));
}

export interface PlanContext {
  stageCounts: StageCounts;
  /** Evidence rows per topic, oldest first. Must cover every topic awaiting transfer. */
  history: ReadonlyMap<TopicId, readonly Evidence[]>;
  now: Date;
}

export interface PendingTransfer extends TransferReadiness {
  topicId: TopicId;
}

/** Topics in the subgraph awaiting their transfer task, with readiness. Order: depth, then more dependents. */
export function pendingTransfers(
  subgraph: Subgraph,
  masteries: ReadonlyMap<TopicId, Mastery>,
  context: PlanContext,
): PendingTransfer[] {
  const compare = byDepthThenDependents(subgraph);
  const pending: PendingTransfer[] = [];
  for (const topicId of [...subgraph.nodes].sort(compare)) {
    const stageCount = context.stageCounts.get(topicId);
    if (stageCount === undefined) continue;
    const history = context.history.get(topicId) ?? [];
    const readiness = transferReadiness(masteries.get(topicId), context.now, { stageCount, history });
    if (readiness !== null) pending.push({ topicId, ...readiness });
  }
  return pending;
}

export interface NextStep {
  topicId: TopicId;
  /** Stage index to teach; equals the stage count when only the transfer task remains. */
  stage: number;
}

/**
 * The next step for a goal: a transfer task that is ready now, else the first frontier topic.
 * When only inferred-known topics remain, the deepest one is returned so teaching can confirm
 * it. Null when nothing can be taught now: every topic is mastered, or only transfer tasks
 * that are not ready yet remain (see `pendingTransfers`).
 */
export function next(
  goal: Pick<Goal, "targetId">,
  edges: readonly EdgeLike[],
  masteries: ReadonlyMap<TopicId, Mastery>,
  context: PlanContext,
): NextStep | null {
  const subgraph = goalSubgraph(edges, goal.targetId);
  const stageOf = (id: TopicId) => masteries.get(id)?.currentStage ?? 0;
  const ready = pendingTransfers(subgraph, masteries, context).find((p) => p.ready);
  if (ready !== undefined) return { topicId: ready.topicId, stage: stageOf(ready.topicId) };
  const [topicId] = frontier(subgraph, masteries, context.stageCounts);
  if (topicId !== undefined) return { topicId, stage: stageOf(topicId) };
  const d = depths(subgraph);
  const [unconfirmed] = [...subgraph.nodes]
    .filter((id) => masteries.get(id)?.state === "inferred-known")
    .sort((a, b) => (d.get(b) ?? 0) - (d.get(a) ?? 0) || a.localeCompare(b));
  return unconfirmed === undefined ? null : { topicId: unconfirmed, stage: stageOf(unconfirmed) };
}

export interface DueItem {
  topicId: TopicId;
  retrievability: number;
}

/** Mastered topics whose retrievability fell below the threshold, lowest R first. */
export function due(masteries: Iterable<Mastery>, now: Date): DueItem[] {
  const items: DueItem[] = [];
  for (const m of masteries) {
    const r = retrievabilityAt(m, now);
    if (r !== null && isDue(m, now)) items.push({ topicId: m.topicId, retrievability: r });
  }
  return items.sort((a, b) => a.retrievability - b.retrievability);
}

/**
 * At most one review: a due topic the current frontier topic builds on (so learning ahead
 * covers it), else the lowest R.
 */
export function pickReview(
  dueList: readonly DueItem[],
  subgraph: Subgraph,
  frontierTopics: readonly TopicId[],
): DueItem | null {
  const lowest = (items: readonly DueItem[]) =>
    items.reduce<DueItem | null>((min, d) => (min === null || d.retrievability < min.retrievability ? d : min), null);
  const current = frontierTopics[0];
  if (current !== undefined) {
    const covered = ancestors(subgraph.edges, current);
    const hit = lowest(dueList.filter((d) => covered.has(d.topicId)));
    if (hit !== null) return hit;
  }
  return lowest(dueList);
}

/** After a long gap or with many topics due, run a short re-check instead of reviews. */
export function needsRecheck(dueCount: number, daysSinceLastActivity: number): boolean {
  return dueCount >= RECHECK_DUE_COUNT || daysSinceLastActivity >= RECHECK_GAP_DAYS;
}

/**
 * Topics for a re-check after a long gap: at most MAX_PROBES due topics of the goal, deepest
 * first (a pass gives implicit credit to the most prerequisites), then lowest R. When none of
 * the goal's topics is due, due topics overall, lowest R first.
 */
export function pickRecheck(dueList: readonly DueItem[], subgraph: Subgraph): DueItem[] {
  const depth = depths(subgraph);
  const inGoal = dueList.filter((d) => subgraph.nodes.has(d.topicId));
  const byR = (a: DueItem, b: DueItem) => a.retrievability - b.retrievability;
  const picked =
    inGoal.length > 0
      ? [...inGoal].sort((a, b) => (depth.get(b.topicId) ?? 0) - (depth.get(a.topicId) ?? 0) || byR(a, b))
      : [...dueList].sort(byR);
  return picked.slice(0, MAX_PROBES);
}
