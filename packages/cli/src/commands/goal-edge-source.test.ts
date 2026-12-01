import { describe, expect, test } from "bun:test";
import { addTopics, at, chain, fakeFetch, fresh, html, OUTLINE, PAGE_TEXT, pageWith, pdf } from "./test-helpers.ts";

const QUOTE = "Before this chapter you should know a.";
/** A page that contains QUOTE. */
const QUOTE_PAGE = pageWith(QUOTE);

describe("goal add / list / show", () => {
  test("add derives bloom from depth and prints the id", async () => {
    const { store, sh } = fresh();
    await addTopics(sh, "a");
    expect(await sh(`goal add --target a --text "Read a balance sheet" --why "run my shop" --depth master`))
      .toBe("id=read-a-balance-sheet bloom=evaluate-create");
    expect(store.getGoal("read-a-balance-sheet")).toMatchObject({
      targetId: "a",
      target: "Read a balance sheet",
      why: "run my shop",
      depth: "master",
      bloom: "evaluate-create",
    });
    expect(await sh(`goal add --target a --text "Read a balance sheet" --why x --depth gist`)).toBe("id=read-a-balance-sheet-2 bloom=understand");
  });

  test("add errors", async () => {
    const { sh } = fresh();
    await addTopics(sh, "a");
    await expect(sh(`goal add --target nope --text t --why w --depth use`)).rejects.toThrow(/no topic 'nope'/);
    await expect(sh(`goal add --target a --text t --why w --depth deep`)).rejects.toThrow(/--depth must be one of gist\|use\|master/);
    await expect(sh(`goal add --target a --text t --depth use`)).rejects.toThrow(/missing --why/);
  });

  test("list: most recently touched first", async () => {
    const { sh } = fresh();
    await chain(sh, "a", "b");
    await sh(`goal add --target b --text first --why w --depth use`);
    await sh(`goal add --target a --text second --why w --depth use`, at(1));
    expect((await sh(`goal list`, at(3))).split("\n")).toEqual([
      `goal id=second target=second depth=use touched=2d mastered=0/1`,
      `goal id=first target=first depth=use touched=3d mastered=0/2`,
    ]);
    expect(await fresh().sh(`goal list`)).toBe("no goals yet");
  });

  test("show: target, why, depth, counts by state, next step", async () => {
    const { sh } = fresh();
    await chain(sh, "a", "b", "c");
    await sh(`goal add --target c --text "Do c" --why "for fun" --depth use`);
    await sh(`evidence add a --score full --kind stage --source lesson`);
    expect((await sh(`goal show do-c`)).split("\n")).toEqual([
      `goal id=do-c topic=c depth=use bloom=apply-analyze touched=0d`,
      `target="Do c"`,
      `why="for fun"`,
      `states total=3 mastered=0 learning=1 inferred-known=0 inferred-unknown=0 unknown=2`,
      `next topic=a title=a stage=2/2`,
    ]);
    await expect(sh(`goal show nope`)).rejects.toThrow(/no goal 'nope'/);
  });
});

