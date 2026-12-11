---
name: plan-task
description: Use when asked to plan, design, architect, scope, or break down a feature or change before implementation.
argument-hint: "[task or feature description, task folder or destination path; defaults to the session's task]"
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. Load the domain pack: once `CONTEXT.md` is resolved, take its `**Domain:**` (default `engineering`) and apply `./references/<domain>/rules.md` on top of the core, plus the pack file each phase calls for (`exploration.md`, `planning.md`, …). If the domain has no pack, run the neutral methodology and say so.

Write `goals.md` (acceptance) and `plan.md` (execution) into the resolved task folder. Summarize in chat with file links.

## When to Use

**Plan when** the user asks to plan a task, at any size. This includes a one-line change in an existing task folder without a plan. Choose the tier under § *Scaling Plan Depth*. Never decline to plan because the change is small, obvious, or its approach is already settled.

For a `skipped` plan, stop after Step 2's read-only load. Report the plan and its status. Ask whether to start a new task folder or explicitly confirm revival through `/implement-task`. Leave the skipped folder untouched. A new task proceeds from Step 2 in its own folder. After revival, `implement-task` reloads and applies any approach hold before execution (`./references/workflow/implement-task-edges.md` § *Reviving a skipped plan*). A run that ends at this question closes with the route question guidance in § *Output*.

For a `done` plan, first check whether `result.md` exists. If it exists, use Step 2's format check under `./references/workflow/task-layout.md` § *Result format before writing*. If the result awaits conversion, report the need for hand repair. If its format is uncertain, report the evidence needed to identify it. In either case, stop with the stop instructions in § *Output* and leave the folder in place. For a current-format result, first check `result.md` for required `Acceptance`, before reading any checkout. When `Acceptance` is missing, stop for repair as below, whatever the branch or checkout state. When the user reports that a verified outcome regressed, also stop for repair as below before reading any checkout, whatever the branch or checkout state. Otherwise check current artifacts against recorded completion for any regressed outcome (`./references/workflow/task-progress.md` § *Downward repairs*). For an engineering task, read current artifacts in the worktree holding the live branch on `result.md`'s Current state `**Pointers:**`, uncommitted changes included, or in that branch's commits without a worktree. For another domain, or an engineering task without a resolved Git repository, read current artifacts where they live. For an engineering task with a resolved Git repository and no live branch, first resolve the delivered commit `<sha>`. When Pointers mark a branch `(removed …)`, take `<sha>` from its `merged at <sha>` marker (`./references/workflow/task-delivery-edges.md` § *Removal*). For an older removed-branch marker lacking `merged at <sha>`, resolve `<sha>` through `./references/workflow/task-siblings.md` from the merged PR's `mergeCommit.oid` or the current successful Final implementation commit record's SHA. When Pointers record no branch, resolve `<sha>` through the same reference from that Final record's SHA alone. That reference also covers a no-change Final's covering SHA. Read the current checkout only after `git merge-base --is-ancestor <sha> HEAD` exits 0. When that check fails, `<sha>` is missing locally, or no delivered commit resolves, report that the regression check did not run, and do not route to `/resume-task`. Tell the user to update the checkout or run from a checkout containing `<sha>`. When no delivered commit resolves, name the missing commit record instead. Leave the task folder untouched and stop with the stop instructions in § *Output*. Run no further planning steps. When `result.md` is missing, first take the legacy-file check in `./references/workflow/implement-task-edges.md` § *Existing-task gate*. If the folder holds a legacy entry, stop as the check directs and leave the folder untouched. Close with the legacy-file instructions in § *Output*. When the check finds no legacy entry, stop for repair. Stop the same way when the `Acceptance` check finds required `Acceptance` missing. Stop the same way when the user reports or the artifact check finds a verified outcome regressed. In each case, leave the task folder untouched. Offer no new task folder. Report the plan, its `**Status:**`, and the missing `result.md` or evidence. Stop with the repair instructions in § *Output*, which route to `/resume-task` for the `done → executing` repair (`./references/workflow/task-progress.md` § *Downward repairs*). Test that folder's whole path for an Archive container under `./references/workflow/task-archiving.md` § *Already archived is asked of the whole path up to the store*. When the folder is archived, those instructions first route to moving it out of Archive by hand, then to `/resume-task`. Treat any other request on a `done` plan as new scope. When the user has yet to choose a route, write neither `goals.md` nor `plan.md`. Report the plan and its `**Status:**`, then ask whether to start a new task folder, which replaces reopening the `done` plan. A new task proceeds from Step 2 in its own folder. A run that ends at this question closes with the route question guidance in § *Output*.

