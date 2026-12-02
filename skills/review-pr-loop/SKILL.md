---
name: review-pr-loop
description: Use when asked to watch a PR until it is clean. Posts findings and watches pushes. Approval may need evidence and engineer sign-off. Runs a same-repo PR's documented build and start commands locally. Removes any review worktree it adds once clean.
argument-hint: '[PR number or URL; defaults to the PR of the checked-out branch]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. This is an engineering skill: also read `./references/engineering/rules.md` and apply it on top of the core.

**Model invocation:** requires a confirmed proposal (`./references/workflow/skill-conventions.md` § *The invocation gate*).

Composite over one PR: review it (`review-code`), publish available findings (`publish-pr-review`), settle CI, then watch the head until a pass is clean.

Standing consent comes from your invocation by command, by a verified Orca request naming the PR and carrying the writes this consent covers (`./references/workflow/skill-conventions.md` § *Orca verified request*), or by a confirmed proposal that named the PR, the repository writes below, the reviews this run posts with their evidence attachments, and the approval or own-PR comment a clean pass submits. That consent covers every review this run posts, that approval or comment included, and every write below. It holds on the PR Setup resolves and no other (`./references/workflow/skill-conventions.md` § *The invocation gate*). **Publish** pre-selects `publish-pr-review` step 4's picker for each submission, including a second submission within one pass. Edit no code, title, PR state, or merge. The only writes to the repository are the one worktree Setup adds where no checkout holds the review branch, the local `<review-branch>` it creates with that worktree where none exists, that branch's upstream config on a fork PR, the `refs/pull/<number>/head` fetches in Setup and **Sync**, **Sync**'s fast-forward of that branch, the PR base fetches that **Already reviewed** and each `review-code` and `publish-pr-review` run make (`./references/workflow/pr-lookup.md` § *The PR base*), that worktree's removal on a clean ending or after a failed populate step, or on a **Sync** fall-through before Setup adds one in the next survivor, and the disposable capture checkout `./references/engineering/review-evidence.md` § *Capture* adds and removes.

Apply `./references/engineering/review-evidence.md` throughout the pass. Session-owned capture may also run documented build/start commands in a disposable checkout and write retained evidence under that file's § *Capture*, without editing reviewed source.

The PR's checks stand in for the project's verification scripts, so no pass runs lint, typecheck, or tests locally (`./references/engineering/review.md` § *Verification Scripts*). This substitution does not skip evidence capture.

## Host

Launch and collect the check poll and watch through `./references/workflow/delegated-waiting.md` § *Shell commands*. The check poll and the watch take the default silence interval. The check poll keeps it despite its own deadline, because a `gh` read inside it can block past that deadline (`./references/workflow/delegated-waiting.md` § *How to wait*). If the host's named shell tools are unavailable, stop under § *Output* and name the missing capability. When the silence watch for the check poll or the watch is missing, denied, or failed, do not run that program unwatched. If it was launched, stop it under `./references/workflow/delegated-waiting.md` § *Per-host primitives*, including its cooperative-termination fallback. Then stop under § *Output* and name the missing watch.

## Setup

- Resolve the PR once. With a number or URL, read that PR; with no argument, read the checked-out branch's. Use `gh pr view <target> --json number,title,url,state,headRefOid,headRefName,baseRefName,isCrossRepository`. Require `OPEN`, naming any other state and stopping.
- Read the run's tier once per `./references/engineering/review.md` § *Published tier*.
- Read the run's ignored checks: resolve `review.ignoredChecks` once per `./references/engineering/review.md` § *Stored defaults*. Every checks read under that file's § *Verification Scripts*, as in step 1 **Already reviewed** and step 3 **CI snapshot**, applies that result. § *Check poll* and § *The watch* receive it as `<ignored-checks>` and leave those checks out of their pending tests.
- A model-invoked run (`./references/workflow/skill-conventions.md` § *The invocation gate*) proposes the run here as one question. Nothing is searched, fetched, added, or posted before the confirmation; a user-invoked run has passed it. The question names:
  - the PR by number and title;
  - the home search below, where the current checkout is not this repository;
  - the worktree it would add where no checkout holds the branch, with the local branch and fork upstream config that come with it;
  - the `refs/pull/<number>/head` fetches, fast-forwards, and base-branch fetches each pass makes;
  - the worktree's removal on a clean ending or after a failed populate step, or when it cannot reach the PR head and the run moves to the next matching checkout, which may add one there;
  - the reviews it will post, with evidence summaries and the screenshots it uploads to GitHub;
  - the run's tier, which each pass publishes. When that tier is wider than `Critical/Major only`, add that each pass publishes it until a review of yours here has published that tier or one including it, and Critical/Major only afterward. Also add that the tier covers only commits after your last review on this PR, where one exists. Name `/review-code` without `-i`, then `/publish-pr-review` with the same tier instruction, as the route that covers the whole PR;
  - each check the ignored-checks read above resolved: **Already reviewed** and **CI snapshot** read it as skipped. A pending ignored check alone starts no check poll. Neither the check poll nor the watch waits while it is pending;
  - retained evidence, and on a same-repository PR the startup/build commands capture runs locally for every head the watch picks up, under your account with its file and network access and only environment credentials cleared, driven in an isolated browser context rather than your signed-in profile;
  - on an eligible clean pass, the approval it submits from your account, or the comment that replaces it on your own PR; engineer sign-off is requested where risk or evidence requires it.
