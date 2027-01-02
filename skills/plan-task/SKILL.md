---
name: plan-task
description: Use when asked to plan, design, architect, scope, or break down a feature or change before implementation.
argument-hint: "[task or feature description, task folder or destination path; defaults to the session's task]"
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. Load the domain pack: once `CONTEXT.md` is resolved, take its `**Domain:**` (default `engineering`) and apply `./references/<domain>/rules.md` on top of the core, plus the pack file each phase calls for (`exploration.md`, `planning.md`, …). If the domain has no pack, run the neutral methodology and say so.

Write `goals.md` (acceptance) and `plan.md` (execution) into the task folder.

## When to Use

Plan whenever the user asks, even for a one-line change or a settled approach. An idea too vague to scope goes to `refine-idea` first. Use `implement` when the user wants the change without a saved plan.

### Existing work

After Step 2's checks, use the first entry that matches, or continue planning if none does. An entry that stops or asks changes nothing in the folder. If the user already chose a route, take it without asking. A new folder starts at Step 2. A live plan is neither `done` nor `skipped`.

- **Files under older names, such as `csv.plan.md`, with no `plan.md` or beside a `done` plan that has no `result.md`:** Stop. Report and route as the legacy-file check in `./references/workflow/implement-task-edges.md` § *Existing-task gate* says.
- **No `plan.md`, but a record that the task is done** (**Recorded-done check** in the same section): Link each record. If the user reports that the finished work broke, they withdraw each record by hand, then run `/plan-task` here again. Otherwise ask whether to start a new folder.
- **A `skipped` plan:** Ask whether to start a new folder or revive the plan. Reviving needs an explicit yes and runs through `/implement-task`.
- **A `done` plan whose result has an old or unclear format:** Stop for the hand repair or evidence that `./references/workflow/task-layout.md` § *Result format before writing* asks for.
- **A `done` plan without `result.md` or its Acceptance section, or whose finished work the user reports as broken:** Stop before you inspect any checkout. Name the gap and route only to `/resume-task`. The user first moves an archived folder out by hand (`./references/workflow/task-archiving.md`).
- **Any other `done` plan:** Ask whether to start a new folder, because new work never reopens a finished plan.
- **An `approaches.md` that awaits a choice, an open approach-wait entry in `CONTEXT.md`, or material evidence against the selected approach:** Write no plan, not even a requested revision. Report and route as `./references/workflow/task-approaches.md` §§ *Approach-wait entries* and *Other readers and writers* say. You may still record other answers, and write new goals once Step 7 leaves one task.
- **A live plan that the user asked to revise:** Revise it in place under § *Invariants*.
- **A live, valid plan that covers the request and cites the current decision of any `approaches.md`:** Reuse it.
- **Any other live plan:** Ask whether to revise it in place or start a new folder.

## Invariants

- Leave `ticket.md` and `approaches.md` unchanged, because other skills own them. In an existing `CONTEXT.md`, record only settled answers. Keep the user's wording of goals. Only the loader, the script that reads the task, may repair goal IDs (`./references/workflow/task-authorship.md`).
- Settle choices in conversation, then write the plan once. Before you remove, defer or renumber a step, check whether another task cites it (`./references/workflow/task-siblings.md` § *Revising a cited plan*).
- In a revision, ask before you add, move, fold or restore a checkpoint beyond the request. Ask even about a requested move onto or before a checked step, because it reopens finished work. Keep placements the user confirmed.
- State each fact in one file. The plan cites the others and adds only what this run found (`./references/workflow/one-home.md` § *One home per fact*).

## Planning Process

### 1. Clarify Requirements

Restate the request, its constraints, earlier decisions and the intended outcome. Name your assumptions separately. Ask about critical ambiguities first.

### 2. Resolve the Task Folder and Load It

Find the folder under `./references/workflow/task-layout.md` § *Discovery rules for skills*, **resolve-or-create**. Ask when several tasks match or the request may continue an existing one. If the user gave no folder name, build one from 2–5 lowercase words joined by hyphens and announce it without asking. If unrelated work has that name, pick a more specific one. `./references/workflow/task-destinations.md` says where a new folder goes, and Step 7 creates it.

