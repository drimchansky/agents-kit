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

**Creation** follows implement-task §3 before executing status. Resolve the repository under `./task-delivery.md` § *Branch and worktree creation* → **Which repository**.

**Re-entry** follows `./task-delivery-edges.md` § *Re-entry on resume* after checking § *Verification-only continuation*. Apply it at §1 for a recorded branch and at §3 otherwise, including after a skip or degrade.

Announce re-entered/recreated worktrees like new ones. Preserve the recorded branch identity rather than substituting another worktree's branch.

## Automatic parallel batch

Follow `./parallel-batch.md` § *Coordinator-side parallel batch* for placement, frozen shared tree, gates, and cleanup. Announce qualifying chains and eligibility before launch. The coordinator alone writes task files and statuses.

- In every phase ending at a checkpoint, including the last, group steps into chains by `Depends on:` under `plan-task` § *8. Add Checkpoints*. Run chains longer than three steps serially. Splitting a chain into executor segments does not change its length.
- Under `## Steps` or in a final phase without a checkpoint, form one-step chains only from independent, ready steps. Keep their dependents outside the batch and run them serially after the natural bound.

**Eligibility.** Apply all parallel-batch conditions and its serial default when uncertain. A chain with a missing or `none` Touches runs serially. Before admission, reserve each chain's combined Touches and all known test and fixture paths for selected testers. Compare these surfaces across chains, including directory coverage. Allow overlap only for `## Shared files` paths named in both chains' Touches. Run the chain serially if a later step or selected tester needs a heavy check's result before merge. If that need emerges in the worktree, stop the chain and take serial fallback. Run a lone eligible chain serially.

**Launch recovery.** No documented route has demonstrated **Track launches** end to end. Before admitting a batch, require evidence for both commands and agents. After a lost first response and a restart, the host must settle each launch and its descendants by the pre-dispatch key. Cover every isolated launch and shared-tree writer through cleanup, including fallback and recovery. If support is missing or uncertain, run serially without preparing a batch.

**Tester reservations.** The coordinator checks and reserves paths one request at a time through batch incorporation. Before assigning any new tester path, repeat the overlap check against every other chain's reservations. On conflict or uncertainty, withhold the write and queue the requesting chain for serial fallback under `./parallel-batch.md`. Reservations do not widen any agent's edit authority.

Before preparing the batch, finish serial steps that have no direct or transitive dependency on batch members. Even if this includes the step named by the checkpoint, defer the checkpoint under implement-task §4's **Integration assertions**.

When dependent serial steps remain outside the batch, use a natural batch bound. Run those steps after integrated health and cleanup, before any phase checkpoint. Otherwise use the phase checkpoint when present. Serial fallbacks and relaunches remain batch members at the original bound.