- Parse `<host>/<owner>/<repo>` from the selected PR URL. Set `GH_HOST=<host>` and `GH_REPO=<host>/<owner>/<repo>` for every later `gh` call, background process, helper, and sibling skill. Do not change GitHub CLI configuration.
- Name the review branch: `headRefName` for a same-repository PR, and `pr-<number>` for a fork PR (`isCrossRepository` true), whose branch name can collide with yours.
- Require a local checkout whose remote normalizes to the exact selected `<host>/<owner>/<repo>` under `./references/workflow/pr-lookup.md` § *The PR base*. Try the current checkout first. If it does not match, search with `find "$HOME" -maxdepth 5 -type d -name '<repo>' -not -path '*/node_modules/*' -not -path '*/.*'`. Keep each hit where `git -C <hit> remote -v` has that exact normalized identity. Reduce each kept hit to the first entry of its `git worktree list --porcelain`, then deduplicate. Where none survives, ask for a path and offer none. Otherwise rank the survivors by the review branch's state and continue in the first without asking. First come survivors where a non-prunable worktree whose `branch` is `refs/heads/<review-branch>` has empty `git status --porcelain`, run under the PR checkout rule in `./references/engineering/review-evidence.md` § *Capture*. Next come survivors with a local `<review-branch>` that no worktree holds, then survivors with neither, then the rest. Break ties within a rank by sorted absolute path. Announce the pick as one progress line (`./references/workflow/user-facing-messages.md` § *Blocks*): `🔵 In progress: checkout <path>; also matched <other paths>`, dropping `; also matched <other paths>` when one survives. Every picked or named path came from the search.
- Resolve the main checkout as the first entry of `git worktree list --porcelain`, read from the current checkout.
- Resolve the PR remote using the same exact normalized `<host>/<owner>/<repo>` identity. Where none does, stop naming the remotes and their URLs.
- Require a checkout on the review branch because `review-code` reviews the current branch for an approval verdict. Use a non-prunable worktree whose `branch` is `refs/heads/<review-branch>`, including the main checkout. Ignore unrelated prunable entries. Where a prunable entry names the review branch or the planned path below, stop and name `git worktree prune` for the user to run.
- Where none holds the branch, add one at `<main-checkout-path>.worktrees/<number>-<slug>`, `<slug>` being `headRefName` after its last `/`. PR 345 on `fix/ledger-invalidation-safe-rebuild` gives `345-ledger-invalidation-safe-rebuild`. Where that path exists and is not an empty directory, stop and name what occupies it. Both cases below fetch the head first with `git fetch <pr-remote> refs/pull/<number>/head` under the hook-free checkout rule in `./references/engineering/review-evidence.md` § *Capture*. That ref reaches same-repo and fork heads alike. A failed fetch stops Setup, naming the remote and Git's error. When `git worktree add` succeeds and its populate step then fails, first remove the added worktree with `git -C <main-checkout-path> worktree remove --force <path>`. Then stop Setup, naming the path and the populate step's Git error. Announce the result as one progress line (`./references/workflow/user-facing-messages.md` § *Blocks*): `🔵 In progress: worktree <path> on <review-branch>`.
  - A local branch `<review-branch>` exists that no worktree holds: run `git worktree add --no-checkout <path> <review-branch>`, then populate it with `git -C <path> reset --hard --no-recurse-submodules`. Run both under the hook-free checkout rule in `./references/engineering/review-evidence.md` § *Capture*, without its filter flags. Sync fast-forwards it to the PR head as usual.
  - No local branch exists: run `git worktree add --no-checkout -b <review-branch> <path> FETCH_HEAD`, then populate it with `git -C <path> reset --hard --no-recurse-submodules`. Run both under the hook-free checkout rule in `./references/engineering/review-evidence.md` § *Capture*, without its filter flags. On a fork PR, then set `branch.pr-<number>.remote <pr-remote>` and `branch.pr-<number>.merge refs/pull/<number>/head`, as `gh pr checkout` does, so branch-based PR lookups in that worktree find the PR.
