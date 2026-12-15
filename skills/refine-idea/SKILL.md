---
name: refine-idea
description: Explain how something works in chat, or help refine, sharpen, or stress-test a rough idea before planning.
argument-hint: '[question, topic, file path, or idea] [destination path for refinement]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. Use the task's `**Domain:**` when its `CONTEXT.md` is available (default `engineering`). Otherwise infer the domain from the request. Apply `./references/<domain>/rules.md` and the pack file each phase calls for. Report a missing pack or phase file and use neutral methodology.

## Choose the route

Route by intent before resolving a destination or running task repairs. A supplied task or path alone does not request refinement.

- **Explain how something works.** Follow the read-only explanation below. For an explanation alone, stop after answering in chat. Skip task writes, refinement questions and the planning handoff.
- **Shape a change.** Refine when scope is unclear, several framings are plausible, hidden assumptions threaten the idea or the user requests a stress test. If they also ask for an explanation, give it first. Reuse its evidence to identify constraints and compare options during refinement.
- **Plan a concrete change.** When the user knows what to build and wants a plan, recommend `plan-task` directly and stop.

## Read-only explanation

For project behavior, trace the relevant sources and cite specific lines or sections. For code, apply `./references/engineering/exploration.md`.
For changing external claims, check the relevant version and local usage against authoritative documentation or changelogs. Cite those sources.

Lead with purpose, then explain the behavior at the requested depth, from trigger to result. Include relevant side effects and limits. Distinguish verified facts from inference, flag conflicting evidence and say what remains unknown.

The remaining sections apply only to refinement.

## Output File

For refinement, resolve `<task-folder>/CONTEXT.md` under the **resolve-or-create** rules in `./references/workflow/task-layout.md`. <!-- cold -->
If creating a folder, place it per `./references/workflow/task-destinations.md`. <!-- cold -->

The slug is 2–5 lowercase kebab-case words capturing the gist (`weekly-digest-email`, `replace-cache-invalidation`). Derive it; do not ask. Create the folder when missing. If a `CONTEXT.md` already exists there, read it first and ask whether to overwrite or pick a different slug.

`CONTEXT.md` holds the chosen direction, its assumptions, the scope decisions made, and the external references the user adds later. Refine through conversation, then write the final version once.

**When the folder holds a `ticket.md`**, read it first as the primary input. `## Problem Statement` cites `./ticket.md` rather than restating it, and `CONTEXT.md` adds the grounding this refinement produces (`./references/workflow/one-home.md` § *One home per fact*). <!-- cold -->

### What belongs in CONTEXT.md (and what doesn't)

Keep framing, direction, assumptions, MVP scope, "Not Doing," external references, and standing decisions/constraints here. Put implementation notes, steps, and verification in the plan/result; acceptance in `goals.md`. Exclude conversation summaries and scratchpads.

If an approach comparison exists, leave it at the home defined by `./references/workflow/task-approaches.md`. Cite it without copying or revising it. Otherwise, planning owns implementation approach rationale. <!-- cold -->

## Process

**Load the destination's shared grounding first.** Once the refinement folder is resolved, read the applicable `GROUP_CONTEXT.md` files, root to task, per `./references/workflow/task-store.md` § *Shared group context*. <!-- cold -->
A destination outside a registered root inherits none. The chain bounds the ideation: it narrows which directions stay viable and marks which assumptions are settled above this task.
Where the one-pager leans on an inherited constraint, `## References` cites that file rather than absorbing it (`./references/workflow/context-schema.md`). <!-- cold -->

For refinement, run **Phase 1 (Diverge)** and **Phase 2 (Converge)** from `./references/workflow/ideation.md`, then Phase 3 below. Testable goals are `plan-task`'s, not written here. <!-- cold -->

Show an **Open questions** list at the end of each substantive refinement reply. Phase 3 prints it once, before its closing dialog. Carry forward all unresolved questions, removing answered ones and adding newly surfaced ones. List blockers first. When empty, write `Open questions: None.`

### Phase 3 — Sharpen

Print the Open questions list once in the Output body. If questions remain, follow `./references/workflow/asking-questions.md` § *Closing questions*. <!-- cold -->

Then write the one-pager to the resolved folder's `CONTEXT.md` once, including the answers.
When closing refinement, end the chat with the required Handoff block under `./references/workflow/user-facing-messages.md` § *Blocks*. <!-- cold -->

- **Done:** the recommended direction and the weightiest "Not Doing" entry, each pointing at its `CONTEXT.md` section.
- **Know:** the task's handoff token and the `CONTEXT.md` path.
- **Next:** the one paste-ready command, `/plan-task`, printed bare because it resolves the session's task. Know carries the slug or folder path.

Keep `/plan-task` verbatim. Make "Not Doing" trade-offs explicit.

## CONTEXT.md Structure

When writing the refinement one-pager, copy `./references/templates/CONTEXT.md` and fill it from the two-phase pass. Include the "How Might We" problem statement, the recommended direction, the key assumptions, the MVP scope, and the "Not Doing" list. <!-- cold -->
Add optional sections only when the pass establishes their content. Use the exact headings and bullet shapes in `./references/workflow/context-schema.md` § *Field notes* for those sections. <!-- cold -->
Omit empty headings and prompts. Keep the one-pager to about a page.

Infer `**Domain:**` from the idea (`engineering` for a code change, `relocation` or `negotiation` otherwise). Default to `engineering` only for code or ambiguity within a coding context; when the effort is clearly non-code and the domain is unclear, ask rather than stamp a wrong label.
