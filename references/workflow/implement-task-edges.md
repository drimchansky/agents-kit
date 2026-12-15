# implement-task: Non-Default Branches

Read the applicable branch when triggered. `implement-task §N` refers to that skill's process step.

## Existing-task gate

`implement-task` §1 takes this gate before any execution when the request is for an existing task. `implement` takes it under its §1, only for a request that names a task or explicitly asks for the task this session established. A gate stop ends the run of the skill it names, and its Handoff names the stop's route as Next. When a stop has no route, its Handoff names the required action and has no Next.

- `implement` first resolves a named slug or path under `./task-layout.md` § *Discovery rules for skills*. A request that explicitly asks for the task this session established resolves under that section's **resolve-current-or-ask**. That rule's listing covers every registered root (`./skill-conventions.md` § *The invocation gate*). When a named slug or path resolves to no task folder under that section, report that no task matched. A path whose contents are not a recognized task also matches none. Ask whether to run the request as direct work without a task folder. On a yes, `implement` skips the rest of this gate and runs as direct work. Otherwise, the gate stops.
- Before reading approach records, check whether the folder is parked under `./task-backlog.md` § *Recognizing the directory is case-insensitive*.
- An activation-only `implement-task` request stops at this check, before approach reads or any load. It writes nothing but a confirmed move.
    - A folder under an Archive container (`./task-archiving.md`) is archived. Report that and leave it in place. With `plan.md`, follow **Plan status routes** below. Without it, have the user move the folder out of Archive by hand, then run `/implement` there.
    - Otherwise, a parked folder takes the activation offer in § *Activating a backlogged task*. Without `plan.md`, it first takes the **Recorded-done check** below. A recorded-done folder stops on that check's `implement-task` routes, with no offer and no move.
    - Any other folder is already active. Report that. With `plan.md`, follow **Plan status routes** below. Without it, route to `/implement` on that folder.
- In `implement-task`, a parked folder without `plan.md` gets no activation offer unless the request is activation-only. It takes the legacy-file check, recorded-done check, and approach reads below, then §1's planless route. It skips §1's load and neither moves nor writes the folder.
- Any other parked folder in `implement-task` takes the activation offer in § *Activating a backlogged task*.
- An archived folder stops `implement` before framing. Test the whole path for an Archive container under `./task-archiving.md` § *Already archived is asked of the whole path up to the store*. Report the folder as archived and leave it in place. Follow the archived activation-only route above.
- Otherwise, a parked folder stops `implement` before framing. Name the folder.
    - When it holds `plan.md`, follow **Plan status routes** below.
    - Without `plan.md`, first take the legacy-file check and the **Recorded-done check** below. A stop at either ends the run on that check's route, with no activation suggestion. Otherwise, suggest an activation-only `/implement-task` request, for direct work through `/implement`. The suggested command carries the handoff token (`./task-layout.md` § *One task, one flat folder*) and the request in words, for example `/implement-task <slug> activate only`. It keeps both, although commands for skills that resolve the session's task otherwise print bare (`./user-facing-messages.md` § *Blocks* → **Handoff**). The user can also move it to the container's parent manually and rerun `/implement` there.
- Otherwise, `implement` takes the legacy-file check. `implement-task` takes it before loading a folder without `plan.md`.
    - Check for every legacy entry in the recognition set under `./task-layout.md` § *One task, one flat folder*. Also check for a bare `spec.md`, treated as a legacy spec. Inspect entries without following links, for example with `ls -ld`.
    - Any legacy entry stops `implement` before framing and `implement-task` before its planless route. Report each legacy path. A spec that is not already goal-shaped requires hand interpretation. That stop has no route.
    - Match each legacy plan, result, or ticket to `plan.md`, `result.md`, or `ticket.md`, respectively. A goal-shaped spec maps to `goals.md`. If two entries share a target, including an entry already named for that role, report the collision for hand resolution. That stop has no route.
    - Otherwise, the route is to rename each entry to its target and rerun the skill that stopped. Under `<kit-root>/.agents/tasks/` (`./task-store.md` § *Resolving `<kit-root>`*), `/maintain` does the renaming; it renames legacy files nowhere else. Elsewhere, the user renames each entry by hand and repoints links in that folder that name the old file.