- Every pass, the check poll, and the watch run in that checkout, the one Setup found or the one it added. Every Git command and file-tool read or search there, by this loop or a sibling skill, follows the PR checkout rule in `./references/engineering/review-evidence.md` § *Capture*.
- Require `git status --porcelain` empty there, run under the PR checkout rule. Uncommitted work would enter every review and diverge from the head the checks ran on.
- Carry the selected number, host, repository, and expected head into every pass, sibling skill, helper, and watch (`./references/workflow/pr-lookup.md`). Each live read uses that selected PR rather than rediscovering one from the branch.
- Read whether the run's tier was already published here. Resolve the authenticated login on the selected host with `gh api user --jq .login`, then read `gh pr view <number> --json reviews`. A review by that login with non-null `submittedAt` whose `Published:` line names the run's tier or a cumulative tier that includes it (`../publish-pr-review/SKILL.md` step 3) counts as a submitted run-tier review, whichever head or run posted it. A failed read stops Setup.

Every Setup stop uses § *Output*, including stops after worktree creation. Report `Passes: none — Setup stopped: <reason>` and name any added worktree left in place.

The cap is 10 passes. Start with the run-tier state Setup read. Otherwise only a successful **Publish** submission that selected the run's tier or a tier that includes it sets it.

## The pass

Announce pass `i` as one progress line (`./references/workflow/user-facing-messages.md` § *Blocks*): `🔵 In progress: review pass <i>/10 on PR #<n> at <head-sha>`.

1. **Sync.** Repeat Setup's checkout checks under the PR checkout rule in `./references/engineering/review-evidence.md` § *Capture*: `git rev-parse --abbrev-ref HEAD` equals the review branch and `git status --porcelain` is empty. Stop naming the branch or dirty paths otherwise. Read the selected PR by number for `state,headRefOid,baseRefName,reviews`; require `OPEN`. Where local `HEAD` differs from that `headRefOid`, run `git fetch <pr-remote> refs/pull/<number>/head` then `git merge --ff-only FETCH_HEAD`. Pass `-c core.sparseCheckout=false` to that merge only in the worktree Setup added. Run the fetch under the hook-free checkout rule in `./references/engineering/review-evidence.md` § *Capture*, and the merge under that rule without its filter flags. A failed fetch stops the loop, naming the remote. A refused fast-forward means the branch and PR diverged: stop, name both heads, and leave any reset to the user. Where the resulting `HEAD` differs from `headRefOid`, re-read the selected PR once. Continue when its live `headRefOid` equals `HEAD`; otherwise stop naming both heads. Carry the matching value as this pass's expected head.

   **Fall-through.** This applies only to the first Sync after Setup, in a checkout Setup picked from several survivors. There a refused fast-forward, or a head that still differs after the re-read, moves to the next survivor in Setup's ranking order instead of stopping. Where Setup added a worktree in the abandoned survivor, first remove it with § *Ending*'s clean-ending command. A refused removal stops the loop, naming Git's reason and leaving the worktree in place. Announce the move as one progress line (`./references/workflow/user-facing-messages.md` § *Blocks*): `🔵 In progress: checkout <next path>; <abandoned path> cannot reach PR head <sha>`. Rerun Setup in the next survivor from resolving the main checkout through its `git status --porcelain` check, then repeat Sync. When no survivor remains, take the stop above. A single survivor or a later Sync keeps that stop. Only one added worktree exists at a time.

   **Already reviewed.** Check the reviews from the read whose head matched. A candidate is a review by the authenticated login with non-null `submittedAt` whose `Coverage:` line names `head <expected head>` (`../publish-pr-review/SKILL.md` step 3). Only where a candidate exists, resolve the current merge-base per `./references/workflow/pr-lookup.md` § *The PR base*. Use that read's `baseRefName`, the PR remote, and the expected head as `<head-sha>`. A failed fetch or merge-base matches no candidate, so the pass continues to step 2. A candidate matches when its `Coverage:` line also names `base <current merge-base>` and takes the full form `PR changes` or the delta form `PR changes since <sha>` (`./references/workflow/review-delta.md` § *Coverage forms*). A `commit range` candidate never matches. A matching candidate approves the head when its `state` is `APPROVED`. A `COMMENTED` candidate whose body carries an `Approval:` line also approves it, as an own-PR approval comment does. A `DISMISSED` candidate does not approve the head, even with an `Approval:` line.
   Where matching candidates exist, read the selected PR's checks once per `./references/engineering/review.md` § *Verification Scripts*. A failed checks read leaves the head unsettled. A failing check is one in bucket `fail` or `cancel` with a `state` other than `ACTION_REQUIRED`. Where a matching candidate approves the head and that read shows no failing check, the approval settles the head. Pending checks alone do not keep it from settling.

   Where matching candidates exist, the checks read succeeded, and no approval settled the head, an open Critical/Major finding by the authenticated login can settle it. This covers both a head no matching candidate approves and an approval that met a failing check. Only in those cases fetch review threads, review bodies, and general comments as step 5 **Dedupe** does. A fetch gap that would stop the loop in **Dedupe** leaves the head unsettled here without stopping the loop. The head settles only when the classification below finds an open Critical/Major finding and a matching candidate's body already carries a CI entry for each failing check. A failing check with no such entry leaves the head unsettled, so step 3 **CI snapshot** turns it into its finding.

   When every read succeeds, classify the fetched findings through `../triage-findings/SKILL.md` § *Classify addressed vs unaddressed*, as **Dedupe** does. Only two kinds of finding can settle the head: an entry in a matching candidate's body, and the first comment of a matching candidate's thread. A thread belongs to a candidate when its first comment's `reviewId` equals that candidate's `id` (`./references/scripts/pr-comments.md`). Body entries and threads of any other review, such as one at an older head, never settle it. An open Critical/Major finding is one of these in the **open** bucket that opens with `🔴 Critical` or `🟡 Major` without a `(Pre-existing)` label after the marker (`./references/workflow/user-facing-messages.md` § *Surface adapters*). A **verify** or **addressed** finding does not settle the head. A body entry whose locator is neither a `file:line` nor a tracked path is a CI entry. Its locator is its check's name (`./references/engineering/review.md` § *Verification Scripts*). A CI entry counts as open only while its check is in bucket `fail` or `cancel` with a `state` other than `ACTION_REQUIRED`. A CI entry whose check is absent from the checks read, passing, pending, or skipped does not count. As in step 3 **CI snapshot**, no CI entry counts when the checks read shows a check in bucket `pending`.

   On a settled head, skip steps 2–7. A skipped pass does not count toward the cap; the next pass reuses its number. When open Critical/Major findings settle the head and every one is a CI entry, report `🔵 In progress: <expected head> already reviewed; waiting for a push or for <checks> to pass` as one progress line, naming their checks. Start § *The watch* with the expected head as `<reviewed-head>` and those check names as `<ci-checks>`. Otherwise report `🔵 In progress: <expected head> already reviewed; waiting for a push` as one progress line. Then start § *The watch* with the expected head as `<reviewed-head>` and no check names. An unsettled head, including one with no matching candidate, runs the pass from step 2, where **Dedupe** keeps entries already posted from posting again.

