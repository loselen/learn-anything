import { expect, test } from "bun:test";
import * as core from "./index.ts";

test("index re-exports the public API", () => {
  for (const name of [
    "wouldCreateCycle", "goalSubgraph", "topoOrder", "applyEvidence", "effectiveScore",
    "reviewUpdate", "implicitCredit", "nextProbe", "applyProbe", "shouldStop", "frontier",
    "next", "due", "pickReview", "buildRoadmap", "diffRoadmap", "MemoryStore",
  ]) {
    expect(core).toHaveProperty(name);
  }
});
