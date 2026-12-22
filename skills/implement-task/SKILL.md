---
name: implement-task
description: Use when asked to implement, execute, run, or carry out a task's plan from a task folder, canonically under `.agents/tasks/`. Takes a task folder path, or the current task when one is already in context.
argument-hint: "[task slug or path; defaults to the session's task] [step by step] [-e [native|codex|claude] [model] [effort] (e.g. -e opus xhigh)]"
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. Load the domain pack: once `CONTEXT.md` is resolved, take its `**Domain:**` (default `engineering`) and apply `./references/<domain>/rules.md` on top of the core, plus the pack file each phase calls for (`execution.md`, `verification.md`, …). If the domain has no pack, run the neutral methodology and say so.

Execute `plan.md`, record state in `result.md` and step evidence in `history.md`, and link checked steps to their result sections. Gate `goals.md` before setting `done`.

Apply `./references/workflow/task-writes.md` to task edits and `./references/workflow/task-progress.md` to every progress marker, including downward repairs. Correct grounding (`CONTEXT.md`, `goals.md`, `ticket.md`, an inherited `GROUP_CONTEXT.md`) under § *Correcting Grounding Where It's Wrong*. The sole exception is the loader's proven identifier repair in `CONTEXT.md` and `goals.md`, which changes no meaning (`./references/workflow/task-authorship.md` § *Files*). The skill authors a doc task's deliverable as the plan directs and never writes a deliverable's `**Published:**` line. Its Git writes are the task's own branch and worktree (§1, §3, §8), the branch-scoped `git fetch origin <default-branch>` the **merged** predicate runs, checkpoint and final commits under the sanction §2 establishes, and the transient coordinator-managed Git worktrees below. Nothing is pushed or amended.

- Executor worktrees for parallel batches (`./references/workflow/parallel-batch.md` § *Coordinator-side parallel batch*). <!-- cold -->
- The detached comparison worktree for engineering diagnostics (`./references/workflow/executor-coordinator.md` § *Write-mode routing* → **Engineering diagnostics**).
- The Prove-It throwaway worktree (`./references/engineering/verification.md` § *Stop-the-Line (when either tier fails)*).

Each step runs inline or through a delegated write-mode executor (`./references/workflow/executor-routing.md` § *The registry and its authorization*). Engineering steps also authorize coordinator-selected independent tester passes under `./references/workflow/tester-contract.md` § *Task implementation binding*.

Outside the task folder and work product, allow only these writes.

- On the creation path, record a proposed branch convention in the repository's `AGENTS.md` or `CLAUDE.md` **only on the user's explicit confirmation**. Report the edit under `./references/workflow/task-delivery-edges.md` § *Proposing an observed branch convention*. <!-- cold -->
- For checkpoint and final commits, only the coordinator may write and remove per-attempt commit evidence under `~/.local/state/agents-kit/implement-task/`. Follow `./references/workflow/task-delivery.md` § *Checkpoint and final commits* → **Before each attempt**.
- For parallel batches, only the coordinator may write and remove persistent private recovery evidence, including engineering diagnostic captures, under `~/.local/state/agents-kit/implement-task/`. Retain it through retries and recovery under `./references/workflow/implement-task-edges.md` § *Automatic parallel batch*. <!-- cold -->

Per-file authorship is `./references/workflow/task-authorship.md` § *Files*; the plan changes only by checkbox and result-link updates, `**Status:**`, and §6 revisions.

## Flags

- `-e [native|codex|claude] [model] [effort]`: engine, model, and effort for delegated steps, one to three words in any order, such as `-e opus xhigh`; selected through `./references/workflow/executor-routing.md` § *Selection*.

## Inputs

Apply §1's structural loading before task content: optional `ticket.md`, `CONTEXT.md`, `goals.md` (§7's acceptance), `plan.md`, and `result.md` (§§3/5). Semantic grounding edits require § *Correcting Grounding Where It's Wrong* and defer grading edited goals; completed identifier-only repairs do not.

Read `./references/workflow/execution-loop.md` before working; §4 and §7 bind its six parameters. Then read the pack files Core Rules 2 names and any per-surface checklist the work touches.

## When to Use

