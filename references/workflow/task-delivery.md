# Task Delivery: Branch and Worktree Creation

Delivery covers task branch/worktree lifecycle and the checkpoint and final commits below. Other Git and PR actions require their own authorization. Re-entry, removal, convention proposals, and live verification: `./task-delivery-edges.md`.

## Repo delivery declarations

Read delivery declarations once per run from the repository's `AGENTS.md` / `CLAUDE.md` (`../../CORE_RULES.md` § *Workflow*). Use prose, not a second configuration schema.

- **Branch pattern**: substitute only `<slug>` and `<name>`, and put the name in place of either one. Slug is the full task-folder basename (`./task-layout.md`). Name removes a leading two-digit `NN-` prefix, or equals slug without one (`./decomposition.md` § *Ordering and numbering*). The order number stays out of branches (`../../CORE_RULES.md` § *Outside text*). Other placeholders, such as `<initials>`, remain for the team to supply.
- `50-contacts-be-book-crud` maps both `feat/<slug>` and `feat/<name>` to `feat/contacts-be-book-crud`; worktree directories still use the full slug. Name has no independent uniqueness: `01-api` and `05-api` both map to `feat/api`. Before creation, check branch-name collisions across canonical and registered task roots, including Archive/Backlog. Surface collisions and ask; never guess. Reverse mapping a branch token considers the folder named exactly that token and the token's `NN-` prefixed forms, so a branch that kept its order number still resolves.
- Without a declared pattern, apply `./task-delivery-edges.md` § *Proposing an observed branch convention* before choosing a branch name. That procedure either records an observed prefix or leaves the kit default **`task/<name>`** standing. History may support a proposal, never an undeclared convention used silently.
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

**When the orchestrator already made the workspace.** With no recorded branch pointer, a worker whose brief says its checkout was made for this task uses that checkout and creates no worktree (`./orchestrators.md`). Take `<base>` from the brief without any `origin/` prefix, or `<default-branch>` when it names none. Require all of these:

- The checkout is a linked worktree on a branch other than `<default-branch>` and `<base>`.
- `git status --porcelain --untracked-files=all` exits 0 and prints nothing.
- `git rev-list --count refs/remotes/origin/<base>..HEAD` prints `0`, or with the base as given, prefix included, when `origin` has no such branch.

When one fails, ask the coordinator which checkout to use and create nothing, because the files or commits there may be someone else's. Otherwise announce the branch and path and record the pointer as below.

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

Announce branch, path, and base as creation happens. Add `` branch `<branch>` (base `<base>`) `` to result Current-state Pointers without replacing its existing identifiers (`./one-home.md`). Write `<base>` as the name of the branch it starts from, without a remote prefix such as `origin/`. Add `` branch `<branch>` `` alone when its base is unknown or not a branch. Derive the worktree path; record no separate path pointer.

**The sanction.** The skill's `SKILL.md` authorization provisions must name task branch/worktree lifecycle among its sanctioned writes. The user's invocation grants that lifecycle permission under `../engineering/rules.md` § *Code & Git discipline*: by command, or by a confirmed proposal that named the task branch and worktree (`./skill-conventions.md` § *The invocation gate*). A confirmed proposal that left them unnamed grants none. Ask for creation before proceeding. A standalone model-invoked run grants none and asks nothing: announce the skip and create, recreate, or remove nothing; continue on the current checkout.

This sanction covers creation, slice branches (`./pr-slices.md`), and `./task-delivery-edges.md`'s re-entry and removal, not implementation commits. Touch no other ref, except the scoped `git fetch origin <default-branch>` in Removal's merged predicate, also reached during re-entry.

**When creation is unavailable.** A sandbox or permission refusal requests the host's per-command approval once before degrading, when that path is available. Refusal evidence is `Operation not permitted` (EPERM), `Permission denied` (EACCES), `Read-only file system` (EROFS), or a host sandbox-violation report. Also count a failed filesystem write whose path the active host policy explicitly makes unwritable, even without permission text. Generic `cannot lock ref` text alone does not establish refusal. Explicit ref/path conflicts remain ordinary creation failures.

