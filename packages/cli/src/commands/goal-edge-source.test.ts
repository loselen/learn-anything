import { describe, expect, test } from "bun:test";
import { addTopics, at, chain, fresh, OUTLINE } from "./test-helpers.ts";

const QUOTE = "Before this chapter you should know a.";

describe("goal add / list / show", () => {
  test("add derives bloom from depth and prints the id", () => {
    const { store, sh } = fresh();
    addTopics(sh, "a");
    expect(sh(`goal add --target a --text "Read a balance sheet" --why "run my shop" --depth master`))
      .toBe("id=read-a-balance-sheet bloom=evaluate-create");
    expect(store.getGoal("read-a-balance-sheet")).toMatchObject({
      targetId: "a",
      target: "Read a balance sheet",
      why: "run my shop",
      depth: "master",
      bloom: "evaluate-create",
    });
    expect(sh(`goal add --target a --text "Read a balance sheet" --why x --depth gist`)).toBe("id=read-a-balance-sheet-2 bloom=understand");
  });

  test("add errors", () => {
    const { sh } = fresh();
    addTopics(sh, "a");
    expect(() => sh(`goal add --target nope --text t --why w --depth use`)).toThrow(/no topic 'nope'/);
    expect(() => sh(`goal add --target a --text t --why w --depth deep`)).toThrow(/--depth must be one of gist\|use\|master/);
    expect(() => sh(`goal add --target a --text t --depth use`)).toThrow(/missing --why/);
  });

  test("list: most recently touched first", () => {
    const { sh } = fresh();
    chain(sh, "a", "b");
    sh(`goal add --target b --text first --why w --depth use`);
    sh(`goal add --target a --text second --why w --depth use`, at(1));
    expect(sh(`goal list`, at(3)).split("\n")).toEqual([
      `goal id=second target=second depth=use touched=2d mastered=0/1`,
      `goal id=first target=first depth=use touched=3d mastered=0/2`,
    ]);
    expect(fresh().sh(`goal list`)).toBe("no goals yet");
  });

  test("show: target, why, depth, counts by state, next step", () => {
    const { sh } = fresh();
    chain(sh, "a", "b", "c");
    sh(`goal add --target c --text "Do c" --why "for fun" --depth use`);
    sh(`evidence add a --score full --kind stage --source lesson`);
    expect(sh(`goal show do-c`).split("\n")).toEqual([
      `goal id=do-c topic=c depth=use bloom=apply-analyze touched=0d`,
      `target="Do c"`,
      `why="for fun"`,
      `states total=3 mastered=0 learning=1 inferred-known=0 inferred-unknown=0 unknown=2`,
      `next topic=a title=a stage=2/2`,
    ]);
    expect(() => sh(`goal show nope`)).toThrow(/no goal 'nope'/);
  });
});

