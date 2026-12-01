import { describe, expect, test } from "bun:test";
import { addTopics, at, chain, fakeFetch, fresh, html, OUTLINE, PAGE_TEXT } from "./test-helpers.ts";

describe("evidence add", () => {
  test("stage passes advance the stage; a later-day transfer masters the topic", async () => {
    const { store, sh } = fresh();
    await addTopics(sh, "a");
    await sh(`goal add --target a --text "do a" --why w --depth use`);
    expect(await sh(`evidence add a --score full --kind stage --source lesson --goal do-a`, at(1))).toBe("topic id=a state=learning stage=2/2");
    expect(store.getGoal("do-a")?.lastTouchedAt).toEqual(at(1));
    expect(await sh(`evidence add a --score full --kind stage --source lesson`, at(1))).toBe("topic id=a state=learning stage=transfer");
    // same-day transfer does not count
    expect(await sh(`evidence add a --score full --kind transfer --source lesson`, at(1))).toBe("topic id=a state=learning stage=transfer");
    expect(await sh(`evidence add a --score full --kind transfer --source lesson`, at(2))).toBe("topic id=a state=mastered stage=done\nmastered=yes");
    expect(store.listEvidence("a")).toHaveLength(4);
    expect(store.listEvidence("a")[0]).toMatchObject({ source: "lesson", kind: "stage", stage: 0, score: "full", hintsUsed: 0 });
  });

  test("a pass with hints counts as partial and does not advance", async () => {
    const { store, sh } = fresh();
    await addTopics(sh, "a");
    expect(await sh(`evidence add a --score full --hints 2 --kind stage --source lesson --note "needed hints"`)).toBe("topic id=a state=learning stage=1/2");
    expect(store.listEvidence("a")[0]).toMatchObject({ hintsUsed: 2, note: "needed hints" });
  });

  test("failing the same stage twice flags prerequisites to check", async () => {
    const { sh } = fresh(fakeFetch({ "https://s.org": html(`<p>You need b before starting c.</p><p>${PAGE_TEXT}</p>`) }));
    await chain(sh, "a", "b", "c");
    await sh(`edge add c a`);
    await sh(`source add --title S --url https://s.org --tier A --outline "${OUTLINE}"`);
    await sh(`edge add c b --source s --locator p1 --quote "You need b before starting c."`);
    await sh(`evidence add a --score full --kind stage --source lesson`); // a: learning, not mastered
    await sh(`evidence add c --score misconception --kind stage --source lesson`);
    expect((await sh(`evidence add c --score unsure --kind stage --source lesson`)).split("\n")).toEqual([
      "topic id=c state=learning stage=1/2",
      "prereqs_to_check=yes",
      "prereq id=a state=learning edge=inferred",
      "prereq id=b state=unknown edge=s",
    ]);
  });

  test("full passes give implicit review credit to encompassed mastered prerequisites", async () => {
    const { store, sh } = fresh();
    await addTopics(sh, "a", "b");
    await sh(`edge add b a --encompass 1`);
    for (const kind of ["stage", "stage"]) await sh(`evidence add a --score full --kind ${kind} --source lesson`);
    await sh(`evidence add a --score full --kind transfer --source lesson`, at(1));
    const before = store.getMastery("a")?.stability ?? 0;
    expect(await sh(`evidence add b --score full --kind stage --source lesson`, at(4))).toBe("topic id=b state=learning stage=2/2\ncredited id=a");
    expect(store.getMastery("a")?.stability).toBeGreaterThan(before);
    expect(store.listEvidence("a").at(-1)).toMatchObject({ source: "implicit" });
  });

  test("confirm: full masters an unverified topic, a miss starts it at stage 1, partial changes nothing", async () => {
    const { store, sh } = fresh();
    await addTopics(sh, "a", "b", "c");
    for (const id of ["a", "b", "c"]) {
      store.upsertMastery({ topicId: id, state: "inferred-known", currentStage: 0, stability: null, difficulty: 5, lastReview: null });
    }
    expect(await sh(`evidence add a --score full --kind confirm --source lesson --note "knew it"`)).toBe("topic id=a state=mastered stage=done\nmastered=yes");
    expect(store.getMastery("a")).toMatchObject({ stability: 3, lastReview: at(0) });
    expect(store.listEvidence("a")[0]).toMatchObject({ kind: "confirm", stage: null, note: "knew it" });
    expect(await sh(`evidence add b --score full --hints 1 --kind confirm --source lesson`)).toBe("topic id=b state=inferred-known stage=1/2");
    expect(await sh(`evidence add c --score unsure --kind confirm --source lesson`)).toBe("topic id=c state=learning stage=1/2");
  });

  test("confirm is rejected on learning and mastered topics", async () => {
    const { store, sh } = fresh();
    await addTopics(sh, "a");
    await sh(`evidence add a --score partial --kind stage --source lesson`);
    await expect(sh(`evidence add a --score full --kind confirm --source lesson`)).rejects.toThrow(/--kind confirm is only for unverified topics.*'a' is learning/);
    store.upsertMastery({ topicId: "a", state: "mastered", currentStage: 2, stability: 3, difficulty: 5, lastReview: at(0) });
    await expect(sh(`evidence add a --score full --kind confirm --source lesson`)).rejects.toThrow(/'a' is mastered/);
    expect(store.listEvidence("a")).toHaveLength(1);
  });

  test("errors and atomicity", async () => {
    const { store, sh } = fresh();
    await addTopics(sh, "a");
    await expect(sh(`evidence add a --score great --kind stage --source lesson`)).rejects.toThrow(/--score must be one of/);
    await expect(sh(`evidence add a --score full --kind other --source lesson`)).rejects.toThrow(/--kind must be one of stage\|transfer\|confirm/);
    await expect(sh(`evidence add a --score full --kind stage --source check`)).rejects.toThrow(/--source must be one of lesson\|review/);
    await expect(sh(`evidence add a --score full --kind stage --source lesson --hints -1`)).rejects.toThrow(/--hints/);
    await expect(sh(`evidence add a --score full --kind stage --source lesson --goal nope`)).rejects.toThrow(/no goal 'nope'/);
    expect(store.listEvidence("a")).toEqual([]);
    expect(store.getMastery("a")).toBeNull();
  });
});

