# AGENTS.md

- `skills/` holds the tutor; `skills/learn/SKILL.md` is the entry point that routes to the other skills.
- Reviews follow `CODING_STANDARDS.md`.
- Text-only changes (Markdown, no code): skip TDD and typecheck, and replace the two-agent code review with one check of the diff against the agreed plan and `CODING_STANDARDS.md`. Still run `bun test`.
- Run the CLI by hand (`bun packages/cli/src/main.ts`, `dist/learn`) with `LEARN_HOME` set to a temp folder. Without it, `learn` opens and migrates the real learner database, and the installed older binary then refuses that database.
