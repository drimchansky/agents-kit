---
name: fix-findings
description: Use when asked to fix code or doc findings from a session review, PR comments, or a pasted or saved list. Auto-applies eligible fixes, settling technical choices; asks about the rest. Updates an owning session task. Commits each concern batch, or once under -1. Never pushes or replies to sources.
argument-hint: '[source] [-e native|codex|claude] [-1 (one health boundary and one commit for the whole run)]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. Apply `./references/engineering/rules.md` to code fixes and `./references/documentation/rules.md` to documentation fixes. Apply both to a mixed fix.

**Model invocation:** requires a confirmed proposal (`./references/workflow/skill-conventions.md` § *The invocation gate*).

Apply selected code and documentation findings and report the rest untouched. Consume a verify composite's root cause and ordered fix options without repeating its investigation.

Edit selected working-tree work products, and stage and commit fixes under § *Batch commits*. Each applied fix, Auto or approved, runs through a delegated write-mode executor (§ *Execution strategy: every fix delegates*).

Selected engineering fixes also authorize independent tester passes under `./references/workflow/tester-contract.md` § *Finding-fix binding*.

Make no other Git mutation, findings-report edit, source reply, thread resolution, push, or live-page write. Transient coordinator-managed executor worktrees are the exception allowed by `./references/workflow/parallel-batch.md` § *Coordinator-side parallel batch*. <!-- cold -->

## Flags

- `-e native|codex|claude`: executor for every applied fix, Auto or approved (`./references/workflow/executor-routing.md` § *Selection*).
- `-1`: coalesce every concern batch into one health boundary and one commit (§ *Integrated health boundary*). It is a standalone `-1` token among the trailing flags, outside quoted, code, or pasted text; any other `-1` is request text. Without `-1`, the batches that begin with batch commits off still share one boundary.

## Source

Resolve findings in this order (`../triage-findings/SKILL.md` § *Sources*):

1. Use the explicit argument: PR number or URL, existing file, pasted text, or a session pointer. A named subset selects matching entries from the latest session findings.
2. Otherwise use the latest session findings. Select Confirmed and Unverified entries from a verify composite's **Batches**, read per `./references/workflow/verify-pipeline.md` § *Reading Batches downstream*; select all actionable entries from a plain code or documentation review or triage batch.
3. With no findings, name the accepted source forms and stop. Do not infer the current branch's PR.

Keep the source's concern batches and their order (`../triage-findings/SKILL.md` § *Batch*, or a verify composite's **Batches**). An unbatched source is one concern batch.

Accept code and documentation findings. Classify each chosen fix by the work products it changes, not its finding anchor; a mixed fix uses both domains. Source-comment wording needs documentation checks for the claim and engineering checks for the changed code file. Keep external-page fixes Untouched under the working-tree write limit. Do not generate findings during this run or assign new severities or verdicts. Preserve each finding's wording, severity, `Pre-existing` label, anchor, root cause, and fix options as supplied.

From `/review-docs`, take actionable Stale, Missing context, Misleading, Gaps, and Quality entries (`../review-docs/SKILL.md` § *Findings Output*). Its Accurate and Confirmed sections require no fix; Questions need an answer before an edit. These entries have no Confirmed fix verdict unless a separate verify source supplies one.

For PRs, use `../triage-findings/SKILL.md` § *Fetch*, including its incomplete-fetch reporting and unavailable-tool stop. Resolved threads and findings triaged outside **open** go to Untouched with their source bucket.

Check external PR, file, and pasted findings against the current work product. A mismatched location or quoted snippet goes to Untouched as `anchor moved`. A finding too vague for one specific change goes there as `not actionable`.

Once per run, before classifying session findings, apply **Check the PR-form reviewed head** in `./references/workflow/pr-lookup.md`.

## Task ownership

Use the task already established in this session only when one of these proves ownership:

- The reviewed branch or PR matches the task's result Pointers.
- The review started on the task folder.
- The reviewed document is the task's deliverable or a path named in its plan.

Without proof, fix the work without writing any task file. With proof, identify the folder before proposing the run. Check the plan Status without repairing identifiers. Omit task writes for a skipped task or an explicit read-only task request.

## The Gate: Auto vs Ask

Process concern batches in source order. Within a concern batch, process findings in dependency order, then severity order (critical, major, minor), or source order when severity is absent. A finding with a known prerequisite in a later concern batch joins that batch. Use that order for execution, executor packets, and merges (`./references/workflow/executor-coordinator.md` § *Bindings*).

