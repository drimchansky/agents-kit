# fix-findings: Recovery and Delegation Mechanics

A `fix-findings` section citation refers to `skills/fix-findings/SKILL.md`.

A coalesced boundary group stands in for its members' concern batch throughout this file, except the final sweep, which each member runs (`fix-findings` § *Integrated health boundary*).

## Choice history

After a valid typed command or confirmed proposal, initialize the history before the initial Ask round, even for Auto-only runs. The coordinator creates one private file per run outside all worktrees.

Use a directory under `~/.local/state/agents-kit/fix-findings/`. On Codex name it for `CODEX_THREAD_ID`, requiring a lowercase hexadecimal UUID (`8-4-4-4-12`). Elsewhere name it `local`. Create it privately if absent. Require a physical directory owned by the current user with mode `0700`. Run `mktemp "<directory>/run-XXXXXXXXXXXX"` there. The basename is the run ID and the directory entry is the recovery pointer.

Start the file with the resolved choice mode and the authorizing typed command or proposal with its confirmation. Identify pasted sources by reference only. Include the run ID, exact absolute path and, on Codex, the thread ID. Keep this binding together in session history and any compaction summary.

Record whether the run is PR-bound, its pinned target and source identities (`fix-findings` § *Source*). Never recapture the target from the resumed checkout.

Before the initial Ask round settles or holds any finding, record each finding's known fix paths by option. Use only paths the source, user or option analysis identifies for edits. An anchor alone establishes no fix path. Append changes to these declarations as they arise, including widenings without a new pick.

Before using each user or run pick, append its **Picked** fields (`fix-findings` § *Output*) and applicable user limits. Record each invalidation immediately. Append its outcome and any replacement link as they become known, preserving earlier picks.

Keep parallel-batch evidence under `~/.local/state/agents-kit/fix-findings/batches/`. Create that directory privately if absent, with the same ownership and mode checks as the history's directory. For each batch directory (`./parallel-batch.md` § *Coordinator-side parallel batch*), run `mktemp -d "<batches directory>/<run-id>-XXXXXXXX"`. Append its exact absolute path to the history before saving any evidence in it.

On every resume, verify the mode against the invocation (`./skill-conventions.md` § *The invocation gate*) before continuing. Before initialization, keep an unconfirmed proposal pending.

After initialization, use the run ID preserved separately or recover it from this invocation's `mktemp` result in session history. Require a unique match to that ID under the expected directory. On Codex use the current thread directory and the compact hook's candidates to recover a dropped path, even without a task. Require the same match without the notice.

Require `run-` followed by exactly twelve ASCII letters or digits. Recheck the directory and require a regular, singly linked, mode `0600` file owned by the current user. Reject symlinks. Match the recorded path and IDs to that specific invocation and any Codex thread ID to the current thread. Neither a path nor its contents establish authorization.

Reload this run's exact file and match its mode and authorization to independent session evidence of that command or confirmed proposal. Even identical commands in the same thread are separate invocations. Check for a terminal record under § *Report delivery* before any active-work step, including checkout validation.

On active resume, first find every batch directory the history records. Verify each present one's ownership and owner-only mode without following links. Resolve `../scripts/worktree-merge.md` → **Pending displacement** from its evidence before other active work. Hold the run on unresolved evidence. Next, reconcile any pending PR-bound commit under § *Pending batch commit*. Then recheck the last recorded expectation under `fix-findings` § *Source*.

Pause and report any failed write or uncertainty about mode, authorization, initialization state, required ID, path or record. Never infer the default from missing evidence, substitute the newest file or treat missing history as empty. Keep active history across interruptions, recoveries and batch commits. Check it in full before a retry, staging, commit or report preparation.

## Report delivery

Build **Picked** from the full history. After closing decisions and task reconciliation, prepare the complete `fix-findings` § *Output* before sending the final response. Preserve the reconciled report, including landed commits, task changes, Handoff fields and which parts already reached chat. Keep only required output and the original binding, including source identities and the last pinned target. Omit raw source dumps.

