// profile set | show, export, import
import { readFileSync, writeFileSync } from "node:fs";
import type {
  CheckSession,
  Edge,
  Evidence,
  Goal,
  Mastery,
  Profile,
  RoadmapSnapshot,
  Source,
  Store,
  Topic,
  TopicSourceLink,
} from "@learn-anything/core";
import { CliError, line, output, type Output } from "./output.ts";
import { opt, pos, type Args } from "./shared.ts";

export function profileSet(store: Store, args: Args): Output {
  const language = opt(args, "language");
  if (language === undefined) throw new CliError(`missing --language (a language code; "" clears it)`);
  const profile: Profile = { language: language.trim() === "" ? null : language.trim() };
  store.setProfile(profile);
  return output([line("", { language: profile.language })], profile);
}

export function profileShow(store: Store): Output {
  const profile = store.getProfile();
  return output([line("", { language: profile.language })], profile);
}

/** The full export format. Dates are ISO-8601 strings in the file. */
export interface Dump {
  format: "learn";
  version: 1;
  profile: Profile;
  topics: Topic[];
  sources: Source[];
  edges: Edge[];
  goals: Goal[];
  links: TopicSourceLink[];
  mastery: Mastery[];
  evidence: Evidence[];
  roadmaps: RoadmapSnapshot[];
  checks: CheckSession[];
}

function dump(store: Store): Dump {
  return {
    format: "learn",
    version: 1,
    profile: store.getProfile(),
    topics: store.listAllTopics(),
    sources: store.listSources(),
    edges: store.listAllEdges(),
    goals: store.listGoals().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    links: store.listAllTopicSources(),
    mastery: store.listMastery(),
    evidence: store.listAllEvidence(),
    roadmaps: store.listRoadmaps(),
    checks: store.listChecks(),
  };
}

export function exportCmd(store: Store, args: Args): Output {
  const data = dump(store);
  const text = JSON.stringify(data, null, 2);
  const out = opt(args, "out");
  if (out === undefined) return output([text], data);
  try {
    writeFileSync(out, `${text}\n`);
  } catch (error) {
    throw new CliError(`cannot write ${out}: ${(error as Error).message}`);
  }
  return output([line("exported", { to: out })], { out });
}

const DATE_KEYS = new Set(["createdAt", "lastTouchedAt", "accessedAt", "lastReview", "at", "startedAt", "endedAt"]);
const LISTS = ["topics", "sources", "edges", "goals", "links", "mastery", "evidence", "roadmaps", "checks"] as const;

function parseDump(text: string, file: string): Dump {
  let data: unknown;
  try {
    data = JSON.parse(text, (key, value: unknown) => (DATE_KEYS.has(key) && typeof value === "string" ? new Date(value) : value));
  } catch {
    throw new CliError(`${file} is not a learn export (invalid JSON)`);
  }
  const d = data as Partial<Dump> | null;
  if (d === null || typeof d !== "object" || d.format !== "learn" || !LISTS.every((k) => Array.isArray(d[k])) || d.profile === undefined) {
    throw new CliError(`${file} is not a learn export`);
  }
  if (d.version !== 1) throw new CliError(`${file} has export version ${String(d.version)}; this learn reads version 1`);
  return d as Dump;
}

export function importCmd(store: Store, args: Args): Output {
  const file = pos(args, 0, "file");
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    throw new CliError(`cannot read ${file}: ${(error as Error).message}`);
  }
  const data = parseDump(text, file);
  if (store.listAllTopics().length > 0 || store.listGoals().length > 0 || store.listSources().length > 0) {
    throw new CliError("import works only into an empty database; this one already has topics, goals or sources");
  }
  store.transaction(() => {
    // Topics first without merge pointers, so a topic can point at one imported after it.
    for (const t of data.topics) store.addTopic({ ...t, mergedInto: null });
    for (const t of data.topics) if (t.mergedInto !== null) store.updateTopic(t);
    for (const s of data.sources) store.addSource(s);
    for (const e of data.edges) store.addEdge(e);
    for (const g of data.goals) store.addGoal(g);
    for (const l of data.links) store.linkTopicSource(l);
    for (const m of data.mastery) store.upsertMastery(m);
    for (const e of data.evidence) store.appendEvidence(e);
    for (const r of data.roadmaps) store.addRoadmap(r);
    for (const c of data.checks) store.saveCheck(c);
    store.setProfile(data.profile);
  });
  const counts = Object.fromEntries(LISTS.map((k) => [k, data[k].length]));
  const order = ["topics", "edges", "goals", "sources", "links", "mastery", "evidence", "roadmaps", "checks"] as const;
  return output([line("imported", Object.fromEntries(order.map((k) => [k, counts[k]])))], counts);
}
