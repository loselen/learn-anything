# learn-anything

learn-anything is a set of agent skills that turns an AI agent into a personal tutor. Tell it what you want to learn and it:

1. **Clarifies** the goal with a few quick multiple-choice questions.
2. **Maps** the topics you need into a prerequisite graph, grounded in real sources (standards, university syllabi, open textbooks).
3. **Checks** where you are with at most 5 short "how would you start this?" questions, so you don't repeat what you already know.
4. **Teaches** in a natural back-and-forth: one explanation and one activity at a time, built on George Pólya's *How to Solve It*, moving on by itself as you answer.

Your progress is kept in one local database, so you can stop at any time, start a new session anywhere, switch between goals, and get reviews when topics start to fade.

## Install

### 1. The `learn` CLI (required)

Linux and macOS:

```sh
curl -fsSL https://raw.githubusercontent.com/loselen/learn-anything/main/scripts/install.sh | sh
```

This installs to `~/.local/bin`. Options:

- `LEARN_INSTALL_DIR`: install somewhere else.
- `LEARN_VERSION=v0.1.0`: pin a release.

Windows: download `learn-windows-x64.exe` from [Releases](https://github.com/loselen/learn-anything/releases), rename it to `learn.exe`, and put it on your `PATH`.

### 2. The skills

**Claude Code** (plugin)

```
/plugin marketplace add loselen/learn-anything
/plugin install learn-anything@learn-anything
```

**Any other agent** (Codex, Gemini CLI, Cursor, and any agent that reads [Agent Skills](https://agentskills.io) `SKILL.md` folders): copy or symlink every folder in [`skills/`](skills) into your agent's skills directory. The agent must be able to run shell commands.

## Use

Start a session and say what you want to learn:

> I want to learn statistics

To pick up later, say "continue", or name what you were learning.

## Your data

Everything lives in one SQLite file on your machine:

| OS | Location |
|---|---|
| Linux | `$XDG_DATA_HOME/learn/learn.db` (default `~/.local/share/learn/learn.db`) |
| macOS | `~/Library/Application Support/learn/learn.db` |
| Windows | `%APPDATA%\learn\learn.db` |

Set `LEARN_HOME` to use another folder. `learn export --out backup.json` saves everything as JSON, and `learn import backup.json` restores it into an empty database.

## Repository layout

```
packages/core   pure learning logic: mastery, review scheduling, check inference, frontier
packages/cli    the learn CLI: commands and SQLite storage
skills/         learn, learn-clarify, learn-map, learn-check, learn-teach, learn-activity
docs/spec.md    the design, with the research it's based on
```

## Development

Requires [Bun](https://bun.sh).

```sh
bun install
bun test               # unit tests
bun run typecheck
bun run build          # dist/learn for this machine
bun run release:build  # dist/release/ for every platform, plus SHA256SUMS
```

## License

[MIT](LICENSE)
