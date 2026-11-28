import { describe, expect, test } from "bun:test";
import { goalSubgraph } from "./graph.ts";
import { buildRoadmap, diffRoadmap } from "./roadmap.ts";

describe("buildRoadmap", () => {
  test("is the topological order of the goal subgraph", () => {
    const g = goalSubgraph(
      [
        { topicId: "c", prereqId: "b" },
        { topicId: "b", prereqId: "a" },
      ],
      "c",
    );
    expect(buildRoadmap(g)).toEqual(["a", "b", "c"]);
  });
});

describe("diffRoadmap", () => {
  test("no change", () => {
    expect(diffRoadmap(["a", "b"], ["a", "b"])).toEqual({ added: [], removed: [], moved: [] });
  });
  test("additions and removals do not count as moves of the others", () => {
    expect(diffRoadmap(["a", "b", "c"], ["x", "a", "c"])).toEqual({
      added: ["x"],
      removed: ["b"],
      moved: [],
    });
  });
  test("one topic moved to the front is the only move", () => {
    expect(diffRoadmap(["a", "b", "c", "d"], ["d", "a", "b", "c"])).toEqual({
      added: [],
      removed: [],
      moved: [{ topicId: "d", from: 3, to: 0 }],
    });
  });
  test("a swap reports one moved topic", () => {
    expect(diffRoadmap(["a", "b"], ["b", "a"]).moved).toHaveLength(1);
  });
});
