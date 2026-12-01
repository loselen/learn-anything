import { describe, expect, test } from "bun:test";
import { COMMAND_NAMES, USAGE, execute, parse } from "./cli.ts";
import { addTopics, fakeFetch, fresh } from "./commands/test-helpers.ts";

describe("argument parsing", () => {
  test("help and version need no store", () => {
    expect(parse([])).toEqual({ kind: "help" });
    expect(parse(["-h"])).toEqual({ kind: "help" });
    expect(parse(["goal", "add", "--help"])).toEqual({ kind: "help" });
    expect(parse(["-v"])).toEqual({ kind: "version" });
    expect(parse(["--version"])).toEqual({ kind: "version" });
  });

  test("usage lists every command in at most 40 lines", () => {
    const lines = USAGE.split("\n");
    expect(lines.length).toBeLessThanOrEqual(40);
    for (const name of COMMAND_NAMES) expect(USAGE).toContain(`  ${name}`);
  });

  test("--json anywhere selects JSON output", async () => {
    const { store, sh } = fresh();
    await addTopics(sh, "a");
    const result = await execute(store, ["topic", "show", "a", "--json"], new Date(), fakeFetch());
    expect(result.json).toBe(true);
    expect(result.output.json).toMatchObject({ id: "a", state: "unknown" });
    expect((await execute(store, ["--json", "topic", "show", "a"], new Date(), fakeFetch())).json).toBe(true);
  });

  test("unknown commands and options are clear errors", () => {
    expect(() => parse(["fly"])).toThrow("unknown command 'fly' (see: learn --help)");
    expect(() => parse(["goal", "fly"])).toThrow("unknown command 'goal fly' (see: learn --help)");
    expect(() => parse(["status", "--colour"])).toThrow("unknown option '--colour' for 'status' (see: learn --help)");
    expect(() => parse(["status", "extra"])).toThrow(/too many arguments/);
  });
});
