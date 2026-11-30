# AGENTS.md

- `skills/` holds the tutor; `skills/learn/SKILL.md` is the entry point that routes to the other skills.
- Reviews follow `CODING_STANDARDS.md`.
- Text-only changes (Markdown, no code): skip TDD and typecheck, and replace the two-agent code review with one check of the diff against the agreed plan and `CODING_STANDARDS.md`. Still run `bun test`.
