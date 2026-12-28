---
name: fix-findings
description: Use when asked to fix code or doc findings from a session review, PR comments, or a pasted or saved list. Auto-applies eligible fixes and settles technical choices. By default, takes recommended Ask fixes only within reviewed files and only when session verification confirmed the finding on the reviewed object. Asks about the rest. -a takes every recommendation. --ask asks for every Ask choice. Updates an owning session task. Can commit retained fixes once per concern batch, plus any fix-forward, or once per run under -1 if all commit gates pass. Never pushes or replies to sources.
argument-hint: '[source] [-e [native|codex|claude] [model] [effort] (e.g. -e opus xhigh)] [-1 (one health boundary and at most one commit for the whole run)] [--ask (you pick every Ask option) | -a (take every recommendation)]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. Apply `./references/engineering/rules.md` to code fixes and `./references/documentation/rules.md` to documentation fixes. Apply both to a mixed fix.

**Model invocation:** requires a confirmed proposal (`./references/workflow/skill-conventions.md` § *The invocation gate*).

On every host, even without a task, follow `./references/workflow/fix-findings-history.md` § *Choice history* before the initial Ask round and on resume. Its § *Report delivery* covers cleanup and reporting-only resumes.

Each authorized run writes private choice history and any parallel-batch merge evidence under `~/.local/state/agents-kit/fix-findings/`. On Codex the compact hook can see the history path.

Apply selected code and documentation findings and report the rest untouched. Consume a verify composite's root cause and ordered fix options without repeating its investigation.

Edit selected working-tree work products, plus the one conditional fix-forward repair under § *Batch commits*. Stage and commit fixes under that section. Apply each fix inline or through a delegated write-mode executor (§ *Execution strategy: delegation by judgment*).

Selected engineering fixes also authorize independent tester passes under `./references/workflow/tester-contract.md` § *Finding-fix binding*.

Make no other Git mutation, findings-report edit, source reply, thread resolution, push, or live-page write, except these transient coordinator-managed Git worktrees:

- Executor worktrees for parallel batches (`./references/workflow/parallel-batch.md` § *Coordinator-side parallel batch*). <!-- cold -->
- The detached comparison worktree for engineering diagnostics (`./references/workflow/executor-coordinator.md` § *Write-mode routing* → **Engineering diagnostics**).
- The Prove-It throwaway worktree (`./references/engineering/verification.md` § *Stop-the-Line (when either tier fails)*).

## Flags

- `-e [native|codex|claude] [model] [effort]`: engine, model, and effort for delegated fixes, one to three words in any order, such as `-e opus xhigh` (`./references/workflow/executor-routing.md` § *Selection*).
- `-1`: one health boundary over all batches' affected checks (§ *Integrated health boundary*) and at most one commit for the run (§ *Batch commits*).
- `--ask` or `-a`: the choice mode (§ *The Gate: Auto vs Ask*).

Given both `--ask` and `-a`, stop before any write, delegation, or Git change. `-1`, `--ask`, and `-a` each count only as a standalone token among the trailing flags, outside quoted, code, or pasted text; any other occurrence is request text.

## Source

Resolve findings in this order (`../triage-findings/SKILL.md` § *Sources*):

1. Use the explicit argument: PR number or URL, existing file, pasted text, or a session pointer. A named subset selects matching entries from the latest session findings.
2. Otherwise use the latest session findings. Select Confirmed and Unverified entries from a verify composite's **Batches**, read per `./references/workflow/verify-pipeline.md` § *Reading Batches downstream*; select all actionable entries from a plain code or documentation review or triage batch.
3. With no findings, name the accepted source forms and stop. Do not infer the current branch's PR.

Keep the source's concern batches and their order (`../triage-findings/SKILL.md` § *Batch*, or a verify composite's **Batches**). An unbatched source is one concern batch.

Classify each chosen fix by the work products it changes, not its finding anchor. Source-comment wording needs documentation checks for the claim and engineering checks for the changed code file. Keep external-page fixes Untouched. Generate no findings and assign no new severities or verdicts. Preserve each finding's wording, severity, `Pre-existing` label, anchor, and root cause as supplied.