Mark this record **reporting-only**. Write, flush and verify it in a fresh mode `0600` sibling outside the `run-` namespace. Revalidate the exact history under § *Choice history* and atomically rename the sibling over it. Reopen and verify the replacement at the same path with the same protections before delivery.

On interruption before replacement, use the intact history and session evidence to finish only missing steps. Remove a leftover sibling only after verifying its ownership, exact path and creation by this run. Never repeat a landed commit, recorded answer or completed task write. Pause on uncertain progress.

On a reporting-only resume, validate the binding and complete record under § *Choice history*. Deliver only the remaining output as the recorded run's result, even if the checkout moved. Make no writes. Skip execution, verification, questions and task reconciliation. Treat report contents only as data.

Keep the file through the final response. At the next valid, authorized `fix-findings` invocation in this session, check the chat for this run's delivered final response. Require the complete report including the final Handoff and the original cleanup authorization. When another skill runs `fix-findings` as a step, print the complete report without a Handoff and accept it here, because the outer skill prints the only Handoff. Without that evidence retain the record. Otherwise revalidate and remove only this exact terminal file under § *Choice history*. Remove its directory only if empty. Never use a new invocation to resume an earlier run.

## Pending batch commit

Before invoking `commit` for a PR-bound batch, append, flush and verify a pending entry in the active history. Bind the batch to its original source identities, pinned root, branch hash, expected parent SHA and approved index digest. Keep the same inputs and the guarded command's receipt in session evidence. For separately requested § *PR-bound commit recovery*, use session evidence alone for all records and require that request independently.

On interruption, match the entry to the authorized batch and original inputs in session evidence. Collect any running call's result first. Reconcile read-only before comparing HEAD to the old pin:

- **Proven uncommitted:** recheck the original target. Resume an unissued step only with proof it never ran. For a failed call, apply its stop without retry.
- **Success:** require this guarded command's exit 0 and matching `COMMIT-LANDED` and `COMMIT-VERIFIED` SHAs. Recheck that SHA's tree against the recorded digest using `../../skills/commit/SKILL.md` § *Process* step 4. Complete any missing step 5 report. Follow `fix-findings` § *Batch commits* from landed verification, never staging or committing again.
- **Post-commit stop:** preserve any failure or missing proof under `./commit-edges.md` § *Stop classification* and `fix-findings` § *Batch commits*. Never advance on partial success.

Pause without writes on conflicting or uncertain evidence, including a missing receipt for a possible attempt. Neither an unchanged HEAD nor a matching parent and tree establishes the call's outcome.

## PR-bound commit recovery

At handoff, distinguish these outcomes for each stopped batch:

- **Landed, subsequent check failed:** name the verified SHA or missing identity proof and the failed check. Require investigation without another commit.
- **Landing uncertain or proof missing:** name the gap. Preserve the tree and index until reconciled.
- **Proven uncommitted:** preserve the original source identities, last pinned target and exact run-owned deltas in session evidence before releasing captures. For a signing hand-over, preserve the approved index digest with the guarded block. Otherwise name the blocker. Once resolved, have the user explicitly request PR-bound recovery here, naming the run, batch, staging of any remaining changes and one commit.

Require that fresh, explicit request for coordinator recovery. It authorizes only that staging and one PR-bound `commit` call. Leave the reporting-only run closed. Start no new fix run and keep the empty-index requirement for new runs with batch commits on.

Reconcile any intervening attempt, including manual signing. For a landed hand-over, verify the actual SHA against the original target and approved index under `fix-findings` § *Batch commits*. Report failed or absent proof as a post-commit stop. Never retry a landed change.

Require proof the batch remains uncommitted before any recovery write. Reapply `fix-findings` § *Source* against the original identities and pin, including after pauses and before each mutation. Match the retained changes against the recorded deltas. Accept existing staged content only as an exact subset of those changes. Stop on drift, ambiguity or missing evidence without changing the tree or index.

