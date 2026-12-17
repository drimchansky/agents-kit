# Task Delivery: Branch and Worktree Creation

Delivery covers task branch/worktree lifecycle and the checkpoint and final commits below. Other Git and PR actions require their own authorization. Re-entry, removal, convention proposals, and live verification: `./task-delivery-edges.md`.

## Repo delivery declarations

Read delivery declarations once per run from the repository's `AGENTS.md` / `CLAUDE.md` (`../../CORE_RULES.md` § *Workflow*). Use prose, not a second configuration schema.

- **Branch pattern**: substitute only `<slug>` and `<name>`. Slug is the full task-folder basename (`./task-layout.md`). Name removes a leading two-digit `NN-` prefix, or equals slug without one (`./decomposition.md` § *Ordering and numbering*). This strip is syntactic; a repository using name must avoid unintended numeric prefixes. Other placeholders, such as `<initials>`, remain for the team to supply.
- `50-contacts-be-book-crud` maps `feat/<name>` to `feat/contacts-be-book-crud`; worktree directories still use the full slug. Name has no independent uniqueness: `01-api` and `05-api` both map to `feat/api`. Before creation, check branch-name collisions across canonical and registered task roots, including Archive/Backlog. Surface collisions and ask; never guess. Reverse mapping a name token considers both the bare folder and its `NN-` prefixed forms.
- Without a declared pattern, apply `./task-delivery-edges.md` § *Proposing an observed branch convention* before choosing a branch name. That procedure either records an observed prefix or leaves the kit default **`<slug>`** standing. History may support a proposal, never an undeclared convention used silently.
- **Live verification**: declarations supply target and environment details to the engineering gate (`../engineering/acceptance-gate.md`). Their absence does not waive the gate (`./task-delivery-edges.md` § *The live-verification gate*).

Treat a declaration absent from both files as absent. Branch names, history, and remotes do not substitute for user-confirmed prose.

## Branch and worktree creation

**Which repository.** Project-local `.agents/tasks/` work uses its containing repository; externally stored tasks use the session's repository. The task folder's location alone does not identify the implementation repository (`./task-store.md`, `./context-schema.md`). Ask when multiple roots remain plausible.

A read of the branches or commits an externally stored task records needs a repository holding that work. Without a `` branch `<branch>` `` entry on the task's `result.md` Current state `**Pointers:**`, a resolved session repository serves. With branch entries, the session's repository must hold one of them. It holds a live entry when `git rev-parse --verify --quiet refs/heads/<branch>` exits 0. It holds an entry marked `(removed …)` when `git cat-file -e <sha>^{commit}` finds its `merged at <sha>` commit. Ask the user for the task's repository when no session repository resolves, or when the task has branch entries and the session's repository holds none. Ask once per task in a session, and reuse the answer for that task's later reads. An answer that names no Git repository leaves the task's repository unresolved.

**When it fires.** At execution start, require engineering domain, a resolved Git repository (`git rev-parse --git-dir` succeeds), and at least one plan-named path existing inside it. Containment without existence is insufficient.

- Non-engineering or no repository: skip silently and continue on the invoked checkout/folder. Record no pointer or degrade.
- Repository resolved but no plan paths exist yet: announce the root and missing-path condition, then continue there. This is a skip, not failed creation; record no degrade or branch.

**What is created.** Use the repository's main checkout, the first entry of `git worktree list --porcelain`. The branch follows the declared/default pattern and starts from the default branch's current head unless the user directs another base. Place its worktree at `<main-checkout-path>.worktrees/<slug>/`, outside the project.

**Resolving `<default-branch>`.** Read `git symbolic-ref --short refs/remotes/origin/HEAD` and strip `origin/`. If unset, use `git remote show origin`'s HEAD branch. Without a remote, use the main checkout's current branch; ask if ambiguous. Removal uses this same resolution.

With no recorded branch pointer, check whether the intended branch already exists. Reuse an existing branch without asking when all three of these hold:

- `git rev-parse --verify --quiet refs/heads/<branch>` prints the same commit as `git rev-parse <default-branch>`, with any base the user directed in place of `<default-branch>`, so the branch has no commits of its own and is not behind.
- No `git worktree list --porcelain` entry holds `branch refs/heads/<branch>`, or a linked worktree other than the main checkout holds it. In that linked worktree, `git status --porcelain --untracked-files=all` exits 0 and prints nothing.
- The intended branch differs from the resolved `<default-branch>` and from any base the user directed.

Otherwise ask whether to reuse it, continue on the current checkout, or stop.

On settled or confirmed reuse, locate its worktree by branch identity and re-enter it when present. Otherwise run `git worktree add <main-checkout-path>.worktrees/<slug> <branch>` without `-b`; apply the refusal handling below. Announce a settled reuse with its branch, path, and base, as creation is announced.

