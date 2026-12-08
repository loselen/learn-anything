import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const skillsDir = import.meta.dir;
const binaryPath = resolve(skillsDir, "..", "dist", "learn");

function runHelp(args: string[]): string {
  return execFileSync(binaryPath, [...args, "--help"], { encoding: "utf8" });
}

function parseCommandsSection(helpText: string): string[] {
  const lines = helpText.split("\n");
  const start = lines.findIndex((l) => l === "Commands:");
  if (start === -1) return [];
  const cmds: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.trim() === "") break;
    const m = /^\s{2}([a-z-]+)(?:\s|$)/.exec(line);
    if (m && m[1] !== "help") cmds.push(m[1]!);
  }
  return cmds;
}

const topHelp = runHelp([]);
const commandHelp = new Map<string, string>();
for (const cmd of parseCommandsSection(topHelp)) {
  const help = runHelp([cmd]);
  const subs = parseCommandsSection(help);
  if (subs.length > 0) {
    for (const sub of subs) commandHelp.set(`${cmd} ${sub}`, runHelp([cmd, sub]));
  } else {
    commandHelp.set(cmd, help);
  }
}
const COMMAND_NAMES = [...commandHelp.keys()];

const skills = readdirSync(skillsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== "learn-activity")
  .map((entry) => ({
    name: entry.name,
    text: readFileSync(join(skillsDir, entry.name, "SKILL.md"), "utf8"),
  }));

const usesActivity = /learn-activity, section|following learn-activity/;

describe("skills that give the learner an activity", () => {
  for (const skill of skills.filter((s) => usesActivity.test(s.text))) {
    test(`${skill.name} must load learn-activity first`, () => {
      expect(skill.text).toContain("**You MUST load learn-activity first**");
    });
  }

  test("learn loads learn-activity with check and teach", () => {
    const learn = skills.find((s) => s.name === "learn")!.text;
    expect(learn).toContain("**learn-check** + **learn-activity** (MUST load both)");
    expect(learn).toContain("**learn-teach** + **learn-activity** (MUST load both)");
  });
});

// Every `learn <command> ...` example in the skills, from code blocks and inline code.
const allSkills = readdirSync(skillsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap((entry) => {
    const files = ["SKILL.md", "workflows.md"]
      .map((f) => join(skillsDir, entry.name, f))
      .filter((p) => existsSync(p));
    return files.map((p) => ({ name: entry.name, text: readFileSync(p, "utf8") }));
  });
const examples = allSkills.flatMap(({ name, text }) =>
  [...text.matchAll(/^learn [^\n]+$|`(learn [^`\n]+)`/gm)]
    .map((m) => ({ skill: name, line: (m[1] ?? m[0]).trim() }))
    .filter(({ line }) => !line.startsWith("learn -")),
);

function commandOf(line: string): string | undefined {
  const words = line.split(/\s+/).slice(1);
  const pair = `${words[0]} ${words[1]}`;
  return COMMAND_NAMES.includes(pair) ? pair : COMMAND_NAMES.find((n) => n === words[0]);
}

function extractFlags(text: string): string[] {
  return [...text.matchAll(/--([a-z-]+)/g)].map((match) => match[1]!);
}

function commandOptions(name: string): string[] {
  const help = commandHelp.get(name) ?? "";
  const optionsSection = help.split("\nOptions:\n")[1] ?? "";
  return extractFlags(optionsSection);
}

// From `learn <cmd> --help`: flags outside [...] in `Usage:` are required; flags inside one [...] go together.
function usageOf(name: string): { required: string[]; groups: string[][] } {
  const help = commandHelp.get(name) ?? "";
  const usageLine = help.split("\n").find((line) => line.startsWith("Usage:")) ?? "";
  const groups = [...usageLine.matchAll(/\[([^\]]*)\]/g)].map((match) => extractFlags(match[1]!));
  return { required: extractFlags(usageLine.replace(/\[[^\]]*\]/g, "")), groups };
}

describe("skill command examples match the CLI", () => {
  for (const { skill, line } of examples) {
    test(`${skill}: ${line}`, () => {
      const name = commandOf(line);
      expect(name, "unknown command").toBeDefined();
      const used = [...line.matchAll(/--([a-z-]+)/g)].map((m) => m[1]!);
      for (const flag of used) expect(commandOptions(name!), `unknown option --${flag}`).toContain(flag);
      // A bare command name is a reference, not a runnable example.
      if (line.split(/\s+/).length === name!.split(" ").length + 1) return;
      const { required, groups } = usageOf(name!);
      for (const flag of required) expect(used, `missing required --${flag}`).toContain(flag);
      for (const group of groups.filter((g) => g.some((f) => used.includes(f)))) {
        for (const flag of group) expect(used, `--${flag} goes with --${group.join(", --")}`).toContain(flag);
      }
    });
  }
});
