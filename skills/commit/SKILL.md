---
name: commit
description: Commit staged changes after applicable checks pass. Amend the latest commit only when explicitly asked; an ordinary commit request does not authorize amendment. Never stage or push.
argument-hint: '[--amend] [why or requested message change — optional]'
effort: high
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.

This skill does not load the engineering pack; its own check gate below governs the staged change.

A user's request to commit, by `/commit` or in natural language, is the explicit permission `references/engineering/rules.md` requires. Model selection of this skill alone is not. This skill stages nothing, pushes nothing, and creates no branches. Ordinary mode creates a new commit from the staged change; amend mode replaces only the captured latest commit. Tool permissions never widen those limits.

When `implement-task` or `fix-findings` runs this skill, its permission follows `./references/workflow/skill-conventions.md` § *The invocation gate*, and the mode is always ordinary. <!-- cold -->

If the staged set includes retained changes from a stopped PR-bound `fix-findings` batch, refuse a standalone commit. Direct the user to `fix-findings` § *Batch commits* for guarded recovery.

## Amend mode

Use amend mode only when the user explicitly asks to amend the latest commit, through `--amend` or natural language. A plain commit request keeps ordinary mode. Before capturing a target or snapshot, read `./references/workflow/commit-edges.md` § *Amend mode*, which changes the steps below. <!-- cold -->

## Caller-approved index

For every `fix-findings` or `implement-task` call, including recovery, require the caller's approved index digest. A PR-bound call also requires the pinned root, expected HEAD SHA and branch hash.

Run all ordinary commands at the checkout root. Before inspecting the staged change, the caller runs step 4's `unmerged=` through `i=` unchanged and records `printf '%s\n' "$i"`'s output. Repeat after all staged proofs. Only a match approves that digest.

For every ordinary commit, keep the PR target when supplied. Otherwise capture the absolute checkout root, HEAD and branch hash using step 4's target reads. For standalone calls only, take the approved index digest yourself immediately before the snapshot, using the same procedure. Require full hex digests in the repository's object format.

When HEAD does not resolve, capture and recheck under `./references/workflow/commit-edges.md` § *First commit*, which proves the branch has no commit or stops. <!-- cold -->

On resuming a PR-bound call, first return to the caller's recovery under `./references/workflow/fix-findings-history.md` § *Pending batch commit*. <!-- cold -->

Check the original target and approved index before and after taking the snapshot and after every pre-commit pause. Use step 4's comparisons. On missing, unreadable or mismatched proof, report and stop. Never adopt a new digest, fall back to standalone mode or offer a signing hand-over on failure.

## Staged-set snapshot

Discard any preprocessed snapshot. Run these commands and stop on either failure. The first line is the staged-set digest. Every line after it is one staged path.

```
(set -o pipefail && git diff --cached | git hash-object --stdin) || exit 1
git diff --cached --name-only
```

Require a bare hex digest (40 characters in a SHA-1 repo, 64 in a SHA-256 one). Never treat a missing snapshot as an empty staged set.

**Check an empty-input digest** (`e69de29bb2d1d6434b8b29ae775ad8c2e48c5391`, or `473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813` in a SHA-256 repo) with `git diff --cached --quiet`. Exit `0` means nothing is staged, so an ordinary commit stops there. On exit `1`, rebuild the snapshot under the same guards. Report any other error and stop.

## Process

