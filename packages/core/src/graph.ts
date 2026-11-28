// Prerequisite DAG queries. An edge means `topicId` requires `prereqId`.
import type { Edge, TopicId } from "./types.ts";

export type EdgeLike = Pick<Edge, "topicId" | "prereqId">;

/** A goal's target topic plus all of its transitive prerequisites. */
export interface Subgraph<E extends EdgeLike = EdgeLike> {
  target: TopicId;
  nodes: ReadonlySet<TopicId>;
  /** Only edges with both ends inside `nodes`. */
  edges: readonly E[];
}

/** Adjacency index: node → neighbours, following edges from `from` to the other end. */
function adjacency(edges: readonly EdgeLike[], from: "topicId" | "prereqId"): Map<TopicId, TopicId[]> {
  const to = from === "topicId" ? "prereqId" : "topicId";
  const index = new Map<TopicId, TopicId[]>();
  for (const edge of edges) {
    const list = index.get(edge[from]);
    if (list === undefined) index.set(edge[from], [edge[to]]);
    else list.push(edge[to]);
  }
  return index;
}

function walk(
  edges: readonly EdgeLike[],
  start: TopicId,
  from: "topicId" | "prereqId",
): Set<TopicId> {
  const index = adjacency(edges, from);
  const seen = new Set<TopicId>();
  const stack = [start];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    for (const next of index.get(node) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        stack.push(next);
      }
    }
  }
  seen.delete(start);
  return seen;
}

/** Transitive prerequisites of `id` (excluding `id`). */
export function ancestors(edges: readonly EdgeLike[], id: TopicId): Set<TopicId> {
  return walk(edges, id, "topicId");
}

/** Transitive dependents of `id` (excluding `id`). */
export function descendants(edges: readonly EdgeLike[], id: TopicId): Set<TopicId> {
  return walk(edges, id, "prereqId");
}

/** True if adding "topicId requires prereqId" would close a cycle. */
export function wouldCreateCycle(
  edges: readonly EdgeLike[],
  topicId: TopicId,
  prereqId: TopicId,
): boolean {
  return topicId === prereqId || ancestors(edges, prereqId).has(topicId);
}

export function goalSubgraph<E extends EdgeLike>(
  edges: readonly E[],
  targetId: TopicId,
): Subgraph<E> {
  const nodes = ancestors(edges, targetId);
  nodes.add(targetId);
  return {
    target: targetId,
    nodes,
    edges: edges.filter((e) => nodes.has(e.topicId) && nodes.has(e.prereqId)),
  };
}

/** Longest path length from a root (a node with no prerequisites in the subgraph). */
export function depths(subgraph: Subgraph): Map<TopicId, number> {
  const result = new Map<TopicId, number>();
  const prereqs = adjacency(subgraph.edges, "topicId");
  const visit = (id: TopicId): number => {
    const known = result.get(id);
    if (known !== undefined) return known;
    let depth = 0;
    for (const prereq of prereqs.get(id) ?? []) depth = Math.max(depth, visit(prereq) + 1);
    result.set(id, depth);
    return depth;
  };
  for (const id of subgraph.nodes) visit(id);
  return result;
}

/** Number of direct dependents of each node within the subgraph. */
export function dependentCounts(subgraph: Subgraph): Map<TopicId, number> {
  const counts = new Map<TopicId, number>();
  for (const id of subgraph.nodes) counts.set(id, 0);
  for (const edge of subgraph.edges) {
    counts.set(edge.prereqId, (counts.get(edge.prereqId) ?? 0) + 1);
  }
  return counts;
}

/** Comparator: depth ascending, then more direct dependents first, then id. */
export function byDepthThenDependents(subgraph: Subgraph): (a: TopicId, b: TopicId) => number {
  const depth = depths(subgraph);
  const dependents = dependentCounts(subgraph);
  return (a, b) =>
    (depth.get(a) ?? 0) - (depth.get(b) ?? 0) ||
    (dependents.get(b) ?? 0) - (dependents.get(a) ?? 0) ||
    (a < b ? -1 : a > b ? 1 : 0);
}

/** Prerequisites before dependents; ties by depth, then more dependents first, then id. */
export function topoOrder(subgraph: Subgraph): TopicId[] {
  const compare = byDepthThenDependents(subgraph);
  const dependents = adjacency(subgraph.edges, "prereqId");
  const remaining = new Map<TopicId, number>();
  for (const id of subgraph.nodes) remaining.set(id, 0);
  for (const edge of subgraph.edges) {
    remaining.set(edge.topicId, (remaining.get(edge.topicId) ?? 0) + 1);
  }
  const order: TopicId[] = [];
  let ready = [...remaining].filter(([, n]) => n === 0).map(([id]) => id);
  while (ready.length > 0) {
    ready.sort(compare);
    const [next, ...rest] = ready;
    if (next === undefined) break;
    ready = rest;
    order.push(next);
    for (const dependent of dependents.get(next) ?? []) {
      const left = (remaining.get(dependent) ?? 0) - 1;
      remaining.set(dependent, left);
      if (left === 0) ready.push(dependent);
    }
  }
  return order;
}