Request the exact refused `git worktree add` command. If that attempt already created the branch, request `git worktree add <main-checkout-path>.worktrees/<slug> <branch>` without `-b` instead. The justification names the user-invoked task branch/worktree sanction above; propose no persistent approval rule. Codex uses `sandbox_permissions="require_escalated"` for this request.

When approval is unavailable or denied, or the approved creation fails, make no further creation attempt or approval request. Never retry with force or relocate the worktree to another writable path.

Before any creation failure degrades onto `<default-branch>`, resolved above, ask the user to continue on the current checkout or stop. Edit no file and run no plan step before the answer. A stop answer leaves existing files unchanged. A failure on a non-default branch degrades without a question.

Every permitted degrade announces and records the failure, then continues in the current checkout as shared tree.

## Checkpoint and final commits

First establish that the shared implementation tree is a Git checkout. Without one, skip Git-change capture and implementation commits. Keep assertions, merge boundaries and final health.

An explicit user request to implement an engineering task, including natural language, authorizes commits after authored `### Checkpoint after Step N` gates and final implementation health. A confirmed proposal grants only the commit gates it named (`./skill-conventions.md` § *The invocation gate*). Propose missing grants before the run's first step or leave those commits off. Authorization does not depend on execution mode or requested step range. Runs without an explicit user implementation request and other domains grant none. An explicit no-commit instruction overrides authorization.

Run the final gate before acceptance once local implementation is complete and all authored checkpoints have settled. For open verification legs, apply `./implement-task-edges.md` § *An open criterion leg*. Checkpoint-free plans receive this final commit gate too. An ordinary step-by-step pause adds no commit gate. Verification-only continuations after delivery grant no implementation commit, even when closing an unchecked verification leg (`./implement-task-edges.md` § *Verification-only continuation*).

The coordinator runs both gates from the shared implementation tree: task worktree, or current checkout after skip/degrade. Never commit from executor scratch worktrees or an external task-store repository. Before this run's first step, capture and inspect staged and unstaged changes to distinguish user work. Attribute changes, including work from earlier runs, using each step's plan What and any Touches line. Use this run's capture and the change reports executors returned during this run alongside those plan entries. If these sources leave attribution unresolved, stop before staging. List each path or hunk they cannot attribute, and ask the user to attribute each one to the task or to their own work. Stage by that answer, and apply it again at this run's later gates. Task records remain at their resolved location and outside implementation staging.

At a checkpoint without a commit or merge, run its assertions and no health boundary. The task domain's own checkpoint duties still run there, such as `review-docs` for documentation (`../documentation/verification.md` § *Integrated health — declared boundaries*). Before staging at either commit gate, require passing assertions where authored and green integrated health under `implement-task` §4. On failure, preserve unresolved attempts, record failure and take Stop-the-Line.

At each gate, check the full permissions of retained serial and merged work, including changes from earlier checkpoints and runs. For regular files, Git tracks only the owner's execute bit. Trigger `local-only` only for permission modes a step's What or Verify requires that Git cannot reproduce. Before the gate's integrated health, restore incidental modes in that work that What or Verify does not require. Match [local-only permissions](./task-result.md#record-keys) against the shared tree before staging and at settlement. Treat earlier steps without permission captures as having no local-only permission change unless their What or Verify names a permission. Note that assumption in the gate's evidence entry. Block settlement when the current run's capture is missing or uncertain. Also block when a step's What or Verify names a required permission whose evidence is missing or uncertain. Mark the boundary's manifest line ineligible for commit reuse when `../engineering/verification.md` § *What a boundary records* requires it.

