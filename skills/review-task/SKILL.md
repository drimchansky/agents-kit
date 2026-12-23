---
name: review-task
description: Use when asked to review, check, validate, or sanity-check a task's plan. Checks it against CONTEXT.md, goals, other task files, and current reality. Prints the assessment, then writes settled corrections to the task. Read-only requests edit nothing.
argument-hint: "[task slug or path; defaults to the session's task] [-x (cross-vendor grounding probe)] [-s]"
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. Load the domain pack: once `CONTEXT.md` is resolved, take its `**Domain:**` (default `engineering`) and apply `./references/<domain>/rules.md` on top of the core, plus the pack file each phase calls for (`exploration.md`, `verification.md`, …). If the domain has no pack, run the neutral methodology and say so.

Assess the plan against current artifacts. Print the entire assessment before the first edit, including loader repairs. Apply settled findings to task files afterward. Route redesign to `plan-task` and implementation to `implement-task`.

## Flags

- `-s`: check cited sources under `./references/workflow/source-check.md` while assembling the assessment. Print its References section before the first correction. A read-only request still reports the check.

- `-x`: add one read-only cross-vendor grounding probe in Step 2. Apply `./references/workflow/probe-cross-check.md`, `./references/workflow/probe-shape-grounding.md`, and `./references/workflow/probe-engines-cross-vendor.md`. Off by default. Record its outcome on the Plan Summary's `Cross-check:` line. <!-- cold -->
  The probe follows `./references/workflow/agent-fanout.md`.

## Locate the Plan

Resolve the folder using **resolve-current-or-ask** in `./references/workflow/task-layout.md`; accept a full `plan.md` path directly.

Start with the read-only loader under `./references/workflow/task-layout.md` § *Reading a resolved folder* on every invocation. Report its structure diagnostics. Leave identifier repairs until after the assessment and the required consent. Then read `plan.md`, `goals.md`, and `CONTEXT.md` in full, plus `ticket.md` and `result.md` when present. Read any `approaches.md` current decision and cited evidence under `./references/workflow/task-approaches.md`. The plan is the review subject. Open only these listed task artifacts for the assessment. Exclude the source ledger from ordinary batch reads and content searches, including question probes. Only an explicit `-s` check reads it. This whole-file read overrides only the loader's selective-read rule.

Before assessment, read applicable `GROUP_CONTEXT.md` files from disk, root-to-task, using `./references/workflow/task-store.md` § *Shared group context*. Resolve the chain from the folder's current location on every run. Outside registered roots, no group context applies.

The ticket supplies the upstream ask (`./references/workflow/ticket-format.md`); context supplies scope, assumptions, direction, and references. Goals define acceptance; step `**Goal:**` citations must cover them. Context and goals are required grounding. Flag missing context; report missing goals as the highest-priority gap, since quality and coverage cannot be assessed. An absent ticket is normal.

## When to Review

**Use when** validating a new or existing plan before execution, especially its integration points, shared changes, and new patterns.

**Skip when** execution is already requested → `implement-task`; or review exceeds the value of a trivial plan or clear bug fix.

## Review Process

### 1. Parse the Plan

Extract the goal, ordered steps, scope, integration points, and implicit assumptions. Capture each step's What, Verify, Depends on, and optional Due, Lead time, and Touches.

Read each `### Checkpoint after Step N` and its assertions. Engineering checkpoint assertions follow `./references/engineering/planning.md` § *Checkpoints*.

When the plan has `## Phase N — <title>` sections, read each plan phase's header and the description sentence under it. Note which steps and checkpoint each plan phase holds.

Restate the intent in your own words. Identify ambiguous steps without silently selecting an interpretation.

### 2. Ground in the Domain's Reality

Verify every integration point independently of the plan's exploration. Inspect actual artifacts for existence, assumed behavior, reusability or availability, and affected work. Names alone establish none of these. Investigate concerns before dismissing them or reporting them as defects.

With `-x`, launch the probe before grounding inline. Supply reality claims, integration points, reuse assumptions, referenced files/symbols/APIs, and the absolute project root. Require per-claim `CONFIRMED` / `CONTRADICTED` / `NOT FOUND` with `file:line` evidence. Use `./references/workflow/probe-cross-check.md`, `./references/workflow/probe-shape-grounding.md`, and `./references/workflow/probe-engines-cross-vendor.md`. Continue the primary pass while it runs; collect before Step 3 and re-check contradictions before assigning verdicts. Record the mandatory `Cross-check:` outcome, including `skipped (<reason>)` when unavailable. The probe supplements the primary pass. <!-- cold -->

For code, apply `./references/engineering/exploration.md`: inspect implementations, installed API versions, and message or transaction formats.

### 3. Assess Each Step

Give every step an evidence-backed verdict:

- **Feasible**: executable with existing patterns and infrastructure.
- **Feasible with caveats**: executable, but missing details.
- **Needs clarification**: interpretations differ enough to affect implementation.
- **Conflicts with what exists**: contradicts patterns, conventions, or constraints.
- **Infeasible as stated**: the required artifact or capability cannot support the step.

Assess every Verify criterion for concrete, testable evidence. Surface vague or untestable criteria now, with the affected step.

### 4. Audit Goal Quality

Apply every check in `./references/workflow/acceptance-criteria.md` to each goal:

- **good**: passes every dimension.
- **weak**: a limited shortfall; feedback rather than a blocker.
- **vague-or-untestable**: fails the bar; revise or mark `_(unresolved: ...)_` before execution.
- **unresolved**: already carries that marker; lift into Questions.

For each non-good goal, name the exact failing checklist dimension and suggest a concrete rewrite where possible. Lift all three non-good classes into Questions. Without goals, skip the audit and retain the missing-file finding as highest priority.

### 5. Check Acceptance Coverage

Use the loader report's `goalCoverage` and `structure` from Locate the Plan. If the root, script, or Node was unavailable, say so and map `**Goal:**` citations by hand. Do not report complete coverage when `structure.reliable` is false (`./references/scripts/task-state.md`). <!-- cold -->

Coverage is citation-driven, with one content judgment for partial delivery:

- **Covered**: `goals` names a citing step; list all citing steps.
- **Partially covered**: citing steps visibly deliver only part; name the missing behavior.
- **Uncovered**: listed in `uncoveredGoals` and not deferred; add a step or citation before execution.
- **Out of scope (deferred)**: listed in `scopePartition.deferred`; coverage is not required.

Flag `orphanSteps` and `unknownGoalCitations`. The explicit `**Goal:** none (infra/refactor)` escape is legitimate. Lift uncovered goals, orphan steps, stale citations, and unresolved goals into Questions.

### 6. Check Cross-File Drift

Compare these pairs for substantive contradictions:

- **ticket ↔ goals**, when present: each ticket criterion maps to at least one goal, and no goal contradicts ticket scope (`./references/workflow/ticket-format.md` § *Ticket → goals*).
- **ticket ↔ context**, when present: flag a re-prosed Problem Statement that has diverged from the ticket. Suggest a citation to `./ticket.md` (`./references/workflow/one-home.md` § *One home per fact*).
- **context ↔ goals**: compare goals against Not Doing, MVP Scope, Recommended Direction, Key Assumptions, and Decisions. Each `## Decisions` line is a settled rule.
- **context ↔ plan**: compare scope, assumptions, and Decisions lines, including unsettled assumptions treated as settled. Flag duplicated grounding content, verbatim or reworded. Suggest keeping its home and replacing copies with citations, preserving interleaved plan-time deltas (`./references/workflow/one-home.md`). Citations with refinements or re-verification notes are conformant.
- **approaches ↔ plan**, when present: compare steps and Approach against the selected dated decision. Flag a conflicting plan, a pending recommendation treated as selection, or a plan an open approach-wait entry in `CONTEXT.md` holds (`./references/workflow/task-approaches.md` § *Approach-wait entries*). Cite both locations and route selection changes to `choose-approach`; plan redesign remains `plan-task`'s. A superseded choice is historical evidence, not the current instruction.
- **goals ↔ plan**: inspect `scopePartition.missingFromPartition` and `inBoth` from Step 5. Every goal must belong to exactly one delivered/deferred partition.
- **plan ↔ result**, when present: compare recorded completion with checkboxes and step numbers. Check each checked step's work from its plan text and the commits its `**Commit:**` line names, as `resume-task` § *4. Drift Check Against Current Reality* compares them under **Done** and **Commit coverage**. List each Step or Checkpoint section the loader's `overfull-result-record` names, with its extra lines. Compare Current state's narrative and Next with the fixed result records and current Pointers, including post-completion delivery. Report a stale digest without changing lifecycle or Acceptance. Check the companion requirements in `./references/workflow/task-lifecycle.md` § *Companion result file*.
- **inherited group context ↔ task artifacts**: compare constraints against ticket scope, goals, context, and every step. Quote both statements and sources; cite the group path from the selected root. Name the task-local consequences. Apply the group-write terms in `./references/workflow/task-writes.md` to a verified change in the shared constraint. A contradiction-free chain produces no finding.
- **answered questions**: list each entry, or part of one, that records its answer while still under `## Open Questions` in the context or the plan (`./references/workflow/task-writes.md` § *Answered entries under Open Questions*).
- **status fields**: validate only the plan's lifecycle vocabulary and required companion sections (`./references/workflow/task-lifecycle.md`). Ignore legacy Status headers in context or result. Absence of result is conformant only for `to-do` or `skipped`; this check still runs when the plan/result pair cannot.

