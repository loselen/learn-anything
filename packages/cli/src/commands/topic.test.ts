import { describe, expect, test } from "bun:test";
import { addTopics, at, chain, fresh, OUTLINE } from "./test-helpers.ts";

describe("topic add", () => {
  test("creates the topic and prints its slug id", () => {
    const { store, sh, run } = fresh();
    expect(sh(`topic add --title "Adding Fractions" --can-do "Given two fractions, add them" --subject math --stage "same denominator" --stage "different denominators"`)).toBe("id=adding-fractions");
    expect(store.getTopic("adding-fractions")).toMatchObject({
      title: "Adding Fractions",
      canDo: "Given two fractions, add them",
      subject: "math",
      stages: ["same denominator", "different denominators"],
      mergedInto: null,
    });
    expect(run(["topic", "add", "--title", "Adding fractions", "--can-do", "x", "--subject", "m", "--stage", "1", "--stage", "2"]).json).toEqual({ id: "adding-fractions-2" });
  });

  test("ids are short kebab-case slugs without accents", () => {
    const { sh } = fresh();
    expect(sh(`topic add --title "Élan vital: a very long title that keeps going and going" --can-do x --subject s --stage a --stage b`))
      .toBe("id=elan-vital-a-very-long-title-that-keeps");
  });

  test("needs 2–3 stages and every required field", () => {
    const { sh } = fresh();
    expect(() => sh(`topic add --title T --can-do x --subject s --stage only`)).toThrow(/2–3 --stage/);
    expect(() => sh(`topic add --title T --can-do x --subject s --stage 1 --stage 2 --stage 3 --stage 4`)).toThrow(/2–3 --stage/);
    expect(() => sh(`topic add --can-do x --subject s --stage 1 --stage 2`)).toThrow(/missing --title/);
  });
});

describe("topic find", () => {
  test("top 5 candidates, one line each, with state", () => {
    const { sh } = fresh();
    for (let i = 1; i <= 7; i++) sh(`topic add --title "fractions ${i}" --can-do "add fractions ${i}" --subject m --stage a --stage b`);
    const lines = sh(`topic find fractions`).split("\n");
    expect(lines).toHaveLength(5);
    expect(lines[0]).toMatch(/^topic id=fractions-\d title="fractions \d" can_do="add fractions \d" state=unknown$/);
  });

  test("no matches", () => {
    const { sh } = fresh();
    expect(sh(`topic find violin`)).toBe("no matches");
  });
});

describe("topic show", () => {
  test("state, stage, edges, sources, evidence", () => {
    const { sh } = fresh();
    chain(sh, "a", "b", "c");
    sh(`source add --title "Open Algebra" --url https://example.org/alg --tier A --outline "${OUTLINE}" --authors "Uni X"`);
    sh(`source link b open-algebra --role teaches --locator "ch. 2"`);
    sh(`evidence add b --score full --kind stage --source lesson --note "nice"`);
    expect(sh(`topic show b`).split("\n")).toEqual([
      `topic id=b title=b subject=math state=learning stage=2/2`,
      `can_do="can do b"`,
      `stage_text="b two"`,
      `prereq id=a state=unknown edge=inferred`,
      `dependent id=c state=unknown`,
      `source id=open-algebra role=teaches locator="ch. 2"`,
      `evidence at=2026-11-02 source=lesson kind=stage stage=1 score=full hints=0 note=nice`,
    ]);
  });

  test("sourced edges without a quote are marked unverified", () => {
    const { store, sh } = fresh();
    addTopics(sh, "a", "b", "c");
    sh(`source add --title Book --url https://b.org --tier A --outline "${OUTLINE}"`);
    sh(`edge add c a --source book --locator "§1" --quote "Readers should already know a well."`);
    store.addEdge({ topicId: "c", prereqId: "b", evidence: { sourceId: "book", locator: "§2", quote: null }, encompass: 0 });
    expect(sh(`topic show c`).split("\n").filter((l) => l.startsWith("prereq"))).toEqual([
      `prereq id=a state=unknown edge=book`,
      `prereq id=b state=unknown edge=book unverified`,
    ]);
  });

  test("mastered topics show stability, retrievability and due date; at most 5 evidence rows", () => {
    const { sh } = fresh();
    addTopics(sh, "a");
    sh(`evidence add a --score partial --kind stage --source lesson`);
    sh(`evidence add a --score full --kind stage --source lesson`);
    sh(`evidence add a --score full --kind stage --source lesson`);
    sh(`evidence add a --score full --kind transfer --source lesson`, at(1));
    const lines = sh(`topic show a`, at(2)).split("\n");
    expect(lines[0]).toBe(`topic id=a title=a subject=math state=mastered stage=done`);
    expect(lines).toContain(`memory stability=3.00 retrievability=0.96 due=2026-11-06`);
    expect(lines.filter((l) => l.startsWith("evidence "))).toHaveLength(4);
    sh(`evidence add a --score full --kind stage --source review`, at(2));
    sh(`evidence add a --score full --kind stage --source review`, at(3));
    expect(sh(`topic show a`, at(3)).split("\n").filter((l) => l.startsWith("evidence "))).toHaveLength(5);
  });

  test("unknown id", () => {
    const { sh } = fresh();
    expect(() => sh(`topic show nope`)).toThrow(/no topic 'nope'/);
  });
});