describe("next", () => {
  test("next stage with can-do, stage text, inferred-known prerequisites to confirm and sources", async () => {
    const { store, sh } = fresh();
    await chain(sh, "a", "b");
    await sh(`goal add --target b --text "do b" --why w --depth use`);
    await sh(`source add --title "Open Book" --url https://ob.org --tier A --outline "${OUTLINE}"`);
    await sh(`source link b open-book --role teaches --locator "ch. 3"`);
    store.upsertMastery({ topicId: "a", state: "inferred-known", currentStage: 0, stability: null, difficulty: 5, lastReview: null });
    expect((await sh(`next do-b`)).split("\n")).toEqual([
      `next topic=b title=b stage=1/2`,
      `can_do="can do b"`,
      `stage_text="b one"`,
      `confirm id=a title=a state=inferred-known`,
      `source id=open-book role=teaches title="Open Book" url=https://ob.org locator="ch. 3"`,
    ]);
  });

  test("transfer only on a later UTC day than the last-stage pass; goal complete when nothing remains", async () => {
    const { sh } = fresh();
    await addTopics(sh, "a");
    await sh(`goal add --target a --text "do a" --why w --depth use`);
    await sh(`evidence add a --score full --kind stage --source lesson`);
    await sh(`evidence add a --score full --kind stage --source lesson`);
    expect(await sh(`next do-a`)).toBe(`transfer_pending id=a ready=2026-11-03`);
    expect((await sh(`next do-a`, at(1))).split("\n").slice(0, 2)).toEqual([`next topic=a title=a stage=transfer`, `can_do="can do a"`]);
    await sh(`evidence add a --score full --kind transfer --source lesson`, at(1));
    expect(await sh(`next do-a`, at(1))).toBe("goal complete id=do-a");
  });

  test("a topic with every stage passed today unlocks its dependents; its transfer comes first next day", async () => {
    const { run, sh } = fresh();
    await chain(sh, "a", "b");
    await sh(`goal add --target b --text "do b" --why w --depth use`);
    await sh(`evidence add a --score full --kind stage --source lesson`);
    await sh(`evidence add a --score full --kind stage --source lesson`);
    expect((await sh(`next do-b`)).split("\n").slice(0, 2)).toEqual([`transfer_pending id=a ready=2026-11-03`, `next topic=b title=b stage=1/2`]);
    expect((await run([`next`, `do-b`])).json).toMatchObject({ transferPending: [{ topicId: "a", readyOn: "2026-11-03" }], next: { topicId: "b" } });
    await sh(`evidence add b --score full --kind stage --source lesson`);
    expect((await sh(`next do-b`, at(1))).split("\n")[0]).toBe(`next topic=a title=a stage=transfer`);
  });

  test("one review first when something is due", async () => {
    const { sh } = fresh();
    await chain(sh, "a", "b");
    await sh(`goal add --target b --text "do b" --why w --depth use`);
    await sh(`evidence add a --score full --kind stage --source lesson`);
    await sh(`evidence add a --score full --kind stage --source lesson`);
    await sh(`evidence add a --score full --kind transfer --source lesson`, at(1));
    const lines = (await sh(`next do-b`, at(5))).split("\n");
    expect(lines[0]).toMatch(/^review id=a title=a retrievability=0\.8\d$/);
    expect(lines[1]).toBe("next topic=b title=b stage=1/2");
  });

  test("recheck=yes after a long gap", async () => {
    const { sh } = fresh();
    await addTopics(sh, "a", "b");
    await sh(`goal add --target b --text "do b" --why w --depth use`);
    await sh(`evidence add a --score partial --kind stage --source lesson`);
    expect((await sh(`next do-b`, at(31))).split("\n")[0]).toBe("recheck=yes");
  });

  test("recheck lists due goal topics deepest first, with the stop rule, instead of a single review", async () => {
    const { sh } = fresh();
    await chain(sh, "a", "b", "c", "d");
    await addTopics(sh, "x");
    await sh(`goal add --target d --text "do d" --why w --depth use`);
    for (const id of ["a", "b", "c", "x"]) {
      await sh(`evidence add ${id} --score full --kind stage --source lesson`);
      await sh(`evidence add ${id} --score full --kind stage --source lesson`);
      await sh(`evidence add ${id} --score full --kind transfer --source lesson`, at(1));
    }
    const lines = (await sh(`next do-d`, at(40))).split("\n");
    expect(lines.slice(0, 5).map((l) => l.replace(/r=0\.\d\d$/, "r=R"))).toEqual([
      "recheck=yes",
      "recheck id=c title=c r=R",
      "recheck id=b title=b r=R",
      "recheck id=a title=a r=R",
      "recheck_stop_after_misses=2",
    ]);
    expect(lines[5]).toBe("next topic=d title=d stage=1/2");
    expect(lines.some((l) => l.startsWith("review "))).toBe(false);
  });

  test("recheck falls back to due topics outside the goal", async () => {
    const { sh } = fresh();
    await addTopics(sh, "a", "x");
    await sh(`goal add --target a --text "do a" --why w --depth use`);
    await sh(`evidence add x --score full --kind stage --source lesson`);
    await sh(`evidence add x --score full --kind stage --source lesson`);
    await sh(`evidence add x --score full --kind transfer --source lesson`, at(1));
    expect((await sh(`next do-a`, at(40))).split("\n").slice(0, 3)).toEqual([
      "recheck=yes",
      expect.stringMatching(/^recheck id=x title=x r=0\.\d\d$/),
      "recheck_stop_after_misses=2",
    ]);
  });

  test("unknown goal", async () => {
    await expect(fresh().sh(`next nope`)).rejects.toThrow(/no goal 'nope'/);
  });
});

