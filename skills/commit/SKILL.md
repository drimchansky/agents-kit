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

## Caller-approved index

For every `fix-findings` or `implement-task` call, including recovery, require the caller's approved index digest. A PR-bound call also requires the pinned root, expected HEAD SHA and branch hash. Keep these inputs out of the message.

Run all ordinary commands at the checkout root. Before inspecting the staged change, the caller runs step 4's `unmerged=` through `i=` and records `printf '%s\n' "$i"`'s output. Repeat after all staged proofs. Only a match approves that digest. Reject unmerged or intent-to-add entries. Hash every mode, full object ID and Git-quoted path, including binary files. Keep identical quoting on both listings, even for paths containing newlines.

For every ordinary commit, keep the PR target when supplied. Otherwise capture the absolute checkout root, HEAD and branch hash using step 4's target reads. For standalone calls only, take the approved index digest yourself immediately before the snapshot, using the same procedure. Require full hex digests in the repository's object format.

On resuming a PR-bound call, first return to the caller's recovery under `./references/workflow/fix-findings-recovery.md` § *Pending batch commit*. <!-- cold -->

Check the original target and approved index before and after taking the snapshot and after every pre-commit pause. Use step 4's comparisons. On missing, unreadable or mismatched proof, report and stop. Never adopt a new digest, fall back to standalone mode or offer a signing hand-over on failure.

## Amend mode

Use amend mode only when the user explicitly asks to amend the latest commit, through `--amend` or natural language. A plain commit request keeps ordinary mode. Amend requires an existing HEAD and no active rebase, merge, cherry-pick, or revert. Discard any snapshot preprocessed at skill load. Capture the original HEAD SHA and branch hash using step 4's block from `h=` through `b=`. For an attached HEAD, also record the name from `git symbolic-ref --short -q HEAD` and stop if that lookup fails. Run the snapshot commands yourself, then recheck the SHA and branch hash. A mismatch stops the run.

Read the original commit's full message, author, parents, and patch together with the staged diff. Inspect a merge commit against its first parent, and a root commit as its complete tree. Establish the prospective replacement's full change and file list from the original parent to the index, accounting for staged reversals.

Preserve the original message verbatim unless the user requests a change or staged additions make it misleading; a rewrite accounts for the complete replacement. Preserve the author, parents, and existing trailers, and add no attribution of your own. Do not use `--reset-author` or convert a merge into a single-parent commit.

With nothing staged, permit amend only for an explicitly requested message change; otherwise report that there is no requested change to apply. The guard and verification gate run scoped to the prospective replacement. For a message-only amend, code checks are N/A; signing and configured hooks still run.

## Staged-set snapshot

Discard any preprocessed snapshot. Run these commands under the applicable ordinary or amend guards. Stop on either failure. The first line is the staged-set digest. Every line after it is one staged path.

```
(set -o pipefail && git diff --cached | git hash-object --stdin) || exit 1
git diff --cached --name-only
```

Require a bare hex digest (40 characters in a SHA-1 repo, 64 in a SHA-256 one). Never treat a missing snapshot as an empty staged set.

**Check an empty-input digest** (`e69de29bb2d1d6434b8b29ae775ad8c2e48c5391`, or `473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813` in a SHA-256 repo) with `git diff --cached --quiet`. Exit `0` means nothing staged. On exit `1`, rebuild the snapshot under the same guards. Report any other error and stop.

## Preconditions — stop if unmet

- **Something must be staged**, except for the explicit message-only amendment above. Resolve an empty snapshot with the empty-digest check before applying that exception. An ordinary commit with an exit-0 `git diff --cached --quiet` stops with nothing committed.

## Process

