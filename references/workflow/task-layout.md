# Task Layout: Directories and Discovery

Placement: `./task-destinations.md`; registry and group context: `./task-store.md`; lifecycle: `./task-lifecycle.md`. File contracts: `./one-home.md`, `./task-goals.md`, `./task-observations.md`, `./task-approaches.md`, and `./doc-task-files.md`. Siblings: `./task-siblings.md`; filing: `./task-archiving.md` and `./task-backlog.md`.

## One task, one flat folder

A task occupies one flat folder named for its slug, with one plan. Recognition depends on contents, wherever the folder sits.

The canonical root is `<project-root>/.agents/tasks/`. `<project-root>` is the main checkout, the first entry of `git worktree list --porcelain`, even when execution uses a linked worktree (`./task-delivery-edges.md`). Creation follows `./task-destinations.md`; without registered roots, discovery uses the canonical root alone.

The handoff token between skills is the bare slug wherever § *Discovery rules for skills* resolves it; otherwise use the folder path.

```
.agents/tasks/<slug>/
├── ticket.md       # optional upstream ask
├── CONTEXT.md      # grounding
├── approaches.md   # optional research and selection
├── goals.md        # acceptance
├── plan.md         # execution contract
├── history.md      # optional decision and evidence entries
├── observations.md # optional derived reference state
└── result.md       # task state
```

Use these exact role names and casing. Resolve files by role, not a typed stem. Link headers use `./CONTEXT.md`, `./goals.md`, `./plan.md`, and `./result.md`; the optional Ticket header uses `./ticket.md`. Use the [fixed result shape](./task-result.md).

**Recognition set.** A folder qualifies when it holds at least one file named `CONTEXT.md`, `goals.md`, `plan.md`, `result.md`, or `ticket.md`, or a legacy `*.plan.md`, `*.result.md`, `*.spec.md`, or `*.ticket.md`. The optional `observations.md`, `approaches.md`, and [`history.md`](./task-history.md) files are outside the recognition set. A ticket-only or context-only folder qualifies; a folder holding none of the set does not. Report that absence rather than guessing. New work uses role names; `maintain` renames legacy forms.

`scripts/lifecycle-constants.ts` holds the recognition lists, membership test, and `NON_DELIVERABLE_FILES` (role files outside the recognition set). These are a sanctioned copy per `references/maintenance/repository.md` § *Consumer lists*.

**Size budget.** A folder holds at most **64 KB** of Markdown, excluding the ticket and `history.md` but including legacy files. `maintain` surfaces the budget as a finding, not a write refusal.

`TASK_MAX_KB` in `scripts/lifecycle-constants.ts` is a sanctioned copy per `references/maintenance/repository.md` § *Consumer lists*.

Place each fact according to `./one-home.md` and cite its section from siblings.

## Discovery rules for skills

Read optional roots from `./task-store.md` § *The root registry*. With none, search only the canonical root.

**Base resolution, every skill:**

- **Bare slug**: search active folders across the canonical root and every registered root, excluding Archive and Backlog case-insensitively. The canonical root is one level deep; a registered root is recursive through groups (`./task-store.md`). A canonical root explicitly registered takes the recursive rule.
- If no active match exists, search lifecycle containers before giving up. Search the canonical root's own Archive/Backlog one level deep, and every container the registered-root walk reaches. Report which container held the match (`./task-archiving.md`, `./task-backlog.md`).
- Slugs are globally unique across registered roots. Multiple matches are a layout error: surface them, never choose one.
- **Explicit folder path**: use it verbatim anywhere on disk; confirm recognition by contents. The basename is the slug. Do not apply container fallback to a path.
- **Full `plan.md` path**: use it directly and take its parent as the task folder.

A token containing a path separator is a path; a bare kebab-case token is a slug. Find sibling files by fixed role names after resolution. Ask about ambiguous candidates.

**When no task was named:**

- **resolve-or-create** (`refine-idea`, `choose-approach`, `plan-task`, `prepare-ticket`, `decompose-task`): derive a slug and check active, archived, and backlogged folders across every registered root and the canonical root before creating. Give a derived slug a leading `NN-` only as an order number, since branch naming strips it (`./task-delivery.md` § *Repo delivery declarations*). A match is reported with its root, never worked around. Active means existing; Backlog means existing and planned in place (`./task-backlog.md`); archived-only asks whether to un-archive or start fresh. Creation destination still follows `./task-destinations.md`. `plan-task` and `choose-approach` given no argument take the task this session established, as resolve-current-or-ask does, only when the request names no other work, and otherwise derive the slug from the request; the other members keep their argument semantics.
- **resolve-current-or-ask** (`implement-task`, `resume-task`, `review-task`, `archive-task`): use the task already established in this session, when exactly one was. Otherwise list active tasks across all roots, grouped by label, and ask.

