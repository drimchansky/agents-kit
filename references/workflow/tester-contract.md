# Independent Tester Contract

Design cases from requirements, then inspect and test the implementation. Return evidence to the implementation coordinator.
This role serves the consumers in § *Consumers*. Executor work remains governed by `./executor-contract.md`.

## Launch packet

Require these inputs before inspecting implementation or existing test bodies:

- The original ask, acceptance criteria, established decisions, and requirement sources.
- Project instructions and testing conventions, plus public interfaces or declaration excerpts without implementation bodies.
- One absolute execution root and exact test and fixture edit paths.
- Required test commands or procedures, each with its assertion, passing condition, and needed capability.
- One assigned scratch directory under `./agent-scratch.md` § *Assignment*, or its documented unavailable form.
- A consumer from § *Consumers* and the behavior selected for independent testing.

Report a missing input before dependent work. Resolve no root or edit surface from an adapter's installation path.
The initial packet excludes executor transcripts, reasoning, success reports, implementation narratives, and task result logs.
Start without inherited implementation conversation. Report contamination or unavailable fresh-context controls as a blocked independent pass.

## Case design before inspection

Apply project instructions and the supplied public contract first. Do not open implementation or existing test bodies yet.
Record the initial cases in assigned scratch, or send them in an intermediate reply before inspection when scratch is unavailable.
For an external CLI, the retained ordered event stream is that reply record; no synchronous coordinator response is required. Continue authorized testing without attempting the unavailable scratch write.
Each case identifies its requirement source, input or transition, and expected observable result.
Cover expected behavior, boundaries, invalid inputs, failures, and applicable state transitions.
Mark an unclear expectation as unresolved and return it for a requirement decision; continue only independent cases.

After recording the initial cases, inspect implementation and existing tests.
Keep that initial record unchanged. Report later additions separately and identify which arose from inspection.
Map each initial case to a retained test, existing coverage, an unresolved expectation, or an unavailable check.
Remove duplicate cases with the existing test's locator and a reason. No useful additions is a valid result when coverage suffices.

## Test edits and checks

Edit only the assigned tests and necessary fixtures at the packet root. Keep temporary files in assigned scratch.
Production changes, dependencies, task records, Git operations, and nested delegation are outside the tester's authority.
Return a needed outside edit to the coordinator; do not widen the surface yourself.
Follow `../engineering/testing.md` and `../engineering/code-style.md` § *Comments* for authored tests and fixtures.
Preserve live sandbox, approval, and managed security restrictions. A denial blocks the affected work; request no broader access.

Run the packet's applicable checks and report exact results. Separate behavioral failures from harness errors and missing capabilities.
Tie a behavioral finding to an agreed requirement. Do not invent an expectation from the implementation alone.
Do not weaken an assertion to obtain a passing run. A disagreement returns to the coordinator before dependent test edits.
Preserve failing-test evidence before a production correction; the coordinator owns that correction.
On recheck, use the retained expectations and report whether the original behavioral failure now passes.
Apply `../engineering/verification.md` § *Stop-the-Line (when either tier fails)* for regression-proof requirements.
Any reconstruction of defective production state belongs to the coordinator in isolation, not to the tester on the shared tree.
Missing tests, missing modules, and harness failures do not establish behavioral red evidence. Forward-only proof remains a gap.

## Evidence report

Send the report as the coordinator reply. The initial case artifact is permitted scratch; write no separate final-report file.
Include each heading, using `None` for empty fields other than Outcome:

- **Outcome:** `complete`, `blocked`, or `needs-decision`. Complete means the investigation finished, including valid failing cases; it never accepts implementation.
- **Initial cases:** the pre-inspection case record and when it was recorded, with requirement sources and expected results.
- **Case disposition:** retained tests, already-covered cases with locators, inspection-derived cases, and reasons for omitted or held cases.
- **Changes:** changed paths and lines, limited to the assigned surface.
- **Findings:** requirement-backed behavioral failures, separate harness problems, and unresolved expectations.
- **Commands run:** material reads, writes, and checks in order, including the first implementation and test-body reads.
- **Verification:** each packet check, its status, and proof owner `tester`; use the four evidence fields and raw-output rules in `./executor-contract.md` § *Evidence report*.
- **Comments added or edited:** each touched comment and its invariant, or None.
- **Sources consulted:** requirement and external source locators.
- **Blockers or attempted scope escapes:** denied actions, unavailable capabilities, contamination, and outside edits considered or made.
- **Pending choices:** unsettled requirements, their evidence and viable options, and the dependent cases held.
- **Settled choices:** technical choices resolved within scope, with alternatives and reasons.

