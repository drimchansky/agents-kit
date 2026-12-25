---
name: review-pr-loop
description: Use when asked to watch a PR until it is clean. Posts findings and watches pushes. Approves eligible changes automatically. Leaves high-risk approval to an eligible reviewer on GitHub unless you state an approval condition at the start. Removes any review worktree it adds once clean.
argument-hint: '[PR number or URL; defaults to the PR of the checked-out branch]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. This is an engineering skill: also read `./references/engineering/rules.md` and apply it on top of the core.

**Model invocation:** requires a confirmed proposal (`./references/workflow/skill-conventions.md` § *The invocation gate*).

Composite over one PR: review it (`review-code`), publish available findings (`publish-pr-review`), settle CI, then watch the head until a pass is clean.

Invocation by command or confirmed proposal authorizes the named writes and reviews for the PR Setup resolves (`./references/workflow/skill-conventions.md` § *The invocation gate*). **Publish** pins `publish-pr-review` step 4's picker for every submission, including a second submission within one pass. Edit no code, title, PR state, or merge.

Setup may add one worktree and create its local `<review-branch>` if absent, setting that branch's upstream on a fork PR. Setup and **Sync** may fetch `refs/pull/<number>/head`, and **Sync** may fast-forward that branch. **Already reviewed**, `review-code`, and `publish-pr-review` may fetch the PR base (`./references/workflow/pr-lookup.md` § *The PR base*). Remove only an added worktree, on a clean ending, failed populate step, or **Sync** fall-through. Make no other repository writes.

PR checks replace local lint, typecheck, and tests. Keep any candidate reproduction bounded in scratch under `./references/engineering/review.md` § *Verification Scripts*, including its fork restrictions.

## Host

Launch and collect the check poll and watch through `./references/workflow/delegated-waiting.md` § *Shell commands*. The check poll and the watch take the default silence interval. The check poll keeps it despite its own deadline, because a `gh` read inside it can block past that deadline (`./references/workflow/delegated-waiting.md` § *Manual watch*). If the host's named shell tools are unavailable, stop under § *Output* and name the missing capability. When the silence watch for the check poll or the watch is missing, denied, or failed, do not run that program unwatched. If it was launched, stop it under `./references/workflow/delegated-waiting.md` § *Per-host primitives*, including its cooperative-termination fallback. Then stop under § *Output* and name the missing watch.

## Setup

- Resolve the PR once. A request that names several PRs stops here with one question: which PR this session loops on. Say that each other PR needs a loop in its own session, because this loop tracks one head and one watch. With a number or URL, read that PR; with no argument, read the checked-out branch's. Use `gh pr view <target> --json number,title,url,state,headRefOid,headRefName,baseRefName,isCrossRepository`. Require `OPEN`, naming any other state and stopping.
- Read the run's tier once per `./references/engineering/review.md` § *Published tier*.
- Read the run's ignored checks: resolve `review.ignoredChecks` per `./references/engineering/review.md` § *Stored defaults*, then apply each change the user makes while the loop runs (§ *Check release*). Every checks read under that file's § *Verification Scripts*, as in step 1 **Already reviewed** and step 3 **CI snapshot**, applies the current list. § *Check poll* and § *The watch* receive it as `<ignored-checks>` and leave those checks out.
- A model-invoked run (`./references/workflow/skill-conventions.md` § *The invocation gate*) proposes the run here as one question. Nothing is searched, fetched, added, or posted before the confirmation; a user-invoked run has passed it. The question names:
  - the PR by number and title;
  - the home search below, where the current checkout is not this repository;
  - the worktree it would add where no checkout holds the branch, with the local branch and fork upstream config that come with it;
  - the `refs/pull/<number>/head` fetches, fast-forwards, and base-branch fetches each pass makes;
  - the worktree's removal on a clean ending or after a failed populate step, or when it cannot reach the PR head and the run moves to the next matching checkout, which may add one there;
  - the reviews it will post from your account, including findings before CI settles.
  - the run's tier, which each pass publishes. When that tier is wider than `Critical/Major only`, add that each pass publishes it until a review of yours here has published that tier or one including it, and Critical/Major only afterward. Also add that the tier covers only commits after your last review on this PR, where one exists, unless step 2 **Review** runs in full for an approval condition. Name `/review-code` without `-i`, then `/publish-pr-review` with the same tier instruction, as the route that covers the whole PR;
  - each check the run ignores: **Already reviewed** and **CI snapshot** read it as skipped. A pending ignored check alone starts no check poll. Neither the check poll nor the watch waits while it is pending;
  - automatic approval on an eligible low- or standard-risk pass, as a comment on your own PR. Without an approval condition, a clear high-risk pass posts a comment even without findings and leaves approval to an eligible reviewer on GitHub. Quote a condition already stated and say whether it covers a high-risk PR. With none stated, say that a condition added in the answer covers one too.
