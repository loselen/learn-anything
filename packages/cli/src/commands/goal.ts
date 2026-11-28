// goal add | list | show, plus the next-step summary shared with status.
import {
  DEPTH_BLOOM,
  next,
  pendingTransfers,
  type Goal,
  type GoalDepth,
  type PendingTransfer,
  type Store,
  type Topic,
  type TopicState,
} from "@learn-anything/core";
import { line, output, type Output } from "./output.ts";
import {
  daysAgo,
  getActiveTopic,
  getGoal,
  getTopic,
  goalView,
  masteredCount,
  oneOf,
  planContext,
  pos,
  req,
  stageLabel,
  stateOf,
  uniqueId,
  type Args,
  type GoalView,
} from "./shared.ts";

const DEPTHS: readonly GoalDepth[] = ["gist", "use", "master"];
const STATES: readonly TopicState[] = ["mastered", "learning", "inferred-known", "inferred-unknown", "unknown"];

export interface StepSummary {
  topic: Topic;
  /** Raw stage index from core `next`. */
  stage: number;
  /** "n/total" or "transfer". */
  label: string;
}

export interface GoalPlan {
  /** Core `next`; null when nothing can be taught now. */
  step: StepSummary | null;
  /** Transfer tasks that are not ready yet (same UTC day as the last-stage pass). */
  waiting: PendingTransfer[];
}

/** The goal's next step plus the transfers still waiting; complete when both are empty. */
export function nextStep(store: Store, view: GoalView, now: Date): GoalPlan {
  const context = planContext(view, now);
  const waiting = pendingTransfers(view.subgraph, view.masteries, context).filter((p) => !p.ready);
  const step = next({ targetId: view.targetId }, view.edges, view.masteries, context);
  if (step === null) return { step: null, waiting };
  const topic = getTopic(store, step.topicId);
  return { step: { topic, stage: step.stage, label: stageLabel(view.masteries.get(topic.id), topic.stages.length) }, waiting };
}

/** Fields of a one-line next-step summary (status, goal show), consistent with `next`. */
export function planFields(plan: GoalPlan): Record<string, string | boolean> {
  const { step, waiting } = plan;
  if (step !== null) return { topic: step.topic.id, title: step.topic.title, stage: step.label };
  const [first] = waiting;
  if (first !== undefined) return { transfer_pending: first.topicId, ready: first.readyOn };
  return { complete: true };
}

/** JSON form of the same summary. */
export function planJson(plan: GoalPlan) {
  const { step, waiting } = plan;
  return {
    next: step === null ? null : { topicId: step.topic.id, title: step.topic.title, stage: step.label },
    transferPending: waiting.map((p) => ({ topicId: p.topicId, readyOn: p.readyOn })),
  };
}

export function goalSummary(view: GoalView, now: Date) {
  const { goal } = view;
  return {
    id: goal.id,
    target: goal.target,
    depth: goal.depth,
    lastTouchedAt: goal.lastTouchedAt,
    touched: daysAgo(goal.lastTouchedAt, now),
    mastered: masteredCount(view),
    total: view.subgraph.nodes.size,
  };
}

export function goalAdd(store: Store, args: Args, now: Date): Output {
  const target = getActiveTopic(store, req(args, "target"));
  const text = req(args, "text");
  const why = req(args, "why");
  const depth = oneOf("depth", req(args, "depth"), DEPTHS);
  const goal: Goal = {
    id: uniqueId(text, "goal", (x) => store.getGoal(x) !== null),
    targetId: target.id,
    why,
    target: text,
    depth,
    bloom: DEPTH_BLOOM[depth],
    createdAt: now,
    lastTouchedAt: now,
  };
  store.addGoal(goal);
  return output([line("", { id: goal.id, bloom: goal.bloom })], { id: goal.id, bloom: goal.bloom });
}

export function goalList(store: Store, _args: Args, now: Date): Output {
  const edges = store.listAllEdges();
  const goals = store.listGoals().map((g) => goalSummary(goalView(store, g, edges), now));
  const lines = goals.map((g) =>
    line("goal", { id: g.id, target: g.target, depth: g.depth, touched: g.touched, mastered: `${g.mastered}/${g.total}` }),
  );
  return output(lines.length === 0 ? ["no goals yet"] : lines, goals);
}

export function goalShow(store: Store, args: Args, now: Date): Output {
  const goal = getGoal(store, pos(args, 0, "goalId"));
  const view = goalView(store, goal);
  const counts: Record<string, number> = { total: view.subgraph.nodes.size };
  for (const s of STATES) counts[s] = 0;
  for (const id of view.subgraph.nodes) counts[stateOf(view.masteries, id)] = (counts[stateOf(view.masteries, id)] ?? 0) + 1;
  const plan = nextStep(store, view, now);
  const lines = [
    line("goal", { id: goal.id, topic: view.targetId, depth: goal.depth, bloom: goal.bloom, touched: daysAgo(goal.lastTouchedAt, now) }),
    line("", { target: goal.target }),
    line("", { why: goal.why }),
    line("states", counts),
    line("next", planFields(plan)),
  ];
  return output(lines, { ...goal, targetId: view.targetId, states: counts, ...planJson(plan) });
}
