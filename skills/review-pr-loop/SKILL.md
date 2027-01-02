---
name: review-pr-loop
description: Use when asked to watch one or more PRs until they are clean. Posts findings and watches pushes. Approves eligible changes automatically. Leaves high-risk approval to an eligible reviewer on GitHub unless you state an approval condition at the start. Removes any review worktree it adds once clean.
argument-hint: '[PR numbers or URLs; defaults to the PR of the checked-out branch]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. This is an engineering skill: also read `./references/engineering/rules.md` and apply it on top of the core.

**Model invocation:** requires a confirmed proposal (`./references/workflow/skill-conventions.md` § *The invocation gate*).

Composite over one PR: review it (`review-code`), publish available findings (`publish-pr-review`), settle CI, then watch the head until a pass is clean.

Invocation by command or confirmed proposal authorizes the named writes and reviews for the PR Setup resolves. **Publish** pins `publish-pr-review` step 4's picker for every submission, including a second submission within one pass. Edit no code, title, PR state, or merge.

Setup may add one worktree and create its local `<review-branch>` if absent, setting that branch's upstream on a fork PR. Setup and **Sync** may fetch `refs/pull/<number>/head`, and **Sync** may fast-forward that branch. **Already reviewed**, `review-code`, and `publish-pr-review` may fetch the PR base (`./references/workflow/pr-lookup.md` § *The PR base*). Remove only an added worktree, on a clean ending, failed populate step, or **Sync** fall-through. Make no other repository writes.

PR checks replace local lint, typecheck, and tests. Keep any candidate reproduction bounded in scratch under `./references/engineering/review.md` § *Verification Scripts*, including its fork restrictions.

## Host

Every wait runs `<kit-root>/scripts/pr-watch.ts` (`./references/scripts/pr-watch.md`) in the background. Launch and collect it through `./references/workflow/shell-waiting.md` § *Shell commands*, and stop it through `./references/workflow/delegated-waiting.md` § *Per-host primitives*. During Setup, resolve `<kit-root>` per `./references/workflow/task-store.md` § *Resolving `<kit-root>`*.

- Run it in the selected checkout with the selected PR's URL and the pass's expected head. Its `checks` and `push` modes also take the run's ignored checks.
- It limits its own reads and running time, so this script alone needs no silence watch, timer or clock check.
- When an outcome carries a continuation, start it again as its guide says. The pass and everything you wait for stay the same.
- When you stop it yourself, confirm that it ended. Its exit status then means nothing.
- A missing capability, a failed launch or collection, any other nonzero exit, or an outcome its mode does not list stops the loop under § *Output*. Name what failed.

## Setup

