# PR Slices

## Cutting and handing off

Once the checkpoint that ends a lower slice has landed its commit, run `git branch <slice-branch> <sha>` with it and tell the user that the slice can be prepared. If the name holds another commit here or on GitHub, ask. Stay on the task's branch and record nothing more. Without a landed commit, cut nothing, say so and, with commits off, offer to list the uncut slices as one PR.

In the Handoff, **Next** lists finished, unmerged slices bottom first instead of the review suggestion. Restore only missing lower branches with a landed checkpoint and no PR. Reuse existing checkouts. Otherwise give `git worktree add <path> <slice-branch>` for each lower branch. Run `/prepare-pr -n 3` in each checkout, last in the task's worktree. Start each when the one below is ready. Before merging, press **Rebase stack** when offered and wait for checks again.

## Preparing a slice

The plan's task owns every slice. Pass its folder to `update-pr-description`. On lower slices give it to `fix-findings` read-only, because `/implement-task` may still write it.

1. **Base.** Target the task's base for the lowest slice or a merged predecessor. Otherwise target the preceding PR's branch. If missing or closed unmerged, stop and tell the user to prepare it first.
2. **Sync.** On every divergence, stop with Sync's command. Never force-push. Rebase only before first publication. Before rebasing an upper slice, require both checkpoint SHAs (current and preceding, `result.md`) in HEAD. Replay after the predecessor's SHA even onto an ancestor.
3. **Before each push and verdict**, verify `<fresh-base>...HEAD` shows only this slice and every base matches step 1. Otherwise stop. For replay problems, conflicts or an unlinked `BEHIND` PR, suggest `/rebase` then push. For wrong targets, name **Unstack** if needed, `gh pr edit <n> --base <base>` and bottom-up preparation.
4. **Link** this PR to its open predecessor unless linked. Use the predecessor's `.stack.number` (from `gh api`, not `gh pr view`) with `gh api repos/{owner}/{repo}/stacks/<number>/add -F 'pull_requests[]=<n>'`, else `gh api repos/{owner}/{repo}/stacks -F 'pull_requests[]=<below>' -F 'pull_requests[]=<n>'`. Stop on failure and suggest retrying.

**Verdict.** Recheck the reviewed head and base. Require exactly the planned open predecessors linked in order to the task's base. Check any stack with `gh api repos/{owner}/{repo}/stacks/<number>`. Name merging PRs and count their checks and reviews. Report `Not ready` on mismatch, uncertainty or missing expected CI. If CI never started, name the likely cause and have the user close and reopen the PR. When a stacked head lacks its base's tip, GitHub reports `CLEAN` but blocks the merge. Then `Ready to merge` becomes `Ready after Rebase stack and green checks`. **Next** adds "Press **Rebase stack** if offered, wait for checks and merge lowest first. Then remove each merged slice's worktree and branch yourself, because after GitHub's rebase the kit's cleanup can refuse." Ready PRs need no rerun.
