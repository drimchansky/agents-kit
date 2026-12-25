---
name: implement
description: Use when asked to implement, build, fix, or change something and no saved plan or review findings cover it. Takes a request described in the session or pointing at a file, issue, or diff.
argument-hint: '[what to implement] [-e [native|codex|claude] [model] [effort] (e.g. -e opus xhigh)]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. Load the domain pack: take the task's `**Domain:**` (default `engineering`; infer from the request when there's no `CONTEXT.md`) and apply `./references/<domain>/rules.md` on top of the core, plus the pack file each phase calls for (`execution.md`, `verification.md`, …). If the domain has no pack, run the neutral methodology and say so.

Implement framed changes and report in chat. Write only work products, parallel-batch merge evidence under `~/.local/state/agents-kit/implement/`, and the user's settled decisions about the session's task. Run each item inline or delegated under `./references/workflow/executor-routing.md` § *The registry and its authorization*. Engineering items may also receive a selected independent tester pass under `./references/workflow/tester-contract.md` § *Direct implementation binding*.

When the user settles such a decision, save only that decision under `./references/workflow/task-writes.md`, because `implement-task` tracks progress. <!-- cold -->

Make no Git mutation except these transient coordinator-managed Git worktrees.

- Executor worktrees for parallel batches (`./references/workflow/parallel-batch.md` § *Coordinator-side parallel batch*). <!-- cold -->
- The detached comparison worktree for engineering diagnostics (`./references/workflow/executor-coordinator.md` § *Write-mode routing* → **Engineering diagnostics**).
- The Prove-It throwaway worktree (`./references/engineering/verification.md` § *Stop-the-Line (when either tier fails)*).

## Flags

- `-e [native|codex|claude] [model] [effort]`: engine, model, and effort for delegated items, one to three words in any order, such as `-e opus xhigh`; resolve under `./references/workflow/executor-routing.md` § *Selection*.

## References

Apply `./references/workflow/execution-loop.md`, the resolved domain's execution.md and verification.md, and relevant surface checklists. Engineering work uses `./references/engineering/`.

## When to Use

Use for a direct change of any size without a task folder. For an existing task without a plan, use this skill when the user asks to make the change without one.

Executing an existing task's plan uses `implement-task`. Assessment without implementation uses `review-code`.

## Process

### 1. Frame the Ask

When the request names a task by slug or path, or explicitly asks to work in the task this session established, take `./references/workflow/implement-task-edges.md` § *Existing-task gate* before framing. <!-- cold -->
Any other request skips the gate and runs as direct work without a task folder.
A gate stop ends the run without a frame or edits. Close it with §5's Handoff block: its Awaiting you names what the stop awaits, and its Next names the gate's route.

State each requested item and its verify criterion before implementation. The frame supplies both execution and acceptance contracts.

- After the gate, read the task's `goals.md`, `ticket.md`, and `CONTEXT.md` when present. In `goals.md`, use only current goals under `## Goals`. Exclude `## Retired` (`./references/workflow/task-goals.md` § *The Goals File: Durable IDs, Cited by Step*). Frame each goal and ticket acceptance criterion the request covers as an item criterion, in its recorded wording. List each other one in the frame as outside this run's scope. <!-- cold -->
  In §5, list under **Follow-ups** each outside goal or ticket acceptance criterion this run does not verify as met under `./references/workflow/execution-acceptance.md` § *Acceptance discipline*. Reading alone never counts as verification.
  In `CONTEXT.md`, treat each `## Decisions` line, `## Not Doing (and Why)` entry, and `## MVP Scope` **Out:** bullet as a settled rule (`./references/workflow/context-schema.md`). <!-- cold -->
- Optionally declare per-item file/directory surfaces when independent parallel work is plausible. Undeclared items run serially.
- Keep the fix within the agreed area under `../../CORE_RULES.md` § *Ask Before Assuming*.
- Ask about ambiguity affecting scope; otherwise state the interpretation. Show the frame before work beyond one obvious change.

For engineering items, apply `./references/workflow/tester-contract.md` § *Coordinator selection* when `./references/workflow/executor-routing.md` § *The registry and its authorization* authorizes testers. Include selected tester delegation and its test/fixture edits in the frame.

### 2. Ground Truth

Establish target and authoritative sources under `./references/workflow/execution-loop.md` § *Ground truth before work* and the domain's execution.md recipe. Record framework sources and unresolved sourcing in §5.

### 3. Run the Loop

Apply `./references/workflow/execution-loop.md` and `./references/workflow/execution-recovery.md` before the first item. Bindings:

- **Source:** one framed item and its predeclared criterion.
- **Record:** this session's chat; §5 reports from it.
- **Blocked:** stop at the failed item without skipping ahead; report failure, attempts, and what is needed or awaited.
- **Acceptance:** verify the frame live in chat. For engineering, also apply `./references/engineering/acceptance-gate.md` independently of framed criteria. Report local implementation separately when downstream live verification is pending; gaps in observed behavior trigger Stop-the-Line.
- **Health boundaries:** after each merged batch before dependent work and at §4's end-of-run gate before acceptance. A tail batch shares the final boundary. Run the domain's integrated recipe at its resolved scope (`./references/engineering/verification.md` for code). Between boundaries, prove each item's full outcome tier, including domain per-unit checks (`./references/workflow/execution-loop.md` § *Two verification tiers*).
- **Integration assertions:** exercise the whole ask end to end once before acceptance.

Respect dependencies. Pause for requested inspections between items under `./references/workflow/execution-loop.md` § *Health boundaries*. Otherwise finish every item without pausing, then give §5's report.

#### Execution strategy: delegation by judgment

Apply `./references/workflow/write-mode-posture.md` to every item. Before launch, complete the `./references/workflow/executor-contract.md` § *Launch packet* items with the original ask, item/criterion, established grounding, and edit surface. That grounding includes each task-level or inherited fact or rule from §1 that binds the item.

Before inline edits, apply `./references/workflow/executor-coordinator.md` § *Inline surface check* to the item's declared paths, otherwise its framed scope. Settle any widening under §1 and `./references/workflow/execution-recovery.md` § *Scope changes mid-execution* before outside edits.

Launch the selected engine through `./references/workflow/executor-routing.md` under `./references/workflow/executor-coordinator.md` § *Bindings*, implement binding. Serial items use the shared tree. Record every item's placement under Executed.

**Parallel batches.** Apply `./references/workflow/parallel-batch.md` § *Coordinator-side parallel batch*. Require declared, pairwise-disjoint surfaces and independent items; undeclared items remain serial. Merge in frame order. Bound a tail batch at §4; otherwise finish merges and required re-proofs before one boundary preceding dependent work. Do not run health per merged item. <!-- cold -->

After executor intake or an inline item's outcome proof, apply `./references/workflow/tester-contract.md` § *Coordinator launch* and § *Coordinator intake* to selected items before advancement.

**Judgment stays here.** Keep framing, evidence decisions, all health boundaries, and reporting with the coordinator. Capture a pre-launch baseline, then apply `./references/workflow/executor-coordinator.md` § *Write-mode routing* intake to every return. Read every evidence heading; route failures and escapes to failure handling. Re-prove outcomes when intake requires it.

**Fallback is inline execution.** Report failed, hung, or unavailable executors and execute their items inline. Ask first where `./references/workflow/executor-routing.md` § *External launches and recovery* requires. Surface escapes or merge conflicts discard the worktree under the merge gates, then rerun inline or serially. Remove all coordinator-managed worktrees after incorporation; no executor writes a record or status.

### 4. Confirm the Ask Is Met

In order: exercise the whole end-to-end outcome, run the integrated-health boundary at the domain's resolved scope, then apply `./references/workflow/execution-acceptance.md` to each framed item against live behavior. For engineering, resolve every live target through `./references/engineering/acceptance-gate.md` even if the frame omitted deployment. Record assertion and health separately. Report local success with each pending check's fields (`./references/workflow/task-lifecycle.md` § *Companion result file*) when delivery awaits rollout or access; close observed failures before claiming completion.

### 5. Report

Use chat lists; apply `./references/workflow/execution-acceptance.md` § *Before presenting* and domain checks on the full changed surface. Health must cover final unchanged bytes. For code, check shared/export consumers and cite framework grounding; stop or record ungrounded patterns under the domain's rules.

For one obvious change, report only **Shipped**, **Verified**, and anything failed or pending, then the Handoff.

- **Shipped:** `file:line` (or the domain's equivalent) per change, with what changed.
- **Verified:** per item and required check, proof owner, coordinator assignment/re-run case where applicable, command/test/observed behavior, status, and evidence. Retain pending/open checks under `./references/workflow/executor-coordinator.md` § *Write-mode routing*.
- **Asserted:** whole-ask outcome and how exercised, separate from Health.
- **Health:** every boundary under the domain's format (`./references/engineering/verification.md` § *What a boundary records*).
- **Executed:** each item's placement, inline or delegated, with its basis; explicit selection and launch evidence under `./references/workflow/executor-routing.md` § *External launches and recovery*; frame-ordered parallel merges; and any announced fallback.
    - Report any retained batch directory under `./references/workflow/parallel-batch.md` § *Coordinator-side parallel batch*. <!-- cold -->
- **Sources:** framework URLs and unsourced patterns with reasons; omit when none.
- **Deviations:** changes from the frame and reasons; omit when none.
- **Follow-ups:** remaining work; omit when none.
- **Delivery:** for engineering, each applicable target's live evidence or supported N/A; otherwise each pending check with the fields `./references/workflow/task-lifecycle.md` § *Companion result file* lists. State that overall delivery remains pending when any check is open.

Close with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** the shipped items and the whole-ask outcome.
- **Know:** checks not run or still pending; deviations from the frame; where the uncommitted changes sit.
    - After changing an existing task without a plan, check this run's results against the task's whole recorded scope. Check §1's goals and ticket acceptance criteria against this run's acceptance results.
      When the task has neither current goals under `## Goals` in `goals.md` nor ticket acceptance criteria, compare the results with `CONTEXT.md`'s `## Problem Statement` and the **In** bullets of `## MVP Scope` (`./references/workflow/context-schema.md`). <!-- cold -->
      In that case, also check the parent's Scope line for this child when present (`./references/workflow/task-store.md` § *Shared group context*). <!-- cold -->
      Count a goal or criterion §1 listed outside this run's scope as met only when this run verifies it under `./references/workflow/execution-acceptance.md` § *Acceptance discipline*. Reading alone never counts as verification.
      Name each outside goal or criterion counted as met with its verification evidence. Name every uncovered outcome, every unmet or unverified outside goal or criterion, and every goal or criterion that did not pass. If any uncovered, unmet, unverified, or failed item remains, omit the done record and end this sub-bullet.
      For every task, check whether **Delivery** remains pending. For engineering tasks in a resolved Git repository, also check whether this run's changes are uncommitted or unmerged into the default branch. Apply the same check there to the work behind every counted outside goal or criterion.
      If either check finds work pending, name the done record as waiting and say what remains. Say not to write it yet. Otherwise, name the done record `./references/workflow/task-siblings.md` accepts for a sibling without a plan. Say that tasks depending on it and the `start-group` brief count it unfinished until that record exists. Say that the user can write it, or `/start-group` from the user's statement when its parent folder holds `GROUP_CONTEXT.md`. Say that the finished task then stays in its parent folder rather than moving to Archive (`./references/workflow/task-siblings.md`). <!-- cold -->
- **Next:** `/commit` once the changes are staged, `/review-code` over the branch once committed, or `/plan-task <follow-up>` when a follow-up needs a plan, carrying the follow-up as its argument so the command does not resolve the session's task.
    - After changing an existing task, name `/plan-task <task slug or path>` for the outside goals and ticket acceptance criteria **Know** names as open. That route replaces `/plan-task <follow-up>` for those entries and plans the existing task. Its token follows `./references/workflow/task-layout.md` § *One task, one flat folder*. <!-- cold -->