- **Several PRs.** When a request lists several PRs, or adds one to a running loop, start no loop for them here, because one loop tracks one head. Read each one with the `gh pr view` call below.
  - Where an orchestrator can start sessions, coordinate one worker per PR under `./references/workflow/orchestrators.md`. A typed command starts them at once. Otherwise first propose all these runs in one question, naming for each what the proposal below names, and its reviewers. Each brief asks for its own PR only. <!-- cold -->
  - Elsewhere, print one ready command per PR in this host's form, such as `/review-pr-loop <PR URL> <the user's other instructions, word for word>`, and ask nothing.
- Resolve the PR once. With a number or URL, read that PR; with no argument, read the checked-out branch's. Use `gh pr view <target> --json number,title,url,state,headRefOid,headRefName,baseRefName,isCrossRepository`. Require `OPEN`, naming any other state and stopping.
- Read the run's tier once per `./references/engineering/review.md` § *Published tier*.
- Read the run's ignored checks: resolve `review.ignoredChecks` per `./references/engineering/review.md` § *Stored defaults*, then apply each later change (§ *Check release*). While the approval condition requires a check by name, leave that check out, because the user asked for its result. Every checks read applies the current list. Write check names in chat as inline code, because they can contain commas.
- A model-invoked run (`./references/workflow/skill-conventions.md` § *The invocation gate*) proposes the run here as one question. Nothing is searched, fetched, added, or posted before the confirmation; a user-invoked run has passed it. The question names:
  - the PR by number and title;
  - the home search below, where the current checkout is not this repository;
  - the worktree it would add where no checkout holds the branch, with the local branch and fork upstream config that come with it;
  - the `refs/pull/<number>/head` fetches, fast-forwards, and base-branch fetches each pass makes;
  - the worktree's removal on a clean ending or after a failed populate step, or when it cannot reach the PR head and the run moves to the next matching checkout, which may add one there;
  - the reviews it will post from your account, including findings before CI settles.
  - the run's tier, which each pass publishes. When that tier is wider than `Critical/Major only`, add that each pass publishes it until a review of yours here has published that tier or one including it, and Critical/Major only afterward. Also add that the tier covers only commits after your last review on this PR, where one exists, unless step 2 **Review** runs in full. Name `/review-code <PR URL>`, then `/publish-pr-review` with the same tier instruction, as the route that covers the whole PR;
  - each check the run ignores: every read takes it as skipped, and no wait holds for it;
  - automatic approval on an eligible low- or standard-risk pass, as a comment on your own PR. Without an approval condition, a clear high-risk pass posts a comment even without findings and leaves approval to an eligible reviewer on GitHub. Quote a condition already stated and say whether it covers a high-risk PR. With none stated, say that a condition added in the answer covers one too.
- Settle the run's approval condition after any confirmation, because the confirming answer can state one (`./references/engineering/review.md` § *Approval condition*). Retain the user's exact words, or `none`. Record each later change after them, because only the words at the start can permit approval at `high`.
- Parse `<host>/<owner>/<repo>` from the selected PR URL. Set `GH_HOST=<host>` and `GH_REPO=<host>/<owner>/<repo>` for every later `gh` call, background process, helper, and sibling skill. Do not change GitHub CLI configuration.
- Name the review branch: `headRefName` for a same-repository PR, and `pr-<number>` for a fork PR (`isCrossRepository` true), whose branch name can collide with yours.
- Require a local checkout whose remote normalizes to the exact selected `<host>/<owner>/<repo>` under `./references/workflow/pr-lookup.md` § *The PR base*. Try the current checkout first. If it does not match, search with `find "$HOME" -maxdepth 5 -type d -name '<repo>' -not -path '*/node_modules/*' -not -path '*/.*'`. Keep each hit where `git -C <hit> remote -v` has that exact normalized identity. Reduce each kept hit to the first entry of its `git worktree list --porcelain`, then deduplicate. Where none survives, ask for a path and offer none. Otherwise rank the survivors by the review branch's state and continue in the first without asking. First come survivors where a non-prunable worktree whose `branch` is `refs/heads/<review-branch>` has empty `git status --porcelain`, run under `./references/workflow/pr-checkout.md` § *PR checkout*. Next come survivors with a local `<review-branch>` that no worktree holds, then survivors with neither, then the rest. Break ties within a rank by sorted absolute path. Announce the pick as one progress line: `🔵 In progress: checkout <path>; also matched <other paths>`, dropping `; also matched <other paths>` when one survives. Every picked or named path came from the search.
- Resolve the main checkout as the first entry of `git worktree list --porcelain`, read from the current checkout.
- Resolve the PR remote using the same exact normalized `<host>/<owner>/<repo>` identity. Where none does, stop naming the remotes and their URLs.
- Require a checkout on the review branch because `review-code` reviews the current branch for an approval verdict. Use a non-prunable worktree whose `branch` is `refs/heads/<review-branch>`, including the main checkout. Ignore unrelated prunable entries. Where a prunable entry names the review branch or the planned path below, stop and name `git worktree prune` for the user to run.
- **Head fetch.** The worktree add below and **Sync** both take the PR head this way. Run `git fetch --porcelain --refmap= --no-tags <pr-remote> refs/pull/<number>/head` under `./references/workflow/pr-checkout.md` § *Hook-free checkout*. That ref reaches same-repo and fork heads alike. Its third output field is `<fetched-head>`. A failed fetch stops the run, naming the remote and Git's error.
- Where none holds the branch, add one at `<main-checkout-path>.worktrees/<number>-<slug>`, `<slug>` being `headRefName` after its last `/`. PR 345 on `fix/ledger-invalidation-safe-rebuild` gives `345-ledger-invalidation-safe-rebuild`. Where that path exists and is not an empty directory, stop and name what occupies it. Both cases below run **Head fetch** first, then populate the added worktree with `git -C <path> reset --hard --no-recurse-submodules`. Run the add and the reset under `./references/workflow/pr-checkout.md` § *Hook-free checkout*, without its filter flags. A failed or refused `git worktree add` stops Setup, with Git's or the host's exact message. Never fall back to a checkout that does not hold the review branch, because Sync pins only that branch to the PR head. When `git worktree add` succeeds and its populate step then fails, first remove the added worktree with `git -C <main-checkout-path> worktree remove --force <path>`. Then stop Setup, naming the path and the populate step's Git error. Announce the result as one progress line: `🔵 In progress: worktree <path> on <review-branch>`.
  - A local branch `<review-branch>` exists that no worktree holds: run `git worktree add --no-checkout <path> <review-branch>`. Sync fast-forwards it to the PR head as usual.
  - No local branch exists: run `git worktree add --no-checkout -b <review-branch> <path> <fetched-head>`. On a fork PR, once populated, set `branch.pr-<number>.remote <pr-remote>` and `branch.pr-<number>.merge refs/pull/<number>/head`, as `gh pr checkout` does, so branch-based PR lookups in that worktree find the PR.
- Every pass and wait runs in that checkout, the one Setup found or the one it added. Every Git command and file-tool read or search there, by this loop or a sibling skill, follows `./references/workflow/pr-checkout.md` § *PR checkout*.
- Require `git status --porcelain` empty there, run under the PR checkout rule. Uncommitted work would enter every review and diverge from the head the checks ran on.
- Carry the selected number, host, repository, and expected head into every pass, sibling skill, helper, and watch (`./references/workflow/pr-lookup.md`). Each live read uses that selected PR rather than rediscovering one from the branch.
- Read whether the run's tier was already published here. Resolve the authenticated login on the selected host with `gh api user --jq .login`, then read `gh pr view <number> --json reviews`. A review by that login with non-null `submittedAt` whose `Published:` line names the run's tier or a cumulative tier that includes it (`../publish-pr-review/SKILL.md` step 3) counts as a submitted run-tier review, whichever head or run posted it. A failed read stops Setup.
- When the run's approval condition covers high-risk PRs, print this message once, after every other Setup step. It tells the user the condition's reach before anything is posted.

  ```text
  Approval condition: "<your words>". It covers every push in this run, including a high-risk PR such as auth, payments, migrations or CI. I approve only when your condition holds, no Critical or Major finding from this change stands, and no check is failing or pending. [Pre-existing findings and Majors recorded as decided do not block approval.] [Ignored checks do not block approval: <check>[, <check>…].] On your own PR, GitHub allows only a comment.
  ```

  In the pre-existing sentence, leave out each kind the condition names. Include the ignored-checks sentence only when the run ignores any.

Every Setup stop uses § *Output*, including stops after worktree creation. Report `Passes: none — Setup stopped: <reason>` and name any added worktree left in place.

The cap is 10 passes. Start with the run-tier state Setup read. Otherwise only a successful **Publish** submission that selected the run's tier or a tier that includes it sets it.

## The pass

Announce pass `i` as one progress line: `🔵 In progress: review pass <i>/10 on PR #<n> at <head-sha>`.