2. **Review.** Execute `../review-code/SKILL.md` with no review argument and only `-i`, supervising it under § *Review head checks*. Supply the selected PR context, expected head, and this loop as the outer workflow. Suppress the inner sign-off question. `review-code` resolves the delta base from the PR's published reviews on every pass (`./references/workflow/review-delta.md` § *Resolving the previous head*). Carry no previous head from an earlier pass. Record its `delta from <prev-head>` or `full review (<reason>)` announcement as the pass's review mode. Because this skill has no verify phase, its standalone settle runs in full unless a head check interrupts it. Its launch packet carries `verification scripts: skip — the session reads the PR's checks` (`./references/workflow/reviewer-contract.md` § *Launch packet*). Session-owned evidence capture still runs; only its documented startup/build commands are added to the existing execution surface. A fork PR adds none (`./references/engineering/review-evidence.md` § *Capture*). Sync leaves `Divergence` at `None`. Retain its Evidence field, object identity, and fingerprint for every publication. On completion, print **Summary**, **Evidence**, **Reviewed**, and **Review pass**, with `scripts: CI` on the latter. Any terminal stop other than the named head-moved outcome stops the loop. That outcome takes **Head moved** below.

3. **CI snapshot.** Read the selected PR's `state,headRefOid`; a head mismatch takes **Head moved**, while a failed read or non-OPEN state stops. Read the checks per `./references/engineering/review.md` § *Verification Scripts*. Repeat the selected PR read after the checks before any decision.
   - A snapshot yields CI findings only when no check is pending or this pass has already polled. There, append the Major findings that section makes to the review's Findings.
   - Pending checks are nonterminal until **Continue** runs the poll, and a failed or cancelled check beside them waits for that later snapshot because a rerun can still pass it. Checks still pending after the poll leave CI unknown, as checks whose `state` is `ACTION_REQUIRED`, no checks, and a failed read do. Name this context in the pass display.

