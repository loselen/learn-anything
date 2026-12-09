---
name: learn-check
description: Check phase of the learn-anything tutor. Finds the boundary of what the learner already knows before mapping ("from") using learn topic find and 3–6 targeted probes (first-step prompts or short micro-problems). Loaded by the learn skill with learn-activity after learn-clarify.
---

# learn-check

Find the **boundary** ("from"): what the learner already knows and where the map should start, without tiring or demotivating them. Input: the clarified goal (`can-do`, `why`, `depth`) and any level hint. Output: a **"from"** summary (known existing topic ids, confirmed/missed concepts from probes) passed to **learn-map**.

**You MUST load learn-activity first**, before anything else in this skill, and use its section 6 (first-step prompt or short micro-problem) for writing and grading every probe. (If your skill tool doesn't offer it, read `../learn-activity/SKILL.md`.)

## 1. Check the map and level

1. Run `learn topic find <key words of the can-do>` (and `learn topic show <id>` if needed). Topics already `mastered` need no probe; record their ids for **learn-map** to reuse.
2. **Self-rating (optional, at most one question).** Ask only if clarify said nothing about the learner's level. One multiple-choice question, options from their goal, for example:

   > How much of *<goal>* have you done before?
   > 1. Hardly any
   > 2. Some, but I'm rusty
   > 3. Quite a bit, I'm stuck on the last part
   > 4. Not sure

   If they say they're completely new ("Hardly any"), skip probes and go to section 3 (keeping any mastered topic ids from step 1, or `from: none` if none).
3. Lead into the first probe naturally, in your own words: you want to see what they already know so you don't waste their time, and skipping is fine.

## 2. Targeted probes (3–6)

Pick 3–6 targeted probes covering both core prerequisites (prioritising reused topics without evidence or likely foundational concepts) and the specific representations or contexts of the goal, one per reply:

1. **Ask one probe**: a first-step prompt or short concrete micro-problem (learn-activity, section 6), worded freshly each time. Never number probes or say how many are left, no setup paragraph, no hints. Multiple choice only for pure vocabulary or fact recognition.
2. **Grade** each answer with one score (learn-activity, section 6): `full`, `partial`, `misconception`, or `unsure`. "Not sure" is a normal answer: accept it lightly, never re-ask it.
3. **Do not abort** the whole check on a single miss in one sub-topic if other areas still need mapping. Stop early only when:
   - the learner says "skip", "let's just start", or similar at any point;
   - all planned prerequisites and target representations/contexts are mapped;
   - or you have asked 6 probes.
4. Between probes, write one reply: a brief, natural reaction to their answer (acknowledge a good start; after a miss, reassure them you'll cover it, reveal no answer, teach nothing), then the next probe.

## 3. Hand off to learn-map

1. Tell the learner in a sentence or two what they already know and where you'll start (or warmly that you'll start from the ground up when probes were skipped or missed).
2. Hand off **"from"** (known existing topic ids, probe outcomes `{concept/topic, score, note}`) and **"to"** (`can-do`, `why`, `depth`) to **learn-map** in the same reply; don't wait for the learner. Only mark a concept, representation, or context as known if it was explicitly verified (`full` or `mastered`).

## Rules

- One probe per reply.
- Keep the tone of a quick warm-up chat, not a test.
- Never create topics or goals here; **learn-map** applies everything in one pass.