1. **Sync.** Repeat Setup's checkout checks under `./references/workflow/pr-checkout.md` § *PR checkout*: `git rev-parse --abbrev-ref HEAD` equals the review branch and `git status --porcelain` is empty. Stop naming the branch or dirty paths otherwise. Read the selected PR by number for `state,headRefOid,baseRefName,reviews`; require `OPEN`. Where local `HEAD` differs from that `headRefOid`, run Setup's **Head fetch**, then `git merge --ff-only <fetched-head>`. Pass `-c core.sparseCheckout=false` to that merge only in the worktree Setup added. Run the merge under `./references/workflow/pr-checkout.md` § *Hook-free checkout* without its filter flags. A refused fast-forward means the branch and PR diverged: stop, name both heads, and leave any reset to the user. Where the resulting `HEAD` differs from `headRefOid`, re-read the selected PR once. Continue when its live `headRefOid` equals `HEAD`; otherwise stop naming both heads. Retain the matching read's `headRefOid` and nonempty `baseRefName` as this pass's expected head and base branch. Stop if either is missing.

   **Fall-through.** This applies only to the first Sync after Setup, in a checkout Setup picked from several survivors. There a refused fast-forward, or a `HEAD` that still differs after the re-read, moves to the next survivor in Setup's ranking order instead of stopping. Where Setup added a worktree in the abandoned survivor, first remove it with § *Ending*'s clean-ending command. A refused removal stops the loop, naming Git's reason and leaving the worktree in place. Announce the move as one progress line: `🔵 In progress: checkout <next path>; <abandoned path> cannot reach PR head <sha>`. Rerun Setup in the next survivor from resolving the main checkout through its `git status --porcelain` check, then repeat Sync. When no survivor remains, take the stop above. A single survivor or a later Sync keeps that stop. Only one added worktree exists at a time.

   **Already reviewed.** Check the reviews from the read whose head matched. A candidate is a review by the authenticated login with non-null `submittedAt` whose `Coverage:` line names `head <expected head>` (`../publish-pr-review/SKILL.md` step 3). Only where a candidate exists, resolve the current merge-base per `./references/workflow/pr-lookup.md` § *The PR base*. Use that read's `baseRefName`, the PR remote, and the expected head as `<head-sha>`. A failed fetch or merge-base matches no candidate, so the pass continues to step 2. A candidate matches when its `Coverage:` line also names `base <current merge-base>` and takes the full form `PR changes` or the delta form `PR changes since <sha>` (`./references/workflow/review-delta.md` § *Coverage forms*).

   For approval only, require exactly one `Target:` line in the matching candidate's metadata. Its value must decode as a JSON string equal to Sync's exact `baseRefName`. A missing, malformed, duplicate or mismatched target rules out that approval. Never infer the target from the live PR. With a matching target, an `APPROVED` candidate approves the head. A `COMMENTED` candidate also needs an `Approval:` metadata line, including older forms. A `DISMISSED` candidate never approves the head.

   Where matching candidates exist, read the selected PR's checks once per `./references/engineering/review.md` § *Verification Scripts*. Apply step 3 **CI snapshot**'s selected PR guards immediately before and after this read. A failed checks read leaves the head unsettled. A failing check is one in bucket `fail` or `cancel` with a `state` other than `ACTION_REQUIRED`. Where a matching candidate approves the head and that read shows no failing check, the approval settles the head. Pending checks alone do not keep it from settling.

   Where matching candidates exist, the checks read succeeded, and no approval settled the head, an open Critical/Major finding by the authenticated login can settle it. Only then fetch review threads, review bodies, and general comments as step 5 **Dedupe** does. A fetch gap that would stop the loop in **Dedupe** leaves the head unsettled here without stopping the loop. The head settles only when the classification below finds an open Critical/Major finding and a matching candidate's body already carries a CI entry for each failing check. A failing check with no such entry leaves the head unsettled, so step 3 **CI snapshot** turns it into its finding.

   When every read succeeds, classify the fetched findings through `../triage-findings/SKILL.md` § *Classify addressed vs unaddressed*, as **Dedupe** does. Only two kinds of finding can settle the head: an entry in a matching candidate's body, and the first comment of a matching candidate's thread. A thread belongs to a candidate when its first comment's `reviewId` equals that candidate's `id` (`./references/scripts/pr-comments.md`). An open Critical/Major finding is one of these in the **open** bucket that opens with `🔴 Critical` or `🟡 Major` without a `(Pre-existing)` label after the marker (`./references/engineering/review.md` § *Finding markers*). A body entry whose locator is neither a `file:line` nor a tracked path is a CI entry. Its locator is its check's name (`./references/engineering/review.md` § *Verification Scripts*). A CI entry counts as open only while its check is failing in that read. As in step 3 **CI snapshot**, no CI entry counts when the checks read shows a check in bucket `pending`.

   On a settled head, skip steps 2–7. A skipped pass does not count toward the cap; the next pass reuses its number. When open Critical/Major findings settle the head and every one is a CI entry, report `🔵 In progress: <expected head> already reviewed; waiting for a push or for <checks> to pass[; say "ignore <check>" to release every check with that name for this run]` as one progress line, naming their checks (§ *Check release*). Start § *The watch* with those check names. Otherwise report `🔵 In progress: <expected head> already reviewed; waiting for a push` as one progress line. Then start § *The watch* without check names. An unsettled head, including one with no matching candidate, runs the pass from step 2, where **Dedupe** keeps entries already posted from posting again.

