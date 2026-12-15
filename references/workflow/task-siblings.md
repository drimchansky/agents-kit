# Multi-Part Efforts: Sibling Folders

Propose sibling tasks when an effort has delivery seams that can land and be verified independently (`./decomposition.md`). Each confirmed sibling has its own context, goals, plan, result, optional ticket, and lifecycle (`./task-layout.md`). Goal count or file count alone does not require a split. A tightly coupled fix stays in one folder.

When the user explicitly requests one task, keep one folder and one plan. Use the useful seams to bound its steps by verifiable outcomes, dependencies, and checkpoints.

When parts have a blocking order, the `NN-` folder prefixes give that order:

```
.agents/tasks/01-schema/
.agents/tasks/02-api/
.agents/tasks/03-ui/
```

Use the task's parent as the group folder. If that parent is an Archive or Backlog container, use its parent instead. A registered store root named Archive or Backlog is itself the group folder for its direct tasks (`../scripts/task-move.md`).

When finding siblings in the group or its lifecycle containers, include only folders with the same containing store as the task. Use the innermost store on each physical path. Skip a container owned by another store. If neither folder belongs to a store, use the same group and container search.

A plan step that waits on a sibling names that sibling, or one of its steps, on its `**Depends on:**` line (`../templates/plan.md`). Name the sibling by its folder name, written `<folder>` or `<folder> Step <n>`, such as `01-schema Step 2`.

`taskCitation` and `stepRefsIn` in `scripts/task-state.ts` carry this citation form, a sanctioned copy per `references/maintenance/repository.md` § *Consumer lists*.

A citation of a sibling is met once that sibling's plan is `done`. A citation of one of its steps is met once that step is checked. Read the plan's status and steps from a read-only task-state run (`../scripts/task-state.md`; `<kit-root>`: `./task-store.md` § *Resolving `<kit-root>`*) on the sibling's folder in the same parent or under `<parent>/Archive/`. Once the plan is `done`, a step citation is met through `done` only when that run's `steps` list holds the cited step and shows it checked. Otherwise the step citation stays unmet, because the cited step is missing from, or unchecked in, the sibling's `done` plan. Check this before any commit record or merge proof. Such a citation takes neither. A citation of either form stays unmet when the helper is unavailable, the run exits non-zero, or neither place holds the sibling's folder. The recorded-done rule below is the exception: it can meet a citation of a sibling without a plan, whose run exits 1. When the sibling's `result.md` Current state `**Pointers:**` record a branch as `` branch `<branch>` ``, a citation of the sibling stays unmet until that branch is merged. That run's `currentState` holds those Pointers. The same branch requirement covers a step citation met through `done` and one whose branch is marked `(removed …)`. Under a live branch, a step citation met by its checked step before the plan is `done` instead needs its commit record's commit merged.

Read commit evidence only from the sibling's step `**Commit:**` lines and its Final implementation commit record (`./task-result.md`), never from its task history. In a record with multiple `**Commit:**` lines, such as a migrated Final record, read the last. A landed commit is written `` SHA `<sha>` ``; a settled hand-over names its landed SHA. A verification-only write keeps a step's Commit line while that commit contains the verified work. Re-executing the work clears the line until a gate covers it again. `./task-delivery.md` § *Checkpoint and final commits* owns gate invalidation and settlement.

For a done sibling with a live branch, require its current `## Final implementation commit` before testing merge, for either citation form. Accept a landed SHA, settled hand-over, or `none — no task changes`. A missing, failed, unrun, or unsettled final gate leaves the citation awaiting the sibling's final commit. If the work was committed by hand, tell the user to record the landed SHA as `` SHA `<sha>` `` on the Final record's `**Commit:**` line. A removed branch is not live.

For a checked step of a sibling that is not done, read the cited step's own Commit line. With a recorded branch, require a covering SHA before the merge checks. Without one, the citation awaits commit of that step. For work committed by hand, tell the user to enter the covering SHA as `` SHA `<sha>` `` on that step's Commit line. If a no-change gate established no SHA, tell the user to revise the citing plan's dependency through `plan-task` if the work produced no commit.

Run the merge checks read-only in the repository that `./task-delivery.md` § *Branch and worktree creation* → **Which repository** picks for the sibling. Resolve `<default-branch>` there. Test the local default branch's current head without fetching. Accept the first successful proof in order:

1. **Ancestry:** `./task-delivery-edges.md` § *Removal* → **Ancestry** on `<branch>`, with `<default-branch>` as `<target>`.
2. **Merged PR:** `gh pr view <branch> --json number,state,mergeCommit,headRefOid` reports state `MERGED`. Require `git merge-base --is-ancestor <mergeCommit.oid> <default-branch>` to exit 0. When `<branch>` exists locally, also pass the head check on `<branch>` (`./task-delivery-edges.md` § *Removal* → **Head check**), so the merged PR holds the branch's current tip. This proof also applies when the branch no longer exists locally, without that head check.
3. **Patch equivalence:** `./task-delivery-edges.md` § *Removal* → **Patch equivalence** on `<branch>`, with `<default-branch>` as `<target>`.