**Head moved.** A named expected/live head mismatch marks the review stale and discards its remaining unpublished entries and evidence confirmation. Retain artifact directories as stale evidence. Stop active review work under § *Review head checks* and submit no further review for that head. Preserve every successful submission and the run-tier submission state it established. Record the expected head and every value already known, using `not run` for later phases. Unless this was pass 10, restart § *The watch* with that pass's expected head as `<reviewed-head>`. Its fresh stability interval must complete before `updated:` opens the next pass. Refresh the selected PR in Sync; never carry the observed head forward as review state.

4. **Decide.** Until a run-tier review has been submitted, select CI findings and every entry in the run's tier, Improvements included when the tier names them. Afterward, select only Critical/Major findings, including CI findings. Under a delta, also select every **Still open** entry `review-code` lists, in the Critical/Major tier. Accumulate this pass's original selected entries by tier, including CI findings and **Still open** entries, for approval gating and the final report. Exclude entries already submitted or suppressed in this pass from later batches, without counting them again. Entries labeled `Pre-existing` (`./references/engineering/review.md` § *Pre-existing findings*) publish in their severity tier but never count as original Critical/Major entries for code/CI-clear, clean, or ending decisions. Mark code/CI clear only when that original Critical/Major tier is empty and a nonempty check snapshot contains only `pass` or `skipping`. Mark the pass clean only when code/CI is clear and evidence approval is eligible under `./references/engineering/review-evidence.md` § *Approval eligibility*. A non-empty batch goes through **Dedupe**. An empty code/CI-clear batch goes to **Publish** with all three supplied tiers empty. Otherwise go to **Continue** without submitting an empty review.

5. **Dedupe.** Run this only for a non-empty batch. Resolve `<kit-root>` per `./references/workflow/task-store.md` § *Resolving `<kit-root>`*. Fetch review threads with `node <kit-root>/scripts/pr-comments.ts <PR-URL>` and read its JSON per `./references/scripts/pr-comments.md`. Fetch review bodies and general comments with `gh pr view <number> --json reviews,comments` per `../triage-findings/SKILL.md` § *Fetch*. Use the authenticated login Setup resolved.

   Missing tools, failed reads, `paginationComplete: false`, or any incomplete thread comments stop the loop. Report the gap under **Inaccessible context** and submit no further review.

   Classify fetched candidates through `../triage-findings/SKILL.md` § *Classify addressed vs unaddressed*. Only its open findings authored by the authenticated login may suppress an entry. Match an anchored entry on normalized path and claim. Match other unanchored entries on locator and claim. A matching finding suppresses an anchored or unanchored entry only when its severity marker equals or outranks the entry's. Rank markers as `🔴 Critical`, `🟡 Major`, `🟢 Minor`, then `🔵 FYI`. Rank each entry by the GitHub marker `./references/workflow/user-facing-messages.md` § *Surface adapters* assigns it. Normalize a fetched legacy prefix per that file's § *Markers* first; a finding with no recognized marker suppresses no anchored or unanchored entry. A matching finding labeled `(Pre-existing)` suppresses only an entry that carries the label too. Suppress a CI entry only when a standing review body contains both its check name and claim. Always suppress a **Still open** entry, because its finding already stands open on the PR (`./references/workflow/review-delta.md` § *Earlier findings*). Keep every other entry, including one whose matching findings all fail the severity or label condition.

   If every batch entry is suppressed, repeat **CI snapshot**'s selected PR read before proceeding. A head mismatch takes **Head moved**; another failure stops. Report found and suppressed counts by selected tier. A code/CI-clear pass goes to **Publish** with all three supplied tiers empty; otherwise go to **Continue**. If entries remain, supply each retained entry in its original tier to **Publish**. Retain the original review's **Reviewed** provenance.

6. **Publish.** When entries remain or the pass is clean, execute `../publish-pr-review/SKILL.md` immediately over the supplied tiers. Pass `review-pr-loop using review-code` as workflow identity and the retained evidence. Also pass each ignored failing check (`./references/engineering/review.md` § *Verification Scripts*) from this pass's latest **CI snapshot** read. Set publication scope to the run's tier until a run-tier review has been submitted, and `Critical/Major only` afterward, including clean routes. Pass a COMMENT override unless the pass is clean, including while CI or evidence approval is pending. For retained entries, pin the option matching that publication scope. Only a clean pass with no retained entries pins `Post approval — 0 comments`. Pin `Attach evidence` only when publish step 4 offers it (step 3 prepared an attachment and a browser integration is available) and no earlier submission in this run attached the same evidence fingerprint; otherwise pin `No evidence`. The supplied tiers override its normal step 1 source; all counts and payloads derive from them. Its preconditions, live recheck, and own-PR COMMENT substitution still run. Print its step 6 report for each submission.

   A named head-moved outcome takes **Head moved**. A named evidence-not-attached outcome reruns that submission once with `No evidence` pinned, recording `not attached (<reason>)` under **Evidence**. Any other publication stop ends the loop. After a successful submission, mark a run-tier review submitted if this submission selected the run's tier or a tier that includes it. A submitted clean pass ends the loop, including one with retained Minor findings or Improvements. When code/CI is clear but approval remains pending, publish retained findings as COMMENT first, skip an empty submission, then take **Engineer sign-off** below. Otherwise go to **Continue**.

