import { describe, expect, test } from "bun:test";
import { addTopics, at, chain, fakeFetch, fresh, html, OUTLINE, PAGE_TEXT } from "./test-helpers.ts";

describe("topic add", () => {
  test("creates the topic and prints its slug id", async () => {
    const { store, sh, run } = fresh();
    expect(await sh(`topic add --title "Adding Fractions" --can-do "Given two fractions, add them" --subject math --stage "same denominator" --stage "different denominators"`)).toBe("id=adding-fractions");
    expect(store.getTopic("adding-fractions")).toMatchObject({
      title: "Adding Fractions",
      canDo: "Given two fractions, add them",
      subject: "math",
      stages: ["same denominator", "different denominators"],
      mergedInto: null,
    });
    expect((await run(["topic", "add", "--title", "Adding fractions", "--can-do", "x", "--subject", "m", "--stage", "1", "--stage", "2"])).json).toEqual({ id: "adding-fractions-2" });
  });

  test("ids are short kebab-case slugs without accents", async () => {
    const { sh } = fresh();
    expect(await sh(`topic add --title "Élan vital: a very long title that keeps going and going" --can-do x --subject s --stage a --stage b`))
      .toBe("id=elan-vital-a-very-long-title-that-keeps");
  });

  test("needs 2–3 stages and every required field", async () => {
    const { sh } = fresh();
    await expect(sh(`topic add --title T --can-do x --subject s --stage only`)).rejects.toThrow(/2–3 --stage/);
    await expect(sh(`topic add --title T --can-do x --subject s --stage 1 --stage 2 --stage 3 --stage 4`)).rejects.toThrow(/2–3 --stage/);
    await expect(sh(`topic add --can-do x --subject s --stage 1 --stage 2`)).rejects.toThrow(/missing --title/);
  });
});

describe("topic find", () => {
  test("top 5 candidates, one line each, with state", async () => {
    const { sh } = fresh();
    for (let i = 1; i <= 7; i++) await sh(`topic add --title "fractions ${i}" --can-do "add fractions ${i}" --subject m --stage a --stage b`);
    const lines = (await sh(`topic find fractions`)).split("\n");
    expect(lines).toHaveLength(5);
    expect(lines[0]).toMatch(/^topic id=fractions-\d title="fractions \d" can_do="add fractions \d" state=unknown$/);
  });

  test("no matches", async () => {
    const { sh } = fresh();
    expect(await sh(`topic find violin`)).toBe("no matches");
  });
});