2. **Review.** Execute `../review-code/SKILL.md` with no review argument and only `-i`, supervising it under § *Review head checks*. Supply the selected PR context, expected head and base branch, and this loop as the outer workflow. `review-code` resolves the delta base from the PR's published reviews on every pass (`./references/workflow/review-delta.md` § *Resolving the previous head*). Carry no previous head from an earlier pass. When a stricter term of the run's approval condition concerns findings, it stays unmet until step 4 **Decide** has judged a full review under it. Omit `-i` until then. After a completed full review, also omit `-i` until **Decide** has selected the latest one's entries and they are on the PR. A delta reads only commits after your last published review, so it can miss older findings and ones **Head moved** discarded. Record a review without `-i` as `full review (approval condition)` under such a term, and as `full review (earlier review not posted)` otherwise. With `-i`, record `review-code`'s `delta from <prev-head>` or `full review (<reason>)` announcement. Because this skill has no verify phase, its standalone settle runs in full unless a head check interrupts it. Its launch packet carries `verification scripts: skip — the session reads the PR's checks` (`./references/workflow/reviewer-contract.md` § *Launch packet*). Sync leaves `Divergence` at `None`. Retain its **Evidence** and **Reviewed** fields for every publication. On completion, print **Summary**, **Evidence**, **Reviewed**, any **Inaccessible context**, and **Review pass**, with `scripts: CI` on the latter. Any terminal stop other than the named head-moved outcome stops the loop. That outcome takes **Head moved** below.