1. **Account for each staged path and draft the message.**

    **Caller check before invocation.** After staging, the caller captures the staged-set digest under § *Staged-set snapshot*. Require `git diff --cached --name-only --no-renames --ignore-submodules=none -z` at the root to match exactly the attributed paths, including deletions and both sides of renames. Read `git diff --cached --no-renames --text --no-ext-diff --no-textconv --no-color -- <path spec> <descendant spec>` only for paths also holding user changes. Form `<path spec>` as `:(literal)<path>` and `<descendant spec>` as `:(exclude,literal)<path>/`, so paths under a directory of the same name stay out. Fill in the literal path, decoding a Git-quoted name such as `"code/tab\tname.js"` first, and shell-quote each spec so `$`, backticks and quotes in a name stay literal. Verify only attributed hunks are staged. Apply step 2's **Binary paths** before each read. For a binary path, compare its staged index entry, or its absence for a deletion, instead of reading its diff.

    Match each staged blob, mode or deletion against the verified change set's final after-state, excluding user hunks. Do this even when step 3's proofs pass, because they govern only check reuse. Stop on any uncertainty or mismatch. Pass this skill the staged-set digest, a description of the staged changes and the shared paths, those also holding user changes. When the caller's once-per-run suites fall due at this commit and have not run on its staged bytes, also name those suites.

    **Initial reads.** Batch these in one call, separated by newlines. Give each required read an explicit failure exit, such as `|| exit "$?"`.

    - `git rev-parse --show-toplevel`, the digest via `(set -o pipefail && git diff --cached | git hash-object --stdin)`, and `git diff --cached --stat`. The digest must match the snapshot and any the caller passed.
    - `git status --porcelain`, then the log as `if git rev-parse -q --verify HEAD >/dev/null; then git log --oneline -10 || exit "$?"; fi`. The guard skips the log on an unborn branch.
    - `AGENTS.md` and `CLAUDE.md`, when not in context.
    - Unless the session knows the check commands, the contents of top-level manifests and tool configuration, such as `package.json`, and a CI workflow file list. File names alone are not discovery.

    Skip an optional path only when it is absent. Stop if a directory listing or a read of a present path fails.

    Draft from the caller's description, this session's work and the stat. Read the staged diff of each shared or unexplained path with the path command above. Apply step 2's **Binary paths** before each read, and use a binary path's stat in place of its diff. Reuse the caller's reads at the matching digest. For a user-invoked commit, always read each path's diff where this session did not write the entire staged change. Read the session-written paths' diffs too unless step 3's manifest hash and `index` proof pass before drafting. That proof cannot tell a user's edit from the session's. A message suggestion or stat alone cannot establish what changed.

    Finish truncated reads from the saved output or in chunks. Stop on a denied, failed or incomplete required read or scan, or if the staged set changes.

    Keep proof inputs out of the message. Use the user's argument for the *why* or requested message change. Apply the rules below only to newly written text.

    - **First line**: imperative, at most 72 characters, naming what the change does and what it is for, never how.
    - **Body**: only where needed, after a blank line, carrying what a later reader could not reconstruct from the diff.
    - **Claims**: only what you checked or the user said.
    - **Convention**: follow the prefix, ticket key, and capitalization of the `git log` lines.
    - **Attribution**: end the message at the body. No `Co-Authored-By` trailer, "Generated with" line, or other attribution footer, whatever a harness or environment default requests.
    - **Provenance**: never cite a friction record, such as an entry in a `session-findings-*` report or the consumer-project task behind a kit change.
    - **Outside text**: word the message under `../../CORE_RULES.md` § *Outside text*.

2. **Scan for secrets, debug artifacts and unaccounted paths only.** Run `node <kit-root>/scripts/commit-scan.ts` at the root with no pipe, because a cut-off list can look complete. Only exit 0 with a `coverage` line for every staged path, after decoding Git's quoting, completes the scan.

    `<kit-root>` is `~/.claude/agents-kit`, `~/.codex/agents-kit` or, on Antigravity, `~/.local/share/agents-kit/agents-kit`. With the kit loaded as a Claude Code plugin it is the plugin's top folder, and in a source checkout the checkout's.
    When the helper is missing or cannot start, run the fenced scan in `./references/workflow/commit-edges.md` § *Inline scan* the same way. <!-- cold -->
    On any other incomplete scan, stop. Its CLI contract explains why: `./references/scripts/commit-scan.md`. <!-- cold -->

    **Binary paths.** Before reading any path's diff or hunk, check whether it is binary. A path is binary when its blob holds a NUL byte in its first 8000 bytes, whatever its diff attributes say. Judge a staged path by its staged blob, `<object>` being `:0:<path>`, and a deletion by its `HEAD` blob, `<object>` being `HEAD:<path>`. For a path in both `HEAD` and the index, check both blobs, since staged text can replace a binary one. Fill in `<path>` as for step 1's path command. When `git cat-file -t <object>` prints `blob`, count with `git cat-file blob <object> | head -c 8000 | LC_ALL=C tr -cd '\000' | wc -c`; a nonzero count means binary. Never read a binary path's diff or hunks. For a binary blob or no blob, first read `./references/workflow/commit-edges.md` § *Binary paths*, which also decides what counts as a hit. <!-- cold -->

    Count each `credential file` match as a hit without reading the path, binary or not. For each other line match, read only its surrounding staged hunk. Confirm secret-looking values, debug statements and commented-out code blocks. Only a match that read confirms is a hit; drop the rest without asking. Compare every `coverage` path with the draft, including paths with no additions. Count each unexplained path as an `unaccounted path` hit, without a line. A named change covers the lockfiles, snapshots and generated files it regenerates.

    The scan cannot match every credential form, debug statement or commented-out code block. Read the added lines of every staged non-binary path whose diff step 1 did not read, using step 1's path command with `-U0`. A deletion adds none, so skip it. On the added lines read here or in step 1, count each credential as a `secret` hit, and each debug statement or commented-out code block as a `debug` hit, at its path and line.

    On a hit, first write the message file as step 4 writes it, in a call of its own, so a "no" can name it. Then ask one question, through the structured question interface or else in chat, listing every hit with its path, line when applicable and all matching categories. Omit secret values. Ask whether to commit anyway. Run no part of step 4 until the answer is "yes". If no channel can receive the answer in this run, state the findings and stop with HEAD and the index unchanged; retain and name the message file.

    **On a "no", stop.** HEAD, the index and the message file stay as they are; name the file's path and say they can delete it. On a "yes", or with no confirmed hit, continue.

