---
name: refine-idea
description: Use when asked to refine, ideate, sharpen, or stress-test a vague idea or rough concept before planning.
argument-hint: '[idea or concept] [destination path]'
---

## Core Rules

**Model invocation:** name the typed command and stop (`./references/workflow/skill-conventions.md` § *The invocation gate*).

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. Load the domain pack: take the task's `**Domain:**` (default `engineering`; infer from the request when there's no `CONTEXT.md` yet, and record it in the `CONTEXT.md` you write) and apply `./references/<domain>/rules.md` on top of the core, plus the pack file each phase calls for (`exploration.md`, …). If the domain has no pack, run the neutral methodology and say so.

Diverge, evaluate, then write the chosen concept to `<task-folder>/CONTEXT.md`, grounding later planning and execution. Summarize with its path after writing.

## When to Refine (and When Not To)

**Refine when** the idea is vague enough that planning would guess at scope, several framings are plausible and none is chosen, hidden assumptions could kill the idea, or the user wants their thinking stress-tested.

**Skip when** the user already knows what to build or the problem is concrete → `plan-task`; when they ask how something works → `explore`. Say so and recommend the skill directly.

## Output File

**Location:** `<task-folder>/CONTEXT.md`, the folder resolved per the **resolve-or-create** rules in `./references/workflow/task-layout.md`, a new one placed by `./references/workflow/task-destinations.md`.

The slug is 2–5 lowercase kebab-case words capturing the gist (`weekly-digest-email`, `replace-cache-invalidation`). Derive it; do not ask. Create the folder when missing. If a `CONTEXT.md` already exists there, read it first and ask whether to overwrite or pick a different slug.

`CONTEXT.md` holds the chosen direction, its assumptions, the scope decisions made, and the external references the user adds later. Refine through conversation, then write the final version once.

**When the folder holds a `ticket.md`**, read it first as the primary input. `## Problem Statement` cites `./ticket.md` rather than restating it, and `CONTEXT.md` adds the grounding this refinement produces (`./references/workflow/one-home.md` § *One home per fact*).

### What belongs in CONTEXT.md (and what doesn't)

Keep framing, direction, assumptions, MVP scope, "Not Doing," external references, and standing decisions/constraints here. Put implementation notes, steps, and verification in the plan/result; acceptance in `goals.md`. An existing approach comparison stays at the home defined by `./references/workflow/task-approaches.md`; cite it without copying or revising it. Without one, planning owns implementation approach rationale. Exclude conversation summaries and scratchpads.

## Process

**Load the destination's shared grounding first.** Once the folder is resolved, read the applicable `GROUP_CONTEXT.md` files, root to task, per `./references/workflow/task-store.md` § *Shared group context*. A destination outside a registered root inherits none. The chain bounds the ideation: it narrows which directions stay viable and marks which assumptions are settled above this task. Where the one-pager leans on an inherited constraint, `## References` cites that file rather than absorbing it (`./references/workflow/context-schema.md`).

Run **Phase 1 (Diverge)** and **Phase 2 (Converge)** from `./references/workflow/ideation.md`, then Phase 3 below. Testable goals are `plan-task`'s, not written here.

Show an **Open questions** list at the end of each substantive refinement reply. Phase 3 prints it once, before its closing dialog. Carry forward all unresolved questions, removing answered ones and adding newly surfaced ones. List blockers first. When empty, write `Open questions: None.`

### Phase 3 — Sharpen

Print the Open questions list once in the Output body. Ask its questions in the closing dialog where `../../CORE_RULES.md` § *Ask Before Assuming* rule 9 calls for one. Then write the one-pager to the resolved folder's `CONTEXT.md` once, including the answers. Close the chat with the required Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** the recommended direction and the weightiest "Not Doing" entry, each pointing at its `CONTEXT.md` section.
- **Know:** the task's handoff token and the `CONTEXT.md` path.
- **Next:** the one paste-ready command, `/plan-task`, printed bare because it resolves the session's task; Know carries the slug or folder path (`./references/workflow/user-facing-messages.md` § *Blocks*).

Keep `/plan-task` verbatim. Make "Not Doing" trade-offs explicit.

## CONTEXT.md Structure

Copy `./references/templates/CONTEXT.md` and fill it from the two-phase pass: the "How Might We" problem statement, the recommended direction, the key assumptions, the MVP scope, and the "Not Doing" list. Take the optional sections' exact headings and bullet shapes from `./references/workflow/context-schema.md` § *Field notes*. Add each optional section only when the pass establishes content for it; leave no empty heading or prompt. Keep the one-pager to about a page.

Infer `**Domain:**` from the idea (`engineering` for a code change, `relocation` or `negotiation` otherwise). Default to `engineering` only for code or ambiguity within a coding context; when the effort is clearly non-code and the domain is unclear, ask rather than stamp a wrong label.
