# implement-task: Non-Default Branches

Read the applicable branch when triggered. `implement-task §N` refers to that skill's process step.

## Existing-task gate

`implement-task` §1 and `implement` take this gate before any execution when the request is for an existing task. A gate stop ends the run of the skill it names, and its Handoff names the stop's route as Next. When a stop has no route, its Handoff names the required action and has no Next.

- `implement` first resolves the folder under `./task-layout.md` § *Discovery rules for skills*, using **resolve-current-or-ask**. On a model-invoked run, ask for a slug or path before that rule lists tasks. Its listing covers every registered root (`./skill-conventions.md` § *The invocation gate*).
- Check placement before reading approach records. A folder whose immediate parent is named Backlog, in any letter case, is parked (`./task-backlog.md`).
- An activation-only `implement-task` request stops at this check, before approach reads or any load. It writes nothing but a confirmed move.
    - A folder under an Archive container (`./task-archiving.md`) is archived. Report that and leave it in place. Its route is moving it out of Archive by hand, then `/implement` there.
    - Otherwise, a parked folder takes the activation offer in § *Activating a backlogged task*.
    - Any other folder is already active. Report that, with `/implement` on that folder as its route.
- In `implement-task`, a parked folder without `plan.md` gets no activation offer unless the request is activation-only. It takes the approach reads below, then §1's planless route. It skips §1's load and neither moves nor writes the folder.
- Any other parked folder in `implement-task` takes the activation offer in § *Activating a backlogged task*.
- A parked folder stops `implement` before framing. Name the folder and suggest asking `/implement-task` to activate it only, for direct work through `/implement`. The user can also move it to the container's parent manually and rerun `/implement` there.
- When the folder holds `result.md`, `implement` reads it to identify its format under `./task-layout.md` § *Result format before writing*, without running the loader. A result awaiting conversion stops `implement` before framing. Report the task as needing hand repair. This stop has no route.
- Read the `**Decision:**` line of `approaches.md` when present. Test each approach-wait entry in `CONTEXT.md` `## Open Questions` under `./task-approaches.md` § *Approach-wait entries*.
- A pending comparison or an open approach-wait entry stops `implement` before framing. Its route is `/choose-approach`.
- Otherwise, a `selected` comparison on a task without a plan stops `implement` before framing. Its route is `/plan-task`, as `./task-approaches.md` § *Other readers and writers* routes it.
- When no check stops `implement`, it loads inherited grounding under `./task-store.md` § *Shared group context* before task-local grounding.

`implement-task` §1 takes the approach reads without these two stops. It applies its own planless route and step holds from those reads.

## Reviving a skipped plan

First check placement. Slug discovery may resolve Archive (`./task-layout.md`). If archived, stop and have the user move the folder out with manual `mv`, then rerun; archiving is one-way.

Otherwise take the registered `skipped → executing` edge (`./task-lifecycle.md` § *Status values*). Create a missing `result.md` under implement-task §3; keep existing step records and record the user's revival decision under `./task-history.md`. Point the plan's `**Result:**` line at `./result.md`. Rewrite `## Current state` under §5 for the revived plan and any approach hold before returning to §3's reload.

## Activating a backlogged task

At resume-task resolution, detect an immediate parent named Backlog case-insensitively (`./task-backlog.md`). `implement-task` reaches this offer through § *Existing-task gate*.

Offer activation to the container's parent, naming both locations. Execution cannot run in parked folders (`./task-backlog.md` § *Planning acts in place; execution activates first*).

- On confirmation, move the whole folder in one operation. For an activation-only request through `/implement-task`, stop without loading the folder and direct the user to rerun `/implement` on the moved folder. Otherwise continue at its destination.
- On refusal, stop and report that it remains parked.
- If the destination exists, stop and surface the collision without overwriting.

## Task worktree

Creation placement, naming, sanction, and degrade: `./task-delivery.md`. Re-entry, removal, and branch-convention proposals: `./task-delivery-edges.md`.

**Creation** runs at implement-task §3 before executing status, under `./task-delivery.md` § *Branch and worktree creation*. Resolve the repository through Which repository, not task-folder placement. Skip silently for documentation/bureaucratic tasks or missing repositories. Announce a resolved repository containing none of the plan's paths. Neither skip records a pointer or degrade. Creation failures follow `./task-delivery.md` § *Branch and worktree creation* → **When creation is unavailable**.

**Re-entry** runs at §1 for implementation after checking § *Verification-only continuation*. A merged or missing recorded branch stops implementation: ask whether to create a fresh follow-up or treat delivery as complete (`./task-delivery-edges.md` § *Re-entry on resume*). With no recorded branch, including a prior degrade, apply §3 creation as a first delivery run.

Announce re-entered/recreated worktrees like new ones. Preserve the recorded branch identity rather than substituting another worktree's branch.

## Automatic parallel batch

Follow `./parallel-batch.md` § *Coordinator-side parallel batch* for placement, frozen shared tree, gates, and cleanup. Announce qualifying steps and eligibility before launch. The coordinator alone writes task files and statuses.

**Eligibility.** Apply all parallel-batch conditions and its serial default when uncertain. Implement-task also requires steps within one checkpoint-bounded batch and explicit disjoint Touches surfaces. Respect Depends on paths. Missing or `none` Touches means serial delegation.

**Run.** Execute serial steps before launch unless they depend directly/transitively on batch steps. Dependent serial steps wait until the integrated batch health boundary. Keep each group in plan order.

**Merge at the batch bound**, applying ordered gates per step in plan order. Coordinator re-proof covers the full outcome tier after incorporation; worktree proof or criterion alone cannot replace it. Serial fallback takes intake instead. Record, check off, and link a step only after it passes, with its evidence entry's Executed field under implement-task §5. No health command runs between individual merges.

