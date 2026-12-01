// Shared fixtures for the command tests: a fresh in-memory SQLite store and an argv runner.
import { MS_PER_DAY } from "@learn-anything/core";
import { execute } from "../cli.ts";
import { SqliteStore } from "../store/sqlite-store.ts";
import type { Fetch, FetchedPage } from "../page.ts";
import type { Output } from "./output.ts";

export const T0 = new Date("2026-11-02T09:00:00Z");
/** `source add --outline` value for sources whose outline the test does not care about. */
export const OUTLINE = "1 Basics; 2 Applications";
export const at = (days: number) => new Date(T0.getTime() + days * MS_PER_DAY);

/** Text of the page the fake fetcher serves for every URL it has no other page for. */
export const PAGE_TEXT = "An open textbook page with enough text to count as readable. ".repeat(5).trim();
export const html = (body: string): FetchedPage => ({ status: 200, contentType: "text/html; charset=utf-8", body: `<html><body>${body}</body></html>` });
/** A readable page holding `text` (a quote the test needs to find) followed by PAGE_TEXT. */
export const pageWith = (text: string): FetchedPage => html(`<p>${text}</p><p>${PAGE_TEXT}</p>`);

/** A fetcher that never touches the network: `pages` by URL, PAGE_TEXT as HTML for any other URL. */
export function fakeFetch(pages: Record<string, FetchedPage | Error> = {}): Fetch {
  return async (url) => {
    const page = pages[url] ?? html(`<p>${PAGE_TEXT}</p>`);
    if (page instanceof Error) throw page;
    return page;
  };
}

export function fresh(fetch: Fetch = fakeFetch()) {
  const store = new SqliteStore(":memory:");
  const run = async (argv: string[], now: Date = T0): Promise<Output> => (await execute(store, argv, now, fetch)).output;
  /** Runs and returns the text output. */
  const sh = async (cmd: string, now: Date = T0) => (await run(split(cmd), now)).text;
  return { store, run, sh };
}

/** Splits a command line on spaces, honouring double quotes. */
export function split(cmd: string): string[] {
  return [...cmd.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2] ?? "");
}

/** Adds topics with two stages each; returns nothing. Ids equal the titles. */
export async function addTopics(sh: (cmd: string) => Promise<string>, ...ids: string[]) {
  for (const id of ids) await sh(`topic add --title ${id} --can-do "can do ${id}" --subject math --stage "${id} one" --stage "${id} two"`);
}

/** Chain a ← b ← c ← … (each requires the previous), inferred edges. */
export async function chain(sh: (cmd: string) => Promise<string>, ...ids: string[]) {
  await addTopics(sh, ...ids);
  for (let i = 1; i < ids.length; i++) await sh(`edge add ${ids[i]} ${ids[i - 1]}`);
}
