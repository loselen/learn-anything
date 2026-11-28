import { describe, expect, test } from "bun:test";
import {
  ancestors,
  depths,
  descendants,
  goalSubgraph,
  topoOrder,
  wouldCreateCycle,
  type EdgeLike,
} from "./graph.ts";

const e = (topicId: string, prereqId: string): EdgeLike => ({ topicId, prereqId });

// Diamond: d requires b and c, both require a.
const diamond = [e("b", "a"), e("c", "a"), e("d", "b"), e("d", "c")];

describe("wouldCreateCycle", () => {
  test("self edge is a cycle", () => {
    expect(wouldCreateCycle([], "a", "a")).toBe(true);
  });
  test("direct back edge is a cycle", () => {
    expect(wouldCreateCycle([e("b", "a")], "a", "b")).toBe(true);
  });
  test("transitive back edge is a cycle", () => {
    expect(wouldCreateCycle(diamond, "a", "d")).toBe(true);
  });
  test("adding a shortcut in a diamond is fine", () => {
    expect(wouldCreateCycle(diamond, "d", "a")).toBe(false);
  });
  test("edge between unrelated nodes is fine", () => {
    expect(wouldCreateCycle(diamond, "x", "y")).toBe(false);
  });
});

describe("ancestors / descendants", () => {
  test("ancestors are transitive prerequisites, counted once in a diamond", () => {
    expect([...ancestors(diamond, "d")].sort()).toEqual(["a", "b", "c"]);
    expect([...ancestors(diamond, "a")]).toEqual([]);
  });
  test("descendants are transitive dependents", () => {
    expect([...descendants(diamond, "a")].sort()).toEqual(["b", "c", "d"]);
    expect([...descendants(diamond, "d")]).toEqual([]);
  });
});

describe("goalSubgraph", () => {
  test("target plus all transitive prerequisites, only edges inside", () => {
    const edges = [...diamond, e("z", "d"), e("c", "y")];
    const g = goalSubgraph(edges, "c");
    expect([...g.nodes].sort()).toEqual(["a", "c", "y"]);
    expect(g.edges).toEqual([e("c", "a"), e("c", "y")]);
    expect(g.target).toBe("c");
  });
  test("isolated target is a one-node subgraph", () => {
    expect([...goalSubgraph([], "t").nodes]).toEqual(["t"]);
  });
});

describe("depths", () => {
  test("longest path from a root", () => {
    // d → b → a, d → a (shortcut): depth of d is 2, not 1.
    const g = goalSubgraph([e("b", "a"), e("d", "b"), e("d", "a")], "d");
    const d = depths(g);
    expect(d.get("a")).toBe(0);
    expect(d.get("b")).toBe(1);
    expect(d.get("d")).toBe(2);
  });
  test("multiple roots all at depth 0", () => {
    const d = depths(goalSubgraph([e("t", "x"), e("t", "y")], "t"));
    expect(d.get("x")).toBe(0);
    expect(d.get("y")).toBe(0);
    expect(d.get("t")).toBe(1);
  });
});

describe("topoOrder", () => {
  test("every prerequisite comes before its dependents", () => {
    const order = topoOrder(goalSubgraph(diamond, "d"));
    expect(order[0]).toBe("a");
    expect(order[3]).toBe("d");
  });
  test("ties by depth, then more dependents first, then id", () => {
    // t requires m, n, p (roots). q also requires p → p has 2 dependents.
    const edges = [e("t", "m"), e("t", "n"), e("t", "p"), e("t", "q"), e("q", "p")];
    expect(topoOrder(goalSubgraph(edges, "t"))).toEqual(["p", "m", "n", "q", "t"]);
  });
  test("depth beats dependents: a shallow node comes before a deeper one", () => {
    // t requires b2 (depth 1, via a) and z (depth 0).
    const edges = [e("t", "b2"), e("b2", "a"), e("t", "z")];
    expect(topoOrder(goalSubgraph(edges, "t"))).toEqual(["a", "z", "b2", "t"]);
  });
});