- Settle the run's approval condition after any confirmation, because the confirming answer can state one (`./references/engineering/review.md` § *Approval condition*). Retain the user's exact words, or `none`. Record each later change after them, because only the words at the start can permit approval at `high`. While the condition requires a check by name, leave that check out of the run's ignored checks, because the user asked for its result. A later release of that check (§ *Check release*) waives the requirement, because it is the user's newer word on the same check. Record that waiver with the condition's later changes, so **Publish** passes it on.
- Parse `<host>/<owner>/<repo>` from the selected PR URL. Set `GH_HOST=<host>` and `GH_REPO=<host>/<owner>/<repo>` for every later `gh` call, background process, helper, and sibling skill. Do not change GitHub CLI configuration.
- Name the review branch: `headRefName` for a same-repository PR, and `pr-<number>` for a fork PR (`isCrossRepository` true), whose branch name can collide with yours.
- Require a local checkout whose remote normalizes to the exact selected `<host>/<owner>/<repo>` under `./references/workflow/pr-lookup.md` § *The PR base*. Try the current checkout first. If it does not match, search with `find "$HOME" -maxdepth 5 -type d -name '<repo>' -not -path '*/node_modules/*' -not -path '*/.*'`. Keep each hit where `git -C <hit> remote -v` has that exact normalized identity. Reduce each kept hit to the first entry of its `git worktree list --porcelain`, then deduplicate. Where none survives, ask for a path and offer none. Otherwise rank the survivors by the review branch's state and continue in the first without asking. First come survivors where a non-prunable worktree whose `branch` is `refs/heads/<review-branch>` has empty `git status --porcelain`, run under `./references/workflow/pr-checkout.md` § *PR checkout*. Next come survivors with a local `<review-branch>` that no worktree holds, then survivors with neither, then the rest. Break ties within a rank by sorted absolute path. Announce the pick as one progress line: `🔵 In progress: checkout <path>; also matched <other paths>`, dropping `; also matched <other paths>` when one survives. Every picked or named path came from the search.
- Resolve the main checkout as the first entry of `git worktree list --porcelain`, read from the current checkout.
- Resolve the PR remote using the same exact normalized `<host>/<owner>/<repo>` identity. Where none does, stop naming the remotes and their URLs.
- Require a checkout on the review branch because `review-code` reviews the current branch for an approval verdict. Use a non-prunable worktree whose `branch` is `refs/heads/<review-branch>`, including the main checkout. Ignore unrelated prunable entries. Where a prunable entry names the review branch or the planned path below, stop and name `git worktree prune` for the user to run.
- **Head fetch.** The worktree add below and **Sync** both take the PR head this way. Run `git fetch <pr-remote> refs/pull/<number>/head && git rev-parse 'FETCH_HEAD^{commit}'` under `./references/workflow/pr-checkout.md` § *Hook-free checkout*. That ref reaches same-repo and fork heads alike. A failed fetch stops the run, naming the remote and Git's error. The printed SHA is `<fetched-head>`. Where it differs from the latest `headRefOid`, repeat that PR read once, because the PR can move after it. Where they still differ, stop naming both. Later commands take `<fetched-head>`, because another session's fetch can replace `FETCH_HEAD`.
- Where none holds the branch, add one at `<main-checkout-path>.worktrees/<number>-<slug>`, `<slug>` being `headRefName` after its last `/`. PR 345 on `fix/ledger-invalidation-safe-rebuild` gives `345-ledger-invalidation-safe-rebuild`. Where that path exists and is not an empty directory, stop and name what occupies it. Both cases below run **Head fetch** first. A failed or refused `git worktree add` stops Setup, with Git's or the host's exact message. Never fall back to a checkout that does not hold the review branch, because Sync pins only that branch to the PR head. When `git worktree add` succeeds and its populate step then fails, first remove the added worktree with `git -C <main-checkout-path> worktree remove --force <path>`. Then stop Setup, naming the path and the populate step's Git error. Announce the result as one progress line: `🔵 In progress: worktree <path> on <review-branch>`.
  - A local branch `<review-branch>` exists that no worktree holds: run `git worktree add --no-checkout <path> <review-branch>`, then populate it with `git -C <path> reset --hard --no-recurse-submodules`. Run both under `./references/workflow/pr-checkout.md` § *Hook-free checkout*, without its filter flags. Sync fast-forwards it to the PR head as usual.
  - No local branch exists: run `git worktree add --no-checkout -b <review-branch> <path> <fetched-head>`, then populate it with `git -C <path> reset --hard --no-recurse-submodules`. Run both under `./references/workflow/pr-checkout.md` § *Hook-free checkout*, without its filter flags. On a fork PR, then set `branch.pr-<number>.remote <pr-remote>` and `branch.pr-<number>.merge refs/pull/<number>/head`, as `gh pr checkout` does, so branch-based PR lookups in that worktree find the PR.
- Every pass, the check poll, and the watch run in that checkout, the one Setup found or the one it added. Every Git command and file-tool read or search there, by this loop or a sibling skill, follows `./references/workflow/pr-checkout.md` § *PR checkout*.
- Require `git status --porcelain` empty there, run under the PR checkout rule. Uncommitted work would enter every review and diverge from the head the checks ran on.
- Carry the selected number, host, repository, and expected head into every pass, sibling skill, helper, and watch (`./references/workflow/pr-lookup.md`). Each live read uses that selected PR rather than rediscovering one from the branch.
- Read whether the run's tier was already published here. Resolve the authenticated login on the selected host with `gh api user --jq .login`, then read `gh pr view <number> --json reviews`. A review by that login with non-null `submittedAt` whose `Published:` line names the run's tier or a cumulative tier that includes it (`../publish-pr-review/SKILL.md` step 3) counts as a submitted run-tier review, whichever head or run posted it. A failed read stops Setup.
- When the run's approval condition covers high-risk PRs, print this message once, after every other Setup step. It tells the user the condition's reach before anything is posted.

  ```text
  Approval condition: "<your words>". It covers every push in this run, including a high-risk PR such as auth, payments, migrations or CI. I approve only when your condition holds, no Critical or Major finding from this change stands, and no check is failing or pending. [Pre-existing findings do not block approval.] [Ignored checks do not block approval: <check>[, <check>…].] On your own PR, GitHub allows only a comment.
  ```

  Leave out the pre-existing sentence when the condition names such findings. Include the ignored-checks sentence only when the run ignores any.

Every Setup stop uses § *Output*, including stops after worktree creation. Report `Passes: none — Setup stopped: <reason>` and name any added worktree left in place.