Before failed recovery falls back onto `<default-branch>`, apply the continue-or-stop gate below. Record the branch pointer only after successful re-entry or recreation.

```
git worktree add -b <branch> <main-checkout-path>.worktrees/<slug> <base>
```

Announce branch, path, and base as creation happens. Add `` branch `<branch>` (base `<base>`) `` to result Current-state Pointers without replacing its existing identifiers (`./one-home.md`). Write `<base>` as the name of the branch it starts from, without a remote prefix such as `origin/`. Add `` branch `<branch>` `` alone when the branch existed before this run or its base is not a branch. Derive the worktree path; record no separate path pointer.

**The sanction.** The skill's `SKILL.md` authorization provisions must name task branch/worktree lifecycle among its sanctioned writes. The user's invocation grants that lifecycle permission under `../engineering/rules.md` § *Code & Git discipline*: by command, or by a confirmed proposal that named the task branch and worktree (`./skill-conventions.md` § *The invocation gate*). A confirmed proposal that left them unnamed grants none. Ask for creation before proceeding. A standalone model-invoked run grants none and asks nothing: announce the skip and create, recreate, or remove nothing; continue on the current checkout.

This sanction covers creation plus `./task-delivery-edges.md`'s re-entry and removal, not implementation commits. Touch no other ref, except the scoped `git fetch origin <default-branch>` in Removal's merged predicate, also reached during re-entry. That fetch moves only the default branch's remote-tracking ref.

**When creation is unavailable.** A sandbox or permission refusal requests the host's per-command approval once before degrading, when that path is available. Refusal evidence is `Operation not permitted` (EPERM), `Permission denied` (EACCES), `Read-only file system` (EROFS), or a host sandbox-violation report. Also count a failed filesystem write whose path the active host policy explicitly makes unwritable, even without permission text. Generic `cannot lock ref` text alone does not establish refusal. Explicit ref/path conflicts remain ordinary creation failures.

Request the exact refused `git worktree add` command. If that attempt already created the branch, request `git worktree add <main-checkout-path>.worktrees/<slug> <branch>` without `-b` instead. The justification names the user-invoked task branch/worktree sanction above; propose no persistent approval rule. Codex uses `sandbox_permissions="require_escalated"` for this request.

When approval is unavailable or denied, or the approved creation fails, make no further creation attempt or approval request. Never retry with force or relocate the worktree to another writable path.

Before this refusal degrades onto `<default-branch>`, resolved above, ask the user to continue on the current checkout or stop. Edit no file and run no plan step before the answer. A stop answer leaves existing files unchanged. A refusal on a non-default branch degrades without a question.

Every permitted degrade announces and records the failure, then continues in the current checkout as shared tree. Other creation failures take that degrade without approval or a question.

## Checkpoint and final commits

First establish that the shared implementation tree is a Git checkout. Without one, skip Git-change capture and implementation commits; assertions and health still run.

An explicit user request to implement an engineering task, including natural language, authorizes commits after authored `### Checkpoint after Step N` gates and final implementation health. A confirmed proposal grants only the commit gates it named (`./skill-conventions.md` § *The invocation gate*). Propose missing grants before the run's first step or leave those commits off. Authorization does not depend on execution mode or requested step range. Runs without an explicit user implementation request and other domains grant none. An explicit no-commit instruction overrides authorization.

The final gate runs once local implementation is complete, before acceptance, including when only explicitly open verification legs remain. Checkpoint-free plans receive this final commit gate too. An ordinary step-by-step pause adds no commit gate. Verification-only continuations after delivery grant no implementation commit, even when closing an unchecked verification leg (`./implement-task-edges.md` § *Verification-only continuation*).

The coordinator runs both gates from the shared implementation tree: task worktree, or current checkout after skip/degrade. Never commit from executor scratch worktrees or an external task-store repository. Before this run's first step, capture and inspect staged and unstaged changes to distinguish user work. Attribute changes, including work from earlier runs, using each step's plan What and any Touches line. Use this run's capture and the change reports executors returned during this run alongside those plan entries. If these sources leave attribution unresolved, stop before staging. List each path or hunk they cannot attribute, and ask the user to attribute each one to the task or to their own work. Stage by that answer, and apply it again at this run's later gates. Task records remain at their resolved location and outside implementation staging.

Run the gate's assertions, where authored, and integrated health before staging. A failed gate records failure and no commit, then Stop-the-Line. After a green gate, stage only attributable task work remaining since the prior successful commit, using explicit paths or hunks.