From `/review-docs`, take actionable Stale, Missing context, Misleading, Gaps, and Quality entries (`../review-docs/SKILL.md` § *Findings Output*). Its Accurate and Confirmed sections require no fix; Questions need an answer before an edit.

For a PR number or URL, use `../triage-findings/SKILL.md` § *Fetch*, including its incomplete-fetch reporting and unavailable-tool stop.

Trace plain and verified triage entries to all original sources, including merged entries and earlier triages. Stop if a source mapping or required PR identity is missing or ambiguous. Before classification, apply **Check the PR-form reviewed head** in `./references/workflow/pr-lookup.md` to every PR-backed source.

**PR-bound runs.** If any source is PR-backed, pin the shared checkout across those checks. Record its absolute top level, HEAD SHA and full branch ref hash using `../commit/SKILL.md` § *Process* step 4 (`h=` through `b=`). Require the same values before and after the checks. Keep each source's repository, head branch and reviewed or fetched SHA with this target.

During active work, recheck that target and each PR source's local checkout requirements after every pause or resume, before delegation, and immediately before each shared-tree edit, staging operation or commit invocation, including incorporation, restoration and recovery. Reconcile a pending commit first under `./references/workflow/fix-findings-history.md` § *Pending batch commit*. Include this guard in shared-tree executor and tester packets. On drift or missing evidence, stop without further writes, report the mismatch and preserve the tree and index.

Resolved threads and findings triaged outside **open** go to Untouched with their source bucket.

Check external PR, file, and pasted findings against the current work product. A mismatched location or quoted snippet goes to Untouched as `anchor moved`. A finding too vague for one specific change goes there as `not actionable`.

## Task ownership

Use the task already established in this session only when one of these proves ownership:

- The reviewed branch or PR matches the task's result Pointers.
- The review started on the task folder.
- The reviewed document is the task's deliverable or a path named in its plan.

Without proof, write no task file. With proof, read the plan Status and all settled decisions, including `goals.md` but not `Settled choices`, under `./references/workflow/task-layout.md` § *Reading a resolved folder* steps 4 and 5 before classification, without repairing identifiers. Omit task writes for a skipped task or an explicit read-only task request.

## The Gate: Auto vs Ask

Process concern batches in source order. Within a concern batch, process findings in dependency order, then severity order (critical, major, minor), or source order when severity is absent. A finding with a known prerequisite in a later concern batch joins that batch. Use that order for execution, executor packets, and merges.

Before execution, known dependencies are source- or user-declared dependencies and overlaps between chosen options' declared blast-radius surfaces. Infer no others. For fresh picks, changed surfaces and retries, also check findings without a chosen fix under **Retry order** in `./references/workflow/executor-coordinator.md` § *Bindings*. Apply the updated order to pending work, including returned worktrees and serial fallbacks. Recovery replay uses the recorded change sets instead.

Classify by verdict or bucket, ignoring any `verified inline (…)` mark, including earlier ones naming a `probe`. In every mode, a finding is **verified** only when its `Confirmed` verdict meets the evidence requirements under **Choice mode** → **Default**.

**Withdrawn and Inconclusive findings are never edited.** Put them in Untouched with their verdict. Apply a fix without asking only when it meets an Auto tier or the run picks it under **Choice mode** below:

- **Auto, verified:** a verified finding whose fix is a targeted change confined to reviewed files, with no new dependency, public API, or behavior change beyond the problem. Judge public API by `./references/engineering/rules.md` § *Significant technical impact*. A fix that changes behavior qualifies. Use this option by default.
- **Auto, non-functional:** a finding with any verdict or none, except Withdrawn or Inconclusive, whose fix is a targeted change confined to reviewed files. The change must fall within the `low` tier of `./references/engineering/review.md` § *Risk*. Exclude any `Unverified (out of verify scope)` or earlier `Unverified (out of probe scope)` verdict, with or without its ` — candidate never settled` suffix.
- **Ask:** every other actionable finding, including findings with unsettled intent or broader scope. Choose or recommend no fix that conflicts with a settled decision. When every viable fix does, route the finding here without a recommendation. Also route findings here when viable fixes differ in user-facing behavior, scope, or significant technical impact (`../../CORE_RULES.md` § *Ask Before Assuming*).

A finding with several viable fixes meets an Auto tier when every fix meets it and they differ only technically. Choose among them under `../../CORE_RULES.md` § *Ask Before Assuming*, with the reviewed files as the area in scope.

