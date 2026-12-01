// Storage interface. Implemented by SQLite in the CLI and by the web backend later.
// The API is synchronous because bun:sqlite is synchronous.
import type { CheckSession } from "./check.ts";
import { wouldCreateCycle } from "./graph.ts";
import type {
  Edge,
  Evidence,
  Goal,
  GoalId,
  Mastery,
  Profile,
  RoadmapSnapshot,
  Source,
  SourceId,
  Topic,
  TopicId,
  TopicSourceLink,
  TopicSourceRole,
} from "./types.ts";

export interface Store {
  /** Run `fn` atomically; every change is rolled back if it throws. */
  transaction<T>(fn: () => T): T;

  /** Throws if the id exists. */
  addTopic(topic: Topic): void;
  getTopic(id: TopicId): Topic | null;
  /** Throws if the topic does not exist. */
  updateTopic(topic: Topic): void;
  /** Unmerged topics whose can-do statement or title share words with `text`, best match first. */
  findTopicCandidates(text: string, limit?: number): Topic[];
  /** Topics with the given ids, in the given order; missing ids are skipped. */
  listTopics(ids: readonly TopicId[]): Topic[];
  /** Every topic, merged ones included, ordered by id. */
  listAllTopics(): Topic[];

  /** Inserts or replaces the edge. Throws if it would create a cycle. */
  addEdge(edge: Edge): void;
  /** Returns false if there was no such edge. */
  removeEdge(topicId: TopicId, prereqId: TopicId): boolean;
  /** Edges whose dependent (`topicId`) is one of `ids`. */
  listEdgesFor(ids: readonly TopicId[]): Edge[];
  listAllEdges(): Edge[];

  addGoal(goal: Goal): void;
  getGoal(id: GoalId): Goal | null;
  /** Most recently touched first. */
  listGoals(): Goal[];
  touchGoal(id: GoalId, at: Date): void;

  addSource(source: Source): void;
  /** Replaces every field of the source with `source.id`. Throws if there is none. */
  updateSource(source: Source): void;
  getSource(id: SourceId): Source | null;
  /** Ordered by id. */
  listSources(): Source[];
  linkTopicSource(link: TopicSourceLink): void;
  /** Removes every link of `topicId` to `sourceId` with `role`; false if there was none. */
  unlinkTopicSource(topicId: TopicId, sourceId: SourceId, role: TopicSourceRole): boolean;
  /** In the order they were added. */
  listTopicSources(topicId: TopicId): TopicSourceLink[];
  /** Every link, in the order they were added. */
  listAllTopicSources(): TopicSourceLink[];

  getMastery(topicId: TopicId): Mastery | null;
  upsertMastery(mastery: Mastery): void;
  /** All mastery rows, or only those for `ids`. */
  listMastery(ids?: readonly TopicId[]): Mastery[];

  appendEvidence(evidence: Evidence): void;
  /** Oldest first. */
  listEvidence(topicId: TopicId): Evidence[];
  /** Every evidence row, oldest first; equal times in the order they were appended. */
  listAllEvidence(): Evidence[];

  latestRoadmap(goalId: GoalId): RoadmapSnapshot | null;
  /** Throws if the goal already has a snapshot with this version. */
  addRoadmap(snapshot: RoadmapSnapshot): void;
  /** Every snapshot, by goal id, then version. */
  listRoadmaps(): RoadmapSnapshot[];

  /** Inserts the check, or replaces the one with the same goal and start time. */
  saveCheck(check: CheckSession): void;
  /** The most recently started check of the goal that has not ended, if any. */
  openCheck(goalId: GoalId): CheckSession | null;
  /** Every check, oldest first. */
  listChecks(): CheckSession[];

  getProfile(): Profile;
  setProfile(profile: Profile): void;
}

interface MemoryData {
  topics: Map<TopicId, Topic>;
  edges: Edge[];
  goals: Map<GoalId, Goal>;
  sources: Map<SourceId, Source>;
  links: TopicSourceLink[];
  mastery: Map<TopicId, Mastery>;
  evidence: Evidence[];
  roadmaps: RoadmapSnapshot[];
  checks: CheckSession[];
  profile: Profile;
}