3. **CI snapshot.** Read the checks per `./references/engineering/review.md` § *Verification Scripts*. Immediately before and after, read the selected PR's `state,headRefOid,baseRefName`. A head mismatch takes **Head moved**. Otherwise stop on a failed PR read, non-OPEN state or missing or changed `baseRefName` since Sync. Discard the checks on any failed guard.
   - A snapshot yields CI findings only when no check is pending or this pass has already polled. There, append the Major findings that section makes to the review's Findings.
   - Pending checks are nonterminal until **Continue** runs the poll, and a failed or cancelled check beside them waits for that later snapshot because a rerun can still pass it. Checks still pending after the poll leave CI unknown, as checks whose `state` is `ACTION_REQUIRED`, no checks, and a failed read do. Name this context in the pass display.

**Head moved.** A named expected/live head mismatch marks the review stale and discards its remaining unpublished entries. Stop active review work under § *Review head checks* and submit no further review for that head. Preserve every successful submission, the run-tier submission state it established, and the **Condition findings** list. Record the expected head and every value already known, using `not run` for later phases. Unless this was pass 10, start a fresh § *The watch* at that pass's expected head, without check names. A new head must stand for its whole five minutes before `updated:` opens the next pass. Refresh the selected PR in Sync; never carry the observed head forward as review state.

4. **Decide.** Until a run-tier review has been submitted, select CI findings and every entry in the run's tier, Improvements included when the tier names them. Afterward, select only Critical/Major findings, including CI findings. Also select every **Still open** entry, in the Critical/Major tier. Accumulate this pass's original selected entries by tier, including CI findings and **Still open** entries, for the verdict and the final report. Exclude entries already submitted or suppressed in this pass from later batches, without counting them again. Entries labeled `Pre-existing` publish in their severity tier but do not count as original Critical/Major entries when judging clearance or ending the loop.

   **Condition findings.** Keep a list of each finding that only the run's approval condition makes blocking, and update it before judging clearance. A review carries forward only Critical and Major findings, so a later pass could otherwise approve over a Minor one. Check every listed finding at each head by the evidence rule of **Verify** in `./references/workflow/review-delta.md` § *Earlier findings*. Drop one only when that evidence shows it fixed or mistaken, or when neither the condition nor the approval bar blocks it any longer, as after a waiver or once it is pre-existing. A waived finding stays off the list. The condition stays unmet while the list holds a finding. Listing a finding changes no tier and posts nothing extra.

   Whenever **Decide** judges a full review, also list the login's earlier findings that are still present and that the condition covers, except CI entries and those the review kept. List the review's own findings first, because a failed read stops the loop.

   **New reports.** Before any verdict that step 6 ends cleanly on, read the outside reports and the login's earlier findings again (`./references/workflow/review-delta.md` §§ *Outside reports* and *Earlier findings*), because one can arrive after the review's read. Settle only those this pass has not checked, doing the reviewer's checks yourself. Select each that those sections do not drop, and briefly name every outcome in one progress line. When a read fails here, stop the loop as in **Dedupe**.

   Apply `./references/engineering/review.md` § *Approval Bar* before dedupe. Code and CI are clear only with no original Critical/Major entries and a nonempty, known CI snapshot containing only `pass` or `skipping`. While a stricter term of the run's approval condition is unmet, code and CI are not clear either. Send a nonempty batch to **Dedupe**. With an empty batch, go to **Publish** with three empty tiers if clear, otherwise **Continue**.

   While a stricter term is unmet, print each of these progress lines that applies before **Continue** starts § *The watch*. The first names every listed finding with a short claim, because the PR may not carry it. The second names every unmet term that no listed finding shows.

   - `🔵 In progress: approval condition not met at <head-sha>: <severity> <file:line> <short claim>[; <severity> <file:line> <short claim>…]`
   - `🔵 In progress: approval condition not met at <head-sha>: <term>[; <term>…]; push to recheck it, waive it, or, unless it concerns findings, tell me when it holds`