Check for older file names and a done record before you load the folder. Then follow `./references/workflow/task-layout.md` § *Reading a resolved folder*, but load an existing plan read-only first. Before you write anything, check the other entries, including Step 4's check of a selected approach.

The loader may repair an existing plan's folder only if the user chose revision, or if broken goal IDs in `goals.md` alone prevent reuse. After an ID repair, check reuse again. Never reuse a plan whose goal coverage the loader calls unreliable.

Even for a new folder, read the parent groups' context (`./references/workflow/task-store.md` § *Shared group context*). It adds constraints, not requirements. Also read any `ticket.md`, and the criteria and open questions in any `approaches.md`. Keep the task's domain, or infer it under `./references/workflow/context-schema.md`.

### 3. Draft the Goals

Draft the goals before the design, so that the scope follows from the outcomes. Check each one against `./references/workflow/acceptance-criteria.md`, which also says when a goal is `(external)`. Needing a live check is not enough for that marker.

- **Existing goals:** If any fail, restate them all, name those that fail, and ask whether to proceed or revise.
- **New goals:** Draft them from the request and the context, with at least one per ticket criterion (`./references/workflow/ticket-format.md` § *Ticket → goals*).

Ask about failing goals and unclear kinds of verification in one round, apart from questions about the approach. Give options for each goal and name the step it affects. Mark a goal with a deferred answer as `_(unresolved: <short note>)_`.

### 4. Explore the Domain's Reality

Before you design, find similar work to follow, the area affected and its constraints. Check the context and any selected approach against current sources and the groups' constraints. Follow the domain's guide (`./references/engineering/exploration.md` for code).

### 5. Evaluate Approaches

With an `approaches.md`, cite its dated decision in `## Approach` without repeating the comparison.

Without one, cite any Recommended Direction in `CONTEXT.md`. Compare the workable approaches, including ones the user has not named. Recommend one, with a line each on fit, simplicity, risk and reversibility, and effort.

Settle each choice yourself, and ask only about impactful ones (`../../CORE_RULES.md` § *Ask Before Assuming*). Record each new choice in `## Approach` with one reason, and append its evidence to the task history (`./references/workflow/task-history.md`).

### 6. Define Scope

Under Scope, list by ID the goals this plan delivers and those it defers, so that each goal appears exactly once (`./references/workflow/task-goals.md`).

### 7. Break Down Steps

If the goals form outcomes that can ship and be verified independently, route to `decompose-task`, which proposes a split for the user to confirm (`./references/workflow/task-siblings.md`). If the user wants one task, use those boundaries for its steps instead. Once one task remains, create its folder if needed and write new goals before the steps.

Each step delivers one outcome that can be observed end to end, because that exposes integration problems early. Build a separate layer only for a foundation without such an outcome. Split a step if its title contains “and”, it touches independent subsystems, or it needs more than three acceptance bullets. For code, `./references/engineering/planning.md` gives sizes and examples.

Give every step a concrete **Verify**. Add **Due** and **Lead time** only to non-code work with dates.

Only an engineering plan has `## Live verification`. Fill in the template's line for every affected target in preproduction and production (`./references/engineering/acceptance-gate.md` §§ *Resolve live targets* and *Live evidence per goal*). Add no step only to cover a live check.

### 8. Add Checkpoints

A checkpoint is a gate that proves the concrete end-to-end outcomes it names (for code, `./references/engineering/planning.md` § *Checkpoints*). Add one before the first step that relies on an end-to-end outcome no single step's **Verify** proves. End every PR slice and every chain phase with one, including the last. Add no others.

Keep steps that document, register or verify the whole plan together at the end.

**PR slices.** Add `## PR slices` only to a Large or Complex engineering plan that has not started. List the PRs from the bottom of the stack up, or say why one is enough. The slices cover each step once, in order. Each holds one concern with its code, tests and docs, whatever its size. Its checkpoint proves that it can be released without later slices. Name each lower slice's branch after its concern, under the repository's pattern or as `task/<concern>`. The last slice uses the task's branch.