1. **Account for each staged path and draft the message.**

    **Caller check before invocation.** After staging, the caller captures the staged-set digest under § *Staged-set snapshot*. Require `git diff --cached --name-only --no-renames --ignore-submodules=none -z` at the root to match exactly the attributed paths. Include deletions and both sides of renames. Read `git diff --cached --no-renames --text --no-ext-diff --no-textconv --no-color -- <path spec> <descendant spec>` only for paths also holding user changes. Form `<path spec>` as `:(literal)<path>` and `<descendant spec>` as `:(exclude,literal)<path>/`, so paths under a directory of the same name stay out. Fill in the literal path, decoding a Git-quoted name such as `"code/tab\tname.js"` first, and shell-quote each spec so `$`, backticks and quotes in a name stay literal. Verify only attributed hunks are staged. Apply step 2's **Binary paths** before each read. For a binary path, compare its staged index entry, or its absence for a deletion, instead of reading its diff.

    Match each staged blob, mode or deletion against the verified change set's final after-state, excluding user hunks. Do this even when step 3's manifest hash and `index` proof pass. That proof governs only check reuse. Stop on any uncertainty or mismatch. Pass this skill the staged-set digest, a description of the staged changes and the shared paths, those also holding user changes. When the caller's once-per-run suites fall due at this commit and have not run on its staged bytes, also name those suites. Require that staged-set digest to match this skill's snapshot.

    **Initial reads.** Batch these in one call, separated by newlines. Give each required read an explicit failure exit, such as `|| exit "$?"`.

    - `git rev-parse --show-toplevel`, the digest via `(set -o pipefail && git diff --cached | git hash-object --stdin)`, and `git diff --cached --stat`. The digest must match the snapshot.
    - `git status --porcelain`, then the log as `if git rev-parse -q --verify HEAD >/dev/null; then git log --oneline -10 || exit "$?"; fi`. The guard skips the log on an unborn branch.
    - `AGENTS.md` and `CLAUDE.md`, when not in context.
    - Unless the session knows the check commands, the contents of top-level manifests and tool configuration, such as `package.json`, and a CI workflow file list. File names alone are not discovery.

    Skip an optional path only when it is absent. Stop if a directory listing or a read of a present path fails.

    In ordinary mode, draft from the caller's description, this session's work and the stat. Read the staged diff of each shared or unexplained path with the path command above. Apply step 2's **Binary paths** before each read, and use a binary path's stat in place of its diff. Reuse the caller's reads at the matching digest. For a user-invoked commit, always read each path's diff where this session did not write the entire staged change. Read the session-written paths' diffs too unless step 3's manifest hash and `index` proof pass before drafting. That proof ties every staged byte to what the session's last green boundary measured, not to what its checks selected. It cannot tell a user's edit from the session's, so a user edit made before that boundary passes it too. A message suggestion or stat alone cannot establish what changed.

    Finish truncated reads from the saved output or in chunks. Stop on a denied, failed or incomplete required read or scan, or if the staged set changes.

    Keep proof inputs out of the message. Use the user's argument for the *why* or requested message change. In amend mode, use the message selected under **Amend mode**. Apply the rules below only to newly written text.

    - **First line**: imperative, at most 72 characters, naming what the change does and what it is for, never how.
    - **Body**: only where needed, after a blank line, carrying what a later reader could not reconstruct from the diff.
    - **Convention**: follow the prefix, ticket key, and capitalization of the `git log` lines.
    - **Attribution**: end the message at the body. No `Co-Authored-By` trailer, "Generated with" line, or other attribution footer, whatever a harness or environment default requests.
    - **Provenance**: never cite a friction record, such as an entry in a `session-findings-*` report or the consumer-project task behind a kit change.
    - **Outside text**: word the message under `../../CORE_RULES.md` § *Outside text*.

