# Task Delivery: Re-entry, Removal, the Branch-Convention Proposal, and the Live-Verification Gate

Creation and declarations: `./task-delivery.md`.

## The task worktree is the run's shared tree

A task worktree is the shared tree for serial executors, parallel seeds/merges, and health boundaries (`./executor-contract.md`, `./parallel-batch.md`). When creation skips or degrades, use the current checkout instead.

Keep `<task-dir>` at its resolved location, under the main checkout for project-local tasks (`./task-layout.md` § *One task, one flat folder*). Never write task records into a worktree's tracked copy instead. Executor batch worktrees are transient branchless scratch; the task worktree carries a durable branch and survives the run.

## Re-entry on resume

Check `./implement-task-edges.md` § *Verification-only continuation* before this branch-re-entry procedure. It does not authorize branch creation for observation.

Inspect checkpoint and final Commit lines before choosing a checkout. For an outstanding attempt, use only the checkout matching `./task-delivery.md` § *Checkpoint and final commits* → **Reconcile an attempt**. If unavailable, stay blocked without creating a worktree.

**No recorded branch.** Check the current engineering checkout for earlier task changes on plan paths, including staged, unstaged and untracked files. If it holds uncommitted task changes or an outstanding attempt, keep it and skip creation. Otherwise follow implement-task §3's creation procedure subject to the checks below.

Before creating or reusing a worktree, verify the proposed base or existing branch tip respectively. Apply the same check to the actual shared checkout before continuing, including after a skip or degrade.

