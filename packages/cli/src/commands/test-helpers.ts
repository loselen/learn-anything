// Shared fixtures for the command tests: a fresh in-memory SQLite store and an argv runner.
import { MS_PER_DAY } from "@learn-anything/core";
import { execute } from "../cli.ts";
import { SqliteStore } from "../store/sqlite-store.ts";
import type { Output } from "./output.ts";

export const T0 = new Date("2026-11-02T09:00:00Z");
/** `source add --outline` value for sources whose outline the test does not care about. */
export const OUTLINE = "1 Basics; 2 Applications";
export const at = (days: number) => new Date(T0.getTime() + days * MS_PER_DAY);

export function fresh() {
  const store = new SqliteStore(":memory:");
  const run = (argv: string[], now: Date = T0): Output => execute(store, argv, now).output;
  /** Runs and returns the text output. */
  const sh = (cmd: string, now: Date = T0) => run(split(cmd), now).text;
  return { store, run, sh };
}

/** Splits a command line on spaces, honouring double quotes. */
export function split(cmd: string): string[] {
  return [...cmd.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2] ?? "");
}

/** Adds topics with two stages each; returns nothing. Ids equal the titles. */
export function addTopics(sh: (cmd: string) => string, ...ids: string[]) {
  for (const id of ids) sh(`topic add --title ${id} --can-do "can do ${id}" --subject math --stage "${id} one" --stage "${id} two"`);
}

/** Chain a ← b ← c ← … (each requires the previous), inferred edges. */
export function chain(sh: (cmd: string) => string, ...ids: string[]) {
  addTopics(sh, ...ids);
  for (let i = 1; i < ids.length; i++) sh(`edge add ${ids[i]} ${ids[i - 1]}`);
}