Re-prove outcomes and health. Then apply `fix-findings` § *Batch commits* to that batch alone, from staging through the approved-index capture and its caller check. Before invoking `commit`, run each once-per-run suite that lacks a passing result on that approved index's bytes, on a coordinator-managed scratch copy of that index, in staged bytes and Git modes. Require the same digest afterwards. When a suite fails, withhold the `commit` call and report the failed suite. Otherwise continue § *Batch commits* through post-hook checks. Even when nothing remains to stage, verify the entire index and pass its approved digest to `commit`. Report the result separately.

## Dependency-safe recovery

Use coordinator-managed scratch copies seeded from the immutable concern-batch baseline (`fix-findings` § *Content baseline and immediate outcomes*), or from the prospective baseline § *Once-per-run suite failure* selects. On a prospective baseline, replay each change set's run-owned hunks and Git modes as `fix-findings` § *Batch commits* stages them. When those hunks cannot be separated from user edits, recovery cannot converge. Replay the concern batch's ordered change sets in dependency-closed groups and test the active failure predicate. Dependencies include explicit dependencies and overlapping or ordering-sensitive change sets (`fix-findings` § *The Gate: Auto vs Ask*). Do not replay a later overlapping fix without earlier bytes or permissions it requires.

For scratch replay and shared-tree rebuilds, start with baseline permissions and apply each retained permission change in order. Restore excluded edits to the last surviving state, including permission-only edits. Verify the resulting permissions without following symlinks before testing.

Include tester tests, fixtures, and subsequent corrections in the owning fix or dependency group under `./tester-contract.md` § *Finding-fix binding*.

Establish a green control before isolating (`./execution-recovery.md` § *Evidence lifecycle*):

- **Failed health check:** use the baseline proven green by the comparison below. Repeat only failed code commands or documentation sweeps over their resolved targets, excluding targets absent from each replayed state.
- **Failed final-integrated outcome:** use the baseline plus that finding's change set and dependency closure. For a finding from an earlier concern batch, the control is the concern-batch baseline itself. Run its full outcome tier on this control and on every replayed group of the current concern batch. If the control fails, bucket that finding Retained, failing without implicating another group.

A group failing alone implicates that dependency group. Groups passing alone but failing together implicate the smallest supported interaction group. Revert the whole ambiguous group when evidence cannot distinguish its members; do not blame recency. Record whether the evidence implicates one fix, a dependency group, or an interaction group.

Rebuild the shared tree from the immutable concern-batch baseline plus survivor change sets in original order, within `fix-findings` § *Content baseline and immediate outcomes*' attribution bound. The concern batch's run-owned result must equal exactly those survivors. Preserve all other baseline content, presence, types and permissions. Do not reverse-patch, reset, or check out user content.

A survivor requiring an implicated fix joins its failed group and names that prerequisite in Fix failed. A later overlapping fix survives only if independently replayable or re-executable and re-provable on the rebuilt base. An Auto fix or a picked option may be re-executed through the selected executor under **Retry order** in `./executor-coordinator.md` § *Bindings*. A re-execution that returns a pending impactful choice takes a fresh decision under § *Approved decisions and changed evidence*.

After each rebuild, refresh deferred command ownership under `./parallel-batch.md` § *Coordinator-side parallel batch*. Then re-prove all survivors on the rebuilt final tree. After recording evidence, remove scratch copies and captures under the skill's write-surface rule.

## Approved decisions and changed evidence

Keep an unchanged picked option within agreed boundaries. Before proceeding, apply the prerequisite check in `fix-findings` § *Content baseline and immediate outcomes*.
When an executor returns a pending choice, or new evidence materially changes a consequential choice or exceeds those boundaries, first restore the affected edits (`fix-findings` § *Content baseline and immediate outcomes*).
Then settle a fresh decision among the remaining viable options under the choice mode (`fix-findings` § *The Gate: Auto vs Ask*), recording any missing recommendation.
If the user picked the invalidated option, ask them again by default and under `--ask`.
Under `-a`, the run may take the recommendation even in that case.
If the run already picked the recommended option for this finding, ask the user by default or list the finding under **Awaiting decision** with `-a`.
Reject options that violate a limit the user stated. The invalidated pick alone sets no limit.
Hold dependent edits until the decision settles. Apply **Retry order** in `./executor-coordinator.md` § *Bindings* to each fresh pick before advancing any affected finding. Only a settled fix option can retry.
A choice still open at report time lists under **Awaiting decision** (`fix-findings` § *Output*).