**Prepare.** Use owner-only persistent local storage under `~/.local/state/agents-kit/implement-task/`, outside tasks, repositories, worktrees and scratch. Choose a unique batch ID and unused absolute record path with no existing capture directory. Before creating private evidence or capturing the baseline, save and confirm both in Next with action `pending batch preparation` under [Record keys](./task-result.md#record-keys). Never displace another pending batch.

Require exclusive coordinator access to this batch's private evidence through cleanup. Create the private record atomically and exclusively with task, ID, path, root, members and original bound. Reserve capture paths and expected digests there before publishing each capture atomically without replacement. Leave no unregistered persistent copies. Reject links in storage paths.

**Private evidence.** Before worktrees diverge on engineering tasks, preserve the dirty batch baseline. Retain each step's exact pre-edit inputs there for `../engineering/verification.md` § *Two verification tiers*. Include overwritten uncommitted and untracked bytes, absence, modes and link targets without following links. Account for preceding edits within segments and earlier tester, correction and merge changes at each step's root. When inputs cannot be isolated, keep the complete baseline and ordered, byte-exact deltas for each root.

Keep all captures under `<absolute evidence path>.captures`, beside the private record. Copy delegated step captures before scratch or worktree cleanup. Confirm the inputs are recoverable before incorporation. Stop if storage fails or lost inputs cannot be recovered exactly.

**Activate.** Save § *Blocked batch verification*'s initial evidence and verify the complete baseline. Change only the matching Next action to `pending batch execution`. Confirm both record and active pointer before worktree creation, any launch or shared work-product write.

**Track worktrees.** Atomically reserve each chain's unique absolute worktree path and expected identity in the private record before creation. Record the verified identity before use. Record removal intent before cleanup and confirm removal afterward.

**Track launches.** Require a durable dispatch key known before launch. After a restart, the host must support settlement by that key even if the first response was lost. A local label or response-only handle cannot establish this capability.

Recheck support before each dispatch, including newly discovered launches. If unavailable or uncertain, withhold dispatch and preserve the pending batch under § *Blocked batch verification*. Otherwise atomically reserve the unique key in the private record. Include host, run, root, affected chains and steps, and command or agent role. Confirm the reservation before dispatching with that key. Bind any returned handle immediately. Save completion, reports and intake as they arrive.

Settle only on authoritative proof that dispatch never occurred and can no longer occur, or that the launch and all descendants finished or terminated. A lookup miss alone proves neither. Require settlement before reusing or discarding the affected tree, including on timeout or failure.

Before each operation that can change the shared work product, save its scope and fresh pre-edit capture path and digest. Record one operation per command or delegated launch, covering gate 2 including generators, serial fallbacks, relaunches, corrections and tester writes. Re-read and confirm both pointer and evidence before proceeding. Update the same private record atomically as changes land and checks finish.

For each `apply`, save gate 2's receipt and pending reservations with the launch key in that record. Use the private capture directory. Inventory each retained receipt by identity and digest before cleanup.

**Run.** Launch every eligible chain together, each on its own executor and worktree. A chain runs its steps in plan order as serial segments under the `implement-task` Segment bound (`./executor-coordinator.md` § *Bindings*), rooted at its worktree. Before each segment, capture that worktree's manifest and bytes. Intake and testers run there as for serial steps while the other chains continue. An executor in that chain's worktree makes every correction. A chain that still fails, or whose install failed, reruns serially after the other chains merge.

**Merge at the batch bound**, in plan order of each chain's first step. Reconcile each chain's verified gate 2 delta with step reports before gate 3, or before intake for serial fallbacks and relaunches. Include additions, edits and deletions across generated and secondary outputs, even those measured only against the full capture. Keep every step's reported paths and add each changed path to every step whose `Touches:` covers it.

**Local handoff.** Apply § *Local handoff eligibility* at gates 3–4, serial fallback intake and recovery. Record handoffs only after gate 4 on the final merged tree.

At gate 3 the coordinator re-proves each step's applicable outcome checks in plan order on the merged tree using those paths. At serial intake, the coordinator supplies any missing proof on the regenerated tree. Run the same domain per-unit checks together on any in-surface paths still unassigned. Retain gate 2's pre-chain capture with the diagnostic evidence for those comparisons. Include this proof in final-tree rechecks under `./parallel-batch.md`. Gate 4 requires current coverage of the entire delta.

When a deferred heavy leg fails, correct the merged tree under `./write-mode-posture.md`. Follow `./parallel-batch.md` → **Integrated generation** for every integrated correction, then repeat affected checks under **Final sweep**. A correction that cannot make the leg pass is integrated Stop-the-Line. No health command runs between individual merges.

**Finish the batch.** After gate 4, finish the original boundary under implement-task §§4–5 before later work or acceptance. Write each member's keyed section and §5 evidence before checking and linking proven steps. Preserve valid links. Before cleanup, confirm every handoff was saved with its tester assertion details under [Record keys](./task-result.md#record-keys).

- At a natural bound, run health before recording the last merged step. Its evidence entry owns the result, even on a verification-only retry.
- At a checkpoint, record every member first. Follow implement-task §4's **Integration assertions** for the full phase, including its merge boundary even without a commit. Confirm the checkpoint and covered step records before cleanup.

Take one boundary per run on the unchanged integrated tree (`./execution-loop.md` § *Health boundaries*). On failure, retain the pending boundary through Stop-the-Line. For corrections, follow `./parallel-batch.md` → **Integrated generation** and **Final sweep** before repeating the boundary.

Re-read the plan and result. Confirm these member records, saved passing boundary evidence, Last green and any required checkpoint and commit records. Apply §5's held-append rule. Only then return a blocked plan to `executing` once the blocker clears.

After cleanup, apply § *Resuming local handoffs* before selecting further work.

**Start cleanup.** Require every launch settled and all transient worktrees confirmed absent. Verify the complete capture inventory against the batch's saved paths and digests. Freeze it atomically in the private record with entry identities, task, batch ID and absolute record path. Change Next's action to `pending batch cleanup` with the record digest. Keep the ID and path. For a finished batch, remove any Blocked section in that refresh. Confirm the saved transition before § *Private evidence cleanup*.

## Resuming local handoffs

**Match records.** Pending batch recovery takes precedence for its members. Match each `local handoff` in Open findings or In review to its plan step, keyed Step section and downstream check. For a checked step, require its link to resolve to that section. Require the same match for an unmarked downstream check on a recorded, unchecked serial step. Stop on missing, ambiguous or conflicting matches. A bare Step heading or ordinary open check alone establishes no handoff.

Exclude matches from implementation, including new batches and serial segments, even when `nextPendingStep` names one. Apply holds, sibling checks and step limits to the remaining work. Matching alone permits no verification, progress update or handoff withdrawal.

**Verify existing work.** Wait for implement-task §3's shared tree selection and commit reconciliation or the source selected under § *Verification-only continuation*. Verify there without replay, resolving available downstream checks. For an unmarked check, re-prove all other outcome checks.

For a [saved handoff](./task-result.md#record-keys), use the entry's tester assertion definitions and input references for comparisons and reruns. Reuse a passing outcome check or tester assertion only if its definition and all inputs still match its last proof. Include shared, uncommitted and untracked inputs. Rerun each affected or uncertain check or assertion. If impact cannot be bounded, rerun all local checks and tester assertions.

Confirm required tester intake. For an already checked step, require current passing proof of the full outcome, including every marked downstream check. If proof remains incomplete or uncertain, keep the markers and stop. On success, remove only that step's resolved entries under [Record keys](./task-result.md#record-keys). Leave the checkbox and link intact.

For an unchecked step, check and link it once fully proven. Otherwise record or honor a handoff only under § *Local handoff eligibility*. Missing local proof holds dependent work, the checkpoint, commits and acceptance.

Preserve handoffs across pauses and later blockers. Require current proof before selecting successors, counting the step toward a checkpoint, committing or running acceptance. Reassess at each use, including after later edits in the same run. Require any check a successor depends on before starting it.

When only handed-off steps remain unchecked, settle outstanding checkpoints under implement-task §4 before §§7–8 and their final gates. Carry outstanding checks into In review. On confirmed missing or failed work, withdraw only the affected handoff and take Stop-the-Line for the gap.

## Interrupted preparation

Re-read the matching `pending batch preparation` pointer. Verify the original private store and ownership as in § *Private evidence cleanup*. Require no evidence of execution. On conflict or uncertainty preserve Next and stop.

If both record and capture directory are absent, clear the unused reservation. Otherwise require the matching record and take **Start cleanup** under § *Automatic parallel batch*. Verify all published entries, even for a partial baseline. The inventory may be empty and unused reservations absent. Reassess eligibility from scratch without granting progress.

## Private evidence cleanup

Require the matching `pending batch cleanup` pointer in the saved Next. Skip worktree re-entry, comparison reconstruction, execution, checks and commits for this batch.

Verify the original private store, owner and restrictive permissions without following links in any path component. Match the record digest, task, batch ID and absolute path. Remove only inventoried captures inside this batch's capture directory, then its empty directories bottom up, then the record last. Use stable parent handles and check identity and file digest at each removal. Reject substitutions, unexpected entries and path escapes.

Only here may confirmed absence count as prior removal. Accept a missing record only when its capture directory is also absent. On failure or uncertainty, retain the pointer, report and stop. After confirming both absent, replace only this matching pointer with the next action under [Record keys](./task-result.md#record-keys). Confirm the refresh before continuing.

## Blocked batch verification

Keep the following evidence in the pending batch's private record. Extend implement-task §4's Blocked record at a stop with unresolved writes, unchecked incorporations or a pending boundary. This includes partial writes before the first incorporation. Summarize and cite that same evidence in Tried and Awaiting. Keep private bytes out of task files and Git.

- **Tried** identifies the task, original batch bound and every member by number and title. Distinguish incorporated steps (including successful siblings and serial fallbacks), partial writes, held steps and unstarted steps. Retain the shared root, branch and revision where applicable. Include content hashes for incorporated work, partial writes and each check's proof-time inputs, including uncommitted and untracked changes. Map steps and unresolved writes to their retained pre-edit captures by absolute path and digest. Preserve each step's execution and proof evidence for §5, including tester cases and results.
- In **Awaiting**, map outstanding checks to steps with owners, commands or procedures, original assertions, passing conditions and missing capabilities. Track the original checkpoint or natural boundary and its evidence owner until the passing result is saved.

On resume in either mode, follow Next's pending pointer even without Blocked. Route preparation and cleanup through § *Interrupted preparation* and § *Private evidence cleanup* respectively. For execution, verify private location, ownership and permissions without following links before use. Require the recorded ID to match the pointer. For earlier batches without a pointer, use Blocked's inline or cited evidence. Never recover from history.

Match the task, batch, root and authorized surfaces against the plan, keyed result sections, checkboxes and links. Stop on conflicting identity or missing required evidence. Apply implement-task §1's sibling check to incorporated steps before status changes or worktree re-entry.

Resolve every unsettled launch reservation with its host under § *Automatic parallel batch* → **Track launches**. Use the saved key even without a returned handle. Require the same settlement proof for older reservations lacking a key. Preserve the pointer and evidence and stop on uncertainty. Require settlement before setup, measurement, restoration, merge, retry, serial fallback, commit reconciliation or cleanup, including after new launches during recovery.

Reconcile every transient worktree reservation against the filesystem and Git where applicable. Stop on unknown state or ownership. Match isolated deltas to executor and tester reports, resume intake without replay and reconcile any interrupted removal under `./parallel-batch.md`.

Validate capture ownership and digests before use. Reconstruct each required comparison in isolation. If validation or reconstruction fails, stay blocked. Preserve original captures and their locators across retries, recording new deltas separately.

Before shared-tree measurement, rollback or retry, reconcile each reserved `apply` under `../scripts/worktree-merge.md` → **Pending displacement**. Retain unresolved reservations and withhold cleanup.

Follow § *Task worktree* and implement-task §§2–3, including §3's commit reconciliation. Before edits or retries, reconcile the shared tree against the recorded changes and pending captures. Distinguish fully landed, partial and unapplied operations. Preserve concurrent edits. Stop on uncertain attribution.

For an earlier batch, save and confirm the § *Automatic parallel batch* execution pointer before continuing or removing Blocked. Go directly to **Finish the batch** only with its required member records and no unresolved writes or pending regeneration. Reconfirm **Local handoff** eligibility and prove every other gate 4 check's inputs unchanged since it passed. Otherwise set `blocked` if needed and create or refresh Blocked from the retained evidence.

Keep Status `blocked` and withhold completion for the whole batch. Apply § *Automatic parallel batch*'s pending write rules throughout recovery and refresh Tried and Awaiting as work lands.

For partial writes or failed gate 2 operations, including serial fallbacks and relaunches, verify exact restoration under `./parallel-batch.md` § *Coordinator-side parallel batch* before proceeding. Stay blocked if restoration is uncertain.

Finish any interrupted **Integrated generation** under `./parallel-batch.md` before re-proof. Re-prove fully landed work without replay under `./task-progress.md` § *Step checkboxes*, leaving deferred legs pending. Correct only confirmed gaps. Finish only the original batch's remaining members under § *Automatic parallel batch* and implement-task §§1–4. Respect holds, mode and step limits, dependencies, tester intake and serial fallback. At a stop, preserve the entire batch for the next resume.

On the final integrated tree, apply `./parallel-batch.md` → **Final sweep** to all retained steps, including previously proven steps. Finish pending checks.

Once gate 4 passes for the whole batch, including any **Local handoff**, return to **Finish the batch** in § *Automatic parallel batch*. On failure, refresh Blocked and Current state with the remaining work.

## Plan revisions

- Take unresolved impactful revisions through `./execution-recovery.md` § *Scope changes mid-execution* in either mode before dependent writes.
- Before a revision removes, defers, or renumbers a step, apply `./task-siblings.md` § *Revising a cited plan*.
- Revise affected scope/steps in place, adding needed units or removing obsolete ones. Keep numbers stable where possible; insert `Step 3a`/`Step 3b`.
- Keep the plan's layout, and its phases aligned with revised steps and checkpoints, under `plan-task` § *8. Add Checkpoints* and § *Output*.
- Settle any outstanding commit attempt before revising its checkpoint. When a revision changes a checkpoint's bullets after its outcome was recorded, mark that checkpoint pending. Remove its `**Outcome:**` line and any `**Commit:**` line. Append the removed lines unchanged to a checkpoint evidence entry (`./task-history.md`). If the removed Commit line carried a task-gate SHA, as the Checkpoint key of `./task-result.md` defines, write ``**Commit:** pending — last landed `<sha>` ``. Otherwise leave the Commit line absent. Leave Outcome absent until the merged gate runs. Run the merged gate and any authorized commit under `./task-delivery.md` § *Checkpoint and final commits* before later steps or acceptance.
- Record what changed and why as a deviation in the affected step's evidence entry, naming each citing step raised.
- Abandonment requires explicit confirmation before setting skipped (`./task-lifecycle.md`). Put the reason in Current state if a result exists and append the decision under `./task-history.md`.

## An open criterion leg

A check unavailable to both executor and coordinator remains part of the criterion. Assign checks through `./executor-contract.md` § *Launch packet* and take `./executor-coordinator.md` § *Write-mode routing* → **Coordinator-owned checks** before leaving a leg open. Carry unavailable checks under `./parallel-batch.md` § *Coordinator-side parallel batch* → **An unexecutable leg is carried open**. Removing a leg cannot turn partial proof into a pass.

If selected independent testing is unavailable, follow `./tester-contract.md` § *Task implementation binding* instead of the checkpoint pause below.

Leave the step unchecked and unlinked. Its evidence entry retains the open check. List the check with its definition, owner, and missing capability in the result's Open findings, or in In review while the plan is in-review (`./task-result.md`). Apply § *Local handoff eligibility* before continuing.

**Checkpoint pause.** An open check ineligible for a local handoff holds the checkpoint covering its step. Continue only covered work that can proceed without that check. When no such work remains, pause the run. Once the check runs, resume under implement-task §4 with its result.

When the user accepts an option containing their verification leg, keep it open until they report the outcome.

### Local handoff eligibility

For serial and parallel steps, carry only unavailable downstream verification of an `(external)` goal or engineering live check. Reassess availability at each proof, including checks discovered during execution. Require every other check to pass at its usual gate, including local checks, selected testing and deferred heavy commands. A failed check cannot qualify.

When only eligible checks remain, mark each under [Record keys](./task-result.md#record-keys) with the step's §5 record. For batch members wait for § *Automatic parallel batch* → **Finish the batch**. Apply § *Resuming local handoffs* each time progress relies on a handoff. If downstream verification remains at acceptance, park under implement-task §§7–8 and resume through § *Reaching done from in-review*.

## Reaching done from in-review

### Verification-only continuation

Take this path when local implementation is complete and only named downstream checks or explicitly open verification legs remain. A pending authorized implementation commit requires the implementation checkout and implement-task §3's reconciliation first (`./task-delivery.md` § *Checkpoint and final commits*). Return here after settlement. Never re-enter or create a task worktree solely to observe delivery. A merged or removed branch does not stop this path.

Select the verification and finalization health surface under `./task-delivery-edges.md` § *Verification source after delivery*. Use the intended delivered source for affected deployable engineering targets and the current work product for documentation and supported local-only work. When required source proof or its matching surface is unavailable, keep `in-review` and record the missing proof, owner and next action in In review and Current state. Leave handoffs intact. Missing source proof is pending, not a failed health boundary.

On the selected source, apply § *Resuming local handoffs* → **Verify existing work** to §1's matches. Take checks, legs and rewritten goals from In review or Open findings. For an unchecked step, verify the open leg and record and check off the step through implement-task §4 when its criterion passes. Verification alone does not reopen a settled checkpoint. The step's new evidence entry sets Executed to `verification-only continuation`. Use `./task-progress.md` for the checkbox and implement-task §5 for the section, which keeps its `**Commit:**` line while that commit holds the verified work. If later implementation steps remain, resume them through §4 after verifying the outstanding step.

A defect found by an actual source-health or live check takes the unmet-work path below. A repair needing implementation uses § *Task worktree* and its branch decision. Observation grants no new Git or deployment write permission.

For reported external verification, re-gate pending goals that need no live evidence, and any sign-off still awaited, against the best available proxy: confirmation, receipt, or reported live state (`./acceptance-criteria.md`). Update each verified goal's Acceptance entry with its current verdict and supporting confirmation. Independently re-check each engineering live target under `../engineering/acceptance-gate.md`; a reported green state or healthy workload without the expected release is insufficient. Re-gate each goal that needs live evidence on those checks, never on a report of them, including one tagged `met` without it (that file's § *Live evidence per goal*). A failed check makes it `unmet` and returns the plan to `executing`. Record new observations and retain unresolved checks in In review (`./task-lifecycle.md` § *Companion result file*).

A goal that In review or Open findings lists because a grounding correction rewrote it requires live verification, not a proxy. Update its own Acceptance entry; unmet or a failed live check returns the plan to executing. A semantic goal edit this run retains `implement-task` § *Correcting Grounding Where It's Wrong*'s later-run gate. If a future rollout or missing access remains, stay in-review without Completed. Once every check passes or has a supported N/A, take the finalization boundary on the selected surface. Establish any required delivered source under `./task-delivery-edges.md` § *Verification source after delivery* before applying `./execution-loop.md` § *Health boundaries*.

Write the successful finalization boundary in Acceptance's `**Health:**` field on the domain's required evidence format. Finalize through implement-task §§7–8. Remove In review, add Completed, and refresh Current state with the observed delivery and cleanup outcome. If the boundary fails, return to executing, remove In review and take §4 Blocked, recording the failure and last passing boundary. Review findings requiring implementation also return to executing.

**Worktree removal comes last** on this path and on direct finalization (`./task-delivery-edges.md` § *Removal*). Update Current state's Pointers after removal. If removal is refused, retain the branch and record the reason with the pointer.
