# learn-map secondary workflows

Use these workflows when maintaining an existing map or grounding an ungrounded goal.

## Ground an ungrounded goal

Run this even when the goal's subject is already in the map.

1. `learn roadmap <goal>` lists the goal's topics; `learn goal show <goal>` and `learn topic show <target>` give the can-do, subject and depth.
2. Run the research brief (`SKILL.md`) with them (subagent or inline) using `learn source read <url> --save`, and register each source with:

   ```
   learn source add --title "<title>" --url <url> --tier A|B|C --outline "<table of contents or unit order as extracted>" [--authors "<authors>"] [--publisher "<institution>"] [--license "<license>"] [--locator "<section or page>"]
   ```

   On a URL already saved it updates that source in place and reuses the saved page text.
3. Link each topic to the source section that teaches or defines it:

   ```
   learn source link <topic> <source> --role defines|teaches|prereq_evidence|exercise [--locator "<section or page>"]
   ```

4. Re-add each edge a claim supports with:

   ```
   learn edge add <topic> <prereq> --source <source> --locator "<section or page>" --quote "<verbatim text from learn source read>"
   ```

   This upgrades the existing edge in place.

## Add a missing prerequisite (during teaching)

When `learn-teach` finds a gap the map lacks:

1. Run the research brief scoped to that one topic and its one edge (inputs: the missing prerequisite's can-do, the subject, the depth) with `learn source read <url> --save`.
2. Check `learn topic find <key words of its can-do>` to reuse an existing topic or add a new one with `learn topic add --title "<short title>" --can-do "Given <X>, the learner <does Y>." --subject <subject> --stage "<first stage>" [--stage "<next stage>" ...]`.
3. Register and link the source (`learn source add`, `learn source link`), then add the edge (`learn edge add <topic> <new-prereq> --source <source> --locator "<section or page>" --quote "<verbatim text>"`).
4. Regenerate the roadmap (below).

## Topic split, merge, and roadmap regeneration

- **Merge** two topics when no learner would plausibly pass one and fail the other: `learn topic merge <keep> <drop>`.
- **Split / Promote** a stage to its own topic when a learner fails the same stage twice for a reason you can't pin down, or when a stage needs its own prerequisite: `learn topic split <topic> --stage <n> --title "<t>" --can-do "<text>" --stage-text "<first stage>" [--stage-text "<next stage>" ...]`, then `learn edge add <new-topic> <its-prereq> ...`.
- **Regenerate** only on a meaningful change (graph edit or failed check): `learn roadmap <goal> --save --reason "<what changed>"` and tell the learner briefly what changed (the output lists `added`, `removed`, `moved`).