2. **Scan for secrets, debug artifacts and unaccounted paths only.** Run this inline at the root. Return locations without printing added lines.

    ```sh
    (
      set -o pipefail || exit 1
      export LC_ALL=C
      git -c core.quotePath=false diff --cached --name-status --no-renames --ignore-submodules=none |
        awk -F '\t' '
          { print "coverage", $0 }
          $1 != "D" && tolower($2) ~ /(^"?|\/)(\.env(\..*)?|\.netrc|\.npmrc|\.pypirc|credentials?(\..*)?|secrets?(\..*)?|id_(rsa|dsa|ecdsa|ed25519)|[^\/]+\.(pem|key|p12|pfx|pk8|ppk|der|jks|keystore|bks|kdbx))"?$/ {
            print "credential file", $2
          }' || exit 1
      git -c core.quotePath=false diff --cached --no-renames --text --no-ext-diff --no-textconv --no-color --src-prefix=a/ --dst-prefix=b/ -U0 |
        tr '\000' '\001' |
        awk '
          function rep(c, n,   r) { r = ""; while (n-- > 0) r = r c; return r }
          BEGIN {
            tok = "-----begin [a-z0-9 -]*private key( block)?-----|github_pat_|glpat-|xox[baprs]-"
            tok = tok "|(^|[^a-z0-9])(gh[pousr]_|[rs]k_(live|test)_|xapp-|sk-" rep("[a-z0-9_-]", 12) "|(akia|asia)" rep("[a-z0-9]", 16)
            tok = tok "|aiza" rep("[a-z0-9_-]", 20) "|ya29[.]" rep("[a-z0-9_-]", 20) "|hf_" rep("[a-z0-9]", 20) "|npm_" rep("[a-z0-9]", 10) ")"
            tok = tok "|://[^/[:space:]:@]+:[^/[:space:]@]+@|bearer[[:space:]]+" rep("[a-z0-9._~+/=-]", 16)
            tok = tok "|eyj[a-z0-9_-]+[.]eyj|hooks[.]slack[.]com/services/"
            tok = tok "|<(pass(word|wd)?|secret|token|(api|access|account|private)[_-]?key)>[^<[:space:]]"
          }
          /^diff --git / { file = $0; hunk = 0; next }
          !hunk && /^\+\+\+ "?b\// { file = substr($0, 5); sub(/b\//, "", file); sub(/\t$/, "", file); next }
          /^@@ / { line = $3 + 0; hunk = 1; next }
          hunk && (/^ / || $0 == "") { line++; next }
          hunk && /^\+/ {
            r = tolower(substr($0, 2))
            s = r
            gsub(/\001/, "", s)
            sub(/^(\377\376|\376\377|\357\273\277)/, "", s)
            if (r ~ tok || s ~ tok ||
                s ~ /(pass(word|wd)?|token|secret|authorization|(api|access|account|private)[_-]?key)[a-z0-9_-]*["\047[:space:]]*[:=][[:space:]]*[^[:space:]]/)
              print "secret", file, line
            if (s ~ /(^|[^a-z0-9_$])(console[[:space:]]*\.[[:space:]]*(log|debug|trace)|debugger)([^a-z0-9_$]|$)|(^|[^a-z0-9_$.])(print|breakpoint|dbg!)[[:space:]]*\(|pdb[.]set_trace|binding[.]pry/ ||
                tolower(file) !~ /\.(md|mdx|txt)"?[[:space:]]*$/ &&
                (tolower(file) !~ /\.(c|h|cc|cpp|hpp|m|cs)"?[[:space:]]*$/ ||
                  s !~ /^[[:space:]]*#(define|undef|if|ifn?def|elif|else|endif|include|import|pragma|error|warning|line)([^a-z0-9_]|$)/) &&
                s !~ /^[[:space:]]*(--[^[:space:]]|\*[[:space:]]*@)/ &&
                s ~ /^[[:space:]]*(\/\*|<!--|\/\/|#|--|\*).*([(){};=]|=>|[[:space:]](return|import|from|def|class|const|let|var|if|for|while|throw)[[:space:]])/)
              print "debug", file, line
            line++
          }'
    )
    ```

    **Binary paths.** Before reading any path's diff or hunk, check whether it is binary. A path is binary when its blob holds a NUL byte in its first 8000 bytes, whatever its diff attributes say. Judge a staged path by its staged blob, `<object>` being `:0:<path>`, and a deletion by its `HEAD` blob, `<object>` being `HEAD:<path>`. Fill in `<path>` as for step 1's path command. When `git cat-file -t <object>` prints `blob`, count with `git cat-file blob <object> | head -c 8000 | LC_ALL=C tr -cd '\000' | wc -c`; a nonzero count means binary. Any other result, such as a gitlink's `commit` or a failed lookup, leaves the path unknown. Read an unknown path only with step 1's path command minus `--text`. Also check the `HEAD` blob of a path in both `HEAD` and the index, since staged text can replace a binary blob. When only that `HEAD` blob is binary, never read the path's diff, which prints the old bytes. In place of each diff, hunk or added-lines read, read its staged blob with `git cat-file blob :0:<path>` and confirm its matches there. Never read a binary path's diff or hunks. Count each `secret` match on it as a hit without reading it. Drop its `debug` matches unless `git cat-file blob :0:<path> | head -c 8000 | od -An -v -tu1 | awk '{ for (i = 1; i <= NF; i++) b[n++] = $i } END { u = (n > 1 && (b[0] b[1] == "255254" || b[0] b[1] == "254255")); for (i = 0; i < n; i++) if (b[i] == 0) z[i % 2]++; for (p = 0; p < 2; p++) if (n > 3 && z[p] * 4 >= n / 2 && z[1 - p] * 8 <= z[p]) u = 1; if (u) print "utf16"; else print "other" }'` prints `utf16`. It does for a UTF-16 byte-order mark, or when NULs fill at least a quarter of the code units at one byte parity and the other parity holds at most an eighth as many. Non-Latin text breaks exact alternation, since some of its code units hold no NUL or hold it at the other parity. Count each `debug` match on such a UTF-16 path as a hit without reading it. The name pattern misses many credential containers, so also judge the name of every other added or modified binary path. Count a name that suggests a private key, keystore, keyring or password database, such as `secring.gpg`, as a `credential file` hit.

    Count each `credential file` match as a hit without reading the path, binary or not. For each other line match, read only its surrounding staged hunk. Confirm secret-looking values, debug statements and commented-out code blocks. Only a match that read confirms is a hit; drop the rest without asking. Compare every `coverage` path with the draft, including paths with no additions. In amend mode use the complete replacement for message coverage. Count each unexplained path as an `unaccounted path` hit, without a line. A named change covers the lockfiles, snapshots and generated files it regenerates.

    The scan cannot match every credential form, debug statement or commented-out code block. Read the added lines of every staged non-binary path whose diff step 1 did not read, using step 1's path command with `-U0`. For a path whose `HEAD` blob alone is binary, read its staged blob as **Binary paths** directs. A deletion adds none, so skip it. Count each credential found as a `secret` hit, and each debug statement or commented-out code block as a `debug` hit, at its path and line.

    On a hit, first write the message file as step 4 writes it, in a call of its own, so a "no" can name it. Then ask one question listing every hit with its path, line when applicable and all matching categories. Omit secret values. Ask whether to commit anyway. Run no part of step 4 until the answer is "yes". If the structured question interface is unavailable, ask through an available conversational channel. If no channel can receive the answer in this run, state the findings and stop with HEAD and the index unchanged; retain and name the message file.

    **On a "no", stop.** HEAD and the index stay as they are, and the message file stays with them; name its path and say they can delete it. On a "yes", or with no confirmed hit, continue.