5. **Dedupe.** Run this only for a non-empty batch. Fetch review threads with `node <kit-root>/scripts/pr-comments.ts <PR-URL>` and read its JSON per `./references/scripts/pr-comments.md`. Fetch review bodies and general comments with `gh pr view <number> --json reviews,comments` per `../triage-findings/SKILL.md` § *Fetch*. Use the authenticated login Setup resolved.

   Missing tools, failed reads, `paginationComplete: false`, or any incomplete thread comments stop the loop. Report the gap under **Inaccessible context** and submit no further review.

   Classify fetched candidates through `../triage-findings/SKILL.md` § *Classify addressed vs unaddressed*. Only its open findings that the authenticated login submitted may suppress an entry. Match an anchored entry on normalized path and claim. Match other unanchored entries on locator and claim. A matching finding suppresses an anchored or unanchored entry only when its severity marker equals or outranks the entry's. Rank markers as `🔴 Critical`, `🟡 Major`, `🟢 Minor`, then `🔵 FYI`. Rank each entry by the GitHub marker in `./references/engineering/review.md` § *Finding markers*. Normalize legacy prefixes before ranking; a finding with no recognized marker suppresses no anchored or unanchored entry. A matching finding labeled `(Pre-existing)` suppresses only an entry that carries the label too. Suppress a CI entry only when a standing review body contains both its check name and claim. Always suppress a **Still open** entry whose link is on this PR, and any outside report, because both already stand there (`./references/workflow/review-delta.md` §§ *Earlier findings* and *Outside reports*). Keep every other entry, including one whose matching findings all fail the severity or label condition.

   If every batch entry is suppressed, repeat **CI snapshot**'s selected PR read before proceeding. A head mismatch takes **Head moved**; another failure stops. Report found and suppressed counts by selected tier. A code/CI-clear pass goes to **Publish** with all three supplied tiers empty; otherwise go to **Continue**. If entries remain, supply each retained entry in its original tier to **Publish**. Retain the original review's **Reviewed** provenance.

6. **Publish.** Execute `../publish-pr-review/SKILL.md` immediately with Sync's base branch, the supplied tiers, original **Reviewed** and **Evidence**, and `review-pr-loop using review-code` as workflow. Pass **Decide**'s result, the approval condition and its later changes as Setup retains them, and the run's current `review.ignoredChecks`. Also pass that list's ignored failing and ignored pending check names in the latest **CI snapshot** as two separate arrays (`[]` for none). Supply a COMMENT override unless code and CI are clear. Keep the publisher's preconditions, final recheck, and own-PR substitution.

   Set publication scope to the run's tier until a run-tier review has been submitted, then `Critical/Major only`, even with empty tiers. Pin only an option the publisher permits.

   - With retained entries, pin that scope.
   - With none, pin `Post approval — 0 comments` for an eligible approval, otherwise `Post comment — 0 comments` at `high`.

   A named head-moved outcome takes **Head moved**. On `CI failed`, resume this pass at step 3's classification using the returned snapshot without rereading checks. Keep the poll state and carry the discarded payload's entries into **Decide** without counting them twice. On `CI pending`, go to **Continue** with CI pending, or unknown if this pass already polled. Any other publication stop or unavailable selection ends the loop.

   After submission, print the publisher's step 6 report and update the run-tier state per Setup. If code or CI is not clear, go to **Continue**. Otherwise end cleanly on a submitted approval (including the own-PR fallback) or high-risk COMMENT, even with retained entries. If neither verdict was available, stop and report the blocker.

7. **Continue.** When passing checks alone would clear this pass, print the line § *Check release* defines before starting the poll or the watch. When CI is pending and this pass has not polled, repeat **CI snapshot**'s selected PR read. A head mismatch takes **Head moved**; another failure stops. Then run the check poll, the script's `checks` mode. Its `moved: <sha>` takes **Head moved**, naming that SHA as the observed head. On `settled` or `pending`, repeat steps 3–6 on the same reviewed head, without rerunning **Review** or advancing the pass counter. This publishes newly observed CI failures or a clean verdict after any earlier findings submission. Poll at most once per pass. When CI is not pending or this pass already polled, end when the original Critical/Major tier is empty and CI is unknown, naming the unavailable context. Otherwise end on pass 10 or start § *The watch*, first saying what clears any outside report left: a pushed fix, or resolving its thread and restarting the loop. When this pass's original Critical/Major tier (step 4 **Decide**) is nonempty and holds only CI findings, start it with their check names, otherwise without any.

Minor findings and Improvements do not hold the loop open, except that a condition finding (step 4 **Decide**) keeps an otherwise clear pass from ending it. A pass renders no finding text in chat beyond step 4's progress lines and **Inaccessible context**. The PR carries the posted entries, and § *Output* counts the held-back ones.

## Review head checks

Start the script's `review` mode before **Review** begins, and stop it whenever Review ends. Launch reviewers in the background, so that its outcome reaches you while they work.

On Codex, its outcome wakes nothing. Collect it with `yield_time_ms:1000` after each `wait_agent` return and between batches of your own review work. Keep each wait or batch within four minutes (`timeout_ms` at most 240000), so that you notice a push within about five.

