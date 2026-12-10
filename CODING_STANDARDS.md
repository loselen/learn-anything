# Coding standards

Read during review. These are judgement calls; mechanical rules live in tests (`skills/skills.test.ts`).

## Skill text (`skills/*/SKILL.md`)

- **Only what was asked.** A change adds exactly what the task or agreed plan asked for. Flag any added sentence, rationale, example or rule nobody asked for.
- **Critical rules are repeated on purpose.** A rule the model must never skip (such as loading learn-activity) may appear in the orchestrator and in each phase skill. Don't flag that repetition as duplication.
- **Purpose, not counts.** Skill text states what a rule is for and lets the agent judge, not a count, range or fixed sequence ("probe until you know where the learner's knowledge ends", not "3–6 probes"). Descriptions of CLI output and CLI-owned scheduling are exempt.
- **MUST is for never-skip rules.** Capitalised MUST marks only rules the model must never skip. Everything else uses plain bold imperatives, like the surrounding text.