After a green gate with no outstanding attempt, apply **Active Git operations** and **Intent-to-add** before staging. Stage only attributable task work remaining since the prior successful commit, using explicit paths or hunks. Capture the index digest under `skills/commit/SKILL.md` § *Caller-approved index*. Apply `skills/commit/SKILL.md` § *Process* step 1's **Caller check before invocation** against that work, including Git modes, then require the same digest. Only that match approves it. Unrelated staged content or ambiguous overlap blocks the commit; never absorb, reset, or stash it. With nothing staged, skip the attempt only after accounting for all task work. Record **Local-only** for retained permissions required by What or Verify that Git cannot reproduce, or `none — no task changes` for no remaining changes.

**Suites on landed bytes.** A final gate can land no commit, because nothing is staged or no grant covers it. Then `commit` never runs the once-per-run suites on a landed task-gate commit. When such a commit has landed, apply `../engineering/boundary-scope.md` § *Per check class* → **Landed bytes** before acceptance, whether or not the final gate is authorized. Its last landed commit is the most recent landed task-gate SHA under [Task result](./task-result.md#record-keys). A failure blocks acceptance and any Final settlement, and takes Stop-the-Line.

**Local-only.** Commit any staged task work through the ordinary attempt below. After success or with nothing to stage, settle each gate bounding a step with required local-only permissions as `local-only`, including Final. Preserve the landed SHA under [Record keys](./task-result.md#record-keys). Never write a covering SHA for Final or the affected steps, including on manual settlement, later gates and resume. Apply the step coverage rules below only to other steps, using the no-change rule when nothing landed.

**Active Git operations.** Resolve each path with `git rev-parse --git-path <name>` in the shared implementation tree. Check for `MERGE_HEAD` (merge), `CHERRY_PICK_HEAD` (cherry-pick), `REVERT_HEAD` (revert) and either rebase directory (`rebase-merge` or `rebase-apply`). If any exists, report the operation and stop without staging. On lookup failure, report the error and stop without staging.

**Intent-to-add.** Run `git diff --cached --raw -z --no-abbrev --no-renames --ignore-submodules=none` once with `--ita-visible-in-index` and once with `--ita-invisible-in-index`. Require both reads to succeed and their raw bytes to match. On error or difference, report and stop without changing the index or replacing an existing attempt.

**Before each attempt**, including retries, repeat **Intent-to-add**. Create a fresh owner-only persistent directory under `~/.local/state/agents-kit/implement-task/` (`./task-store.md` § *The root registry (optional)*), outside repositories, task folders and scratch. Include its unique absolute path when saving the [result template](../templates/result.md#checkpoint-after-step-n)'s pending Commit line in the owning gate. Record the repository (`git rev-parse --absolute-git-dir`), branch ref (or detached HEAD), full tip SHA (or confirmed unborn), the digest under `commit` § *Staged-set snapshot*, the prospective tree ID from `git write-tree`, and the approved index digest. Propagate failures throughout digest pipelines. Preserve any last landed SHA under [Record keys](./task-result.md#record-keys). Omit the pending checkpoint's Outcome. Before invoking `commit`, repeat **Intent-to-add**, re-read the saved attempt and require unchanged identity, tip and verified index.

Capture the shared working tree immediately before each `commit` invocation and compare it again on return, even on failure. Include tracked and untracked work products, their presence, type, bytes or link targets, and full permissions.

Run `skills/commit/SKILL.md` in ordinary mode over that staged set. Supply the approved index digest and the inputs its § *Process* step 1's **Caller check before invocation** names: the staged-set digest, a description of the staged changes and the shared paths. At the commit that finishes implementation, final or checkpoint, also name the once-per-run suites due there. A checkpoint commit followed by a step-by-step pause or a **Blocked** stop names none. Also supply the saved attempt for **Task commit** and **Task guard** below. Pass the why of the bounded steps from their plan entries, which also serves as that description. Pass this run's green boundary manifest path and id only when eligible for commit reuse. When permissions preclude reuse, require `commit` to check an isolated copy built from staged bytes and Git modes. Failed or unavailable checks block the commit. The task implementation request supplies the explicit permission its authorization provisions require. Never pass `--amend`.

**Attempt evidence.** Require exclusive coordinator access, including on resume. Give the guarded command and any signing hand-over separate fresh `<call>` subdirectories inside the attempt directory for the **Task commit** block. Keep each `<call>`'s `commit.pid`, `commit.fence`, `commit.status`, `commit.stdout`, and `commit.stderr` through confirmed atomic settlement, including across hand-over and failed rechecks. Exclude them from message and check-log cleanup.

**Task guard.** Generate a self-contained check against the saved values. Repeat **Active Git operations** inside the guard and exit nonzero on any active operation. Include **Intent-to-add**. Match the absolute Git directory and `git write-tree` output. Match the approved index digest, recomputed at the root. Match the full `git symbolic-ref -q HEAD` ref, requiring exit 1 for saved detached HEAD. Match `git rev-parse --verify HEAD` to the saved tip. For a saved unborn branch, require the matching attached ref instead. Require `git for-each-ref --format='%(refname)' <ref>` on that ref to exit 0 and print nothing. Explicitly exit nonzero on any missing evidence, read error or mismatch.

**Task commit.** Replace the entire `git commit` line of `commit` §4's form with this block. Expand **Task guard** in it. Safely encode the saved values and the absolute `<call>` path. Keep `exec git commit` as the subshell's last command, so `commit.pid` names the committing process.

```
commit_status=0
(
    sh -c 'printf "%s\n" "$PPID" && LC_ALL=C TZ=UTC0 ps -o lstart= -p "$PPID"' > "<call>/commit.pid.tmp" &&
        mv "<call>/commit.pid.tmp" "<call>/commit.pid" || { echo 'COMMIT-STOP task evidence unavailable'; exit 1; }
    test ! -e "<call>/commit.fence" || { echo 'COMMIT-STOP task target unverified'; exit 1; }
    ( <task guard> ) || { echo 'COMMIT-STOP task target unverified'; exit 1; }
    : > "<call>/commit.stdout" && : > "<call>/commit.stderr" || { echo 'COMMIT-STOP task evidence unavailable'; exit 1; }
    exec git commit -F "<file>" >> "<call>/commit.stdout" 2>> "<call>/commit.stderr"
) || commit_status=$?
test -e "<call>/commit.stderr" || exit 1
printf '%s\n' "$commit_status" > "<call>/commit.tmp" &&
    mv "<call>/commit.tmp" "<call>/commit.status" || { echo 'COMMIT-STOP task evidence unavailable'; exit 1; }
cat "<call>/commit.stdout" && cat "<call>/commit.stderr" >&2 || { echo 'COMMIT-STOP task evidence unavailable'; exit 1; }
if test "$commit_status" -ne 0; then
    echo 'COMMIT-STOP commit failed'
    echo "HEAD $(git rev-parse -q --verify HEAD)"
    echo "branch $(git symbolic-ref --short -q HEAD)"
    echo "digest $(git diff --cached | git hash-object --stdin)"
    exit "$commit_status"
fi
```

Require `commit`'s snapshot to match the saved attempt before proceeding. Read its report and command output for the landed SHA, tree comparison, message and files. Before issuing a signing hand-over, record it as below. Keep the attempt directory and hand-over output directory open and stop until resume. Otherwise apply **Reconcile an attempt** even after command failure or a missing report. A failed or uncertain attempt blocks later steps and acceptance. Never amend, push or open a PR.

Update the keyed checkpoint or Final implementation commit record in place under `./task-result.md`. Use the last `**Commit:**` line when migration combined several in one record. For success, apply **Local-only** where required. Otherwise record `` SHA `<sha>` `` for a settled commit, the no-change result or failure. For a hand-over replace only `pending —` with `failed — handed over: <message file>;` on that line. Keep any last landed SHA across failures. Continue only after settlement.

Write gate success and all covered step lines in one atomic result update. Include the verified Last green tree ID when established under [Record keys](./task-result.md#record-keys). Re-read and confirm the update before continuing. At a landed checkpoint, write the same SHA value on the `**Commit:**` line of each step section it covers. Use plan order through the step named by the checkpoint. At the final gate consider all remaining step sections. Cover a step only when the SHA reproduces its work, including required permissions. Keep coverage already established by a qualifying gate. Clear the step's line as soon as its work is re-executed. A verification-only write keeps the recorded SHA when it contains the verified work. When that SHA lacks the work, remove the line. Clearing removes every `**Commit:**` line in the step's section, so an older value cannot become current. Leave the line absent until a checkpoint or final gate establishes coverage. For work committed by hand, [the sibling proof](./task-siblings.md) tells the user to record the covering SHA as `` SHA `<sha>` ``. Finding another commit with matching content authorizes no substitution. Remapping displaced SHAs requires `./task-delivery-edges.md` § *Re-entry on resume* → **Verified rebase** or **Verified squash**.

When new implementation invalidates a successful Final record, mark its commit gate pending. Retain the last landed task-gate SHA in its Notes across retries. A checkpoint whose bullets changed after its outcome was recorded counts as unrun (`./implement-task-edges.md` § *Plan revisions*). A last landed SHA on a pending or failed Commit line supplies recovery evidence only. On a failed, unrun, or unsettled gate, withdraw commit proof for the steps it bounds, including previously covered steps through that bound, and invalidate final proof. Keep the pending gate's section and any recovery evidence on its Commit line or in a Final record's Notes. After settlement restore coverage only for steps the landed SHA reproduces.

At a no-change gate, use the most recent landed task-gate SHA in that repository. Write `` SHA `<sha>` `` on each uncovered step it bounds and reproduces. Find that SHA as the Checkpoint key of [Task result](./task-result.md#record-keys) describes. A reopened checkpoint's own last landed SHA is only one candidate. A checkpoint then records ``none — no task changes; covered by `<sha>` `` on its Commit line. A Final record keeps `none — no task changes` on its Commit line and names that SHA in its Notes. With no such SHA, leave those steps without commit proof.

**Legacy records.** Legacy records omit `tree` in two forms. An `index`-without-`tree` hand-over or `failed — already landed` record stores `root`, branch hash, `tip`, `digest`, and `index` without `<call>` directories. An older attempt or hand-over stores `tip` and staged `digest` with neither `tree` nor `index`. For an `index`-without-`tree` record, derive the repository with `git -C <root> rev-parse --absolute-git-dir` and match the recorded branch hash and `tip`. For an older record, recover any missing repository or branch from independent evidence of the original attempt before matching the checkout. In the blocker, tell users who committed the work to record `` SHA `<sha>` `` under **Manual coverage**. For uncommitted work, explain when the gate can retry under **Not landed**.

**Reconcile an attempt.** Inspect both gates on resume, including hand-overs and `failed — already landed` records, even with every step checked or a clean tree. For each outstanding attempt, require the checkout's `git rev-parse --absolute-git-dir` to match the recorded or derived repository. On mismatch or read failure, preserve the attempt, report and stay blocked. Classify the attempt there before worktree creation, work-product edits, staging or retries. Settle it before no-change decisions, later steps or acceptance.

Inspect each `<call>` subdirectory's saved `commit.status`, `commit.stdout`, and `commit.stderr` in the attempt directory alongside the live repository state (tip, parent, tree, and index), even after interruption or a lost response.

A lost call can land late. **Task guard** runs before `git commit` starts, so a call past its guard can still commit whatever the index then holds. Classify any observed commit found at reconciliation, including one that landed late during recovery or before a retry, by the parent and tree checks below; never retry an observed commit. After a retry replaces the pending record or settles the gate, **Task guard** prevents a duplicate commit on a moved tip, and any unexpected ref move stays blocked until reconciled.

**Ended call.** Treat every `<call>` without a saved `commit.status` as possibly active. Before a retry, pending-record replacement or new staging for its gate, prove that call ended. `commit.pid` names the subshell that checks the fence, runs **Task guard** and then becomes `git commit` through `exec`. Its first line holds that PID. Its second line holds the raw `ps` start time, saved with the same fixed locale and time zone. Run this block unchanged at the recorded repository's checkout, safely encoding the absolute `<call>` path. It writes the fence before reading `commit.pid`, so a missing `commit.pid` proves the call can never reach `git commit`. Both start times pass through command substitution, so `ps`'s trailing padding matches on each side.

```
: > "<call>/commit.fence.tmp" && mv "<call>/commit.fence.tmp" "<call>/commit.fence" || { echo 'CALL-BLOCKED fence unwritten'; exit 1; }
if test -e "<call>/commit.pid"; then
    pid=$(sed -n 1p "<call>/commit.pid") && saved=$(sed -n 2p "<call>/commit.pid") || { echo 'CALL-BLOCKED commit.pid unreadable'; exit 1; }
    case $pid in ''|*[!0-9]*) echo 'CALL-BLOCKED commit.pid lacks a PID'; exit 1 ;; esac
    test -n "$saved" || { echo "CALL-BLOCKED pid $pid lacks a saved start time"; exit 1; }
    if live=$(LC_ALL=C TZ=UTC0 ps -o lstart= -p "$pid"); then
        test -n "$live" && test "$live" != "$saved" || { echo "CALL-BLOCKED pid $pid still running"; exit 1; }
    else
        test "$?" -eq 1 && test -z "$live" || { echo "CALL-BLOCKED pid $pid unreadable"; exit 1; }
    fi
fi
lock=$(git rev-parse --path-format=absolute --git-path index.lock) || { echo 'CALL-BLOCKED lock path unreadable'; exit 1; }
test ! -e "$lock" || { echo "CALL-BLOCKED lock $lock"; exit 1; }
echo 'CALL-ENDED'
```

Only `CALL-ENDED` proves the call ended. An empty or missing PID or saved start time never does. Without that proof, preserve the attempt, report the PID and any lock, and stay blocked.

Use the original repository and branch. On any drift, unreadable evidence or uncertainty, retain the attempt, report the discrepancy and stay blocked.

Route `failed — already landed` records directly to the observed-commit rules below: never retry, require the parent check and the tree or saved `index`-digest check, and settle via **Manual coverage** or stay blocked on mismatch or missing evidence.

For a legacy `index`-without-`tree` hand-over, check the saved `index` digest instead of a saved `tree`.

- With no observed commit, an unchanged tip and a matching staged digest, verify the saved `index` digest against the current index digest (`commit` § *Caller-approved index*), then retry under **Not landed** after **Ended call**. Write the fresh pending record under **Before each attempt**.
- For an observed commit, never retry. Require the parent check below and verify `HEAD`'s tree digest (`commit` §4's `ls-tree` digest over mode, object ID, and Git-quoted path) equals the saved `index` digest; otherwise apply **Landed tree mismatch**. Route a commit the user ran, such as a user-run hand-over without `<call>` evidence, to **Manual coverage** rather than blocking on missing `<call>` evidence.

For an older legacy record with neither `tree` nor `index`, go directly to the named path without comparing saved tree or index values.

- With no observed commit, an unchanged tip and a matching staged digest, retry under **Not landed** after **Ended call**. Write the fresh pending record under **Before each attempt**.
- For an observed commit the user made, require the parent check below and use **Manual coverage**.

Otherwise, with no observed commit, require the current index digest and `git write-tree` to match their separate saved values before **Not landed**. Send an observed commit to the checks below without comparing the live index.

For any observed commit, never retry the attempt. Require the current tip's sole parent to be the saved tip, or a root commit for an unborn branch. Require `git rev-parse HEAD^{tree}` to equal the saved prospective tree ID, or for an `index`-without-`tree` record verify `HEAD`'s `commit` §4 `ls-tree` tree digest equals the saved `index` digest. Otherwise apply **Landed tree mismatch**.

- **Landed:** require evidence that this guarded invocation or its signing hand-over created the exact tip SHA. Inspect the attempt directory's saved `<call>` `commit.status`, `commit.stdout`, and `commit.stderr` even when the tool response was lost. Require saved Git status zero and resolve the SHA in Git's own commit summary uniquely to the tip. With missing or ambiguous evidence, require equivalent independent proof tying that exact call to the ref update or stay blocked. A later `git show HEAD` or matching content alone cannot establish attribution. Apply **Settle the gate** before recording the actual tip SHA and coverage, using `<sha> — settled hand-over` for signing hand-overs.
- **Independent commit:** use **Manual coverage** when the matching tip was committed independently, including when the guarded command and any hand-over never ran. If attribution remains uncertain, stay blocked.
- **Not landed:** require no observed commit, unchanged tip and matching staged digest. Record a confirmed refusal, failure, or hand-over and stop. On resume, retry an interrupted attempt or hand-over only after **Ended call**, renewed authorization checks, attribution and assertions, and a passing health boundary. Keep hand-over details until the retry's pending record replaces them.

For older attempts and hand-overs, recover missing required values only from independent evidence of that verified attempt. Without it, stay blocked. Neither the current tree nor a patch digest can supply a missing prospective tree ID.

**Manual coverage.** Retain the attempt and request the user's covering SHA under the sibling proof above. Name the uncovered steps within this gate and, at the final gate, the Final record. Exclude records withheld under **Local-only** from coverage. Accept the user's entry for the atomic update without having them overwrite a pending attempt. Require that exact tip and apply **Settle the gate**. Only after checks pass, close the unsuccessful attempt and apply the user's entry to those records. With no task changes left, record a no-change checkpoint without substituting an earlier SHA for manual coverage. Never credit the guarded command or hand-over.

**Landed tree mismatch.** When the landed tree differs from the approved index, including through a hook, append the observed SHA and the difference to the pending Commit line. Distinguish an observed tip from a proven SHA. Keep the attempt blocked across resumes until the user reconciles it. In the blocker, tell the user that replacing the commit with one whose sole parent is the saved tip (or a root commit for an unborn branch) and whose tree matches the approved tree lets resume settle it through **Manual coverage**. Never retry the attempt, settle the mismatch through health, or grant coverage from the mismatched commit.

**Settle the gate.** Retain the attempt through failed rechecks and unresolved stops. Complete any required batch recovery first. Before settling a **Landed** commit from a record with a saved prospective tree, require the current index digest and `git write-tree` to match their separate saved values. On mismatch, report the drift and stay blocked.

Recheck the shared tree on resume, on any working-tree change or when the comparison is incomplete. Repeat the affected checks and the original gate's assertions, and take its health boundary under `./execution-loop.md` § *Health boundaries*, even with a matching index and landed tree.

Withhold coverage for work absent from the commit. Recheck identity, tip, index, working tree and coverage after checks. Any further drift or unverified work stays blocked. Only a remaining attributable diff may take another authorized gate.

Never repeat a recorded success. On resume, repair missing step lines from the recorded SHA only after confirming that gate still covers those steps. Stop on uncertain coverage. A missing Final record or new implementation after final success takes the final gate. Apply the same boundary reuse rules on resume.

Require **Ended call** before the settled record replaces the attempt's. Once that write is confirmed, remove only that attempt's directory, if verified as owned. Another attempt's fence may still stop a late call. Never reuse a path.