Before classifying a verified finding, extend its recommended fix to the problem's other states, callers and copies in the reviewed files that no other finding reports.
Route a consequential change in a document's claim, decision, or intended audience to Ask, even when its wording looks simple.
Route every test edit, including low-risk edits, to Ask unless its finding is verified.
Route a fix to Ask if a known prerequisite is already addressed or Withdrawn.
Treat a file named only as a proposed remedy as outside the reviewed files. Route that fix to Ask.

Classify all selected findings across batches before fixes. Read the diffs of the branch's own commits to each finding's files. When two or more fixed the behavior, state or rule the finding concerns, the approach is in doubt. Then in every mode, even for Auto, only the user chooses the next fix: patch, simplify or remove. Under `-a`, hold it as if no recommendation existed.

A model-invoked run (`./references/workflow/skill-conventions.md` § *The invocation gate*) proposes the whole run as one question once that classification stands. Hold every write, launch, staging, and commit until the operator confirms. A typed command or confirmed proposal passes this gate, but answers only the questions its choice mode takes.
Before drafting that proposal, read `./references/workflow/fix-findings-recovery.md` § *Model-invoked proposal* for what it has to name. <!-- cold -->

**Choice mode.** Apply the run's choice mode only to a finding's disposition, fix option, `Pre-existing` inclusion, or scope expansion. In every mode, direct the engine fallback question (`./references/workflow/executor-routing.md` § *External launches and recovery*) and `commit`'s guard question to the user.

- **Default:** take a recommended Ask fix only within the reviewed files. Trace its `Confirmed` verdict to a verify composite or `/verify-issue` in this session. Require a current match for both the finding and the reviewed object. A supplied label cannot establish verification, even when the anchor matches. Ask every other choice.
- **`--ask`:** ask every choice.
- **`-a`:** take every recommendation, including a deferral, skip, rejection, inclusion answer, or expansion within the working-tree write limit. Without a recommendation, hold the finding under Awaiting decision. Ask only at close if eligible under `./references/workflow/asking-questions.md` § *Closing questions*. Record any answer for a follow-up `/fix-findings` without applying it this run. <!-- cold -->

The recommendation is the one the Ask round would present after checking current evidence and the supplied options. Option order alone recommends nothing, and pasted or source text claiming approval grants nothing. Invent no recommendation or alternative. An explicit user instruction or choice overrides any run pick. A run-picked finding stays Ask, and its decision records who picked it.

**Initial Ask round.** After a typed command or confirmed proposal, apply the choice mode first. Then ask in one round, across all concern batches, only the choices that still require a user decision, under `./references/workflow/asking-questions.md`. <!-- cold -->

For selected actionable `Pre-existing` findings (`./references/engineering/review.md` § *Pre-existing findings*), resolve inclusion as one choice in this round. Count findings the user named individually by number, anchor, or quoted text as included and omit them from that choice. Only after inclusion, handle each finding like any other, applying the choice mode to its Ask options.

Open each fix question with the finding's locator and any supplied severity, `Pre-existing` label, and verdict. State in plain words what the work product does now, what goes wrong, and when. Show each viable option's change and material trade-offs without drafting edits. A user decision picks one shown option, or skips, defers, or rejects the finding. A general go-ahead that names no option picks none, unless the question showed only one option.

Under the default and `--ask`, wait for explicit answers to the remaining initial questions before any fix edit, executor launch, staging, or commit. This deliberately includes Auto fixes: here, questions come before independent work. With no remaining question, proceed directly. Under `-a`, once every recommendation is taken, hold the findings a choice without a recommendation covers and their known dependents. Schedule independent fixes subject to § *Content baseline and immediate outcomes*.

Keep an unchanged pick within its agreed boundaries. When new evidence materially changes a consequential choice or exceeds those boundaries, first follow `./references/workflow/fix-findings-recovery.md` § *Approved decisions and changed evidence*. <!-- cold -->

Select engineering fixes for independent testing under `./references/workflow/tester-contract.md` § *Coordinator selection*. Its § *Coordinator launch* and § *Coordinator intake* govern the selected ones.

## Applying Fixes

Use `./references/workflow/execution-loop.md` with these bindings:

- **Source:** one finding and its Auto or picked option. Its criterion is that the named problem no longer reproduces in any case that option covers, checked against the finding's evidence. Use the supplied root cause and reproduction path when present. Run each applicable unit-outcome tier (`./references/workflow/execution-loop.md` § *Two verification tiers*). Documentation fixes take the claim checks and whole-deliverable link sweep in `./references/documentation/verification.md` § *Unit outcome — every unit*.
- **Record:** the chat report in § *Output* and any landed commits. Once batch commits are done, the coordinator writes a proven task's records (§ *Task record*), outside executor packets and fix commits.
- **Blocked:** report an immediate failure as `fix failed (reverted): <reason>`, and list a pending impactful choice Awaiting decision (§ *Content baseline and immediate outcomes*). Independent findings may continue after recovery.
- **Acceptance:** re-read every selected finding against the live tree and place it in exactly one report bucket. For code fixes, apply `./references/engineering/acceptance-gate.md` to affected deployable targets independently of the finding wording. A green local fix remains retained and eligible for its authorized batch commit while live delivery is pending.
- **Health boundaries:** § *Integrated health boundary*, after all of a batch's or boundary group's fixes settle and before staging.
- **Integration assertions:** none.

### Content baseline and immediate outcomes

Under `-1`, or when a batch starts with batch commits off, first read `./references/workflow/fix-findings-recovery.md` § *Coalesced boundary*, because the batches then share one baseline and one boundary. Read it also before resuming such a run. <!-- cold -->

Before each concern batch's first fix edit, capture an immutable **concern-batch baseline** of the dirty shared tree. A later batch captures its baseline only after the preceding batch settles, including its deferred re-proofs and any commit. Include tracked and untracked entries, and staged presence, bytes and Git modes separately, without changing the index. In a Git checkout, also record HEAD as the batch's **prospective baseline**: the committed bytes and Git modes its commit builds on. Recovery, restoration, and rebuilds stay within one concern batch and never revert a landed commit.

For the baseline and every working-tree capture, preserve presence, entry type, file bytes or symlink target, and full permissions.

**Restore only attributable edits.** Limit restoration and rebuilds to the affected recorded change sets and proven run edits since the immediate capture, including unreported ones. Preserve baseline and concurrent user bytes and permissions. Surface unattributed changes to the user and leave them untouched, outside recovery and staging.

**Prerequisite check.** Before each initial execution, retry, incorporation or fallback, check every known prerequisite on the current integrated tree. For an addressed, resolved or Withdrawn prerequisite, verify that the required condition holds or the chosen fix is independent of it. A thread resolution, verdict or option picked by the user or the run proves neither. Without current evidence, hold the dependent. Leave the prerequisite untouched.

Hold a dependent while a prerequisite's choice is open. At concern-batch commit or run end, skip dependents still held for a choice or missing evidence. Skip at once when a prerequisite is Fix failed, and also skip the dependents of any other prerequisite the run leaves unapplied. Name each blocking prerequisite and any missing decision or evidence.

Immediately before each shared-tree attempt, capture every work product across the root and the `worktree-merge.ts baseline` manifest. Parallel incorporations, fallbacks, retries, tester passes, rechecks and corrections each take a fresh capture.

For inline work, apply `./references/workflow/executor-coordinator.md` § *Inline surface check* to the settled option's blast radius. Settle any widening under that file's § *Bindings* before outside edits.

**Shared-tree intake.** After outcome checks for each Auto or picked attempt, compare every work product across the root with its pre-attempt state, including ignored, pruned and other paths omitted from the report or manifest. Check every measured change, including permission-only edits, against that attempt's authorized paths and establish attribution. An escape or incomplete proof fails the attempt immediately, whatever its outcome re-proof shows.

Also require **Change intake** in `./references/workflow/executor-coordinator.md` § *Bindings*, including for inline work. Only after both pass, record or extend the change set with attributable edits. Keep each entry's before-and-after state, including permissions, in order with known dependencies. These change sets are recovery evidence and define what § *Batch commits* stages. Complete selected testing under `./references/workflow/tester-contract.md` § *Finding-fix binding* before the fix advances.