Before execution, known dependencies are source- or user-declared dependencies and overlaps between chosen options' declared blast-radius surfaces. Recovery uses the recorded-change-set definition in `./references/workflow/fix-findings-recovery.md` § *Dependency-safe recovery*. Do not infer other cascade dependencies.

Classify by verdict or bucket, ignoring any `verified inline (…)` mark, including earlier ones naming a `probe`.

**Withdrawn and Inconclusive findings are never edited.** Put them in Untouched with their verdict. Apply a fix without asking only when it meets an Auto tier:

- **Auto, verified:** a Confirmed finding whose fix is a targeted change confined to reviewed files, with no new dependency, public API, or behavior change beyond the finding. Judge public API by `./references/engineering/rules.md` § *Significant technical impact*. A fix that changes behavior qualifies. Use this option by default.
- **Auto, non-functional:** a finding with any verdict or none, except Withdrawn or Inconclusive, whose fix is a targeted change confined to reviewed files. The change must fall within the `low` tier of `./references/engineering/review-evidence.md` § *Risk*. Exclude any `Unverified (out of verify scope)` or earlier `Unverified (out of probe scope)` verdict, with or without its ` — candidate never settled` suffix.
- **Ask:** every other actionable finding, including findings with unsettled intent or broader scope. Ask also when the viable fixes differ in user-facing behavior, scope, or significant technical impact (`../../CORE_RULES.md` § *Ask Before Assuming* rule 2).

A finding with several viable fixes meets an Auto tier when every fix meets it and they differ only technically. Choose among them under `../../CORE_RULES.md` § *Ask Before Assuming* rule 1, with the reviewed files as the area in scope. Report the choice under § *Output*.

Route a consequential change in a document's claim, decision, or intended audience to Ask, even when its wording looks simple (`../../CORE_RULES.md` § *Ask Before Assuming*).
Route a test edit to Ask unless its finding is Confirmed.
Treat a file named only as a proposed remedy as outside the reviewed files for Auto. Route that fix to Ask.

**Batch ask-routed findings before execution.** Classify all selected findings across every concern batch before applying any fixes. Open each Ask finding's question by naming the finding: its locator, plus its severity, `Pre-existing` label, and verdict where the source supplies them. Next, state its problem in plain words: what the work product does now, what goes wrong, and when. A locator or short label alone does not state the problem. Then show its viable fix options and their material trade-offs. Follow `../../CORE_RULES.md` § *Ask Before Assuming* for the question and recommendation sequence. Describe each option's change in words, and draft no edit to work products.

**`Pre-existing` findings.** In the same batched round, ask one question whether to include the selected actionable findings labeled `Pre-existing` (`./references/engineering/review.md` § *Pre-existing findings*). A `Pre-existing` finding the user named individually, by number, anchor, or quoted text, counts as included and stays out of the question. Route included findings like any other finding. Ask an included finding's option question after the inclusion answer. An included finding routed to Ask counts as an initial Ask finding. Report excluded ones under **Decided** as excluded `Pre-existing` findings.

When `address-pr-loop` invokes this skill on the selected findings from its pinned PR, its command or confirmed proposal supplies this run's consent. That grant covers working-tree fixes, executor and selected tester passes with test and fixture edits, transient executor worktrees, staging, and the explicit request for one commit per concern under § *Batch commits*. Only the proven writable task folder named by the caller receives § *Task record* writes. Without that folder, write no task records. Skip the run proposal under this grant and apply the inclusion and Ask gates below. The caller alone owns pushes and source replies.

Any other model-invoked run (`./references/workflow/skill-conventions.md` § *The invocation gate*) proposes the whole run as one question once that classification stands: the findings it will fix, the Auto fixes it will apply unasked, the executors it will launch for those fixes and for each option the Ask round approves, and a commit per concern batch, or one commit for the run under `-1`. For a proven task, name its folder and the writes under § *Task record* in the same proposal. Hold every write, launch, staging, and commit until the operator confirms. A user-invoked run has passed it; the Ask round below runs through either door.

Ask the inclusion question and the Ask round under `../../CORE_RULES.md` § *Ask Before Assuming*.

Hold all fix edits, executor launches, staging, and commits until the inclusion question and every initial Ask finding have an explicit user decision. This includes Auto fixes. A decision picks one shown option, or skips, defers, or rejects the finding. A general go-ahead that names no option picks none, unless the question showed only one option. With no unnamed selected actionable `Pre-existing` findings and no Ask findings, proceed directly.