At a checkpoint, run its assertions after every batch step finishes, then one health pass for all accumulated work. Either failure is integrated Stop-the-Line. Without a checkpoint, merge at the natural bound before dependent serial work or acceptance. Run one boundary there; add no invented checkpoint.

## Plan revisions

- Take unresolved impactful revisions through `./execution-recovery.md` § *Scope changes mid-execution* in either mode before dependent writes.
- Before a revision removes, defers, or renumbers a step, apply `./task-siblings.md` § *Revising a cited plan*.
- Revise affected scope/steps in place, adding needed units or removing obsolete ones. Keep numbers stable where possible; insert `Step 3a`/`Step 3b`.
- Keep the plan's layout, and its phases aligned with revised steps and checkpoints, under `plan-task` § *8. Add Checkpoints* and § *Output*.
- When a revision changes a checkpoint's bullets after its outcome was recorded, mark that checkpoint pending. Remove its `**Outcome:**` line and any `**Commit:**` line. Append the removed lines unchanged to a checkpoint evidence entry (`./task-history.md`). If the removed Commit line carried a task-gate SHA, as the Checkpoint key of `./task-result.md` defines, write ``**Commit:** pending — last landed `<sha>` ``. Otherwise leave the Commit line absent. Leave Outcome absent until the merged gate runs. Run the merged gate and any authorized commit under `./task-delivery.md` § *Checkpoint and final commits* before later steps or acceptance.
- Record what changed and why as a deviation in the affected step's evidence entry, naming each citing step raised.
- Abandonment requires explicit confirmation before setting skipped (`./task-lifecycle.md`). Put the reason in Current state if a result exists and append the decision under `./task-history.md`.

## An open criterion leg

A check unavailable to both executor and coordinator remains part of the criterion. Assign checks through `./executor-contract.md` § *Launch packet* and take `./executor-coordinator.md` § *Write-mode routing* → **Coordinator-owned checks** before leaving a leg open. Carry unavailable checks under `./parallel-batch.md` § *Coordinator-side parallel batch* → **An unexecutable leg is carried open**. Removing a leg cannot turn partial proof into a pass.

Selected independent testing takes `./tester-contract.md` § *Task implementation binding* instead of ordinary open-check continuation.

Leave the step unchecked; its evidence entry retains the open check. List the check with its definition, owner, and missing capability in the result's Open findings, or in In review while the plan is in-review (`./task-result.md`). When it gates an external goal or engineering live check, park in-review with the pending goal verdict or named check. Resume through § *Reaching done from in-review*.

When the user accepts an option containing their verification leg, keep it open until they report the outcome.

## Reaching done from in-review

### Verification-only continuation

When local implementation is complete and only named downstream checks or explicitly open verification legs remain, verify them without re-entering or recreating a task branch solely to observe delivery (`./task-delivery-edges.md` § *Verification source after delivery*). Take those checks, legs, and rewritten goals from the result's In review or Open findings. A pending authorized implementation commit still belongs to implementation; settle it under `./task-delivery.md` § *Checkpoint and final commits* before entering this path. Such a leg may leave its step unchecked; verify the leg, then record and check off the step through implement-task §4 when its criterion passes. The step's new evidence entry sets Executed to `verification-only continuation`. Use `./task-progress.md` for the checkbox and implement-task §5 for the section, which keeps its `**Commit:**` line while that commit holds the verified work. If later implementation steps remain, resume them through §4 after verifying the outstanding step. A merged or removed branch does not stop this path. Select the finalization health surface through that section: an affected deployable engineering target needs its intended delivered source, while documentation and supported local-only work use current work-product health. When required source proof or its matching health surface is unavailable, keep `in-review` and record the missing proof, owner, and next action in In review and Current state. Missing source proof is pending, not a failed health boundary. A defect found by an actual source-health or live check takes the existing unmet-work path below. A repair needing implementation uses § *Task worktree* and its branch decision; observation grants no new Git or deployment write permission.

For reported external verification, re-gate pending goals against the best available proxy: confirmation, receipt, or reported live state (`./acceptance-criteria.md`). Update each verified goal's Acceptance entry with its current verdict and supporting confirmation. Independently re-check each engineering live target under `../engineering/acceptance-gate.md`; a reported green state or healthy workload without the expected release is insufficient. Record new observations and retain unresolved checks in In review (`./task-lifecycle.md` § *Companion result file*).

A goal that In review or Open findings lists because a grounding correction rewrote it requires live verification, not a proxy. Update its own Acceptance entry; unmet or a failed live check returns the plan to executing. A semantic goal edit this run retains `implement-task` § *Correcting Grounding Where It's Wrong*'s later-run gate. If a future rollout or missing access remains, stay in-review without Completed. Once every check passes or has a supported N/A, run fresh integrated health on the selected surface (`./task-delivery-edges.md` § *Verification source after delivery*; `./execution-loop.md` § *Health boundaries*). An unrelated checkout or historical boundary cannot prove delivered-source health when that source is required.

Write the successful finalization boundary in Acceptance's `**Health:**` field on the domain's required evidence format. Finalize through implement-task §§7–8. Remove In review, add Completed, and refresh Current state with the observed delivery and cleanup outcome. If the boundary fails, return to executing, remove In review and take §4 Blocked, recording the failure and last passing boundary. Review findings requiring implementation also return to executing.

**Worktree removal comes last** on this path and on direct finalization (`./task-delivery-edges.md` § *Removal*). Update Current state's Pointers after removal. If removal is refused, retain the branch and record the reason with the pointer.