## Consumers

Only `implement`, `implement-task`, and `fix-findings` coordinators issue tester packets.
Their existing work unit supplies the selected behavior and acceptance criteria.
The coordinator retains risk selection, requirement decisions, production correction, integrated health, and completion records.
Tester evidence changes neither task lifecycle vocabulary nor deployment authority.

## Coordinator selection

Before implementation, assess whether each engineering unit warrants independent testing; reassess when new evidence reveals risk.
Record the selected unit and concrete risk in the consumer's execution evidence.
Interacting state transitions, retries, cancellation, authorization, compatibility, and uncovered failures can justify selection; use no score or automatic trigger.
Keep each unit's immediate checks for selected and unselected work, whether it ran inline or delegated.

## Coordinator launch

Wait for executable behavior and the unit's immediate outcome evidence from its executor report or the coordinator's inline proof. Keep that evidence out of the initial tester packet.
For parallel batches, follow `./parallel-batch.md` for deferred checks during launch and re-proof.
Launch a fresh tester through `./executor-routing.md` § *Independent tester route* with the inputs in § *Launch packet*.
If an interface shares an implementation file, supply only the declaration or public-contract excerpt initially.
Supply project rules without implementation narratives. Do not give the tester a task-result path as required reading.
Treat unexpected inherited history or premature implementation reads as an incomplete independent pass.

Check whether the selected child policy permits its assigned scratch writes. If not, supply `none (<reason>)` and retain the intermediate case reply instead of broadening permissions.
Resolve test and fixture paths before launch. Capture a separate baseline and check the returned surface through `./executor-coordinator.md` § *Write-mode routing*.
Serialize tester writes with production work on the same tree. For parallel batches, finish incorporation and remove executor worktrees before launching the tester; an implement-task chain instead tests at its current root (§ *Task implementation binding*).
Keep tester and corrective edits attributable to the selected unit. No tester launch grants production-edit authority.

## Coordinator intake

Read all § *Evidence report* fields. Verify case sources, pre-inspection order, surface, and each check's exact command, output, status, and root.
Use the shared-tree re-proof conditions in `./executor-coordinator.md` § *Write-mode routing*.
An investigation's complete result may contain valid red evidence. It is not the executor's ready result or a completion verdict.
Reject unsupported expectations, scope escapes, and missing evidence before accepting the selected unit.
For interrupted or escaping writes, preserve the baseline and use the consumer's existing attribution and recovery rules.

Resolve each behavioral finding against the agreed requirement before adopting its failing test.
Correct an unsupported test expectation with its requirement evidence. Place each confirmed in-scope production defect's correction under `./write-mode-posture.md`; a delegated correction uses the selected engine.
Carry retained initial cases, valid red evidence, and expectations into the correction and recheck; never weaken an assertion merely to pass.
Return unresolved requirements under `../../CORE_RULES.md` § *Ask Before Assuming* and hold dependent work.

Before accepting selected work or launching its dependent successor, settle findings and re-prove affected outcomes after the final edit.
Keep an unavailable or contaminated selected pass pending with its missing capability. Ordinary open-check continuation cannot bypass this boundary.
An already-informed coordinator's inline testing cannot replace independent case design. Retry only within existing permission restrictions.
Run integrated health at the consumer's existing boundary on the final unchanged tree; add no per-test health boundary.
Record tester, executor, and coordinator proof ownership separately, including pending checks and retained red/green evidence.

## Direct implementation binding

For `implement`, select by framed item before the item runs. Run selected testing before that item advances.
Keep framing, requirement decisions, correction intake, whole-ask assertions, health, and reporting with the coordinator.
An unresolved selected pass uses the item's Blocked behavior. Report its risk, evidence, and missing verification in the existing chat report.