If the run ends while waiting, report unanswered findings under Awaiting decision. Report held Auto and approved fixes under Untouched as `not attempted` (§ *Output*).

Post-approval choices follow `./references/workflow/fix-findings-recovery.md` § *Approved decisions and changed evidence*.

Assess selected engineering testing under `./references/workflow/tester-contract.md` § *Coordinator selection*. Include selected tester delegation and its bounded test/fixture edits in a model-invoked proposal.

## Applying Fixes

Use `./references/workflow/execution-loop.md` with these bindings:

- **Source:** one finding and its chosen fix option: the Auto option or the option the user picked. Its criterion is that the named problem no longer reproduces, checked against the finding's evidence. Use the supplied root cause and reproduction path when present. Run each applicable unit-outcome tier (`./references/workflow/execution-loop.md` § *Two verification tiers*). Code checks include touched comments and an available formatter; documentation checks include applicable claim checks and a whole-deliverable link sweep (`./references/documentation/verification.md` § *Unit outcome — every unit*).
- **Record:** the chat report in § *Output* and each concern batch's commit, or the run's one commit under `-1` (§ *Batch commits*). The coordinator records the outcome for a proven task under § *Task record* after the batch commits. Keep task bookkeeping outside executor packets and fix commits.
- **Blocked:** restore an immediate failure's pre-fix state and report `fix failed (reverted): <reason>`. A pending impactful choice restores the same way and lists the finding Awaiting decision (§ *Content baseline and immediate outcomes*). Final-outcome failures use `./references/workflow/fix-findings-recovery.md` § *Dependency-safe recovery*. Independent findings may continue after recovery.
- **Acceptance:** re-read every selected finding against the live tree and place it in exactly one report bucket. For code fixes, apply `./references/engineering/acceptance-gate.md` to affected deployable targets independently of the finding wording. A green local fix remains retained and eligible for its authorized batch commit while live delivery is pending; report local proof and pending delivery separately, without claiming overall completion.
- **Health boundaries:** use § *Integrated health boundary* once per concern batch, or once per boundary group when coalesced, after its serial and parallel fixes settle and before its commit. Red-boundary recovery follows `./references/workflow/fix-findings-recovery.md`.
- **Integration assertions:** none. Separate code and documentation reviews assess the changed surfaces.

### Content baseline and immediate outcomes

Before each concern batch's first fix edit, capture an immutable **concern-batch baseline** of the dirty shared tree. A later concern batch captures its baseline only after the preceding batch settles, including its deferred re-proofs and any commit. Preserve content and presence, including tracked and untracked files and separately staged and unstaged versions. Capture bytes without changing the index. Recovery, restoration, and rebuilds stay within one concern batch and never revert a landed commit.

**Restore only attributable content.** Every restoration or rebuild preserves the concern-batch baseline's user bytes and any content outside that baseline and the batch's recorded run-owned change sets. Surface unattributed changes to the user; do not remove them to force equality with a capture (`./references/workflow/fix-findings-recovery.md`).

Immediately before each serial fix or shared parallel-batch incorporation, capture the exact pre-fix content state, beyond its declared surface. Also capture the `worktree-merge.ts baseline` manifest required by executor intake. After an immediate-outcome pass, record the ordered content/presence delta against that pre-fix state, with known dependencies. A selected tester pass follows `./references/workflow/tester-contract.md` § *Finding-fix binding* before the fix advances; its attributable deltas extend the owning change set. These change sets are recovery evidence and define what § *Batch commits* stages.

On immediate failure, restore the pre-fix capture within the attribution bound and bucket the finding Fix failed. Skip unattempted fixes whose known prerequisite failed, naming that prerequisite. Leave no failed attempt in a later change set. An executor that returns a pending choice for any fix, Auto or picked, restores the same way: its landed edits return to the pre-fix capture. When the coordinator settles the widening without asking (`./references/workflow/executor-coordinator.md` § *Write-mode routing*), the fix re-executes with its surface widened. It keeps its Auto status or picked option. After any other pending choice, the finding lists Awaiting decision rather than Fix failed. That return ends any auto eligibility. The finding is ask-routed and re-executes only after the user picks from a fresh option question (§ *The Gate: Auto vs Ask*). A picked option whose landed change fails picked-option intake (`./references/workflow/executor-coordinator.md` § *Bindings*) takes the same path. When no viable option remains, bucket it Fix failed. Nothing partial stays in the tree.