describe("edge add / remove", () => {
  test("inferred and sourced edges", () => {
    const { store, sh } = fresh();
    addTopics(sh, "a", "b");
    expect(sh(`edge add b a`)).toBe("edge topic=b prereq=a evidence=inferred encompass=0");
    sh(`source add --title Book --url https://b.org --tier A --outline "${OUTLINE}"`);
    expect(sh(`edge add b a --source book --locator "§2" --quote "${QUOTE}" --encompass 0.5`)).toBe(`edge topic=b prereq=a evidence=book locator=§2 encompass=0.5`);
    expect(store.listAllEdges()).toEqual([
      { topicId: "b", prereqId: "a", evidence: { sourceId: "book", locator: "§2", quote: QUOTE }, encompass: 0.5 },
    ]);
    expect(sh(`edge remove b a`)).toBe("removed topic=b prereq=a");
    expect(() => sh(`edge remove b a`)).toThrow(/no edge b → a/);
  });

  test("refuses cycles with a clear message", () => {
    const { sh } = fresh();
    chain(sh, "a", "b", "c");
    expect(() => sh(`edge add a c`)).toThrow("refused: a → c would create a cycle (c already requires a)");
    expect(() => sh(`edge add a a`)).toThrow(/cycle/);
  });

  test("validation errors", () => {
    const { sh } = fresh();
    addTopics(sh, "a", "b");
    expect(() => sh(`edge add b nope`)).toThrow(/no topic 'nope'/);
    expect(() => sh(`edge add b a --source nope --locator x`)).toThrow(/no source 'nope'/);
    sh(`source add --title Book --url https://b.org --tier A --outline "${OUTLINE}"`);
    expect(() => sh(`edge add b a --source book`)).toThrow(/--locator/);
    expect(() => sh(`edge add b a --locator x`)).toThrow(/--source/);
    expect(() => sh(`edge add b a --encompass 2`)).toThrow(/--encompass must be a number from 0 to 1/);
  });

  test("a sourced edge needs a verbatim quote", () => {
    const { store, sh } = fresh();
    addTopics(sh, "a", "b");
    sh(`source add --title "Linear Algebra Done Right" --url https://b.org --tier A --outline "${OUTLINE}"`);
    const src = `--source linear-algebra-done-right`;
    expect(() => sh(`edge add b a ${src} --locator "Chapter 2, section 2.A"`)).toThrow(/--source needs --quote/);
    expect(() => sh(`edge add b a --quote "${QUOTE}"`)).toThrow(/--quote needs --source/);
    expect(() => sh(`edge add b a ${src} --locator "§2" --quote "see chapter 1"`)).toThrow(/--quote must be at least 20 characters/);
    expect(() => sh(`edge add b a ${src} --locator "§2" --quote "Linear Algebra Done Right"`)).toThrow(/--quote must be text from the source/);
    expect(() => sh(`edge add b a ${src} --locator "Chapter 2, section 2.A" --quote "Chapter 2, section 2.A"`)).toThrow(/--quote must be text from the source/);
    expect(store.listAllEdges()).toEqual([]);
  });
});

describe("source add / link", () => {
  test("add with all fields; publisher joins the authors field", () => {
    const { store, sh } = fresh();
    expect(sh(`source add --title "OpenStax Algebra" --url https://openstax.org/alg --tier A --authors "Jay Abramson" --publisher "Rice University" --license "CC BY 4.0" --archive-url https://web.archive.org/x --locator "ch. 1" --outline "1 Prerequisites; 2 Equations"`))
      .toBe("id=openstax-algebra");
    expect(store.getSource("openstax-algebra")).toEqual({
      id: "openstax-algebra",
      title: "OpenStax Algebra",
      authors: "Jay Abramson; Rice University",
      url: "https://openstax.org/alg",
      license: "CC BY 4.0",
      tier: "A",
      locator: "ch. 1",
      archiveUrl: "https://web.archive.org/x",
      outline: "1 Prerequisites; 2 Equations",
      accessedAt: new Date("2026-11-02T09:00:00Z"),
    });
    expect(() => sh(`source add --title X --url u --tier D --outline o`)).toThrow(/--tier must be one of A\|B\|C/);
  });

  test("a source needs its outline", () => {
    const { store, sh } = fresh();
    expect(() => sh(`source add --title S --url https://s.org --tier A`)).toThrow(/missing --outline/);
    expect(() => sh(`source add --title S --url https://s.org --tier A --outline " "`)).toThrow(/missing --outline/);
    expect(store.listSources()).toEqual([]);
  });

  test("link", () => {
    const { store, sh } = fresh();
    addTopics(sh, "a");
    sh(`source add --title S --url https://s.org --tier C --outline "${OUTLINE}"`);
    expect(sh(`source link a s --role exercise --locator "q. 3"`)).toBe(`linked topic=a source=s role=exercise locator="q. 3"`);
    expect(store.listTopicSources("a")).toEqual([{ topicId: "a", sourceId: "s", role: "exercise", locator: "q. 3" }]);
    expect(() => sh(`source link a s --role reads`)).toThrow(/--role must be one of/);
    expect(() => sh(`source link a nope --role teaches`)).toThrow(/no source 'nope'/);
  });
});