**Engineer sign-off.** Present the retained evidence, or the reviewed object for `none` at risk `high`, and request confirmation under `./references/engineering/review-evidence.md` § *Presentation and sign-off*. Unknown applicability ends the loop with approval pending. Incomplete evidence takes the same confirmation, naming each gap. Declined confirmation or an unavailable reply interface also ends it pending. Hold for an explicit reply when only confirmation is missing; silence cannot advance the pass.

Before accepting confirmation, recheck the selected PR, full review identity, and index and artifact hashes for required evidence. A moved head takes **Head moved**. Changed base or evidence invalidates confirmation and stops for a fresh review/evidence set; a failed identity or hash read counts as changed. A non-OPEN PR or failed selected-PR read stops. On a matching confirmation, update the retained Evidence field and repeat steps 3–6 on the same reviewed head without rerunning Review or incrementing the pass. Previously submitted entries stay excluded. A new CI failure or pending check returns through the normal decision/poll path, without treating the reply as passing checks.

7. **Continue.** When CI is pending and this pass has not polled, repeat **CI snapshot**'s selected PR read. A mismatch takes **Head moved**; another failure stops. Run § *Check poll*. Its `moved: <sha>` outcome takes **Head moved**, naming that SHA as the observed head. Otherwise repeat steps 3–6 on the same reviewed head, without rerunning **Review** or advancing the pass counter. This publishes newly observed CI failures or a clean verdict after any earlier findings submission. Poll at most once per pass. When CI is not pending or this pass already polled, end when the original Critical/Major tier is empty and CI is unknown, naming the unavailable context. Otherwise end on pass 10 or start § *The watch*. When this pass's original Critical/Major tier (step 4 **Decide**) is nonempty and holds only CI findings, start it with their check names as `<ci-checks>`. Otherwise start it with no check names.

Minor findings and Improvements do not hold the loop open. Those outside the run's tier stay outside the selected set. After a run-tier submission, every Minor finding and Improvement is outside it. A pass renders no finding text in chat. The PR carries the posted entries, and § *Output* counts the held-back ones.

## Review head checks

These checks supervise the review phase from inside it, the exception `./references/workflow/skill-conventions.md` § *The rule* permits.

During **Review**, the session reads `gh pr view <number> --json state,headRefOid` using Setup's selected host and repository. Check at entry and every 60 seconds through setup, delegated waiting, inline review, and settlement. Keep waits and work batches within that interval, rechecking after each wait or batch. Recheck before accepting a reviewer return and before rendering completed review output, even when the interval has not elapsed.

Launch delegated reviewers in the background so the session can check the PR while they work. Use bounded waits or a condition monitor through `./references/workflow/delegated-waiting.md` § *Per-host primitives* and § *Shell commands*. Cap shell collection waits at 60 seconds while supervising a review, overriding that reference's longer default. These remote reads do no work against the reviewed tree. Run capture's build and start commands in the background the same way.

When a check reports a head mismatch or a non-OPEN PR, or a recheck before acceptance or rendering fails, stop adopting evidence. Cancel the pass's active reviewers, review commands, and capture processes through the stop primitive `./references/workflow/delegated-waiting.md` § *Per-host primitives* names for the host, and remove the capture checkout under `./references/engineering/review-evidence.md` § *Capture*. Where cancellation is unavailable, use the cooperative-termination fallback in `./references/workflow/delegated-waiting.md` § *Per-host primitives*. Discard partial and late returns; intentional cancellation never takes `reviewer failed`, inline fallback, or clean-review output. Confirm all review work has stopped before another **Sync** can change the checkout. Then remove the scratch directory of each reviewer the pass launched under `./references/workflow/agent-scratch.md` § *Cleanup*. If termination cannot be confirmed, keep those directories, stop the loop, and name the outstanding handles and kept directories.

On a head mismatch, report `Review stopped: head moved (<expected-head> -> <live-head>)` and take **Head moved**. A non-OPEN PR ends the loop with that reason. A failed or malformed interval read is a skipped check, retried at the next interval. A failed or malformed recheck before accepting a reviewer return or rendering output ends the loop with that reason. Remove any condition monitor when Review completes or stops. A head-moved pass counts toward the cap and retains no partial findings for the next pass.