When Step 2's recorded-done check finds a folder without `plan.md` recorded done, write nothing to that folder, neither `goals.md` nor `plan.md`. Report each done record and its file. When the user reports that a verified outcome of that task regressed, route to withdrawing each done record by hand first. The route then reruns `/plan-task` on that folder. Otherwise, ask whether to start a new task folder. A new task proceeds from Step 2 in its own folder. A run that stops here closes with the recorded-done instructions in § *Output*.

Apply Step 5's approach holds before reusing or revising a live plan. When a hold applies, stop with the approach-hold instructions in § *Output*. When the user explicitly requests an in-place revision of a live plan, follow that route under § *Invariants* → **Existing content**. Otherwise reuse an existing plan when it covers the request, remains valid, and its `**Status:**` is neither `skipped` nor `done`. Reuse also requires that Step 5 needs no new `## Approach` citation.

When a live plan fails reuse and the user has yet to choose a route, write neither `goals.md` nor `plan.md`. Report the plan and its `**Status:**`, then ask whether to revise it in place or start a new task folder. A run that ends at this question closes with the route question guidance in § *Output*.

**Skip when** the user wants the change made without a saved plan: suggest `implement`. For an existing task without a plan, follow the route order in `./references/workflow/task-approaches.md` § *Other readers and writers*. First check `approaches.md` for a pending comparison and `CONTEXT.md` `## Open Questions` for an open approach-wait entry (`./references/workflow/task-approaches.md` § *Approach-wait entries*). When either holds, suggest `/choose-approach` instead of `implement` or planning. Otherwise, offer to plan the change when its `approaches.md` reads `selected`. The existing-task gate stops `implement` in each of these cases (`./references/workflow/implement-task-edges.md` § *Existing-task gate*). An idea too vague to scope goes to `refine-idea` first. For code, file count informs plan depth, never whether to plan (`./references/engineering/planning.md` § *When to plan a code change*).

## Inputs

The user's request with any constraints or prior discussion; a slug or destination path when given; the folder's `CONTEXT.md` and, when present, `ticket.md` and `approaches.md`. Read these artifacts under § *Invariants*. Record settled context answers under § *10. Flag Open Questions*.

## Invariants

- **One folder, fixed names.** `goals.md` and `plan.md` land beside `CONTEXT.md` in the folder Step 2 resolves, one plan per folder, no slug prefix.
- **Slug.** The folder name is the user's bare kebab-case token when they give one. Otherwise derive 2–5 lowercase kebab-case words capturing the gist (`add-csv-export`). Do not ask. Pick a more specific one when it collides with a different effort's folder.
- **Multi-part efforts.** Assess independently useful, verifiable delivery seams before drafting steps (`./references/workflow/task-siblings.md`). Apply `./references/workflow/decomposition.md`'s one-task boundary when deciding whether to propose siblings through `decompose-task`; materialize a confirmed cut only after its proposal.
- **Existing content.** Keep `approaches.md` byte-for-byte unchanged throughout this run. Preserve existing context apart from the settled questions § *10. Flag Open Questions* records and proven identifier repairs. Preserve hand-authored goal acceptance wording, allowing only the loader's proven identifier repair (`./references/workflow/task-authorship.md`). `ticket.md` is `/prepare-ticket`'s. Refine `plan.md` through conversation and write it once, unless the user asks for revisions in place. A requested in-place revision applies `./references/workflow/task-siblings.md` § *Revising a cited plan* before it removes, defers, or renumbers a step.
- **One home per fact.** Cite what the folder already records; the plan carries only this pass's deltas (`./references/workflow/one-home.md` § *One home per fact*).

`goals.md` is a static acceptance input: a `## Goals` list of `G<n>` criteria, no description prose, no `**Status:**` field (`./references/workflow/task-goals.md`). Its proven identifier repair changes no acceptance wording. Apply `./references/workflow/task-authorship.md` for semantic edits and `./references/workflow/task-progress.md` for their later verification.

## Planning Process

### 1. Clarify Requirements

Restate the task, separating explicit requirements from assumptions. Ask about critical ambiguities before proceeding. Identify what "done" looks like.

### 2. Resolve the Task Folder and Read CONTEXT.md