If the user asks only to activate a task, the request is activation-only. Go directly to §1, even when no plan exists.

**Use when** the user asks to implement, execute, run, carry out, or resume a task or its plan, by task folder, by `plan.md`, or by a task already established in this session. **Skip when** no task folder exists yet and the user has not asked to skip planning (`plan-task`), no plan exists and the user wants the change made without one (`implement`), the user asks to create the missing plan (follow §1's planless route), or the plan is still being iterated on. A plan whose `**Status:**` is `skipped` runs only after the user confirms reviving it; never silently run an abandoned plan. On confirmation, §3 takes the registered `skipped → executing` revive (`./references/workflow/task-lifecycle.md`).

## Process

### 0. Prepare Against Authoritative Sources

Establish ground truth per `./references/workflow/execution-loop.md` § *Ground truth before work*; the domain's `execution.md` carries the recipe. Record the sources you ground the work on, and any pattern you couldn't ground, in the step's evidence entry (§5), never in code comments.

### 1. Locate and Load the Task

**Resolve the folder** per the **resolve-current-or-ask** rules in `./references/workflow/task-layout.md`, and announce the resolved folder before this run's first write.

An activation-only request stops after resolution, wherever the folder sits, under `./references/workflow/implement-task-edges.md` § *Existing-task gate*. It writes nothing but a confirmed move and never loads, repairs, or executes. <!-- cold -->

Otherwise, check for a parked folder before any load under `./references/workflow/implement-task-edges.md` § *Existing-task gate*. <!-- cold -->

If the folder lacks `plan.md`, take the legacy-file check in `./references/workflow/implement-task-edges.md` § *Existing-task gate* before loading it. <!-- cold -->

For a folder lacking `plan.md`, next take `./references/workflow/implement-task-edges.md` § *Existing-task gate* → **Recorded-done check** before loading it. If the folder is recorded done, stop without loading or writing and close with §9's Handoff. <!-- cold -->

**Then load it** in the order `./references/workflow/task-layout.md` § *Reading a resolved folder* fixes:

- Report the loader's `applied`, `mappings`, and `unresolved` before relying on its returned `state`. A null `state` with no readable plan takes the planless route: `plan-task`, or `choose-approach` when the approach reads below find a pending comparison or an open approach-wait entry. A failed repair stops execution. Unresolved structure cannot count as complete goal coverage.
- In either mode, handle `pending batch preparation` or `pending batch cleanup` in Current state's Next before ordinary recovery. Follow `./references/workflow/implement-task-edges.md` § *Interrupted preparation* or § *Private evidence cleanup* respectively, then reload. <!-- cold -->
- In both modes, read Open findings and In review when present before selecting steps on load or in §4, including after batch cleanup. For a `local handoff` or an unchecked step with an open downstream check, apply only **Match records** under `./references/workflow/implement-task-edges.md` § *Resuming local handoffs* during loading. <!-- cold -->
- When `approaches.md` is present or the task's `CONTEXT.md` `## Open Questions` holds an approach-wait entry, take the approach reads in `./references/workflow/implement-task-edges.md` § *Existing-task gate*. <!-- cold -->
- `approaches.md`, when present: also read any plan `## Open Questions` entry citing it. When it reads `selected`, also read the decision anchor its `## Current decision` cites and the plan's `## Approach` citation.
- Launch no step that `./references/workflow/task-approaches.md` § *Other readers and writers* holds. Stop before a held step and close with §9's Handoff block, pointing at what the hold awaits. The block's Next starts with `/plan-task` for that section's approach-citation stop, else `/choose-approach`; §9 gives anything that follows. When it is the first step this run would launch, stop before any status flip or worktree re-entry. The sole exception is a confirmed `skipped` revival: take only §3's revival and reload, then apply this hold.
- `goals.md` missing: stop and tell the user. Never invent goals.
- `CONTEXT.md`: its header for `**Domain:**`; the approach-wait entries the existing-task gate tests; its prose when a step's packet (§4) turns on it. Read each `## Decisions` line as a settled rule.
- Read shared grounding from the folder's current location on every invocation. Resolve material contradictions before dependent steps or acceptance under § *Correcting Grounding Where It's Wrong*. Record both statements and sources. Unresolved material contradictions or impactful choices take `../../CORE_RULES.md` § *Ask Before Assuming* before dependent writes.
- `ticket.md` is the product-facing ask; the gate runs against `goals.md`, not the ticket.
- A `currentState` block or any checked step means a prior session got partway: pick up there, never redoing completed steps. Then branch on the plan status (`./references/workflow/task-lifecycle.md`):
    - `blocked`, or `executing` with a pending batch in Current state's Next or a leftover `## Blocked` section (`stale-result-wait`): read Blocked when present. Apply the sibling check below before any status change or worktree re-entry.
      For a pending batch even without Blocked, or Blocked listing unresolved batch writes or incorporated steps (even if all checked), follow `./references/workflow/implement-task-edges.md` § *Blocked batch verification* before clearing records or launching steps. <!-- cold -->
      For other `blocked` plans, once the blocker clears, return the plan to `executing` and remove `## Blocked` before resuming.
    - `in-review`: read the result's active `## In review` section (`./references/workflow/task-lifecycle.md` § *Companion result file*).
      When implementation is complete, including any unchecked step whose only remainder is an explicitly open verification leg, take `./references/workflow/implement-task-edges.md` § *Verification-only continuation* before worktree re-entry. Do not re-run completed steps. <!-- cold -->
      On that path, re-gate `(external)` goals against available confirmation, each engineering check through `./references/engineering/acceptance-gate.md`, and each goal that Open findings or In review lists as awaiting verification of its rewritten wording against live behavior on that wording, then §8. Actual unimplemented work returns to `executing` and §4 after the normal re-entry decision.

**A `to-do` or `blocked` plan checks sibling citations before any status flip or worktree re-entry.** Check the sibling citations on the `**Depends on:**` line of the first step this run would launch, as §4's **Source** binding does. Apply `./references/workflow/task-siblings.md`. When one is unmet, stop and close with §9's hand-off naming the current wait, even if the recorded wait differs. For a `to-do` plan, create no branch, worktree, or `result.md`, leave the plan at `to-do`, and write no `## Blocked` section. For a `blocked` plan, leave it `blocked`, write no new `## Blocked` section, and do not rewrite `## Current state`.

**A branch in `**Pointers:**` identifies delivery work**: after the verification-only decision above, resolve it for implementation per `./references/workflow/implement-task-edges.md` § *Task worktree*. A removed-branch marker remains a delivery pointer, not a worktree to recreate. <!-- cold -->

### 2. Decide Execution Mode

State the mode before the first step:

- **Full plan**: every step end-to-end, recording each outcome (§5). Default otherwise. Do not stop between steps to report progress or ask whether to continue; stops other sections require still apply.
- **Step-by-step**: one step, record it (§4), pause. Only when the user asks for it, or when Current state's **Next** names it and the request names no mode.

Mode and step words, such as `step by step`, `full plan`, or `steps 3-4`, are request text, not a slug. The mode applies from §1 on, including at its stops. In a step-by-step run, every Current state write for an `executing` or `blocked` plan ends **Next** with `/implement-task step by step`, after any other action it names. After §3 and before the first step, correct Next if it does not match the run's mode. A step-by-step run adds that command and a full-plan run removes it, so a resumed run keeps the mode even after an interruption. A stop that writes no Current state leaves the mode to the Handoff.

Step-by-step follows §4's **Pause or continue** after each unit outcome. In either mode, a step or range the request names limits the run. After its last step, follow §4's **Pause or continue** as step-by-step mode does. A pause there counts as a step-by-step pause but leaves the run's mode unchanged. Automatic parallel batches remain full-plan only. Establish authorization for checkpoint and final commits under `./references/workflow/task-delivery.md` § *Checkpoint and final commits*, independently of execution mode or requested step range. Propose any missing commit grant here, before §3's capture, or leave those commits off.

### 3. Initialize Execution State

On resume without a recorded branch, first apply `./references/workflow/task-delivery-edges.md` § *Re-entry on resume* → **No recorded branch**. <!-- cold -->

In either mode, reconcile outstanding attempts under `./references/workflow/task-delivery.md` § *Checkpoint and final commits* before creating a worktree or resuming implementation.

Unless §1 re-entered a worktree or this resume kept the current checkout, follow `./references/workflow/task-delivery.md` § *Branch and worktree creation*.

Create `<task-dir>/result.md` when absent, from the header and `## Current state` block of `./references/templates/result.md`, dated today; it carries no `**Status:**` header of its own.

Use `./references/workflow/task-result.md` for the header and all current records.

When §2 granted implementation commits, capture and inspect the shared tree's existing staged and unstaged changes before the first step.

When resuming implementation with §1 matches, apply `./references/workflow/implement-task-edges.md` § *Resuming local handoffs* → **Verify existing work** on the selected shared tree after commit reconciliation. <!-- cold -->

Place each decision the run settles under `./references/workflow/task-writes.md` § *Write at the owning surface*. Append its full record under `./references/workflow/task-history.md`.

Then point the plan's `**Result:**` line at `./result.md` and flip its `**Status:**` from `to-do` to `executing`.

**Reviving a `skipped` plan**, only after the confirmation *Skip when* requires: `./references/workflow/implement-task-edges.md` § *Reviving a skipped plan*. Reload with structural repair after the plan leaves `skipped`. After reloading, apply any §1 approach hold before proceeding to worktree re-entry or step execution. <!-- cold -->

### 4. Execute Steps

Run the loop in `./references/workflow/execution-loop.md`: the five beats, the two verification tiers, Stop-the-Line when required evidence fails.

**This skill's bindings:**

- **Source**: one unit is one plan step; its criterion is that step's `Verify` line. Stay inside the plan's scope; respect `Depends on:` ordering in both modes. Before launching a step whose `**Depends on:**` line cites a sibling task or one of its steps, check each such citation under `./references/workflow/task-siblings.md`. When one is unmet, stop under **Blocked** and name that sibling task or step as what the step awaits. When that rule leaves it unmet awaiting merge of the sibling's branch, also name that branch as awaiting merge. When that rule awaits merge of a commit, also name commit `<sha>` as awaiting merge. When that rule leaves a citation unmet awaiting the sibling task's final commit, also name that sibling task as awaiting its final commit. When it leaves a citation unmet awaiting commit of the cited step, also name that sibling step as awaiting its commit. For either commit blocker, tell the user to update the applicable record in the sibling's `result.md` if the work was committed by hand. Name the record and `**Commit:**` line under `./references/workflow/task-siblings.md`. When the sibling proof finds no commit to establish coverage, also name revising this plan's `**Depends on:**` line through `plan-task` as the user's action if the cited work produced no commit. When that rule leaves a step citation unmet because the cited step is missing from, or unchecked in, the sibling's `done` plan, name that sibling step as what the step awaits, with that outcome. Name revising this plan's `**Depends on:**` line as the user's action. When that rule holds a sibling task or step citation for local-only permissions, name that sibling task or step as held by local-only permissions without requesting a covering SHA. Name revising this plan's `**Depends on:**` line through `plan-task` as the user's action if the dependency no longer applies. When that rule leaves it unmet awaiting update of the local default branch, name updating the local default branch as the user's action. When it awaits update of the local base branch `<base>` instead, name updating that branch as the user's action. When it instead awaits a PR head that is not available locally, also name that PR head as missing locally. Name fetching `refs/pull/<n>/head` under that rule as the user's action. When it instead awaits updating the task's own branch, name updating that branch from the default branch or `<base>`, as that rule names, as the user's action. When it awaits update of the current checkout, name updating the current checkout as the user's action.
- **Inherited grounding**: the group sources §1 loaded travel with the step, identified by root and path, per the `implement-task` binding in `./references/workflow/executor-coordinator.md` § *Bindings*. A step whose grounding contradicts it does not launch until §1 has ruled. None of those files is ever on an executor's edit surface; a grounding correction is the coordinator's, never delegated.
- **Record**: once the step's outcome and, where it carries one, its health boundary have run, write the step's section and append its evidence entry (§5).
- **Open checks**: when a required check stays open at inline proof or delegated intake, apply `./references/workflow/implement-task-edges.md` § *An open criterion leg* in both modes. Record any eligible local handoff with the step before evaluating checkpoints. <!-- cold -->

    When progress relies on a local handoff, revalidate it under `./references/workflow/implement-task-edges.md` § *Resuming local handoffs*. Do so before successors, checkpoint readiness, commit gates and acceptance, even within this run. <!-- cold -->
- **Mark done**: only when the full outcome passes, flip `- [ ]` to `- [x]` and append the result-section link:

    ```
    - [x] **What:** <unchanged> ([result](./result.md#step-1--add-csv-writer))
    ```

- **Pause or continue**: finish any ready checkpoint first. Once local implementation is complete, proceed through §7 in either mode. Otherwise continue in full-plan mode, subject to **Open checks**, or pause and report in step-by-step mode.
- **Blocked**: a Stop-the-Line that can't clear this session. Set the plan's `**Status:**` to `blocked`; write a `## Blocked` section in the result file naming what failed, what was tried, what's needed or awaited, and the last health boundary that passed with what it covered; refresh `## Current state` under §5, naming the blocker; stop. Never skip ahead. Copy that boundary from Current state's `**Last green:**` line, never from `history.md`. When that line is absent or reads `none`, write `none`.
- **Health boundaries**: run health before checkpoint commits, at parallel batch bounds before dependent work, and at §7's final implementation gate. A checkpoint that joins a parallel batch runs health even with commits off. Coincident gates share one boundary on the unchanged tree. Treat a tail batch or committing checkpoint that finishes implementation as the final boundary. At each later `in-review → done` finalization, apply `./references/workflow/execution-loop.md` § *Health boundaries* and record the boundary in Acceptance's `**Health:**` field. A failed finalization boundary takes the registered `in-review → executing` edge, then **Blocked**. Each passing boundary updates `**Last green:**` and removes any `**Unchecked paths:**` line under `./references/workflow/task-result.md` § *Record keys*.
- **Integration assertions**: each `### Checkpoint after Step N` covers all steps through N in plan order. A checkpoint carries no checkbox. It becomes ready only after recording every covered step under §5. Each must be checked and linked or have a valid local handoff under **Open checks**.

    After recording steps and on resume, compare authored checkpoints with their §5 records, even when no steps remain. Recover pending batches through §1 at their original bounds. Until a checkpoint is ready, continue only covered work. Settle each ready checkpoint in plan order before later steps or §7. Never repeat a settled success.

    Run the checkpoint assertions. Run a boundary after them only if this checkpoint commits work or joins a parallel batch. For authorized commits the coordinator then follows `./references/workflow/task-delivery.md` § *Checkpoint and final commits* on the shared tree. Finalize the checkpoint (§5) after any authorized attempt settles. Then take **Pause or continue** above.

For engineering steps, apply `./references/workflow/tester-contract.md` § *Coordinator selection* and § *Task implementation binding* before forming launches. Apply its coordinator intake before a selected step's completion record or dependent successor.

#### Execution strategy: delegation by judgment

Before inline edits, apply `./references/workflow/executor-coordinator.md` § *Inline surface check* to the step's `Touches:` paths or, when absent, its What scope. Settle any widening under §6 before outside edits.

Run each delegated step through the selected engine in `./references/workflow/executor-routing.md`, under `./references/workflow/executor-contract.md` and the `implement-task` binding in `./references/workflow/executor-coordinator.md` § *Bindings*. Its **Segment bound** fixes the launch shape; serial steps and segments use the shared tree, and a chain's segments its worktree.

**Place each step inline or delegated** under `./references/workflow/write-mode-posture.md`; the evidence entry's Executed field (§5) records the placement and its basis. While an executor is in flight the coordinator waits, with no step of its own and no shared-tree edit (`./references/workflow/delegated-waiting.md` § *How to wait*). Then take each report through `./references/workflow/executor-coordinator.md` § *Write-mode routing* intake, which decides whether the outcome tier is re-proved here, and record the step (§5); a failure there is Stop-the-Line at that step, and a pending impactful choice takes that section's third outcome: ask, hold the step and its dependents, and keep the plan `executing` while the answer arrives in this run. A choice still open when the run ends takes this binding's **Blocked** (`./references/workflow/execution-bindings.md`): the plan enters `blocked`. Its `## Blocked` section retains the `Pending choices` details from `./references/workflow/executor-contract.md` § *Evidence report*, naming the held step, so §1's resume branch finds it.

A failed or hung executor is reported and takes the binding's **Fallback**; on a segment, `./references/workflow/executor-coordinator.md` § *Segment launches* governs what stands and what relaunches.

#### Automatic parallel batch (full-plan mode)

Check host launch-recovery support before considering a parallel batch. Require evidence that the host settles commands, agents, and their descendants by a pre-dispatch key after a lost first response and restart. No documented host route demonstrates this capability yet. If host support is missing or uncertain, run serially without preparing a batch or reading `./references/workflow/implement-task-edges.md` § *Automatic parallel batch*. <!-- cold -->

Once host support is confirmed, eligible independent chains run concurrently in separate worktrees, with or without checkpoints, through the same contract and binding. When steps also declare `**Touches:**` surfaces in full-plan mode, read `./references/workflow/implement-task-edges.md` § *Automatic parallel batch* for chain formation, eligibility, launch, and merge. No `**Touches:**` line, or `**Touches:** none`, means the step runs serially. <!-- cold -->

When a batch blocks, preserve its progress through the original health boundary under `./references/workflow/implement-task-edges.md` § *Blocked batch verification*. <!-- cold -->

### 5. Result File: Sections

Use the keyed sections of `./references/workflow/task-result.md` and the lines in `./references/templates/result.md`. In both modes, write each step under its own stable heading in plan order. A step's section carries only its `**Commit:**` line once coverage is established. A checkpoint's section carries only its `**Outcome:**` line and any `**Commit:**` line. On a retry or verification-only run, update those lines in place under their keys. A retry or verification-only write leaves any other line in the section in place and deletes none.

Each time the run records a step or checkpoint, append one evidence entry to `history.md` under `./references/workflow/task-history.md`, in the shape of `./references/templates/history.md`. Apply that file's held-append rule when `history.md` cannot take the entry.

The step entry summarizes the accepted evidence: required checks and statuses, material deviation or failure, and a stable evidence path, anchor, or short diagnostic. Its Verified field names `tester` / `executor` / `coordinator` per check, distinguishing assigned coordinator checks from re-proofs and retaining pending/open checks. Keep command results, not output tails or request/response transcripts; check definitions and proof follow `./references/workflow/executor-contract.md` § *Evidence report* and `./references/workflow/executor-coordinator.md` § *Write-mode routing*.

Record boundary outcomes in Health using the domain's format (`./references/engineering/verification.md` § *What a boundary records* for code). Use `pending` between boundaries. Omit step Health when a checkpoint owns the boundary.

The entry's Executed field is always written, in the shape of `./references/templates/history.md`. It also records the execution-record items of `./references/workflow/executor-routing.md` § *External launches and recovery*. For a relaunched segment, name its step range and engine in each affected step's entry.

Record shared health evidence once, in the entry of its owning step or checkpoint. At a natural batch bound without a checkpoint, the last merged step's entry holds it, and the other steps' entries name that step. Use the reference, delta, command outcomes, and manifest evidence required by `./references/engineering/verification.md`. For a failed step or checkpoint, the entry records the decisive failure, what was tried, and the action needed to unblock it.

Put each live fact a recording leaves where the Step and Checkpoint keys of `./references/workflow/task-result.md` place it. Each choice settled without asking, including an executor report's `Settled choices` entries, goes to `## Settled choices` under `./references/workflow/task-writes.md` § *Result and open findings*. A follow-up goes to `## Open findings`.

Update the applicable `## Live verification` entry under `./references/engineering/acceptance-gate.md`. Record unresolved downstream checks in `## In review` while parked.

A failed checkpoint writes `**Outcome:** failed`. Preserve any unresolved commit attempt. Otherwise, when commits were granted, write `**Commit:** not run — checkpoint failed`. If the replaced Commit line carried a task-gate SHA, as the Checkpoint key of `./references/workflow/task-result.md` defines, append ``; last landed `<sha>` `` with that SHA. Its evidence entry records the assertions and health that ran, or `not run`. Then follow Stop-the-Line; a failure that cannot clear this session takes §4 **Blocked**, whose `## Blocked` section carries the failure and the last passing health boundary. Record checkpoint and final commit outcomes, including failure and resume settlement, per `./references/workflow/task-delivery.md` § *Checkpoint and final commits*. When a step or checkpoint owns the final health boundary, the Final implementation commit record's `**Health:**` field summarizes that boundary in one line and names the owning section, never a history entry. The line's fields are in `./references/workflow/task-result.md` § *Record keys*.

Refresh `## Current state`, including its **Unchecked paths**, after each unit, Status change, and run (`./references/workflow/task-result.md` § *Record keys*). Update outstanding items in `## Open findings` under `./references/workflow/task-writes.md`. Keep only the wait section for the current Status and remove it when that wait ends.

### 6. Plan Revisions Mid-Execution

When implementation reveals the plan is wrong (a step infeasible, scope wrong, a step missing or too large for one slice), apply `./references/workflow/execution-recovery.md` § *Scope changes mid-execution*. The in-place plan update, the deviation in the affected step's evidence entry, and the abandon flow are `./references/workflow/implement-task-edges.md` § *Plan revisions*. <!-- cold -->

### 7. Acceptance Gate

In either mode, enter §7 once local implementation is complete and all authored checkpoints have settled (§4). Run the final implementation boundary, sharing it as §4 directs. Require green health before any final commit and before acceptance. When §2 authorized it, run the final commit gate under `./references/workflow/task-delivery.md` § *Checkpoint and final commits*. Whether or not §2 authorized it, apply that section's **Suites on landed bytes** before acceptance. Before acceptance, settle any pending final commit even when all implementation steps are checked. A verification-only continuation takes §1's observation path instead.

Proceed with open verification legs only if they hold no checkpoint under `./references/workflow/implement-task-edges.md` § *An open criterion leg*. <!-- cold -->

**Before** the plan flips to `done`, run the gate against `goals.md` per `./references/workflow/execution-acceptance.md`: every `G<n>` goal gated against live behavior, the verdict in a single `## Acceptance` section of the result file copied from the template, one line per goal with its tag and the evidence, caveat, or awaited confirmation. For engineering, also resolve and run every applicable deployment/browser check in `./references/engineering/acceptance-gate.md`, even when the plan's `## Live verification`, a goal, or a repository declaration omitted it. Scope deferral does not waive this gate for affected delivered work.

**Tag each goal** `met`, `met with caveats`, `unmet`, `out of scope`, or `pending external`. `out of scope` **only when the plan's `## Scope` lists that goal ID in its deferred partition**; a goal that isn't there drifted in after planning, so surface it rather than dropping it. `pending external` **only for a goal carrying the `(external)` marker** whose verification you can't perform in-session, recording what's awaited and who verifies it; undone agent-verifiable work is `unmet`.

**Any goal `unmet`: do not finalize.** Apply Stop-the-Line: localize the gap, then either revise the plan and return to execution, or surface a goals misunderstanding for the user to edit and re-run the gate.

**Any goal `met with caveats`: secure explicit user acknowledgement before finalizing**, and record it in that goal's `## Acceptance` entry. An unacknowledged caveat is treated as `unmet`.

**Any goal `pending external` or engineering live check awaiting downstream verification: park at `in-review`**, once every other goal is `met`, acknowledged, or `out of scope` and no observed live failure remains. Then take §8's `in-review` branch. Record each pending check per `./references/workflow/task-lifecycle.md` § *Companion result file*. Failed behavior or a wrong healthy release is unmet work and returns to execution.

### 8. Finalize

"Acknowledged" below means the §7 acknowledgement for every `met with caveats` and `out of scope` goal.

**Park at `in-review`** when local implementation and agent-verifiable goals are satisfied but downstream verification remains:

- The plan's `**Status:**` to `in-review`
- One `## In review` section with each pending goal, check, and verifier under `./references/workflow/task-result.md`; **no** `**Completed:**` line
- The shared loop's *Before presenting* step (`./references/workflow/execution-acceptance.md` § *Before presenting*); the summary names which goals are `met` and what external verification is outstanding

**Finalize to `done`** only once every goal is `met` or acknowledged, none is `pending external`, and every applicable engineering live check passed or has a supported `not applicable` disposition:

- The plan's `**Status:**` to `done`
- A closing `**Completed:** YYYY-MM-DD` line in the result file, written only at `done`
- The shared loop's *Before presenting* step (`./references/workflow/execution-acceptance.md` § *Before presenting*)
- The task worktree and branch removed **after** that step and last of the four, per `./references/workflow/task-delivery-edges.md` § *Removal*: merged PR and clean tree, else refused with the reason, never forced. Refusal is recorded and never blocks the finalize. <!-- cold -->

Write finalization health in Acceptance's `**Health:**` field: the full record when the boundary ran on its own, or the §5 summary line when a step or checkpoint owns it. In **both** branches, rewrite `## Current state` last, after the removal, so `**Pointers:**` records whether the branch survived; at `in-review` its `**Next:**` names the awaited verification.

**Reaching `done` from `in-review`** on a later run: `./references/workflow/implement-task-edges.md` § *Reaching done from in-review*. <!-- cold -->

### 9. Hand Off

Close each completed run with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*), composed after §8's *Before presenting* summary. A step-by-step pause, a **Blocked** stop, §1's recorded-done stop, §1's sibling-citation stop, and §1's approach hold close with it too.

