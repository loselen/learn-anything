// Command table, usage and argv parsing. `execute` runs one command against a store, in-process.
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import type { Store } from "@learn-anything/core";
import pkg from "../package.json" with { type: "json" };
import { checkEnd, checkInfer, checkNext, checkStart } from "./commands/check.ts";
import { goalAdd, goalList, goalShow } from "./commands/goal.ts";
import { edgeAdd, edgeRemove, sourceAdd, sourceLink, sourceRead } from "./commands/graph.ts";
import { dueCmd, evidenceAdd, nextCmd, roadmapCmd } from "./commands/learn.ts";
import { CliError, type Output } from "./commands/output.ts";
import type { Args } from "./commands/shared.ts";
import { status } from "./commands/status.ts";
import { topicAdd, topicFind, topicMerge, topicShow, topicSplit } from "./commands/topic.ts";
import { exportCmd, importCmd, profileSet, profileShow } from "./commands/transfer.ts";
import type { Fetch } from "./page.ts";

export const VERSION = pkg.version;

type Run = (store: Store, args: Args, now: Date, fetch: Fetch) => Output | Promise<Output>;

interface Command {
  options?: ParseArgsOptionsConfig;
  /** Maximum number of positional arguments. */
  maxArgs: number;
  run: Run;
}

const str = { type: "string" } as const;
const strs = { type: "string", multiple: true } as const;
const bool = { type: "boolean" } as const;

const COMMANDS: Record<string, Command> = {
  status: { maxArgs: 0, run: status },
  "goal add": { options: { target: str, text: str, why: str, depth: str }, maxArgs: 0, run: goalAdd },
  "goal list": { maxArgs: 0, run: goalList },
  "goal show": { maxArgs: 1, run: goalShow },
  "topic add": { options: { title: str, "can-do": str, subject: str, stage: strs }, maxArgs: 0, run: topicAdd },
  "topic find": { maxArgs: Infinity, run: topicFind },
  "topic show": { maxArgs: 1, run: topicShow },
  "topic split": { options: { stage: str, title: str, "can-do": str, "stage-text": strs }, maxArgs: 1, run: topicSplit },
  "topic merge": { maxArgs: 2, run: topicMerge },
  "edge add": { options: { source: str, locator: str, quote: str, encompass: str }, maxArgs: 2, run: edgeAdd },
  "edge remove": { maxArgs: 2, run: edgeRemove },
  "source add": {
    options: { title: str, url: str, tier: str, authors: str, publisher: str, license: str, "archive-url": str, locator: str, outline: str },
    maxArgs: 0,
    run: sourceAdd,
  },
  "source read": { maxArgs: 1, run: sourceRead },
  "source link": { options: { role: str, locator: str }, maxArgs: 2, run: sourceLink },
  "evidence add": {
    options: { score: str, kind: str, source: str, hints: str, note: str, goal: str },
    maxArgs: 1,
    run: evidenceAdd,
  },
  next: { maxArgs: 1, run: nextCmd },
  due: { options: { goal: str }, maxArgs: 0, run: dueCmd },
  roadmap: { options: { save: bool, reason: str }, maxArgs: 1, run: roadmapCmd },
  "check start": { options: { self: str }, maxArgs: 1, run: checkStart },
  "check next": { maxArgs: 1, run: checkNext },
  "check infer": { options: { score: str }, maxArgs: 2, run: checkInfer },
  "check end": { options: { reason: str }, maxArgs: 1, run: checkEnd },
  "profile set": { options: { language: str }, maxArgs: 0, run: profileSet },
  "profile show": { maxArgs: 0, run: profileShow },
  export: { options: { out: str }, maxArgs: 0, run: exportCmd },
  import: { maxArgs: 1, run: importCmd },
};

export const COMMAND_NAMES = Object.keys(COMMANDS);

/** The `--` options a command accepts, without the global ones. */
export function commandOptions(name: string): string[] {
  return Object.keys(COMMANDS[name]?.options ?? {});
}