Resolve under `./references/workflow/task-layout.md` § *Discovery rules for skills*, using **resolve-or-create** and its session-task rule. Ask when the request may continue an established task or several matches are plausible. Use the user's token as the slug when it is a bare kebab-case token, which that section treats as a slug; otherwise derive one under § *Invariants* and state it in chat. Place new work under `./references/workflow/task-destinations.md`, but create nothing until Step 7 retains one task.

For an existing folder without `plan.md`, first take the legacy-file check in `./references/workflow/implement-task-edges.md` § *Existing-task gate*. If the folder holds a legacy entry, stop as the check directs. Close with the legacy-file instructions in § *Output*. Next take `./references/workflow/implement-task-edges.md` § *Existing-task gate* → **Recorded-done check**. When it finds the folder recorded done, take the recorded-done route under § *When to Use* without loading the folder. Then apply `./references/workflow/task-layout.md` § *Reading a resolved folder* to existing folders. When `plan.md` exists, use its read-only command first to assess reuse under § *When to Use*. Report structural diagnostics. Unreliable coverage cannot establish reuse. Run the repair command on that folder only when the plan qualifies for reuse apart from diagnostics caused by malformed goal IDs in `goals.md`, or after the user chooses in-place revision. In the reuse case, reassess reuse from the post-repair state. Explicit read-only requests and holds, including skipped plans and legacy results, keep their read-only handling. For a folder without a plan, follow the pre-plan loader rules. Report repair before using its state. Stop on repair failure and hold work that depends on unresolved identities.

Read `CONTEXT.md` and `ticket.md`. When `approaches.md` exists, read its current decision, criteria, unresolved questions, and cited decision evidence under `./references/workflow/task-approaches.md`. It remains optional. Surface a missing `./ticket.md` citation in chat rather than editing it in.

Before Step 3, load inherited grounding under `./references/workflow/task-store.md` § *Shared group context*. It constrains goals, approach, and steps without adding requirements. Cite each inherited fact's group file in References, Exploration Findings, or Approach (`./references/workflow/context-schema.md`).

**Scaffold a missing `CONTEXT.md`** (for a new folder, when Step 7 creates it) from `./references/templates/CONTEXT.md` per `./references/workflow/context-schema.md`: fill `Problem Statement` from the task description, or cite `./ticket.md` when present. Add `Key Assumptions to Validate` only for actual assumptions; leave no empty headings or template prompts.

**Infer `**Domain:**`** from the task, or carry over what `refine-idea` set. Default to `engineering` for code or ambiguity within a coding context. When the task is clearly non-code and the domain is unclear, ask: a wrong `**Domain:**` loads the wrong rules.

### 3. Draft the Goals

Draft goals before designing the plan, so scope and delivery seams derive from fixed, ID'd outcomes. Write a new `goals.md` after Step 7 selects the one-task boundary and before writing plan steps.

- **Goals exist:** run each through `./references/workflow/acceptance-criteria.md`, restate them naming any that fail, and ask whether to proceed or revise. Never silently overwrite acceptance wording.
- **No goals file:** with a `ticket.md`, sharpen each acceptance criterion into one or more `G<n>` goals (`./references/workflow/ticket-format.md` § *Ticket → goals*). Otherwise draft from the task description and `CONTEXT.md`. Every draft goal passes `./references/workflow/acceptance-criteria.md` before the file is written in Step 7.

A goal confirmable only outside the session, a sign-off or a live state, carries the `(external)` marker (`./references/workflow/acceptance-criteria.md` § *Externally-verified goals — the `(external)` marker*). Unclear which class a goal is → ask.

For engineering tasks, resolve live verification by affected target under `./references/engineering/acceptance-gate.md`, regardless of declarations or goal wording. Add an `(external)` goal only when the requested outcome itself needs downstream confirmation. Do not silently add one to hand-authored goals merely for the gate.

**Goals clarification** uses one batched round for goals that fail the checklist or whose verification class is unclear. Each question names the goal, says which step it changes, and offers options. This round does not settle Step 5's approach choices. A deferred question leaves its goal marked `_(unresolved: <short note>)_` for `review-task` and `implement-task`.

Lead each goal with the benefit or observable behavior for a user, caller, or operator. Internal work may name an operational outcome. Keep thresholds, compatibility obligations, and failure behavior as acceptance details; place commands and test recipes in the delivering step's `Verify`. "User can export the current filter as CSV" is a goal; "Add a `formatCsv()` helper" is a step.