- **Plan status routes.** Otherwise, a folder holding `plan.md` stops `implement` before framing. Read the `**Status:**` line in `plan.md` without running the loader.
    - `to-do`, `executing`, `blocked`, or `in-review`: route to `/implement-task` on that folder. If archived, have the user move it out of Archive by hand first.
    - `done`: when `result.md` is missing, first take the legacy-file check above. A legacy entry stops the run as that check directs, with no `/resume-task` route. Route to `/resume-task` when that check finds no legacy entry, `Acceptance` is missing from a current-format result, or the user reports that a verified outcome regressed. For that route, have the user move an archived folder out of Archive by hand first. Otherwise offer `/plan-task` for a new task folder or `/implement` without naming the task.
    - `skipped`: offer `/plan-task` for a new task folder. Route to `/implement-task` only if the user explicitly confirms revival under § *Reviving a skipped plan*.
    - No `**Status:**` line, or any other value: route to `/resume-task` on that folder. It derives a valid status under `./task-progress.md` § *Downward repairs*. If archived, have the user move it out of Archive by hand first.
- **Recorded-done check.** Otherwise, `implement` takes this check before framing. `implement-task` takes it before loading a folder without `plan.md`. A folder without `plan.md` is recorded done when `./task-siblings.md` recognizes it as recorded done. It is also recorded done when its `result.md` holds the closing `**Completed:** YYYY-MM-DD` line with colon and date (`../scripts/health-check.md`). A recorded-done folder stops either skill without writing. Report each done record that qualifies, including that line.
    - When the user reports that a verified outcome of that task regressed, have the user withdraw each done record by hand first. Then `implement` routes to `/implement` on that folder. `implement-task` routes to `/plan-task` or `/implement` on that folder.
    - Otherwise, `implement` offers `/plan-task` for a new task folder or `/implement` without naming the task. `implement-task` offers `/plan-task` for a new task folder.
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

At resume-task resolution, offer activation only for a parked folder under `./task-backlog.md` § *Recognizing the directory is case-insensitive*. `implement-task` reaches this offer through § *Existing-task gate*.

Offer activation to the container's parent, naming both locations. Execution cannot run in parked folders (`./task-backlog.md` § *Planning acts in place; execution activates first*).

- On confirmation, move the whole folder in one operation. For an activation-only request through `/implement-task`, stop without loading the folder. If the moved folder holds `plan.md`, follow § *Existing-task gate* → **Plan status routes**. Without a plan, route to `/implement` on the moved folder. For other requests, continue at the destination.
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