The cap is 10 passes. Start with the run-tier state Setup read. Otherwise only a successful **Publish** submission that selected the run's tier or a tier that includes it sets it.

## The pass

Announce pass `i` as one progress line: `🔵 In progress: review pass <i>/10 on PR #<n> at <head-sha>`.

1. **Sync.** Repeat Setup's checkout checks under `./references/workflow/pr-checkout.md` § *PR checkout*: `git rev-parse --abbrev-ref HEAD` equals the review branch and `git status --porcelain` is empty. Stop naming the branch or dirty paths otherwise. Read the selected PR by number for `state,headRefOid,baseRefName,reviews`; require `OPEN`. Where local `HEAD` differs from that `headRefOid`, run Setup's **Head fetch**, then `git merge --ff-only <fetched-head>`. Pass `-c core.sparseCheckout=false` to that merge only in the worktree Setup added. Run the merge under `./references/workflow/pr-checkout.md` § *Hook-free checkout* without its filter flags. A refused fast-forward means the branch and PR diverged: stop, name both heads, and leave any reset to the user. Where the resulting `HEAD` differs from `headRefOid`, re-read the selected PR once. Continue when its live `headRefOid` equals `HEAD`; otherwise stop naming both heads. Retain the matching read's `headRefOid` and nonempty `baseRefName` as this pass's expected head and base branch. Stop if either is missing.

   **Fall-through.** This applies only to the first Sync after Setup, in a checkout Setup picked from several survivors. There a refused fast-forward, or a `HEAD` that still differs after the merge and the re-read, moves to the next survivor in Setup's ranking order instead of stopping. A **Head fetch** stop still ends the run, because it says nothing about that checkout. Where Setup added a worktree in the abandoned survivor, first remove it with § *Ending*'s clean-ending command. A refused removal stops the loop, naming Git's reason and leaving the worktree in place. Announce the move as one progress line: `🔵 In progress: checkout <next path>; <abandoned path> cannot reach PR head <sha>`. Rerun Setup in the next survivor from resolving the main checkout through its `git status --porcelain` check, then repeat Sync. When no survivor remains, take the stop above. A single survivor or a later Sync keeps that stop. Only one added worktree exists at a time.

   **Already reviewed.** Check the reviews from the read whose head matched. A candidate is a review by the authenticated login with non-null `submittedAt` whose `Coverage:` line names `head <expected head>` (`../publish-pr-review/SKILL.md` step 3). Only where a candidate exists, resolve the current merge-base per `./references/workflow/pr-lookup.md` § *The PR base*. Use that read's `baseRefName`, the PR remote, and the expected head as `<head-sha>`. A failed fetch or merge-base matches no candidate, so the pass continues to step 2. A candidate matches when its `Coverage:` line also names `base <current merge-base>` and takes the full form `PR changes` or the delta form `PR changes since <sha>` (`./references/workflow/review-delta.md` § *Coverage forms*). A `commit range` candidate never matches.

   For approval only, require exactly one `Target:` line in the matching candidate's metadata. Its value must decode as a JSON string equal to Sync's exact `baseRefName`. A missing, malformed, duplicate or mismatched target rules out that approval. Never infer the target from the live PR. With a matching target, an `APPROVED` candidate approves the head. A `COMMENTED` candidate also needs an `Approval:` metadata line, including older forms. A `DISMISSED` candidate never approves the head.

   Where matching candidates exist, read the selected PR's checks once per `./references/engineering/review.md` § *Verification Scripts*. Apply step 3 **CI snapshot**'s selected PR guards immediately before and after this read. A failed checks read leaves the head unsettled. A failing check is one in bucket `fail` or `cancel` with a `state` other than `ACTION_REQUIRED`. Where a matching candidate approves the head and that read shows no failing check, the approval settles the head. Pending checks alone do not keep it from settling.

   Where matching candidates exist, the checks read succeeded, and no approval settled the head, an open Critical/Major finding by the authenticated login can settle it. This covers both a head no matching candidate approves and an approval that met a failing check. Only in those cases fetch review threads, review bodies, and general comments as step 5 **Dedupe** does. A fetch gap that would stop the loop in **Dedupe** leaves the head unsettled here without stopping the loop. The head settles only when the classification below finds an open Critical/Major finding and a matching candidate's body already carries a CI entry for each failing check. A failing check with no such entry leaves the head unsettled, so step 3 **CI snapshot** turns it into its finding.

   When every read succeeds, classify the fetched findings through `../triage-findings/SKILL.md` § *Classify addressed vs unaddressed*, as **Dedupe** does. Only two kinds of finding can settle the head: an entry in a matching candidate's body, and the first comment of a matching candidate's thread. A thread belongs to a candidate when its first comment's `reviewId` equals that candidate's `id` (`./references/scripts/pr-comments.md`). Body entries and threads of any other review, such as one at an older head, never settle it. An open Critical/Major finding is one of these in the **open** bucket that opens with `🔴 Critical` or `🟡 Major` without a `(Pre-existing)` label after the marker (`./references/engineering/review.md` § *Finding markers*). A **verify** or **addressed** finding does not settle the head. A body entry whose locator is neither a `file:line` nor a tracked path is a CI entry. Its locator is its check's name (`./references/engineering/review.md` § *Verification Scripts*). A CI entry counts as open only while its check is in bucket `fail` or `cancel` with a `state` other than `ACTION_REQUIRED`. A CI entry whose check is absent from the checks read, passing, pending, or skipped does not count. As in step 3 **CI snapshot**, no CI entry counts when the checks read shows a check in bucket `pending`.

   On a settled head, skip steps 2–7. A skipped pass does not count toward the cap; the next pass reuses its number. When open Critical/Major findings settle the head and every one is a CI entry, report `🔵 In progress: <expected head> already reviewed; waiting for a push or for <checks> to pass; to release a check for this run, say "ignore <check>"` as one progress line, naming their checks. Start § *The watch* with the expected head as `<reviewed-head>` and those check names as `<ci-checks>`. Otherwise report `🔵 In progress: <expected head> already reviewed; waiting for a push` as one progress line. Then start § *The watch* with the expected head as `<reviewed-head>` and no check names. An unsettled head, including one with no matching candidate, runs the pass from step 2, where **Dedupe** keeps entries already posted from posting again.