### 4. Explore the Domain's Reality

Explore before designing, per the domain's exploration guide (`./references/engineering/exploration.md` for code): prior work to model on, blast radius, existing constraints. Confirm what `CONTEXT.md` settles still holds; add `## Exploration Findings` only for this pass's deltas and cite CONTEXT for the rest.

When an approach comparison exists, verify its selected option against current sources and inherited constraints during exploration. Record new evidence without changing its history.

### 5. Evaluate Approaches

With `approaches.md`, apply `./references/workflow/task-approaches.md` § *Other readers and writers*. A selected choice produces a citation to its existing dated decision in `## Approach`, with only plan-time refinements. Do not repeat the comparison or copy its rationale.

A pending comparison, an open approach-wait entry in `CONTEXT.md` (`./references/workflow/task-approaches.md` § *Approach-wait entries*), or material evidence contradicting a selected choice holds this run under that section; § *Output* gives its ending. Independent clarification may continue. Preserve a contradicted selection and present the evidence; never silently choose a replacement.

Without a comparison record, compare viable approaches, including ones the user may not have considered, and recommend one with its reasons. Weigh alignment with existing patterns, minimum complexity, risk and reversibility, and effort, a line per axis.

Settle each approach choice yourself and record it in `## Approach` with a one-line reason (§ *Output*). Ask only about an impactful choice, as `../../CORE_RULES.md` § *Ask Before Assuming* defines it.
Without a comparison record, when an approach decision is needed, `## Approach` cites CONTEXT's `## Recommended Direction` if present and records only plan-time refinements.

### 6. Define Scope

- **In scope:** the goals this plan delivers, by ID, and what changes.
- **Out of scope:** the goals deferred, by ID, and what stays unchanged even if related.
- **Boundaries:** where this work ends.

Write the split as the goal-ID partition `./references/workflow/task-goals.md` fixes: explicit lists, no ranges. An exclusion's *why* stays in CONTEXT's "Not Doing"; a `ticket.md`'s In/Out scope fixes the product boundary. Cite both.

### 7. Break Down Steps

For an engineering plan, fill the template's `## Live verification` after Scope; drop that section for other domains. List each affected target and its preprod/prod disposition under `./references/engineering/acceptance-gate.md` § *Resolve live targets*. For applicable environments, name expected-release evidence, workload and health checks, the live functional check, and the changed browser journey for frontend targets. Name the verifier and next action for checks that must wait. A justified `not applicable` entry cites the repository evidence for no deployed runtime or absent environment. An unknown target or missing access remains pending, never `not applicable`. Do not force a live check into a new goal or a local implementation step solely to make coverage appear complete.

Assess whether the goals form delivery outcomes that can land and be verified independently. If so, route to `decompose-task` for its proposal and confirmation before this planner creates a new folder or writes new goals or a plan (`./references/workflow/decomposition.md`); goal count alone is not a split rule. Keep a tightly coupled fix together. If the user requested one task, retain one folder and plan while using the seams to bound steps and checkpoints. Write the drafted goals here before writing plan steps.

Order steps as vertical slices, each delivering one observable outcome end to end, so integration risk surfaces early. Use layers only when a foundational piece has no vertical seam.

Every step carries **What** (one concern, one sentence), **Verify** (how to confirm it worked; a step without one is too vague or too small), **Goal**, and **Depends on**. Format: § *Output*.

- **`Goal:`** follow `./references/workflow/task-goals.md` for step citations, the infrastructure escape, and delivered-goal coverage.
- **`Due:` / `Lead time:`** *(optional)* for time-anchored domains; omit for code.
- **`Touches:`** *(optional)* the step's declared edit surface. `implement-task` runs steps in parallel only when each declares one, no `Depends on:` path connects them, and the surfaces are pairwise disjoint; undeclared runs serially. Declare only where parallel execution is plausible. For code, `./references/engineering/planning.md` lists the shared-artifact traps.

Split a step whose title contains "and", touches two independent subsystems, or needs more than three acceptance bullets. For code, `./references/engineering/planning.md` adds sizing guidance and worked examples.

### 8. Add Checkpoints

For plans over ~5 steps, insert a **Checkpoint** every 2–3 steps that re-verifies the integrated whole. Skip them for shorter plans, where the last step's verification doubles as the end-to-end check.