Archived and backlogged tasks are excluded from default listings. Tasks outside canonical/registered roots require paths. So do tasks under groups in an unregistered canonical root: its shallow discovery cannot resolve their slugs or list them. Register the root to enable recursive discovery.

### Reading a resolved folder

For ordinary loads, exclude `history.md` and `observations.md` from file reads, including batch reads and content searches. Read or check task history only as [task history](./task-history.md) permits. Only an explicit [source check](./source-check.md) reads the task's observations.

`TASK_HISTORY_FILE`, `TASK_OBSERVATIONS_FILE`, and `skipsTaskMarkdown` in `scripts/lifecycle-constants.ts` preserve this exclusion for the helpers, a sanctioned copy per `references/maintenance/repository.md` § *Consumer lists*. The helpers' Markdown walk reads a task-root `history.md` only for the header check that task history permits. A `**Status:**` header there reports a scan gap (`../scripts/task-state.md`).

1. Check the plan's Status and apply § *Result format before writing* when a result exists or a checked step cites one. A held or `skipped` task uses the read-only command in step 2; the skipped-plan exemption allows no writes (`./task-writes.md` § *Evidence and consent*). Otherwise run `node <kit-root>/scripts/task-state.ts --repair <task-dir>` before assessing task content. Resolve `<kit-root>` through `./task-store.md` § *Resolving `<kit-root>`*; contract: `../scripts/task-state.md`. Report `applied`, `mappings`, and `unresolved` before using the returned `state`. Exit 1 means unresolved structure; hold work depending on those identities and do not treat coverage as reliable. Before a plan exists, `missing-goals-file` alone is expected; `plan-task` drafts goals from it. Exit 2 means repair failed; stop before relying on the task and report `error`, `recovery`, `unrecovered`, and `recoveryErrors`. A null `state` means there is no readable plan or repair failed; distinguish these using `error` and the files on disk.
2. An explicit read-only request replaces that invocation with `node <kit-root>/scripts/task-state.ts <task-dir>` throughout the run, including nested skills. Report `structure.diagnostics` and do not treat unreliable coverage as complete. This read-only command needs a plan; for pre-plan goals, inspect definitions and task-local references against `./task-goals.md` manually without writing. The entire invocation writes no task artifact.
3. Read `goals.md` in full and `currentState` from `state` (or the read-only report) when a plan exists. Use the same post-repair state for the run's initial assessment; later phases of a composite must not silently repair and replace its subject.
4. Read applicable `GROUP_CONTEXT.md` files root-to-task under `./task-store.md` § *Shared group context*, before task-local grounding. No registered containing root or no files means no inherited grounding. A `## Decisions` line in those files may point at a `Decision #N` in a `DECISIONS.md` instead of stating its rule. Read each pointed-at decision as inherited grounding, also before task-local grounding. Resolve the line's root-relative `DECISIONS.md` path against the selected root. Read only the pointed-at decisions, not the whole file. Name a pointed-at file or decision that cannot be read and why, and treat grounding as incomplete.
5. When `approaches.md` is present, read the current decision and its cited evidence where the task's direction matters (`./task-approaches.md`). Read only needed sections: context's Domain header and relevant prose; plan Scope and the current step; result Blocked/In review when status requires them. Do not open whole files merely to reach these sections.
6. If kit root, script, or Node is unavailable, report that and read plan, goals, context, and result in full, in that order. Reconstruct structural diagnostics manually before relying on coverage. Still load step 4's group grounding from disk before the task's context, pointed-at decisions included.

### Result format before writing

A current-format marker or known creation or conversion to fixed records establishes current format. The current-format markers are the [result template](../templates/result.md) header marker and `<!-- agents-kit: migrated task result -->`. Either marker counts at any position; migrated results carry theirs after the link header. For a result of unknown origin, check the available live headings and the checked steps' cited targets. A legacy log heading such as `## Full Run`, or a checkbox citing an old dated run entry, identifies a task awaiting conversion. Use the read-only loader. Hold execution and task writes, and report the task as needing hand repair. Preserve the task files, including checked steps, goal verdicts and plan Status.

Absent legacy evidence, established fixed records, such as the keyed Open findings section, support normal lifecycle repair, including repair of a missing required section. A missing marker or a shape diagnostic alone establishes neither legacy format nor lost work. When the format is uncertain, report the evidence needed to identify it and hold writes that depend on interpreting those records.
