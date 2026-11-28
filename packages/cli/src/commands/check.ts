// check start | next | infer | end — one check spans several calls, so it is persisted between them.
import {
  applyProbe,
  buildRoadmap,
  checkCandidates,
  nextProbe,
  progressLabel,
  shouldSkipCheck,
  shouldStop,
  type CheckSession,
  type CheckState,
  type Score,
  type SelfRating,
  type Store,
  type TopicState,
} from "@learn-anything/core";
import { CliError, line, output, type Output } from "./output.ts";
import { getGoal, getTopic, goalView, oneOf, opt, pos, req, stateOf, type Args, type GoalView } from "./shared.ts";

const RATINGS = ["low", "mid", "high"] as const;
const SCORES: readonly Score[] = ["full", "partial", "misconception", "unsure"];

function openSession(store: Store, goalId: string): CheckSession {
  const session = store.openCheck(goalId);
  if (session === null) throw new CliError(`no check in progress for goal '${goalId}' (start one with: learn check start ${goalId})`);
  return session;
}

const checkState = (view: GoalView, session: CheckSession): CheckState => ({
  subgraph: view.subgraph,
  masteries: view.masteries,
  probes: session.probes,
  selfRating: session.selfRating,
});

export function checkStart(store: Store, args: Args, now: Date): Output {
  const goal = getGoal(store, pos(args, 0, "goalId"));
  const selfText = opt(args, "self");
  const selfRating: SelfRating = selfText === undefined ? null : oneOf("self", selfText, RATINGS);
  if (store.openCheck(goal.id) !== null) {
    throw new CliError(
      `a check is already in progress for goal '${goal.id}' (continue: learn check next ${goal.id}; or: learn check end ${goal.id} --reason skipped)`,
    );
  }
  store.touchGoal(goal.id, now);
  const topics = goalView(store, goal).subgraph.nodes.size;
  if (shouldSkipCheck(topics)) {
    return output([line("", { skip: true, topics })], { skip: true, topics });
  }
  store.saveCheck({ goalId: goal.id, startedAt: now, selfRating, probes: [], endedAt: null, stopReason: null });
  return output([line("check started", { goal: goal.id, topics })], { skip: false, topics, goalId: goal.id });
}

export function checkNext(store: Store, args: Args): Output {
  const goal = getGoal(store, pos(args, 0, "goalId"));
  const session = openSession(store, goal.id);
  const state = checkState(goalView(store, goal), session);
  const decision = shouldStop(state);
  const topicId = decision.stop ? null : nextProbe(state);
  if (topicId === null) {
    const reason = decision.reason ?? "boundary-found";
    return output([line("", { stop: reason })], { stop: reason, probe: null });
  }
  const topic = getTopic(store, topicId);
  const progress = progressLabel(session.probes.length + 1);
  return output(
    [line("probe", { id: topic.id, title: topic.title, can_do: topic.canDo, progress })],
    { stop: null, probe: { topicId: topic.id, title: topic.title, canDo: topic.canDo, progress } },
  );
}

export function checkInfer(store: Store, args: Args, now: Date): Output {
  const goal = getGoal(store, pos(args, 0, "goalId"));
  const topicId = pos(args, 1, "topicId");
  const score = oneOf("score", req(args, "score"), SCORES);
  return store.transaction(() => {
    const session = openSession(store, goal.id);
    const view = goalView(store, goal);
    const state = checkState(view, session);
    const before = shouldStop(state);
    if (before.stop) {
      throw new CliError(`check already stopped (${before.reason}); end it with: learn check end ${goal.id}`);
    }
    if (!view.subgraph.nodes.has(topicId)) throw new CliError(`topic '${topicId}' is not part of goal '${goal.id}'`);
    if (session.probes.some((p) => p.topicId === topicId)) {
      throw new CliError(`topic '${topicId}' was already probed in this check`);
    }
    if (!checkCandidates(state).includes(topicId)) {
      throw new CliError(
        `topic '${topicId}' is already ${stateOf(view.masteries, topicId)}; probe the topic from: learn check next ${goal.id}`,
      );
    }

    const result = applyProbe(state, topicId, score, now);
    const inferred: { id: string; state: TopicState }[] = [];
    for (const id of buildRoadmap(view.subgraph)) {
      const updated = result.state.masteries.get(id);
      if (updated === undefined || updated.state === stateOf(view.masteries, id)) continue;
      store.upsertMastery(updated);
      inferred.push({ id, state: updated.state });
    }
    store.appendEvidence(result.evidence);
    store.saveCheck({ ...session, probes: [...result.state.probes] });
    store.touchGoal(goal.id, now);

    const after = shouldStop(result.state);
    const lines = inferred.map((i) => line("inferred", i));
    lines.push(line("", { stop: after.reason ?? "no" }));
    return output(lines, { topicId, score, inferred, stop: after.reason });
  });
}

export function checkEnd(store: Store, args: Args, now: Date): Output {
  const goal = getGoal(store, pos(args, 0, "goalId"));
  const reasonText = opt(args, "reason");
  const early = reasonText === undefined ? null : oneOf("reason", reasonText, ["skipped"] as const);
  const session = openSession(store, goal.id);
  const view = goalView(store, goal);
  const decision = shouldStop(checkState(view, session));
  const reason = early ?? decision.reason;
  if (reason === null) {
    throw new CliError(`the check is not finished; to end it early pass --reason skipped`);
  }
  store.transaction(() => {
    store.saveCheck({ ...session, endedAt: now, stopReason: reason });
    store.touchGoal(goal.id, now);
  });
  const order = buildRoadmap(view.subgraph);
  const inState = (...states: TopicState[]) => order.filter((id) => states.includes(stateOf(view.masteries, id)));
  const known = inState("mastered", "inferred-known");
  const unknown = inState("inferred-unknown");
  const list = (ids: string[]) => (ids.length === 0 ? null : ids.join(","));
  return output(
    [
      line("check ended", { goal: goal.id, reason, probes: session.probes.length }),
      line("", { known: list(known) }),
      line("", { unknown: list(unknown) }),
    ],
    { goalId: goal.id, reason, probes: session.probes, known, unknown },
  );
}