describe("topic split", () => {
  test("promotes a stage to a new prerequisite topic", () => {
    const { store, sh } = fresh();
    sh(`topic add --title big --can-do "do big" --subject m --stage one --stage two --stage three`);
    expect(sh(`topic split big --stage 2 --title "Part two" --can-do "do two" --stage-text "two a" --stage-text "two b"`))
      .toBe("id=part-two\ntopic id=big stages=2 stage=1/2");
    expect(store.getTopic("big")?.stages).toEqual(["one", "three"]);
    expect(store.getTopic("part-two")).toMatchObject({ subject: "m", stages: ["two a", "two b"] });
    expect(store.listAllEdges()).toEqual([{ topicId: "big", prereqId: "part-two", evidence: null, encompass: 0 }]);
  });

  test("keeps the learner's place in the original topic", () => {
    const { store, sh } = fresh();
    sh(`topic add --title big --can-do "do big" --subject m --stage one --stage two --stage three`);
    sh(`evidence add big --score full --kind stage --source lesson`);
    sh(`evidence add big --score full --kind stage --source lesson`); // now at stage 3 (index 2)
    sh(`topic split big --stage 3 --title later --can-do x --stage-text a --stage-text b`);
    expect(store.getMastery("big")?.currentStage).toBe(2); // stage removed at/after the current one: unchanged → transfer
    sh(`topic add --title big2 --can-do "do big" --subject m --stage one --stage two --stage three`);
    sh(`evidence add big2 --score full --kind stage --source lesson`);
    sh(`evidence add big2 --score full --kind stage --source lesson`);
    sh(`topic split big2 --stage 1 --title earlier --can-do x --stage-text a --stage-text b`);
    expect(store.getMastery("big2")?.currentStage).toBe(1); // a passed stage removed: back one
    expect(sh(`topic show big2`).split("\n")[0]).toContain("stage=2/2");
  });

  test("errors: bad index, last stage, stage-text count", () => {
    const { sh } = fresh();
    addTopics(sh, "a");
    expect(() => sh(`topic split a --stage 3 --title t --can-do x --stage-text 1 --stage-text 2`)).toThrow(/--stage must be 1–2/);
    expect(() => sh(`topic split a --stage 1 --title t --can-do x --stage-text 1`)).toThrow(/2–3 --stage-text/);
    sh(`topic split a --stage 1 --title t --can-do x --stage-text 1 --stage-text 2`);
    expect(() => sh(`topic split a --stage 1 --title u --can-do x --stage-text 1 --stage-text 2`)).toThrow(/only one stage/);
  });
});

describe("topic merge", () => {
  test("repoints edges and links, hides the dropped topic, keeps its evidence", () => {
    const { store, sh } = fresh();
    addTopics(sh, "keep", "drop", "base", "top", "other");
    sh(`edge add drop base`);
    sh(`edge add top drop`);
    sh(`edge add keep other`);
    sh(`source add --title S --url https://s.org --tier B --outline "${OUTLINE}"`);
    sh(`source link drop s --role defines`);
    sh(`evidence add drop --score full --kind stage --source lesson`);
    const out = sh(`topic merge keep drop`).split("\n");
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
    expect(sh(`topic find drop`)).toBe("no matches");
    expect(sh(`topic show drop`)).toContain("merged_into=keep");
  });

  test("skips edges that would duplicate, self-loop or cycle", () => {
    const { store, sh } = fresh();
    addTopics(sh, "keep", "drop", "x", "y");
    sh(`edge add keep x`);
    sh(`edge add drop x`); // duplicate after repointing
    sh(`edge add drop keep`); // self-edge after repointing
    sh(`edge add y keep`);
    sh(`edge add drop y`); // keep requires y, but y requires keep: cycle
    const out = sh(`topic merge keep drop`).split("\n");
    expect(out).toContain("skipped topic=keep prereq=x reason=duplicate");
    expect(out).toContain("skipped topic=keep prereq=keep reason=self");
    expect(out).toContain("skipped topic=keep prereq=y reason=cycle");
    expect(store.listAllEdges().map((e) => `${e.topicId}>${e.prereqId}`).sort()).toEqual(["keep>x", "y>keep"]);
  });

  test("copies the dropped topic's mastery when the kept one has none or is unknown", () => {
    const { store, sh } = fresh();
    addTopics(sh, "keep", "drop", "k2", "d2");
    sh(`evidence add drop --score full --kind stage --source lesson`);
    sh(`topic merge keep drop`);
    expect(store.getMastery("keep")).toMatchObject({ topicId: "keep", state: "learning", currentStage: 1 });
    expect(store.getMastery("drop")).toMatchObject({ topicId: "drop", state: "learning" });
    sh(`evidence add k2 --score partial --kind stage --source lesson`);
    sh(`evidence add d2 --score full --kind stage --source lesson`);
    sh(`topic merge k2 d2`);
    expect(store.getMastery("k2")).toMatchObject({ state: "learning", currentStage: 0 });
  });

  test("goals targeting the dropped topic follow the merge", () => {
    const { sh } = fresh();
    addTopics(sh, "keep", "drop");
    sh(`goal add --target drop --text "do it" --why because --depth use`);
    sh(`topic merge keep drop`);
    expect(sh(`next do-it`)).toContain("next topic=keep");
  });

  test("errors", () => {
    const { sh } = fresh();
    addTopics(sh, "a", "b", "c");
    expect(() => sh(`topic merge a a`)).toThrow(/itself/);
    expect(() => sh(`topic merge a nope`)).toThrow(/no topic 'nope'/);
    sh(`topic merge a b`);
    expect(() => sh(`topic merge c b`)).toThrow(/merged into 'a'/);
  });
});