3. **Verification gate: choose the checks step 4 runs.** Use the check commands step 1 found or the session knows. A check class the project does not expose is `N/A`; do not install or invent one.

    **Boundary reuse.** When another skill invokes `commit`, consider only the manifest path and id it supplied. Without them, run the applicable checks. For both skill and user invocations, exclude boundaries whose manifest line carries `; ineligible for commit reuse: local-only permissions` (`./references/engineering/verification.md` § *What a boundary records*), even if the helper passes. <!-- cold -->

    A passing boundary covers each check class it ran or reused at the scope it recorded. It covers only the staged paths on that boundary's own selection list, named in this session's record of it (`./references/engineering/boundary-scope.md` § *Reference and delta*). Treat every other staged path as uncovered, including paths an earlier boundary selected. Without that list, reuse covers nothing. Reuse also never covers a command that `./references/engineering/boundary-scope.md` § *CI-green start* → **Input eligibility** counts as reading environment values, tags or other refs, or whose documented inputs include commit metadata or ancestry, because neither proof below measures them. Run such a command. Its git-ignored inputs need no rerun, since the supplement comparison below measures them. Accept the recorded scope even when discovery names a broader command for the same checks. Require both proofs in the check block for either invocation.

    - **Its manifest.** A user-invoked run (either door of `./references/workflow/skill-conventions.md` § *The invocation gate*) takes the `manifest written` line of this session's last recorded code boundary: a path and its id (`./references/engineering/verification.md` § *What a boundary records*). <!-- cold -->
      That boundary must be green, and no code boundary this session may have recorded a command `not run in-session`. A command recorded `narrowed by project declaration` counts as covered. A manifest path in a user-invoked run's argument counts only when it names that same manifest.
      For either invocation, require this session's matching record of a successful post-run omitted-path proof. Verify the original manifest, selection list and supplement digests and compare every supplemental entry under `./references/engineering/boundary-scope.md` § *Reference and delta*.
    - **The helper's proof.** `node <kit-root>/scripts/worktree-merge.ts index <tree> --baseline <manifest> --base HEAD` exits 0, `<tree>` being the repository's top level. This compares full live file permissions with the manifest and Git modes with the index. Before the first commit, pass no `--base`. In amend mode, also pass `--base HEAD^1` where HEAD has a parent.
      Resolve `<kit-root>` per `./references/workflow/task-store.md` § *Resolving `<kit-root>`*; CLI contract: `./references/scripts/worktree-merge.md`. <!-- cold -->

    On any other outcome, or with the helper unavailable, reuse covers nothing. Record the reuse in step 5 as `reused boundary <manifest>`, with that boundary's commands and scopes, and any `narrowed by project declaration` line.

    A caller's boundary may carry a command `not run in-session`. Honor the caller's empty selections and deferrals while the proof holds. Never count them as passing checks.

    Choose the command, scope, and mode for every applicable test, lint, formatting, typecheck, build, and other required check that reuse leaves uncovered. Step 4's form runs them, or a call under **Separate checks call** does. Choose non-watch, non-fixing mode. Use the formatter's check mode, never `--write` or `--fix`. Never update snapshots or stage a check's output. Leave the runner's cache on (`./references/engineering/boundary-scope.md` § *Never disable the runner's cache*). A configured applicable command that is missing, cannot run, or exits non-zero blocks both commit and hand-over.

    Run each check class reuse does not cover over every staged path, and each covered class over the staged paths outside its selection. Step 4's fallback uses every staged path. For amendments, use the complete prospective replacement. Include both sides of renames and the former paths of deletions. Apply `./references/engineering/boundary-scope.md` § *Per check class* and § *Widening* to those paths. Keep the caller's boundary timing for suites that cannot be narrowed. When the caller names once-per-run suites due at this commit and the `index` proof fails, run them in the isolated copy below. At a standalone commit, run any applicable suite that cannot be narrowed and that reuse does not cover.

    The checks must evaluate the index contents behind the snapshot digest. Use an isolated copy built from staged bytes and Git modes when local permissions preclude reuse. Do the same when a runner would consume differing unstaged or untracked bytes. Never stage, stash, reset, or overwrite the user's work to make that view. If the staged tree cannot be checked safely, report the mismatch and stop.

    **Separate checks call.** Use one when running the checks and committing in one call may approach the tool call's timeout cap. Include covered checks that run if reuse fails and uncovered checks. Use the project's documented or previously observed check times when available. Without that timeout risk, the guarded command runs the checks itself. When a separate checks call applies, run it under `./references/workflow/commit-edges.md` § *Separate checks call*. <!-- cold -->

4. **Run one guarded command**, after any **Separate checks call** from step 3. Give each foreground call an explicit tool timeout that covers all checks it could run, including checks after failed reuse. Use up to the host's maximum, such as 600000 ms for Claude Code's Bash tool. Fill in this form:

    ```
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

    `<file>` and `<log>` are absolute scratch paths outside the repository. Quote a delimiter that cannot occur in the message.

    Run each check in a standalone subshell and save its status immediately. Putting the subshell in an `if` condition or before `||` suppresses `errexit` inside it. Disable `errexit` in the parent while collecting check statuses. Apply its original setting inside each subshell and restore it in the parent after checks pass. Keep the shell's original `pipefail` setting for checks. Redirect the whole subshell to `<log>` and print its tail only on failure. Give each check a fixed `<label>`, such as `check 1` and `check 2`, numbered in form order. Record which command each label names. Never paste command text into a diagnostic. Add no pipe or output filter around a check or the helper proof, so each keeps its own exit status. Without reuse, drop the reuse `if` block. With no checks, omit the entire check block, including the option save and restore.

    Never paste a branch name into shell text. Adapt the form by mode.

    - **Amend:** fill in the SHA and branch hash from **Amend mode**. A detached HEAD's branch hash is the hash of empty input. Omit `unmerged=` through the index comparison. Run `git commit --amend -F "<file>"` instead. Skip `landed=` through `COMMIT-VERIFIED`, showing `HEAD` on the cleanup line. A message-only amend keeps both re-checks and the commit.
    - **Ordinary:** use the original target and approved index from § *Caller-approved index*. Precede `h=` with `test "$(pwd -P)" = <shell-quoted physical root> && test "$(git rev-parse --show-toplevel)" = <shell-quoted pinned root> || { echo 'COMMIT-STOP ordinary target unreadable: wrong checkout'; exit 1; }`. Replace `amend target` with `ordinary target` in diagnostics.

    For an unborn ordinary target only, substitute this for the `h=` line at capture and every recheck. Compare against an empty captured SHA and require a root commit.

    ```
    unborn_ref=$(git symbolic-ref -q HEAD) || { echo 'COMMIT-STOP ordinary target unreadable'; exit 1; }
    if git show-ref --verify --quiet "$unborn_ref"; then echo 'COMMIT-STOP ordinary target moved'; exit 1; else
        test "$?" -eq 1 || { echo 'COMMIT-STOP ordinary target unreadable'; exit 1; }
    fi
    h=
    ```

    **Task commit.** For `implement-task` only, replace the entire `git commit` line with this block. Expand the guard under `./references/workflow/task-delivery.md` § *Checkpoint and final commits* → **Task guard**. Safely encode the saved values and the fresh absolute `<call>` subdirectory inside the attempt directory. Keep `exec git commit` as the subshell's last command, so `commit.pid` names the committing process. <!-- cold -->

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

    The re-checks run immediately before the commit and before any hand-over. Keep them inside the executed or handed-over command, including after any permission approval. Keep step 1's read call, the step 2 scan, the guarded command, and the step 2 message write inline. They are allowed exceptions to the multiline-program and discover-first rules in `../../CORE_RULES.md` § *Shell Commands*.

    Outside the signing hand-over, whenever the run ends with the message file on disk, name its absolute path and the log's, when a log exists. Say the user can delete them.

    For `COMMIT-STOP amend target unreadable`, `COMMIT-STOP ordinary target` or `COMMIT-STOP approved index`, report and stop without hand-over. For other stops, including missing proof or incomplete output, apply `./references/workflow/commit-edges.md` § *Stop classification*. <!-- cold -->

    Carry any explicit signing option into the guarded command and hand-over. Never substitute `--no-gpg-sign` in the commit or the hand-over, nor retry with it when a signature fails.

5. **Report** the verification commands, scopes, and results, then what was committed. Give step 4's full message and files. In ordinary mode, require `COMMIT-VERIFIED` for the captured landed SHA. Report that SHA and tree comparison. Compare its message with the draft and its files with the snapshot's paths. In amend mode, report the original and replacement SHAs and compare against the prospective replacement's full file list, parent list, author, and tree. Report any unexpected difference; what to do about it is the user's call.
