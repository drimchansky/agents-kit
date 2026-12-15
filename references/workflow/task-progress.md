# Task progress

Apply this gate whenever a task run changes a step checkbox, goal verdict, or plan Status. Use evidence verified in that run. A finding, discussion, prior result entry, or commit record can nominate a check. Each still needs current verification. Apply [Task writes](./task-writes.md) for authorization and [Task result](./task-result.md) for records.

## Step checkboxes

Check a step after its authored Verify and the domain's per-unit checks pass under [the execution loop](./execution-loop.md#two-verification-tiers). Write its result section, append its evidence entry, and link the checkbox to that section. A passing step can be checked whether its work is committed or uncommitted. Handle the recorded SHA separately from the checkbox under [Checkpoint and final commits](./task-delivery.md#checkpoint-and-final-commits). A verification-only update can retain or remove the step's Commit line. It cannot assign a new SHA. If a required check remains open, keep the box unchecked and name the gap and owner.

## Group evidence for progress

Before proving a step, goal, live outcome or Status advance, including final health, reread its governing group rules. Apply [Shared group context](./task-store.md#shared-group-context-optional) → **Group dependencies** even for verification alone. Scan task sources and active waits, including acceptance waits without a pending step. Independently scan every inherited group for the affected steps, including `Required by:` without a task citation. Hold dependent checks and advances until each needed part is settled.

For each check, capture the task identity, selected root, affected step numbers and intended work. Retain the sources scanned, including confirmed absences, and the dependencies found. Keep each group path, whole question id or decision, required part, exact rule and date. Include each required record's identity and contents. Record an empty scan explicitly as `"rules":[]` with its sources. Run checks outside write locks.

For execution, run the same discovery immediately before launch. Retain those inputs separately for each step with its number and intended work. At intake, repeat discovery and compare as below before accepting the outcome, including inline outcomes. For parallel work, also apply [implement-task's locked incorporation and recovery](./implement-task-edges.md#automatic-parallel-batch). A later proof against a new rule cannot validate the original launch.

For each retained outcome, read its [Group evidence](./task-result.md#group-evidence) directly from `result.md`. Require exactly one entry per required key and match its outcome to the current claim. Treat missing, malformed, incomplete, ambiguous or mismatched inputs as unproved, including on older results. Never reconstruct inputs from history or current rules. A match cannot replace any required fresh check.

Before recording any outcome, checking a step or advancing Status, repeat discovery from disk under the [group write lock](./task-store.md#group-write-lock). Even after an empty scan, lock the task's [group folder](./task-siblings.md) and every eligible directory under **Read root-to-task**. Include directories without a group file and all cited and governing groups in the same set. Repeat after final health for the transition to in-review or done. Cover every outcome supporting that transition, including earlier verdicts on resume.

Compare the live task identity, selected root, affected steps, dependency sources and full set of rules and values with the original check inputs. For launched work, also require a match with its original launch inputs. Check proposed dependency or rule changes against those same inputs. Rebuilding a draft never resets them.

Recheck retained outcomes and entries against disk under the same locks. Save each new proof's original inputs with its outcome in one result rewrite. Replace superseded entries and drop those for withdrawn or invalidated proofs. Preserve unaffected entries. Verify the rewrite before advancing the plan or releasing the locks.

On changed or unproved inputs, withhold the dependent write and release any locks. A current lookup alone cannot establish what an earlier check used. Discard only the affected outcome.

- For a stale or unproved launch, relaunch or start fresh verification without relying on its report. Independently verify retained work against settled rules and repeat the full unit outcome tier.
- Otherwise rerun only affected checks against settled inputs.

Repeat the comparison for the new proof. If verification cannot proceed, report the gap and preserve outstanding waits. Retain Status unless the execution workflow requires a blocker or a verified failure requires repair.

## Goal verdicts

Re-read the goal and prove its current outcome under [the acceptance discipline](./execution-acceptance.md). For irreproducible or externally confirmed outcomes, check the best available proxy against [the goal criteria](./acceptance-criteria.md). A semantic goal rewrite waits for a subsequent run to verify it. A verified result replaces the verdict for that goal in Acceptance. Pending external requires an explicit external marker and names the awaited proof and verifier. Keep the accepted verdict when a marker-only edit preserves the goal's meaning and evidence. Record a supported regression as unmet.

## Plan status

Enter executing from to-do only on the execution skill's authorized start or current evidence of work, with a result linked from the plan. When evidence clears a blocker, resume through implement-task's blocked continuation. A cleared source citation alone supplies no permission to resume execution.

When verified advances leave no implementation step open, run the acceptance gate before raising Status. When the run cannot perform the full gate, retain Status and put `/implement-task` in Current state's Next. An explicitly open downstream verification leg stays visible until its owner provides proof.

Before entering done or in-review, freshly pass integrated health in the resolved domain, even when the work product did not change. For in-review → done, use [the verification source after delivery](./task-delivery-edges.md#verification-source-after-delivery). Check the intended delivered revision for affected deployable engineering work. Check the current work product for documentation and supported local-only engineering work. Missing delivered-source proof stays pending and names the owner and next action. A check that runs and fails requires repair.

Apply [the engineering live gate](../engineering/acceptance-gate.md) independently of goal markers and scope. Enter in-review only when local implementation and agent-verifiable goals are satisfied and downstream checks remain. Keep each pending external goal or engineering check in In review. Enter done only after all required goals and checks are met, with explicitly acknowledged caveats or deferrals and supported not-applicable live checks as allowed by the acceptance gate. Write Acceptance, applicable Live verification, and Completed together, removing the active wait on exit and the Settled choices section. A factual delivery refresh alone leaves a completed plan's accepted scope intact.

## Downward repairs

Apply the [result format check](./task-layout.md#result-format-before-writing) before treating an absent record or unresolved checkbox link as evidence for a downward repair.

Clear a checkbox when evidence shows its work is gone or the checked claim lacks its required record. Remove its result link. Preserve the step number and What and Verify text. Keep any historical evidence without presenting it as a current pass.

- `done → executing` when a verified outcome regresses or required Acceptance is absent. Remove Completed. Keep still-supported step checkboxes.
- `in-review → executing` when a verified implementation outcome or applicable live check fails. Clear the active In review section and record the failure with its owner. In that write, move In review's open step checks and rewritten goals awaiting verification to Open findings under [the In review key](./task-result.md#record-keys).
- `executing → to-do` when the result is absent and the run finds no evidence of work. Restore the unstarted Result header. When verified work warrants a missing result, create and link its header and Current state, then record supported outcomes. Apply this rule after weakening a done plan missing its result.
- If a blocked or in-review plan lacks a result, flag the missing companion for implement-task. Derive a valid status from the weakest supported claim when the status is unknown. Record the old wording and evidence. Never invent acceptance, a blocker cause, or a pending goal.

A repair confers no execution permission and never assigns skipped, blocked, or in-review. Apply [the lifecycle](./task-lifecycle.md) for an execution blocker or user-directed abandonment. Revive skipped only with the user's explicit confirmation. After repairs, refresh Current state from the resulting plan and report what changed.
