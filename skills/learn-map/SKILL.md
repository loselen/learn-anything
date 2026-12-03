---
name: learn-map
description: Map phase of the learn-anything tutor. Drafts the learner's prerequisite map for a clarified goal from trustworthy sources (topics, edges, sources, goal row), and after the check finalizes it as a saved roadmap. Also used to add a missing prerequisite or regenerate the roadmap during teaching. Loaded by the learn skill and learn-teach.
---

# learn-map

Entry points:

- **Draft**: after learn-clarify. Input: the can-do sentence, `why`, `depth`. Output: topics, edges, sources, and a goal id. Then the orchestrator runs learn-check, in the same reply.
- **Finalize**: after learn-check. Saves and shows the roadmap.
- **Ground an ungrounded goal**: when `learn status` lists the goal in `ungrounded=`.

All state goes through the `learn` CLI. Ids are printed as `id=<id>`; reuse them exactly.

## Draft

### 1. Check what the map already has

Run `learn topic find <key words of the can-do>`. A subject is **new to the map** when it returns nothing from that subject. Research new subjects (step 2); for reused areas, keep the existing topics and their sources and go to step 3.

### 2. Research first (new subjects)

Read sources before you build the chain. A short sketch from memory may only pick search terms; it is never the draft map.

Run the **research brief** (below) with the can-do sentence, the subject and the depth. If your harness can start a subagent, give the brief to one; it only reports (its one `learn` command is `learn source read <url>`, which saves nothing), and you run every other `learn` command yourself. Without subagents, follow the same brief inline.

Register each source in the report (the output is `id=<source-id>`).

Never `source add` a URL you haven't fetched and read in this session; a source you know well is no exception.

**Find every source with a web search run in this session**, then read it with `learn source read`. Never use a URL recalled from memory, even if you fetch it.

```
learn source add --title "<title>" --url <url> --tier A|B|C --outline "<table of contents or unit order as extracted>" [--authors "<authors>"] [--publisher "<institution>"] [--license "<license>"] [--archive-url <url>] [--locator "<section or page>"]
```

**No network:** only when `learn source read` cannot reach the network. A failed search is no excuse: search again with other terms. With no search tool, treat it as no network: never fall back on URLs you know. Without network, map from your own knowledge, add no sources, leave every edge inferred, and tell the learner in one line: "This map isn't grounded in sources yet; I'll check it against real curricula in a session with web access." `learn status` lists the goal as `ungrounded` until "Ground an ungrounded goal" (below) runs in a later session.

### 3. Build the chain from the notes

From the report's outlines and quotes (and the reused topics), name the **target topic** (the one whose can-do matches the goal) and its prerequisites, layer by layer downward, in the order the sources give. Stop descending at a **floor**: the first prerequisite the learner very likely already uses comfortably (judging from their clarify answers). Include that floor topic so the check can confirm it.

For each topic in the chain run:

```
learn topic find <key words of its can-do>
```

Judge each candidate against your proposed topic:

- **same** (a learner would pass or fail both together) → reuse its id; do not add it.
- **overlapping** (one builds on the other) → add your topic and link the two with an edge.
- **new** → add it in step 4.

### 4. Add topics (bottom up)

Each topic must pass the **atomic-topic rule** below. Add it with 2–3 stages of increasing difficulty (each stage one knowledge point; learn-activity section 2 says how difficulty rises):

```
learn topic add --title "<short title>" --can-do "Given <X>, the learner <does Y>." --subject <subject> --stage "<stage 1>" --stage "<stage 2>" [--stage "<stage 3>"]
```

Use one lowercase `--subject` per field (e.g. `math`, `statistics`, `spanish`), matching the subject of topics already in the map.

Link each topic to the source section that teaches or defines it:

```
learn source link <topic> <source> --role defines|teaches|prereq_evidence|exercise [--locator "<section or page>"]
```

### 5. Add edges

Edges read "<topic> requires <prereq>". Add every edge with the quote and locator from the research report:

```
learn edge add <topic> <prereq> --source <source> --locator "<section or page>" --quote "<verbatim text from the source>"
```

With no source saying so, add it without `--source/--locator/--quote`; the CLI marks it `inferred` for the check or teaching to confirm.

Add `--encompass <0-1>` (e.g. `0.5`–`1`) only when practising the topic genuinely exercises the prerequisite (adding unlike fractions exercises finding equivalent fractions: `1`; it does not exercise reading a word problem: leave it out). The CLI uses it for implicit review credit.

A refused edge (`would create a cycle`) means one edge points the wrong way. Re-read the sources and fix the direction.

### 6. Create the goal

```
learn goal add --target <target-topic> --text "<verb> <topic>" --why "<context>" --depth gist|use|master
```