describe("topic show", () => {
  test("state, stage, edges, sources, evidence", async () => {
    const { sh } = fresh();
    await chain(sh, "a", "b", "c");
    await sh(`source add --title "Open Algebra" --url https://example.org/alg --tier A --outline "${OUTLINE}" --authors "Uni X"`);
    await sh(`source link b open-algebra --role teaches --locator "ch. 2"`);
    await sh(`evidence add b --score full --kind stage --source lesson --note "nice"`);
    expect((await sh(`topic show b`)).split("\n")).toEqual([
      `topic id=b title=b subject=math state=learning stage=2/2`,
      `can_do="can do b"`,
      `stage_text="b two"`,
      `prereq id=a state=unknown edge=inferred`,
      `dependent id=c state=unknown`,
      `source id=open-algebra role=teaches locator="ch. 2"`,
      `evidence at=2026-11-02 source=lesson kind=stage stage=1 score=full hints=0 note=nice`,
    ]);
  });

  test("sourced edges whose quote is not in the source's saved text are marked unverified", async () => {
    const quote = "Readers should already know a well.";
    const { store, sh, run } = fresh(fakeFetch({ "https://b.org": html(`<p>${quote}</p><p>${PAGE_TEXT}</p>`) }));
    await addTopics(sh, "a", "b", "d", "e", "c");
    await sh(`source add --title Book --url https://b.org --tier A --outline "${OUTLINE}"`);
    await sh(`source add --title Old --url https://old.org --tier A --outline "${OUTLINE}"`);
    await sh(`edge add c a --source book --locator "§1" --quote "${quote}"`);
    await sh(`edge add c e --source old --locator "§1" --quote "${PAGE_TEXT.slice(0, 40)}"`);
    store.updateSource({ ...store.getSource("old")!, pageText: null });
    store.addEdge({ topicId: "c", prereqId: "b", evidence: { sourceId: "book", locator: "§2", quote: null }, encompass: 0 });
    store.addEdge({ topicId: "c", prereqId: "d", evidence: { sourceId: "book", locator: "§3", quote: "Readers must know d first." }, encompass: 0 });
    expect((await sh(`topic show c`)).split("\n").filter((l) => l.startsWith("prereq"))).toEqual([
      `prereq id=a state=unknown edge=book`,
      `prereq id=b state=unknown edge=book unverified`,
      `prereq id=d state=unknown edge=book unverified`,
      `prereq id=e state=unknown edge=old unverified`,
    ]);
    const json = (await run(["topic", "show", "c", "--json"])).json as { prereqs: { id: string; unverified: boolean }[] };
    expect(json.prereqs.map((p) => [p.id, p.unverified])).toEqual([["a", false], ["b", true], ["d", true], ["e", true]]);
  });

  test("adding an old source again verifies its genuine quotes, not invented ones", async () => {
    const quote = "Readers should already know a well.";
    const { store, sh } = fresh(fakeFetch({ "https://b.org": html(`<p>${quote}</p><p>${PAGE_TEXT}</p>`) }));
    await addTopics(sh, "a", "b", "c");
    await sh(`source add --title Book --url https://b.org --tier A --outline "${OUTLINE}"`);
    store.updateSource({ ...store.getSource("book")!, pageText: null });
    store.addEdge({ topicId: "c", prereqId: "a", evidence: { sourceId: "book", locator: "§1", quote }, encompass: 0 });
    store.addEdge({ topicId: "c", prereqId: "b", evidence: { sourceId: "book", locator: "§2", quote: "Invented: c needs b first." }, encompass: 0 });
    const prereqs = async () => (await sh(`topic show c`)).split("\n").filter((l) => l.startsWith("prereq"));
    expect(await prereqs()).toEqual([`prereq id=a state=unknown edge=book unverified`, `prereq id=b state=unknown edge=book unverified`]);
    await sh(`source add --title Book --url https://b.org --tier A --outline "${OUTLINE}"`);
    expect(await prereqs()).toEqual([`prereq id=a state=unknown edge=book`, `prereq id=b state=unknown edge=book unverified`]);
  });

  test("mastered topics show stability, retrievability and due date; at most 5 evidence rows", async () => {
    const { sh } = fresh();
    await addTopics(sh, "a");
    await sh(`evidence add a --score partial --kind stage --source lesson`);
    await sh(`evidence add a --score full --kind stage --source lesson`);
    await sh(`evidence add a --score full --kind stage --source lesson`);
    await sh(`evidence add a --score full --kind transfer --source lesson`, at(1));
    const lines = (await sh(`topic show a`, at(2))).split("\n");
    expect(lines[0]).toBe(`topic id=a title=a subject=math state=mastered stage=done`);
    expect(lines).toContain(`memory stability=3.00 retrievability=0.96 due=2026-11-06`);
    expect(lines.filter((l) => l.startsWith("evidence "))).toHaveLength(4);
    await sh(`evidence add a --score full --kind stage --source review`, at(2));
    await sh(`evidence add a --score full --kind stage --source review`, at(3));
    expect((await sh(`topic show a`, at(3))).split("\n").filter((l) => l.startsWith("evidence "))).toHaveLength(5);
  });

  test("unknown id", async () => {
    const { sh } = fresh();
    await expect(sh(`topic show nope`)).rejects.toThrow(/no topic 'nope'/);
  });
});

describe("topic split", () => {
  test("promotes a stage to a new prerequisite topic", async () => {
    const { store, sh } = fresh();
    await sh(`topic add --title big --can-do "do big" --subject m --stage one --stage two --stage three`);
    expect(await sh(`topic split big --stage 2 --title "Part two" --can-do "do two" --stage-text "two a" --stage-text "two b"`))
      .toBe("id=part-two\ntopic id=big stages=2 stage=1/2");
    expect(store.getTopic("big")?.stages).toEqual(["one", "three"]);
    expect(store.getTopic("part-two")).toMatchObject({ subject: "m", stages: ["two a", "two b"] });
    expect(store.listAllEdges()).toEqual([{ topicId: "big", prereqId: "part-two", evidence: null, encompass: 0 }]);
  });

  test("keeps the learner's place in the original topic", async () => {
    const { store, sh } = fresh();
    await sh(`topic add --title big --can-do "do big" --subject m --stage one --stage two --stage three`);
    await sh(`evidence add big --score full --kind stage --source lesson`);
    await sh(`evidence add big --score full --kind stage --source lesson`); // now at stage 3 (index 2)
    await sh(`topic split big --stage 3 --title later --can-do x --stage-text a --stage-text b`);
    expect(store.getMastery("big")?.currentStage).toBe(2); // stage removed at/after the current one: unchanged → transfer
    await sh(`topic add --title big2 --can-do "do big" --subject m --stage one --stage two --stage three`);
    await sh(`evidence add big2 --score full --kind stage --source lesson`);
    await sh(`evidence add big2 --score full --kind stage --source lesson`);
    await sh(`topic split big2 --stage 1 --title earlier --can-do x --stage-text a --stage-text b`);
    expect(store.getMastery("big2")?.currentStage).toBe(1); // a passed stage removed: back one
    expect((await sh(`topic show big2`)).split("\n")[0]).toContain("stage=2/2");
  });

  test("errors: bad index, last stage, stage-text count", async () => {
    const { sh } = fresh();
    await addTopics(sh, "a");
    await expect(sh(`topic split a --stage 3 --title t --can-do x --stage-text 1 --stage-text 2`)).rejects.toThrow(/--stage must be 1–2/);
    await expect(sh(`topic split a --stage 1 --title t --can-do x --stage-text 1`)).rejects.toThrow(/2–3 --stage-text/);
    await sh(`topic split a --stage 1 --title t --can-do x --stage-text 1 --stage-text 2`);
    await expect(sh(`topic split a --stage 1 --title u --can-do x --stage-text 1 --stage-text 2`)).rejects.toThrow(/only one stage/);
  });
});

