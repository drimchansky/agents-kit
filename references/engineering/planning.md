# Engineering Planning

Engineering specifics for `plan-task`: how to slice code work into steps, size them, and place checkpoints.

## When to plan a code change

Follow `plan-task` § *When to Use* to decide whether to plan and § *Scaling Plan Depth* to choose the tier.
File count informs plan depth; it does not determine whether a plan is needed.

## Evaluating approaches

For each approach, assess **alignment** (fit with existing codebase patterns), **simplicity** (minimum complexity to meet requirements), **risk** (what could go wrong, how reversible), and **effort** (relative size S/M/L).

## Step shape

Each step is a verifiable piece of work with a concrete way to confirm it worked before moving on. Order steps as vertical slices, not horizontal layers: each step delivers a complete capability (schema + API + UI for one thing), which surfaces integration risk early and keeps the system demoable. Use horizontal ordering only when a foundational layer (shared types, a migration) has no vertical seam.

Before sizing steps, assess whether the effort has independently useful outcomes with their own verification and delivery dependencies (`../workflow/decomposition.md`). Propose sibling tasks for such seams; do not split a tightly coupled fix by component or goal count. Honor an explicit one-task request with bounded vertical steps and checkpoints in that folder.

A step's **Verify** is a concrete engineering check: run a test, check a behavior, see output, verify types pass.

Step sizing:

- Too coarse: "Implement the feature"; not actionable, not verifiable as a unit.
- Too fine: "Add import statement"; noise, not independently meaningful.
- Right size: "Add validation hook with error state for the form fields"; one concern, verifiable by rendering the form and checking error states appear.

Break a step down further when its title contains "and", it touches two or more independent subsystems, its acceptance needs more than 3 bullets, or it would touch more than ~5 files.

## Declaring edit surfaces (`Touches:`)

A step's optional `**Touches:**` line declares the files or directories it edits, so `implement-task`'s parallel batch can test disjointness mechanically. "Different files" often still means a shared artifact; check for these before declaring two steps disjoint:

- A shared barrel/index or re-export file both steps must edit to register their work.
- Generated artifacts a change rewrites as a side effect: lockfiles, snapshots, generated types, migration sequence numbers.
- Global registries new modules hook into: routing tables, DI containers, feature-flag or translation catalogs.

When steps in different chains (`plan-task` § *8. Add Checkpoints*) must edit such a barrel, registry, or generated artifact, list it under the plan's `## Shared files`. A migration sequence number, or another artifact whose edits cannot be merged or regenerated, keeps its steps in one chain. A chain's link and import ties include a documentation cross-link that a check resolves and an import in a test or story.

When unsure, leave `Touches:` off and keep the step out of a chain phase; an undeclared step runs serially.

## Checkpoints

Cadence and shape are the planning spine's (`plan-task` § *8. Add Checkpoints*). A code checkpoint asserts one thing: a named end-to-end flow still works ("user can log in and see dashboard", not "core flow"). Integrated health checks run at the checkpoint's adjacent health boundary (`./verification.md` § *Two verification tiers*), not as authored assertions.

In a phase or chain theme under `plan-task` § *8. Add Checkpoints*, a code surface is one named module, section, or contract. Neither a shared file alone nor a dependency on an earlier phase gives steps a theme.

## Scaling plan depth

Match plan detail to task complexity, with file counts as a rough proxy:

- **Small** (1 file, obvious approach): apply `plan-task` § *Scaling Plan Depth*. Its at-least-Medium triggers override this proxy.
- **Medium** (2–5 files, clear pattern): skip approach comparison, light on risks.
- **Large** (5–15 files, some ambiguity): all sections, moderate detail.
- **Complex** (architectural, cross-cutting): deep exploration, multiple approaches compared.

## Common gaps to check in a code plan

What a code plan commonly omits (used by `review-task`):

- **Missing UI states**: loading, error, empty, disabled.
- **Missing navigation**: how the user gets to and from the new flow.
- **Missing data handling**: where data comes from, how it is fetched, cached, invalidated.
- **Missing analytics**: if the project tracks events, new user actions likely need tracking.
- **Missing pattern acknowledgement**: a new route, context, or hook the plan should name.
