// Roadmap snapshots: an ordered topic list per goal, and what changed between versions.
import { topoOrder, type Subgraph } from "./graph.ts";
import type { TopicId } from "./types.ts";

export function buildRoadmap(subgraph: Subgraph): TopicId[] {
  return topoOrder(subgraph);
}

export interface RoadmapMove {
  topicId: TopicId;
  /** Index in the previous roadmap. */
  from: number;
  /** Index in the new roadmap. */
  to: number;
}

export interface RoadmapDiff {
  added: TopicId[];
  removed: TopicId[];
  /** Topics whose order relative to the others changed (minimal set, via longest common subsequence). */
  moved: RoadmapMove[];
}

export function diffRoadmap(prev: readonly TopicId[], next: readonly TopicId[]): RoadmapDiff {
  const inPrev = new Set(prev);
  const inNext = new Set(next);
  const a = prev.filter((id) => inNext.has(id));
  const b = next.filter((id) => inPrev.has(id));
  const stable = longestCommonSubsequence(a, b);
  return {
    added: next.filter((id) => !inPrev.has(id)),
    removed: prev.filter((id) => !inNext.has(id)),
    moved: b
      .filter((id) => !stable.has(id))
      .map((topicId) => ({ topicId, from: prev.indexOf(topicId), to: next.indexOf(topicId) })),
  };
}

function longestCommonSubsequence(a: readonly TopicId[], b: readonly TopicId[]): Set<TopicId> {
  // table[i][j] = LCS length of a[i..] and b[j..]
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  const at = (i: number, j: number) => table[i]?.[j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) {
    const row = table[i];
    if (row === undefined) continue;
    for (let j = b.length - 1; j >= 0; j--) {
      row[j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const result = new Set<TopicId>();
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a[i];
    if (x !== undefined && x === b[j]) {
      result.add(x);
      i++;
      j++;
    } else if (at(i + 1, j) >= at(i, j + 1)) {
      i++;
    } else {
      j++;
    }
  }
  return result;
}
