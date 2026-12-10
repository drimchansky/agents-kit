# Parking Unstarted Tasks in a Backlog (Optional)

Before suggesting or making a manual parking move, check whether the task is already parked (§ *Recognizing the directory is case-insensitive*). If so, leave it in place.

Otherwise, compare the most specific store roots containing the current and proposed task paths. If the roots differ, leave the task in place. Explain that a direct child of a registered `Backlog` root stays active and may inherit different group context (`./task-store.md` § *Shared group context*).

When both paths select the same root or both are outside every store, park an unstarted task under its parent's `Backlog/`. This excludes it from active listings (`./task-layout.md`).

```
<parent>/<slug>/  →  <parent>/Backlog/<slug>/
```

Location alone means parked; add no lifecycle status. Whole-folder moves, preserved links, existing-container content, and destination collisions follow `./task-archiving.md`.

Park a task with a `to-do` plan or a planless task with no result file or done record (`./implement-task-edges.md` § *Existing-task gate*). Live work pauses through `blocked`. Terminal tasks already in Backlog archive out under `./task-archiving.md`.

Creating a fresh folder directly under Backlog is permitted and needs no Archive-style destination confirmation (`./task-destinations.md` § *Destination paths*).

## Recognizing the directory is case-insensitive

Create `Backlog/` and recognize existing spellings case-insensitively for scans, slug fallback, and parked checks. A task is parked only when its immediate parent is named Backlog. Within a store, that parent must be strictly below the most specific containing store root. A registered root named Backlog keeps its direct tasks active. Outside every store, the immediate parent's name alone decides. `maintain` normalizes stray lowercase spelling.

`BACKLOG_DIR` in `scripts/lifecycle-constants.ts` is a sanctioned copy per `references/maintenance/repository.md` § *Consumer lists*.

## Planning acts in place; execution activates first

`refine-idea`, `choose-approach`, and `plan-task` work on parked folders without moving them. `resume-task` offers activation for any parked task. `implement-task` offers activation when the folder holds `plan.md` or the user asks only for activation. Both skills move the folder to its container's parent only after the user confirms. A direct `implement` run stops at a parked folder and follows the route in `./implement-task-edges.md` § *Existing-task gate*. Activation is a plain `mv`, offered or manual; a terminal task may instead archive out. Resolving a Backlog slug never activates it.

Parking and activation preserve group inheritance (`./task-store.md` § *Shared group context*). Read the current chain after activation under `./task-layout.md` § *Reading a resolved folder*; no context rewrite or snapshot accompanies the move.
