import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addTopics, at, chain, fresh, OUTLINE } from "./test-helpers.ts";

describe("status", () => {
  test("empty database: one line", () => {
    expect(fresh().sh(`status`)).toBe("no goals yet (create one with: learn goal add)");
  });

  test("goals, next step of the most recent goal, due count, language", () => {
    const { sh } = fresh();
    chain(sh, "a", "b");
    addTopics(sh, "x");
    sh(`goal add --target b --text "do b" --why w --depth use`);
    sh(`goal add --target x --text "do x" --why w --depth gist`, at(1));
    sh(`evidence add a --score full --kind stage --source lesson --goal do-b`, at(2));
    sh(`evidence add a --score full --kind stage --source lesson`, at(2));
    sh(`evidence add a --score full --kind transfer --source lesson`, at(3));
    sh(`profile set --language de`);
    expect(sh(`status`, at(9)).split("\n")).toEqual([
      `goal id=do-b target="do b" touched=7d mastered=1/2`,
      `goal id=do-x target="do x" touched=8d mastered=0/1`,
      `next goal=do-b topic=b title=b stage=1/2`,
      `ungrounded=do-b,do-x`,
      `due=1`,
      `language=de`,
    ]);
  });

  test("ungrounded lists goals none of whose topics has a source link", () => {
    const { run, sh } = fresh();
    chain(sh, "a", "b");
    addTopics(sh, "x");
    sh(`goal add --target b --text "do b" --why w --depth use`);
    sh(`goal add --target x --text "do x" --why w --depth gist`, at(1));
    sh(`source add --title Book --url https://b.org --tier A --outline "${OUTLINE}"`);
    sh(`source link a book --role teaches --locator p1`);
    expect(sh(`status`, at(2)).split("\n")).toContain("ungrounded=do-x");
    sh(`source link x book --role teaches --locator p2`);
    expect(sh(`status`, at(2))).not.toContain("ungrounded");
    expect(run([`status`], at(2)).json).toMatchObject({ ungrounded: [] });
  });

  test("recheck=yes after a long gap; complete goals say so", () => {
    const { sh } = fresh();
    addTopics(sh, "a");
    sh(`goal add --target a --text "do a" --why w --depth use`);
    sh(`evidence add a --score full --kind stage --source lesson`);
    sh(`evidence add a --score full --kind stage --source lesson`);
    sh(`evidence add a --score full --kind transfer --source lesson`, at(1));
    const lines = sh(`status`, at(40)).split("\n");
    expect(lines).toContain("next goal=do-a complete=yes");
    expect(lines).toContain("due=1");
    expect(lines).toContain("recheck=yes");
  });

  test("the next-step line matches next: transfer pending today, dependents unlocked", () => {
    const { sh } = fresh();
    addTopics(sh, "a");
    sh(`goal add --target a --text "do a" --why w --depth use`);
    sh(`evidence add a --score full --kind stage --source lesson`);
    sh(`evidence add a --score full --kind stage --source lesson`);
    expect(sh(`status`)).toContain(`next goal=do-a transfer_pending=a ready=2026-11-03`);
    expect(sh(`status`, at(1))).toContain(`next goal=do-a topic=a title=a stage=transfer`);
    addTopics(sh, "b");
    sh(`edge add b a`);
    sh(`goal add --target b --text "do b" --why w --depth use`, at(1));
    expect(sh(`status`)).toContain(`next goal=do-b topic=b title=b stage=1/2`);
  });

  test("hard cap of 25 lines with 50 goals and 500 topics", () => {
    const { store, sh } = fresh();
    store.transaction(() => {
      for (let i = 0; i < 500; i++) {
        store.addTopic({ id: `t${i}`, title: `t${i}`, canDo: "x", subject: "s", stages: ["1", "2"], createdAt: at(0), mergedInto: null });
        if (i % 10 !== 0) store.addEdge({ topicId: `t${i}`, prereqId: `t${i - 1}`, evidence: null, encompass: 0 });
        store.upsertMastery({ topicId: `t${i}`, state: "mastered", currentStage: 2, stability: 1, difficulty: 5, lastReview: at(0) });
      }
      for (let g = 0; g < 50; g++) {
        store.addGoal({ id: `g${g}`, targetId: `t${g * 10 + 9}`, why: "w", target: "x", depth: "use", bloom: "apply-analyze", createdAt: at(0), lastTouchedAt: at(g / 100) });
      }
    });
    sh(`profile set --language fr`);
    const lines = sh(`status`, at(60)).split("\n");
    expect(lines.length).toBeLessThanOrEqual(25);
    expect(lines.filter((l) => l.startsWith("goal "))).toHaveLength(5);
    expect(lines[0]).toStartWith("goal id=g49 ");
    expect(lines).toContain("more_goals=45 (see: learn goal list)");
    expect(lines).toContain("due=500");
  });
});