2. **Review.** Execute `../review-code/SKILL.md` with no review argument and only `-i`, supervising it under § *Review head checks*. Supply the selected PR context, expected head and base branch, and this loop as the outer workflow. `review-code` resolves the delta base from the PR's published reviews on every pass (`./references/workflow/review-delta.md` § *Resolving the previous head*). Carry no previous head from an earlier pass. When a stricter term of the run's approval condition concerns findings, it stays unmet until step 4 **Decide** has judged a full review under it. Omit `-i` until then. After a completed full review, also omit `-i` until **Decide** has selected the latest one's entries and they are on the PR. A delta reads only commits after your last published review, so it can miss older findings and ones **Head moved** discarded. Record a review without `-i` as `full review (approval condition)` under such a term, and as `full review (earlier review not posted)` otherwise. With `-i`, record `review-code`'s `delta from <prev-head>` or `full review (<reason>)` announcement. Because this skill has no verify phase, its standalone settle runs in full unless a head check interrupts it. Its launch packet carries `verification scripts: skip — the session reads the PR's checks` (`./references/workflow/reviewer-contract.md` § *Launch packet*). Sync leaves `Divergence` at `None`. Retain its **Evidence** and **Reviewed** fields for every publication. On completion, print **Summary**, **Evidence**, **Reviewed**, and **Review pass**, with `scripts: CI` on the latter. Any terminal stop other than the named head-moved outcome stops the loop. That outcome takes **Head moved** below.

3. **CI snapshot.** Read the checks per `./references/engineering/review.md` § *Verification Scripts*. Immediately before and after, read the selected PR's `state,headRefOid,baseRefName`. A head mismatch takes **Head moved**. Otherwise stop on a failed PR read, non-OPEN state or missing or changed `baseRefName` since Sync. Discard the checks on any failed guard.
   - A snapshot yields CI findings only when no check is pending or this pass has already polled. There, append the Major findings that section makes to the review's Findings.
   - Pending checks are nonterminal until **Continue** runs the poll, and a failed or cancelled check beside them waits for that later snapshot because a rerun can still pass it. Checks still pending after the poll leave CI unknown, as checks whose `state` is `ACTION_REQUIRED`, no checks, and a failed read do. Name this context in the pass display.

**Head moved.** A named expected/live head mismatch marks the review stale and discards its remaining unpublished entries. Stop active review work under § *Review head checks* and submit no further review for that head. Preserve every successful submission, the run-tier submission state it established, and the **Condition findings** list. Record the expected head and every value already known, using `not run` for later phases. Unless this was pass 10, restart § *The watch* with that pass's expected head as `<reviewed-head>`. Its fresh stability interval must complete before `updated:` opens the next pass. Refresh the selected PR in Sync; never carry the observed head forward as review state.

4. **Decide.** Until a run-tier review has been submitted, select CI findings and every entry in the run's tier, Improvements included when the tier names them. Afterward, select only Critical/Major findings, including CI findings. Also select every **Still open** entry, in the Critical/Major tier. Accumulate this pass's original selected entries by tier, including CI findings and **Still open** entries, for the verdict and the final report. Exclude entries already submitted or suppressed in this pass from later batches, without counting them again. Entries labeled `Pre-existing` publish in their severity tier but do not count as original Critical/Major entries when judging clearance or ending the loop.

   **Condition findings.** Keep a list of each finding that only the run's approval condition makes blocking, and update it before judging clearance. A delta review carries forward only Critical and Major findings, so a later pass could otherwise approve over a Minor one. Check every listed finding at each head by the evidence rule of **Verify** in `./references/workflow/review-delta.md` § *Earlier findings*. Drop one only when that evidence shows it fixed or mistaken, or when neither the condition nor the approval bar blocks it any longer, as after a waiver or once it is pre-existing. A waived finding stays off the list. The condition stays unmet while the list holds a finding. Listing a finding changes no tier and posts nothing extra.

   Whenever **Decide** judges a full review, also list the login's earlier findings that are still present and that the condition covers, except CI entries and those **Earlier findings** selects. That step runs once, and the user can add a term later. List the review's own findings first, because a failed read stops the loop.

   **Earlier findings.** After each full review, settle the authenticated login's earlier Critical/Major findings once, because only a delta rechecks them. Do it only after selecting and listing the review's own findings. A failed read here stops the loop as in **Dedupe**, and the final report still needs those findings. Apply `./references/workflow/review-delta.md` § *Earlier findings*, doing the reviewer's checks yourself. Select each one still present, in the Critical/Major tier. When it matches one of the review's entries as **Dedupe** matches them, keep only the earlier finding. If the entry's severity is higher and it is not labeled `Pre-existing`, keep only the entry.

   Apply `./references/engineering/review.md` § *Approval Bar* before dedupe. Code and CI are clear only with no original Critical/Major entries and a nonempty, known CI snapshot containing only `pass` or `skipping`. While a stricter term of the run's approval condition is unmet, code and CI are not clear either. Send a nonempty batch to **Dedupe**. With an empty batch, go to **Publish** with three empty tiers if clear, otherwise **Continue**.

   While a stricter term is unmet, print each of these progress lines that applies before **Continue** starts § *The watch*. The first names every listed finding with a short claim, because the PR may not carry it. The second names every unmet term that no listed finding shows.

   - `🔵 In progress: approval condition not met at <head-sha>: <severity> <file:line> <short claim>[; <severity> <file:line> <short claim>…]`
   - `🔵 In progress: approval condition not met at <head-sha>: <term>[; <term>…]; push to recheck it, waive it, or, unless it concerns findings, tell me when it holds`

