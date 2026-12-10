---
name: learn-map
description: Map phase of the learn-anything tutor. Builds the gap "from → to" in a single pass from trustworthy sources (topics, edges, sources, goal, initial mastery/evidence, and saved roadmap) using learn source read --save and learn map apply. Secondary workflows (re-grounding, missing prereqs, split/merge) live in workflows.md. Loaded by the learn skill and learn-teach.
---

# learn-map

Build the gap **"from → to"** in a single pass. Input: **"to"** (`can-do`, `why`, `depth` from `learn-clarify`) and **"from"** (known existing topic ids and probe outcomes from `learn-check`). Output: applied map, goal id, and roadmap shown to the learner, then straight into **learn-teach** + **learn-activity**.

Secondary workflows (**Ground an ungrounded goal**, **Add a missing prerequisite**, **Topic split, merge, and roadmap regeneration**) live in `workflows.md`.

All state goes through the `learn` CLI. Ids are printed as `id=<id>`; reuse them exactly.

## 1. Check what the map already has

Run `learn topic find <key words of the can-do>`. A subject is **new to the map** when it returns nothing from that subject. Research new subjects (step 2); for reused areas, keep the existing topics and their sources and go to step 3.

## 2. Research first (new subjects)

Read sources before you build the chain. A short sketch from memory may only pick search terms; it is never the map.

Run the **research brief** (below) with the can-do sentence, the subject and the depth. If your harness can start a subagent, give the brief to one; it runs `learn source read <url> --save` and reports `SOURCE` and `CLAIMS` blocks, and you run `learn map apply` yourself. Without subagents, follow the same brief inline.

Never add a URL you haven't fetched and read in this session; a source you know well is no exception.

**Find every source with a web search run in this session**, then read it with `learn source read <url> --save`. Saving `page_text` here lets `learn map apply` reuse it without re-fetching. Never use a URL recalled from memory, even if you fetch it.

**No network:** only when `learn source read` cannot reach the network. A failed search is no excuse: search again with other terms. With no search tool, treat it as no network: never fall back on URLs you know. Without network, map from your own knowledge, add no sources, leave every edge inferred, and tell the learner: "This map isn't grounded in sources yet; I'll check it against real curricula in a session with web access." `learn status` lists the goal as `ungrounded` until "Ground an ungrounded goal" (`workflows.md`) runs in a later session.

## 3. Build the gap ("from → to")

From the report's outlines and quotes (and the reused topics), name the **target topic** (whose can-do matches the goal) and only the unmastered prerequisites, layer by layer downward, in the order the sources give. Stop descending at the **"from"** floor (prerequisites already mastered or confirmed known in `learn-check`).

For each proposed topic, run `learn topic find <key words of its can-do>`:
- **same** (a learner would pass or fail both together) → reuse its id; do not create a new topic.
- **overlapping** (one builds on the other) → create your topic and link the two with an edge.
- **new** → include it in `topics`.

Each new topic must pass the **Atomic-topic rule** (below) and have one or more stages of increasing difficulty (learn-activity section 2 says how difficulty rises), with each stage covering only one atomic concept, representation, or variant. Use one lowercase `subject` per field (e.g. `math`, `statistics`, `spanish`), matching existing topics.

## 4. Apply in one call (`learn map apply`)

Run `learn map apply` (reading JSON from stdin, or `--file <path>`) to create/reuse everything in one transaction:

```json
{
  "sources": [{ "id": "s1", "title": "...", "url": "https://...", "tier": "A", "outline": "...", "authors": "...", "publisher": "...", "license": "...", "locator": "..." }],
  "topics": [{ "id": "t1", "title": "...", "canDo": "Given ..., the learner ...", "subject": "...", "stages": ["...", "..."] }],
  "links": [{ "topicId": "t1", "sourceId": "s1", "role": "defines|teaches|prereq_evidence|exercise", "locator": "..." }],
  "edges": [{ "topicId": "t1", "prereqId": "t0", "sourceId": "s1", "locator": "...", "quote": "<verbatim text>", "encompass": 0.8 }],
  "goal": { "targetId": "t1", "text": "<verb> <topic>", "why": "<context>", "depth": "gist|use|master" },
  "mastery": [{ "topicId": "t0", "state": "mastered|inferred-known|learning|..." }],
  "evidence": [{ "topicId": "t0", "source": "check", "kind": "confirm", "score": "full|partial|misconception|unsure", "note": "..." }],
  "roadmapReason": "initial map"
}
```