**Chains.** Within a phase or `## Steps`, steps that `Depends on:` connects form a chain and run in plan order. A step depends on each earlier one there that edits the same file, unless `## Shared files` lists it. It also depends on each one that creates a file it links to or imports. An edit that only adds such a link may move behind the checkpoint.

**Chain phases.** A chain phase groups at least two independent chains of one to three steps. Plan one only when the user asks for parallel execution, and tell them `/implement-task` runs it serially. Each chain has one theme: its steps share a surface or build on one another.

Every step of a chain phase, and no other step, declares `Touches:`. It lists every path the step edits and every file its generators write. Different chains may share a path only when both must edit it. List that path under `## Shared files` as `hand-edited` or with the command that regenerates it. Mark the command `per key` if one run writes one key. For code, see `./references/engineering/planning.md` § *Declaring edit surfaces (`Touches:`)*.

### 9. Record Risks and Open Questions

Record only risks specific to this task, each with its scenario, likelihood and mitigation. List only new questions. When a question is answered, even in part, record the answer in this run under `./references/workflow/task-writes.md` § *Write at the owning surface*.

## Scaling Plan Depth

Choose the deepest level that matches (for code, `./references/engineering/planning.md` gives file counts). Real trade-offs, broad impact, requirements that need splitting and changes that are hard to reverse need at least Medium, even with a settled approach. No level skips goal checks, approach choices or verification.

- **Small:** local work with an obvious or settled approach. One goal and one step are enough if they cover the outcome.
- **Medium:** related changes that follow a clear pattern. Explore only the files you touch, and skip the comparison. Keep only risks that a step mitigates and questions that a step waits for.
- **Large:** bigger work with some ambiguity. Take every step in moderate detail.
- **Complex:** structural or cross-cutting work. Explore deeply and compare several approaches.

## Output

Copy a missing `CONTEXT.md`, `goals.md` or `plan.md` from `./references/templates/`. Add `## Exploration Findings`, `## Approach`, `## Risks` and `## Open Questions` only when this run has content for them. Leave out empty sections, fields and template prompts. Add `**Ticket:** [./ticket.md](./ticket.md)` when there is a ticket. Name a documentation task's `**Deliverable:**` (`./references/workflow/doc-task-files.md`).

- Put each checkpoint directly after its step, under the exact heading `### Checkpoint after Step N`, because scripts look for it. List its outcomes as bullets without checkboxes.
- Without checkpoints, use one `## Steps` section. Otherwise use `## Phase N — <title>` sections, numbered from 1. Every checkpoint ends a phase, and only the last phase may lack one. Under each title, one sentence says what the phase builds and why its steps belong together, without paraphrasing a checkpoint. For a single step or whole-plan work, what it builds is enough.
- After a revision, apply Step 8 again to the affected steps and checkpoints, then update the affected phases' titles, sentences and numbers. Keep step numbers, and insert `Step 3a` between 3 and 4. Change `## Steps` into phases only on request.
- If two checkpoints meet, combine their bullets. A checkpoint that already has a recorded outcome then becomes pending again (`./references/workflow/implement-task-edges.md` § *Plan revisions*).

If the user drops the plan before work starts, set it to `skipped` instead of deleting it (`./references/workflow/task-lifecycle.md`).

Close with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*).

- **Done:** Link each file you wrote or the loader repaired, or say that nothing was written. Link an existing plan with its status. On reuse, say that you wrote no new goals or plan.
- **Know:** Give the task's token, remaining loader problems, pending live checks, and a ticket that `CONTEXT.md` does not cite.
- **Awaiting you:** Link what § *Existing work* asks or stops for, unresolved goals, and questions that a step waits for. For a reused `to-do` plan, look for a review that covers the current plan and context, and name its open findings on the first step to run. For a reused `blocked` or `in-review` plan, read and link that section of its result, and summarize the wait.
- **Next:** After a stop or a question, give only the routes it offers, if any. A new folder takes `/plan-task <new-slug>`. A revision takes `/plan-task <token>` with the request to revise.
    - For a new or revised plan, or an unreviewed `to-do` one, recommend `/review-task <token>` if it is Large or Complex, or has integrations, shared changes or new patterns.
    - Otherwise give `/implement-task <token>`. For a reused plan, name what must clear before work can start, resume or be checked again.