The outcome can also arrive after a reviewer's return. So read `gh pr view <number> --json state,headRefOid` yourself before you accept each return, and again before you render the completed review.

When the script reports `moved:` or `closed:` or fails, or your read shows another head or state, fails or is malformed, stop accepting results. Cancel the pass's active reviewers and review commands under `./references/workflow/delegated-waiting.md` § *Per-host primitives*. Discard partial and late returns; intentional cancellation never takes `reviewer failed`, inline fallback, or clean-review output. Confirm all review work has stopped before another **Sync** can change the checkout. Then remove the scratch directory of each reviewer the pass launched under `./references/workflow/agent-scratch.md` § *Cleanup*. If termination cannot be confirmed, keep those directories, stop the loop, and name the outstanding handles and kept directories.

On a new head, report `Review stopped: head moved (<expected-head> -> <live-head>)` and take **Head moved**. That pass counts toward the cap and retains no partial findings for the next one. A non-OPEN PR or a failure ends the loop with that reason.

## The watch

The watch is the script's `push` mode. Give it check names, as `failing`, only where **Already reviewed** or step 7 **Continue** says so. Keep it running until another outcome arrives or the user calls it off. Meanwhile run nothing against the PR, and report one progress line per check-in.

- `updated: <sha>` opens the next pass.
- `cleared: <sha>` after **Already reviewed** opens the next pass at **Sync**.
- `cleared: <sha>` after step 7 **Continue** repeats steps 3–6 as **Continue** does after its check poll. The new CI snapshot replaces this pass's earlier CI findings in the review's Findings and in the original Critical/Major tier.
- `closed: <state>` and `error: <reason>` end the loop.

During the watch that **Continue** started, the user may waive a stricter term or a listed finding, or say that an unmet term now holds, except one about findings, which only a review settles. Stop that watch without ending the loop, then repeat steps 3–6 on the same reviewed head, as `cleared: <sha>` does there. Otherwise only a push would act on the message. Count the pass as not yet polled, because a check may be running again.

## Check release

`./references/engineering/review.md` § *Stored defaults* defines what an instruction about ignored checks means and which checks an offer in brackets may name.

**Holding line.** Name every check that the latest read shows outside buckets `pass` and `skipping`.

- `🔵 In progress: waiting for CI at <head-sha>: <check> (<pending | failed | action required>)[; <check> (<state>)…][; say "ignore <check>" to release every check with that name for this run]`

When the check poll reports `queued:`, print the line again for the checks it names, with the state `queued for 10 minutes`.

**Asked to approve.** When the user asks whether you can approve, or says something like "don't wait for CI", answer with everything that keeps you from approving, giving checks in the holding line and when you last read them. Leave the poll or watch running, because this releases nothing.

**Changes.** Take each name to ignore or count again exactly as the user wrote it, because reads match exact names and a check can register late. When one has no effect on the next read, including one given at the start, say why at once and give the exact names of checks that hold approval or are ignored. Apply every change to the ignored checks, including one the approval condition makes, where the run stands:

- During step 7's poll or watch: stop it, and go on as § *The watch* does after a waiver.
- During the watch **Already reviewed** started: stop it the same way. Go on as after `cleared:` if the PR still has the expected head, else restart the watch.
- At any other time: the next checks read, poll, watch or approval applies it.

## Ending

The loop ends at the first of these, and nothing else:

- a code/CI-clear pass that submitted its verdict or reported why neither clean verdict was available
- **Continue** ending a pass with no original Critical/Major entries and unknown CI
- a **Decide** or **Dedupe** read with inaccessible context, preserving any earlier submission
- the completed 10th pass, whether it submitted a review, suppressed duplicates, or observed a moved head
- the watch reporting `closed:` or `error:`
- a wait that fails under § *Host*
- review work whose termination cannot be confirmed
- a Sync stop: wrong branch, uncommitted work, a failed fetch, a worktree removal refused during **Fall-through**, or a refused fast-forward or differing `HEAD` where **Fall-through** moves to no other survivor
- a selected-PR read failing, returning malformed data, reporting a non-OPEN state, or failing the base branch check during Sync, Review, CI snapshot, Dedupe, or Continue
- a `review-code` or `publish-pr-review` stop other than its named head-moved outcome or the publisher's `CI pending` or `CI failed`
- a Setup stop
- your call-off

On a clean ending, remove only the worktree Setup added, if any. Run `git -C <main-checkout-path> worktree remove <path>`, without `--force` and under `./references/workflow/pr-checkout.md` § *PR checkout*. A refusal leaves the worktree in place, naming Git's reason. Retain any remaining worktree on other endings. The branch stays.

