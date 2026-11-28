// evidence add, next, due, roadmap
import {
  applyEvidence,
  buildRoadmap,
  CONFIRMABLE_STATES,
  diffRoadmap,
  effectiveScore,
  frontier,
  implicitCredit,
  MAX_MISSES,
  newMastery,
  pickRecheck,
  pickReview,
  type ActivityKind,
  type DueItem,
  type Evidence,
  type Score,
  type Store,
} from "@learn-anything/core";
import { nextStep } from "./goal.ts";
import { CliError, line, output, type Output } from "./output.ts";
import {
  dueList,
  flag,
  getActiveTopic,
  getGoal,
  getSource,
  getTopic,
  goalView,
  int,
  masteryMap,
  oneOf,
  opt,
  pos,
  recheck,
  req,
  stageLabel,
  stateOf,
  type Args,
} from "./shared.ts";

const SCORES: readonly Score[] = ["full", "partial", "misconception", "unsure"];
const KINDS: readonly ActivityKind[] = ["stage", "transfer", "confirm"];
const DIRECT_SOURCES = ["lesson", "review"] as const;

export function evidenceAdd(store: Store, args: Args, now: Date): Output {
  const topicId = pos(args, 0, "topicId");
  const score = oneOf("score", req(args, "score"), SCORES);
  const kind = oneOf("kind", req(args, "kind"), KINDS);
  const source = oneOf("source", req(args, "source"), DIRECT_SOURCES);
  const hintsText = opt(args, "hints");
  const hintsUsed = hintsText === undefined ? 0 : int("hints", hintsText, 0);
  const note = opt(args, "note") ?? "";
  const goalId = opt(args, "goal");

  return store.transaction(() => {
    const topic = getActiveTopic(store, topicId);
    if (goalId !== undefined) getGoal(store, goalId);
    const before = store.getMastery(topic.id) ?? newMastery(topic.id);
    if (kind === "confirm" && !CONFIRMABLE_STATES.includes(before.state)) {
      throw new CliError(
        `--kind confirm is only for unverified topics (${CONFIRMABLE_STATES.join("|")}); '${topic.id}' is ${before.state}`,
      );
    }
    const history = store.listEvidence(topic.id);
    const evidence: Evidence = {
      topicId: topic.id,
      at: now,
      source,
      kind,
      stage: kind === "stage" && before.state !== "mastered" ? before.currentStage : null,
      score,
      hintsUsed,
      note,
    };
    store.appendEvidence(evidence);
    const { mastery, flags } = applyEvidence(before, evidence, now, { stageCount: topic.stages.length, history });
    store.upsertMastery(mastery);

    const credited: string[] = [];
    if (effectiveScore(evidence) === "full") {
      const credit = implicitCredit(store.listAllEdges(), masteryMap(store), topic.id, now);
      for (const m of credit.masteries) store.upsertMastery(m);
      for (const e of credit.evidence) store.appendEvidence(e);
      credited.push(...credit.masteries.map((m) => m.topicId));
    }
    if (goalId !== undefined) store.touchGoal(goalId, now);

    const becameMastered = before.state !== "mastered" && mastery.state === "mastered";
    const stage = stageLabel(mastery, topic.stages.length);
    const lines = [line("topic", { id: topic.id, state: mastery.state, stage })];
    if (becameMastered) lines.push(line("", { mastered: true }));
    let prereqs: { id: string; state: string; edge: string }[] = [];
    if (flags.prereqsToCheck) {
      const edges = store.listEdgesFor([topic.id]);
      const states = masteryMap(store, edges.map((e) => e.prereqId));
      prereqs = edges
        .map((e) => ({ id: e.prereqId, state: stateOf(states, e.prereqId), edge: e.evidence?.sourceId ?? "inferred" }))
        .filter((p) => p.state !== "mastered" || p.edge === "inferred");
      lines.push(line("", { prereqs_to_check: true }));
      for (const p of prereqs) lines.push(line("prereq", p));
    }
    for (const id of credited) lines.push(line("credited", { id }));
    return output(lines, {
      topicId: topic.id,
      state: mastery.state,
      stage,
      mastered: becameMastered,
      prereqsToCheck: flags.prereqsToCheck,
      prereqs,
      credited,
    });
  });
}

function reviewLine(store: Store, item: DueItem): string {
  return line("review", { id: item.topicId, title: getTopic(store, item.topicId).title, retrievability: item.retrievability.toFixed(2) });
}

