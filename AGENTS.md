# AGENTS.md

- `skills/` holds the tutor; `skills/learn/SKILL.md` is the entry point that routes to the other skills.
- Reviews follow `CODING_STANDARDS.md`.
- `docs/spec.md` and `README.md` restate the skill rules: when a skill changes, update them to match.
- Text-only changes (Markdown, no code): skip TDD and typecheck, and replace the two-agent code review with one check of the diff against the agreed plan and `CODING_STANDARDS.md`. Still run `bun test`.
- Rust changes: run `cargo test` and `cargo clippy --all-targets -- -D warnings`. Rebuild `dist/learn` with `cargo build --release && cp target/release/learn dist/learn`.
- Run the CLI by hand (`cargo run -- ...`, `dist/learn`) with `LEARN_HOME` set to a temp folder. Without it, `learn` opens and migrates the real learner database, and the installed older binary then refuses that database.