After a concern batch's immediate outcomes settle, re-prove on its final integrated shared tree every retained finding except a deferred one, earlier concern batches' findings included. A finding is deferred when all three hold: it comes from an earlier concern batch; its outcome proof is a regression test; and no change set recorded after that proof intersects its own or comes from a finding linked to it by a known dependency in either direction (§ *The Gate: Auto vs Ask*). A fix that changed documentation or source-comment wording is never deferred, since its health boundary checks links but never claims. Run each re-proved finding's full outcome tier, regardless of who proved it earlier; a failing one implicates only this concern batch's change sets. A deferred finding takes the batch's boundary as its final-integrated outcome only when that boundary is green and its test command ran that regression test. Otherwise re-prove it in full after the boundary: after a green one, before § *Batch commits* stages the batch; after a red one, before its baseline comparison (`./references/workflow/fix-findings-recovery.md` § *Red boundary: comparison, disposition, recovery*). A failure there takes the recovery below, and a recovery that changes the tree earns a fresh boundary. After every rebuild, re-prove every finding retained so far. Resolve failures through `./references/workflow/fix-findings-recovery.md` § *Dependency-safe recovery*, using the failed tier as the predicate.

### Integrated health boundary

When a concern batch retains fixes, run one integrated boundary after its final outcome sweep. Run no up-front, per-finding, or per-parallel-batch health recipe. Use `./references/engineering/verification.md` § *Two verification tiers* for changed code. Use `./references/documentation/verification.md` § *Integrated health — declared boundaries* for changed documentation. Run both recipes for mixed work.

The concern-batch baseline is the engineering reference. For the first concern batch it carries no in-session green result. Where `./references/engineering/boundary-scope.md` § *CI-green start* applies, write its start manifest when that baseline is captured. Until a boundary goes green, the start manifest is the reference for the commands it covers, in every concern batch. A later concern batch's baseline carries the preceding boundary's green result only when it holds exactly the bytes that boundary evaluated. The recipe's scope follows from that reference. Sweep every retained local documentation deliverable and in-scope companion document for links and cross-references.

**Coalesced boundary.** Under `-1`, every concern batch joins one boundary group. Without `-1`, the batches that begin with batch commits off form one boundary group. A group runs no per-batch boundary; it runs one after its last member's final outcome sweep, over every member's retained fixes. Its reference is its first member's concern-batch baseline, the only baseline it captures, or the start manifest for the commands that manifest covers. Its change sets are its members' recorded change sets in processing order. Wherever this skill or `./references/workflow/fix-findings-recovery.md` names a concern batch's baseline, change sets, or boundary, a member reads its group's. Each member still runs its own final outcome sweep on the shared tree at that member's end. Recovery, restoration, attribution, and the Fixed condition span the group, and a member's finding takes the current batch's recovery control. Deferral keeps member identity: a deferred finding carries to the group's boundary under a batch's conditions and holds no later member's start. Under `-1`, § *Batch commits* commits the group once.

A finding is **Fixed** only when its final-integrated outcome passes and every applicable check in its concern batch's boundary is green on that batch's unchanged final tree. Report the commit outcome under **Commits** (§ *Output*); landing is not a Fixed condition.

On red, use `./references/workflow/fix-findings-recovery.md` § *Red boundary: comparison, disposition, recovery*. A matching baseline failure retains Health uncertifiable survivors; an inconclusive comparison restores the concern-batch baseline; a green control permits isolation. Recovery that changes the tree requires a fresh boundary.

### Batch commits

Your invocation by command, by a verified Orca request that names this skill or whose words ask for a commit (`./references/workflow/skill-conventions.md` § *Orca verified request*), or by a confirmed proposal that named a commit per concern batch, is the explicit commit request `./references/engineering/rules.md` § *Code & Git discipline* requires, for every concern batch this run fixes (`./references/workflow/skill-conventions.md` § *The invocation gate*). The `address-pr-loop` caller grant in § *The Gate: Auto vs Ask* is the same request. Under `-1`, by command, by such a verified Orca request, or by a confirmed proposal that named one commit for the run, that request covers one commit after the coalesced boundary, staging every batch's change sets and naming every concern in `commit`'s argument. A proposal that left the commits unnamed grants none: propose them before the first fix edit, or run with batch commits off. An explicit no-commit instruction turns batch commits off, and so does a shared tree outside any Git checkout. A matching baseline failure turns batch commits off from its concern batch to the end of the run. With batch commits off, fixes stay unstaged and the report says so.