3. **Verification gate: choose the checks step 4 runs.** Use the check commands step 1 found or the session knows. A check class the project does not expose is `N/A`; do not install or invent one.

    **Boundary reuse.** When another skill invokes `commit`, consider only the manifest path and id it supplied. Without them, run the applicable checks. In every run, exclude boundaries whose manifest line carries `; ineligible for commit reuse: local-only permissions` (`./references/engineering/verification.md` § *What a boundary records*), even if the helper passes. <!-- cold -->

    A passing boundary covers each check class it ran or reused at the scope it recorded, even when discovery names a broader command for the same checks. It covers only the staged paths on that boundary's own selection list, named in this session's record of it (`./references/engineering/boundary-scope.md` § *Reference and delta*). Treat every other staged path as uncovered, including paths an earlier boundary selected. Without that list, reuse covers nothing. Always run a command that reads Git state other than the index, or environment values `./references/engineering/boundary-scope.md` § *CI-green start* → **Input eligibility** counts, because neither proof below measures them. Require both proofs in the check block.

    - **Its manifest.** A user-invoked run (either door of `./references/workflow/skill-conventions.md` § *The invocation gate*) takes the `manifest written` line of this session's last recorded code boundary: a path and its id (`./references/engineering/verification.md` § *What a boundary records*). <!-- cold -->
      That boundary must be green, and no code boundary this session may have recorded a command `not run in-session`. A command recorded `narrowed by project declaration` counts as covered. A manifest path in a user-invoked run's argument counts only when it names that same manifest.
      Require this session's matching record of a successful post-run omitted-path proof. Verify the original manifest, selection list and supplement digests under `./references/engineering/boundary-scope.md` § *Reference and delta*. Require `node <kit-root>/scripts/worktree-merge.ts verify <tree> --baseline <manifest> --supplement <supplement>` to exit 0, with `<tree>` as below. Put that command, followed by `>/dev/null`, in step 4's `<supplement matches if applicable>` place, so a long path list cannot bury the commit's result lines.
    - **The helper's proof.** `node <kit-root>/scripts/worktree-merge.ts index <tree> --baseline <manifest> --base HEAD` exits 0, `<tree>` being the repository's top level. This compares full live file permissions with the manifest and Git modes with the index.
      CLI contract: `./references/scripts/worktree-merge.md`. <!-- cold -->

    On any other outcome, or with the helper unavailable, reuse covers nothing. Record the reuse in step 5 as `reused boundary <manifest>`, with that boundary's commands and scopes, and any `narrowed by project declaration` line.

    A caller's boundary may carry a command `not run in-session`. Honor the caller's empty selections and deferrals while the proof holds. Never count them as passing checks.

    Choose the command, scope, and mode for every applicable test, lint, formatting, typecheck, build, and other required check that reuse leaves uncovered. Choose non-watch, non-fixing mode. Use the formatter's check mode, never `--write` or `--fix`. Never update snapshots or stage a check's output. Leave the runner's cache on (`./references/engineering/boundary-scope.md` § *Never disable the runner's cache*). A configured applicable command that is missing, cannot run, or exits non-zero blocks both commit and hand-over.

    Run each check class reuse does not cover over every staged path, and each covered class over the staged paths outside its selection. Step 4's fallback uses every staged path. Include both sides of renames and the former paths of deletions. Apply `./references/engineering/boundary-scope.md` § *Per check class* and § *Widening* to those paths. Keep the caller's boundary timing for suites that cannot be narrowed. When the caller names once-per-run suites due at this commit and the `index` proof fails, run them in the isolated copy below. At a standalone commit, run any applicable suite that cannot be narrowed and that reuse does not cover.

    The checks must evaluate the index contents behind the snapshot digest. Use an isolated copy built from staged bytes and Git modes when local permissions preclude reuse. Do the same when a runner would consume differing unstaged or untracked bytes. Never stage, stash, reset, or overwrite the user's work to make that view. If the staged tree cannot be checked safely, report the mismatch and stop.

    **Separate checks call.** When running the checks and committing in one call may approach the tool call's timeout cap, run the checks first under `./references/workflow/commit-edges.md` § *Separate checks call*. Count covered checks too, since they run if reuse fails. Judge by the project's documented or previously observed check times when available. <!-- cold -->