describe("edge add / remove", () => {
  test("inferred and sourced edges", async () => {
    const { store, sh } = fresh(fakeFetch({ "https://b.org": QUOTE_PAGE }));
    await addTopics(sh, "a", "b");
    expect(await sh(`edge add b a`)).toBe("edge topic=b prereq=a evidence=inferred encompass=0");
    await sh(`source add --title Book --url https://b.org --tier A --outline "${OUTLINE}"`);
    expect(await sh(`edge add b a --source book --locator "§2" --quote "${QUOTE}" --encompass 0.5`)).toBe(`edge topic=b prereq=a evidence=book locator=§2 encompass=0.5`);
    expect(store.listAllEdges()).toEqual([
      { topicId: "b", prereqId: "a", evidence: { sourceId: "book", locator: "§2", quote: QUOTE }, encompass: 0.5 },
    ]);
    expect(await sh(`edge remove b a`)).toBe("removed topic=b prereq=a");
    await expect(sh(`edge remove b a`)).rejects.toThrow(/no edge b → a/);
  });

  test("refuses cycles with a clear message", async () => {
    const { sh } = fresh();
    await chain(sh, "a", "b", "c");
    await expect(sh(`edge add a c`)).rejects.toThrow("refused: a → c would create a cycle (c already requires a)");
    await expect(sh(`edge add a a`)).rejects.toThrow(/cycle/);
  });

  test("validation errors", async () => {
    const { sh } = fresh();
    await addTopics(sh, "a", "b");
    await expect(sh(`edge add b nope`)).rejects.toThrow(/no topic 'nope'/);
    await expect(sh(`edge add b a --source nope --locator x`)).rejects.toThrow(/no source 'nope'/);
    await sh(`source add --title Book --url https://b.org --tier A --outline "${OUTLINE}"`);
    await expect(sh(`edge add b a --source book`)).rejects.toThrow(/--locator/);
    await expect(sh(`edge add b a --locator x`)).rejects.toThrow(/--source/);
    await expect(sh(`edge add b a --encompass 2`)).rejects.toThrow(/--encompass must be a number from 0 to 1/);
  });

  test("a sourced edge needs a verbatim quote", async () => {
    const { store, sh } = fresh();
    await addTopics(sh, "a", "b");
    await sh(`source add --title "Linear Algebra Done Right" --url https://b.org --tier A --outline "${OUTLINE}"`);
    const src = `--source linear-algebra-done-right`;
    await expect(sh(`edge add b a ${src} --locator "Chapter 2, section 2.A"`)).rejects.toThrow(/--source needs --quote/);
    await expect(sh(`edge add b a --quote "${QUOTE}"`)).rejects.toThrow(/--quote needs --source/);
    await expect(sh(`edge add b a ${src} --locator "§2" --quote "see chapter 1"`)).rejects.toThrow(/--quote must be at least 20 characters/);
    await expect(sh(`edge add b a ${src} --locator "§2" --quote "Linear Algebra Done Right"`)).rejects.toThrow(/--quote must be text from the source/);
    await expect(sh(`edge add b a ${src} --locator "Chapter 2, section 2.A" --quote "Chapter 2, section 2.A"`)).rejects.toThrow(/--quote must be text from the source/);
    expect(store.listAllEdges()).toEqual([]);
  });
  test("a quote must appear in the source's saved text", async () => {
    const page = `<h1>Means</h1><p>The &ldquo;mean&rdquo; of a list \u2014 its sum divided</p><p>by its length \u2013 needs division.</p><p>${PAGE_TEXT}</p>`;
    const { store, sh } = fresh(fakeFetch({ "https://b.org": html(page) }));
    await addTopics(sh, "a", "b");
    await sh(`source add --title Book --url https://b.org --tier A --outline "${OUTLINE}"`);
    await expect(sh(`edge add b a --source book --locator "§2" --quote "The mean of a list is its average value."`))
      .rejects.toThrow("--quote is not in the saved text of source 'book'; copy it verbatim from: learn source read book");
    expect(store.listAllEdges()).toEqual([]);
    const quote = `THE 'mean' of a list - its sum divided  by its length -- needs division.`;
    await expect(sh(`edge add b a --source book --locator "§2" --quote "${quote}"`)).rejects.toThrow(/not in the saved text/);
    const loose = `the \u201cmean\u201d of a list - its sum divided   by its length \u2014 needs division.`;
    expect(await sh(`edge add b a --source book --locator "§2" --quote "${loose}"`)).toBe("edge topic=b prereq=a evidence=book locator=§2 encompass=0");
  });

  test("a quote from a source without saved text is refused", async () => {
    const { store, sh } = fresh();
    await addTopics(sh, "a", "b");
    await sh(`source add --title Old --url https://old.org --tier A --outline "${OUTLINE}"`);
    store.updateSource({ ...store.getSource("old")!, pageText: null });
    await expect(sh(`edge add b a --source old --locator "§2" --quote "${PAGE_TEXT.slice(0, 40)}"`))
      .rejects.toThrow("source 'old' has no saved page text; run learn source add again with its URL (https://old.org) first");
    expect(store.listAllEdges()).toEqual([]);
  });
});