export function nextCmd(store: Store, args: Args, now: Date): Output {
  const goal = getGoal(store, pos(args, 0, "goalId"));
  const view = goalView(store, goal);
  const dueItems = dueList(store, now);
  const needsRecheck = recheck(store, dueItems.length, now);
  // After a long gap or with many topics due, a short re-check (a batch of reviews) replaces the single review.
  const recheckItems = needsRecheck ? pickRecheck(dueItems, view.subgraph) : [];
  const review = needsRecheck ? null : pickReview(dueItems, view.subgraph, frontier(view.subgraph, view.masteries, view.stageCounts));
  const { step, waiting } = nextStep(store, view, now);
  const transferPending = waiting.map((p) => ({ topicId: p.topicId, readyOn: p.readyOn }));

  const lines: string[] = [];
  if (needsRecheck) lines.push(line("", { recheck: true }));
  for (const d of recheckItems) {
    lines.push(line("recheck", { id: d.topicId, title: getTopic(store, d.topicId).title, r: d.retrievability.toFixed(2) }));
  }
  if (recheckItems.length > 0) lines.push(line("", { recheck_stop_after_misses: MAX_MISSES }));
  if (review !== null) lines.push(reviewLine(store, review));
  for (const p of transferPending) lines.push(line("transfer_pending", { id: p.topicId, ready: p.readyOn }));
  const recheckJson = needsRecheck ? { topics: recheckItems, stopAfterMisses: MAX_MISSES } : null;
  if (step === null) {
    const complete = transferPending.length === 0;
    if (complete) lines.push(line("goal complete", { id: goal.id }));
    return output(lines, { goalId: goal.id, recheck: recheckJson, review, transferPending, complete, next: null });
  }

  const { topic, label } = step;
  const stageText = label === "transfer" ? null : (topic.stages[step.stage] ?? null);
  const prereqIds = view.edges.filter((e) => e.topicId === topic.id).map((e) => e.prereqId);
  const confirm = getTopicsInState(store, prereqIds, view.masteries, "inferred-known");
  const sources = store.listTopicSources(topic.id).map((l) => {
    const s = getSource(store, l.sourceId);
    return { id: s.id, role: l.role, title: s.title, url: s.url, locator: l.locator ?? s.locator };
  });

  lines.push(line("next", { topic: topic.id, title: topic.title, stage: label }));
  lines.push(line("", { can_do: topic.canDo }));
  if (stageText !== null) lines.push(line("", { stage_text: stageText }));
  for (const c of confirm) lines.push(line("confirm", { id: c.id, title: c.title, state: "inferred-known" }));
  for (const s of sources) lines.push(line("source", { ...s, locator: s.locator ?? undefined }));
  return output(lines, {
    goalId: goal.id,
    recheck: recheckJson,
    review,
    transferPending,
    complete: false,
    next: { topicId: topic.id, title: topic.title, canDo: topic.canDo, stage: label, stageText, confirm, sources },
  });
}

function getTopicsInState(
  store: Store,
  ids: readonly string[],
  masteries: ReturnType<typeof masteryMap>,
  state: string,
) {
  return store
    .listTopics(ids.filter((id) => stateOf(masteries, id) === state))
    .map((t) => ({ id: t.id, title: t.title }));
}

export function dueCmd(store: Store, args: Args, now: Date): Output {
  const goalId = opt(args, "goal");
  const goal = goalId === undefined ? null : getGoal(store, goalId);
  const items = dueList(store, now);
  const titles = new Map(store.listTopics(items.map((d) => d.topicId)).map((t) => [t.id, t.title]));
  const lines = [line("", { due: items.length })];
  for (const d of items) {
    lines.push(line("topic", { id: d.topicId, title: titles.get(d.topicId) ?? d.topicId, retrievability: d.retrievability.toFixed(2) }));
  }
  let review: DueItem | null = null;
  if (goal !== null) {
    const view = goalView(store, goal);
    review = pickReview(items, view.subgraph, frontier(view.subgraph, view.masteries, view.stageCounts));
    if (review !== null) lines.push(reviewLine(store, review));
  }
  return output(lines, { due: items, review });
}

export function roadmapCmd(store: Store, args: Args, now: Date): Output {
  const goal = getGoal(store, pos(args, 0, "goalId"));
  const save = flag(args, "save");
  const reason = save ? req(args, "reason") : null;
  const view = goalView(store, goal);
  const order = buildRoadmap(view.subgraph);
  const topics = store.listTopics(order);
  const items = topics.map((t, i) => ({ n: i + 1, id: t.id, state: stateOf(view.masteries, t.id), title: t.title }));
  const lines = items.map((t) => line(String(t.n), { id: t.id, state: t.state, title: t.title }));
  if (reason === null) return output(lines, { goalId: goal.id, topics: items });

  return store.transaction(() => {
    const previous = store.latestRoadmap(goal.id);
    const version = (previous?.version ?? 0) + 1;
    store.addRoadmap({ goalId: goal.id, version, topicIds: order, reason, at: now });
    lines.push(line("saved", { version, reason }));
    const diff = previous === null ? null : diffRoadmap(previous.topicIds, order);
    if (diff !== null) {
      for (const id of diff.added) lines.push(line("added", { id }));
      for (const id of diff.removed) lines.push(line("removed", { id }));
      for (const m of diff.moved) lines.push(line("moved", { id: m.topicId, from: m.from + 1, to: m.to + 1 }));
      if (diff.added.length + diff.removed.length + diff.moved.length === 0) lines.push(line("", { changes: "none" }));
    }
    return output(lines, { goalId: goal.id, topics: items, saved: { version, reason }, diff });
  });
}