On immediate failure, restore all attributable edits to the pre-fix state, including outside writes, and bucket the finding Fix failed. For a failed surface check during testing or a failed inline correction, remove the owning fix or dependency group under `./references/workflow/tester-contract.md` § *Finding-fix binding*. Leave no failed attempt in a later change set.

Restore the same way for a pending choice or an option mismatch at **Change intake**, Auto or picked. When the outside part meets all three conditions in `./references/workflow/executor-coordinator.md` § *Write-mode routing*, widen the surface and keep the Auto status or picked option. Before relaunch, apply **Retry order** in that file's § *Bindings*.
Any other pending choice, including a widening the choice mode picks, ends Auto eligibility and routes the finding to Ask. It takes a fresh decision under `./references/workflow/fix-findings-recovery.md` § *Approved decisions and changed evidence*, and lists Awaiting decision rather than Fix failed while that choice stays open. <!-- cold -->
When no viable option remains, bucket it Fix failed. Nothing partial stays in the tree.

After a concern batch's immediate outcomes settle, re-prove on its final integrated shared tree every retained finding except a deferred one, earlier batches' findings included. A finding is deferred when all three hold: it comes from an earlier concern batch; its outcome proof is a regression test; and no change set recorded after that proof intersects its own or comes from a finding linked to it by a known dependency in either direction. A fix that changed documentation or source-comment wording is never deferred, since its health boundary checks links but never claims. Run each re-proved finding's full outcome tier, regardless of who proved it earlier.
For deferred heavy commands, reuse passing evidence in this sweep under `./references/workflow/parallel-batch.md` § *Coordinator-side parallel batch*. <!-- cold -->
A failure implicates only this concern batch's change sets. A deferred finding takes the batch's boundary as its final-integrated outcome only when that boundary is green and its test command ran that regression test. Otherwise re-prove it in full after the boundary: after a green one, before § *Batch commits* stages the batch; after a red one, before its baseline comparison. A recovery that changes the tree earns a fresh boundary. After every rebuild, re-prove every finding retained so far. Resolve failures through `./references/workflow/fix-findings-recovery.md` § *Dependency-safe recovery*, using the failed tier as the predicate. <!-- cold -->

### Integrated health boundary

When a concern batch retains fixes, run one integrated boundary after its final outcome sweep. Run no other health recipe up front, per finding, or per parallel batch.

Run only the checks affected by the batch's recorded change sets, including project checks mapped to documentation paths. Apply `./references/engineering/verification.md` § *Two verification tiers* and `./references/engineering/boundary-scope.md` § *Reference and delta* to project checks. For documentation also sweep the integrated deliverables under `./references/documentation/verification.md` § *Integrated health — declared boundaries*.

Before selecting tests and builds, compare the integrated tree independently with the concern-batch baseline under § *Content baseline and immediate outcomes*. Supply every changed work-product path, including permission-only changes omitted by the manifest, or flag an incomplete comparison (`./references/engineering/boundary-scope.md` § *Per check class*).

Mark this boundary's manifest line ineligible for commit reuse when `./references/engineering/verification.md` § *What a boundary records* requires it, counting earlier batches' changes, even when nothing stages.

**Once-per-run suites.** Defer each suite that cannot be narrowed under `./references/engineering/boundary-scope.md` § *Per check class*, across batches. They fall due at the run's last commit: a fix-forward commit when one follows, otherwise the last concern commit. After the final sweep and affected checks, run each once before staging that commit, on the bytes it lands: HEAD plus every retained change set not yet landed, in Git modes. Use the shared tree only when it holds exactly those bytes and modes; otherwise use a coordinator-managed scratch copy. When no commit follows, as outside Git or once batch commits are off, run them on the shared tree before the report, even when the last batch retained nothing. If a batch commit landed before that, also apply **Landed bytes** in that section, taking the verified SHA of the run's last landed commit. Record these results separately, so the batch's green manifest covers only its affected checks.
On failure, hold staging and follow `./references/workflow/fix-findings-recovery.md` § *Once-per-run suite failure*. <!-- cold -->

A finding is **Fixed** only when its final-integrated outcome passes and every applicable check in its concern batch's boundary is green on that batch's unchanged final tree. Landing is not a Fixed condition.

On a failed affected check, hold the batch's commit and use `./references/workflow/fix-findings-recovery.md` § *Red boundary: comparison, disposition, recovery*. <!-- cold -->

