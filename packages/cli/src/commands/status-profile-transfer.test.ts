import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addTopics, at, chain, fakeFetch, fresh, html, OUTLINE, PAGE_TEXT } from "./test-helpers.ts";

describe("status", () => {
  test("empty database: one line", async () => {
    expect(await fresh().sh(`status`)).toBe("no goals yet (create one with: learn goal add)");
  });

  test("goals, next step of the most recent goal, due count, language", async () => {
    const { sh } = fresh();
    await chain(sh, "a", "b");
    await addTopics(sh, "x");
    await sh(`goal add --target b --text "do b" --why w --depth use`);
    await sh(`goal add --target x --text "do x" --why w --depth gist`, at(1));
    await sh(`evidence add a --score full --kind stage --source lesson --goal do-b`, at(2));
    await sh(`evidence add a --score full --kind stage --source lesson`, at(2));
    await sh(`evidence add a --score full --kind transfer --source lesson`, at(3));
    await sh(`profile set --language de`);
    expect((await sh(`status`, at(9))).split("\n")).toEqual([
      `goal id=do-b target="do b" touched=7d mastered=1/2`,
      `goal id=do-x target="do x" touched=8d mastered=0/1`,
      `next goal=do-b topic=b title=b stage=1/2`,
      `ungrounded=do-b,do-x`,
      `due=1`,
      `language=de`,
    ]);
  });

  test("ungrounded lists goals with no edge whose quote is verified in its source", async () => {
    const quote = "Before b you should know a.";
    const { store, run, sh } = fresh(fakeFetch({ "https://b.org": html(`<p>${quote}</p><p>${PAGE_TEXT}</p>`) }));
    await addTopics(sh, "a", "b", "x", "y");
    await sh(`goal add --target b --text "do b" --why w --depth use`);
    await sh(`goal add --target y --text "do y" --why w --depth gist`, at(1));
    await sh(`source add --title Book --url https://b.org --tier A --outline "${OUTLINE}"`);
    await sh(`source link a book --role teaches --locator p1`);
    await sh(`source link b book --role teaches --locator p2`);
    store.addEdge({ topicId: "b", prereqId: "a", evidence: { sourceId: "book", locator: "§1", quote: "Invented: b needs a first." }, encompass: 0 });
    await sh(`edge add y x`);
    expect((await sh(`status`, at(2))).split("\n")).toContain("ungrounded=do-y,do-b");
    await sh(`edge add b a --source book --locator "§1" --quote "${quote}"`);
    expect((await sh(`status`, at(2))).split("\n")).toContain("ungrounded=do-y");
    await sh(`edge add y b --source book --locator "§1" --quote "${quote}"`);
    expect(await sh(`status`, at(2))).not.toContain("ungrounded");
    expect((await run([`status`], at(2))).json).toMatchObject({ ungrounded: [] });
  });

  test("recheck=yes after a long gap; complete goals say so", async () => {
    const { sh } = fresh();
    await addTopics(sh, "a");
    await sh(`goal add --target a --text "do a" --why w --depth use`);
    await sh(`evidence add a --score full --kind stage --source lesson`);
    await sh(`evidence add a --score full --kind stage --source lesson`);
    await sh(`evidence add a --score full --kind transfer --source lesson`, at(1));
    const lines = (await sh(`status`, at(40))).split("\n");
    expect(lines).toContain("next goal=do-a complete=yes");
    expect(lines).toContain("due=1");
    expect(lines).toContain("recheck=yes");
  });

  test("the next-step line matches next: transfer pending today, dependents unlocked", async () => {
    const { sh } = fresh();
    await addTopics(sh, "a");
    await sh(`goal add --target a --text "do a" --why w --depth use`);
    await sh(`evidence add a --score full --kind stage --source lesson`);
    await sh(`evidence add a --score full --kind stage --source lesson`);
    expect(await sh(`status`)).toContain(`next goal=do-a transfer_pending=a ready=2026-11-03`);
    expect(await sh(`status`, at(1))).toContain(`next goal=do-a topic=a title=a stage=transfer`);
    await addTopics(sh, "b");
    await sh(`edge add b a`);
    await sh(`goal add --target b --text "do b" --why w --depth use`, at(1));
    expect(await sh(`status`)).toContain(`next goal=do-b topic=b title=b stage=1/2`);
  });

  test("hard cap of 25 lines with 50 goals and 500 topics", async () => {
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
    await sh(`profile set --language fr`);
    const lines = (await sh(`status`, at(60))).split("\n");
    expect(lines.length).toBeLessThanOrEqual(25);
    expect(lines.filter((l) => l.startsWith("goal "))).toHaveLength(5);
    expect(lines[0]).toStartWith("goal id=g49 ");
    expect(lines).toContain("more_goals=45 (see: learn goal list)");
    expect(lines).toContain("due=500");
  });
});

