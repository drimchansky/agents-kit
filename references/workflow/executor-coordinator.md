# Write-Mode Executor Coordination

This file is the coordinator's side of write-mode delegation: segments, intake, proof ownership, and the consumer bindings. The executor it launches works from the companion `./executor-contract.md` and does not read this file.

## Segment launches

A segment contains consecutive units sharing context. Supply all packet items per unit, shared guidance/root/scratch directory/consumer once. Bindings define eligibility/bounds; without bounds, launch singly. Serial segments use the shared root.

End a serial segment at the first unit with a coordinator-owned required check or a selected tester boundary under `./tester-contract.md` § *Task implementation binding*. Complete that unit's intake before launching the remaining units in a fresh packet.

Intake runs per unit in packet order on the segment-final tree (§ *Write-mode routing*). An intake failure stops at that unit: later units remain unrecorded and unchecked. Triage their edits forward under Stop-the-Line; exclude Git unwinding and blind restoration.

After mid-segment executor failure, completed units passing intake stand. Relaunch the failing unit and unreached remainder as a fresh segment on the selected engine (`./executor-routing.md` § *Selection*). Apply the binding's fallback to the failing unit only if that relaunch fails.

## Write-mode routing

Registered `./executor-routing.md` consumers delegate unless an announced, recorded `./write-mode-posture.md` exception applies. Others use `./agent-fanout.md`, except reviews under `./reviewer-contract.md`, finding verification under `./verifier-contract.md`, selected testing under `./tester-contract.md`, and the secretary under `./secretary-contract.md`.

**Coordinator-only judgment:** unit framing, health boundaries, report buckets, statuses, intake, and selection under the user's decision among choices that `../../CORE_RULES.md` § *Ask Before Assuming* rule 2 still sends to the user.

Selected tester returns take `./tester-contract.md` § *Coordinator intake*; the following executor intake retains its successful-check requirements.

**Intake.** Read the report before advancing the unit. Require every `./executor-contract.md` § *Evidence report* heading and substantively filled fields where work requires them. Process exit status and the reported `Outcome` do not establish completion. A missing field, inappropriate `None`, failing required check, active blocker, scope concern, or pending choice prevents advancement. `Dependency problems` entries do not prevent advancement; carry them into the coordinator's Noticed block. `Settled choices` entries do not prevent advancement either; carry them into the run's **Settled without asking** block (`./user-facing-messages.md` § *Blocks*) and, for implement-task, into the result's `## Settled choices` section (`./task-writes.md` § *Result and open findings*). Apply Fallback for execution failure, asking first before an inline fallback replaces an explicitly selected external engine (`./executor-routing.md` § *External launches and recovery*), and Stop-the-Line for criterion failure. Scope escapes cannot silently retry; failure reports cannot count as passing evidence. A recovered incident permits intake when its successful replacement supplies the required evidence and no active failure remains. When intake of a launch's report ends, or the launch ends with no report, remove its scratch directory under `./agent-scratch.md` § *Cleanup*.

**Coordinator-owned checks.** Run each assigned pending check with its original assertion, passing condition, and packet root. Launch the unit's dependent successor only after its executor-owned and assigned coordinator checks pass. Advance the unit only after every required check passes. If neither party can perform a check, retain its definition and explicitly open state. An ordinary open check does not hold the successor; selected independent testing follows `./tester-contract.md` § *Coordinator intake*. Take the consumer's existing pause (`./implement-task-edges.md` § *An open criterion leg* for implement-task); partial proof cannot close that leg. Ownership grants no additional permission or access.

**Interrupted execution.** After a process or host failure, inspect actual changes against the prelaunch baseline before recovery. A report, its absence, or process exit status cannot prove the tree unchanged. Preserve the consumer's recovery and attribution rules.