From the clarify sentence "wants to be able to **[verb] [one topic]** in order to **[context]**": `--text` takes the first bold part (e.g. `"add two fractions with unlike denominators"`), `--why` the second. The output is `id=<goal> bloom=<level>`.

Hand the printed goal id back to the orchestrator for the check.

## Research brief

Inputs: the can-do sentence, the subject, the depth.

1. Web-search in this session, then **read** 2–4 trustworthy sources from the results with `learn source read <url>`. Never use a URL recalled from memory, even if you fetch it. Copy outlines and quotes only from its output, not from another fetch tool, whose text may differ. Don't cite from memory: report only what you read.
   PDF sources are accepted; take page numbers for the locator from the `[page N]` lines in the text.
2. From each page's text, extract the topics and their order (a curriculum's sequence, a syllabus's week order, a textbook's table of contents, any "prerequisites:" or "before this you should know" line).

| Tier | Use for | Examples |
|---|---|---|
| A | primary grounding | standards and curricula (CS2023, Common Core, graded music syllabi, AP/IB), university syllabi / MIT OCW, peer-reviewed open textbooks |
| B | grounding | well-known reference texts (table of contents), LibreTexts |
| C | confirmation only, never the sole evidence for an edge | Wikipedia, blogs |

Reject a page with no named author or institution, a keyword-stuffed listicle, or a templated page.

Look up an archive snapshot via `https://archive.org/wayback/available?url=<url>` for each source.

Report exactly this, nothing else:

```
SOURCE <n>
url: <url>
tier: A|B|C
title: <title>
authors: <authors>
publisher: <institution>
license: <license, if stated>
archive: <snapshot url, if one exists>
outline: <table of contents or unit order as extracted, including any "prerequisites:" line>

CLAIMS
- <topic> requires <prereq> | source <n> | locator: <section or page> | quote: "<verbatim text>"
```

One `SOURCE` block per source; one claim line per prerequisite a source states.

## Ground an ungrounded goal

Run this even when the goal's subject is already in the map.

1. `learn roadmap <goal>` lists the goal's topics; `learn goal show <goal>` and `learn topic show <target>` give the can-do, subject and depth.
2. Run the research brief with them (subagent or inline, as in Draft step 2) and register each source with `learn source add`. On a URL already saved it updates that source in place and fetches its page again.
3. Link each topic to the source section that teaches or defines it with `learn source link` (Draft step 4).
4. Re-add each edge a claim supports with `learn edge add <topic> <prereq> --source <source> --locator "<section or page>" --quote "<verbatim text from learn source read>"`; this upgrades the existing edge in place.

## Atomic-topic rule

A topic is atomic when all five hold:

1. **One can-do**: "Given X, the learner does Y." Needing "and" suggests a split.
2. **One way to fail**: every part of its mastery activity tests the same missing piece.
3. **≤ ~4 new interacting ideas**, counted against this learner's mastered prerequisites.
4. **Fits one step**: explanation ≤ 6 min; explanation + activity 5–15 min.
5. **Diagnosable**: on failure you can name the cause as this topic or one specific prerequisite.

- **Merge** two topics when no learner would plausibly pass one and fail the other. While drafting, add just one; for two existing topics use `learn topic merge <keep> <drop>`.
- **Split** when a learner fails the same stage twice for a reason you can't pin down (learn-teach does this with `learn topic split`).
- **Promote** a stage to its own topic when it needs a prerequisite the other stages don't: `learn topic split <topic> --stage <n> --title "<t>" --can-do "<text>" --stage-text "<s1>" --stage-text "<s2>"`, then `learn edge add <new-topic> <its-prereq> ...`.

## Add a missing prerequisite (during teaching)

When learn-teach finds a gap the map lacks: run the research brief scoped to that one topic and its one edge (inputs: the missing prerequisite's can-do, the subject, the depth), then for that topic: find → add → link a source → `edge add <topic> <new-prereq> --source ... --locator ... --quote ...` (Draft steps 3–5), then regenerate the roadmap (below).

## Finalize

1. Save the roadmap snapshot:

   ```
   learn roadmap <goal> --save --reason "<why>"
   ```

   Reasons: `initial map after check`, `initial map, check skipped`. Output: one numbered line per topic in learning order (`<n> id=<topic> state=<state> title=<title>`), then `saved version=<v>`.
2. Tell the learner the plan in a few conversational sentences, in their language: what they already know (`mastered`, `inferred-known`; skip it if learn-check just told them), the path ahead in plain titles, and where you're starting. No ids, no states, no stage counts, no fixed layout.
3. Go straight on to learn-teach in the same reply; don't ask whether to start.

**Regenerate** only on a meaningful change: a graph edit (new prerequisite, split, merge, removed edge) or a failed check. Run `learn roadmap <goal> --save --reason "<what changed>"` and tell the learner what changed in one line (the output lists `added`, `removed`, `moved`).
