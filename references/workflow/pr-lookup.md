# Locating the PR a Follow-Up Acts On

**Scope `gh` to the reviewed repository.** A follow-up whose Reviewed line names `in <host>/<owner>/<repo>#<n>` takes that repository as the reviewed object's repository. Set `GH_HOST=<host>` and `GH_REPO=<host>/<owner>/<repo>` for every `gh` call the follow-up makes, the PR read included.

**Check the PR-form reviewed head.** Select the inputs by source:

- PR-form reviews in `fix-findings` and `triage-findings-verify`: take the repository, PR number and head SHA from **Reviewed** naming `in <host>/<owner>/<repo>#<n>`.
- PR comments in `fix-findings`, direct or through triage: take the repository and PR number from the canonical PR URL. Use the original fetch's closing `headRefName` and `headRefOid` (`../../skills/triage-findings/SKILL.md` § *Fetch*).

**`fix-findings` only:** before classification or any write, read each original PR with `gh api --hostname <host> repos/<owner>/<repo>/pulls/<n>`. Require both `.base.repo.full_name` and `.head.repo.full_name` to match that source's `<owner>/<repo>` case-insensitively. Take the nonempty `.head.ref` as the head branch. For comments and triaged reviews, require it to match the recorded `headRefName` exactly. On a failed read, fork, missing field or mismatch, stop the entire run and name the PR and cause.

Require `git merge-base --is-ancestor <head-sha> HEAD` to succeed using the original reviewed or fetched SHA, even if the PR has advanced. For `fix-findings`, also require `git branch --show-current` to equal the PR's head branch and a remote matching the PR's repository under § *The PR base*.

If checkout validation fails or lacks required inputs, stop before classification or edits. Name each failure, the expected head and current `HEAD`. Direct the user to a checkout at that head or a descendant. Only `fix-findings` also specifies the repository and PR head branch to use, the current branch and remotes with their URLs.

**Read the PR a PR-form review names.** When the Reviewed line names `in <host>/<owner>/<repo>#<n>`, take `<n>` as the selected number and skip the commit query below. Read it as below, adding `headRefOid`. The follow-up then applies its own OPEN and reviewed-head checks. A failed read stops the follow-up, naming the cause.

**Rerun a PR-form review.** When a Reviewed line names `in <host>/<owner>/<repo>#<n>`, name its fresh review as `/review-code https://<host>/<owner>/<repo>/pull/<n>`. `/review-code-triage-verify` takes the same URL. Name the URL, not `#<n>`, because `#<n>` resolves under gh's default repository, which may differ in another checkout.

**Find an open PR at the reviewed head SHA.** Use the reviewed object's repository:

```
gh api --paginate repos/{owner}/{repo}/commits/<head-sha>/pulls --jq '.[] | select(.state == "open") | select(.head.sha == "<head-sha>") | .number'
```

Require exactly one match. Preserve pagination and the exact `.head.sha` filter: associated PRs may contain the commit without standing at it. Do not substitute a capped `gh pr list` scan or the checkout's PR.

Read the selected number with `gh pr view <number> --json <fields>`. Every follow-up requests `number,title,url,state`, plus any fields its skill names. Both calls require `gh`; accept only state `OPEN`.

**Carry the selected PR number forward.** A caller that already matched the reviewed head passes that number instead of repeating discovery.

**Coming up short has two outcomes, selected by the consumer:**

- `publish-pr-review` stops and names the cause: missing `gh`, no GitHub remote, auth/network errors, non-OPEN state, multiple matches, or no match. Name all candidate numbers for multiple matches; do not choose one.
- `review-code` records missing PR context and continues reviewing the object's commits. Lookup failure does not block a standalone review. Supplied `review-pr-loop` context is scoped to one selected PR, so its lookup failures stop and a head move takes the loop's named retry outcome. A `#<n>` or PR URL argument also names one PR. A non-OPEN or failed read of that PR stops the review only in **Resolve the PR** (`../../skills/review-code/SKILL.md` § *Setup*). A failed read of its checks continues the review with CI unknown (`../engineering/review.md` § *Verification Scripts*).

For a stopping consumer, distinguish the two no-match cases and give the corresponding remedy:

- **GitHub lacks the head:** the commit lookup returns `No commit found for SHA`, as for an unpushed tip. Tell the user to push and rerun the follow-up; an unchanged reviewed head retains its review. This lookup authorizes no push.
- **GitHub has the head but no open PR stands at it:** the lookup succeeds with no exact-head match. Request a fresh review at the intended head; pushing cannot update the reviewed object.

Use this shared query except for four branch-based context lookups:

- **`review-code`**, `../../skills/review-code/SKILL.md` § *Setup*: use the current branch's `gh pr view` without a positional argument, including on an unpushed local tip. A branch review takes declared base and PR context from it, resolving that base per § *The PR base*. A range ending at current HEAD takes only PR context. Each call requests `state`; anything other than `OPEN` supplies no PR context/base. When `gh pr view` reports no pull request for the branch, Setup also reads fork status per § *Fork status at a head SHA*. A range ending elsewhere uses the SHA query above. A `#<n>` or PR URL argument names the PR directly, with every `gh` call scoped to its host and repository. `review-pr-loop` supplies its selected number and expected head to those reads and its periodic checks during review. A head move returns the loop's named retry outcome; other lookup failures stop that pass, except a failed periodic check, which retries at the next interval.
- **`triage-findings`**, `../../skills/triage-findings/SKILL.md` § *Fetch*: PR mode has no reviewed object; its object is the branch PR's threads. Use `gh pr view --json number,url,title,state` without a positional argument, requiring `OPEN`. `triage-findings-verify` and `fix-findings` execute that Fetch section instead of copying its query.
- **`review-pr-loop`**, `../../skills/review-pr-loop/SKILL.md` § *Setup*: with no argument, use `gh pr view` without a positional argument for the checked-out branch's PR, requiring `OPEN`; a number or URL names the PR directly. Setup carries that number, its host and repository, and each pass's refreshed expected head into `review-code`, `publish-pr-review`, helpers, and the watch. A named head move retries within the pass cap, preserving reviews already posted for the old head. A failed submission is never retried.
- **`update-pr-description`**, `../../skills/update-pr-description/SKILL.md` § *Target*: a description the skill drafts has no reviewed object. When § *Target* takes no target argument, use the current branch's `gh pr view` without a positional argument. An `OPEN` PR takes the skill's § *Drafting path*. A branch with no PR, a PR in another state, a missing `gh`, or a checkout whose remotes gh resolves to no GitHub host takes its § *No-PR path*, naming which. Tell these from a failed read by gh's message: `no pull requests found for branch` for a branch with no PR. For an unresolved host it is `no git remotes found`, `none of the git remotes configured for this repository point to a known GitHub host`, `none of the git remotes configured for this repository correspond to the GH_HOST environment variable`, or `set the GH_HOST environment variable to specify which GitHub host to use`. An auth or network error, or any other failed read, stops the run and names the cause. The two no-match remedies above do not apply to this lookup.

## Fork status at a head SHA

Read a head SHA's fork status with this form of the shared query. It keeps pagination and the exact `.head.sha` filter, drops the open-state filter, and emits each match's number and repositories:

```
gh api --paginate repos/{owner}/{repo}/commits/<head-sha>/pulls --jq '.[] | select(.head.sha == "<head-sha>") | [.number, .head.repo.full_name, .base.repo.full_name]'
```

A PR whose head repository differs from its base repository reads `isCrossRepository` true, whatever its state. A null head repository, as a deleted fork leaves, reads the same. Take fork status from these fields alone, with no `gh pr view` read and no `OPEN` requirement. This query supplies no PR context or selected number.

The endpoint returns only open and merged PRs. A closed unmerged fork PR is therefore a lookup miss. A review takes the miss default in `../engineering/review.md` § *Verification Scripts*.

## Confirmed non-fork heads

Only these cases establish a non-fork head for verifier execution:

- An OPEN PR at the reviewed head reading `isCrossRepository` false.
- On a branch, its OPEN PR reading `isCrossRepository` false whose head is an ancestor of the reviewed `HEAD`.
- The reviewed head is the checkout's `HEAD` and the repository has no remote.

## The PR base

**Match a remote to a PR's repository.** A remote matches when its URL normalizes to the PR's `<host>/<owner>/<repo>`. Normalize HTTPS, `ssh://`, and SCP-style SSH URLs, plus an optional `.git` suffix. For an SSH URL, replace its host with the `hostname` that `ssh -G <host>` reports, as `gh` does, so a config alias matches its real host. Then map a resolved hostname equal to `ssh.github.com`, ignoring case, to `github.com`, as `gh` does. Compare the normalized host, owner, and repo case-insensitively, as `gh` does.

Resolve a PR's declared base this way wherever a consumer compares against it:

1. Select the PR remote: the checkout's remote whose URL normalizes to the PR's `<host>/<owner>/<repo>` as above.
2. Run `git fetch --refmap= --no-tags <pr-remote> refs/heads/<baseRefName> && git rev-parse 'FETCH_HEAD^{commit}'` under `./pr-checkout.md` § *Hook-free checkout*. Take the printed SHA as the base SHA once `git ls-remote <pr-remote> refs/heads/<baseRefName>` names the same one, because another session's fetch can replace `FETCH_HEAD`. On a mismatch, repeat both commands once, because the branch can move between them. A second mismatch counts as a failed fetch, with both SHAs as its error, and so does a failed `git ls-remote`. The full ref keeps a same-named tag from standing in for the branch. Never compare against local `<baseRefName>` or `<pr-remote>/<baseRefName>` except under the standalone no-argument review's fallback below. With the empty `--refmap=`, the fetch updates neither ref.
3. Compute the merge-base with `git merge-base <base-sha> <head-sha>`.

A missing matching remote or a failed fetch takes the consumer's outcome:

- `publish-pr-review` stops. Name the remotes and their URLs when none matches, or the remote and Git's error when the fetch fails.
- `review-code` stops during Setup on the PR form and with supplied `review-pr-loop` context. During **Read the PR's checks**, any base resolution failure counts as a failed PR read (`../../skills/review-code/SKILL.md` § *Review pass*).
- A standalone no-argument review first tries `refs/remotes/<pr-remote>/<baseRefName>` when a remote matched, then `refs/heads/<baseRefName>`. Resolve each with `git rev-parse --verify <ref>^{commit}`; use the first resolved SHA as the base, marked possibly stale. Only when neither resolves use § *Local base*.
- `review-pr-loop`'s **Already reviewed** check matches no candidate, so the pass continues to step 2 (`../../skills/review-pr-loop/SKILL.md` § *The pass*).

## Local base

With no declared base to resolve, use local heuristics over `main`, `master`, `develop`, and `release/*`. For each name, take its remote-tracking refs, or the local branch when it has none, because a local branch can lag behind merged work. Use the ref with the fewest commits in `<ref>..HEAD`, taking the first listed on a tie. Skip a ref with none, because it leaves nothing to compare. Verify the commit count is reasonable. Fetch nothing.