**Merge at the batch bound** in plan order. At gate 2 before incorporation, take the full lock set from [Group evidence for progress](./task-progress.md#group-evidence-for-progress), even after an empty scan. Under those locks, repeat discovery and compare with the step's original launch inputs, including task identity, root and intended work. On contention, drift or uncertainty, hold the step without applying its delta or taking serial fallback on stale inputs. Discard the held worktree after releasing locks.

Keep the same locks through `apply` and its [verified receipt](../scripts/worktree-merge.md), or equivalent manual verification. Retain the exact pre-unit capture and verified changes for recovery. Follow [Group write lock](./task-store.md#group-write-lock) for release in `finally`, before gate 3, fallback or any wait. Preserve the batch's failed-apply recovery and cleanup.

**After incorporation**, compare launch inputs again before gate 3 and repeat the locked progress check before recording any proof or completion. On changed or unproved inputs, release any locks, hold dependent work and discard affected proofs. Independently re-prove retained work under settled inputs through the full outcome tier, or restore only this step's attributable changes.

For restoration, match live contents and presence against verified changes before reinstating exact pre-unit bytes or absence. Verify the restoration. Preserve earlier work and unrelated edits. Leave ambiguous paths untouched and report the hold. Resume only with fresh inputs under implement-task §4, including its retry and selected tester requirements.

Record, check off and link each passing step under implement-task §5 after any selected tester intake. No health command runs between individual merges.

At a checkpoint, run its assertions after every batch step finishes, then one health pass for all accumulated work. Either failure is integrated Stop-the-Line. Without a checkpoint, merge at the natural bound before dependent serial work or acceptance. Run one boundary there; add no invented checkpoint.

## Plan revisions

- Take unresolved impactful revisions through `./execution-recovery.md` § *Scope changes mid-execution* in either mode before dependent writes.
- For step revisions, apply `./task-siblings.md` § *Revising a cited plan* from drafting through the locked write.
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

Load the result's [Group evidence](./task-result.md#group-evidence) for retained proofs, including completed legs of unchecked steps. Apply [Group evidence for progress](./task-progress.md#group-evidence-for-progress) to them and new checks through the final Status write.

When local implementation is complete and only named downstream checks or explicitly open verification legs remain, verify them without re-entering or recreating a task branch solely to observe delivery (`./task-delivery-edges.md` § *Verification source after delivery*). Take those checks, legs, and rewritten goals from the result's In review or Open findings. A pending authorized implementation commit still belongs to implementation; settle it under `./task-delivery.md` § *Checkpoint and final commits* before entering this path. Such a leg may leave its step unchecked; verify the leg, then record and check off the step through implement-task §4 when its criterion passes. The step's new evidence entry sets Executed to `verification-only continuation`. Use `./task-progress.md` for the checkbox and implement-task §5 for the section, which keeps its `**Commit:**` line while that commit holds the verified work. If later implementation steps remain, resume them through §4 after verifying the outstanding step. A merged or removed branch does not stop this path. Select the finalization health surface through that section: an affected deployable engineering target needs its intended delivered source, while documentation and supported local-only work use current work-product health. When required source proof or its matching health surface is unavailable, keep `in-review` and record the missing proof, owner, and next action in In review and Current state. Missing source proof is pending, not a failed health boundary. A defect found by an actual source-health or live check takes the existing unmet-work path below. A repair needing implementation uses § *Task worktree* and its branch decision; observation grants no new Git or deployment write permission.

For reported external verification, re-gate pending goals against the best available proxy: confirmation, receipt, or reported live state (`./acceptance-criteria.md`). Update each verified goal's Acceptance entry with its current verdict and supporting confirmation. Independently re-check each engineering live target under `../engineering/acceptance-gate.md`; a reported green state or healthy workload without the expected release is insufficient. Record new observations and retain unresolved checks in In review (`./task-lifecycle.md` § *Companion result file*).

A goal that In review or Open findings lists because a grounding correction rewrote it requires live verification, not a proxy. Update its own Acceptance entry; unmet or a failed live check returns the plan to executing. A semantic goal edit this run retains `implement-task` § *Correcting Grounding Where It's Wrong*'s later-run gate. If a future rollout or missing access remains, stay in-review without Completed. Once every check passes or has a supported N/A, run fresh integrated health on the selected surface (`./task-delivery-edges.md` § *Verification source after delivery*; `./execution-loop.md` § *Health boundaries*). An unrelated checkout or historical boundary cannot prove delivered-source health when that source is required.

Write the successful finalization boundary in Acceptance's `**Health:**` field on the domain's required evidence format. Finalize through implement-task §§7–8. Remove In review, add Completed, and refresh Current state with the observed delivery and cleanup outcome. If the boundary fails, return to executing, remove In review and take §4 Blocked, recording the failure and last passing boundary. Review findings requiring implementation also return to executing.

**Worktree removal comes last** on this path and on direct finalization (`./task-delivery-edges.md` § *Removal*). Update Current state's Pointers after removal. If removal is refused, retain the branch and record the reason with the pointer.