describe("profile", () => {
  test("set and show", () => {
    const { store, sh } = fresh();
    expect(sh(`profile show`)).toBe("language=-");
    expect(sh(`profile set --language es`)).toBe("language=es");
    expect(store.getProfile()).toEqual({ language: "es" });
    expect(sh(`profile show`)).toBe("language=es");
    expect(() => sh(`profile set`)).toThrow(/missing --language/);
  });
});

describe("export / import", () => {
  const dirs: string[] = [];
  const temp = () => {
    const dir = mkdtempSync(join(tmpdir(), "learn-export-"));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  const populated = () => {
    const ctx = fresh();
    const { sh } = ctx;
    chain(sh, "t1", "t2", "t3", "t4", "t5", "t6");
    addTopics(sh, "dup");
    sh(`source add --title Book --url https://b.org --tier A --outline "${OUTLINE}" --authors Someone --license "CC BY"`);
    sh(`source link t2 book --role teaches --locator p1`);
    sh(`source link dup book --role exercise`);
    sh(`edge add t3 t1 --source book --locator "§1" --quote "Topic t3 assumes t1 is known." --encompass 0.5`);
    sh(`goal add --target t6 --text "do t6" --why w --depth use`);
    sh(`check start do-t6 --self low`);
    sh(`check infer do-t6 t2 --score full`);
    sh(`check end do-t6 --reason skipped`);
    sh(`evidence add t3 --score full --kind stage --source lesson --note "a, b"`, at(1));
    sh(`evidence add t3 --score full --kind stage --source lesson`, at(1));
    sh(`evidence add t3 --score full --kind transfer --source lesson`, at(2));
    sh(`topic merge t4 dup`);
    sh(`roadmap do-t6 --save --reason initial`, at(2));
    sh(`profile set --language de`);
    return ctx;
  };

  test("export → import into a fresh database → export again is identical", () => {
    const first = populated().sh(`export`);
    const dir = temp();
    const file = join(dir, "map.json");
    writeFileSync(file, first);
    const target = fresh();
    expect(target.sh(`import ${file}`)).toBe("imported topics=7 edges=6 goals=1 sources=1 links=2 mastery=3 evidence=4 roadmaps=1 checks=1");
    expect(target.sh(`export`)).toBe(first);
    expect(JSON.parse(first)).toMatchObject({ format: "learn", version: 1, profile: { language: "de" } });
  });

  test("sources in an export from before outlines import with no outline", () => {
    const data = JSON.parse(populated().sh(`export`));
    for (const s of data.sources) delete s.outline;
    const file = join(temp(), "old.json");
    writeFileSync(file, JSON.stringify(data));
    const target = fresh();
    target.sh(`import ${file}`);
    expect(target.store.getSource("book")?.outline).toBeNull();
  });

  test("--out writes the file", () => {
    const { sh } = populated();
    const file = join(temp(), "out.json");
    expect(sh(`export --out ${file}`)).toBe(`exported to=${file}`);
    expect(JSON.parse(readFileSync(file, "utf8")).topics).toHaveLength(7);
  });

  test("import refuses a non-empty database or a bad file", () => {
    const { sh } = populated();
    const file = join(temp(), "map.json");
    writeFileSync(file, sh(`export`));
    expect(() => sh(`import ${file}`)).toThrow(/only into an empty database/);
    const bad = join(temp(), "bad.json");
    writeFileSync(bad, `{"hello": 1}`);
    expect(() => fresh().sh(`import ${bad}`)).toThrow(/not a learn export/);
    expect(() => fresh().sh(`import /nonexistent/file.json`)).toThrow(/cannot read/);
  });
});