- `id` on `sources` and `topics` is an optional local alias for `links`, `edges`, `goal`, `mastery`, and `evidence`; you can also reference existing topic/source ids directly.
- Omit `sourceId`/`locator`/`quote` on an edge when no source states it (`inferred`). Add `encompass` (`0`–`1`) only when practising the topic genuinely exercises the prerequisite.
- Include `mastery` / `evidence` for any existing topics or new topics in `topics` that were probed during `learn-check` (e.g. missed/partial concepts in the gap, or existing topics confirmed known). Only mark a concept, representation, or context as known (`mastered`) if `learn-check` explicitly verified it (`full` or `mastered`).
- From the clarify sentence "wants to be able to **[verb] [one topic]** in order to **[context]**": `goal.text` takes the first bold part, `goal.why` the second.
- A refused edge (`would create a cycle`) means one edge points the wrong way; fix the direction and re-run.
- `learn map apply` prints `applied ...`, `goal id=<goal> bloom=<level>`, and saves the roadmap when `roadmapReason` is set. Run `learn roadmap <goal>` if you need the ordered topic titles.

## 5. Show the plan and start teaching

1. Tell the learner the plan briefly and conversationally, in their language: what they already know, the path ahead in plain titles, and where you're starting. No ids, no states, no stage counts, no fixed layout.
2. Go straight on to **learn-teach** + **learn-activity** (MUST load both) in the same reply; don't ask whether to start.

## Research brief

Inputs: the can-do sentence, the subject, the depth.

1. Web-search in this session, then **read** enough trustworthy sources from the results to ground the topics, their order and their prerequisites with `learn source read <url> --save`. Never use a URL recalled from memory, even if you fetch it. Copy outlines and quotes only from its output, not from another fetch tool, whose text may differ. Don't cite from memory: report only what you read.
   PDF sources are accepted; take page numbers for the locator from the `[page N]` lines in the text.
2. From each page's text, extract the topics and their order (a curriculum's sequence, a syllabus's week order, a textbook's table of contents, any "prerequisites:" or "before this you should know" line).

| Tier | Use for | Examples |
|---|---|---|
| A | primary grounding | standards and curricula (CS2023, Common Core, graded music syllabi, AP/IB), university syllabi / MIT OCW, peer-reviewed open textbooks |
| B | grounding | well-known reference texts (table of contents), LibreTexts |
| C | confirmation only, never the sole evidence for an edge | Wikipedia, blogs |

Reject a page with no named author or institution, a keyword-stuffed listicle, or a templated page.

Report exactly this, nothing else:

```
SOURCE <n>
url: <url>
tier: A|B|C
title: <title>
authors: <authors>
publisher: <institution>
license: <license, if stated>
outline: <table of contents or unit order as extracted, including any "prerequisites:" line>

CLAIMS
- <topic> requires <prereq> | source <n> | locator: <section or page> | quote: "<verbatim text>"
```

One `SOURCE` block per source; one claim line per prerequisite a source states.

## Atomic-topic rule

A topic is atomic when all of these hold:

1. **One can-do**: "Given X, the learner does Y." Needing "and" suggests a split.
2. **One way to fail**: every part of its mastery activity tests the same missing piece.
3. **Few new interacting ideas**: few enough to hold in mind at once, counted against this learner's mastered prerequisites.
4. **Fits one step**: the explanation and its activity can be taken in together without losing the learner's attention.
5. **Diagnosable**: on failure you can name the cause as this topic or one specific prerequisite.

Each stage within a topic must cover only one atomic concept, representation, or variant; split a new representation (such as polynomial inner products) into its own stage or topic.
