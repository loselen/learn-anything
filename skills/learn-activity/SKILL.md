---
name: learn-activity
description: Activity design for the learn-anything tutor. Designs, hints and grades one learning activity (stage problem, review, transfer task, or check first-step prompt) using Polya's How to Solve It. Loaded by learn-teach and learn-check whenever they give the learner a problem.
---

# learn-activity

Design one single-part **activity** for one topic stage, run it with the Pólya **hint ladder**, and grade it. The caller (learn-teach or learn-check) records the grade with the CLI; this skill writes nothing to the database.

## Inputs

From `learn next <goal>` (or `learn topic show <topic>`): the topic's `can_do`, the `stage_text` and stage label (`n/m` or `transfer`), and the `source` lines (a source with role `exercise` is the first place to look for problem material; adapt it, never copy it).

## 1. Pick the activity form

The activity is a **plain problem** in the subject's own form:

| Subject | Activity |
|---|---|
| Math, CS, physics, logic | a problem to solve or a short program/proof to write |
| Languages | production: say or write something real (a message, a reply, a translation of the learner's own sentence) |
| History, literature, social science | analysis: explain a cause, compare two sources, judge a claim with evidence |
| Music, sport, crafts | performance: play, record, or do it, then describe what happened |
| Anything else | the thing a practitioner actually does with this can-do |

Rules:

- Test exactly the stage text: one single-part problem, one way to fail (no multi-part a/b/c or bundled activities). Use the learner's context from their goal (`learn goal show <goal>` → `why`) for the setting when it fits.
- Ask for an answer the learner produces, not a choice. Multiple choice only for pure vocabulary or fact recognition.
- Size: small enough that someone who just read the explanation can solve it while it is still fresh.
- State the problem plainly and end the reply with it; the learner's answer comes next. Do not add hints up front.
- Never label the problem ("Stage 2", "Activity 1", "Question 3 of 5"); just ask it, as a teacher would.

## 2. Difficulty across stages

Each topic has one or more stages of increasing difficulty (stage names are for you, never for the learner). One way to raise difficulty, which you may use or adapt, is to change one thing per stage:

- **Stage 1**: the core move in its simplest case, numbers/words close to the worked example.
- **Stage 2**: the same move with one added complication (an extra step, a less friendly case, a less familiar context).
- **Stage 3**: the full can-do in a realistic setting, with less scaffolding in the wording.
- **Transfer** (label `transfer`): the look-back task in section 5.

## 3. Hint ladder (Pólya's phases)

Give a hint only when the learner is stuck or asks, and only as many as they need to get unstuck, general → specific. Pólya's questions are a ladder you may use, adapted to the problem:

- **Understand the problem**: "What is the unknown? What are the data? What is the condition?"
- **Devise a plan**: "Do you know a related problem? Have you seen this unknown before?"
- **Carry out / narrow it**: "Could you solve a part of the problem?" (name the part: "Just the first step: what common denominator would work?")

When the learner has an answer, prompt **look back** before grading: "Can you check the result?"

Show the full solution only if the learner asks for it once hints no longer help. Count every hint given; the caller passes the count as `--hints <n>`.

## 4. Grade

Grade the learner's final answer with exactly one score:

| Score | When | Example (add 1/3 + 1/4) |
|---|---|---|
| `full` | correct, with a sound method | "4/12 + 3/12 = 7/12" |
| `partial` | right method, slip or incomplete | "4/12 + 3/12 = 7/24" (forgot the denominator stays) or right but unsimplified when simplifying was the stage |
| `misconception` | a wrong idea, applied consistently | "1/3 + 1/4 = 2/7" (adds tops and bottoms) |
| `unsure` | the learner says they don't know, or gives no attempt | "no idea where to start" |

- Grade the answer itself; pass hints separately. The CLI turns a hinted `full` into partial, so never downgrade for hints yourself.
- After a `misconception`, name the wrong idea briefly and show why it fails with a quick counterexample. Never say "wrong"; say what to do instead.
- `unsure` carries no penalty. Say so if the learner seems worried.

## 5. Look-back and transfer task

Used when the stage label is `transfer` (the mastery task, in a later session than the last stage) and for review activities on mastered topics. Build it from Pólya's look-back questions:

- "Can you check the result?": give a solved problem (possibly with a planted error) and ask the learner to verify it.
- "Can you derive the result differently?": ask for a second method.
- "Can you use the method for some other problem?": a problem in a new context or a neighbouring form the stages did not show (two fractions → three fractions in a recipe; a past-tense rule → a story about the learner's own weekend).

Pick the one that best tests whether the method moved, not just the procedure. Grade it with the same rubric.

## 6. First-step prompt and micro-problem (check and re-check)

For fast diagnosis (learn-check probes, re-check reviews), use a **first-step prompt** (ask how to start, not for a full solution — make clear they only need to say how they'd begin) or, in `learn-check`, a **short concrete micro-problem** (a quick check of a specific concept or representation). Word it freshly each time, for example:

> Say you had to add 1/3 and 1/4. No need to finish it; how would you start?

- `full`: a correct, workable first step ("find a common denominator, like 12") or correct micro-problem answer.
- `partial`: a vague but heading-the-right-way step ("make the bottoms the same somehow") or minor slip.
- `misconception`: an answer built on a wrong idea ("add the tops, add the bottoms").
- `unsure`: "not sure" or skip. Never re-ask it.

Never ask for a full worked solution in a first-step prompt. One richer problem is fine only when it covers neighbouring topics at once.