4. **Run one guarded command**, after any **Separate checks call** from step 3. Give each foreground call an explicit tool timeout that covers all checks it could run, including checks after failed reuse. Use up to the host's maximum, such as 600000 ms for Claude Code's Bash tool. Fill in this form:

    ```
    node <kit-root>/scripts/commit-scan.ts --require-clean >/dev/null || { echo 'COMMIT-STOP scan not clean'; exit 1; }
    cat >| "<file>" <<'<DELIMITER>' || { echo 'COMMIT-STOP message write failed'; exit 1; }
    <message>
    <DELIMITER>
    case $- in *e*) check_errexit=-e ;; *) check_errexit=+e ;; esac
    set +e
    if <hash-object match> && <supplement matches if applicable> && <helper proof>; then
        echo 'reused boundary <manifest>'
    else
        ( set "$check_errexit"; <covered check> ) >| "<log>" 2>&1
        check_status=$?
        test "$check_status" -eq 0 || { tail -n 40 "<log>"; echo 'COMMIT-STOP check failed: <label> (log <log>)'; exit 1; }
    fi
    ( set "$check_errexit"; <uncovered check> ) >| "<log>" 2>&1
    check_status=$?
    test "$check_status" -eq 0 || { tail -n 40 "<log>"; echo 'COMMIT-STOP check failed: <label> (log <log>)'; exit 1; }
    set "$check_errexit"
    d=$(set -o pipefail && git diff --cached | git hash-object --stdin) || { echo 'COMMIT-STOP staged set unreadable'; exit 1; }
    test "$d" = <snapshot digest> || { echo "COMMIT-STOP staged set moved: <snapshot digest> -> $d"; exit 1; }
    h=$(git rev-parse --verify HEAD) || { echo 'COMMIT-STOP amend target unreadable: HEAD'; exit 1; }
    if branch_ref=$(git symbolic-ref -q HEAD); then
        branch_ref+=$'\n'
    else
        branch_status=$?
        test "$branch_status" -eq 1 || { echo "COMMIT-STOP amend target unreadable: branch lookup exited $branch_status"; exit 1; }
        branch_ref=
    fi
    b=$(printf '%s' "$branch_ref" | git hash-object --stdin) || { echo 'COMMIT-STOP amend target unreadable: branch hash'; exit 1; }
    test "$h" = <captured sha> && test "$b" = <captured branch hash> || { echo "COMMIT-STOP amend target moved: <captured sha> <captured branch hash> -> $h $b (branch $(git symbolic-ref --short -q HEAD))"; exit 1; }
    unmerged=$(git ls-files --unmerged) && test -z "$unmerged" &&
    visible=$(set -o pipefail && git diff --cached --raw -z --no-renames --ita-visible-in-index | git hash-object --stdin) &&
    hidden=$(set -o pipefail && git diff --cached --raw -z --no-renames --ita-invisible-in-index | git hash-object --stdin) &&
    test "$visible" = "$hidden" &&
    i=$(set -o pipefail && git -c core.quotePath=true ls-files --format='%(objectmode) %(objectname)%x09%(path)' | git hash-object --stdin) || { echo 'COMMIT-STOP approved index unreadable or ineligible'; exit 1; }
    test "$i" = <approved index digest> || { echo "COMMIT-STOP approved index moved: <approved index digest> -> $i"; exit 1; }
    git commit -F "<file>" || { echo 'COMMIT-STOP commit failed'; echo "HEAD $(git rev-parse -q --verify HEAD)"; echo "branch $(git symbolic-ref --short -q HEAD)"; echo "digest $(git diff --cached | git hash-object --stdin)"; exit 1; }
    landed=$(git rev-parse --verify 'HEAD^{commit}') || { echo 'COMMIT-STOP landed: SHA unreadable'; exit 1; }
    echo "COMMIT-LANDED $landed"
    parents=$(git show -s --format=%P "$landed") && test "${parents%% *}" = "$h" || { echo 'COMMIT-STOP landed: unexpected or unreadable parent'; exit 1; }
    if current=$(git symbolic-ref -q HEAD); then current+=$'\n'; else
        test "$?" -eq 1 || { echo 'COMMIT-STOP landed: branch unreadable'; exit 1; }
        current=
    fi
    test "$current" = "$branch_ref" || { echo 'COMMIT-STOP landed: branch moved'; exit 1; }
    tree_digest=$(set -o pipefail && git -c core.quotePath=true ls-tree -r --format='%(objectmode) %(objectname)%x09%(path)' "$landed" | git hash-object --stdin) || { echo 'COMMIT-STOP landed: tree unreadable'; exit 1; }
    test "$tree_digest" = "$i" || { echo "COMMIT-STOP landed: approved index $i differs from tree $tree_digest"; exit 1; }
    echo "COMMIT-VERIFIED $landed"
    rm "<file>" && rm -f "<log>" && git show --diff-merges=first-parent --name-status "$landed"
    ```

    Leave out the scan line only after step 2 finished in an earlier call.

    `<file>` and `<log>` are absolute scratch paths outside the repository. Quote a delimiter that cannot occur in the message.

    Run each check in a standalone subshell and save its status immediately, because an `if` condition or `||` suppresses `errexit` inside it. Keep the form's `errexit` handling and the shell's original `pipefail` setting. Give each check a fixed `<label>`, such as `check 1` and `check 2`, numbered in form order. Record which command each label names. Never paste command text into a diagnostic. Add no pipe or output filter around a check or the helper proof, so each keeps its own exit status. Without reuse, drop the reuse `if` block. With no checks, omit the entire check block, including the option save and restore.

    Use the original target and approved index from § *Caller-approved index*. Never paste a branch name into shell text. Precede `h=` with `test "$(pwd -P)" = <shell-quoted physical root> && test "$(git rev-parse --show-toplevel)" = <shell-quoted pinned root> || { echo 'COMMIT-STOP ordinary target unreadable: wrong checkout'; exit 1; }`. Replace `amend target` with `ordinary target` in diagnostics.

    **Task commit.** For `implement-task` only, replace the entire `git commit` line, also in a signing hand-over, with the block in `./references/workflow/task-delivery.md` § *Checkpoint and final commits* → **Task commit**. <!-- cold -->

    The re-checks run immediately before the commit and before any hand-over. Keep them inside the executed or handed-over command, including after any permission approval. Keep step 1's read call, the guarded command, and the step 2 message write inline. They are allowed exceptions to the multiline-program and discover-first rules in `../../CORE_RULES.md` § *Shell Commands*.

    Outside the signing hand-over, whenever the run ends with the message file on disk, name its absolute path and the log's, when a log exists. Say the user can delete them.

    For `COMMIT-STOP amend target unreadable`, `COMMIT-STOP ordinary target` or `COMMIT-STOP approved index`, report and stop without hand-over. For other stops, including missing proof or incomplete output, apply `./references/workflow/commit-edges.md` § *Stop classification*. <!-- cold -->

    Carry any explicit signing option into the guarded command and hand-over. Never substitute `--no-gpg-sign` in the commit or the hand-over, nor retry with it when a signature fails.

5. **Report** the verification commands, scopes, and results, then what was committed. Give step 4's full message and files. Require `COMMIT-VERIFIED` for the captured landed SHA. Report that SHA and tree comparison. Compare its message with the draft and its files with the snapshot's paths. Report any unexpected difference; what to do about it is the user's call.