## Output

One final response when the loop ends.

- **Headline:** why it ended, with the PR number, title, and URL when Setup resolved them. After a delta pass, word a clean ending as `no Critical/Major from commits since <prev-head>`.
- **Worktree:** report each worktree Setup added and whether removal succeeded. Name any retained path and the reason.
- **Passes:** one line per pass. Name its number, reviewed head, review mode, CI state, and cumulative found and suppressed counts by selected tier. Add its held-back counts by tier. These count the Minor findings and Improvements that step 4 **Decide** never selected in that pass. Render the review mode as `delta from <prev-head>` or `full (<reason>)`, taking the reason from step 2's `full review (<reason>)`. List each submission's scope, inline and body post counts, and verdict, including submissions before a later stop or head move. An interrupted review uses its expected head and `not run` for CI and counts, and for a review mode not yet recorded; name the observed head on a mismatch. Report a pass skipped under **Already reviewed** on its own unnumbered line: `already reviewed at <head>`. For no submission, use verdict `none` and name the reason, including unknown CI, already reported, inaccessible dedupe context, or head moved.
- **Evidence:** each completed review's risk tier and reason, and each Major its **Summary** names as left out. Mark stale reviews.
- **Findings:** on any ending other than clean, render the latest review's original selected entries, **Still open** entries and listed condition findings included, in `review-code`'s Findings format, improvements marked `🔵 FYI`. Dedupe never removes them from this report. Omit on a clean ending or before any review completed. When the latest review was interrupted or marked stale by **Head moved**, render only listed condition findings, each with the head it was last checked at. The PR may not carry those.
- **Inaccessible context:** each completed review's entries, and each failed or incomplete GitHub read you saw, the review's included, with the reason. Omit when none.

Close it with one Handoff block for the whole loop (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** why the loop ended and the submissions it posted, pointing at the **Headline** and **Passes**; on an unclean ending, the findings still standing, pointing at **Findings**.
- **Know:** CI left pending or unknown, a review **Head moved** made stale, and **Inaccessible context** entries. When CI still held the last pass, name each holding check. For each that § *Check release* lets you offer, say that a rerun started with "ignore <check>", and no condition term requiring it, releases it. Name each ignored failing check that a checks read in this run reported, each ignored pending check that the latest one reported, and each changed test file that is `not run` or `unknown` (`./references/engineering/review.md` § *Verification Scripts*). When the last pass completed a delta review, say it covered the commits since `<prev-head>`, not the whole PR, which `/review-code <PR URL>` reads. When the run's tier is wider than `Critical/Major only`, name an earlier run-tier review that held this run to Critical/Major. Under the same condition, a delta pass or an already-reviewed head before any run-tier submission limits the tier to commits after your last review on this PR. Name that limit where it applied. When any pass held entries back, name the sum of the per-pass held-back counts by tier from **Passes**. Label it a per-pass sum, which counts an entry once for each pass that held it back. Name any worktree left in place. When a clean high-risk pass ended in a COMMENT, repeat who can approve from the publisher's step 6 report. If the user asked for approval but the request did not count (`./references/engineering/review.md` § *Approval condition*), say so, because nothing else explains the COMMENT. On someone else's PR, add that a new run started with that request can approve. Name each stricter term still unmet. On an unclean ending, repeat any approval condition and ignored-checks instruction the user gave, as they now stand, because a rerun must state them again.
- **Next:** with findings posted, the options are `/fix-findings`, which addresses what was posted and can commit retained fixes once per batch, plus any fix-forward, if all commit gates pass, and `/review-code` alone, a fresh pass that runs the local scripts (none on a fork PR) and posts nothing. Rerun `/review-pr-loop` to keep watching once fixes are pushed or a stop's cause is cleared. At a head that **Already reviewed** settles, a rerun waits for a push, or for the failing checks to pass when only CI entries hold it. Resolving the thread of each inline finding that holds it lets a rerun review the same head without a push. Each review pass rechecks every earlier finding and open outside report, and posts a resolved finding of yours again while it is still present. Say what clears each one left, as `../publish-pr-review/SKILL.md` step 4 does. A comment that supersedes a body entry makes it **addressed** only when the entry has no `file:line` anchor, such as a CI entry. A rerun with a tier wider than `Critical/Major only` covers only commits after your last review on this PR, unless its first review runs in full. To cover the whole PR at that tier, run `/review-code <PR URL>`, then `/publish-pr-review` with the tier instruction, such as "publish all tiers". `git worktree remove <path>` removes a worktree the loop left in place.