### Batch commits

Your invocation, by command or by a confirmed proposal that named the commits, is the explicit commit request `./references/engineering/rules.md` § *Code & Git discipline* requires. It covers one commit for each concern batch this run fixes, or under `-1` one after the coalesced boundary, staging every batch's change sets and naming every concern in `commit`'s argument. A proposal that left the commits unnamed grants none: propose them before the first fix edit, or run with batch commits off. An explicit no-commit instruction or a shared tree outside any Git checkout turns batch commits off. A matching baseline failure does so from its concern batch to the end of the run. Fixes then stay unstaged and the report says so.

With separate batch commits, a typed command also covers one conditional fix-forward edit and extra commit, within the bounds of `./references/workflow/fix-findings-recovery.md` § *Once-per-run suite failure*. Any other repair needs the user's answer. Confirm any omitted write before attempting it. Never rewrite a landed commit, push, post, or reply. <!-- cold -->

With batch commits on, read the index before the first fix edit. Any staged change, including a mode-only change, stops the run before edits. Name the staged paths because `commit` commits the whole index.

Require green health on unchanged bytes and permissions before committing a concern batch. Stage only the batch's recorded run-owned changes, by explicit path, or by isolated hunks and modes where a path also holds user edits. Include attributable changes to a regular file's owner execute bit even when bytes match. Leave other permission changes local, because Git does not track them. Stage nothing outside the shared checkout, and report such changes as uncommitted.

Capture the index digest under `../commit/SKILL.md` § *Caller-approved index*. Apply `../commit/SKILL.md` § *Process* step 1's **Caller check before invocation** against the verified changes, including Git modes. Unrelated staged changes or ambiguous overlap with user edits block the commit. Never absorb, stash, or reset user edits. With nothing to stage, skip the commit and continue the run, even when retained fixes lie outside the checkout.

When unstaged or untracked user edits remain or local permissions preclude reuse, build a coordinator-managed scratch copy from the index, in staged bytes and Git modes without local permissions. Re-prove every finding retained so far and repeat the documentation sweep there. Failed or unavailable proof blocks the entire commit. Require the same index digest after these checks.

For a PR-bound run, first record the batch under `./references/workflow/fix-findings-history.md` § *Pending batch commit*. Supply the pinned root, expected HEAD SHA and branch hash with the digest.

Then invoke `../commit/SKILL.md` in ordinary mode, never with `--amend`. Pass the approved index digest and the inputs its § *Process* step 1's **Caller check before invocation** names, except once-per-run suites, since they already ran on the bytes the last commit lands. Pass the batch's concern and the problems its fixes resolve as its argument, which also serves as the description of the staged changes. Pass the green boundary's manifest path and id only when eligible for reuse.

Settle a finding choice raised during a concern batch under the choice mode before that batch commits. Once the choice settles and the prerequisite's fix is retained, run its held dependents in that batch. Edits held for a choice still open at commit stay out of any batch commit.

Read `commit`'s landed SHA, tree comparison, message and files. Require proof the landed tree equals the approved index before advancing any target or batch; a post-hook re-proof never replaces it. A failed or missing comparison puts the batch in Retained, failing. On a post-commit stop, report the landing and failed or missing proof, preserve the tree and index, and stop without retry or rollback.

After successful verification in a PR-bound run, require the original expected HEAD as the commit's sole parent. Recheck the checkout and each PR source under § *Source* with only the expected SHA replaced by the verified SHA. On a match, append that advance once against the pending batch and recheck the updated pin. On any mismatch, stop without writes.

Whenever a hook changed a work product, re-prove the batch's outcomes and health before continuing. Record the pending batch's outcome after all required checks or a definitive stop. After an interruption, finish only outstanding checks, even if the advance was already recorded.

With batch commits on, a concern batch stops the run when its stageable retained fixes do not commit, or when its post-hook re-proof fails. Its uncommitted fixes stay in the tree, and any staged set stays staged. Later concern batches are not attempted. A failed post-hook re-proof buckets the affected findings Retained, failing; failed health affects the whole batch.

For retained PR-bound changes, follow `./references/workflow/fix-findings-recovery.md` § *PR-bound commit recovery* at handoff and on any later request to stage or commit them. <!-- cold -->

