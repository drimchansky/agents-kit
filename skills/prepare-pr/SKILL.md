---
name: prepare-pr
description: Use when asked to get your own PR ready to merge or review. Repeats rebase, verified review and fixes until nothing blocks, up to five times, pushing at the start and the end. Then rewrites the description and reports readiness. Opens a missing PR as a draft. Never merges.
argument-hint: '[-n N (full-review passes, default 2)] [-x [N] (cross-vendor full reviews)] [--ask | -a (as in fix-findings)]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. Apply `./references/engineering/rules.md` on top.

**Model invocation:** requires a confirmed proposal (`./references/workflow/skill-conventions.md` § *The invocation gate*).

## Setup

The typed command, or a proposal naming these, authorizes fast-forwarding and rebasing the checked-out branch, pushing it (by force only over a tip this branch held before), opening or stacking its draft PR, searching task folders for its task, replacing the PR's title and description, and each `fix-findings` run with its agents, testers, temporary worktrees, commits, any fix-forward, private choice history, its cleanup and task notes. Stop on the default branch, another author's PR or uncommitted changes.

## Loop

If a step stops early, go to Finish.

When this repository's plan lists the branch under `## PR slices`, or lists several and its task's Pointers record the branch, apply `./references/workflow/pr-slices.md` § *Preparing a slice*. It takes precedence. <!-- cold -->

1. **Sync.** Fetch the branch's tip from GitHub, if any. When it contains HEAD, run `git merge --ff-only --no-overwrite-ignore <tip>`. When they diverged and no `git reflog <branch>` entry contains `<tip>`, stop, because a push would drop a colleague's commits. Name both commits and print this for the user to run, saying `<unused backup>` keeps what exists only here:

   ```
   (cd -- '<worktree>' && test "$(git symbolic-ref -q HEAD)" = 'refs/heads/<branch>' && git branch '<unused backup>' 'refs/heads/<branch>' && git switch --no-overwrite-ignore -C '<branch>' <full tip SHA>)
   ```

   Then run `../rebase/SKILL.md` onto the PR's base, else the task's, else the default branch. Push in the first round only, because each push restarts CI, and by force only with `--force-with-lease=<branch>:<tip>`. A refused push stops the run. With no open PR, open a draft on that base (`../../CORE_RULES.md` § *Workflow*). While pushes are on hold, do neither and go on with the local commits.
2. **Review.** Run `../review-code-triage-verify/SKILL.md` without a PR argument. The first review takes `-n` (default 2) and any `-x`. So does one after a rebase that resolved conflicts, because older commits changed too. Every other review takes only `-i`, with the SHA of `HEAD~<k>` as `<prev-head>` and the Critical and Major blockers fixed since the last review as earlier findings. `<k>` counts the commits made since the last reviewed head, because a rebase changes their hashes.
3. **Decide.** Print its **Rounds** line. A finding blocks when it is Critical or Major, or a Minor marked `cited by N/N` (none at `-n 1`). Withdrawn findings, `Pre-existing` ones and those the user declined in this run never block.
   - Go to Finish when nothing blocks, or after the fifth review, as no review would check its fixes.
   - Otherwise run `../fix-findings/SKILL.md` on the review's findings except declined ones, with any `--ask` or `-a`. Return to step 1 if it landed commits, left no fix uncommitted, and settled every blocker by a fix or the user's decline, else Finish, as the next review could miss the rest.

## Finish

Unless a step stopped early or pushes are on hold, push what the PR lacks, by force only with Loop's lease, without waiting for checks on the commit it replaces. Run `../update-pr-description/SKILL.md` on `#<n>`, if any. If the review finished and nothing blocks, read the checks per `./references/engineering/review.md` § *Verification Scripts*. While any is pending, reread them for up to 30 minutes per `./references/workflow/delegated-waiting.md`, as an unapproved check never ends.

## Output

- **Verdict:** `Not ready` with the cause, unless a completed review of the PR's current head left no blocker, the description was written, every check passed or was skipped, and `mergeStateStatus` is not `UNKNOWN` (reread it), `DIRTY` or `BEHIND`. Then `Ready for review by other engineers` when `reviewDecision` is `REVIEW_REQUIRED` or `CHANGES_REQUESTED`, else `Not ready` if `BLOCKED`, else `Ready to merge`. Name skipped checks. Say if none ran, or if the last review read only part of the PR.
- **Rounds:** a line per review: head, what it read (the whole PR or its last `<k>` commits), counts by severity, blockers.
- **Open:** remaining and declined findings, each Major a review left out as decided, choices the run picked, and uncommitted or unpushed work.

Close with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*). **Done** lists the fix commits. **Know** carries what still holds from every review's and fix run's, and each changed test file that is `not run` or `unknown`. For a ready draft, **Next** gives `gh pr ready <n>`.
