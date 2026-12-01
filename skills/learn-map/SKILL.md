---
name: learn-map
description: Map phase of the learn-anything tutor. Drafts the learner's prerequisite map for a clarified goal from trustworthy sources (topics, edges, sources, goal row), and after the check finalizes it as a saved roadmap. Also used to add a missing prerequisite or regenerate the roadmap during teaching. Loaded by the learn skill and learn-teach.
---

# learn-map

Two entry points:

- **Draft**: after learn-clarify. Input: the can-do sentence, `why`, `depth`. Output: topics, edges, sources, and a goal id. Then the orchestrator runs learn-check, in the same reply.
- **Finalize**: after learn-check. Saves and shows the roadmap.

All state goes through the `learn` CLI. Ids are printed as `id=<id>`; reuse them exactly.

## Draft

### 1. Sketch the chain

From the can-do sentence, name the **target topic** (the one whose can-do matches the goal) and its prerequisites, layer by layer downward. Stop descending at a **floor**: the first prerequisite the learner very likely already uses comfortably (judging from their clarify answers). Include that floor topic so the check can confirm it.

### 2. Reuse what the map already has

For each topic in the sketch run:

```
learn topic find <key words of its can-do>
```

Judge each candidate against your proposed topic:

- **same** (a learner would pass or fail both together) → reuse its id; do not add it.
- **overlapping** (one builds on the other) → add your topic and link the two with an edge.
- **new** → add it in step 4.

A subject is **new to the map** when `topic find` returns nothing from that subject. Search for sources only for new subjects; for reused areas, keep the existing topics and their sources.

### 3. Ground it in sources (new subjects only)

Retrieve **2–4** trustworthy sources and **extract** the topics and their order from them (a curriculum's sequence, a syllabus's week order, a textbook's table of contents, an explicit "before this you should know"). Adjust your sketch to match what the sources say instead of inventing.

| Tier | Use for | Examples |
|---|---|---|
| A | primary grounding | standards and curricula (CS2023, Common Core, graded music syllabi, AP/IB), university syllabi / MIT OCW, peer-reviewed open textbooks |
| B | grounding | well-known reference texts (table of contents), LibreTexts |
| C | confirmation only, never the sole evidence for an edge | Wikipedia, blogs |

Reject a page with no named author or institution, a keyword-stuffed listicle, or a templated page.

Register each source you use (the output is `id=<source-id>`):

```
learn source add --title "<title>" --url <url> --tier A|B|C --outline "<table of contents or unit order as extracted>" [--authors "<authors>"] [--publisher "<institution>"] [--license "<license>"] [--archive-url <url>] [--locator "<section or page>"]
```

If you can fetch web pages, look up an archive snapshot via `https://archive.org/wayback/available?url=<url>` and pass it as `--archive-url` when one exists.

**No web search available:** map from your own knowledge, add no sources, leave every edge inferred, and tell the learner in one line: "This map isn't grounded in sources yet; I'll check it against real curricula in a session with web access." In that later session, run this step for the goal's subjects and re-add edges with `--source/--locator/--quote`.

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

Edges read "<topic> requires <prereq>". Add every edge with the evidence that supports it:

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

When learn-teach finds a gap the map lacks: run steps 2–5 for that one topic (find → add → link a source → `edge add <topic> <new-prereq> --source ... --locator ... --quote ...`), then regenerate the roadmap (below).

## Finalize

1. Save the roadmap snapshot:

   ```
   learn roadmap <goal> --save --reason "<why>"
   ```

   Reasons: `initial map after check`, `initial map, check skipped`. Output: one numbered line per topic in learning order (`<n> id=<topic> state=<state> title=<title>`), then `saved version=<v>`.
2. Tell the learner the plan in a few conversational sentences, in their language: what they already know (`mastered`, `inferred-known`; skip it if learn-check just told them), the path ahead in plain titles, and where you're starting. No ids, no states, no stage counts, no fixed layout.
3. Go straight on to learn-teach in the same reply; don't ask whether to start.

**Regenerate** only on a meaningful change: a graph edit (new prerequisite, split, merge, removed edge) or a failed check. Run `learn roadmap <goal> --save --reason "<what changed>"` and tell the learner what changed in one line (the output lists `added`, `removed`, `moved`).
