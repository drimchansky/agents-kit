# commit: Amendments, First Commits, Binary Paths, Scan, Separate Checks and Stops

Read the applicable section when its `commit` trigger fires. `commit §N` refers to that skill's process step. The inline scan, the separate checks call and both hand-over blocks are allowed inline exceptions to the multiline-program and discover-first rules in `../../CORE_RULES.md` § *Shell Commands*.

## Amend mode

Amend requires an existing HEAD and no active rebase, merge, cherry-pick, or revert. Capture the original HEAD SHA and branch hash using commit §4's block from `h=` through `b=`. For an attached HEAD, also record the name from `git symbolic-ref --short -q HEAD` and stop if that lookup fails. Run the snapshot commands yourself, then recheck the SHA and branch hash. A mismatch stops the run.

Read the original commit's full message, author, parents, and patch together with the staged diff. Inspect a merge commit against its first parent, and a root commit as its complete tree. Establish the prospective replacement's full change and file list from the original parent to the index, accounting for staged reversals.

Preserve the original message verbatim unless the user requests a change or staged additions make it misleading; a rewrite accounts for the complete replacement. Preserve the author, parents, and existing trailers, and add no attribution of your own. Do not use `--reset-author` or convert a merge into a single-parent commit.

With nothing staged, permit amend only for an explicitly requested message change; otherwise report that there is no requested change to apply. For a message-only amend, code checks are N/A; signing and configured hooks still run.

Run `commit`'s guard and verification gate over the prospective replacement, with these changes to its steps:

- **commit §1:** use the message selected above instead of drafting one.
- **commit §2:** use the complete replacement for message coverage.
- **commit §3:** run checks over the complete replacement. In the helper's proof, also pass `--base HEAD^1` where HEAD has a parent.
- **commit §4:** fill in the captured SHA and branch hash. A detached HEAD's branch hash is the hash of empty input. Keep `amend target` in diagnostics and add no checkout test before `h=`. Omit `unmerged=` through the index comparison. Run `git commit --amend -F "<file>"` instead. Skip `landed=` through `COMMIT-VERIFIED`, showing `HEAD` on the cleanup line. A message-only amend keeps both re-checks and the commit.
- **commit §5:** instead of `COMMIT-VERIFIED`, report the original and replacement SHAs and compare against the prospective replacement's full file list, parent list, author, and tree.

## First commit

For an unborn ordinary target only, substitute this for the `h=` line of commit §4 at capture and every recheck, including a signing hand-over. Compare against an empty captured SHA and require a root commit. Pass no `--base` in commit §3's helper proof.

```
unborn_ref=$(git symbolic-ref -q HEAD) || { echo 'COMMIT-STOP ordinary target unreadable'; exit 1; }
if git show-ref --verify --quiet "$unborn_ref"; then echo 'COMMIT-STOP ordinary target moved'; exit 1; else
    test "$?" -eq 1 || { echo 'COMMIT-STOP ordinary target unreadable'; exit 1; }
fi
h=
```

## Binary paths

`<object>` and `<path>` take commit §2's **Binary paths** values.

- **No blob**, such as a gitlink's `commit` or a failed lookup: read the path only with commit §1's path command minus `--text` and `<descendant spec>`.
- **Only the `HEAD` blob is binary:** never read the path's diff, which prints the old bytes. In place of each diff, hunk or added-lines read, read its staged blob with `git cat-file blob :0:<path>` and confirm its matches there.
- **Matches on a binary path:** count each `secret` match as a hit without reading it. Drop its `debug` matches unless `git cat-file blob :0:<path> | head -c 8000 | od -An -v -tu1 | awk '{ for (i = 1; i <= NF; i++) b[n++] = $i } END { u = (n > 1 && (b[0] b[1] == "255254" || b[0] b[1] == "254255")); for (i = 0; i < n; i++) if (b[i] == 0) z[i % 2]++; for (p = 0; p < 2; p++) if (n > 3 && z[p] * 4 >= n / 2 && z[1 - p] * 8 <= z[p]) u = 1; if (u) print "utf16"; else print "other" }'` prints `utf16`. It does for a UTF-16 byte-order mark, or when NULs fill at least a quarter of the code units at one byte parity and the other parity holds at most an eighth as many. Non-Latin text breaks exact alternation, since some of its code units hold no NUL or hold it at the other parity. Count each `debug` match on such a UTF-16 path as a hit without reading it.
- **Names:** the scan's name pattern misses many credential containers. Count every other added or modified binary path as a `credential file` hit when its name starts with `.env.` or suggests a private key, keystore, keyring or password database, such as `secring.gpg`.

## Inline scan

Run this whole block unchanged at the root, because a retyped pattern can miss a credential without any error.

The fence is a sanctioned copy per `references/maintenance/repository.md` § *Consumer lists*.