- For every recorded step SHA and task-gate SHA under [Record keys](./task-result.md#record-keys), require `git merge-base --is-ancestor <sha> <candidate>` to exit 0. Use `HEAD` for a checkout. On exit 1, **Verified rebase** or **Verified squash** below may supply a tentative replacement for the same test. On any other non-zero exit, stop unless `<sha>` is confirmed missing. It is confirmed missing when `git cat-file -e <sha>^{commit}` exits non-zero and `git rev-parse --verify <candidate>^{commit}` exits 0. A confirmed-missing SHA may take only **Verified squash**'s **Merged PR** or **Fallback** route. A last landed SHA identifies earlier work without settling a pending gate.
- For prior work without commit coverage, confirm the recorded outcomes against the candidate's artifacts.

If the proposed tree lacks earlier work, keep the current checkout only if it passes these checks. Announce its path when keeping it. If proof is missing or uncertain, report the gap and stop before creation or further implementation.

**Recorded branch.** Match the result's Pointers branch against `branch refs/heads/<branch>` in `git worktree list --porcelain` from the main checkout. Use branch identity even if the user moved the worktree. Take the first applicable case:

- **Branch merged under § *Removal*, or gone**: report and create nothing. Ask whether to start a fresh follow-up branch or treat the task as delivered. Check this before adopting a surviving worktree.
- **Live branch, matched worktree**: re-enter and name the working location.
- **Live branch, no worktree**: announce and recreate on that existing branch: `git worktree add <main-checkout-path>.worktrees/<slug> <branch>`, without `-b`.

**Verified rebase.** Allow this only on the live task branch recorded before re-entry, with no outstanding attempt or hand-over. On drift, uncertainty or failed checks, stop without remapping.

1. **Prove the candidate before re-entry.** Capture the recorded branch's full ref and current tip SHA. Require independent evidence of its completed rebase in this repository, including the branch ref and full SHAs for both tips, old boundary and destination. Require the new tip to be an ancestor of the candidate tip. Run only the Git object checks from [Verify and report](../../skills/rebase/SKILL.md#verify-and-report) on the captured ranges, substituting the new tip for `HEAD`.

   For each displaced SHA, prove a unique one-to-one replay from the old range to the new. Inspect both patches and account for any differences against the original task work. Matching content alone cannot establish attribution. For manual coverage require the user's replacement SHA. Confirm each replacement reproduces the work its step or gate covered, including required Git modes. Require each replacement to pass the ancestry test against the candidate tip.

2. **Enter the worktree.** Once all candidate checks pass, recheck the branch tip. Follow **Recorded branch** above to re-enter or recreate the worktree on that branch only. Keep the mapping tentative.
3. **Verify the checkout before recording.** Match the shared checkout's branch and tip to the captured candidate before and after checks. Test ancestry against `HEAD` using the tentative replacements and check the actual checkout's artifacts. Finish **Verify and report** there, including rebase metadata, non-fixing repository checks and final worktree status. Repeat each affected step's outcome checks, each affected successful gate's assertions and integrated health. Verify retained local-only permissions there.

   Only after all checks pass, replace the mapped step and gate SHAs across current Commit and Notes lines in one atomic [result update](./task-result.md#record-keys). Preserve attribution, gate states and coverage limits, including `last landed` and `local-only`. Record the old-to-new mapping and proof in [task history](./task-history.md). Confirm the update before continuing.

**Verified squash.** Allow this only with no outstanding attempt or hand-over. On drift, uncertainty, or failed checks, stop without remapping.

1. **Prove one covering commit before re-entry.** Capture the candidate tip SHA and, on a live recorded branch, its full ref. Take the first applicable proof:

   - **Same-branch squash (equal trees):** allowed only on the live task branch recorded before re-entry. Locate the pre-squash old tip in this repository, such as from the branch reflog. Require every displaced recorded step and task-gate SHA to be an ancestor of that old tip. Require `git rev-parse <old-tip>^{tree}` to equal `git rev-parse <covering>^{tree}` for the replacement commit `<covering>`. Require `<covering>` to be an ancestor of the candidate tip.
   - **Merged PR:** allowed on any eligible candidate, including a follow-up branch base or advanced default branch. Read `gh pr view <branch> --json number,state,mergeCommit,headRefOid` for the recorded branch and require state `MERGED`. Require § *Removal* → **Head check** to pass for every displaced recorded step and task-gate SHA against `<headRefOid>`. On a missing PR head, also report the fetch under § *Removal* → **Missing PR head**. Require `<mergeCommit.oid>` to be an ancestor of the candidate tip, and use it as `<covering>`.
   - **Fallback without old-tip or PR proof:** at the stop, report the gap and ask the user for the covering commit SHA `<covering>`. Require `<covering>` to be an ancestor of the candidate tip. This route also serves confirmed-missing displaced SHAs. For those, check reproduction against the recorded step outcomes and the candidate's artifacts.

   On every route, confirm `<covering>` reproduces the covered work and required Git modes for every displaced step and gate. Otherwise stop without remapping.

2. **Enter and verify the checkout before recording.** Once candidate proof passes, recheck the candidate tip. Re-enter or recreate the live branch under **Recorded branch**, create the confirmed follow-up branch from that base, or stay on the verified current checkout. Keep the mapping tentative. Match the shared checkout's tip to the captured candidate before and after checks. Keep its branch unchanged across checks, matching the captured ref on a live recorded branch.

   Run **Verified rebase** step 3's checkout checks and atomic recording, skipping rebase-only **Verify and report**. Confirm `<covering>` passes ancestry against `HEAD` and check the checkout's artifacts. Repeat affected step outcome checks, affected successful gate assertions, and integrated health, and verify retained local-only permissions. Once every check passes, atomically map all covered displaced step and gate SHAs to the single `<covering>` SHA across current Commit and Notes lines under [Record keys](./task-result.md#record-keys). Keep attribution, gate states, `last landed`, and `local-only` limits intact. Record the mapping and proof in [task history](./task-history.md), and confirm the update before continuing.

## Verification source after delivery

Before later `in-review → done` finalization, task writers select the health surface by domain and affected target (`../engineering/acceptance-gate.md` § *Resolve live targets*). Documentation runs its domain health on the current deliverable set. Engineering work with a supported absence of affected deployed runtimes and registry releases runs engineering health on the current work product and retains its evidence-backed live-check N/A disposition. Neither case requires a deployment identity merely because the task is in-review.

For each affected deployable engineering target, identify its implementation repository and delivered source commit behind the intended build from the result's delivery pointer and release path. A removed-branch marker or a green workload alone does not identify source. Before claiming a live check passed, match the observed release to that commit and build under the release rules in `../engineering/acceptance-gate.md` § *Resolve live targets*. Use the same source to select the finalization health surface, even after main advances past the merge.

For a checkout, require empty `git status --porcelain --untracked-files=all` and `git rev-parse HEAD^{tree}` equal to the delivered commit's tree ID. Read that tree ID from the local object when present, otherwise from a read-only host query such as `gh api repos/<owner>/<repo>/commits/<sha> --jq .commit.tree.sha`, and record which. Tree identity lets the task worktree qualify after a squash, rebase, or merge whose result equals its own tree. It covers no commit metadata or ancestry. Run a command that reads them only where HEAD is the delivered commit, or credit a CI pass on the delivered commit under `../engineering/boundary-scope.md` § *CI-green start* → **Input eligibility**. Otherwise that command has no matching health surface. A checkout whose tree differs, such as main after it advanced past the merge, is not a substitute. Only after proving the source, apply `../engineering/boundary-scope.md` § *Reference and delta* for reuse at finalization.

Where the commit object is available locally and permissions allow, a branchless scratch extraction from `git archive <delivered-commit>` may provide that source; prove the object identity and record the snapshot provenance. Run affected checks without cross-run reuse there only when the recipe supports the extracted source. Do not create or move a branch, fetch into Git refs, or detach an existing checkout merely to observe delivery.

For deployable engineering work, an unidentified delivered source or unavailable matching health surface keeps `in-review` with source health pending. Name what would establish the proof, its owner, and the next action. A check that actually fails on the proven source is failed work, not pending source proof; follow the consumer's existing failure path. Keep § *Removal*'s predicates and permissions unchanged.

## Removal

At finalization, resolve the actual worktree path by its recorded branch using the re-entry match above. Do not derive the path from slug. With no matching worktree, skip its clean predicate and removal command; the branch checks and deletion still apply.

Remove only a worktree at `<main-checkout-path>.worktrees/<slug>/`, the path the kit creates. At any other path, refuse the entire cleanup and name the path, because another program or a running session may still use that worktree.

Require both predicates:

- **merged**: accept the first successful proof in order: merged PR, branch ancestry, or patch equivalence of every branch commit. For the PR proof, read `gh pr view <branch> --json number,state,mergeCommit,headRefOid`. Accept `MERGED` only when the **Head check** below on `<branch>` passes, so `<headRefOid>` holds the branch's tip. A failed read, another state, or a failed head check gives no PR proof. Without PR proof, run `git fetch origin <default-branch>`. Take the freshly fetched `origin/<default-branch>` as `<target>`. Unless the **Live-task skip** below applies, try **Ancestry** and then **Patch equivalence** below on `<branch>`. Retain `<sha>` from the successful proof for the removed marker. For the merged-PR proof, use `mergeCommit.oid`. For ancestry, use the branch tip SHA that `git rev-parse <branch>` prints before deletion. For patch equivalence, use the freshly fetched `origin/<default-branch>` commit the proof ran against. Resolve the default branch under `./task-delivery.md` § *Branch and worktree creation*. Neither `git branch --merged` nor the local default branch substitutes. A multi-commit squash without readable merged PR state may remain unproved; refuse it. When the merged predicate fails after the PR proof's head check failed on a missing PR head, give the missing-PR-head refusal under **Missing PR head** below.
- **clean**: in the resolved worktree, require empty `git log --oneline <branch> --not --remotes`, and only ignored entries (`!!`) in `git status --porcelain --untracked-files=normal --ignored`. Removal deletes those too. Skip `.DS_Store` and folders an install recreates in full, such as `node_modules/`. List the files in every other folder. Each counts as the user's unless the project's build, test, or cache settings show that a tool made it. When one is the user's or unclear, refuse cleanup and name its path for the user to keep or delete. Then re-read the task result. Match [local-only permissions](./task-result.md#record-keys) to the resolved checkout and compare full modes on the recorded paths. Require evidence that no local-only change applies here or that verified work superseded each one. Refuse cleanup if a change remains or the evidence is missing or uncertain, including an unexplained `local-only` gate.

The merge proofs below test a commit `<commit>`, written as a branch or a SHA. Ancestry and patch equivalence test it against a target ref `<target>`.

**Head check.** This check proves that the PR head `<headRefOid>` holds `<commit>`. First test `git cat-file -e <headRefOid>^{commit}` and `git cat-file -e <commit>^{commit}`. When both exit 0, require `git merge-base --is-ancestor <commit> <headRefOid>` to exit 0. When either exits non-zero, read `gh api repos/{owner}/{repo}/compare/<tip>...<headRefOid> --jq .status`. Take `<tip>` as `<commit>` for a SHA, or as the SHA `git rev-parse <commit>` prints for a branch. Accept `identical` or `ahead`. Any other exit or status, or a failed read such as a 404, fails the head check.

**Ancestry.** Require `git merge-base --is-ancestor <commit> <target>` to exit 0.

**Patch equivalence.** First require `git rev-list --merges <target>..<commit>` to exit 0 and print nothing. A merge commit in that range gives no patch-equivalence proof. Then require `git cherry <target> <commit>` to exit 0 and print no `+` lines.

**Missing PR head.** A head check fails on a missing PR head when `git cat-file -e <headRefOid>^{commit}` exits non-zero and the host query does not pass. Name that `<headRefOid>` as not available locally. Tell the user to fetch `refs/pull/<n>/head`, with `<n>` from the PR read's `number`.

**Live-task skip.** The **merged** predicate skips **Ancestry** and **Patch equivalence** when the branch's task is not terminal under `./status-transitions.md` and any condition below holds. A task without a plan counts as not terminal unless `./implement-task-edges.md` § *Existing-task gate* → **Recorded-done check** finds it recorded done.

- `git rev-list --count <target>..<branch>` prints `0`.
- The Pointers entry for `<branch>` reads `` branch `<branch>` (base `<base>`) ``, with `<base>` other than `<default-branch>`. Each of `refs/heads/<base>` and `refs/remotes/origin/<base>` is a base ref when `git rev-parse --verify --quiet` on it exits 0. For at least one base ref `<base-ref>`, `git cherry <base-ref> <branch>` also exits 0 and prints no `+` lines. With no base ref, this condition does not hold.
- The last of several PR slices has no landed commit.

Before removing anything, preflight `git branch -d`'s containment from the main checkout: `git merge-base --is-ancestor <branch> <upstream, else HEAD>`. This differs from the merged predicate; a newly created task branch may have no upstream. If containment fails, refuse the entire cleanup and leave branch and worktree together.

After all checks pass, run from the main checkout, in order:

```
git worktree remove <resolved worktree path>
git branch -d <branch>
```

Never force worktree removal or replace `-d` with `-D`. Record the actual outcome. After successful removal, retain `` branch `<branch>` (removed YYYY-MM-DD; merged at <sha>) `` in Current-state Pointers. Keep a recorded base as the marker's last item: `` branch `<branch>` (removed YYYY-MM-DD; merged at <sha>; base `<base>`) ``.

If worktree removal succeeds but branch deletion fails, record partial cleanup and name the surviving branch. Finalize anyway; do not force deletion to complete the record. A path, predicate, or preflight refusal likewise records its reason, leaves both in place, and does not prevent finalization.

**Who removes:**

- `implement-task` finalization, directly to done or from in-review.
- `maintain`'s kit-scoped backstop lists leftover worktrees and recorded branches without worktrees. Apply the same predicates and require per-item confirmation. Terminal status alone qualifies for reporting, never removal.
- A task-record write grants no Git action. A verified status advance outside `implement-task` leaves delivery artifacts for a later implement-task pass or the backstop.

## Proposing an observed branch convention

On every user-invoked creation path whose engineering, repository, and path-existence gates passed, choose the branch name through this procedure (`./task-delivery.md`, `./skill-conventions.md` § *The invocation gate*). If a branch pattern is declared, use it without scanning. With neither AGENTS nor CLAUDE present, take the kit default without asking.

From the resolved implementation repository, tally the prefix before the first slash:

```
git for-each-ref --format='%(refname:short)' refs/remotes/origin
```

Strip `origin/`; use `refs/heads` instead when no remote exists. Ignore names without a slash, `task/`, and automation prefixes such as dependabot/renovate/.

Propose a prefix only when at least three branches carry it and it leads the runner-up by more than one. Otherwise use `task/<name>` silently. Infer only the prefix, never the full layout, name-token position, or ticket placement. Propose `<observed>/<name>`.

Offer two choices, naming the observed convention and the exact branches each choice produces: adopt and record it, or use the kit default. Do not offer unrecorded one-time use.

On explicit confirmation, write `Task branches follow <observed>/<name>.` with the pattern in backticks. Put it in the branching or delivery section of the repository's `AGENTS.md`, or of its `CLAUDE.md` when only that file holds such a section. Otherwise append a short section to `AGENTS.md` when it exists, else to `CLAUDE.md`. State which file received the line and what was written. This confirmation authorizes the rule-file edit; branch creation alone does not.

## The live-verification gate

Every engineering plan resolves live targets and checks through `../engineering/acceptance-gate.md`, even without a repository declaration or a live goal. `plan-task` records the target mapping and verification in the plan; `implement-task` independently checks it before completion. An `(external)` goal still receives its own Acceptance verdict (`./acceptance-criteria.md`). A check without a goal ID remains a named pending check in result In review, not an invented goal.