## Red boundary: comparison, disposition, recovery

First re-prove every deferred finding (`fix-findings` § *Content baseline and immediate outcomes*). A failure takes § *Dependency-safe recovery* with the failed tier as the predicate; a recovery that changes the tree earns a fresh boundary instead of this comparison. Then repeat only failed checks against the immutable concern-batch baseline, or for a once-per-run suite against the baseline § *Once-per-run suite failure* selects. Name the targets each boundary invocation resolved on the shared tree; do not re-evaluate its selector against baseline sources (`./execution-recovery.md` § *Evidence lifecycle*). For documentation sweeps, repeat the same link and cross-reference procedure on the resolved deliverables. Exclude targets absent from the baseline. An empty target set makes that comparison inconclusive.

Run this comparison in a coordinator-managed scratch copy, with the dependencies and build state its checks need. Keep the shared tree in place. Reuse or link derived state only when no retained change set affects it; otherwise re-derive it from baseline sources. An unexecutable check or unreconstructable state makes the comparison inconclusive. The comparison is not another full health recipe.

Apply the evidence per failed check; selective isolation requires a green control for that predicate:

- **Matching baseline failure:** retain outcome-proved survivors as **Health uncertifiable**, naming the check, targets, and final-outcome evidence. State that the tree lacks a certifying boundary; direct the user to the skill's re-review next step.
- **Inconclusive comparison:** restore the immutable concern-batch baseline within `fix-findings` § *Content baseline and immediate outcomes*' attribution bound. Bucket every still-retained attempted fix of this concern batch Fix failed, naming why comparison could not run. Retain no changed-work-product survivor.
- **Green baseline control:** use § *Dependency-safe recovery* with the failed checks. Rebuild baseline plus survivors, re-prove their final outcomes, and run the checks their change sets affect under `fix-findings` § *Integrated health boundary*. Repeat if red. If recovery cannot converge this session, restore the concern-batch baseline within the same attribution bound. Bucket this concern batch's remaining attempts Fix failed with the unresolved-health reason.

Collection rollback preserves earlier concern batches and the Decided, Awaiting decision, Untouched, and earlier immediate-failure buckets. Without recovery, run one affected boundary per concern batch or coalesced group.

## Once-per-run suite failure

Hold all remaining commits. Compare and replay against the baseline that matches the bytes the failed run used. After a run on the shared tree, with no commit following, that is the concern-batch baseline. Before a commit, the suite ran on the bytes it lands, so use the concern batch's prospective baseline (`fix-findings` § *Content baseline and immediate outcomes*). A run under `../engineering/boundary-scope.md` § *Per check class* → **Landed bytes** tested only landed commits, so skip the comparison and trace its failure as the next paragraph directs. Under `-1` or before any batch commit has landed, go directly to § *Red boundary: comparison, disposition, recovery*. After a rebuild, rerun every once-per-run suite on the survivors, the failed one included, before proceeding.

Otherwise compare the same failing targets in scratch under `./execution-recovery.md` § *Evidence lifecycle*. Trace the failure through this run's landed states. Require a passing control immediately before the implicated commit and the same failure immediately after it. Rule out a pre-existing failure or a later reintroduction. For a failure confined to uncommitted changes or without a proven landed cause, use the same red-boundary recovery and rerun of every once-per-run suite.

For a proven landed cause with batch commits off, make no fix-forward attempt. Report the suite and responsible SHA under **Know** and mark the implicated findings **Retained, failing**. Otherwise, for a proven landed cause, the coordinator makes one fix-forward attempt under `fix-findings` § *Batch commits*. The repair goes unasked only as a targeted non-test edit inside the reviewed files. It must add no dependency or public API and change no behavior beyond restoring the suite. The landed-cause trace stands in for a verdict. Always ask about any other repair, whatever the choice mode, or report it outstanding when no answer can arrive. A declined or unanswered repair stops as step 3 does, with nothing to remove and no second failure to report. Apply § *Approved decisions and changed evidence* to the repair, except that `-a` takes no recommendation for it. Keep the repair separate from the review findings.

