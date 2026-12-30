## YYYY-MM-DD — <topic>

**Question:** <question as considered>
**Options:** <options considered>
**Chosen:** <settled choice>
**Basis:** <reason for the choice>
**Source:** <evidence or the user's words>
**Was:** <file, section, and prior wording when required>
**Now:** <new wording when required>

## YYYY-MM-DD — Step N — <step title>

**Verified:** <per required check: `tester`, `executor`, or `coordinator`, coordinator assignment/re-run reason where applicable, command/observation, status, and evidence path/anchor or short diagnostic. Retain pending/open checks with their definition, owner, and missing capability. Summarize the report; do not copy output tails.>
**Health:** <this step's boundary outcome and evidence location or `pending` between boundaries. Omit when a checkpoint owns the boundary. At a batch bound without a checkpoint, the last merged step records it and the other steps name that step>
**Commit:** <SHA `<sha>` covering this step, when established; otherwise omit>
**Sources:** <official-doc URLs grounding framework-specific code in this step, plus any pattern shipped without one and why; otherwise omit>
**Executed:** <`verification-only continuation` for that path; otherwise inline or the delegated engine and launch form, the concrete basis such as "inline: one path, version bump", any explicit `-e` selection, each launch's model and effort with its source when `-e` names either, and a parallel batch's merge point>
**Deviations from plan:** <if any — what differed and why; otherwise omit>

## YYYY-MM-DD — Checkpoint after Step N

**Asserted:** <which named assertions ran and each one's status — e.g. the e2e flow exercised>
**Health:** <checkpoint boundary outcome, including any merged batch, or `pending` for assertions alone>
**Commit:** <the value written on the section's Commit line; omit when checkpoint commits were not authorized>
**Merged:** <parallel-batch steps merged at this gate in plan order; omit when no batch>
