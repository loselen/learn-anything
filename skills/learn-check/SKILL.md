---
name: learn-check
description: Check phase of the learn-anything tutor. Finds the boundary of what the learner already knows before mapping ("from") using learn topic find and 1–3 quick first-step probes. Loaded by the learn skill with learn-activity after learn-clarify.
---

# learn-check

Find the **boundary** ("from"): what the learner already knows and where the map should start, without tiring or demotivating them. Input: the clarified goal (`can-do`, `why`, `depth`) and any level hint. Output: a **"from"** summary (known existing topic ids, confirmed/missed concepts from probes) passed to **learn-map**.

**You MUST load learn-activity first**, before anything else in this skill, and use its section 6 (first-step prompt) for writing and grading every probe. (If your skill tool doesn't offer it, read `../learn-activity/SKILL.md`.)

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

## 2. Quick probes (1–3)

Pick 1–3 key prerequisite concepts for the goal (prioritising reused topics without evidence, or likely foundational concepts) and probe them one per reply:

1. **Ask one probe**: a first-step prompt (learn-activity, section 6), worded freshly each time. Never number probes or say how many are left, never ask for a worked solution, no setup paragraph, no hints. Multiple choice only for pure vocabulary or fact recognition.
2. **Grade** each answer with one score (learn-activity, section 6): `full`, `partial`, `misconception`, or `unsure`. "Not sure" is a normal answer: accept it lightly, never re-ask it.
3. **Stop early** if:
   - the first probe is missed (`misconception` or `unsure`) → defer to teaching from basics;
   - the learner says "skip", "let's just start", or similar at any point;
   - or you have asked 3 probes.
4. Between probes, write one reply: a brief, natural reaction to their answer (acknowledge a good start; after a miss, reassure them you'll cover it, reveal no answer, teach nothing), then the next probe.

## 3. Hand off to learn-map

1. Tell the learner in a sentence or two what they already know and where you'll start (or warmly that you'll start from the ground up when probes were skipped or missed).
2. Hand off **"from"** (known existing topic ids, probe outcomes `{concept/topic, score, note}`) and **"to"** (`can-do`, `why`, `depth`) to **learn-map** in the same reply; don't wait for the learner.

## Rules

- One probe per reply.
- Keep the tone of a quick warm-up chat, not a test.
- Never create topics or goals here; **learn-map** applies everything in one pass.
