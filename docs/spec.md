# learn-anything — personal tutor skill set

A skillset that turns an AI agent into a personal tutor. The interface today is an agent (any agent that runs Agent Skills); later it becomes a full-stack web app (and possibly mobile).

Status: design agreed, not yet implemented.

---

## 1. Packaging

- Skills are written in the open **Agent Skills** format (`SKILL.md` folders) so any agent can install them.
- A thin **Claude Code plugin** named `learn-anything` wraps the same folders for one-command install in Claude Code.
- Skills contain nothing Claude-specific. Multiple-choice questions use `AskUserQuestion` when available, otherwise numbered plain-text options plus a free-text option.

### Skills

| Skill | Role |
|---|---|
| `learn` | Orchestrator and entry point. Runs `learn status`, routes the request, delegates to phase skills. |
| `learn-clarify` | Clarify phase. |
| `learn-check` | Check phase. |
| `learn-map` | Map phase (draft and finalize). |
| `learn-teach` | Teach phase. |
| `learn-activity` | Designs activities, grounded in Pólya's *How to Solve It*. |

Skills use the `learn-` prefix because agents outside Claude Code don't namespace skills by plugin; bare names like `check` or `teach` would collide.

### CLI

- Single binary `learn`, written in **TypeScript**, compiled with **Bun** (`bun build --compile`, built-in SQLite).
- Domain logic (mastery updates, review scheduling, check inference, frontier) is pure TypeScript with no storage code, so the future TypeScript web backend can reuse it. Revisit Go/Rust only if latency becomes a real problem.
- Distribution v1: binaries on **GitHub Releases** + an install script. The `learn` skill checks whether the CLI is on `PATH` and offers to install it if not. An npm package can be added later.

---

## 2. Storage

- **SQLite**, one database per person (no shared learner profiles).
- Location: `~/.local/share/learn/` (platform equivalent on macOS/Windows), overridable with `LEARN_HOME`. Global so any fresh session, started from any folder, finds the same map.
- WAL mode and `busy_timeout` for concurrent sessions. Adding an edge that would create a cycle is refused.
- The agent never writes SQL; it only calls CLI commands.

### Data

- **topics** — atomic topics, each with a can-do statement and one or more internal **stages** (knowledge points of increasing difficulty). Stages are stored on the topic, not as graph nodes.
- **requires** edges — prerequisite relations forming a DAG. Each edge carries an evidence pointer (source + section + verbatim quote) or is marked `inferred`. A sourced edge's quote is **verified** when its source has saved page text and the quote appears in it (compared as in `edge add`). This is derived on every read, not stored, so `source add` again on an old source verifies its genuine quotes. `topic show` (text and JSON) marks every sourced edge whose quote is not verified as `unverified`: no quote, a source without page text, or a quote not in the text.
- **goals** — target, why, depth (Bloom level), and the set of topics the goal pulls in. Many goals share topics; this shared per-learner graph is the "map".
- **sources** — title, authors/institution, URL, license, tier, section/page locator, archive.org snapshot, access date, outline (table of contents or unit order as extracted), page text (the page as fetched, in plain text). `source add` requires `--outline`; sources recorded before outlines were required have none. Sources recorded before pages were saved have no page text; `source add` again with the same URL saves it.
- **topic ↔ source links** — with a role (defines / teaches / prereq evidence / exercise).
- **mastery** — per-topic state and review parameters (see §3).
- **evidence** — append-only log of every graded attempt.
- **roadmap snapshots** — ordered topic list per goal, versioned, with a reason for each regeneration.
- **profile** — optional language override.

### CLI commands

`status`, `goal add|list|show`, `topic add|find|show|split|merge`, `edge add|remove`, `source add|read|link`, `evidence add`, `next <goal>`, `due`, `roadmap <goal>`, `check start|next|infer|end`, `profile set|show`, `export|import`. Run `learn --help` for exact syntax.