- **Done:** the steps and checkpoints this run completed and the plan status reached, each pointing at its `result.md` section. After §1's recorded-done stop, name each qualifying done record with its file link and state that the run wrote nothing.
- **Know:** goals short of `met` and verification still outstanding, pointing at `## Acceptance` or `## In review`. Name the task's handoff token, the task branch and worktree, checkpoint and final commits, uncommitted changes, and a refused removal's reason. Name each surface a grounding correction changed.
- **Awaiting you:** what the result's `## Blocked` section needs or awaits, pointing at it and repeating none of its choice details. After §1's sibling-citation stop, what the first step awaits and any user action, named as in §4's **Source** binding. Include §4's manual commit-record action for awaiting-commit stops. After §1's approach hold, what that hold awaits: the pending approach choice, the gating `## Open Questions` entry, the open approach-wait entry, or the plan revision the approach-citation stop needs. After §1's recorded-done stop on a reported regression, name withdrawing each qualifying done record by hand, pointing at its file.
- **Next:** `/implement-task` continues after a pause or an `executing` stop, resumes once a blocker clears or §1's awaited citation is met, and re-gates an `in-review` plan once its awaited verification is reported. While the plan is `to-do`, `executing`, or `blocked`, a step-by-step run names `/implement-task step by step` instead. A full-plan run names `/implement-task full plan` instead when Current state's **Next** still carries the step-by-step marker. In those statuses, a run that ends before finishing a requested step or range always names an `/implement-task` command. Add the remaining steps after any mode words, such as `/implement-task steps 3-4`. Give a command that names a mode or steps last, after every command that must run first, in order. Once implementation is complete (`in-review` or `done`) and the task branch is unmerged, `/review-code` reviews committed work. When automatic commits were off, `/commit` takes staged changes first. A `done` plan whose work merged takes `/archive-task`. After §1's approach hold, `/choose-approach` takes a pending comparison, a gating `## Open Questions` entry, or an open approach-wait entry, and `/plan-task` takes the approach-citation stop. After §1's recorded-done stop, route a reported regression to `/plan-task` or `/implement` on that folder once each record is withdrawn. For any other §1 recorded-done stop, offer `/plan-task <new-slug>` for a new task folder.

## Correcting Grounding Where It's Wrong

When execution disproves a factual claim, correct its owning surface: `CONTEXT.md`, `goals.md`, `ticket.md`, or an applicable `GROUP_CONTEXT.md`.
Apply the grounding, ticket, and group correction rules of `./references/workflow/task-writes.md`. Keep the current rule and reason at the owning surface. When the correction settles a question, place them under that file's § *Write at the owning surface*. Append the decision under `./references/workflow/task-history.md`.

After a semantic goal edit, finish authorized steps and leave the edited goal for a subsequent run under `./references/workflow/task-progress.md`. At executing, name the goal and its pending verification in Open findings. At in-review, include it in the active wait. A goal that fails §7 stays unmet. Route a newly uncovered requirement or a changed ask requiring redesign to `plan-task`.

Announce corrections in the run's closing summary, grouped by surface.
