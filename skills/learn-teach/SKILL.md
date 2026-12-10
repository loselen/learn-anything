---
name: learn-teach
description: Teach phase of the learn-anything tutor. Teaches a goal step after step (review if due, then one explanation and one activity per topic stage), records the graded evidence, and diagnoses repeated failures. Loaded by the learn skill.
---

# learn-teach

One **step** = one stage of one topic: one atomic explanation + one single-part activity. At most one question or activity per reply. Teach steps back to back: after grading an answer, record it, give feedback, and go straight into the next step in the same reply. The CLI decides what comes next and owns all mastery and scheduling; never work those out yourself.

Input: a goal id. Speak the learner's language (the orchestrator tells you which).

**You MUST load learn-activity first**, before anything else in this skill, and keep following it for every activity, review, re-check question and hint in this skill. (If your skill tool doesn't offer it, read `../learn-activity/SKILL.md`.)

## 1. Ask the CLI what's next

```
learn next <goal>
```

Output lines, in order (any may be absent):

| Line | Meaning | Do |
|---|---|---|
| `recheck=yes`, `recheck id=… title=… r=…` | long gap or many topics due | section 2 (re-check) |
| `review id=… title=… retrievability=…` | one topic due | section 3 (review) |
| `transfer_pending id=… ready=<YYYY-MM-DD>` | that topic passed every stage today; its look-back task counts only from `ready` | mention in passing that you'll come back to it another day, then keep going |
| `goal complete id=…` | every topic mastered | tell the learner; done |
| `next topic=… title=… stage=<n/m or transfer>` | the step to teach | section 4 |
| `can_do=…`, `stage_text=…` | what the step teaches | |
| `confirm id=… title=… state=inferred-known` | a prerequisite assumed known | confirm first, in its own turn (4c) |
| `source id=… role=… title=… url=… locator=…` | where it's taught | cite it (4b) |

The stage label (`n/m`, `transfer`) is for you; never show it to the learner.

After a re-check or a review, run `learn next <goal>` again (the results can change the next step) and teach its `next` line; ignore any `recheck`/`review` lines it repeats this session.

## 2. Re-check

Say briefly, in your own words, that it's been a while and you'd like to see what stuck, and that skipping is fine. Then for each `recheck` topic, in the listed order, one per reply:

1. Ask a first-step prompt (learn-activity, section 6). Don't number the questions or say how many are left.
2. Record it right away:

   ```
   learn evidence add <topic> --score full|partial|misconception|unsure --kind transfer --source review --goal <goal>
   ```

3. Stop when the misses (`misconception`, `unsure`) show enough of what didn't stick, or when the learner says skip.

## 3. Review

Run one short review activity on the `review` topic: a first-step prompt or a look-back task (learn-activity, sections 5–6). Record it as in 2.2.

## 4. Teach the step

### 4a. Transfer step

If the stage is `transfer`, the activity is the Pólya look-back task (learn-activity, section 5) and the explanation is a brief reminder, if any, so the task still tests whether the learner can use the method on their own. The CLI offers it only once it can count (a later UTC day than the last stage pass).

### 4b. Explanation

Size it from the evidence (`learn topic show <topic>` lists recent evidence):

- **First stage, no evidence**: give an instructional explanation, like a good textbook. Use each of these where it aids understanding: why it matters (the problem it solves), a link to what the learner already knows, the core idea and its intuition, a worked example, an analogy, a common misconception, the reasoning between steps spelled out (leave no gap for the learner to infer), and a short summary. Make every sentence help understanding; no filler.
- **Unverified representation or variant**: treat any representation or variant without verified evidence (`full` or `mastered`) as unknown and give a full instructional explanation rather than assuming transfer from a general definition.
- **Later stage**: fade to a short reminder or hint toward the new twist.
- **Strong evidence** (previous stage `full` with `hints=0`, or the learner breezed through the confirm questions): skip to the activity.

Rules:

- One atomic idea or variant per reply, short enough to take in before the activity.
- Summarise the `source` in your own words; short quotes only with attribution; never copy source text.
- Mention the source as further reading (title, link, locator) in a natural sentence. With no `source` line, say this topic isn't grounded in a source yet.

### 4c. Confirm prerequisites

If `learn next` returns `confirm` lines, ask one quick question about the first unconfirmed prerequisite in its own reply before giving the stage's explanation and activity (at most one question or activity per reply). Record every answer:

```
learn evidence add <prereq> --score full|partial|misconception|unsure --kind confirm --source lesson --hints <n> --note "<one line: what happened>" --goal <goal>
```

`full` marks it mastered; `partial` leaves it as it is. If it reveals a gap (`misconception` or `unsure`), run `learn next <goal>` and teach what it returns. Once all `confirm` prerequisites are checked without revealing a gap, move to the stage's explanation (4b) and activity (4d).

### 4d. Activity

Design, run, and grade one single-part activity for this stage (`stage_text`, `can_do`) by following learn-activity (no multi-part a/b/c or bundled activities). End the reply with the problem. Count hints given.

## 5. Record immediately

```
learn evidence add <topic> --score full|partial|misconception|unsure --kind stage|transfer --source lesson --hints <n> --note "<one line: what happened>" --goal <goal>
```

`--kind transfer` only for the transfer step. Write `--note` in English (short, factual), whatever language you teach in. Pass the score of the answer itself; the CLI counts a hinted `full` as partial. Record before writing the reply, so the session can stop at any moment.

Read the output:

- `topic id=… state=… stage=…`: the new position.
- `mastered=yes`: say so; the topic now comes back as reviews.
- `credited id=…`: those prerequisites got review credit; nothing to do.
- `prereqs_to_check=yes` with `prereq id=… state=… edge=…` lines: the learner failed this stage twice in a row (or lapsed on a mastered topic). Go to section 6 before the next step.

## 6. Diagnose a repeated failure

Never repeat the same explanation. Compare the two failed answers and name one cause:

1. **A listed prerequisite** (most suspect: `edge=inferred` or `state` not `mastered`): ask a first-step prompt on it. If missed, record it (`learn evidence add <prereq> --score … --kind stage --source lesson --goal <goal>`) and teach it next; the CLI routes back to this topic once it's solid.
2. **A prerequisite the map lacks**: load learn-map and follow "Add a missing prerequisite (during teaching)" in `workflows.md`, then teach it.
3. **The stage itself** (no prerequisite explains it): split the stage into its own topic with finer stages, then teach that:

   ```
   learn topic split <topic> --stage <n> --title "<t>" --can-do "<text>" --stage-text "<first stage>" [--stage-text "<next stage>" ...]
   ```

   The CLI prints the new topic's `id=` and makes it a prerequisite of `<topic>`. Give it a source link and any prerequisite edges it needs (`learn source link`, `learn edge add`).

After 2 or 3, regenerate the roadmap (`learn roadmap <goal> --save --reason "<what changed>"`) and tell the learner briefly why the path changed.

## 7. Keep going

After recording, write one reply that:

1. reacts to the answer like a teacher would (what they got right, or what to fix), briefly;
2. runs `learn next <goal>` and moves straight into that next step: if `confirm` lines are returned, ask the first `confirm` question in its own reply (4c); otherwise give its explanation (sized as in 4b), ending with its single-part activity question.

Never stop to ask whether to continue. Stop only when the learner says stop, the goal is complete, or they change the subject. Everything is already saved, so a closed session loses nothing.