With batch commits on, read the index before the first fix edit. Staged content stops the run before any edit, naming the staged paths, because `commit` commits the whole index.

Commit a concern batch only after its health boundary is green on unchanged bytes and every deferred finding the boundary did not certify has re-proved. Stage only the batch's recorded run-owned change sets: explicit paths, or hunks where a path also holds user bytes. Stage nothing outside the shared checkout, and report such changes as uncommitted. Read the complete staged diff against the verified bytes. When unstaged or untracked user bytes remain, re-prove every finding retained so far and the documentation sweep in a coordinator-managed scratch copy built from the index. A failure there blocks the commit. Unrelated staged content or ambiguous overlap with user content blocks the commit; never absorb, stash, or reset user content.

Then run `../commit/SKILL.md` in ordinary mode over that staged set, never with `--amend`. Pass the batch's concern and the problems its fixes resolve as its argument. Name there the manifest path and id the batch's green boundary recorded, so its gate can reuse that boundary. `commit` owns the message, guard scan, verification gate, signing, and report. A concern batch with nothing to stage runs nothing, and the run continues, even when its retained fixes lie outside the checkout.

Ask a choice raised during a concern batch before that batch commits. A finding still unanswered then lists Awaiting decision. Its held edits are already restored, so its batch commits without it.

Read `commit`'s report for the landed SHA, message, and files. If a hook changed a work product, re-prove the batch's outcomes and health before the next concern batch.

With batch commits on, a concern batch stops the run when its stageable retained fixes do not commit, or when its post-hook re-proof fails. Causes include blocked staging, a declined guard hit, a failed `commit` gate, a failed staged re-proof, and a signing hand-over. Its uncommitted fixes stay in the tree, and any staged set stays staged. Later concern batches are not attempted. A failed post-hook re-proof buckets the affected findings Retained, failing; failed health affects the whole batch.

### Execution strategy: every fix delegates

Delegate every fix the run applies, Auto or Ask, once its change is settled. An Ask fix settles when the user picks its option. Apply `./references/workflow/write-mode-posture.md` before the first fix; announce and record any inline exception it permits.

Build each packet under the `fix-findings` binding in `./references/workflow/executor-coordinator.md` § *Bindings*. Complete the packet before launch; a gap resolvable by reading does not justify inline execution.

Use `./references/workflow/fix-findings-recovery.md` § *Delegation mechanics* for launch, intake, parallel batching, and fallback.

Apply `./references/workflow/tester-contract.md` § *Coordinator launch* and § *Coordinator intake* to selected fixes.

The coordinator retains the auto/ask decision, option analysis, the batched ask and its decisions, immediate-evidence intake (`./references/workflow/executor-coordinator.md` § *Write-mode routing*), final-integrated checks, health, recovery, batch commits, and report buckets.

## Task record

When the run produces report buckets and task ownership and consent are established, load the folder under `./references/workflow/task-layout.md` § *Reading a resolved folder*. Apply `./references/workflow/task-writes.md` to that task. Report a loader stop with its recovery state and retain the fix outcomes. A stop before classification yields no task write.

Close fixed, withdrawn, resolved, skipped, and rejected findings, and `Pre-existing` findings excluded through the inclusion question. In Open findings keep deferred, failed, still-failing, uncertified, and unattempted work with its evidence and next action. Keep findings the run's selection excluded and Untouched triage `verify` entries there too. Assign repairs to fix-findings, including selection-excluded findings, and redesign to plan-task. Assign inconclusive findings, triage `verify` entries, and moved anchors to verify-issue, and external edits to the user. Keep an unresolved or deferred choice with its options, recommendation, and decision owner.

When a landed fix changes the tree, move each live check passed only on the previous build out of Live verification. While the plan is in-review, mark each external goal proven only on that build pending external in Acceptance. On any other Status, keep that goal's accepted verdict in Acceptance. Put each affected check and goal in In review while the plan is in-review, or in Open findings for any other Status. Name the target, earlier revision, owner and next check on the new revision. Preserve the plan Status and a done plan's Completed line on this evidence. A run without a landed tree-changing commit creates no pending item on these grounds.

Apply `./references/workflow/task-progress.md` to progress this run independently proved or disproved. Refresh Current state from the resulting records, including landed SHAs and the remaining action. Include the task change list with the report.

## Output

