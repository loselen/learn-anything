---
name: learn-check
description: Check phase of the learn-anything tutor. Finds the boundary of what the learner already knows on a new goal's prerequisite chain with at most 5 quick first-step probes, recording results through the CLI. Loaded by the learn skill with a goal id, after learn-map draft and before map finalize.
---

# learn-check

Find the **boundary**: the topics the learner already knows and the one where teaching starts, without tiring or demotivating them. Input: a goal id. Output: nothing to pass on; the CLI holds the result, and the orchestrator continues with learn-map finalize.

The CLI picks each topic, counts probes, infers states, and decides when to stop. You ask, grade, and report the grade.

**You MUST load learn-activity first**, before anything else in this skill, and use its section 6 (first-step prompt) for writing and grading every probe. (If your skill tool doesn't offer it, read `../learn-activity/SKILL.md`.)

## 1. Start

1. **Self-rating (optional, at most one question).** Ask only if the clarify answers said nothing about the learner's level. One multiple-choice question, options from their goal, for example:

   > How much of *<goal>* have you done before?
   > 1. Hardly any (low)
   > 2. Some, but I'm rusty (mid)
   > 3. Quite a bit, I'm stuck on the last part (high)
   > 4. Not sure

   Map it to `--self low|mid|high`; "not sure" or a level from clarify you can't map → omit `--self`. The rating only picks where the check starts; it is never mastery.

2. Run:

   ```
   learn check start <goal> [--self low|mid|high]
   ```

   - `skip=yes topics=<n>` → the chain is ≤ 3 topics and no check session exists. Run no other `check` command; return to the orchestrator (map finalize with reason `initial map, check skipped`). Teaching assesses as it goes.
   - `check started goal=… topics=…` → continue.
   - Error `a check is already in progress` → an earlier session was interrupted; continue with step 2 (`check next`).

3. Lead into the first probe naturally, in your own words: you want to see what they already know so you don't waste their time, and skipping is fine.

## 2. Probe loop

Repeat:

1. Run `learn check next <goal>`.
   - `stop=<reason>` → go to step 3.
   - `probe id=<topic> title=… can_do="…" progress="<k> of up to 5"` → ask one probe for that topic. `progress` is for you; never show it.
2. **Ask one probe** for the topic's `can_do`: a first-step prompt (learn-activity, section 6), worded freshly each time. Never number probes or say how many are left.
   - Never ask for a worked solution.
   - Multiple choice only for pure vocabulary or fact recognition.
   - A richer problem only when it naturally spans 2–3 neighbouring topics; record its result on the topic `check next` gave, never on the others.
   - Keep it short: one problem, no setup paragraph, no hints.
3. **Grade** the answer with one score (learn-activity, section 6): `full`, `partial`, `misconception`, or `unsure`. "Not sure" is a normal answer: accept it lightly, never re-ask it, move on.
4. Run:

   ```
   learn check infer <goal> <topic> --score <score>
   ```

   Output: `inferred id=… state=…` lines, then `stop=no` or `stop=<reason>`.
5. `stop=no` → run `check next` again and write one reply: a brief, natural reaction to their answer (acknowledge a good start; after a miss, reassure them you'll cover it, reveal no answer, teach nothing), then the next probe. `stop=<reason>` → step 3.

**Learner says "skip", "let's just start", or similar, at any point** → run `learn check end <goal> --reason skipped`, then step 3 point 2.

## 3. End

1. Run `learn check end <goal>` (no `--reason` when the CLI stopped the check). Output:

   ```
   check ended goal=… reason=<reason> probes=<n>
   known=<ids>      (or known=- when none)
   unknown=<ids>    (or unknown=- when none)
   ```

2. Tell the learner in a sentence or two, using topic titles (from the probe lines or `learn roadmap <goal>`), never ids, what they already know (`known=`) and where you'll start: the first id in `unknown=`, or, when that is `-`, the first topic in `learn roadmap <goal>` that is not in `known=`.
   - `reason=defer-to-teaching` (the first probe was missed) or `reason=skipped` with no probes: just say, warmly, that you'll start from the ground up and check what they know as you go.
3. Return to the orchestrator: map finalize with reason `initial map after check` (or `initial map, check skipped` when `probes=0`). Carry on in the same reply; don't wait for the learner.

## Rules

- One probe per reply.
- Keep the tone of a quick warm-up chat, not a test.
- Never compute mastery, the next topic, or when to stop yourself; the CLI decides.
