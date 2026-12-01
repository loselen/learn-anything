// One realistic learner flow, driven through the command layer against a real SQLite store.
import { expect, test } from "bun:test";
import { at, fakeFetch, fresh, html, OUTLINE, PAGE_TEXT } from "./commands/test-helpers.ts";

test("map → check → teach → mastery → review → status", async () => {
  const page = `<h2>ch. 1</h2><p>Addition builds on counting forward.</p><h2>ch. 2</h2><p>Multiplication is repeated addition.</p><p>${PAGE_TEXT}</p>`;
  const { store, sh, run } = fresh(fakeFetch({ "https://example.org/arith": html(page) }));

  // Map: five topics from a source, a goal on the last one.
  const add = async (title: string, canDo: string) =>
    (await sh(`topic add --title "${title}" --can-do "${canDo}" --subject math --stage "${title} basics" --stage "${title} harder"`)).replace("id=", "");
  const counting = await add("Counting", "Given a set, count it");
  const addition = await add("Addition", "Given two numbers, add them");
  const multiplication = await add("Multiplication", "Given two numbers, multiply them");
  const fractions = await add("Fractions", "Given a fraction, explain what it means");
  const adding = await add("Adding fractions", "Given two fractions, add them");
  expect(adding).toBe("adding-fractions");
  const book = (await sh(`source add --title "Open Arithmetic" --url https://example.org/arith --tier A --outline "${OUTLINE}" --authors "Open Uni"`)).replace("id=", "");
  await sh(`edge add ${addition} ${counting} --source ${book} --locator "ch. 1" --quote "Addition builds on counting forward." --encompass 0.5`);
  await sh(`edge add ${multiplication} ${addition} --source ${book} --locator "ch. 2" --quote "Multiplication is repeated addition." --encompass 0.5`);
  await sh(`edge add ${fractions} ${multiplication}`);
  await sh(`edge add ${adding} ${fractions} --encompass 0.8`);
  await sh(`edge add ${adding} ${addition}`);
  await sh(`source link ${adding} ${book} --role teaches --locator "ch. 5"`);
  expect((await sh(`topic find "add fractions"`)).split("\n")[0]).toStartWith(`topic id=${adding} `);
  const goal = (await sh(`goal add --target ${adding} --text "Add fractions for recipes" --why "cooking" --depth use`)).split(" ")[0]?.replace("id=", "");
  expect(goal).toBe("add-fractions-for-recipes");
  expect((await sh(`roadmap ${goal} --save --reason initial`)).split("\n").at(-1)).toBe("saved version=1 reason=initial");

  // Check: probe until it stops, answering "known" up to multiplication.
  expect(await sh(`check start ${goal}`)).toBe(`check started goal=${goal} topics=5`);
  const knows = new Set([counting, addition, multiplication]);
  for (let i = 0; i < 5; i++) {
    const probe = await sh(`check next ${goal}`);
    if (probe.startsWith("stop=")) break;
    const id = /probe id=(\S+)/.exec(probe)?.[1] ?? "";
    expect(probe).toContain(`progress="${i + 1} of up to 5"`);
    await sh(`check infer ${goal} ${id} --score ${knows.has(id) ? "full" : "misconception"}`);
  }
  const end = (await sh(`check end ${goal}`)).split("\n");
  expect(end[1]).toBe(`known=${counting},${addition},${multiplication}`);
  expect(end[2]).toBe(`unknown=${fractions},${adding}`);

  // Teach: next is fractions, with nothing due yet.
  expect((await sh(`next ${goal}`)).split("\n").slice(0, 4)).toEqual([
    `next topic=${fractions} title=Fractions stage=1/2`,
    `can_do="Given a fraction, explain what it means"`,
    `stage_text="Fractions basics"`,
    `confirm id=${multiplication} title=Multiplication state=inferred-known`,
  ]);
  expect(await sh(`evidence add ${fractions} --score full --kind stage --source lesson --goal ${goal}`, at(0.1))).toBe(`topic id=${fractions} state=learning stage=2/2`);
  expect(await sh(`evidence add ${fractions} --score full --kind stage --source lesson --goal ${goal}`, at(0.2))).toBe(`topic id=${fractions} state=learning stage=transfer`);
  // All stages passed: adding fractions opens today; the transfer task waits for a later UTC day.
  expect((await sh(`next ${goal}`, at(0.2))).split("\n").slice(0, 2)).toEqual([
    `transfer_pending id=${fractions} ready=2026-11-03`,
    `next topic=${adding} title="Adding fractions" stage=1/2`,
  ]);
  expect((await sh(`next ${goal}`, at(1))).split("\n")[0]).toBe(`next topic=${fractions} title=Fractions stage=transfer`);
  // Transfer task in a later session masters it.
  expect(await sh(`evidence add ${fractions} --score full --kind transfer --source lesson --goal ${goal}`, at(1))).toBe(`topic id=${fractions} state=mastered stage=done\nmastered=yes`);
  expect((await sh(`next ${goal}`, at(1))).split("\n")).toEqual([
    `next topic=${adding} title="Adding fractions" stage=1/2`,
    `can_do="Given two fractions, add them"`,
    `stage_text="Adding fractions basics"`,
    `confirm id=${addition} title=Addition state=inferred-known`,
    `source id=${book} role=teaches title="Open Arithmetic" url=https://example.org/arith locator="ch. 5"`,
  ]);

  // Later: fractions is due and is the review to do first.
  expect((await sh(`due --goal ${goal}`, at(6))).split("\n")).toEqual([
    "due=1",
    expect.stringMatching(new RegExp(`^topic id=${fractions} title=Fractions retrievability=0\\.8\\d$`)),
    expect.stringMatching(new RegExp(`^review id=${fractions} `)),
  ]);
  expect((await sh(`next ${goal}`, at(6))).split("\n")[0]).toStartWith(`review id=${fractions} `);
  const stabilityBefore = store.getMastery(fractions)?.stability ?? 0;
  await sh(`evidence add ${fractions} --score full --kind transfer --source review --goal ${goal}`, at(6));
  expect(store.getMastery(fractions)?.stability).toBeGreaterThan(stabilityBefore);
  // Passing a stage of the advanced topic flows implicit credit to fractions.
  expect(await sh(`evidence add ${adding} --score full --kind stage --source lesson --goal ${goal}`, at(7))).toBe(`topic id=${adding} state=learning stage=2/2\ncredited id=${fractions}`);

  // Status at the start of the next session.
  expect((await sh(`status`, at(8))).split("\n")).toEqual([
    `goal id=${goal} target="Add fractions for recipes" touched=1d mastered=1/5`,
    `next goal=${goal} topic=${adding} title="Adding fractions" stage=2/2`,
    "due=0",
  ]);
  const json = (await run(["status", "--json"], at(8))).json as { goals: { mastered: number }[] };
  expect(json.goals[0]?.mastered).toBe(1);
  expect(store.listEvidence(fractions).map((e) => e.source)).toEqual(["check", "lesson", "lesson", "lesson", "review", "implicit"]);
});
