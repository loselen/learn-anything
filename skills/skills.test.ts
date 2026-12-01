import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { COMMAND_NAMES, USAGE, commandOptions } from "../packages/cli/src/cli.ts";

const skillsDir = import.meta.dir;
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
  .map((entry) => ({ name: entry.name, text: readFileSync(join(skillsDir, entry.name, "SKILL.md"), "utf8") }));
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

// From `learn --help`: flags outside [...] are required; flags inside one [...] go together.
function usageOf(name: string): { required: string[]; groups: string[][] } {
  const lines = USAGE.split("\n");
  const start = lines.findIndex((l) => l.startsWith(`  ${name} `) || l === `  ${name}`);
  let text = lines[start]!;
  for (let i = start + 1; lines[i]?.startsWith("             "); i++) text += ` ${lines[i]}`;
  const flags = (s: string) => [...s.matchAll(/--([a-z-]+)/g)].map((m) => m[1]!);
  const groups = [...text.matchAll(/\[([^\]]*)\]/g)].map((m) => flags(m[1]!));
  return { required: flags(text.replace(/\[[^\]]*\]/g, "")), groups };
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