```sh
(
  set -o pipefail || exit 1
  export LC_ALL=C
  command git -c core.quotePath=false -c diff.relative=false diff --cached --name-status --no-renames --ignore-submodules=none |
    command awk -F '\t' '
      { print "coverage", $0 }
      $1 != "D" && tolower($2) ~ /(^"?|\/)(\.env(\..*)?|\.netrc|\.npmrc|\.pypirc|credentials?(\..*)?|secrets?(\..*)?|id_(rsa|dsa|ecdsa|ed25519)|[^\/]+\.(pem|key|p12|pfx|pk8|ppk|der|jks|keystore|bks|kdbx))"?$/ &&
          tolower($2) !~ /(^"?|\/)\.env(\.[^\/]*)?\.(example|sample|template)"?$/ {
        print "credential file", $2
      }' || exit 1
  command git -c core.quotePath=false -c diff.relative=false diff --cached --no-renames --text --no-ext-diff --no-textconv --no-color --src-prefix=a/ --dst-prefix=b/ --submodule=short -U0 |
    command tr '\000' '\001' |
    command awk '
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

## Separate checks call

When the checks may run past the host's maximum tool timeout, launch this call in background mode under `./shell-waiting.md` § *Shell commands*. Collect its output and exit status before classifying its ending. Use commit §4's scan line, message write and full check block, including the `errexit` save and restore and any reuse `if` block. Keep the redirects and `COMMIT-STOP` markers unchanged. An exit 0 with no marker continues to the guarded command; any other ending takes § *Stop classification*. Run the rest of commit §4 from `d=` through the final line, including ordinary landed-tree verification.

## Stop classification

Check first for a successful ordinary `git commit`, including `COMMIT-LANDED`, `COMMIT-STOP landed` or `COMMIT-VERIFIED` followed by a cleanup or display failure. Report **already landed**, the captured SHA if known, and the failed or missing proof. Include both digests on mismatch. If target identity failed, identify the SHA only as the observed tip. Stop without retry, amendment, hand-over or rollback. No message, path list or later health result replaces the tree comparison.

Otherwise classify by the marker or, when absent, by the call that stopped.

- **`COMMIT-STOP scan not clean`**: report the unsettled matches or the failed scan, and stop with HEAD and the index unchanged.
- **`COMMIT-STOP message write failed`**: report the failure and stop with HEAD and the index unchanged. Name the message file's path, since it may hold a partial message, and say they can delete it.
- **`COMMIT-STOP check failed`**: map the printed label to its command from your record. Report that command and its printed tail, and stop. Keep the message file and the log, and name the log's path.
- **`COMMIT-STOP staged set moved`**: report both digests and stop. Do not commit, print the hand-over block, or take a new snapshot.
- **`COMMIT-STOP staged set unreadable`**: report the failure and stop with HEAD and the index unchanged. Keep the message file, and name its path and any log's.
- **`COMMIT-STOP amend target moved`**: report both identities and stop. Do not amend and do not print the hand-over block.
- **`COMMIT-STOP task target unverified`**: report the failed guard and stop without hand-over.
- **`COMMIT-STOP task evidence unavailable`**: preserve the attempt directory and report the interruption without hand-over. Reconcile even if Git may already have succeeded.
- **`COMMIT-STOP commit failed`, with `Couldn't sign message` or `failed to write commit object` in git's output**: a signing failure. Keep the message file. Hooks may have changed state, so compare the printed lines with the re-check's values: the snapshot digest, plus the captured HEAD and branch name in amend mode. For every ordinary call, rerun commit §4's checks from `d=` through the index comparison against the original inputs. Only when all checks match and no commit landed, hand over the mode-correct block below and end the run. Otherwise report the drift and stop without offering a command for an unchecked state.
- **`COMMIT-STOP commit failed` otherwise**, such as a hook rejection: report git's output and stop, keeping the message file.
- **Unsuccessful separate checks call with no marker**: report that the checks were interrupted before this run attempted a commit.
- **Guarded command interrupted without decisive evidence**: report that the commit outcome is uncertain. Treat a matching message or file list as inconclusive.

For either interruption, read HEAD, branch, and the staged digest. Report the observed state and any drift from the recorded state. Keep any remaining message file and log and name their paths. Stop without re-running either call.

## Signing hand-over

For every ordinary call, including standalone, print commit §4's lines from `d=` through `COMMIT-VERIFIED` inside a subshell. Fill in the absolute message path and original snapshot, target and approved index. Include the landed SHA capture and tree comparison. Warn that a post-commit stop means the commit already landed and must not be retried.

For `implement-task`, first verify the signing failure against the guarded call's saved nonzero Git status and diagnostics, then rerun the task guard. If either check fails, stop without hand-over. Otherwise include the **Task commit** block (`./task-delivery.md` § *Checkpoint and final commits*) in those lines with a fresh `<call>` subdirectory inside the attempt directory. Keep its inner subshell and `exec git commit`, so `commit.pid` names the block's own commit process rather than the user's shell.

In amend mode, print this block instead, also filling in the captured HEAD SHA and branch hash:

```
(
    d=$(set -o pipefail && git diff --cached | git hash-object --stdin) || { echo 'staged set unreadable - nothing amended'; exit 1; }
    test "$d" = <snapshot digest> || { echo 'staged set or amend target moved since the draft - nothing amended'; exit 1; }
    h=$(git rev-parse --verify HEAD) || { echo 'amend target unreadable: HEAD - nothing amended'; exit 1; }
    if branch_ref=$(git symbolic-ref -q HEAD); then
        branch_ref+=$'\n'
    else
        branch_status=$?
        test "$branch_status" -eq 1 || { echo "amend target unreadable: branch lookup exited $branch_status - nothing amended"; exit 1; }
        branch_ref=
    fi
    b=$(printf '%s' "$branch_ref" | git hash-object --stdin) || { echo 'amend target unreadable: branch hash - nothing amended'; exit 1; }
    test "$h" = <captured sha> && test "$b" = <captured branch hash> || { echo 'staged set or amend target moved since the draft - nothing amended'; exit 1; }
    git commit --amend -F "<absolute path to the message file>"
)
```

Never paste a branch name into the command. Never hand over the ordinary command for an amendment. On Claude Code the user runs the block by prefixing `!`, which is prompt syntax and never part of the command. The hand-over commits nothing and removes nothing, and the run ends there without commit §5. Name the paths of the message file and any log, and say they can delete them once the commit lands.
