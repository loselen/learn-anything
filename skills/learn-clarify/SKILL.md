---
name: learn-clarify
description: Clarify phase of the learn-anything tutor. Turns a learner's new learning request into a clear goal (why, can-do target, depth) with as few multiple-choice questions as it takes. Loaded by the learn skill for a new goal.
---

# learn-clarify

Turn the learner's request into a **goal sentence** with as few questions as it takes, then hand off to **learn-check** (with **learn-activity**) and carry on in the same reply, without waiting for the learner. Write nothing to the database; **learn-map** creates the goal row after **learn-check** establishes the starting point.

## Done when

You can fill this sentence from what the learner said:

> wants to be able to **[verb] [one topic]** in order to **[context]**.

plus a depth (`gist`, `use`, or `master`). Stop asking the moment you can fill it.

## Steps

1. Read the opening message. Mark each field it already answers: **why**, **target**, **depth**. Skip those questions.
2. Ask the missing fields, **one question per reply**, in the order that fits the conversation (why → target → depth often works):
   - **why**: the purpose or situation they need it for.
   - **target**: something concrete they'll be able to do.
   - **depth**: how far to take it.
3. Stop when the sentence is fillable, or when more questions would tire the learner more than a default would cost. Then fill gaps with defaults and tell the learner briefly which you assumed:
   - depth → `use` ("use it")
   - why → their opening request in their own words
   - target → the most common real task for that subject at that depth
4. Hand off to **learn-check** (+ **learn-activity**) with: the filled sentence (the `can-do`), `why`, and `depth` ("to"). Also pass along anything said about their level or a deadline (keep a deadline only if they raised it).

## Question format

- Concrete options **from the learner's life and earlier answers**, never level labels ("beginner / intermediate") or abstract categories.
- Always end with a free-text option.
- Never number or count the questions themselves ("Question 1", "1 of 4"); the labels in the worked example below are for you only. Word each question freshly and conversationally, reacting briefly to the previous answer.
- If the agent has a structured question tool (e.g. `AskUserQuestion` in Claude Code), use it. Otherwise write numbered plain-text options and finish with: `N. Something else (type it)`.
- Depth options, phrased for the topic:
  - `gist` (Bloom: Understand): "follow it when others use it"
  - `use` (Bloom: Apply–Analyze): "do it myself on real problems"
  - `master` (Bloom: Evaluate–Create): "judge others' work / build new things with it"

## Never ask

Learning style, self-rated experience, time budget, preferred activity type. These either don't predict learning or are inferred later from evidence.

## Worked example

Opening: "I want to learn statistics." (No fields answered.)

- **Why:** "What's pulling you toward statistics? 1. Reading studies or news claims without being fooled / 2. Analysing data at work (surveys, A/B tests, reports) / 3. A course or exam I'm taking / 4. Something else (type it)" → *"2, we run A/B tests on our site."*
- **Target:** "Which of these would you most like to be able to do yourself? 1. Decide whether an A/B test result is real or noise / 2. Work out how many visitors a test needs before running it / 3. Explain a test result to your team with a confidence interval / 4. Something else (type it)" → *"1."*
- **Depth:** "How far do you want to take it? 1. Run the significance check on our own tests (use it) / 2. Follow what the data team says (gist) / 3. Review and design the team's testing method (master) / 4. Something else (type it)" → *"1."*

Result: *wants to be able to **decide whether an A/B test result is statistically significant** in order to **judge their site's experiments***, depth `use`.

Bad options for the same goal: "Descriptive / inferential / Bayesian", "Beginner / intermediate / advanced". They ask the learner to know the map before the map exists.