describe("due", () => {
  test("lists due topics, lowest retrievability first; --goal adds the recommended review", async () => {
    const { sh } = fresh();
    await chain(sh, "a", "b", "c");
    await sh(`goal add --target c --text "do c" --why w --depth use`);
    for (const id of ["a", "b"]) {
      await sh(`evidence add ${id} --score full --kind stage --source lesson`);
      await sh(`evidence add ${id} --score full --kind stage --source lesson`);
    }
    await sh(`evidence add a --score full --kind transfer --source lesson`, at(1));
    await sh(`evidence add b --score full --kind transfer --source lesson`, at(2));
    expect(await sh(`due`, at(2))).toBe("due=0");
    const lines = (await sh(`due --goal do-c`, at(10))).split("\n");
    expect(lines[0]).toBe("due=2");
    expect(lines[1]).toMatch(/^topic id=a title=a retrievability=0\.\d\d$/);
    expect(lines[2]).toMatch(/^topic id=b title=b retrievability=0\.\d\d$/);
    expect(lines[3]).toMatch(/^review id=a /); // both are c prerequisites: the lowest retrievability
  });
});

describe("roadmap", () => {
  test("topological order with states", async () => {
    const { sh } = fresh();
    await chain(sh, "a", "b", "c");
    await sh(`goal add --target c --text "do c" --why w --depth use`);
    await sh(`evidence add a --score full --kind stage --source lesson`);
    expect((await sh(`roadmap do-c`)).split("\n")).toEqual([
      `1 id=a state=learning title=a`,
      `2 id=b state=unknown title=b`,
      `3 id=c state=unknown title=c`,
    ]);
  });

  test("--save stores versions and prints the diff", async () => {
    const { store, sh } = fresh();
    await chain(sh, "a", "b", "c");
    await addTopics(sh, "x");
    await sh(`goal add --target c --text "do c" --why w --depth use`);
    expect((await sh(`roadmap do-c --save --reason initial`)).split("\n").at(-1)).toBe(`saved version=1 reason=initial`);
    await sh(`edge add c x`);
    await sh(`edge remove b a`);
    await sh(`edge add a b`);
    await sh(`edge add c a`); // now b, x, a, c
    expect((await sh(`roadmap do-c --save --reason "graph edit"`, at(1))).split("\n").slice(4)).toEqual([
      `saved version=2 reason="graph edit"`,
      `added id=x`,
      `moved id=a from=1 to=3`,
    ]);
    expect(store.latestRoadmap("do-c")?.version).toBe(2);
    expect((await sh(`roadmap do-c --save --reason again`, at(2))).split("\n").slice(-2)).toEqual([`saved version=3 reason=again`, `changes=none`]);
  });

  test("--save needs --reason", async () => {
    const { sh } = fresh();
    await addTopics(sh, "a");
    await sh(`goal add --target a --text "do a" --why w --depth use`);
    await expect(sh(`roadmap do-a --save`)).rejects.toThrow(/missing --reason/);
  });
});
