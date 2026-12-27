# fix-findings: Recovery and Delegation Mechanics

Read the section for the case that arose. A `fix-findings` section citation refers to `skills/fix-findings/SKILL.md`.

A coalesced boundary group stands in for its members' concern batch throughout this file, except the final sweep, which each member runs (§ *Coalesced boundary*).

## Model-invoked proposal

Name every write the run will need, because a confirmed proposal grants only what it named (`./skill-conventions.md` § *The invocation gate*). In one question, give:

- The findings the run will fix, the Auto fixes it will apply unasked, its choice mode and the picks it will make.
- The executors it will launch for those fixes and for each option the Ask round settles, and selected tester delegation with its bounded test and fixture edits.
- A commit per concern batch, or one for the run under `-1`, subject to `fix-findings` § *Batch commits*. With separate batch commits, also name one conditional fix-forward edit and extra commit, with the repair bounds in § *Once-per-run suite failure*.
- The private file's location, visibility, creation, replacement with the report, retention and later cleanup (`./fix-findings-history.md`).
- For a proven task, its folder and the writes under `fix-findings` § *Task record*.

After confirmation, recheck which writes it named before each one.

## Coalesced boundary

Under `-1`, every concern batch joins one boundary group. Without `-1`, the batches that begin with batch commits off form one boundary group. Run one boundary after the last member's final outcome sweep over the union of members' retained change sets. Capture only the first member's baseline for recovery. Keep the change sets in processing order. Wherever `fix-findings` or this file names a concern batch's baseline, change sets, or boundary, a member reads its group's. Each member still runs its own final outcome sweep on the shared tree at that member's end. Recovery, restoration, attribution, and the Fixed condition span the group, and a member's finding takes the current batch's recovery control. Deferral keeps member identity: a deferred finding carries to the group's boundary under a batch's conditions and holds no later member's start. Under `-1`, apply `fix-findings` § *Batch commits* to the group as a single batch.

## Signing hand-over

Give the user only `commit`'s guarded block. When the hand-over comes before the run's last planned commit, first run each once-per-run suite that lacks a passing result on the approved index's bytes. A passing result on other bytes, such as a fix-forward's combined tree, does not count. Run it on a coordinator-managed scratch copy of that index, in staged bytes and Git modes. Give the block only when every suite passes; otherwise withhold it and report the failed suite.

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

When an executor returns a pending choice, or new evidence materially changes a consequential choice or exceeds the picked option's agreed boundaries, first restore the affected edits (`fix-findings` § *Content baseline and immediate outcomes*).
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
5. Commit the repair last against the combined tree's manifest, staging only its own change set. Follow `fix-findings` § *Batch commits* for both commits. In the repair's `commit` argument, mark it `fix-forward`, name the repaired SHA and failed suite, and state that no review raised it. Stop on drift or a blocked commit and report any outstanding repair.

## Delegation mechanics

Launch an **executor** through the selected route in `./executor-routing.md`, under `./executor-coordinator.md` § *Bindings*. Retain that selection for delegated recovery. Delegate each fix that `./write-mode-posture.md` places with an executor.

Supply every `./executor-contract.md` § *Launch packet* item plus the binding's **Packet** item and its edit surface from `./executor-contract.md` § *Consumers*. The executor receives this packet without session history.

Apply `./executor-coordinator.md` § *Write-mode routing* to every executor report. Reject failed criteria and scope escapes. Re-prove immediate outcomes when intake requires it. Before recording any delta, including retries and inline work, require `fix-findings` § *Content baseline and immediate outcomes* → **Shared-tree intake**. The coordinator performs final-integrated checks and health.

**Parallel batches:** apply `./parallel-batch.md` § *Coordinator-side parallel batch*. Surfaces come from the chosen options' stated blast radii and must be pairwise disjoint. Follow the skill's dependency-respecting processing order for incorporation. Keep the shared tree frozen while executors run. Capture each worktree's permissions before launch. At gate 1, check permission changes alongside content and presence against the declared surface. Fail gate 2 verification if the incorporated permission changes differ from the worktree's.

After gate 3 or serial fallback intake, append only the accepted delta, from gate 4 or that intake, and its dependencies to the concern batch's recovery ledger. Carry pending heavy checks through cleanup under `./parallel-batch.md`. A deferred failure takes § *Dependency-safe recovery* as a failed final-integrated outcome. No parallel batch adds a health pass.

**Fallbacks:**

- An unavailable, hung, surface-escaping, or conflicting parallel-batch executor loses its worktree. Apply gate 2 of `./parallel-batch.md` § *Coordinator-side parallel batch* before serial fallback on the integrated tree.
- A serial delegate's immediate failure restores the pre-fix capture within the skill's attribution bound. Apply **Retry order** in `./executor-coordinator.md` § *Bindings* before any inline retry. If abandoning the failed fix, bucket it Fix failed and continue independently.
- A merge-position outcome failure restores the exact pre-incorporation capture and buckets the finding Fix failed. It receives no ledger entry.
- Later final-outcome or health failures use the immutable concern-batch baseline and ordered ledger above.

Remove executor worktrees before recovery. Continue only after removing failed fixes and implicated groups from the shared tree.

## Lapsed live checks

When a landed fix meets the lapse condition for live checks, even before anything is deployed (`../engineering/acceptance-gate.md` § *Resolve live targets*), move each lapsed check out of Live verification. While the plan is in-review, tag each goal whose passed live checks have all lapsed `pending live` in Acceptance. Give each such goal local evidence on the fixed code, or the reason there is none (that file's § *Live evidence per goal*). Do the same for each goal already `pending live` that a fix this run retained affects, even uncommitted. Otherwise a goal the fix broke could keep waiting. A local failure makes the goal `unmet` and takes `./task-progress.md` § *Downward repairs*. While the plan is in-review, also tag any other external goal `pending external` when any fix this run retained, even uncommitted or never deployed, alters what its sign-off or confirmation covered (`./acceptance-criteria.md` § *Externally-verified goals — the `(external)` marker*). On any other Status, keep each goal's accepted verdict in Acceptance. Put each affected check and goal in In review while the plan is in-review, or in Open findings for any other Status. Name the target, earlier revision, owner and next check on the new revision. Preserve the plan Status and a done plan's Completed line on these grounds alone. A fix that does neither creates no pending item here, because the earlier checks and confirmations still cover what is delivered.

## Closing answers under `-a`

Append each choice the user settles in the `-a` closing dialog to choice history. Keep a grouped `Pre-existing` answer as one pick covering all affected findings. Reconcile each outcome under `fix-findings` § *Task record*. In the Handoff's **Know**, add the user's **Picked** details and update any invalidated picks they replace. Explicitly replace each affected finding's earlier **Awaiting decision** outcome.

- Report skips, deferrals, rejections, and `Pre-existing` exclusions under **Decided**.
- Report selected fixes, approved expansions, and newly included findings as **Untouched** (`not attempted`). Keep each finding open with the user's choice and name the follow-up `/fix-findings` for that finding and choice. Inclusion alone picks no fix.
