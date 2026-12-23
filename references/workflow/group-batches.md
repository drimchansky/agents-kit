# Group batches

How a `start-group` session runs tasks of its group in their own agterm sessions. The user approves the batch once. After that the group starts each next ready task and prints one line per task. `scripts/task-batch.ts` opens the sessions and prints the lines (`../scripts/task-batch.md`; `<kit-root>`: `./task-store.md` § *Resolving `<kit-root>`*).

The group never types into, closes or restarts a task's session, and it answers no question asked there. The user does that in the session itself.

## Propose

1. **Host.** Batches need Claude Code in the group session, because only its `Monitor` tool wakes an idle session. On another host, say so and stop.
2. **Tasks.** Build the brief. Take its ready tasks that need a first plan, and those whose command is `/implement-task`, except the ones shown as `next: verification`. Keep the brief's order unless the user gives another. Add a task that isn't ready only when the user names it. List every other ready task as left out, with its command from the brief.
3. **Stages.** A task with a plan starts at `implement`. A task without one starts at `plan`, continues with `review`, and reaches `implement` only through § *Approve a plan*.
4. **Agent.** Use Claude unless the user chooses Claude with Codex executors for the implementation, or Codex. Take a model and effort only from the user. They belong to the task's session. Codex executors keep their own.
5. **Repository.** Find it under `./task-delivery.md` § *Branch and worktree creation* → **Which repository**, and take its main checkout. Ask for every repository you can't determine before you propose.
6. **Brief.** Pass one only for something the user said about the task that its files don't hold, in the user's words. The task's first session gets it.
7. **Limit.** Two tasks work at once unless the user says otherwise.
8. **Must not overlap.** Take pairs from the user, the task files and the group's decisions, and name the source. Infer none.
9. **Dry run.** Run `start --dry-run` for each task's first stage, waiting tasks included. Exit 2 names what is missing, such as agterm or its status hooks. Report that, open nothing and stop. Exit 1 means the task already has a session. The batch then follows that session instead of starting one, and the entry says so.

Print the proposal in this shape and wait:

```markdown
**Batch:** up to <limit> tasks work at once

1. `<task>`: `<command>` with <agent, model, effort>, in `<repository>`
   Writes: <writes>
   Brief: "<text>" (omit without one)
2. `<task>`: `/plan-task <task>`, then `/review-task <task>`, with <agent, model, effort>, in `<repository>`. Its implementation waits for your `go <task>`.
   Writes: <writes>
3. `<task>`: waits on <blocker>, then `<command>` …

**Must not overlap:** `<task>` and `<task>` (<source>), … or `none known`
**Left out:** `<task>`: `<command>`, … (omit when none)

Each task runs in its own session under this one and asks its questions there. Closing this session closes them all.
Reply `go` to start, or say what to change.
```

**Writes.** A command passed at launch counts as typed by the user, so the run has every permission of its skill. Name each write it may make:

- `/plan-task` and `/review-task`: the task's own files. No code and no Git changes.
- `/implement-task` on engineering work: the changes its plan describes, the branch `<branch>` with its worktree, a commit after each checkpoint and at the end, and the task's own files. It may hand work to executors and testers, and it removes the branch and worktree once they are merged. No push and no PR.
- `/implement-task` in another domain: the deliverable its plan names and the task's own files. No branch and no commits.

Start only after a confirmation under `./skill-conventions.md` § *The invocation gate*. It covers the runs the proposal shows and nothing else.

**Later changes.** A new task, or another agent, model, effort, repository or brief, needs approval of the changed entries in the same shape. A removed task, another order, another limit and other pairs apply as soon as the user says so.

## Start tasks

Before every start, build the brief's child lines for the tasks that wait, from disk (`skills/start-group/SKILL.md` § *Brief* steps 3, 4 and 8). Don't print them. Then go through the batch in order and start each task that meets all of these:

- Its next stage is approved and nothing blocks it.
- Fewer tasks than the limit have a line that starts with `working`, `quiet since` included.
- No task it must not overlap with has started without being finished. A task that waits for the user or lost its session still counts as started.

Pass `start` the agent, model, effort, repository and brief of the approved entry. When it exits 1 or 2, report its message and start nothing else for that task until the user answers. A session that opened without a working agent may be asking something the helper can't see, such as whether to trust the folder.

Then run `status` for the whole batch in order. Give each started task its last stage with `--stage`. Give each task that waits its reason with `--waits`: the blocker as the brief names it, `a free place`, or `<task>, which it must not overlap with`. Print its lines unchanged, without the `seen:` line, and arm the watch.

## Watch

Run this under `Monitor` with `timeout_ms` 1800000, the same tasks and options as the last `status`, and the last printed `seen:` states:

```
node <kit-root>/scripts/task-batch.ts watch --task <folder> --stage <stage> --task <folder> --waits <reason> … --seen <states>
```

Keep one watch, and only while a started task isn't finished. Stop it with `TaskStop` and arm a new one after every new `status`. When it expires, arm the same command again with the last printed states and say nothing. After `watch stopped`, report the reason and say that the batch isn't followed until the user asks for the status.

Each event brings all lines. Act on them first, starting what can start now, and then print the current lines once, unchanged.

| Line | What to do |
| --- | --- |
| `working`, `next · waits on` | Nothing. |
| `working · … · quiet since` | Suggest a look at its session. The task keeps its place. |
| `waiting for you in its session` | Its place is free. |
| `next · plan written` | Start `review` when it has a place. |
| `plan ready` | Its place is free. Ask for its approval (§ *Approve a plan*). |
| `blocked` | Its place is free. |
| `finished` | Its place is free. Recheck the tasks that wait for it. |
| `session closed` | Its place is free. Ask whether to open a new session for the same stage, and open none before a yes. |
| `plan unreadable`, `its folder was moved or removed` | Say so. Start nothing for this task until the user answers. |

When the user asks for the status, or says that a sibling is merged, build the waiting tasks' child lines again, start what can start and print the lines.

When every started task is finished, name each branch that waits for the user's review and merge. Name the tasks that still wait, with their reasons.

## Approve a plan

Link the reviewed `plan.md` and show the implementation as a batch entry: command, agent, repository and writes. Ask for `go <task>`. After it, `implement` is that task's next approved stage and keeps its place in the order.

The user can discuss the plan in its review session first. They can also start the implementation there. `start` then refuses, and the batch follows that session with `--stage review`.

## After a compaction

`./compaction-summary.md` keeps the approved batch. Stop the watch if it still runs, run `status` with that batch and continue. The sessions show what already runs. When the summary doesn't hold the full approval, start nothing. Show the lines, and propose the rest again.

## Stop

When the user stops the batch or the group session, stop the watch and start nothing more. Print the lines of the unfinished tasks and name their open sessions. The sessions keep running. They close only when the user closes them or the group's session.