5. **Dedupe.** Run this only for a non-empty batch. Resolve `<kit-root>` per `./references/workflow/task-store.md` § *Resolving `<kit-root>`*. Fetch review threads with `node <kit-root>/scripts/pr-comments.ts <PR-URL>` and read its JSON per `./references/scripts/pr-comments.md`. Fetch review bodies and general comments with `gh pr view <number> --json reviews,comments` per `../triage-findings/SKILL.md` § *Fetch*. Use the authenticated login Setup resolved.

   Missing tools, failed reads, `paginationComplete: false`, or any incomplete thread comments stop the loop. Report the gap under **Inaccessible context** and submit no further review.

   Classify fetched candidates through `../triage-findings/SKILL.md` § *Classify addressed vs unaddressed*. Only its open findings authored by the authenticated login may suppress an entry. Match an anchored entry on normalized path and claim. Match other unanchored entries on locator and claim. A matching finding suppresses an anchored or unanchored entry only when its severity marker equals or outranks the entry's. Rank markers as `🔴 Critical`, `🟡 Major`, `🟢 Minor`, then `🔵 FYI`. Rank each entry by the GitHub marker in `./references/engineering/review.md` § *Finding markers*. Normalize legacy prefixes before ranking; a finding with no recognized marker suppresses no anchored or unanchored entry. A matching finding labeled `(Pre-existing)` suppresses only an entry that carries the label too. Suppress a CI entry only when a standing review body contains both its check name and claim. Always suppress a **Still open** entry, because its finding already stands open on the PR (`./references/workflow/review-delta.md` § *Earlier findings*). Keep every other entry, including one whose matching findings all fail the severity or label condition.

   If every batch entry is suppressed, repeat **CI snapshot**'s selected PR read before proceeding. A head mismatch takes **Head moved**; another failure stops. Report found and suppressed counts by selected tier. A code/CI-clear pass goes to **Publish** with all three supplied tiers empty; otherwise go to **Continue**. If entries remain, supply each retained entry in its original tier to **Publish**. Retain the original review's **Reviewed** provenance.

6. **Publish.** Execute `../publish-pr-review/SKILL.md` immediately with Sync's base branch, the supplied tiers, original **Reviewed** and **Evidence**, and `review-pr-loop using review-code` as workflow. Pass **Decide**'s result, the approval condition and its later changes as Setup retains them, and the run's full `review.ignoredChecks`, releases included. Also pass the latest **CI snapshot**'s ignored failing and ignored pending check names as two separate arrays (`[]` for none). Supply a COMMENT override unless code and CI are clear. Keep the publisher's preconditions, final recheck, and own-PR substitution.

   Set publication scope to the run's tier until a run-tier review has been submitted, then `Critical/Major only`, even with empty tiers. Pin only an option the publisher permits.

   - With retained entries, pin that scope.
   - With none, pin `Post approval — 0 comments` for an eligible approval, otherwise `Post comment — 0 comments` at `high`.

   A named head-moved outcome takes **Head moved**. On `CI failed`, resume this pass at step 3's classification using the returned snapshot without rereading checks. Keep the poll state and carry the discarded payload's entries into **Decide** without counting them twice. On `Ignored checks changed`, do the same once per pass, so the next body discloses the current state. A second such return ends the loop, because a flapping check could repeat these steps without end. On `CI pending`, take the returned snapshot as the latest **CI snapshot**. Then go to **Continue** with CI pending, or unknown if this pass already polled. Any other publication stop or unavailable selection ends the loop.

   After submission, print the publisher's step 6 report and update the run-tier state per Setup. If code or CI is not clear, go to **Continue**. Otherwise end cleanly on a submitted approval (including the own-PR fallback) or high-risk COMMENT, even with retained entries. If neither verdict was available, stop and report the blocker.

7. **Continue.** When only CI keeps this pass from being clear, print the line § *Check release* defines before starting the poll or the watch. When CI is pending and this pass has not polled, repeat **CI snapshot**'s selected PR read. A head mismatch takes **Head moved**; another failure stops. Run § *Check poll*. Its `moved: <sha>` outcome takes **Head moved**, naming that SHA as the observed head. Otherwise repeat steps 3–6 on the same reviewed head, without rerunning **Review** or advancing the pass counter. This publishes newly observed CI failures or a clean verdict after any earlier findings submission. Poll at most once per pass. When CI is not pending or this pass already polled, end when the original Critical/Major tier is empty and CI is unknown, naming the unavailable context. Otherwise end on pass 10 or start § *The watch*. When this pass's original Critical/Major tier (step 4 **Decide**) is nonempty and holds only CI findings, start it with their check names as `<ci-checks>`. Otherwise start it with no check names.

Minor findings and Improvements do not hold the loop open, except that a condition finding (step 4 **Decide**) keeps an otherwise clear pass from ending it. Those outside the run's tier stay outside the selected set. After a run-tier submission, every Minor finding and Improvement is outside it. A pass renders no finding text in chat beyond the line naming condition findings. The PR carries the posted entries, and § *Output* counts the held-back ones.

## Review head checks

These checks supervise the review phase from inside it, the exception `./references/workflow/skill-conventions.md` § *The rule* permits.

During **Review**, the session reads `gh pr view <number> --json state,headRefOid` using Setup's selected host and repository. Check at entry and every 60 seconds through setup, delegated waiting, inline review, and settlement. Keep waits and work batches within that interval, rechecking after each wait or batch. Recheck before accepting a reviewer return and before rendering completed review output, even when the interval has not elapsed.

