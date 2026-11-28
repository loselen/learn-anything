import { describe, expect, test } from "bun:test";
import { at, chain, fresh } from "./test-helpers.ts";

const six = () => {
  const ctx = fresh();
  chain(ctx.sh, "t1", "t2", "t3", "t4", "t5", "t6");
  ctx.sh(`goal add --target t6 --text "do t6" --why w --depth use`);
  return ctx;
};

describe("check", () => {
  test("a full check: start, probes, inference, boundary, end", () => {
    const { store, sh } = six();
    expect(sh(`check start do-t6`)).toBe("check started goal=do-t6 topics=6");
    expect(sh(`check next do-t6`)).toBe(`probe id=t2 title=t2 can_do="can do t2" progress="1 of up to 5"`);
    expect(sh(`check infer do-t6 t2 --score full`).split("\n")).toEqual([
      "inferred id=t1 state=inferred-known",
      "inferred id=t2 state=inferred-known",
      "stop=no",
    ]);
    expect(sh(`check next do-t6`)).toBe(`probe id=t4 title=t4 can_do="can do t4" progress="2 of up to 5"`);
    expect(sh(`check infer do-t6 t4 --score misconception`).split("\n")).toEqual([
      "inferred id=t4 state=inferred-unknown",
      "inferred id=t5 state=inferred-unknown",
      "inferred id=t6 state=inferred-unknown",
      "stop=no",
    ]);
    expect(sh(`check next do-t6`)).toContain("probe id=t3");
    expect(sh(`check infer do-t6 t3 --score full`).split("\n")).toEqual(["inferred id=t3 state=inferred-known", "stop=boundary-found"]);
    expect(sh(`check next do-t6`)).toBe("stop=boundary-found");
    expect(sh(`check end do-t6`, at(0.01)).split("\n")).toEqual([
      "check ended goal=do-t6 reason=boundary-found probes=3",
      "known=t1,t2,t3",
      "unknown=t4,t5,t6",
    ]);
    expect(store.openCheck("do-t6")).toBeNull();
    expect(store.listChecks()[0]).toMatchObject({ stopReason: "boundary-found", endedAt: at(0.01), probes: [{ topicId: "t2" }, { topicId: "t4" }, { topicId: "t3" }] });
    expect(store.listEvidence("t4")).toMatchObject([{ source: "check", score: "misconception" }]);
    expect(store.getMastery("t1")?.state).toBe("inferred-known");
    expect(sh(`next do-t6`).split("\n")[0]).toBe("next topic=t4 title=t4 stage=1/2");
  });

  test("the self-rating chooses the start only", () => {
    const { sh } = six();
    sh(`check start do-t6 --self high`);
    expect(sh(`check next do-t6`)).toContain("probe id=t3");
  });

  test("small chains print skip=yes and start nothing", () => {
    const { store, sh } = fresh();
    chain(sh, "a", "b", "c");
    sh(`goal add --target c --text "do c" --why w --depth use`);
    expect(sh(`check start do-c`)).toBe("skip=yes topics=3");
    expect(store.listChecks()).toEqual([]);
  });

  test("a missed first probe defers to teaching", () => {
    const { sh } = six();
    sh(`check start do-t6`);
    expect(sh(`check infer do-t6 t2 --score unsure`).split("\n").at(-1)).toBe("stop=defer-to-teaching");
    expect(() => sh(`check infer do-t6 t3 --score full`)).toThrow(/check already stopped \(defer-to-teaching\)/);
  });

  test("never overwrites topics with direct evidence", () => {
    const { store, sh } = six();
    sh(`evidence add t1 --score partial --kind stage --source lesson`);
    sh(`check start do-t6`);
    expect(sh(`check infer do-t6 t2 --score full`).split("\n")).toEqual(["inferred id=t2 state=inferred-known", "stop=no"]);
    expect(store.getMastery("t1")?.state).toBe("learning");
  });

  test("ending early needs --reason skipped", () => {
    const { store, sh } = six();
    sh(`check start do-t6`);
    expect(() => sh(`check end do-t6`)).toThrow(/--reason skipped/);
    expect(sh(`check end do-t6 --reason skipped`).split("\n")[0]).toBe("check ended goal=do-t6 reason=skipped probes=0");
    expect(store.listChecks()[0]?.stopReason).toBe("skipped");
  });

  test("start, infer and end touch the goal", () => {
    const { store, sh } = six();
    sh(`check start do-t6`, at(1));
    expect(store.getGoal("do-t6")?.lastTouchedAt).toEqual(at(1));
    sh(`check infer do-t6 t2 --score full`, at(2));
    expect(store.getGoal("do-t6")?.lastTouchedAt).toEqual(at(2));
    sh(`check end do-t6 --reason skipped`, at(3));
    expect(store.getGoal("do-t6")?.lastTouchedAt).toEqual(at(3));
  });

  test("errors", () => {
    const { sh } = six();
    chain(sh, "z");
    expect(() => sh(`check next do-t6`)).toThrow(/no check in progress for goal 'do-t6'/);
    expect(() => sh(`check infer do-t6 t2 --score full`)).toThrow(/no check in progress/);
    sh(`check start do-t6`);
    expect(() => sh(`check start do-t6`)).toThrow(/already in progress/);
    expect(() => sh(`check infer do-t6 z --score full`)).toThrow(/'z' is not part of goal 'do-t6'/);
    sh(`check infer do-t6 t2 --score full`);
    expect(() => sh(`check infer do-t6 t2 --score full`)).toThrow(/already probed/);
    expect(() => sh(`check infer do-t6 t1 --score full`)).toThrow(/'t1' is already inferred-known/);
    expect(() => sh(`check start do-t6 --self huge`)).toThrow(/--self must be one of low\|mid\|high/);
  });
});
