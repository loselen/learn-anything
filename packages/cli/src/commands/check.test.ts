import { describe, expect, test } from "bun:test";
import { at, chain, fresh } from "./test-helpers.ts";

const six = async () => {
  const ctx = fresh();
  await chain(ctx.sh, "t1", "t2", "t3", "t4", "t5", "t6");
  await ctx.sh(`goal add --target t6 --text "do t6" --why w --depth use`);
  return ctx;
};

describe("check", () => {
  test("a full check: start, probes, inference, boundary, end", async () => {
    const { store, sh } = await six();
    expect(await sh(`check start do-t6`)).toBe("check started goal=do-t6 topics=6");
    expect(await sh(`check next do-t6`)).toBe(`probe id=t2 title=t2 can_do="can do t2" progress="1 of up to 5"`);
    expect((await sh(`check infer do-t6 t2 --score full`)).split("\n")).toEqual([
      "inferred id=t1 state=inferred-known",
      "inferred id=t2 state=inferred-known",
      "stop=no",
    ]);
    expect(await sh(`check next do-t6`)).toBe(`probe id=t4 title=t4 can_do="can do t4" progress="2 of up to 5"`);
    expect((await sh(`check infer do-t6 t4 --score misconception`)).split("\n")).toEqual([
      "inferred id=t4 state=inferred-unknown",
      "inferred id=t5 state=inferred-unknown",
      "inferred id=t6 state=inferred-unknown",
      "stop=no",
    ]);
    expect(await sh(`check next do-t6`)).toContain("probe id=t3");
    expect((await sh(`check infer do-t6 t3 --score full`)).split("\n")).toEqual(["inferred id=t3 state=inferred-known", "stop=boundary-found"]);
    expect(await sh(`check next do-t6`)).toBe("stop=boundary-found");
    expect((await sh(`check end do-t6`, at(0.01))).split("\n")).toEqual([
      "check ended goal=do-t6 reason=boundary-found probes=3",
      "known=t1,t2,t3",
      "unknown=t4,t5,t6",
    ]);
    expect(store.openCheck("do-t6")).toBeNull();
    expect(store.listChecks()[0]).toMatchObject({ stopReason: "boundary-found", endedAt: at(0.01), probes: [{ topicId: "t2" }, { topicId: "t4" }, { topicId: "t3" }] });
    expect(store.listEvidence("t4")).toMatchObject([{ source: "check", score: "misconception" }]);
    expect(store.getMastery("t1")?.state).toBe("inferred-known");
    expect((await sh(`next do-t6`)).split("\n")[0]).toBe("next topic=t4 title=t4 stage=1/2");
  });

  test("the self-rating chooses the start only", async () => {
    const { sh } = await six();
    await sh(`check start do-t6 --self high`);
    expect(await sh(`check next do-t6`)).toContain("probe id=t3");
  });

  test("small chains print skip=yes and start nothing", async () => {
    const { store, sh } = fresh();
    await chain(sh, "a", "b", "c");
    await sh(`goal add --target c --text "do c" --why w --depth use`);
    expect(await sh(`check start do-c`)).toBe("skip=yes topics=3");
    expect(store.listChecks()).toEqual([]);
  });

  test("a missed first probe defers to teaching", async () => {
    const { sh } = await six();
    await sh(`check start do-t6`);
    expect((await sh(`check infer do-t6 t2 --score unsure`)).split("\n").at(-1)).toBe("stop=defer-to-teaching");
    await expect(sh(`check infer do-t6 t3 --score full`)).rejects.toThrow(/check already stopped \(defer-to-teaching\)/);
  });

  test("never overwrites topics with direct evidence", async () => {
    const { store, sh } = await six();
    await sh(`evidence add t1 --score partial --kind stage --source lesson`);
    await sh(`check start do-t6`);
    expect((await sh(`check infer do-t6 t2 --score full`)).split("\n")).toEqual(["inferred id=t2 state=inferred-known", "stop=no"]);
    expect(store.getMastery("t1")?.state).toBe("learning");
  });

  test("ending early needs --reason skipped", async () => {
    const { store, sh } = await six();
    await sh(`check start do-t6`);
    await expect(sh(`check end do-t6`)).rejects.toThrow(/--reason skipped/);
    expect((await sh(`check end do-t6 --reason skipped`)).split("\n")[0]).toBe("check ended goal=do-t6 reason=skipped probes=0");
    expect(store.listChecks()[0]?.stopReason).toBe("skipped");
  });

  test("start, infer and end touch the goal", async () => {
    const { store, sh } = await six();
    await sh(`check start do-t6`, at(1));
    expect(store.getGoal("do-t6")?.lastTouchedAt).toEqual(at(1));
    await sh(`check infer do-t6 t2 --score full`, at(2));
    expect(store.getGoal("do-t6")?.lastTouchedAt).toEqual(at(2));
    await sh(`check end do-t6 --reason skipped`, at(3));
    expect(store.getGoal("do-t6")?.lastTouchedAt).toEqual(at(3));
  });

  test("errors", async () => {
    const { sh } = await six();
    await chain(sh, "z");
    await expect(sh(`check next do-t6`)).rejects.toThrow(/no check in progress for goal 'do-t6'/);
    await expect(sh(`check infer do-t6 t2 --score full`)).rejects.toThrow(/no check in progress/);
    await sh(`check start do-t6`);
    await expect(sh(`check start do-t6`)).rejects.toThrow(/already in progress/);
    await expect(sh(`check infer do-t6 z --score full`)).rejects.toThrow(/'z' is not part of goal 'do-t6'/);
    await sh(`check infer do-t6 t2 --score full`);
    await expect(sh(`check infer do-t6 t2 --score full`)).rejects.toThrow(/already probed/);
    await expect(sh(`check infer do-t6 t1 --score full`)).rejects.toThrow(/'t1' is already inferred-known/);
    await expect(sh(`check start do-t6 --self huge`)).rejects.toThrow(/--self must be one of low\|mid\|high/);
  });
});
