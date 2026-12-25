---
name: prepare-pr
description: Use when asked to get your own PR ready to merge or review. Repeats rebase, push, verified review and fixes until nothing blocks, five reviews at most. Then rewrites the PR description and reports whether the PR is ready. Opens a draft if there is no PR. Never merges.
argument-hint: '[-n N (review passes, default 2)] [-x [N] (cross-vendor reviews)] [--ask | -a (as in fix-findings)]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. Read `./references/engineering/rules.md` for the engineering overlay.

**Model invocation:** requires a confirmed proposal (`./references/workflow/skill-conventions.md` § *The invocation gate*).

## Setup

Run on the checked-out branch and its PR. The typed command, or a proposal naming them, authorizes rebasing that branch, pushing it (by force after a rebase), opening its draft PR, each `fix-findings` run with its agents, testers, temporary worktrees, commits, any fix-forward, private choice history and task notes, searching task folders for the branch's task, and replacing the PR's title and description. Stop on the default branch, on another author's PR, or with uncommitted changes.

## Loop

1. **Sync.** Fetch the base: the PR's, or the default branch without a PR. When the branch is behind it, run `../rebase/SKILL.md`. Push. After a rebase, use `--force-with-lease=<branch>:<sha>`, `<sha>` being the remote tip the branch contained before it, so the push cannot drop someone else's commit. With no open PR, open a draft.
2. **Review.** Run `../review-code-triage-verify/SKILL.md` without a PR argument, with `-n 2` or the user's count and any `-x`.
3. **Decide.** Print the round's **Rounds** line. A finding blocks when it is Critical or Major, or a Minor whose `cited by k/N` marker counts every pass that returned. Withdrawn findings, `Pre-existing` ones and those the user declined in this run never block.
   - With a blocker, run `../fix-findings/SKILL.md` on the review's findings except declined ones, with any `--ask` or `-a`. Return to step 1.
   - Go to Finish when nothing blocks, after the fifth review, when `fix-findings` commits nothing or no blocker was fixed or declined, or when a step stops early or leaves uncommitted changes. The fifth review's findings stay unfixed, because no review would follow.

## Finish

Push landed fixes, then run `../update-pr-description/SKILL.md`. If the review finished and nothing blocks, run `gh pr checks <n> --watch` for up to 30 minutes under `./references/workflow/delegated-waiting.md` § *Shell commands*, because a check awaiting approval never ends. Then read the checks per `./references/engineering/review.md` § *Verification Scripts*.

## Output

- **Verdict:** `Not ready`, naming the cause, unless a completed review of the PR's current head left no blocker, no check is failing or pending, and `mergeable` is `MERGEABLE` (reread while `UNKNOWN`). Then `Ready for review by other engineers` when `reviewDecision` is `REVIEW_REQUIRED` or `CHANGES_REQUESTED`, else `Ready to merge`. Say when no check ran.
- **Rounds:** one line per review with its head, counts by severity and blockers.
- **Open:** the last review's remaining findings, the declined ones, each choice the run picked, and uncommitted or unpushed work.

Close with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*). For a ready draft, **Next** gives `gh pr ready <n>`.