Launch delegated reviewers in the background so the session can check the PR while they work. Use bounded waits or a condition monitor through `./references/workflow/delegated-waiting.md` § *Per-host primitives* and § *Shell commands*. Cap shell collection and `wait_agent` waits at 60 seconds while supervising a review, overriding that reference's longer defaults. These remote reads do no work against the reviewed tree.

When a check reports a head mismatch or a non-OPEN PR, or a recheck before acceptance or rendering fails, stop accepting results. Cancel the pass's active reviewers and review commands through the stop primitive `./references/workflow/delegated-waiting.md` § *Per-host primitives* names for the host. Where cancellation is unavailable, use the cooperative-termination fallback in `./references/workflow/delegated-waiting.md` § *Per-host primitives*. Discard partial and late returns; intentional cancellation never takes `reviewer failed`, inline fallback, or clean-review output. Confirm all review work has stopped before another **Sync** can change the checkout. Then remove the scratch directory of each reviewer the pass launched under `./references/workflow/agent-scratch.md` § *Cleanup*. If termination cannot be confirmed, keep those directories, stop the loop, and name the outstanding handles and kept directories.

On a head mismatch, report `Review stopped: head moved (<expected-head> -> <live-head>)` and take **Head moved**. A non-OPEN PR ends the loop with that reason. A failed or malformed interval read is a skipped check, retried at the next interval. A failed or malformed recheck before accepting a reviewer return or rendering output ends the loop with that reason. Remove any condition monitor when Review completes or stops. A head-moved pass counts toward the cap and retains no partial findings for the next pass.

## Check poll

Write this program to a temporary scratch file, substituting the resolved number, host, repository, and reviewed head. Substitute `<ignored-checks>` with the run's ignored checks, written as one JSON array of strings on one line. Write `[]` when no check is ignored. Substitute `<heartbeat-file>` with an absolute path beside that scratch file. Launch it as `sh <scratch-file>` and collect it in the selected checkout (`./references/workflow/delegated-waiting.md` § *Shell commands*). Each iteration touches the heartbeat file after its `gh` reads return. Name that file as the silence watch's progress log (`./references/workflow/delegated-waiting.md` § *Manual watch*). Remove the scratch file, the pid file, and the heartbeat file once collected. A nonzero exit or missing `settled`/`pending`/`moved:` outcome stops the loop. A changed head prints `moved: <sha>` and ends the poll early; a failed head read falls through to the checks read. The poll settles only when the `--json name,bucket` read reports no check outside `<ignored-checks>` in bucket `pending`. One failed check beside running ones therefore keeps it polling. A read returning no JSON settles it too, leaving a PR with no checks and a failed `gh` call to step 3.

```sh
export GH_HOST=<host> GH_REPO=<host>/<owner>/<repo>
IFS= read -r ignored <<'IGNORED'
<ignored-checks>
IGNORED
end=$(( $(date +%s) + 1800 ))
while :; do
  head=$(gh pr view <number> --json headRefOid --jq .headRefOid 2>/dev/null)
  [ -n "$head" ] && [ "$head" != "<reviewed-head>" ] && { echo "moved: $head"; exit 0; }
  pending=$(IGNORED_CHECKS="$ignored" gh pr checks <number> --json name,bucket --jq '(env.IGNORED_CHECKS | fromjson? // []) as $ignored
    | [.[] | select(.bucket == "pending" and (.name | IN($ignored[]?) | not))] | length' 2>/dev/null)
  touch "<heartbeat-file>"
  [ "${pending:-0}" = 0 ] && { echo "settled"; exit 0; }
  [ "$(date +%s)" -ge "$end" ] && { echo "pending"; exit 0; }
  sleep 60
done
```

It polls every minute and gives up after 30 minutes, which a check awaiting manual approval never reaches on its own.

## The watch

Write this program to a temporary scratch file, substituting the resolved number, host, repository, and the head the pass reviewed. Substitute `<ci-checks>` with the check names **Already reviewed** or step 7 **Continue** passes, written as one JSON array of strings on one line. Every other start replaces `<ci-checks>` with nothing. Substitute `<ignored-checks>` as § *Check poll* does. Substitute `<heartbeat-file>` with an absolute path beside that scratch file. Launch it as `sh <scratch-file>` and collect it in the selected checkout (`./references/workflow/delegated-waiting.md` § *Shell commands*). Each iteration touches the heartbeat file after its `gh` reads return. Name that file as the silence watch's progress log (`./references/workflow/delegated-waiting.md` § *Manual watch*). Run nothing against the PR while it is in flight, except the reads § *Check release* makes. Report one progress line per check-in. Remove the scratch file, the pid file, and the heartbeat file once collected. A nonzero exit or missing `updated:`/`cleared:`/`closed:`/`error:` outcome stops the loop.