const copy = <T>(value: T): T => structuredClone(value);

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const words = (text: string) => new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));

/** In-memory Store for tests. */
export class MemoryStore implements Store {
  private data: MemoryData = {
    topics: new Map(),
    edges: [],
    goals: new Map(),
    sources: new Map(),
    links: [],
    mastery: new Map(),
    evidence: [],
    roadmaps: [],
    checks: [],
    profile: { language: null },
  };

  transaction<T>(fn: () => T): T {
    const backup = copy(this.data);
    try {
      return fn();
    } catch (error) {
      this.data = backup;
      throw error;
    }
  }

  addTopic(topic: Topic): void {
    if (this.data.topics.has(topic.id)) throw new Error(`topic ${topic.id} already exists`);
    this.data.topics.set(topic.id, copy(topic));
  }

  getTopic(id: TopicId): Topic | null {
    const topic = this.data.topics.get(id);
    return topic === undefined ? null : copy(topic);
  }

  updateTopic(topic: Topic): void {
    if (!this.data.topics.has(topic.id)) throw new Error(`topic ${topic.id} not found`);
    this.data.topics.set(topic.id, copy(topic));
  }

  findTopicCandidates(text: string, limit = 10): Topic[] {
    const query = words(text);
    return [...this.data.topics.values()]
      .filter((topic) => topic.mergedInto === null)
      .map((topic) => {
        const have = words(`${topic.canDo} ${topic.title}`);
        return { topic, hits: [...query].filter((w) => have.has(w)).length };
      })
      .filter((x) => x.hits > 0)
      .sort((a, b) => b.hits - a.hits || (a.topic.id < b.topic.id ? -1 : 1))
      .slice(0, limit)
      .map((x) => copy(x.topic));
  }

  listTopics(ids: readonly TopicId[]): Topic[] {
    return ids.flatMap((id) => {
      const topic = this.data.topics.get(id);
      return topic === undefined ? [] : [copy(topic)];
    });
  }

  listAllTopics(): Topic[] {
    return [...this.data.topics.values()].sort((a, b) => byId(a.id, b.id)).map(copy);
  }

  addEdge(edge: Edge): void {
    const others = this.data.edges.filter((e) => !(e.topicId === edge.topicId && e.prereqId === edge.prereqId));
    if (wouldCreateCycle(others, edge.topicId, edge.prereqId)) {
      throw new Error(`edge ${edge.topicId} → ${edge.prereqId} would create a cycle`);
    }
    this.data.edges = [...others, copy(edge)];
  }

  removeEdge(topicId: TopicId, prereqId: TopicId): boolean {
    const before = this.data.edges.length;
    this.data.edges = this.data.edges.filter((e) => !(e.topicId === topicId && e.prereqId === prereqId));
    return this.data.edges.length < before;
  }

  listEdgesFor(ids: readonly TopicId[]): Edge[] {
    const set = new Set(ids);
    return this.data.edges.filter((e) => set.has(e.topicId)).map(copy);
  }

  listAllEdges(): Edge[] {
    return this.data.edges.map(copy);
  }

  addGoal(goal: Goal): void {
    if (this.data.goals.has(goal.id)) throw new Error(`goal ${goal.id} already exists`);
    this.data.goals.set(goal.id, copy(goal));
  }

  getGoal(id: GoalId): Goal | null {
    const goal = this.data.goals.get(id);
    return goal === undefined ? null : copy(goal);
  }

  listGoals(): Goal[] {
    return [...this.data.goals.values()]
      .sort((a, b) => b.lastTouchedAt.getTime() - a.lastTouchedAt.getTime())
      .map(copy);
  }

  touchGoal(id: GoalId, at: Date): void {
    const goal = this.data.goals.get(id);
    if (goal === undefined) throw new Error(`goal ${id} not found`);
    this.data.goals.set(id, { ...goal, lastTouchedAt: new Date(at) });
  }

  addSource(source: Source): void {
    if (this.data.sources.has(source.id)) throw new Error(`source ${source.id} already exists`);
    this.data.sources.set(source.id, copy(source));
  }