Missing `gh`, an unresolved repository, failed reads, and unresolved branches provide no proof. A branch marked `(removed …)` takes the merged-PR proof without its head check. When its marker carries `merged at <sha>`, first accept `git merge-base --is-ancestor <sha> <default-branch>` exiting 0. Without `merged at`, when the merged-PR proof fails, prove the commit of the sibling's current successful Final record instead. `<sha>` is that record's `` SHA `<sha>` `` or settled hand-over's SHA. When its `**Commit:**` line reads `none — no task changes`, take the covering SHA its `**Notes:**` line records with that no-change outcome. If no SHA was established, this fallback supplies no proof. Run proofs 1 and 3, in order, substituting `<sha>` for `<branch>`. If neither succeeds, the citation stays unmet, awaiting merge of commit `<sha>`. In any other case where no proof succeeds, the citation stays unmet, awaiting merge of that branch. When proof 2 read state `MERGED` but `<mergeCommit.oid>` is missing locally or is not an ancestor of `<default-branch>`, that unmet citation awaits update of the local default branch instead. Apply that local-default-branch outcome also when the removed marker's `merged at <sha>` ancestry test fails and no later proof succeeds. When proof 2's merge-commit test passed but its head check failed on a missing PR head, that unmet citation instead awaits the PR head `<headRefOid>`, which is not available locally. Name it and the fetch the user needs under `./task-delivery-edges.md` § *Removal* → **Missing PR head**.

Under a live branch, a checked-step citation before done proves the SHA on the cited step's Commit line. Substitute that SHA for `<branch>` in proofs 1 and 3. Proof 2 keeps the branch's PR lookup and merge-commit ancestry test. Run its head check on the step SHA even when the branch is unavailable locally. Without proof, the citation awaits merge of that SHA. The local-default-branch and missing-PR-head outcomes above still apply.

A branch entry records its base as `` branch `<branch>` (base `<base>`) `` (`./task-delivery.md` § *Branch and worktree creation*). A removed marker keeps that base as its last item, `` base `<base>` `` (`./task-delivery-edges.md` § *Removal*). Read a base only from these exact forms; other base text, such as a base followed by a SHA, leaves the base unread. A sibling branch takes the shared-base path when its entry reads the same `<base>` as the citing task's live branch entry, `<citing-branch>` below. That `<base>` must differ from `<default-branch>`. On that path, first run the branch, step-commit, and removed-branch tests above against the local `<base>` branch's current head, in place of `<default-branch>`. When none succeeds there, run them against `<default-branch>`. If neither run succeeds, take the `<base>` run's outcome. Its local-default-branch outcome awaits update of the local `<base>` branch instead. When the `<base>` run succeeds, the citing-branch tests below name `<base>` in place of the default branch in their outcomes. Every other sibling takes only the default-branch tests and outcomes above.

With no recorded branch, read the sibling's context Domain (default engineering) and resolve the engineering repository through **Which repository**. Skip commit and merge checks only for a non-engineering sibling or an unresolved repository. For a resolved engineering repository, require the Final record for a done sibling or the cited step's Commit line for a checked step before done. Apply the corresponding missing-record and manual-commit guidance above. A no-change Final uses the covering SHA in its Notes; without one, the citation awaits the sibling's final commit. Name revising the citing plan's dependency through `plan-task` if the cited work produced no commit. Run proofs 1 and 3 against the local default branch on the resulting SHA. If neither passes, the citation awaits merge of that SHA.

Also check the citing task's own `result.md` Current state `**Pointers:**` for a live `` branch `<branch>` `` entry. An entry marked `(removed …)` is not live. With no recorded live branch, apply the checkout rule below. Otherwise, call that branch `<citing-branch>` and keep the following tests read-only, without fetching. For a sibling branch that passed the merge check, repeat the ordered proofs above against `<citing-branch>` in place of `<default-branch>`. Accept the sibling tip's ancestry, the merged PR's merge-commit ancestry and head check, or patch equivalence to the citing branch. If none succeeds, the citation stays unmet, awaiting update of the citing branch from the default branch. When the repeated proof 2's merge-commit test passed but its head check failed on a missing PR head, apply the missing-PR-head outcome above instead. For a removed sibling branch that passed the merge check, first test its marker's `merged at <sha>`, when present. Accept `git merge-base --is-ancestor <sha> <citing-branch>` exiting 0. Otherwise use the merged-PR proof against `<citing-branch>`, without its head check. When a merged PR is found, require `git merge-base --is-ancestor <mergeCommit.oid> <citing-branch>` to exit 0. Missing `gh`, a failed read, no merged PR, or any other exit fails that proof. Without `merged at`, when that proof fails, run proofs 1 and 3, in order, against `<citing-branch>` on the Final record's `<sha>` that the removed-branch rule above takes. If no test succeeds, the citation stays unmet, awaiting update of the citing branch from the default branch.