A checkpoint names concrete end-to-end outcomes the health recipe cannot prove ("user can log in and see dashboard"); the integrated suite runs at the adjacent health boundary. For code, `./references/engineering/planning.md` gives the assertions. Checkpoints are gates, not steps: no `- [ ]` checkbox. Format: § *Output*.

In a phased plan, place each checkpoint where a phase's theme ends. A theme holds while the phase's steps share one surface or build on one another within the phase. Each phase before the last holds two or three steps, so end a phase at its third step even while its theme continues. End it one step earlier when the next phase would otherwise hold a single step and not be the last. When a theme ends after one step before the last phase, that step joins a neighboring theme's phase. Join a neighboring one-step theme when there is one. All steps that document, register, or verify the whole plan form the last phase together, with no other step. That phase takes no checkpoint between its steps, whatever its step count, so the 2–3 step cadence does not apply within it. When exactly one step falls outside that whole-plan phase, the step forms Phase 1 alone, with its checkpoint after it. For code, `./references/engineering/planning.md` § *Checkpoints* defines a surface.

### 9. Identify Risks

Only risks specific to this task: the concrete scenario, its likelihood given exploration, and the mitigation.

### 10. Flag Open Questions

`## Open Questions` holds only questions that arose during planning and are not in CONTEXT's `## Open Questions`; cite those. When this run settles a context or plan question, or part of one, record it under `./references/workflow/task-writes.md` § *Write at the owning surface* in this run. The settled entry leaves `## Open Questions`, and a plan question's rule goes to the context unless a section already states it. Append the original question, options, choice, basis and source to task history. Cite the live rule from the plan only where needed. Leave an unresolved question, or the open part of one, open.

## Scaling Plan Depth

Unless the run stops on a `skipped` or `done` plan, Step 3 and Step 5's approach-choice gate run at every depth. So does Step 5's `approaches.md` handling: citing a selected decision and holding the run on a pending comparison, an open approach-wait entry, or a contradicted selection.

Choose the deepest matching tier. A settled approach, including a selection in `approaches.md`, does not by itself select Small. Use at least Medium for real trade-offs, a wide blast radius, requirements needing decomposition, or a hard-to-reverse change.

- **Small** (localized change with an obvious or settled approach): write concise goals and scope as the goal-ID partition, with one or a few verifiable steps. One goal and one step suffice when they cover the outcome. Keep required Live verification, goal and approach checks, and domain verification. Omit empty optional sections and unnecessary checkpoints.
- **Medium** (several related changes, clear pattern): Steps 1–4 and 6–10, with Step 5 reduced to its gate: no comparison, but each approach choice the exploration surfaces is still settled and recorded, or asked when impactful; explore only the touched files; scope as the partition plus boundaries; risks only where a step carries the mitigation; open questions only where one gates a step.
- **Large** (bigger, some ambiguity): all steps, moderate detail.
- **Complex** (cross-cutting, structural): all steps, deep exploration, several approaches compared.

For code, `./references/engineering/planning.md` gives file-count proxies.

## Output

**`goals.md`**: copy `./references/templates/goals.md`; `(external)` and `_(unresolved: …)_` are its optional bullet glosses.

**`plan.md`**: copy `./references/templates/plan.md`, adapting the layout to task size. Its link-headers point at `./CONTEXT.md` and `./goals.md`. When the folder holds a ticket, add `**Ticket:** [./ticket.md](./ticket.md)`. A doc task's `**Deliverable:**` names the file `./references/workflow/doc-task-files.md` assigns. Keep `**Result:** not yet started` until execution creates `result.md`. Add `## Exploration Findings`, `## Approach`, `## Risks`, and `## Open Questions` only when they contain this pass's content. A choice already retained in `approaches.md` keeps its original dated anchor; cite it without copying history. Another settled choice keeps its current rule and one-line reason in the plan. When that choice settles an `## Open Questions` entry, record it under § *10. Flag Open Questions*, so its rule stands once. Append its evidence to task history under `./references/workflow/task-history.md`, applying `./references/workflow/task-writes.md` as Step 10 does. Omit empty optional fields, sections, and literal template prompts.

Place each Step 8 checkpoint after the step it follows, under a `### Checkpoint after Step N` heading where N is that step's number. Beneath it, list each end-to-end outcome as a plain bullet without a `- [ ]` checkbox. Keep that exact heading: `task-state`, `implement-task`, and checkpoint commits match it, so other wording silently drops the gate.

