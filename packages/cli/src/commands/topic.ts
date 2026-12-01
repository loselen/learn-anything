// topic add | find | show | split | merge
import { dueAt, retrievabilityAt, wouldCreateCycle, type Edge, type Store, type Topic } from "@learn-anything/core";
import { edgeVerified } from "../quote.ts";
import { CliError, line, output, type Output } from "./output.ts";
import {
  day,
  getActiveTopic,
  getTopic,
  int,
  many,
  masteryMap,
  pos,
  req,
  stageLabel,
  stateOf,
  uniqueId,
  type Args,
} from "./shared.ts";

function stages(args: Args, name: string): string[] {
  const list = many(args, name);
  if (list.length < 2 || list.length > 3 || list.some((s) => s.trim() === "")) {
    throw new CliError(`give 2–3 --${name} values (stages of increasing difficulty), got ${list.length}`);
  }
  return list;
}

function newTopic(store: Store, fields: Omit<Topic, "id" | "createdAt" | "mergedInto">, now: Date): Topic {
  const id = uniqueId(fields.title, "topic", (x) => store.getTopic(x) !== null);
  const topic: Topic = { id, ...fields, createdAt: now, mergedInto: null };
  store.addTopic(topic);
  return topic;
}

export function topicAdd(store: Store, args: Args, now: Date): Output {
  const topic = newTopic(
    store,
    { title: req(args, "title"), canDo: req(args, "can-do"), subject: req(args, "subject"), stages: stages(args, "stage") },
    now,
  );
  return output([line("", { id: topic.id })], { id: topic.id });
}

export function topicFind(store: Store, args: Args): Output {
  const text = args.positionals.join(" ");
  if (text.trim() === "") throw new CliError("missing <text>");
  const found = store.findTopicCandidates(text, 5);
  const masteries = masteryMap(store, found.map((t) => t.id));
  const items = found.map((t) => ({ id: t.id, title: t.title, canDo: t.canDo, state: stateOf(masteries, t.id) }));
  const lines = items.map((t) => line("topic", { id: t.id, title: t.title, can_do: t.canDo, state: t.state }));
  return output(lines.length === 0 ? ["no matches"] : lines, items);
}

export function topicShow(store: Store, args: Args, now: Date): Output {
  const topic = getTopic(store, pos(args, 0, "topicId"));
  const mastery = store.getMastery(topic.id) ?? undefined;
  const state = mastery?.state ?? "unknown";
  const stage = stageLabel(mastery, topic.stages.length);
  const current = mastery?.currentStage ?? 0;
  const stageText = state !== "mastered" ? topic.stages[current] : undefined;

  const edges = store.listAllEdges();
  const prereqEdges = edges.filter((e) => e.topicId === topic.id);
  const dependentIds = edges.filter((e) => e.prereqId === topic.id).map((e) => e.topicId);
  const masteries = masteryMap(store, [...prereqEdges.map((e) => e.prereqId), ...dependentIds]);
  const prereqs = prereqEdges.map((e) => ({
    id: e.prereqId,
    state: stateOf(masteries, e.prereqId),
    edge: e.evidence?.sourceId ?? "inferred",
    unverified: e.evidence !== null && !edgeVerified(store, e),
  }));
  const dependents = dependentIds.map((id) => ({ id, state: stateOf(masteries, id) }));
  const sources = store.listTopicSources(topic.id);
  const evidence = store.listEvidence(topic.id).slice(-5);
  const r = mastery === undefined ? null : retrievabilityAt(mastery, now);
  const dueDate = mastery === undefined ? null : dueAt(mastery);
  const memory =
    state === "mastered" && mastery?.stability != null
      ? { stability: mastery.stability, retrievability: r, due: dueDate }
      : null;

  const lines = [
    line("topic", { id: topic.id, title: topic.title, subject: topic.subject, state, stage }),
    line("", { can_do: topic.canDo }),
  ];
  if (topic.mergedInto !== null) lines.push(line("", { merged_into: topic.mergedInto }));
  if (stageText !== undefined) lines.push(line("", { stage_text: stageText }));
  if (memory !== null) {
    lines.push(
      line("memory", {
        stability: memory.stability.toFixed(2),
        retrievability: memory.retrievability?.toFixed(2) ?? null,
        due: memory.due === null ? null : day(memory.due),
      }),
    );
  }
  for (const { unverified, ...p } of prereqs) lines.push(line("prereq", p) + (unverified ? " unverified" : ""));
  for (const d of dependents) lines.push(line("dependent", d));
  for (const s of sources) lines.push(line("source", { id: s.sourceId, role: s.role, locator: s.locator ?? undefined }));
  for (const e of evidence) {
    lines.push(
      line("evidence", {
        at: day(e.at),
        source: e.source,
        kind: e.kind,
        stage: e.stage === null ? null : e.stage + 1,
        score: e.score,
        hints: e.hintsUsed,
        note: e.note === "" ? undefined : e.note,
      }),
    );
  }
  return output(lines, { ...topic, state, stage, stageText: stageText ?? null, memory, prereqs, dependents, sources, evidence });
}

