import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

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