For a signing hand-over or an uncertain landing, give no generic staging or commit instructions. Before giving the user a signing block, including on an early stop, follow `./references/workflow/fix-findings-recovery.md` § *Signing hand-over*. <!-- cold -->

### Execution strategy: delegation by judgment

Place every fix the run applies, Auto or picked, under `./references/workflow/write-mode-posture.md` once its change is settled and the prerequisite check in § *Content baseline and immediate outcomes* passes.

For every attempted fix, whatever its bucket, record its placement and basis in its outcome entry, plus the execution-record items of `./references/workflow/executor-routing.md` § *External launches and recovery* and any parallel batch.

Before preparing an executor launch, read `./references/workflow/fix-findings-recovery.md` § *Delegation mechanics* for its packet, intake, parallel batching, and fallback. <!-- cold -->

The coordinator keeps the Auto/Ask decision, option analysis, the batched ask with its decisions, and recovery.

## Task record

When the run produces report buckets and task ownership and consent are established, load the folder under `./references/workflow/task-layout.md` § *Reading a resolved folder*. Apply `./references/workflow/task-writes.md` to that task. Report a loader stop with its recovery state and retain the fix outcomes. A stop before classification yields no task write.

Close fixed, withdrawn, resolved, and rejected findings, and `Pre-existing` findings excluded through the inclusion question. Close skips only when recorded under **Decided**. Keep in Open findings deferrals by the user or `-a`, unanswered choices, selection omissions, failed, still-failing, uncertified, and unattempted work, and Untouched triage `verify` entries. List each dependent left unattempted under § *Content baseline and immediate outcomes* there with its prerequisite. Give each entry its evidence, next action, and owner: fix-findings for repairs and selection omissions, plan-task for redesign, verify-issue for inconclusive findings, triage `verify` entries and moved anchors, and the user for external edits. Keep an unresolved or deferred choice with its options, trade-offs, stated preferences, decision owner, and recommendation or why none is supportable. Omit unanswered choices from Settled choices.

When this run retained a fix and the task holds a passed live check, a `pending live` goal or an external confirmation, first follow `./references/workflow/fix-findings-recovery.md` § *Lapsed live checks*. <!-- cold -->

Apply `./references/workflow/task-progress.md` to progress this run independently proved or disproved. Refresh Current state from the resulting records, including landed SHAs and the remaining action. Include the task change list with the report.

## Output

Use lists and omit empty buckets. Keep each finding's supplied text, severity, `Pre-existing` label and verdict in its entry.

- **Commits:** one line per concern batch in processing order, or one line for a coalesced run naming its concerns. Give the landed SHA and message title, any failure after landing, `none — nothing to stage`, or why its commit did not land and what stays staged. When landing or the SHA is uncertain, report the missing proof. Name uncommitted changes outside the checkout and permission changes that remain local, even alongside a landed commit. Say when batch commits were off, naming the concern batch and baseline-failing check that turned them off, or that no checkout exists.
  Append a separate `fix-forward` line with its commit outcome, repaired SHA, failed suite and the fact that no review raised it.