**A pending impactful choice is a third outcome**, neither execution failure nor criterion failure. A criterion unmet only because dependent edits were held does not fail the unit. Take `./executor-contract.md` § *Verification and fallback*: ask the user and hold that unit and its dependents. After the decision, resume under the consumer's execution rules: relaunch the unit or its held remainder with the decision in the packet's prior-decisions item and run intake on that relaunch's report. From the report that returned the choice, or an in-area outside part settled without asking below, take only its `Changes` and `Comments added or edited` entries for edits that stayed in the tree; its criterion outcome never counts. While the answer is awaited in this run, neither Stop-the-Line nor the **Blocked** binding's stop and status effects apply; a binding's restore-on-hold rule (`fix-findings` § *Content baseline and immediate outcomes*) still runs at return. A choice still open when the run ends takes the consumer's **Blocked** binding. Record its cause with the `Pending choices` details from `./executor-contract.md` § *Evidence report*.

A pending choice does not excuse an independent failed required check, active blocker, or scope escape.

A pending choice that returns a complete fix's outside part (`./executor-contract.md` § *Execution boundaries*) is not the scope-escape failure. Settle it without asking only when three conditions hold. The part lies inside the packet's area in scope. The edits the widening adds fall in no rule 2 class of `../../CORE_RULES.md` § *Ask Before Assuming*. The widened fix meets the consumer binding's widening condition, when the binding states one. Relaunch the unit with its surface widened to the outside part, and run intake on that relaunch's report with the entries carried forward above. Its surface check uses the widened surface. List the widening in the run's **Settled without asking** block (`./user-facing-messages.md` § *Blocks*). This case is not the third outcome and holds no dependents for a user answer. A parallel-batch member takes the widened relaunch route in `./parallel-batch.md` § *Coordinator-side parallel batch*, gate 2. An outside part that fails any of the three conditions takes the third outcome, and the resume above still applies. An "extend" answer relaunches the unit with its surface widened to the outside part. A "defer" answer for implement-task records the outside part as an Open findings entry under `./task-writes.md`. fix-findings records it the same way when task ownership and consent are established (`fix-findings` § *Task record*), otherwise in its run report. implement lists it under §5's **Follow-ups** in its chat report and writes no task file.

**Placement decides whose proof counts.** Shared-tree units, serial or segment on any selected engine, supply executor-owned check proof when all four evidence fields (`./executor-contract.md` § *Evidence report*) exist, roots match the packet, and the surface check passes. Accept that proof without rerunning except in the closed set below. Assigned coordinator checks still run before advancement. Worktree proof predates incorporation and requires full integrated re-proof at parallel-batch gate 3.

**Re-prove shared-tree outcomes only when:** an executed check lacks any required field (`./executor-contract.md` § *Evidence report*); its command or procedure differs from its packet definition; its reported status contradicts its output or observations; its root differs; the surface check is unavailable; or this is the run's first delegated unit on its engine. Run the full outcome tier (`./execution-loop.md` § *Two verification tiers*) and record that proof instead. A first delegated unit in a worktree pays this calibration through its integrated re-proof; the subsequent first shared-tree unit on that engine needs no extra calibration. Invisible changes have not landed.

**Surface check.** Use declared paths, else resolve the stated scope to paths before launch; no resolvable paths makes the check unavailable. Capture the shared tree before launch, once per segment:

`node <kit-root>/scripts/worktree-merge.ts baseline <shared-tree> --out <session scratch>/unit-<n>.json`

Resolve `<kit-root>` via `./task-store.md` § *Resolving `<kit-root>`*. Set `<session scratch>` to the shared scratch root (`./agent-scratch.md` § *Session-owned scratch*), outside every assigned directory. On return, inspect `Changes` first; an outside entry takes the failure path before invoking the script. Then run `check <shared-tree> --baseline <that manifest> --surface <each path>` against the segment's surface union. Attribute changes per unit from `Changes`. Exit 0 passes; 1 means escape; 2 or unavailable kit root requires re-proof (`../scripts/worktree-merge.md`). Serial re-execution owes the same check against its own pre-unit capture.

Record proof ownership by check under the consumer's **Record** binding, distinguishing assigned coordinator checks from re-proofs. For implement-task, that record is the step's evidence entry under `./task-history.md`, not `result.md`. Record changed file:lines only where the consumer's record keeps a change list; implement-task keeps none. Keep pending/open checks explicit; engine and recovery evidence follow `./executor-routing.md` § *External launches and recovery*. Concurrency: `./parallel-batch.md`.