## Check poll

Write this program to a temporary scratch file, substituting the resolved number, host, repository, and reviewed head. Substitute `<ignored-checks>` with the ignored-checks result Setup resolved, written as one JSON array of strings on one line. Write `[]` when no check is ignored. Substitute `<heartbeat-file>` with an absolute path beside that scratch file. Launch it as `sh <scratch-file>` and collect it in the selected checkout (`./references/workflow/delegated-waiting.md` § *Shell commands*). Each iteration touches the heartbeat file after its `gh` reads return. Name that file as the silence watch's progress log (`./references/workflow/delegated-waiting.md` § *How to wait*). Remove the scratch file, the pid file, and the heartbeat file once collected. A nonzero exit or missing `settled`/`pending`/`moved:` outcome stops the loop. A changed head prints `moved: <sha>` and ends the poll early; a failed head read falls through to the checks read. The poll settles only when the `--json name,bucket` read reports no check outside `<ignored-checks>` in bucket `pending`. One failed check beside running ones therefore keeps it polling. A read returning no JSON settles it too, leaving a PR with no checks and a failed `gh` call to step 3.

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

Write this program to a temporary scratch file, substituting the resolved number, host, repository, and the head the pass reviewed. Substitute `<ci-checks>` with the check names **Already reviewed** or step 7 **Continue** passes, written as one JSON array of strings on one line. Every other start replaces `<ci-checks>` with nothing. Substitute `<ignored-checks>` as § *Check poll* does. Substitute `<heartbeat-file>` with an absolute path beside that scratch file. Launch it as `sh <scratch-file>` and collect it in the selected checkout (`./references/workflow/delegated-waiting.md` § *Shell commands*). Each iteration touches the heartbeat file after its `gh` reads return. Name that file as the silence watch's progress log (`./references/workflow/delegated-waiting.md` § *How to wait*). Run nothing against the PR while it is in flight, and report one progress line per check-in. Remove the scratch file, the pid file, and the heartbeat file once collected. A nonzero exit or missing `updated:`/`cleared:`/`closed:`/`error:` outcome stops the loop.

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
      | if any(.[]; .bucket == "pending" and (.name | IN($ignored[]?) | not)) then "pending"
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

It polls every minute and reports a changed head that has stood five minutes. Another push restarts only that stability interval. It retries a failed head read at the next poll. Five consecutive failed head reads print `error: gh pr view failed`. A successful head read resets that count. With check names substituted, it also reads the checks whenever the live head equals `<reviewed-head>`. It prints `cleared: <reviewed-head>` once no check outside `<ignored-checks>` is pending and no named check is in bucket `fail` or `cancel` with a `state` other than `ACTION_REQUIRED`. A named check absent from that read counts as cleared. A failed checks read changes nothing. While the live head differs, it skips the checks read, so a push still ends in `updated:`. It has no deadline and runs until it prints an outcome or you call it off. Its one printed line is the whole outcome. `updated: <sha>` opens the next pass. After **Already reviewed**, `cleared: <sha>` opens the next pass at **Sync** with the same pass number, because the skipped pass did not count toward the cap. After step 7 **Continue**, `cleared: <sha>` repeats steps 3–6 on the same reviewed head, without rerunning **Review** or advancing the pass counter, as **Continue** does after its check poll. Its CI snapshot replaces this pass's earlier CI findings in the review's Findings and in the original Critical/Major tier. `closed: <state>` and `error: <reason>` end the loop.

## Ending

The loop ends at the first of these, and nothing else:

- a clean pass with eligible evidence approval and no original Critical/Major entries, its verdict submitted
- approval pending because applicability is unknown, confirmation was declined, or the reply interface is unavailable
- changed base or evidence while awaiting confirmation, requiring a fresh review/evidence set
- a pass with no original Critical/Major entries and unknown CI, after any retained lower-tier entries were submitted
- a dedupe read with inaccessible context, preserving any earlier submission
- the completed 10th pass, whether it submitted a review, suppressed duplicates, or observed a moved head
- the watch reporting `closed:` or `error:`
- the check poll or watch failing to launch, collect, or return a valid outcome
- review work whose termination cannot be confirmed
- a Sync stop: wrong branch, uncommitted work, a failed fetch, a worktree removal refused during **Fall-through**, or a refused fast-forward or a head that still differs from the re-read `headRefOid` where **Fall-through** moves to no other survivor
- a selected-PR read failing, returning malformed data, or reporting a non-OPEN state during Sync, Review, CI snapshot, Dedupe, Engineer sign-off, or Continue, except a failed or malformed Review interval read
- a `review-code` or `publish-pr-review` stop other than its named head-moved outcome or the evidence-not-attached outcome that step 6 reruns with `No evidence`
- a Setup stop
- your call-off