Capture the index digest under `skills/commit/SKILL.md` § *Caller-approved index*. Inspect the complete staged diff against the verified bytes. Unrelated staged content or ambiguous overlap blocks the commit; never absorb, reset, or stash it. Require the same index digest after inspection. Pass that approved digest to `commit` in ordinary mode. Pass the why of the bounded steps from their plan entries, and the manifest path and id that the gate's green boundary wrote in this run. The task implementation request supplies the explicit permission its authorization provisions require. Never pass `--amend`. Its message rules, guard scan, verification gate, signing handling, and report apply unchanged. Its gate reuses the boundary when that manifest proves the index is the verified tree.

Never amend, push, or open a PR. Read `commit`'s landed SHA, tree comparison, message and files. Require proof the landed tree equals the approved index before granting coverage. Separately re-prove health if a hook changes source. A guard refusal, signing hand-over, missing or failed proof, or uncertain landing blocks later steps and acceptance.

On a post-commit stop, record `failed — already landed` with the failure, known SHA and original target and digests. Distinguish an observed tip from a proven SHA. Keep this evidence in the failure reason, outside successful coverage and last-landed values. Preserve the block across resumes until reconciled. Never retry a landed change, settle a mismatch through health, or use a no-change result to bypass an unresolved attempt.

With no task changes and no pending attempt, run nothing and record `none — no task changes`. A final checkpoint that already committed all implementation work produces no empty commit at the final gate.

Update the keyed checkpoint or Final implementation commit record in place under `./task-result.md`. Use the last `**Commit:**` line when migration combined several in one record. For a successful commit use `` SHA `<sha>` ``; otherwise record the no-change result or failure. A hand-over records `failed — handed over: <message file>; root <root>; branch <branch hash>; tip <sha or unborn>; digest <snapshot digest>; index <approved index digest>` using the original inputs. For a checkpoint commit failure or hand-over, append ``; last landed `<sha>` `` only if the replaced Commit line carried a task-gate SHA, as the Checkpoint key of [Task result](./task-result.md#record-keys) defines. Use that SHA. Continue only after success or no change.

At a successful checkpoint commit, write the same SHA value on the `**Commit:**` line of each step section it covers. Use plan order through the step named by the checkpoint. At the final gate cover all remaining step sections. Keep coverage already established by a qualifying gate. Clear the step's line as soon as its work is re-executed. A verification-only write keeps the recorded SHA when it contains the verified work. When that SHA lacks the work, remove the line. Clearing removes every `**Commit:**` line in the step's section, so an older value cannot become current. Leave the line absent until a checkpoint or final gate establishes coverage. For work committed by hand, [the sibling proof](./task-siblings.md) tells the user to record the covering SHA as `` SHA `<sha>` ``. Finding another commit with matching content authorizes no substitution.

When new implementation invalidates a successful Final record, mark its commit gate pending. Retain the last landed task-gate SHA in its Notes across retries. A checkpoint whose bullets changed after its outcome was recorded counts as unrun (`./implement-task-edges.md` § *Plan revisions*). A last landed SHA on a pending or failed Commit line supplies recovery evidence only. On a failed, unrun, or unsettled gate, withdraw commit proof for the steps it bounds, including previously covered steps through that bound, and invalidate final proof. Keep the pending gate's section and any recovery evidence on its Commit line or in a Final record's Notes. When the gate settles, cover the affected steps with its landed SHA. At a no-change gate, write the most recent landed task-gate SHA in that repository as `` SHA `<sha>` `` on the Commit line of each uncovered step it bounds. Find that SHA as the Checkpoint key of [Task result](./task-result.md#record-keys) describes. A reopened checkpoint's own last landed SHA is only one candidate. A checkpoint then records ``none — no task changes; covered by `<sha>` `` on its Commit line. A Final record keeps `none — no task changes` on its Commit line and names that SHA in its Notes. With no such SHA, leave those steps without commit proof.

On resume, settle pending checkpoint or final commits before later steps or acceptance, even when all steps are checked; do not repeat a recorded success. A missing final record still takes the final gate against the remaining attributable diff. New implementation after a prior final success takes a new final gate. Reuse a final-step or checkpoint boundary only from this run and when it proves the unchanged final implementation tree. A later-run final commit resume runs fresh health.

Settle a hand-over only on the recorded checkout and branch. Identify the actual hand-over commit on that branch with the recorded tip as first parent (a root for an unborn tip). Require its diff from that tip to match the recorded snapshot digest. Run `skills/commit/SKILL.md` § *Process* step 4's `tree_digest=` comparison on that SHA against the recorded approved index. Never search later commits for matching bytes. Apply the same post-commit stops and hook re-proof before replacing the failed Commit value with `<sha> — settled hand-over` and recording coverage.

Only a proven unlanded hand-over on the unchanged target can retry `commit`. Require both recorded digests to match and pass the original approved index digest. Anything else stays blocked, recorded with what was found. After a verified landing and any required hook re-proof, commit only a remaining attributable diff.