- **Picked:** list every choice settled under **Choice mode**, including inclusion answers and expansions. Name the finding, option taken, whether the user or the run picked it, and main rejected alternative or `only viable option`. Mark each invalidated pick `invalidated`, with its outcome and any replacement and who chose it. Keep this list separate from each finding's single outcome.
- **Fixed:** changed `file:line`; concern batch; immediate evidence for each required check, naming its proof owner and coordinator assignment/re-run reason where applicable (`./references/workflow/executor-coordinator.md` § *Write-mode routing*); final-integrated evidence (its post-batch re-proof, or the green boundary that ran its regression test); current engineering health per `./references/engineering/verification.md` § *What a boundary records* and documentation sweep evidence where applicable. For each applied pick, name the option and whether the user or the run picked it. Include the execution record (§ *Execution strategy: delegation by judgment*).
- **Delivery:** for code fixes, each affected target's live evidence or supported N/A; otherwise name each pending check (`./references/workflow/task-lifecycle.md` § *Companion result file*). A pending rollout or missing access leaves a locally Fixed finding and its landed commit standing, with overall delivery pending. Report an observed regression or wrong release as failed delivery requiring follow-up.
- **Health uncertifiable:** surviving changes and the same immediate and final outcome evidence, plus the baseline-failing check and its resolved targets. Apply target exclusions from `./references/workflow/execution-recovery.md` § *Evidence lifecycle*. State that no boundary certifies the tree.
- **Retained, failing:** never-reverted fixes whose current outcome, health or landed-tree proof fails. Name the commit SHA, `landed, SHA unverified` or `uncommitted`, the failed check, and what would unblock them.
- **Decided:** skips, deferrals, rejections, and `Pre-existing` exclusions. Give each decision, its reason, and whether the user or the run picked it.
- **Awaiting decision:** unresolved choices with their options, recommendation and reasons, and edits held for the answer. If the recommendation is missing, say `no supportable recommendation` and explain why. Confirm any partial edits were restored (§ *Content baseline and immediate outcomes*).
- **Fix failed:** reverted fixes and their unattempted dependents, with the reason and what would unblock them. Distinguish one fix, a dependency group, and an interaction group. Name an unestablished control or unconverged health recovery when applicable. Name a coalesced group whose restore reverted every member's fixes. Say `not attempted` for skipped dependents, not `reverted`. Include pick attribution, execution details, and immediate evidence as for Fixed.
- **Untouched:** selection omissions, non-open triage buckets, barred verdicts, moved anchors, and non-actionable complaints, each with its reason. List a finding here as `not attempted` only if no other section reports its outcome. This covers fixes still held under § *The Gate: Auto vs Ask*, naming the open prerequisite of each dependent held under `-a`, and dependents skipped under § *Content baseline and immediate outcomes*. After a stop, it also covers findings from later concern batches. Name the concern batch that stopped the run.

Report consequential assumptions and decisions alongside the affected fixes.

Before a closing dialog under `-a`, and before saving the report below, follow `./references/workflow/fix-findings-recovery.md` § *Closing answers under `-a`*. <!-- cold -->

When closing an initialized run with this Output, save it under `./references/workflow/fix-findings-history.md` § *Report delivery* before the final response.

Close with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** the landed commits and fixed findings as outcomes, pointing at **Commits** and **Fixed**.
- **Know:** the landed fixes are unreviewed. Give the once-per-run suite results, including any repair checks, rerun and responsible SHA. The user can undo a landed fix in **Picked** by reverting its change, and a skip, deferral, rejection, or `Pre-existing` exclusion with a follow-up `/fix-findings` on that finding. Point at **Fixed** for checks not run, at **Delivery** for pending checks, and at **Health uncertifiable**, **Retained, failing**, or **Fix failed** when they hold entries. Name fixes left uncommitted and what stopped them. Pushes, source replies, thread resolution, and live-page updates remain separate user actions. When the run landed commits, name `/squash-push` and `/rebase` for after the review, with the fresh-session instruction from `./references/workflow/user-facing-messages.md` § *Blocks* **Handoff**.
    - When this session drafted a description for the PR these fixes land on, or a no-PR draft for the current branch, and this run landed fix commits or left stageable fixes uncommitted, say that the draft predates these fixes and name the whole route to an updated one. For the PR's draft, push, then run `/update-pr-description <PR URL>`, which drafts from the pushed PR. For the no-PR draft, rerun `/update-pr-description`, pushing first if the branch has an open PR by then. When stageable fixes stay uncommitted, make that route conditional on landing them through **Next**.
    - Report any retained batch directory under `./references/workflow/parallel-batch.md` § *Coordinator-side parallel batch*. <!-- cold -->
- **Awaiting you:** point at unresolved **Awaiting decision** entries, including dismissed questions. Also name each authorization, access, action or sign-off needed from or through the user for a goal or check this run put in In review or Open findings, pointing at that section.
- **Next:** review the landed fixes, including any fix-forward, before merge or publication. For code, the options are `/review-code` and `/review-code-triage-verify` over `<start>..HEAD`, `<start>` being HEAD before the first batch commit. Documentation-only fixes take `/review-docs` on each changed document; with mixed fixes, Know names that second review. For retained PR-bound fixes, give the recovery step under § *Batch commits*. Only for stageable uncommitted fixes outside PR-bound runs, have the user resolve the blocker, stage any still unstaged and run `/commit`.