Use lists; omit empty buckets. Preserve the finding's original text, severity, and any `Pre-existing` label in each entry.

- **Commits:** one line per concern batch in processing order, or one line for a coalesced run naming its concerns. Give the landed SHA and message title, `<sha> landed; post-hook re-proof failed: <check>`, `none — nothing to stage`, or why its commit did not land and what stays staged. Name uncommitted changes outside the checkout. Say when batch commits were off, naming the concern batch and baseline-failing check that turned them off, or that no checkout exists.
- **Fixed:** changed `file:line`; concern batch; immediate evidence for each required check, naming its proof owner and coordinator assignment/re-run reason where applicable (`./references/workflow/executor-coordinator.md` § *Write-mode routing*); final-integrated evidence (its post-batch re-proof, or the green boundary that ran its regression test); current engineering health per `./references/engineering/verification.md` § *What a boundary records* and documentation sweep evidence where applicable. Identify fixes that apply a user-picked option, naming the option. Record selected engine and launch/fallback evidence under `./references/workflow/executor-routing.md` § *External launches and recovery*, plus parallel batch or inline exception.
- **Delivery:** for code fixes, each affected target's live evidence or supported N/A; otherwise name each pending check (`./references/workflow/task-lifecycle.md` § *Companion result file*). A pending rollout or missing access does not undo a locally Fixed finding or its landed batch commit, but overall delivery remains pending. An observed regression or wrong release is reported as failed delivery requiring follow-up.
- **Health uncertifiable:** surviving changes and the same immediate and final outcome evidence, plus the baseline-failing check and its resolved targets. Apply target exclusions from `./references/workflow/execution-recovery.md` § *Evidence lifecycle*. State that no boundary certifies the tree.
- **Retained, failing:** never-reverted fixes whose current outcome or health evidence fails. Name the commit SHA, or `uncommitted`, the failed check, and what would unblock them.
- **Decided:** ask-routed findings without an applied fix, with the user's decision and reason: skipped, deferred, or rejected. Also list `Pre-existing` findings the user excluded through the inclusion question, with that reason.
- **Awaiting decision:** findings whose impactful choice remains unresolved, with the offered options, the recommendation and its reasons, and the edits held for the answer. Their fixes are not applied; edits landed before the choice was returned were restored to the pre-fix capture (§ *Content baseline and immediate outcomes*).
- **Fix failed:** reverted fixes and unattempted dependents, with the reason and what would unblock them. Distinguish one fix, a dependency group, and an interaction group. Name an unestablished control or unconverged health recovery when applicable. Name a coalesced group whose restore reverted every member's fixes. Say `not attempted` for skipped dependents, not `reverted`. Include execution and immediate-evidence details as for Fixed.
- **Untouched:** excluded findings, non-open triage buckets, barred verdicts, moved anchors, and non-actionable complaints, each with its reason. After a stop, list later concern batches' findings as `not attempted`, naming the concern batch that stopped the run.

Print the **Settled without asking** block (`./references/workflow/user-facing-messages.md` § *Blocks*) with each fix choice the run settled under § *The Gate: Auto vs Ask*.

Close with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** the landed commits and fixed findings as outcomes, pointing at **Commits** and **Fixed**.
- **Know:** the landed fixes are unreviewed. Point at **Delivery** for pending checks, and at **Health uncertifiable**, **Retained, failing**, or **Fix failed** when they hold entries. Name fixes left uncommitted and what stopped them. Pushes, source replies, thread resolution, and live-page updates remain separate user actions. When the run landed commits, name `/squash-push` and `/rebase` for after the review, with the fresh-session instruction from `./references/workflow/user-facing-messages.md` § *Blocks* **Handoff**. When this session holds a PR description drafted with `-d` and this run landed fix commits or left fixes uncommitted, say that the draft stops applying once these fixes are pushed. Then name the whole route to an updated description: push, then run `/update-pr-description`, which drafts from the pushed PR. When fixes stay uncommitted, start that route with the `/commit` step **Next** names.
- **Awaiting you:** point at **Awaiting decision**.
- **Next:** review the landed fixes before merge or publication. For code, the options are `/review-code` and `/review-code-triage-verify` over `<start>..HEAD`, `<start>` being HEAD before the first batch commit. Documentation-only fixes take `/review-docs` on each changed document; with mixed fixes, Know names that second review. For uncommitted fixes, the user resolves what stopped them, stages any still unstaged, and runs `/commit`.