In a plan with checkpoints, `## Phase N — <title>` sections replace `## Steps`, numbered from 1 in plan order. Each phase holds its `### Step N` headings and ends with its checkpoint. The last phase ends at the plan's last step, with a checkpoint only when Step 8 places one after that step. Each title names what its phase's steps share, or each theme a joined phase covers, and no step range. Under each phase header, one sentence says what the phase builds and why its steps belong together. It names the surface they share or how a later step builds on an earlier one in the phase, not the state after the phase. When Step 8 forms a one-step Phase 1, or the last phase holds one step or only whole-plan steps, its sentence says what its steps build. When Step 8 joins themes into one phase, its sentence instead names each theme's surface and what the phase builds there. The sentence restates none of its checkpoint's bullets, verbatim or reworded. A plan without checkpoints uses `## Steps` in place of the template's phase heading and sentence, and has no checkpoint.

An in-place revision keeps the plan's layout, apart from the return to `## Steps` below; a plan under `## Steps` converts to phases only on request. In a phased plan, a checkpoint inserted mid-phase splits that phase. Removing a checkpoint between two phases merges its phase into the next one. Removing the last phase's checkpoint leaves that phase last, without a checkpoint. After any revision that adds, removes, or moves a step or checkpoint, place the touched checkpoints and phases again under Step 8. That may move a checkpoint, regroup steps, or add a replacement checkpoint. Ask under `../../CORE_RULES.md` § *Ask Before Assuming* before a placement that adds, moves, folds, or restores a checkpoint beyond the requested change. Ask the same way before a placement moves a checkpoint onto or before a checked step. Apply Step 8's two-or-three-step phases and whole-plan last phase only to placements the agent chooses. When the user keeps the requested change, it stands even where a phase then falls outside those rules. Later `review-task` runs still flag a kept phase before the last outside two or three steps. A checkpoint moved onto another checkpoint's step adds its bullets to that checkpoint. When that checkpoint already has a recorded outcome, its result record returns to pending under `./references/workflow/implement-task-edges.md` § *Plan revisions*. Rewrite each touched phase's header and sentence under the phase rules above. Renumber the later phases, and keep step numbers stable under `./references/workflow/task-siblings.md` § *Revising a cited plan*. A phased plan left with no checkpoint when the revision ends returns to `## Steps` instead, with no phase heading or sentence.

For engineering, include the resolved `## Live verification` section from Step 7. Repository declarations can fill its mapping but are not a prerequisite.

The plan starts at `to-do`; `implement-task` flips each `- [ ]` and drives the status (`./references/workflow/task-lifecycle.md`). If the user drops the plan before execution begins, set `**Status:**` to `skipped` rather than deleting it, and add a `result.md` only if the reason is worth recording.

Link the plan and goals, identify the task token, and report files written or repaired. Name unresolved diagnostics, missing ticket citations, pending live targets, unresolved goals, and questions that block a step. Offer `/review-task` for Large or Complex plans, shared changes, integration points, or new patterns. Otherwise offer `/implement-task`.

When Step 5 holds planning, write no `plan.md`. The run may write `goals.md` after Step 7 settles a one-task boundary. Report which files were written, the deciding questions, and the open entry or evidence that holds the plan. Route the decision to `/choose-approach`.

When reusing a plan, link it and state its status and any actual writes. For `to-do`, check whether review covers the current plan and grounding. Recommend review when needed or name each blocker before implementation. For `blocked` or `in-review`, read the active wait in the result and identify the missing evidence and owner. Route to `/implement-task` when ready to start, resume, or re-gate.

When a done plan requires repair, identify the missing result or evidence against completion, then route to `/resume-task`. An archived folder must first be moved out of Archive by hand. For uncertain or legacy result format, state the required hand repair or identification evidence. If a stale checkout or missing delivered commit prevented the regression check, give the needed checkout or commit record.

On the legacy-file stop, list the paths and required hand resolution or rename. Name `/maintain` when it owns the rename, otherwise give the manual rename before `/plan-task`. On a recorded-done stop, link each record. For a reported regression, identify the records to withdraw by hand before planning again. Otherwise suggest `/plan-task <new-slug>`.

At an unresolved route question, report the plan, status, pending choice and available routes. A skipped plan can be revived with confirmation through `/implement-task`. A live plan that fails reuse can be revised in place with `/plan-task`. For new scope on a done plan, or a separate task instead of revival or revision, give `/plan-task <new-slug>`. A run that creates the selected new task continues from Step 2 in that folder.