describe("profile", () => {
  test("set and show", async () => {
    const { store, sh } = fresh();
    expect(await sh(`profile show`)).toBe("language=-");
    expect(await sh(`profile set --language es`)).toBe("language=es");
    expect(store.getProfile()).toEqual({ language: "es" });
    expect(await sh(`profile show`)).toBe("language=es");
    await expect(sh(`profile set`)).rejects.toThrow(/missing --language/);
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

  const populated = async () => {
    const ctx = fresh();
    const { sh } = ctx;
    await chain(sh, "t1", "t2", "t3", "t4", "t5", "t6");
    await addTopics(sh, "dup");
    await sh(`source add --title Book --url https://b.org --tier A --outline "${OUTLINE}" --authors Someone --license "CC BY"`);
    await sh(`source link t2 book --role teaches --locator p1`);
    await sh(`source link dup book --role exercise`);
    await sh(`edge add t3 t1 --source book --locator "§1" --quote "An open textbook page with enough text" --encompass 0.5`);
    await sh(`goal add --target t6 --text "do t6" --why w --depth use`);
    await sh(`check start do-t6 --self low`);
    await sh(`check infer do-t6 t2 --score full`);
    await sh(`check end do-t6 --reason skipped`);
    await sh(`evidence add t3 --score full --kind stage --source lesson --note "a, b"`, at(1));
    await sh(`evidence add t3 --score full --kind stage --source lesson`, at(1));
    await sh(`evidence add t3 --score full --kind transfer --source lesson`, at(2));
    await sh(`topic merge t4 dup`);
    await sh(`roadmap do-t6 --save --reason initial`, at(2));
    await sh(`profile set --language de`);
    return ctx;
  };

  test("export → import into a fresh database → export again is identical", async () => {
    const first = await (await populated()).sh(`export`);
    const dir = temp();
    const file = join(dir, "map.json");
    writeFileSync(file, first);
    const target = fresh();
    expect(await target.sh(`import ${file}`)).toBe("imported topics=7 edges=6 goals=1 sources=1 links=2 mastery=3 evidence=4 roadmaps=1 checks=1");
    expect(await target.sh(`export`)).toBe(first);
    expect(JSON.parse(first)).toMatchObject({ format: "learn", version: 1, profile: { language: "de" } });
  });

  test("sources in an export from before outlines import with no outline", async () => {
    const data = JSON.parse(await (await populated()).sh(`export`));
    for (const s of data.sources) delete s.outline;
    const file = join(temp(), "old.json");
    writeFileSync(file, JSON.stringify(data));
    const target = fresh();
    await target.sh(`import ${file}`);
    expect(target.store.getSource("book")?.outline).toBeNull();
  });

  test("an export carries the saved page text; one from before page text imports with none", async () => {
    const data = JSON.parse(await (await populated()).sh(`export`));
    expect(data.sources[0].pageText).toBe(PAGE_TEXT);
    for (const s of data.sources) delete s.pageText;
    const file = join(temp(), "old.json");
    writeFileSync(file, JSON.stringify(data));
    const target = fresh();
    await target.sh(`import ${file}`);
    expect(target.store.getSource("book")?.pageText).toBeNull();
  });

  test("--out writes the file", async () => {
    const { sh } = await populated();
    const file = join(temp(), "out.json");
    expect(await sh(`export --out ${file}`)).toBe(`exported to=${file}`);
    expect(JSON.parse(readFileSync(file, "utf8")).topics).toHaveLength(7);
  });

  test("import refuses a non-empty database or a bad file", async () => {
    const { sh } = await populated();
    const file = join(temp(), "map.json");
    writeFileSync(file, await sh(`export`));
    await expect(sh(`import ${file}`)).rejects.toThrow(/only into an empty database/);
    const bad = join(temp(), "bad.json");
    writeFileSync(bad, `{"hello": 1}`);
    await expect(fresh().sh(`import ${bad}`)).rejects.toThrow(/not a learn export/);
    await expect(fresh().sh(`import /nonexistent/file.json`)).rejects.toThrow(/cannot read/);
  });
});