Report substantive drift with its evidence before proposing corrections.

### 7. Identify Gaps

Check failure modes and boundaries, actor transitions, required inputs, dependency order, domain constraints, and missing execution details.

For Due/Lead time, confirm each lead time fits its own and dependent deadlines, including early starts for long-lead work. Check declared `Touches:` against actual edits and all generator outputs. Check disjointness across parallel chains apart from declared overlaps in `## Shared files`. See `./references/engineering/planning.md` § *Declaring edit surfaces (`Touches:`)* for engineering traps.

Check placement against `plan-task` § *8. Add Checkpoints*. Trace each dependency to the earlier `Verify` criteria and check every chain join. Flag missing, unnecessary, or misplaced checkpoints. Plans record no request for parallel execution, so count an existing chain phase as requested and its join as necessary. Flag missing, misplaced, vague, or health-shaped assertions. For engineering outcomes use `./references/engineering/planning.md` § *Checkpoints*.

Report phase findings separately from checkpoint findings. Apply these layout checks only to plans with a `## Phase` heading (`plan-task` § *Output*):

- Flag steps before the first phase header or after a checkpoint without an intervening phase header.
- Flag a missing description sentence or one that repeats or paraphrases a checkpoint bullet from its phase.
- With no checkpoints, flag the phased layout and recommend `## Steps`. Otherwise flag any phase before the last without a closing `### Checkpoint after Step N`.

Identify chain phases under `plan-task` § *8. Add Checkpoints*. Only in those phases, including the last, flag fewer than two chains, a chain over three steps or any step lacking `Touches:` paths. Flag any step there that edits a path another chain edits outside `## Shared files`. Also flag links to or imports of files another chain creates.

For an engineering plan, assess `## Live verification` against `./references/engineering/acceptance-gate.md` § *Resolve live targets*. Trace frontend, backend, and deployed library consumers independently; check preprod/prod dispositions, expected-release identity, workload health, live behavior, and browser journeys where applicable. Flag unknown targets, missing access, or an unsupported `not applicable` disposition as pending, even if no live goal is cited. Report each goal that needs live evidence under that file's § *Live evidence per goal* when no preproduction or production check names it and no supported reason shows its state is unreachable.

Historically completed plans follow `./references/engineering/acceptance-gate.md` § *Acceptance-gate recipe*.

For code, also apply that file's Common gaps to check in a code plan, including UI states, navigation, data, analytics, and patterns.

Assess whether large work contains independently useful, verifiable delivery seams and identify dependencies (`./references/workflow/decomposition.md`). Name candidate sibling outcomes when a split would improve delivery. Keep a tightly coupled fix together. For an explicit one-task request, flag unbounded steps and propose bounded steps within the same folder. Treat the cut as a proposal for `plan-task`, never create folders during review.

### 8. Check Pattern Consistency

Compare structure, conventions, and enforced boundaries with similar work. Assess justification for new dependencies, patterns, or exceptions. For code, use `./references/engineering/exploration.md`'s pattern checks.

### 9. Research the Questions

Collect and deduplicate candidates from Steps 3–7: unclear steps, Verify criteria, goal quality, coverage, stale citations, drift, and gaps. One unresolved goal is one candidate. With none, skip research and omit its outcome line.

Research a question inline when a few targeted reads settle it. For a question that needs wide reading, launch a read-only native probe as soon as Step 7 closes, while Step 8 runs. Batch related questions into one probe. Apply `./references/workflow/probe-engines.md`, `./references/workflow/probe-shape-options-research.md`, and `./references/workflow/agent-fanout.md`. Collect all probes before rendering Questions.

Re-check each classification before adopting it:

- **ANSWERED**: reject the classification when it cites a task folder's own `history.md` or `observations.md`, or a `GROUP_HISTORY.md`. Otherwise verify the citation settles the question. Move it to Answered by research. Clear its originating finding only if that same re-check disproves the finding. When the answer supplies repair content, retain the finding and cite the answered entry.
- **OPTIONS**: verify every citation and trade-off; attach 2–3 grounded options and a reasoned recommendation to the surviving candidate. Apply the recommendation to choices `../../CORE_RULES.md` § *Ask Before Assuming* lets the agent settle. Other choices stay questions.
- **NO-EVIDENCE**: repeat the named source-and-location search enough to support absence. Mark a genuine preference question; invent no options.

Promote only the unsettled OPTIONS and NO-EVIDENCE candidates into numbered Questions. Their originating sections retain the finding and cite its question number. A settled candidate's originating section retains the finding and names the recommendation it adopts. Settled candidates still count as optioned on the outcome line.