For a sibling SHA that passed the merge check, repeat its proofs against `<citing-branch>` in place of `<default-branch>`. A step commit `<sha>` under a live branch takes this rule instead of the branch tests above and repeats proofs 1 to 3. Other SHAs repeat proofs 1 and 3. If none succeeds, apply the same unmet outcome awaiting update of the citing branch from the default branch. A repeated proof 2 takes the missing-PR-head outcome as the branch tests above do.

With no recorded live branch, `implement-task` §4 **Source** repeats those branch or SHA tests against the selected current checkout's `HEAD` instead of `<citing-branch>`. Run them read-only in that checkout, without fetching. If none succeeds, the citation stays unmet, awaiting update of the current checkout. The `start-group` brief and `implement-task` §1 check for `to-do` and `blocked` plans take no further test beyond the default-branch proofs in this case.

A sibling without a plan in the same parent, not under `<parent>/Archive/`, meets a citation of itself or of one of its steps once it is recorded done. A done-record line in the parent's `GROUP_CONTEXT.md` qualifies under `./task-store.md` § *Shared group context*. A dated line under its own `CONTEXT.md` `## Decisions` can instead record its work as done, or the ticket its Scope line in the parent's `GROUP_CONTEXT.md` names. An answered entry still under its own `## Open Questions` can record either as done too.

Siblings share no sibling-level context file or cross-folder links. Duplicate needed facts into each context when no applicable ancestor holds them. Within a registered root, cite group-wide constraints from `GROUP_CONTEXT.md` (`./task-store.md` § *Shared group context*). Name and source each inherited fact; every folder remains independently discoverable and movable, and a folder with a plan remains archivable.

Keep one effort's siblings in one parent. Finished parts with a plan move under `<parent>/Archive/`; unstarted parts park under `<parent>/Backlog/` (`./task-archiving.md`, `./task-backlog.md`). A recorded-done part without a plan stays in its parent, where its done record still meets sibling citations.

Choose and materialize cuts through `./decomposition.md` and `decompose-task`.

## Writing sibling citations

For each new or changed sibling citation on a `**Depends on:**` line, retain the intended target across retries. When drafting, retain both task identities, containing stores and plan states, including confirmed absence. For a numbered target, retain the step number and its work or confirmed absence. Use the group and store rules above.

For a new plan or revision, take the [group write lock](./task-store.md#group-write-lock) on the shared physical group folder. Include it even without a group file or registered store. Combine it with all revision locks below in one set.

Under all locks, immediately before writing, repeat the lookup from disk and compare both sides with the draft's baseline. Require the same work at an existing cited number. An already absent target must remain absent to keep the pending citation. Apply the existing recorded-done and execution checks separately.

On drift, ambiguity or failed reads, hold the write and release before rebuilding or asking. Never substitute different work without clarification. Repeat the checks on every attempt and keep the locks through verification. Write only the citing task's own authorized edits.

## Revising a cited plan

When drafting a step revision, retain the task identity, selected root, live plan and citation sources. Apply [Writing sibling citations](#writing-sibling-citations) to outgoing dependencies. Check each affected number for both sibling citations and group dependencies.

- Search sibling `plan.md` files in the group folder and its `Backlog/`, excluding `Archive/`. Find `<folder> Step <n>` on each `**Depends on:**` line naming the revised task.
- Apply `./task-store.md` § *Shared group context* → **Group dependencies** to every inherited group and the task's own citations. Check `result.md` Current state, including retained Pointers, and active Blocked or In review waits. Count each reference even when the answer verifies.

Even after an empty scan, apply `./task-store.md` § *Group write lock* through the plan write and verification. Include every directory eligible under **Read root-to-task**, even where `GROUP_CONTEXT.md` is absent. Respect **Lifecycle containers are transparent**. Include the task's group folder and all groups cited by the live or proposed dependencies.

Under the full set, recheck the task, root, plan and citation sources against the draft's baseline. Repeat both searches from disk immediately before writing. On drift or conflict, write nothing and release before rebuilding or asking. Repeat the locked checks on every attempt.

Keep the same work at each cited number. Insert a new step as `Step 3a` or `Step 3b` instead of shifting a cited step to another number.

Before removing, deferring, renumbering or replacing cited work, raise each affected reference under `../../CORE_RULES.md` § *Ask Before Assuming*. Name each citing sibling step and `plan-task` to update its plan. Hold incompatible changes until the owners update the references and a fresh check finds no conflicting citations. This check grants no write access. Never edit another task's plan.

Refer an obsolete result dependency to the result owner for a separate [retained wait change](./task-result.md#changing-a-retained-step-wait). After that write, restart the revision from disk and repeat both locked searches. Never change a wait as part of the plan write.

Hold affected changes for clarification when evidence is missing or ambiguous. Continue independent revisions.