  updateSource(source: Source): void {
    if (!this.data.sources.has(source.id)) throw new Error(`source ${source.id} not found`);
    this.data.sources.set(source.id, copy(source));
  }

  getSource(id: SourceId): Source | null {
    const source = this.data.sources.get(id);
    return source === undefined ? null : copy(source);
  }

  listSources(): Source[] {
    return [...this.data.sources.values()].sort((a, b) => byId(a.id, b.id)).map(copy);
  }

  linkTopicSource(link: TopicSourceLink): void {
    this.data.links.push(copy(link));
  }

  unlinkTopicSource(topicId: TopicId, sourceId: SourceId, role: TopicSourceRole): boolean {
    const before = this.data.links.length;
    this.data.links = this.data.links.filter(
      (l) => !(l.topicId === topicId && l.sourceId === sourceId && l.role === role),
    );
    return this.data.links.length < before;
  }

  listAllTopicSources(): TopicSourceLink[] {
    return this.data.links.map(copy);
  }

  listTopicSources(topicId: TopicId): TopicSourceLink[] {
    return this.data.links.filter((l) => l.topicId === topicId).map(copy);
  }

  getMastery(topicId: TopicId): Mastery | null {
    const mastery = this.data.mastery.get(topicId);
    return mastery === undefined ? null : copy(mastery);
  }

  upsertMastery(mastery: Mastery): void {
    this.data.mastery.set(mastery.topicId, copy(mastery));
  }

  listMastery(ids?: readonly TopicId[]): Mastery[] {
    const all = [...this.data.mastery.values()];
    if (ids === undefined) return all.map(copy);
    const set = new Set(ids);
    return all.filter((m) => set.has(m.topicId)).map(copy);
  }

  appendEvidence(evidence: Evidence): void {
    this.data.evidence.push(copy(evidence));
  }

  listEvidence(topicId: TopicId): Evidence[] {
    return this.data.evidence.filter((e) => e.topicId === topicId).map(copy);
  }

  listAllEvidence(): Evidence[] {
    // Array#sort is stable, so equal times keep insertion order.
    return [...this.data.evidence].sort((a, b) => a.at.getTime() - b.at.getTime()).map(copy);
  }

  latestRoadmap(goalId: GoalId): RoadmapSnapshot | null {
    const latest = this.data.roadmaps
      .filter((r) => r.goalId === goalId)
      .reduce<RoadmapSnapshot | null>((max, r) => (max === null || r.version > max.version ? r : max), null);
    return latest === null ? null : copy(latest);
  }

  addRoadmap(snapshot: RoadmapSnapshot): void {
    if (this.data.roadmaps.some((r) => r.goalId === snapshot.goalId && r.version === snapshot.version)) {
      throw new Error(`roadmap ${snapshot.goalId} v${snapshot.version} already exists`);
    }
    this.data.roadmaps.push(copy(snapshot));
  }

  listRoadmaps(): RoadmapSnapshot[] {
    return [...this.data.roadmaps].sort((a, b) => byId(a.goalId, b.goalId) || a.version - b.version).map(copy);
  }

  saveCheck(check: CheckSession): void {
    const same = (c: CheckSession) => c.goalId === check.goalId && c.startedAt.getTime() === check.startedAt.getTime();
    this.data.checks = [...this.data.checks.filter((c) => !same(c)), copy(check)];
  }

  openCheck(goalId: GoalId): CheckSession | null {
    const open = this.data.checks
      .filter((c) => c.goalId === goalId && c.endedAt === null)
      .reduce<CheckSession | null>((max, c) => (max === null || c.startedAt > max.startedAt ? c : max), null);
    return open === null ? null : copy(open);
  }

  listChecks(): CheckSession[] {
    return [...this.data.checks]
      .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || byId(a.goalId, b.goalId))
      .map(copy);
  }

  getProfile(): Profile {
    return copy(this.data.profile);
  }

  setProfile(profile: Profile): void {
    this.data.profile = copy(profile);
  }
}
