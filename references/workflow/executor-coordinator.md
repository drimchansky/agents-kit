# Write-Mode Executor Coordination

This file is the coordinator's side of write-mode delegation: segments, intake, proof ownership, and the consumer bindings. The executor it launches works from the companion `./executor-contract.md` and does not read this file.

## Segment launches

A segment contains consecutive units sharing context. Supply all packet items per unit, shared guidance/root/scratch directory/consumer once. Bindings define eligibility/bounds; without bounds, launch singly. Serial segments use the shared root.

End a serial segment at the first unit with a coordinator-owned required check or a selected tester boundary under `./tester-contract.md` § *Task implementation binding*. Complete that unit's intake before launching the remaining units in a fresh packet.

Intake runs per unit in packet order on the segment-final tree (§ *Write-mode routing*). An intake failure stops at that unit: later units remain unrecorded and unchecked. Triage their edits forward under Stop-the-Line; exclude Git unwinding and blind restoration.

After mid-segment executor failure, completed units passing intake stand. Relaunch the failing unit and unreached remainder as a fresh segment on the selected engine (`./executor-routing.md` § *Selection*). Apply the binding's fallback to the failing unit only if that relaunch fails.

## Write-mode routing

Registered `./executor-routing.md` consumers delegate unless an announced, recorded `./write-mode-posture.md` exception applies. Others use `./agent-fanout.md`, except reviews under `./reviewer-contract.md`, finding verification under `./verifier-contract.md`, selected testing under `./tester-contract.md`, and the secretary under `./secretary-contract.md`.

**Coordinator-only judgment:** unit framing, health boundaries, report buckets, statuses, intake, and selection among choices that `../../CORE_RULES.md` § *Ask Before Assuming* reserves for the user. Follow the user's decision. Only finding choices in `fix-findings` use the run's choice mode.

Selected tester returns take `./tester-contract.md` § *Coordinator intake*; the following executor intake retains its successful-check requirements.

**Intake.** Read the report before advancing the unit. Require every `./executor-contract.md` § *Evidence report* heading and substantively filled fields where work requires them. Process exit status and the reported `Outcome` do not establish completion. A missing field, inappropriate `None`, failing required check, active blocker, scope concern, or pending choice prevents advancement. For implement-task, record `Settled choices` in the result under `./task-writes.md` § *Result and open findings*. Surface only consequential assumptions and decisions in the final reply. Apply Fallback for execution failure, asking first before an inline fallback replaces an explicitly selected external engine (`./executor-routing.md` § *External launches and recovery*), and Stop-the-Line for criterion failure. Scope escapes cannot silently retry; failure reports cannot count as passing evidence. A recovered incident permits intake when its successful replacement supplies the required evidence and no active failure remains. When intake of a launch's report ends, or the launch ends with no report, remove its scratch directory under `./agent-scratch.md` § *Cleanup*.

**Coordinator-owned checks.** Run each assigned pending check with its original assertion, passing condition, and packet root. Launch the unit's dependent successor only after its executor-owned and assigned coordinator checks pass. Advance the unit only after every required check passes. If neither party can perform a check, retain its definition and explicitly open state. An ordinary open check does not hold the successor; selected independent testing follows `./tester-contract.md` § *Coordinator intake*. Take the consumer's existing pause (`./implement-task-edges.md` § *An open criterion leg* for implement-task); partial proof cannot close that leg. Ownership grants no additional permission or access.

**Interrupted execution.** After a process or host failure, inspect actual changes against the prelaunch baseline before recovery. A report, its absence, or process exit status cannot prove the tree unchanged. Preserve the consumer's recovery and attribution rules.

**A pending impactful choice is a third outcome**, neither execution failure nor criterion failure. A criterion unmet only because dependent edits were held does not fail the unit. Take `./executor-contract.md` § *Verification and fallback*: ask the user and hold that unit and its dependents. fix-findings settles finding choices under `fix-findings` § *The Gate: Auto vs Ask* instead, asking only where its choice mode asks. Once the decision and consumer's binding allow, relaunch the unit or its held remainder. Include the decision in the packet's prior-decisions item and run intake on the new report. From the report that returned the choice or requested widening below, take only its `Changes` and `Comments added or edited` entries for edits that stayed in the tree. Its criterion outcome never counts. While the answer is awaited in this run, neither Stop-the-Line nor the **Blocked** binding's stop and status effects apply; a binding's restore-on-hold rule (`fix-findings` § *Content baseline and immediate outcomes*) still runs at return. A choice still open when the run ends takes the consumer's **Blocked** binding. Record its cause with the `Pending choices` details from `./executor-contract.md` § *Evidence report*.

A pending choice does not excuse an independent failed required check, active blocker, or scope escape.

A request to include a complete fix's outside part (`./executor-contract.md` § *Execution boundaries*) is not a scope escape. Widen the surface without a fresh decision only when all three conditions hold:

1. The part lies inside the packet's area in scope.
2. `../../CORE_RULES.md` § *Ask Before Assuming* permits the coordinator to decide on the additional edits.
3. The widened fix meets the consumer binding's widening condition, when the binding states one.