describe("source add / link", () => {
  test("add with all fields; publisher joins the authors field", async () => {
    const { store, sh } = fresh();
    expect(await sh(`source add --title "OpenStax Algebra" --url https://openstax.org/alg --tier A --authors "Jay Abramson" --publisher "Rice University" --license "CC BY 4.0" --archive-url https://web.archive.org/x --locator "ch. 1" --outline "1 Prerequisites; 2 Equations"`))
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
      pageText: PAGE_TEXT,
      accessedAt: new Date("2026-11-02T09:00:00Z"),
    });
    await expect(sh(`source add --title X --url u --tier D --outline o`)).rejects.toThrow(/--tier must be one of A\|B\|C/);
  });

  test("add fetches the page and saves its text", async () => {
    const page = `<h1>Chapter 1</h1><p>${PAGE_TEXT}</p><script>track()</script>`;
    const { store, sh } = fresh(fakeFetch({ "https://b.org/ch1": html(page) }));
    await sh(`source add --title Book --url https://b.org/ch1 --tier A --outline "${OUTLINE}"`);
    expect(store.getSource("book")?.pageText).toBe(`Chapter 1\n${PAGE_TEXT}`);
  });

  test("add refuses a page it cannot read and saves nothing", async () => {
    const { store, sh } = fresh(fakeFetch({
      "https://x.org/blocked": { status: 403, contentType: "text/html", body: `<p>${PAGE_TEXT}</p>` },
      "https://x.org/file.zip": { status: 200, contentType: "application/zip", body: "PK" },
      "https://x.org/app": html(`<div id="root"></div><noscript>You need to enable JavaScript to run this app.</noscript><script src="app.js"></script>`),
      "https://example.invalid/": new Error("Unable to connect. Is the computer able to access the url?"),
    }));
    const add = (url: string) => sh(`source add --title S --url ${url} --tier A --outline "${OUTLINE}"`);
    await expect(add("https://x.org/blocked")).rejects.toThrow("cannot read https://x.org/blocked: HTTP 403; pick another source");
    await expect(add("https://x.org/file.zip")).rejects.toThrow(/content type application\/zip is not HTML, plain text or PDF/);
    await expect(add("https://x.org/app")).rejects.toThrow(/no readable text \(the page may need JavaScript\)/);
    await expect(add("https://example.invalid/")).rejects.toThrow(/cannot read https:\/\/example.invalid\/: Unable to connect/);
    expect(store.listSources()).toEqual([]);
  });

  test("add again with a saved URL updates that source in place", async () => {
    const pages: Record<string, ReturnType<typeof html>> = { "https://b.org": QUOTE_PAGE };
    const { store, sh } = fresh(fakeFetch(pages));
    await addTopics(sh, "a", "b");
    await sh(`source add --title Book --url https://b.org --tier B --outline "${OUTLINE}" --authors Someone --locator "ch. 1"`);
    await sh(`source link a book --role teaches`);
    await sh(`edge add b a --source book --locator "§2" --quote "${QUOTE}"`);
    pages["https://b.org"] = html(`<p>Second edition. ${PAGE_TEXT}</p>`);
    expect(await sh(`source add --title "Book 2e" --url https://b.org --tier A --outline "1 New; 2 Order"`, at(3))).toBe("id=book");
    expect(store.listSources()).toEqual([{
      id: "book",
      title: "Book 2e",
      authors: "",
      url: "https://b.org",
      license: null,
      tier: "A",
      locator: null,
      archiveUrl: null,
      outline: "1 New; 2 Order",
      pageText: `Second edition. ${PAGE_TEXT}`,
      accessedAt: at(3),
    }]);
    expect(store.listTopicSources("a").map((l) => l.sourceId)).toEqual(["book"]);
    expect(store.listAllEdges()[0]?.evidence?.sourceId).toBe("book");
  });

  test("read prints a saved source's text, or fetches a URL without saving it", async () => {
    const { store, sh, run } = fresh(fakeFetch({ "https://new.org/x": html(`<h2>New</h2><p>${PAGE_TEXT}</p>`) }));
    await sh(`source add --title Book --url https://b.org --tier A --outline "${OUTLINE}"`);
    expect(await sh(`source read book`)).toBe(PAGE_TEXT);
    expect((await run(["source", "read", "book", "--json"])).json).toEqual({ id: "book", url: "https://b.org", text: PAGE_TEXT });
    expect(await sh(`source read https://new.org/x`)).toBe(`New\n${PAGE_TEXT}`);
    expect((await run(["source", "read", "https://new.org/x", "--json"])).json).toEqual({ url: "https://new.org/x", text: `New\n${PAGE_TEXT}` });
    expect(store.listSources().map((x) => x.id)).toEqual(["book"]);
  });

  test("read prints a PDF's text with a [page N] line at the start of each page", async () => {
    const one = "Chapter one is about sets, their elements and their subsets.";
    const two = "Chapter two is about functions between two sets, maps and arrows.";
    const { sh } = fresh(fakeFetch({ "https://b.org/book.pdf": { status: 200, contentType: "application/pdf", body: pdf([one, two]) } }));
    expect(await sh(`source read https://b.org/book.pdf`)).toBe(`[page 1]\n${one}\n\n[page 2]\n${two}`);
  });

  test("read refuses a scanned PDF (no text layer) and a broken one", async () => {
    const pdfPage = (body: Uint8Array) => ({ status: 200, contentType: "application/pdf", body });
    const { sh } = fresh(fakeFetch({
      "https://b.org/scan.pdf": pdfPage(pdf(Array(20).fill(""))),
      "https://b.org/broken.pdf": pdfPage(new TextEncoder().encode("%PDF-1.4 not really a PDF")),
    }));
    await expect(sh(`source read https://b.org/scan.pdf`)).rejects.toThrow("cannot read https://b.org/scan.pdf: no readable text (the PDF may be scanned images); pick another source");
    await expect(sh(`source read https://b.org/broken.pdf`)).rejects.toThrow(/cannot read https:\/\/b.org\/broken.pdf: cannot parse the PDF \(.+\); pick another source/);
  });

  test("read errors", async () => {
    const { store, sh } = fresh(fakeFetch({ "https://x.org/blocked": { status: 403, contentType: "text/html", body: "" } }));
    const old = await sh(`source add --title Old --url https://old.org --tier A --outline "${OUTLINE}"`);
    store.updateSource({ ...store.getSource(old.replace("id=", ""))!, pageText: null });
    await expect(sh(`source read old`)).rejects.toThrow("source 'old' has no saved page text; run learn source add again with its URL (https://old.org) first");
    await expect(sh(`source read nope`)).rejects.toThrow(/no source 'nope'/);
    await expect(sh(`source read https://x.org/blocked`)).rejects.toThrow(/cannot read https:\/\/x.org\/blocked: HTTP 403/);
    await expect(sh(`source read`)).rejects.toThrow(/missing <source>/);
  });

  test("a source needs its outline", async () => {
    const { store, sh } = fresh();
    await expect(sh(`source add --title S --url https://s.org --tier A`)).rejects.toThrow(/missing --outline/);
    await expect(sh(`source add --title S --url https://s.org --tier A --outline " "`)).rejects.toThrow(/missing --outline/);
    expect(store.listSources()).toEqual([]);
  });

  test("link", async () => {
    const { store, sh } = fresh();
    await addTopics(sh, "a");
    await sh(`source add --title S --url https://s.org --tier C --outline "${OUTLINE}"`);
    expect(await sh(`source link a s --role exercise --locator "q. 3"`)).toBe(`linked topic=a source=s role=exercise locator="q. 3"`);
    expect(store.listTopicSources("a")).toEqual([{ topicId: "a", sourceId: "s", role: "exercise", locator: "q. 3" }]);
    await expect(sh(`source link a s --role reads`)).rejects.toThrow(/--role must be one of/);
    await expect(sh(`source link a nope --role teaches`)).rejects.toThrow(/no source 'nope'/);
  });
});
