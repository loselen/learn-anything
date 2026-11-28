// Argument access, lookups and read models shared by the commands. No domain rules here.
import {
  awaitingTransfer,
  daysBetween,
  due,
  goalSubgraph,
  needsRecheck,
  type DueItem,
  type Edge,
  type Evidence,
  type Goal,
  type Mastery,
  type PlanContext,
  type Source,
  type Store,
  type Subgraph,
  type Topic,
  type TopicId,
  type TopicState,
} from "@learn-anything/core";
import { CliError } from "./output.ts";

// --- Arguments ---

export interface Args {
  positionals: string[];
  values: Record<string, string | boolean | string[] | undefined>;
}

export function opt(args: Args, name: string): string | undefined {
  const value = args.values[name];
  return typeof value === "string" ? value : undefined;
}

export function req(args: Args, name: string): string {
  const value = opt(args, name);
  if (value === undefined || value.trim() === "") throw new CliError(`missing --${name}`);
  return value;
}

export function many(args: Args, name: string): string[] {
  const value = args.values[name];
  return Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
}

export function flag(args: Args, name: string): boolean {
  return args.values[name] === true;
}

export function pos(args: Args, index: number, name: string): string {
  const value = args.positionals[index];
  if (value === undefined || value === "") throw new CliError(`missing <${name}>`);
  return value;
}

export function oneOf<T extends string>(name: string, value: string, allowed: readonly T[]): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new CliError(`--${name} must be one of ${allowed.join("|")}, got '${value}'`);
  }
  return value as T;
}

export function int(name: string, value: string, min: number): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min) throw new CliError(`--${name} must be an integer ≥ ${min}, got '${value}'`);
  return n;
}

// --- Ids ---

/** Short kebab-case slug: up to 40 characters, cut at a word boundary. */
export function slugify(text: string, fallback: string): string {
  const words = text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  let slug = "";
  for (const word of words) {
    const next = slug === "" ? word : `${slug}-${word}`;
    if (next.length > 40 && slug !== "") break;
    slug = next.slice(0, 40);
  }
  return slug === "" ? fallback : slug;
}

/** Slug from `text`, made unique with -2, -3, … */
export function uniqueId(text: string, fallback: string, exists: (id: string) => boolean): string {
  const base = slugify(text, fallback);
  let id = base;
  for (let n = 2; exists(id); n++) id = `${base}-${n}`;
  return id;
}

// --- Lookups ---

export function getTopic(store: Store, id: TopicId): Topic {
  const topic = store.getTopic(id);
  if (topic === null) throw new CliError(`no topic '${id}' (find ids with: learn topic find <text>)`);
  return topic;
}

/** A topic that has not been merged away. */
export function getActiveTopic(store: Store, id: TopicId): Topic {
  const topic = getTopic(store, id);
  if (topic.mergedInto !== null) throw new CliError(`topic '${id}' was merged into '${topic.mergedInto}'; use that id`);
  return topic;
}

export function getGoal(store: Store, id: string): Goal {
  const goal = store.getGoal(id);
  if (goal === null) throw new CliError(`no goal '${id}' (list them with: learn goal list)`);
  return goal;
}

export function getSource(store: Store, id: string): Source {
  const source = store.getSource(id);
  if (source === null) throw new CliError(`no source '${id}'`);
  return source;
}

/** Follows merges, so goals and links that named a merged topic reach the kept one. */
export function resolveTopicId(store: Store, id: TopicId): TopicId {
  const seen = new Set<TopicId>();
  let current = id;
  for (let topic = store.getTopic(current); topic?.mergedInto != null && !seen.has(current); topic = store.getTopic(current)) {
    seen.add(current);
    current = topic.mergedInto;
  }
  return current;
}

// --- Read models ---

export function masteryMap(store: Store, ids?: readonly TopicId[]): Map<TopicId, Mastery> {
  return new Map(store.listMastery(ids).map((m) => [m.topicId, m]));
}

export const stateOf = (masteries: ReadonlyMap<TopicId, Mastery>, id: TopicId): TopicState =>
  masteries.get(id)?.state ?? "unknown";

export interface GoalView {
  goal: Goal;
  /** The goal's target after following merges. */
  targetId: TopicId;
  edges: Edge[];
  subgraph: Subgraph<Edge>;
  masteries: Map<TopicId, Mastery>;
  stageCounts: Map<TopicId, number>;
  /** Evidence of the topics awaiting transfer (the only history planning needs). */
  history: Map<TopicId, Evidence[]>;
}

export function goalView(store: Store, goal: Goal, edges: Edge[] = store.listAllEdges()): GoalView {
  const targetId = resolveTopicId(store, goal.targetId);
  const subgraph = goalSubgraph(edges, targetId);
  const masteries = masteryMap(store, [...subgraph.nodes]);
  const stageCounts = new Map(store.listTopics([...subgraph.nodes]).map((t) => [t.id, t.stages.length]));
  const history = new Map<TopicId, Evidence[]>();
  for (const [id, count] of stageCounts) {
    if (awaitingTransfer(masteries.get(id), count)) history.set(id, store.listEvidence(id));
  }
  return { goal, targetId, edges, subgraph, masteries, stageCounts, history };
}

export const planContext = (view: GoalView, now: Date): PlanContext => ({
  stageCounts: view.stageCounts,
  history: view.history,
  now,
});

export function masteredCount(view: GoalView): number {
  return [...view.subgraph.nodes].filter((id) => stateOf(view.masteries, id) === "mastered").length;
}

/** Due reviews over every unmerged topic. */
export function dueList(store: Store, now: Date): DueItem[] {
  const merged = new Set(store.listAllTopics().filter((t) => t.mergedInto !== null).map((t) => t.id));
  return due(store.listMastery().filter((m) => !merged.has(m.topicId)), now);
}

/** Days since the latest evidence row; 0 when there is none. */
export function daysSinceLastActivity(store: Store, now: Date): number {
  const last = store.listAllEvidence().at(-1);
  return last === undefined ? 0 : Math.max(0, daysBetween(last.at, now));
}

export function recheck(store: Store, dueCount: number, now: Date): boolean {
  return needsRecheck(dueCount, daysSinceLastActivity(store, now));
}

/** "n/total" for the next stage, "transfer" once every stage is passed, "done" when mastered. */
export function stageLabel(mastery: Mastery | undefined, stageCount: number): string {
  if (mastery?.state === "mastered") return "done";
  const current = mastery?.currentStage ?? 0;
  return current >= stageCount ? "transfer" : `${current + 1}/${stageCount}`;
}

export const daysAgo = (then: Date, now: Date) => `${Math.max(0, Math.floor(daysBetween(then, now)))}d`;

export const day = (d: Date) => d.toISOString().slice(0, 10);