- A check spans several turns, so its progress (probes, stop reason) is persisted between CLI calls.
- `source add` fetches the URL, turns the HTML into plain text (one line per block; scripts, styles and other hidden content dropped; entities decoded) and saves that text on the source. A PDF (content type `application/pdf`, or a body starting with `%PDF-`, since some servers send `application/octet-stream`) is saved as the text of its text layer, with a `[page N]` line (N from 1) at the start of each page so locators can cite real page numbers. Fetch limits: 15 s timeout, 5 MB (25 MB for a PDF), redirects followed, `User-Agent: learn-anything/<version>` and nothing about the user or machine. A page it cannot read is refused with a message to pick another source, and there is no flag to skip the fetch: HTTP errors (403, Cloudflare blocks), timeouts, network errors and unresolvable hosts, content that is not HTML, plain text or PDF, PDFs that cannot be parsed, and pages with under 100 characters of text (pages that need JavaScript, scanned PDFs with no text layer; there is no OCR).
- `source add` with a URL already saved updates that source in place: same id, fresh page text, every other field replaced, new access date; its links and edges stay attached.
- `source read <source>` prints a saved source's page text; `source read <url>` fetches the page under the same limits and prints its text without saving anything.
- `edge add --source S --quote Q` refuses unless Q appears in S's saved page text. Both are normalised the same way first (HTML entities decoded, lowercase, curly and straight quotes the same, long and short dashes the same, all whitespace including line breaks one space), then compared as a plain substring. A source without page text is refused with a message to run `source add` again with its URL first.
- Commands run asynchronously because fetching does; the fetcher is passed into each command, so tests use a fake and never reach the network.
- When a re-check is needed, `next` lists every due topic chosen for re-check (deepest first, so implicit credit covers the most prerequisites); the agent decides when to stop the re-check.

- Output is compact plain text by default (one line per item) to keep context small; `--json` for scripts, tests and the future app.
- All mastery, scheduling and inference logic runs inside the CLI, never in the agent's head.
- `status` is capped at ~25 lines: active goals (name, last touched), the most recent goal's next step, ungrounded goals (one line of goal ids), number of topics due, language. Everything else is fetched on demand.
- A goal is **ungrounded** when no edge in its subgraph has a verified quote; source links alone don't count, and a one-topic goal with no edges stays ungrounded. This is derived on every `status`, not stored, so goals backed only by unverified quotes show as ungrounded until grounded again (`source add` again, then `edge add` again with real quotes). The learn skill grounds those goals first in any session with network access.

### Path to the app

- Backend stack not decided yet. Storage sits behind a thin interface so Postgres, Convex or another option can be plugged in.
- In the app the database lives on the server and the account replaces the file path. `export` / `import` carries a local map into the app, saved page text included; exports from before page text import with none.

---

## 3. Learner model

Per topic, stored:

- `state`: `unknown | inferred-known | inferred-unknown | learning | mastered`
- FSRS-style `stability` and `difficulty`, `last_review`
- evidence rows: date, activity type (stage / transfer / confirm), stage, score (full / partial / misconception / not sure), source (check / lesson / review / implicit), one-line note

Derived, never stored:

- retrievability (probability the learner still remembers), due date, frontier (not mastered, all prerequisites unlocking), weak prerequisites.

Rules:

- **Mastered** = last stage passed **plus** a Pólya look-back or transfer task in a later session (a later UTC day).
- A prerequisite **unlocks** its dependents when it is mastered, inferred-known, or has every stage passed (still awaiting its transfer task), so the learner can move on the same day.
- A pass that needed hints counts as partial.
- **Implicit review (FIRe-style):** passing an advanced topic gives partial review credit to the prerequisites it encompasses.
- Inferred states stay labeled `inferred-*` until teaching confirms them; any direct evidence overrides an inference.
- **Confirm** activity (only on `unknown` / `inferred-*` topics): full → mastered; partial → unchanged; miss → learning at stage 1.
- Raw evidence is kept so later models (BKT, PFA, Elo, fitted FSRS) can be fitted retroactively in the app without migration.

---

## 4. Flow

### Routing (orchestrator)

| Request | Route |
|---|---|
| Topic already in the map | → teach at that goal's frontier |
| New goal overlapping existing topics | → clarify → map (reuses topics; check skips topics with evidence) |
| Completely new | → full flow |
| "Continue" with no topic named | → most recently worked goal, named so the learner can switch |

Goals are never deleted and never nagged about; an abandoned goal is simply one not touched recently. Its topics keep their mastery and can be reused.

The tutor teaches in the language the learner writes in, unless the profile overrides it.

### Phase 1 — Clarify

