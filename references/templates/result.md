# Result: <plan title>

<!-- agents-kit: fixed-shape result -->

**Plan:** [./plan.md](./plan.md)
**Goals:** [./goals.md](./goals.md)
**Context:** [./CONTEXT.md](./CONTEXT.md)
**Started:** YYYY-MM-DD

## Current state
_Updated: YYYY-MM-DD_
- **Status:** executing — <one line: where things stand; for done, distinguish accepted scope from later confirmed delivery>
- **Pointers:** <branch `…` (base `…`), PR #… (url), SHA …, ticket … — or "none yet">
- **Last green:** <latest passing boundary, location, outcome, steps and tree or commit, passing commands and scopes with any `dependents left to CI`, full tree ID once committed and verified clean, or `none` before the first pass>
- **Unchecked paths:** <only while permission-only or ignored-content changes remain that no passing boundary checked: each path, or `too many to list`; removed when a boundary passes>
- **Next:** <one current action, then any `/implement-task step by step` marker, or `none`; refresh after confirmed delivery changes even when plan Status is done>

---

## Step N — <step title>

**Commit:** <SHA `<sha>` covering this step, when established>

---

## Checkpoint after Step N

**Outcome:** passed
**Commit:** <SHA `<sha>`; `none — no task changes`; ``none — no task changes; covered by `<sha>` ``; `local-only` with any ``; last landed `<sha>` ``; `pending — repo <repository>; branch <ref>; tip <sha or unborn>; digest <staged digest>; tree <prospective tree ID>; index <approved index digest>; attempt <absolute directory>` with optional `; observed <sha>; tree mismatch <hook or cause and changed paths>` and any ``; last landed `<sha>` ``; ``pending — last landed `<sha>` ``; `failed — <reason>`; ``failed — <reason>; last landed `<sha>` ``; `not run — checkpoint failed`; or ``not run — checkpoint failed; last landed `<sha>` ``; omit when checkpoint commits were not authorized>

---

## Final implementation commit

**Health:** <when a step or checkpoint owns the final implementation boundary, one summary line: its outcome, the tree or commit it covered, any uncovered or infra-bound command, any `dependents left to CI` record, and the owning section by name, optionally linked; otherwise a link to the section that owns the boundary. The owner's history evidence entry keeps the one full record; this line is not a second record>
**Commit:** <SHA `<sha>`; `none — no task changes`; `local-only`; pending attempt as at a checkpoint with any last landed SHA in Notes; `failed — <reason>`; or `not run — final health failed`; omit this section when final commits were not authorized>
**Notes:** <``covered by `<sha>` `` at a no-change gate, naming the most recent landed task-gate SHA when one exists; ``last landed `<sha>` `` for local-only work when available or across retries after new implementation invalidates a successful record; failure, signing hand-over, or resume settlement; otherwise omit>

---

## Acceptance

**Verified against:** [./goals.md](./goals.md)

**Health:** <full standalone finalization record naming each reused command and source (Last green boundary and tree ID or CI run and step), or the Final implementation commit Health summary when a step or checkpoint owns it>

- G1 — met (verified by <command / behavior observed>)
- G2 — met with caveats (<what's caveated and why>)
- G3 — unmet (<what's missing, what's needed to close the gap>)
- G4 — out of scope (excluded by plan scope, user-acknowledged)
- G5 — pending external (awaiting <what>, verified by <who/how>)
- G6 — pending live (<local evidence, or why the outcome cannot be reached locally>; awaiting <target / environment> check of <expected release>)

---

## In review

- G<n> — <what is awaited, who or what verifies it>
- <engineering target / environment> — <pending check>; owner <who>; next <action/evidence awaited>; goals <each G<n> it exercises, if any>

---

## Blocked

**Cause:** <external wait or unresolved failure>
**Tried:** <steps taken to clear it>
**Awaiting:** <evidence, dependency, or decision needed to resume>
**Health:** <Current state's Last green value, copied; `none` when that line is absent or reads `none`>

---

## Live verification

- <target / environment> — <expected release>; <observed release and time>; <workload health>; <functional or browser behavior>; <evidence>
- <target / environment> — not applicable (<evidence for one of the acceptance gate's not-applicable reasons>)

---

## Open findings

- <finding, follow-up, pending decision, or unfinished work> — <owner>; <evidence and next action>
- local-only permissions — <checkout, affected steps, paths, full modes before and required>; <owner and next action>
- Step <n> open check: <its definition> — <owner>; missing <capability>
- G<n> awaits verification of its rewritten wording: <pending check> — <owner>

---

## Settled choices

- <choice>: <option taken>, not <main rejected alternative>; <reason>

---

**Completed:** YYYY-MM-DD