Also research inline when a question that needs wide reading gets no probe answer: no engine is available, its probe dies, or it arises after the probes launch. Count only these under the outcome line's skipped segment, with reasons. Research rejected classifications inline too, counting them in the separate rejected-classification segment. A probe does not block the assessment; research remains required for every candidate. Use the exact outcome grammar in `./references/workflow/probe-shape-options-research.md`.

### 10. Apply the assessment

Print every applicable section through Confirmed before changing any file. Include `## References` from the source check only with `-s`. Preserve the pre-edit assessment. On an explicit read-only request or skipped plan, end with its Handoff. A read-only run lists settled candidates and applies none.

For a writable run, use `./references/workflow/task-writes.md` and `./references/workflow/task-progress.md`. On a model-invoked run, ask before applying corrections and wait. Name the affected files, history entries and Current state refresh. Ask approval for an identifier repair as one unit, showing the read-only diagnostics it would fix. Afterward, report its applied mappings under `./references/workflow/task-writes.md` § *Change list*.

When asking about independent corrections, group them under `./references/workflow/asking-questions.md`. <!-- cold -->

- Use verified step reach and settled scope decisions for missing or conflicting goal partitions. Add a goal for an uncovered ticket requirement under the durable ID rules. Retire a goal or change the ask only on evidence that the requirement changed.
- Repoint stale or missing step citations to the goal the step delivers. Use the infrastructure escape when it applies, or add a warranted goal. Send step removal to plan-task.
- Apply the assessment's concrete rewrite of a vague Verify criterion. Record its prior and new wording in task history. A settled clarification can correct What, Verify, or Scope within the finding. Apply supported goal-quality rewrites and clear settled unresolved markers. Route an unsettled redesign to plan-task.
- Resolve contradictory grounding with its current evidence, preserving the superseded wording in history. Replace repeated plan grounding with a citation and retain plan-specific refinements. Refer approach selection to choose-approach and infeasible or conflicting steps requiring redesign to plan-task.
- Apply each settled candidate's recommendation at its owning context or plan section, within the limits above. It is a correction for the model-invoked approval. Record it under `./references/workflow/task-writes.md` § *Result and open findings*. Route a recommendation that needs redesign to plan-task with its settled choice.
- Route each numbered question to its owning context or plan section. Reuse the assessment's research, trade-offs and recommendation. Record each confirmed answer under `./references/workflow/task-writes.md` § *Write at the owning surface*, with its declined options in the history entry. Keep each unanswered choice, or the open part of one, with its options under Open Questions and name the owner. A disproved finding needs no edit.
- For each overfull section listed in Cross-File Drift, apply `./references/workflow/task-writes.md` § *Overfull step and checkpoint sections*.
- For each answered entry listed in Cross-File Drift, apply `./references/workflow/task-writes.md` § *Answered entries under Open Questions*.
- Repair unbacked step, goal and lifecycle claims. Re-prove every marker advanced in this run using the progress gate. Refresh Current state and Open findings, then print the files and sections changed, with their evidence.

## Output Structure

### Plan Summary

Restate the goal and step list. With `-x`, close with `Cross-check:` per `./references/workflow/probe-cross-check.md`; omit the line without the flag. <!-- cold -->

### Feasibility Assessment

For every numbered step, give its title, verdict, supporting artifact or constraint, required changes, and Verify-criterion assessment.

### Goal Quality

Always render this section. List each goal's quality tag and failing dimension; explicitly say when all are good. If goals are missing, state that and skip the audit.

### Acceptance Coverage

Always render each goal ID with its coverage tag and citing steps, then orphan steps and stale citations. Without goals, state the highest-priority gap and omit per-goal mapping.

### Cross-File Drift

Always render this section, grouped by artifact pair; write `no drift detected` when clean. Skip the plan/result pair when no result exists, but always render Status fields.

### Gaps

Group missing execution details by category. Include delivery-boundary candidates and dependencies when a useful split exists; for an explicit one-task request, report step and checkpoint improvements within the existing folder.

### Questions

When research answered candidates, open with **Answered by research**: question, verified answer, and evidence locator. Retained originating findings cite these entries as repair evidence.

Then number the questions § 9 promoted. Each names its plan location and the implementation decision it affects. A question with researched options also carries their trade-offs and a reasoned recommendation. For a genuine preference, explicitly mark that no available source bears on it.

Close with `Question research:` per `./references/workflow/probe-shape-options-research.md` whenever any candidates existed, even if research answered them all.

### Confirmed

List the aspects verified and ready to execute.

### Handoff

Use the Handoff in `./references/workflow/user-facing-messages.md` § *Blocks* after corrections, or after the read-only assessment. Name the verified outcomes, changes applied and remaining questions with their owners. Report evidence limits, the handoff token, and any skipped research or cross-check. Route execution to implement-task, redesign to plan-task, and a pending or changed approach selection to choose-approach.