- One multiple-choice question at a time with a free-text option, as few questions as it takes. Concrete options drawn from the learner's life, not level labels. Options are built from earlier answers; fields the opening message already answers are skipped.
- Fields: **why** (purpose/context), **target** (something they'll be able to do), **depth** (gist / use it / master it → Bloom: Understand / Apply–Analyze / Evaluate–Create). The agent asks them in the order that fits the conversation; why → target → depth often works.
- Stop when the agent can fill: *"wants to be able to [verb] [one topic] in order to [context]."*
- Also stop when more questions would tire the learner more than a default would cost; then fill gaps with defaults (depth = use it) and tell the learner.
- Not asked: learning style, self-rated experience, time budget (keep a deadline only if it comes up), preferred activity type.

### Phase 2 — Map (draft)

- **Research first:** read enough trustworthy sources to ground the topics, their order and their prerequisites with `learn source read <url>`, write down each source's outline (table of contents or unit order, any "prerequisites:" line) and verbatim quotes, then build the chain from those notes. A short sketch from memory may only pick search terms, never serve as the draft map.
- The **research brief** is a fixed template in the learn-map skill (inputs: can-do, subject, depth; source tiers and rejection rules; read each page with `learn source read <url>` and copy quotes only from its output, not from another fetch tool, don't cite from memory; exact report format: per source URL, tier, authors/publisher, outline; per prerequisite claim a verbatim quote and locator). Where the harness supports subagents, a research subagent runs the brief and only reports (its one `learn` command is `source read <url>`, which saves nothing); the main agent runs every other `learn` command and never runs `source add` on a URL not fetched and read in that session. Without subagents the main agent follows the same brief inline.
  - Tier A: standards and curricula (e.g. CS2023, Common Core, graded music syllabi, AP/IB), university syllabi / MIT OCW, peer-reviewed open textbooks.
  - Tier B: well-known reference texts (table of contents), LibreTexts.
  - Tier C: Wikipedia, blogs — confirmation only.
  - Reject pages with no named author or institution, keyword-stuffed listicles, templated pages.
- Every `requires` edge points to its evidence (`edge add --source` requires `--quote`: at least 20 characters, not the source title or the locator, and found in the source's saved page text); edges without evidence are marked `inferred` for the check or teaching to confirm.
- Apply the atomic-topic rule (below). Dedupe each proposed topic with `learn topic find` (text search over can-do statements); the agent judges candidates: same → reuse, overlapping → link with an edge, new → create.
- Search for sources only when a goal brings in a subject the map hasn't seen; reused areas skip the search. Grounding an ungrounded goal runs the brief for that goal even when its subject is already in the map, runs `source add` again on saved URLs (updating them in place), links its topics to the sources, and re-adds supported edges with quotes from `learn source read`.
- **No network:** only when `learn source read` cannot reach the network; a failed search is no excuse, and with no search tool the brief runs on URLs the model knows (still read and quoted). Without network, map from the model's own knowledge, mark every edge `inferred` with no sources, tell the learner the map isn't grounded yet; `status` lists the goal as `ungrounded` until a later session with network access grounds it.

#### Atomic topic rule

A topic is atomic when all of these hold:

1. **One can-do statement** — "Given X, the learner does Y." Needing "and" suggests a split.
2. **One way to fail** — every part of the mastery activity tests the same missing piece.
3. **Few new interacting ideas**: few enough to hold in mind at once, counted against this learner's mastered prerequisites.
4. **Fits one step** — the explanation and its activity can be taken in together without losing the learner's attention.
5. **Diagnosable** — on failure the agent can name the cause as this topic or one specific prerequisite.

Merge two topics when no learner would plausibly pass one and fail the other. Split when the learner fails twice for a reason the agent can't pin down. Promote a stage to its own topic when it needs a prerequisite the other stages don't.

### Phase 3 — Check

- Goal: find the boundary of what the learner knows without tiring or demotivating them.
- No self-rating question. A learner's claim about their level (from clarify or anywhere) may only steer which probe comes first; it never skips the check and never marks anything known. Only graded probes establish what is known.
- Probe until the learner's knowledge boundary is known: stop once all planned prerequisites and target representations/contexts are mapped, or whenever the learner says "skip" / "let's just start". A single miss in one area doesn't end the check while other areas still need mapping.
- Start **a little below the middle** of the chain so the learner begins with a success.
- Mostly "how would you start this?" (first-step) prompts. One richer problem only when it covers neighbouring topics at once. Multiple choice only for vocabulary/fact recognition. Never ask for a full worked solution.
- Grading: full / partial / misconception / not sure. "Not sure" carries no penalty and is never re-asked.
- Inference (`learn check infer`): pass → the topic and its ancestors `inferred-known`; partial → ancestors `inferred-known`, the topic and its descendants `inferred-unknown`; miss → the topic and its descendants `inferred-unknown`. Only open probes (state `unknown`) can be recorded.
- Wording: before — "a few quick questions so I don't waste your time; skipping is fine"; during — never number probes or say how many are left; after a miss — "that's where we'll start", never "wrong"; at the end — say what they already know first.
- Skip the check and assess during teaching when the learner declines.

### Phase 4 — Map (final)

- Record mastery from the check.
- The goal and its topics are the source of truth; the next step is always computed fresh from prerequisites + mastery (`learn next`).
- Save a **roadmap snapshot** (topological order) for the learner to see progress. Regenerate only on meaningful changes (graph edit, failed check), with a note on why.

### Phase 5 — Teach

One step = **one stage of one topic**: one explanation + one activity.

- **Review first:** if anything is due, at most one short review activity, choosing the due topic the current learning covers best. After a long gap with many topics due, run a re-check (check rules; the agent decides when to stop) instead.
- **Transfer before new topics:** a topic awaiting its transfer task is the next step once it is a later UTC day than its last stage pass. On the same day `next` moves on to the next frontier topic and reports the transfer as pending, so the tutor can say it comes next session.
- **Explanation:** adaptive. Early stages lead with a worked example; later stages fade to a hint; learners with strong evidence go straight to the problem. Sized by what the learner needs to understand the stage, not by minutes. Cites the topic's source and links to it as further reading. Summarise in own words with short attributed quotes; never copy source text (NC licenses matter for a paid app).
- **Activity** (from `learn-activity`): a plain problem adapted to the subject — problems for math/CS, production for languages, analysis for history, performance for music.
  - Hints only when the learner is stuck or asks, and only as many as they need, general → specific. Pólya's phases form an optional **hint ladder** the agent may use ("What is the unknown?", "Do you know a related problem?", "Can you solve part of it?"). The answer is shown only if the learner asks once hints no longer help.
  - **Look back** ("Can you check the result? Can you use this method for another problem?") is the mastery / transfer task.
- **Confirm in passing:** inferred-known prerequisites of the step get one quick question each, recorded as `confirm` evidence (see §3).
- **Grading:** full / partial / misconception / not sure. Evidence is written immediately, so a session can stop at any moment.
- **Failing the same stage twice:** diagnose. Prerequisite gap → go back to that prerequisite (add it to the graph with source evidence if missing, using the research brief scoped to that one topic and its one edge), then return. Stage itself → split it. Never just repeat the same explanation.

---

## 5. Testing

- Unit tests for the domain logic (mastery updates, review scheduling, check inference, frontier).
- Real usage by the author; the evidence log doubles as review data.
- Later, once skills change often: a few small evals checking only hard limits (CLI used for all state). No full simulated-learner suites.

---

## 6. Key sources behind the decisions

- Knowledge Space Theory / ALEKS — https://www.aleks.com/about_aleks/knowledge_space_theory
- Math Academy knowledge graph and FIRe — https://justinmath.com/how-math-academy-creates-its-knowledge-graph/ , https://www.justinmath.com/individualized-spaced-repetition-in-hierarchical-knowledge-structures/
- FSRS — https://docs.ankiweb.net/faqs/what-spaced-repetition-algorithm
- Bloom 1984, mastery learning — https://doi.org/10.3102/0013189X013006004
- Kalyuga 2005, first-step rapid diagnosis — https://escholarship.org/uc/item/0899206c
- Lindner et al. 2019, effort decline in low-stakes tests — https://pmc.ncbi.nlm.nih.gov/articles/PMC6664071/
- Duolingo placement test — https://blog.duolingo.com/partial-credit-improvements-to-duolingos-placement-test/
- Sitzmann et al. 2010, self-assessment validity — https://www.gwern.net/doc/psychology/cognitive-bias/illusion-of-depth/2010-sitzmann.pdf
- Locke & Latham 2002, goal setting — https://goal-lab.psych.umn.edu/orgpsych/2020/readings/5.%20Motivation/Locke%20&%20Latham%20(2002).pdf
- Merrill 2002, First Principles of Instruction — https://mdavidmerrill.wordpress.com/wp-content/uploads/2019/04/firstprinciplesbymerrill.pdf
- Krathwohl 2002, revised Bloom's taxonomy — https://doi.org/10.1207/s15430421tip4104_2
- Pashler et al. 2008, learning styles — https://doi.org/10.1111/j.1539-6053.2009.01038.x
- KLI framework / DataShop KC refinement — https://pslcdatashop.web.cmu.edu/about/case-studies/koedinger-geometry-script-for-web.htm
- Guo, Kim & Rubin 2014, video length — https://www.cs.rochester.edu/hci/pubs/pdfs/edX-MOOC-video-production-and-engagement_LAS-2014.pdf
- LLM prerequisite generation vs. experts — https://arxiv.org/html/2507.18479v1
- ACM/IEEE CS2023 — https://csed.acm.org/
- Wayback availability API — https://archive.org/help/wayback_api.php
- SQLite — https://sqlite.org/chronology.html ; Kuzu archived — https://github.com/kuzudb/kuzu