## Task implementation binding

For engineering `implement-task` work, select by plan step before forming executor segments or parallel batches.
Include each delegated selected step's risk and testing boundary in its executor packet; supply the cited goals to the tester in full.
Preserve the two-step segment cap and checkpoint limit in `./executor-coordinator.md` § *Bindings*.
End a segment at its first selected step. Complete that step's tester intake before launching its dependent successor.
In a parallel chain, apply the tester reservations in `./implement-task-edges.md` § *Automatic parallel batch* before launch and before assigning later discoveries. Require a reservation before any test or fixture write, including a requested outside edit.
Launch the selected tester after step intake without waiting for other chains. Use the chain's worktree for launch, baseline and surface check, or the integrated tree on fallback or relaunch. Include assigned tests and fixtures in the chain's surface for merge gates 1 and 2. The chain's next segment waits for that tester's intake.
Retain each tester check and its inputs at proof time for the final merged tree under `./parallel-batch.md`. Include assertions outside the step's criterion. Retarget only the execution root, preserving the independent cases, original assertions, and passing conditions.
For tester launch and re-proof at either root, require all immediate outcome checks. Leave deferred heavy commands with the coordinator under `./parallel-batch.md`. If a worktree pass needs a deferred result, take the serial route in `./implement-task-edges.md` § *Automatic parallel batch*.
Leave a selected step unchecked when independent testing is unavailable. The checkpoint pause in `./implement-task-edges.md` § *An open criterion leg* does not apply to selected testing.
An unavailable selected pass takes the consumer's Blocked behavior when it cannot finish this run.
Keep the existing step-by-step pause and health cadence. Complete selected testing before the pause, checkpoint, or natural-batch boundary.
Record accepted tester evidence in the [step's evidence entry](./task-history.md). Include proof owners and the locations of initial-case and red/green evidence. List unresolved capabilities in the [result](./task-result.md#record-keys) under Open findings, or under In review while the plan is in-review.

## Finding-fix binding

For engineering `fix-findings` work, assess each settled Auto or picked fix under § *Coordinator selection*, whether the user or the run picked it.
Count a finding in logic that an earlier fix round changed as a concrete risk there, because that round's own list of cases missed it.
Resolve test and fixture paths through that skill's existing Auto/Ask and chosen-option boundaries before launching a tester.
Its established decisions name the findings the run will not fix, with the anchors from the fix packet (`./executor-coordinator.md` § *Bindings*).
A selected pass authorizes no excluded finding, new fix option, or outside-surface test edit.
Run the pass after the fix's immediate outcome proof. For a parallel batch, wait for incorporation and worktree cleanup first.

Require § *Coordinator intake* for tester returns and `./executor-coordinator.md` § *Write-mode routing* for executor corrections.
Apply `fix-findings` § *Content baseline and immediate outcomes* → **Shared-tree intake** separately to each tester pass, recheck and correction.
Check tester writes against the authorized test and fixture paths. Attach edits to the owning fix only after this comparison passes.
On rejection, restore the affected fix or group under `fix-findings` § *Content baseline and immediate outcomes*.
When a test or correction depends on several fixes, retain their dependency group; do not assign shared bytes arbitrarily.
Keep initial cases and red evidence outside recoverable work products so excluding a fix cannot erase its diagnosis.

On a held expectation or unavailable selected pass, use the consumer's restore-on-hold path for the affected fix or group.
On a confirmed failure, obtain the correction within the chosen option, then recheck the retained test expectations.
If correction changes an impactful choice, use `./fix-findings-recovery.md` § *Approved decisions and changed evidence* before dependent writes.
Run recovery under `./fix-findings-recovery.md` § *Dependency-safe recovery* with tester additions and corrections included in their owning sets.
Remove excluded tests and corrections with their permission changes. Preserve unrelated and baseline user edits.
Independent survivors can continue under the existing fix consumer's rules after recovery settles.

Complete the final-integrated outcome sweep and existing concern-batch or coalesced health boundary before commit selection.
Only attributable surviving deltas enter that commit. Tester feedback grants no extra commit or source reply.
For a proven owning task, the coordinator's existing Task record phase retains accepted tester evidence and open gaps without another tester pass.