describe("topic merge", () => {
  test("repoints edges and links, hides the dropped topic, keeps its evidence", async () => {
    const { store, sh } = fresh();
    await addTopics(sh, "keep", "drop", "base", "top", "other");
    await sh(`edge add drop base`);
    await sh(`edge add top drop`);
    await sh(`edge add keep other`);
    await sh(`source add --title S --url https://s.org --tier B --outline "${OUTLINE}"`);
    await sh(`source link drop s --role defines`);
    await sh(`evidence add drop --score full --kind stage --source lesson`);
    const out = (await sh(`topic merge keep drop`)).split("\n");
    expect(out[0]).toBe("merged drop=drop into=keep");
    expect(out).toContain("edge topic=keep prereq=base");
    expect(out).toContain("edge topic=top prereq=keep");
    expect(out).toContain("link source=s role=defines");
    const edges = store.listAllEdges().map((e) => `${e.topicId}>${e.prereqId}`).sort();
    expect(edges).toEqual(["keep>base", "keep>other", "top>keep"]);
    expect(store.listTopicSources("keep").map((l) => l.sourceId)).toEqual(["s"]);
    expect(store.listTopicSources("drop")).toEqual([]);
    expect(store.getTopic("drop")?.mergedInto).toBe("keep");
    expect(store.listEvidence("drop")).toHaveLength(1);
    expect(await sh(`topic find drop`)).toBe("no matches");
    expect(await sh(`topic show drop`)).toContain("merged_into=keep");
  });

  test("skips edges that would duplicate, self-loop or cycle", async () => {
    const { store, sh } = fresh();
    await addTopics(sh, "keep", "drop", "x", "y");
    await sh(`edge add keep x`);
    await sh(`edge add drop x`); // duplicate after repointing
    await sh(`edge add drop keep`); // self-edge after repointing
    await sh(`edge add y keep`);
    await sh(`edge add drop y`); // keep requires y, but y requires keep: cycle
    const out = (await sh(`topic merge keep drop`)).split("\n");
    expect(out).toContain("skipped topic=keep prereq=x reason=duplicate");
    expect(out).toContain("skipped topic=keep prereq=keep reason=self");
    expect(out).toContain("skipped topic=keep prereq=y reason=cycle");
    expect(store.listAllEdges().map((e) => `${e.topicId}>${e.prereqId}`).sort()).toEqual(["keep>x", "y>keep"]);
  });

  test("copies the dropped topic's mastery when the kept one has none or is unknown", async () => {
    const { store, sh } = fresh();
    await addTopics(sh, "keep", "drop", "k2", "d2");
    await sh(`evidence add drop --score full --kind stage --source lesson`);
    await sh(`topic merge keep drop`);
    expect(store.getMastery("keep")).toMatchObject({ topicId: "keep", state: "learning", currentStage: 1 });
    expect(store.getMastery("drop")).toMatchObject({ topicId: "drop", state: "learning" });
    await sh(`evidence add k2 --score partial --kind stage --source lesson`);
    await sh(`evidence add d2 --score full --kind stage --source lesson`);
    await sh(`topic merge k2 d2`);
    expect(store.getMastery("k2")).toMatchObject({ state: "learning", currentStage: 0 });
  });

  test("goals targeting the dropped topic follow the merge", async () => {
    const { sh } = fresh();
    await addTopics(sh, "keep", "drop");
    await sh(`goal add --target drop --text "do it" --why because --depth use`);
    await sh(`topic merge keep drop`);
    expect(await sh(`next do-it`)).toContain("next topic=keep");
  });

  test("errors", async () => {
    const { sh } = fresh();
    await addTopics(sh, "a", "b", "c");
    await expect(sh(`topic merge a a`)).rejects.toThrow(/itself/);
    await expect(sh(`topic merge a nope`)).rejects.toThrow(/no topic 'nope'/);
    await sh(`topic merge a b`);
    await expect(sh(`topic merge c b`)).rejects.toThrow(/merged into 'a'/);
  });
});