## Bindings

### implement-task

One plan step from a task folder.

- **Unit:** the step, verified against its Verify line.
- **Segment bound:** each full-plan segment takes the next two eligible consecutive serial steps in dependency order, or the shorter remainder, and never spans a checkpoint. A lettered step such as `3a` counts as one step, and plans without checkpoints follow the same two-step cap. § *Segment launches* can end a segment earlier. Launch a later serial segment only after intake of the previous segment's report. Parallel-eligible steps leave the segment for a batch; step-by-step mode launches separately.
- **Packet:** What/Verify text, cited goals in full, edit surface, the plan's Scope as the area in scope, relevant context, and absolute task-folder path. Include applicable GROUP_CONTEXT sources identified by selected root and root-relative path (`./task-store.md` § *Shared group context*); supply outside-root content verbatim. Domain comes from CONTEXT's Domain header, default engineering.
- **Edit surface:** the `implement-task` entry in `./executor-contract.md` § *Consumers*.
- **Fallback:** inline for serial steps; serial re-execution for batch steps.
- **Merge order:** plan order.

### implement

Execute one session-framed item without a saved plan. Write only work products.

- **Unit:** the item and criterion framed by implement §1.
- **Packet:** item, criterion, edit surface, original user ask with its scope as the area in scope, and session grounding unavailable to the executor. Domain comes from an existing task's CONTEXT Domain header, default engineering. Without a `CONTEXT.md`, infer it from the request.
- **Edit surface:** the `implement` entry in `./executor-contract.md` § *Consumers*.
- **Fallback:** inline execution.
- **Merge order:** frame order.

### fix-findings

One selected finding's immediate working-tree fix, delegated once its change is settled: an Auto fix, or an Ask fix after the user picks its option.

- **Unit:** the fix, verified by the reported problem no longer reproducing. § *Write-mode routing* decides immediate proof ownership. The coordinator re-proves the retained findings each concern batch's final sweep selects, plus any deferred finding its boundary did not certify, on its final tree (`fix-findings` § *Content baseline and immediate outcomes*) and owns that batch's health and commit, or its coalesced group's.
- **Packet:** finding verbatim with source severity/file:line, root cause, chosen fix, expected surface from its blast radius, the reviewed files as the area in scope, processing order, and dependencies. A picked option takes the same packet as an Auto fix: the picked option is the chosen fix, and the prior-decisions item carries the user's pick. Every fix's prior-decisions item also names each finding the run will not fix whose anchor lies in the reviewed files, with that anchor. These include the `Pre-existing` findings the user excluded and findings the selection left out. They also include **Decided** findings the user skipped, deferred, or rejected, Withdrawn and Inconclusive findings, and findings already Awaiting decision at launch. Their code stays untouched. Supply engineering, documentation, or both domain recipes according to the chosen edit surface, not the finding anchor.
- **Edit surface:** the `fix-findings` entry in `./executor-contract.md` § *Consumers*.
- **Widening condition:** an Auto fix's widening settles without asking only while the whole widened fix still meets the Auto tier it was classified under (`fix-findings` § *The Gate: Auto vs Ask*).
- **Selected testing:** use `./tester-contract.md` § *Finding-fix binding* for test attribution, held cases, and final proof.
- **Picked-option intake:** before recording a picked option's change set, compare the report's `Changes` with the picked option. On a mismatch, restore the pre-fix capture and take the pending-choice path in `fix-findings` § *Content baseline and immediate outcomes*.
- **Fallback:** serial re-execution for batch fixes, inline for serial delegates. Report failed executors, discard their worktrees, and re-execute on the integrated tree. Recovery baselines, captures, restoration, ordered changes, and rebuilds follow `./fix-findings-recovery.md` and `fix-findings` § *Content baseline and immediate outcomes*. Exclude Git reset, checkout, and reverse-patch recovery. Independent survivors continue after one failure.
- **Merge order:** concern-batch order, then severity within dependency order. Ordered changes document recovery and bound what each batch or group commit stages.