```sh
export GH_HOST=<host> GH_REPO=<host>/<owner>/<repo>
reviewed=<reviewed-head>
IFS= read -r checks <<'CHECKS'
<ci-checks>
CHECKS
IFS= read -r ignored <<'IGNORED'
<ignored-checks>
IGNORED
head=$reviewed
stable_since=
ci=
failures=0
while :; do
  sleep 60
  now=$(date +%s)
  line=$(gh pr view <number> --json state,headRefOid --jq '.state + " " + .headRefOid') || {
    touch "<heartbeat-file>"
    failures=$((failures + 1))
    [ "$failures" -ge 5 ] && { echo "error: gh pr view failed"; exit 0; }
    continue
  }
  failures=0
  if [ -n "$checks" ] && [ "$line" = "OPEN $reviewed" ]; then
    ci=$(CI_CHECKS="$checks" IGNORED_CHECKS="$ignored" gh pr checks <number> --json name,state,bucket --jq '(env.CI_CHECKS | fromjson) as $names
      | (env.IGNORED_CHECKS | fromjson? // []) as $ignored
      | map(select(.name | IN($ignored[]?) | not))
      | if any(.[]; .bucket == "pending") then "pending"
        elif any(.[]; (.bucket | IN("fail", "cancel")) and .state != "ACTION_REQUIRED" and (.name | IN($names[]))) then "failing"
        else "cleared" end' 2>/dev/null)
  fi
  touch "<heartbeat-file>"
  case "$line" in
    OPEN\ *) ;;
    *) echo "closed: ${line%% *}"; exit 0 ;;
  esac
  [ "$ci" = cleared ] && { echo "cleared: $reviewed"; exit 0; }
  next=${line#* }
  if [ "$next" = "$head" ]; then
    [ "$head" != "$reviewed" ] && [ $((now - stable_since)) -ge 300 ] && { echo "updated: $head"; exit 0; }
    continue
  fi
  head=$next
  stable_since=$now
done
```

It polls every minute and reports a changed head that has stood five minutes. Another push restarts only that stability interval. It retries a failed head read at the next poll. Five consecutive failed head reads print `error: gh pr view failed`. A successful head read resets that count. With check names substituted, it also reads the checks whenever the live head equals `<reviewed-head>`. That read leaves out every check in `<ignored-checks>`. The watch prints `cleared: <reviewed-head>` once no remaining check is pending and no remaining named check is in bucket `fail` or `cancel` with a `state` other than `ACTION_REQUIRED`. A named check absent from that read counts as cleared. A failed checks read changes nothing. While the live head differs, it skips the checks read, so a push still ends in `updated:`. It has no deadline and runs until it prints an outcome or you call it off. Its one printed line is the whole outcome. `updated: <sha>` opens the next pass. After **Already reviewed**, `cleared: <sha>` opens the next pass at **Sync** with the same pass number, because the skipped pass did not count toward the cap. After step 7 **Continue**, `cleared: <sha>` repeats steps 3–6 on the same reviewed head, without rerunning **Review** or advancing the pass counter, as **Continue** does after its check poll. Its CI snapshot replaces this pass's earlier CI findings in the review's Findings and in the original Critical/Major tier. `closed: <state>` and `error: <reason>` end the loop.

During the watch that **Continue** started, the user may waive a stricter term or a listed finding, or say that an unmet term now holds, except one about findings, which only a review settles. Stop that watch without ending the loop, then repeat steps 3–6 on the same reviewed head, as `cleared: <sha>` does there. Otherwise only a push would act on the message. Count the pass as not yet polled, because a check may be running again.

## Check release

The loop keeps the CI bar, so it tells the user which checks hold approval and how to release them. `./references/engineering/review.md` § *Stored defaults* defines which instructions release a check or replace the list.

**Holding line.** Print this progress line once per pass, where step 7 **Continue** calls for it. Name every check that the latest **CI snapshot** shows outside buckets `pass` and `skipping`. Repeat the line in that pass only when a check it did not name comes to hold approval. Write `the clean comment` for `approval` when the pass could post only a COMMENT.

- `🔵 In progress: CI holds approval at <head-sha>: <check> (<pending | failed | action required>)[; <check> (<state>)…]; to release a check for this run, say "ignore <check>"`

**No check named.** When the user asks whether you can approve, or says something like "don't wait for CI", answer with the holding line. Also name any finding or unmet condition term that holds approval. Release nothing and leave the poll or watch running, because the user has not yet chosen which result to do without.

**Fresh read.** Before answering a question or a change to the list, read the checks once per `./references/engineering/review.md` § *Verification Scripts*, because a check can register after the latest **CI snapshot**. Then read the PR's `headRefOid`, because those checks belong to the live head. Answer from these reads and match released names against them. They replace no **CI snapshot**. Say so instead of printing the line when the head moved, when a failed or empty read leaves CI unknown, or when no check holds approval.

**Release.** Accept a change to the run's ignored checks at any point in the run. Add each released check under the name the PR reports, because later reads match names exactly. Add a name the read does not show as the user wrote it, and match it again at each later checks read, because a check can register late. Tell the user that the read did not show it, and answer with the holding line too. Replacing the list also drops earlier releases. When the head moved, leave the poll or watch running, because the next pass reads the new head's checks. Otherwise apply the change where the run stands:

- During the check poll, or the watch **Continue** started: stop that program without ending the loop, and clean up its files as its section says. Repeat steps 3–6 on the same reviewed head, without rerunning **Review** or advancing the pass counter. Count the pass as not yet polled, because another check may still be running. The new snapshot replaces this pass's earlier CI findings, as it does after `cleared: <sha>`.
- During a watch **Already reviewed** started: stop it the same way. Then open the next pass at **Sync** with the same pass number, as `cleared: <sha>` does there.
- Between this pass's **CI snapshot** and its submission in **Publish**, or **Continue** when it submits nothing: repeat steps 3–6 in the same way at once, because the post could otherwise follow the old list. Carry every unsubmitted entry except CI findings into **Decide** without counting it twice.
- Between that submission and **Continue**: repeat steps 3–6 in the same way when **Continue** begins, before it polls, watches, or ends the loop.
- At any other time: the next checks read applies it.

## Ending

The loop ends at the first of these, and nothing else:

- a code/CI-clear pass that submitted its verdict or reported why neither clean verdict was available
- **Continue** ending a pass with no original Critical/Major entries and unknown CI
- a dedupe or earlier-findings read with inaccessible context, preserving any earlier submission
- the completed 10th pass, whether it submitted a review, suppressed duplicates, or observed a moved head
- the watch reporting `closed:` or `error:`
- the check poll or watch failing to launch, collect, or return a valid outcome
- review work whose termination cannot be confirmed
- a Sync stop: wrong branch, uncommitted work, a **Head fetch** stop, a worktree removal refused during **Fall-through**, or a refused fast-forward or a `HEAD` that still differs after the merge and the re-read where **Fall-through** moves to no other survivor
- a selected-PR read failing, returning malformed data, reporting a non-OPEN state, or failing the base branch check during Sync, Review, CI snapshot, Dedupe, or Continue, except a failed or malformed Review interval read
- a `review-code` or `publish-pr-review` stop other than its named head-moved outcome or the publisher's `CI pending`, `CI failed` or a pass's first `Ignored checks changed`
- a Setup stop
- your call-off

On a clean ending, remove only the worktree Setup added, if any. Run `git -C <main-checkout-path> worktree remove <path>`, without `--force` and under `./references/workflow/pr-checkout.md` § *PR checkout*. A refusal leaves the worktree in place, naming Git's reason. Retain any remaining worktree on other endings. The branch stays.

## Output

One final response when the loop ends.

- **Headline:** why it ended, with the PR number, title, and URL when Setup resolved them.
- **Worktree:** report each worktree Setup added and whether removal succeeded. Name any retained path and the reason.
- **Passes:** one line per pass. Name its number, reviewed head, review mode, CI state, and cumulative found and suppressed counts by selected tier. Add its held-back counts by tier. These count the Minor findings and Improvements that step 4 **Decide** never selected in that pass. Render the review mode as `delta from <prev-head>` or `full (<reason>)`, taking the reason from step 2's `full review (<reason>)`. List each submission's scope, inline and body post counts, and verdict, including submissions before a later stop or head move. An interrupted review uses its expected head and `not run` for CI and counts, and for a review mode not yet recorded; name the observed head on a mismatch. Report a pass skipped under **Already reviewed** on its own unnumbered line: `already reviewed at <head>`. For no submission, use verdict `none` and name the reason, including unknown CI, already reported, inaccessible dedupe context, or head moved.
- **Evidence:** each completed review's risk tier and reason. Mark stale reviews.
- **Findings:** on any ending other than clean, render the latest review's original selected entries, **Still open** entries and listed condition findings included, in `review-code`'s Findings and Improvements formats. Dedupe never removes them from this report. Omit on a clean ending or before any review completed. When the latest review was interrupted or marked stale by **Head moved**, render only listed condition findings, each with the head it was last checked at. The PR may not carry those.
- **Inaccessible context:** failed or incomplete selected-PR, CI, dedupe, and earlier-findings reads, with the reason. Omit when none.

Close it with one Handoff block for the whole loop (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** why the loop ended and the submissions it posted, pointing at the **Headline** and **Passes**; on an unclean ending, the findings still standing, pointing at **Findings**.
- **Know:** CI left pending or unknown, a review **Head moved** made stale, and failed reads, pointing at **Inaccessible context**. When CI still held approval, name each holding check. Say that a rerun started with "ignore <check>", and without a condition term requiring that check, releases it. Name each ignored failing check that a checks read in this run reported, and each ignored pending check that the latest one reported (`./references/engineering/review.md` § *Verification Scripts*). On an unclean ending, say that a rerun must repeat each change to the ignored checks, because it ended with this loop. When the run's tier is wider than `Critical/Major only`, name an earlier run-tier review that held this run to Critical/Major. Under the same condition, a delta pass or an already-reviewed head before any run-tier submission limits the tier to commits after your last review on this PR. Name that limit where it applied. With it, name `/review-code` without `-i`, then `/publish-pr-review` with the same tier instruction, as the route that covers the whole PR. When any pass held entries back, name the sum of the per-pass held-back counts by tier from **Passes**. Label it a per-pass sum, which counts an entry once for each pass that held it back. Name any worktree left in place. When a clean high-risk pass ended in a COMMENT, repeat who can approve from the publisher's step 6 report. If the user asked for approval but the request did not count (`./references/engineering/review.md` § *Approval condition*), say so, because nothing else explains the COMMENT. On someone else's PR, add that a new run started with that request can approve. On an unclean ending under an approval condition, give the condition with its later changes applied and name each stricter term still unmet. Say that a rerun must state it that way, because it ended with this loop.
- **Next:** with findings posted, the options are `/fix-findings`, which addresses what was posted and can commit retained fixes once per batch, plus any fix-forward, if all commit gates pass, and `/review-code` alone, a fresh pass that runs the local scripts (none on a fork PR) and posts nothing. Rerun `/review-pr-loop` to keep watching once fixes are pushed or a stop's cause is cleared. A rerun waits for a push at a head your full (`PR changes`) or delta (`PR changes since <sha>`) review covered at the current merge-base (**Already reviewed** in § *The pass*). It waits only when that review approved the head or left an open Critical/Major finding of its own. An approval holds the rerun only if it records the current target branch and no check fails. Read the run's ignored checks as skipped. When only failing CI entries hold the head, the rerun also resumes once those checks pass. Resolving the thread of each such inline finding lets a rerun review the same head without a push. Each review pass rechecks every earlier finding (`./references/workflow/review-delta.md` § *Earlier findings*). It posts each resolved finding that is still present again, and it drops one the session confirms is `not a defect` or now pre-existing. A comment that supersedes a body entry makes it **addressed** only when the entry has no `file:line` anchor, such as a CI entry. A rerun with a tier wider than `Critical/Major only` covers only commits after your last review on this PR, unless an approval condition makes its first review full. To cover the whole PR at that tier, run `/review-code` without `-i`, then `/publish-pr-review` with the tier instruction, such as "publish all tiers". `git worktree remove <path>` removes a worktree the loop left in place.