When all three hold, widen without holding dependents for an answer. Relaunch only when the consumer's binding permits it. Check the widened surface and run intake on the new report with the entries carried forward above. A parallel-batch member takes the widened relaunch route in `./parallel-batch.md` § *Coordinator-side parallel batch*, gate 2.

Otherwise take the third outcome above. For `fix-findings`, take a fresh Ask decision under `./fix-findings-recovery.md` § *Approved decisions and changed evidence*. Even a run-picked expansion takes the pending-choice retry route at gate 2 in a parallel batch. An "extend" decision widens the surface for the retry. A "defer" decision for implement-task records the outside part as an Open findings entry under `./task-writes.md`. fix-findings records it the same way when task ownership and consent are established (`fix-findings` § *Task record*), otherwise in its run report. implement lists it under §5's **Follow-ups** in its chat report and writes no task file.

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

Delegate a settled Auto or picked Ask fix (`fix-findings` § *The Gate: Auto vs Ask*) only after the prerequisite check in `fix-findings` § *Content baseline and immediate outcomes* passes.

- **Unit:** the fix, verified by the reported problem no longer reproducing. § *Write-mode routing* decides immediate proof ownership. The coordinator re-proves the retained findings each concern batch's final sweep selects, plus any deferred finding its boundary did not certify, on its final tree (`fix-findings` § *Content baseline and immediate outcomes*) and owns that batch's health and commit, or its coalesced group's.
- **Packet:** finding verbatim with source severity/file:line, root cause, chosen fix, expected surface from its blast radius, the reviewed files as the area in scope, processing order, and dependencies. A picked option takes the same packet as an Auto fix, whether the user or the run picked it: the picked option is the chosen fix, and the prior-decisions item carries the pick and its origin. A picked expansion adds only its chosen paths to the edit surface; the area in scope stays the reviewed files. Every fix's prior-decisions item also names each finding the run will not fix whose anchor lies in the reviewed files or an added path, with that anchor. These include excluded `Pre-existing` findings and findings the selection left out. They also include skipped, deferred, or rejected **Decided** findings, Withdrawn and Inconclusive findings, and findings already Awaiting decision at launch. Their code stays untouched. Supply engineering, documentation, or both domain recipes according to the chosen edit surface, not the finding anchor.
- **Edit surface:** the `fix-findings` entry in `./executor-contract.md` § *Consumers*.
- **Widening condition:** the whole widened fix must still qualify for its original Auto tier or stay within its picked option, whichever applies (`fix-findings` § *The Gate: Auto vs Ask*).
- **Retry order:** update dependencies immediately on every fresh pick or surface change, including widening without a new pick. Repeat before each serial, parallel or recovery retry. Compare the full surface against every other finding's declarations in `./fix-findings-recovery.md` § *Choice history*. For a finding with a chosen fix, use only that fix's current surface, even for a dropped unit. Otherwise use its recorded known fix paths, including for initially deferred or held findings without packets or change sets.
  Recalculate overlaps under `fix-findings` § *The Gate: Auto vs Ask*. Preserve existing direct and transitive order for each overlap. For unordered parallel peers, make the earlier member in the batch's original merge order the prerequisite. Keep that direction when a member leaves the batch. For other new overlaps, put the other finding before the retry unless that would create a cycle.
  Before each incorporation, fallback or relaunch, repeat the prerequisite check in the updated order using current integrated outcomes. Apply its hold and skip rules to the affected attempt (`fix-findings` § *Content baseline and immediate outcomes*). Requeue behind outstanding prerequisites, joining their later concern batch when required.
- **Selected testing:** use `./tester-contract.md` § *Finding-fix binding* for test attribution, held cases, and final proof.
- **Change intake:** before accepting edits, inspect the complete content/presence delta against the immediate pre-edit capture, including changes within allowed files. Separate concurrent user edits. Reconcile every delegated edit with the report's `Changes`. Check every run edit, including inline work, independently against the chosen Auto, user-picked or run-picked fix. Trace each protected finding from **Packet** to its current anchor and verify its content stays untouched, allowing line shifts. Include exclusions and holds since launch.
  Reject the attempt on any mismatch or uncertain attribution. Discard unincorporated work or restore attributable edits under `fix-findings` § *Content baseline and immediate outcomes*. Treat a protected edit as a scope escape and an incomplete report as failed intake. An option mismatch takes the pending-choice path subject to § *Write-mode routing*. Neither a passing surface check nor re-proof waives this intake.
- **Fallback:** serial re-execution for batch fixes, inline for serial delegates. Report failed executors, discard their worktrees, and re-execute on the integrated tree only when **Retry order** permits. Recovery baselines, captures, restoration, ordered changes, and rebuilds follow `./fix-findings-recovery.md` and `fix-findings` § *Content baseline and immediate outcomes*. Exclude Git reset, checkout, and reverse-patch recovery. Independent survivors continue after one failure.
- **Merge order:** concern-batch order, then severity within dependency order. Ordered changes document recovery and bound what each batch or group commit stages.