const SCORE = "full|partial|misconception|unsure";
export const USAGE = `learn ${VERSION}: the learner map behind the learn-anything skills

Usage: learn <command> [args] [--json]

  status                       session-start summary (≤ 25 lines)
  goal add --target <topic> --text <can-do sentence> --why <text> --depth gist|use|master
  goal list
  goal show <goal>
  topic add --title <t> --can-do <text> --subject <s> --stage <text> (2–3 times)
  topic find <text>
  topic show <topic>
  topic split <topic> --stage <n> --title <t> --can-do <text> --stage-text <text> (2–3 times)
  topic merge <keep> <drop>
  edge add <topic> <prereq> [--source <source> --locator <text> --quote <verbatim text>] [--encompass <0-1>]
  edge remove <topic> <prereq>
  source add --title <t> --url <url> --tier A|B|C --outline <TOC or unit order> [--authors <a>] [--publisher <p>]
             [--license <l>] [--archive-url <url>] [--locator <text>]
  source read <source | url>   saved page text of a source, or a page fetched now (saves nothing)
  source link <topic> <source> --role defines|teaches|prereq_evidence|exercise [--locator <text>]
  evidence add <topic> --score ${SCORE} --kind stage|transfer|confirm
             --source lesson|review [--hints <n>] [--note <text>] [--goal <goal>]
  next <goal>
  due [--goal <goal>]
  roadmap <goal> [--save --reason <text>]
  check start <goal> [--self low|mid|high]
  check next <goal>
  check infer <goal> <topic> --score ${SCORE}
  check end <goal> [--reason skipped]
  profile set --language <code>
  profile show
  export [--out <file>]
  import <file>                into an empty database only

Options:
  --json         JSON output
  -h, --help     Show this help
  -v, --version  Show version

Edges read "<topic> requires <prereq>". Stages are numbered from 1.`;

export type Parsed =
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "run"; name: string; command: Command; args: Args; json: boolean };

export function parse(input: readonly string[]): Parsed {
  // --json is global, so it may also come before the command.
  const leadingJson = input.findIndex((a) => a !== "--json");
  const argv = leadingJson === -1 ? [] : input.slice(leadingJson);
  const jsonFirst = leadingJson !== 0 && input.length > 0;
  const [first, second] = argv;
  if (first === undefined || first === "-h" || first === "--help") return { kind: "help" };
  if (first === "-v" || first === "--version") return { kind: "version" };

  const pair = second === undefined ? undefined : `${first} ${second}`;
  const name = pair !== undefined && pair in COMMANDS ? pair : first in COMMANDS ? first : null;
  if (name === null) {
    const isGroup = COMMAND_NAMES.some((n) => n.startsWith(`${first} `));
    const shown = isGroup && second !== undefined && !second.startsWith("-") ? `${first} ${second}` : first;
    throw new CliError(`unknown command '${shown}' (see: learn --help)`);
  }
  const command = COMMANDS[name] as Command;
  let parsed;
  try {
    parsed = parseArgs({
      args: argv.slice(name.split(" ").length),
      options: { ...command.options, json: bool, help: { type: "boolean", short: "h" } },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    const unknown = /Unknown option '([^']+)'/.exec((error as Error).message)?.[1];
    const message = unknown === undefined ? (error as Error).message : `unknown option '${unknown}' for '${name}'`;
    throw new CliError(`${message} (see: learn --help)`);
  }
  const { values, positionals } = parsed;
  if (values["help"] === true) return { kind: "help" };
  if (positionals.length > command.maxArgs) {
    throw new CliError(`too many arguments for '${name}': ${positionals.slice(command.maxArgs).join(" ")}`);
  }
  return { kind: "run", name, command, args: { positionals, values }, json: jsonFirst || values["json"] === true };
}

export interface Execution {
  output: Output;
  json: boolean;
}

/** Parses `argv` and runs the command against `store`, reading web pages with `fetch`. Rejects with CliError for user errors. */
export async function execute(store: Store, argv: readonly string[], now: Date, fetch: Fetch): Promise<Execution> {
  const parsed = parse(argv);
  if (parsed.kind === "help") return { output: { text: USAGE, json: { usage: USAGE } }, json: false };
  if (parsed.kind === "version") return { output: { text: VERSION, json: { version: VERSION } }, json: false };
  return { output: await parsed.command.run(store, parsed.args, now, fetch), json: parsed.json };
}