export function topicSplit(store: Store, args: Args, now: Date): Output {
  return store.transaction(() => {
    const original = getActiveTopic(store, pos(args, 0, "topicId"));
    const count = original.stages.length;
    if (count < 2) throw new CliError(`topic '${original.id}' has only one stage left; nothing to split`);
    const index = int("stage", req(args, "stage"), 1);
    if (index > count) throw new CliError(`--stage must be 1–${count} for topic '${original.id}', got ${index}`);
    const removed = index - 1;
    const promoted = newTopic(
      store,
      { title: req(args, "title"), canDo: req(args, "can-do"), subject: original.subject, stages: stages(args, "stage-text") },
      now,
    );
    const remaining = original.stages.filter((_, i) => i !== removed);
    store.updateTopic({ ...original, stages: remaining });
    const mastery = store.getMastery(original.id);
    if (mastery !== null && removed < mastery.currentStage) {
      // A stage the learner already passed moved out: keep their place among the remaining stages.
      store.upsertMastery({ ...mastery, currentStage: mastery.currentStage - 1 });
    }
    store.addEdge({ topicId: original.id, prereqId: promoted.id, evidence: null, encompass: 0 });
    const updated = store.getMastery(original.id) ?? undefined;
    const stage = stageLabel(updated, remaining.length);
    return output(
      [line("", { id: promoted.id }), line("topic", { id: original.id, stages: remaining.length, stage })],
      { id: promoted.id, original: { id: original.id, stages: remaining, stage } },
    );
  });
}

type SkipReason = "duplicate" | "self" | "cycle";

export function topicMerge(store: Store, args: Args): Output {
  return store.transaction(() => {
    const keep = getActiveTopic(store, pos(args, 0, "keepId"));
    const drop = getActiveTopic(store, pos(args, 1, "dropId"));
    if (keep.id === drop.id) throw new CliError("cannot merge a topic into itself");

    const all = store.listAllEdges();
    const touching = all.filter((e) => e.topicId === drop.id || e.prereqId === drop.id);
    for (const e of touching) store.removeEdge(e.topicId, e.prereqId);

    const repointed: Edge[] = [];
    const skipped: { topicId: string; prereqId: string; reason: SkipReason }[] = [];
    for (const e of touching) {
      const moved: Edge = {
        ...e,
        topicId: e.topicId === drop.id ? keep.id : e.topicId,
        prereqId: e.prereqId === drop.id ? keep.id : e.prereqId,
      };
      const current = store.listAllEdges();
      const reason: SkipReason | null =
        moved.topicId === moved.prereqId
          ? "self"
          : current.some((x) => x.topicId === moved.topicId && x.prereqId === moved.prereqId)
            ? "duplicate"
            : wouldCreateCycle(current, moved.topicId, moved.prereqId)
              ? "cycle"
              : null;
      if (reason === null) {
        store.addEdge(moved);
        repointed.push(moved);
      } else {
        skipped.push({ topicId: moved.topicId, prereqId: moved.prereqId, reason });
      }
    }

    const keepLinks = store.listTopicSources(keep.id);
    const links = store.listTopicSources(drop.id);
    const movedLinks = links.filter(
      (l, i) =>
        !keepLinks.some((k) => k.sourceId === l.sourceId && k.role === l.role) &&
        links.findIndex((x) => x.sourceId === l.sourceId && x.role === l.role) === i,
    );
    for (const l of links) store.unlinkTopicSource(drop.id, l.sourceId, l.role);
    for (const l of movedLinks) store.linkTopicSource({ ...l, topicId: keep.id });

    const keepMastery = store.getMastery(keep.id);
    const dropMastery = store.getMastery(drop.id);
    const masteryCopied = dropMastery !== null && (keepMastery === null || keepMastery.state === "unknown");
    if (masteryCopied) store.upsertMastery({ ...dropMastery, topicId: keep.id });

    store.updateTopic({ ...drop, mergedInto: keep.id });

    const lines = [line("merged", { drop: drop.id, into: keep.id })];
    for (const e of repointed) lines.push(line("edge", { topic: e.topicId, prereq: e.prereqId }));
    for (const s of skipped) lines.push(line("skipped", { topic: s.topicId, prereq: s.prereqId, reason: s.reason }));
    for (const l of movedLinks) lines.push(line("link", { source: l.sourceId, role: l.role }));
    if (masteryCopied) lines.push(line("mastery", { from: drop.id, state: dropMastery.state }));
    return output(lines, {
      masteryCopied,
      drop: drop.id,
      into: keep.id,
      edges: repointed.map((e) => ({ topicId: e.topicId, prereqId: e.prereqId })),
      skipped,
      links: movedLinks.map((l) => ({ sourceId: l.sourceId, role: l.role })),
    });
  });
}