A clean ending removes the worktree Setup added, after **Publish** posts the eligible verdict: `git -C <main-checkout-path> worktree remove <path>`, without `--force` and under the PR checkout rule in `./references/engineering/review-evidence.md` § *Capture*. Pending endings retain it. Preserve evidence directories under `./references/engineering/review-evidence.md` § *Capture*. A refusal leaves the worktree in place, naming Git's reason. The branch stays.

## Output

One final response when the loop ends.

- **Headline:** why it ended, with the PR number, title, and URL when Setup resolved them.
- **Worktree:** the path Setup added, where it added one. A clean ending or a failed populate step removes it; any other ending leaves it in place for `/fix-findings`.
- **Passes:** one line per pass. Name its number, reviewed head, review mode, CI state, and cumulative found and suppressed counts by selected tier. Add its held-back counts by tier. These count the Minor findings and Improvements that step 4 **Decide** never selected in that pass. Render the review mode as `delta from <prev-head>` or `full (<reason>)`, taking the reason from step 2's `full review (<reason>)`. List each submission's scope, inline and body post counts, and verdict, including submissions before a later stop or head move. An interrupted review uses its expected head and `not run` for CI and counts, and for a review mode not yet recorded; name the observed head on a mismatch. Report a pass skipped under **Already reviewed** on its own unnumbered line: `already reviewed at <head>`. For no submission, use verdict `none` and name the reason, including unknown CI, already reported, inaccessible dedupe context, or head moved.
- **Evidence:** each pass's retained directory and capture, confirmation, and eligibility state, plus each evidence set's attachment state (attached, naming its submission, or not attached). Mark discarded objects stale; name evidence gaps even with no findings.
- **Findings:** on any ending other than clean, render the latest review's original selected entries, **Still open** entries included, in `review-code`'s Findings and Improvements formats. Dedupe never removes them from this report. Omit on a clean ending, before any review completed, or when the latest review was interrupted or marked stale by **Head moved**.
- **Inaccessible context:** failed or incomplete selected-PR, CI, and dedupe reads, with the reason. Omit when none.

Close it with one Handoff block for the whole loop (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** why the loop ended and the submissions it posted, pointing at the **Headline** and **Passes**; on an unclean ending, the findings still standing, pointing at **Findings**.
- **Know:** CI left pending or unknown, a review **Head moved** made stale, and failed reads, pointing at **Inaccessible context**. Name each ignored failing check that a checks read in this run reported (`./references/engineering/review.md` § *Verification Scripts*). When the run's tier is wider than `Critical/Major only`, name an earlier run-tier review that held this run to Critical/Major. Under the same condition, a delta pass or an already-reviewed head before any run-tier submission limits the tier to commits after your last review on this PR. Name that limit where it applied. With it, name `/review-code` without `-i`, then `/publish-pr-review` with the same tier instruction, as the route that covers the whole PR. When any pass held entries back, name the sum of the per-pass held-back counts by tier from **Passes**. Label it a per-pass sum, which counts an entry once for each pass that held it back. Name retained artifacts in **Evidence** and a worktree left in place in **Worktree**.
- **Awaiting you:** the evidence or confirmation requirement reported in **Evidence**.
- **Next:** with findings posted, the options are `/fix-findings`, which addresses what was posted and commits it before you push, and `/review-code` alone, a fresh pass that runs the local scripts (none on a fork PR) and posts nothing. Rerun `/review-pr-loop` to keep watching once fixes are pushed or a stop's cause is cleared. A rerun waits for a push at a head your full (`PR changes`) or delta (`PR changes since <sha>`) review covered at the current merge-base (**Already reviewed** in § *The pass*). It waits only when that review approved the head or left an open Critical/Major finding of its own. An approval holds the rerun only while no check fails, reading the run's ignored checks as skipped. When only failing CI entries hold the head, the rerun also resumes once those checks pass. Resolving the thread of each such inline finding lets a rerun review the same head without a push. That delta pass rechecks every earlier finding (`./references/workflow/review-delta.md` § *Earlier findings*). It posts each resolved finding that is still present again, and it drops one the session confirms is `not a defect`. A comment that supersedes a body entry makes it **addressed** only when the entry has no `file:line` anchor, such as a CI entry. A rerun with a tier wider than `Critical/Major only` covers only commits after your last review on this PR. To cover the whole PR at that tier, run `/review-code` without `-i`, then `/publish-pr-review` with the tier instruction, such as "publish all tiers". `git worktree remove <path>` removes a worktree the loop left in place.