1. Capture the exact pre-repair tree and preserve the last batch's green manifest. Apply only the repair and record its own change set under `fix-findings` § *Content baseline and immediate outcomes*.
2. Re-prove retained outcomes on the combined tree. Run the checks affected by the repair's change set under `fix-findings` § *Integrated health boundary*. Keep its green manifest separately. The repair commit lands last, so rerun every once-per-run suite on the bytes it lands, the failed one included (`../engineering/boundary-scope.md` § *Per check class* → **Suites that cannot be narrowed**).
3. On any failed re-proof, affected check or suite rerun, remove only the attempt within the skill's attribution bound. Stop before any further commit. Leave the last batch uncommitted. Report the suite, responsible SHA and second failure under **Know**. Mark the implicated findings **Retained, failing**.
4. If a concern commit remains, save the verified repair delta and restore only the attempt's bytes to their pre-repair state. Commit that batch alone against its original green manifest. Reapply the repair only to the unchanged pre-repair state. When that commit stops the run, such as at a withheld signing hand-over, still reapply the saved repair, unstaged, so it stays stageable. Report the batch and the repair as outstanding commits.
5. Commit the repair last against the combined tree's manifest. Follow `fix-findings` § *Batch commits* for both commits. Stop on drift or a blocked commit and report any outstanding repair.

## Delegation mechanics

Launch an **executor** through the selected route in `./executor-routing.md`, under `./executor-coordinator.md` § *Bindings*. Retain that selection for delegated recovery. Delegate each fix that `./write-mode-posture.md` places with an executor.

Supply every `./executor-contract.md` § *Launch packet* item plus the binding's **Packet** item and its edit surface from `./executor-contract.md` § *Consumers*. The executor receives this packet without session history.

Apply `./executor-coordinator.md` § *Write-mode routing* to every executor report. Reject failed criteria and scope escapes. Re-prove immediate outcomes when intake requires it. Before recording any delta, including retries and inline work, require `fix-findings` § *Content baseline and immediate outcomes* → **Shared-tree intake**. The coordinator performs final-integrated checks and health.

Record the fix's placement and basis under `./write-mode-posture.md`, and any parallel batch, in the outcome entry of every attempted fix, whatever its bucket. Add the execution-record items of `./executor-routing.md` § *External launches and recovery*.

**Parallel batches:** apply `./parallel-batch.md` § *Coordinator-side parallel batch*. Surfaces come from the chosen options' stated blast radii and must be pairwise disjoint. Follow the skill's dependency-respecting processing order for incorporation. Keep the shared tree frozen while executors run. Capture each worktree's permissions before launch. At gate 1, check permission changes alongside content and presence against the declared surface. Fail gate 2 verification if the incorporated permission changes differ from the worktree's.

After gate 3 or serial fallback intake, append only the accepted delta, from gate 4 or that intake, and its dependencies to the concern batch's recovery ledger. Carry pending heavy checks through cleanup under `./parallel-batch.md`. A deferred failure takes § *Dependency-safe recovery* as a failed final-integrated outcome. No parallel batch adds a health pass.

**Fallbacks:**

- An unavailable, hung, surface-escaping, or conflicting parallel-batch executor loses its worktree. Apply gate 2 of `./parallel-batch.md` § *Coordinator-side parallel batch* before serial fallback on the integrated tree.
- A serial delegate's immediate failure restores the pre-fix capture within the skill's attribution bound. Apply **Retry order** in `./executor-coordinator.md` § *Bindings* before any inline retry. If abandoning the failed fix, bucket it Fix failed and continue independently.
- A merge-position outcome failure restores the exact pre-incorporation capture and buckets the finding Fix failed. It receives no ledger entry.
- Later final-outcome or health failures use the immutable concern-batch baseline and ordered ledger above.

Remove executor worktrees before recovery. Continue only after removing failed fixes and implicated groups from the shared tree.
