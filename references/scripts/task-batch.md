# `scripts/task-batch.ts`

Runs a group's tasks in their own terminal sessions for [group batches](../workflow/group-batches.md). It writes no task file, and it never closes, restarts or types into a session it didn't just open.

```
node <kit-root>/scripts/task-batch.ts start --task <folder> --stage plan|review|implement --cwd <repository>
         [--agent claude|claude-codex|codex] [--model <model>] [--effort <effort>] [--brief-stdin] [--dry-run]
node <kit-root>/scripts/task-batch.ts status (--task <folder> [--stage plan|review|implement | --waits <reason>])...
node <kit-root>/scripts/task-batch.ts watch (--task <folder> [--stage plan|review|implement | --waits <reason>])... [--seen <states>]
```

Run it from the group's own session. Every command needs agterm, and finds the group's session and window through the variables agterm sets there.

## Sessions

A task's sessions stand under the group's session. When the group's session is itself a companion, they stand beside it. The folder's name and the stage make the session's name:

- `<folder>` — implementation
- `<folder> · plan` — planning
- `<folder> · review` — plan review

When a task has several sessions, the one of the latest stage counts. A renamed session no longer belongs to its task.

## `start`

Opens the stage's session in the background, in `--cwd`, and runs the stage's skill command there as the agent's first prompt.

- **Stage** — `plan` runs `plan-task`, `review` runs `review-task`, and `implement` runs `implement-task`.
- **Agent** — `claude` is the default. `claude-codex` is Claude with `-e codex` on the implementation only. `codex` is a full Codex session. `--model` and `--effort` set the session's own agent.
- **Brief** — `--brief-stdin` reads text that follows the task's folder in the command. Its line breaks become spaces, so the command stays one line.

`--dry-run` makes the same checks and prints the session name, the folder and the command. It opens nothing.

stdout is `working: <session name>` once the agent works. The helper waits up to 60 seconds for that.

**Exit status.**

- 0 — the agent works, or the dry run found nothing in the way.
- 1 — no second session was opened, or the opened one has no working agent. stderr says which.
- 2 — bad usage, a missing folder, agterm not answering, or a missing part. The part is agterm itself or its status hooks for the agent. Nothing was opened unless agterm failed midway; `status` shows what stands.

A task keeps to one session at a time. `start` refuses while a session of the same or a later stage is open. It also refuses while an earlier stage's session works, has an open question, or stands beside a plan that is no longer `to-do`.

## `status`

Prints one line per task, in the order given, and then the line `seen: <states>` for the next `watch`.

- `--stage` after a task names the stage the batch last started for it. Sessions of earlier stages then don't count, so a closed implementation isn't hidden by its old review session. Without it, the latest open session decides.
- `--waits` after a task says why the batch hasn't started its next stage. A session where the agent works or asks something still shows.

Each line is `<folder> — <state>`:

| State | When |
| --- | --- |
| `working · <current work>` | The agent works. The current work is `planning`, `plan review`, `step 3 of 8: <title>` or `final checks`. |
| `working · … · quiet since <time>` | The same, but agterm saw no activity for 30 minutes. A leftover server, a long wait or a failed request looks like this. |
| `waiting for you in its session · <current work>` | The agent asked something, or stopped before the stage's work was complete. |
| `next · plan written, its review starts next` | The planning session stopped and the plan exists. |
| `plan ready, waiting for your review` | The review session stopped and the plan is still `to-do`. |
| `blocked: <cause>` | The plan is `blocked` and its session doesn't work. The cause comes from `result.md`. |
| `finished · done`, `finished · in review`, `finished · skipped` | The plan says so, whatever its session does. |
| `next · waits on <reason>` | The task came with `--waits`, and no session of it works or asks something. |
| `session closed · <current work>` | The task has neither a session nor a reason to wait. |
| `plan unreadable: <reason>` | `plan.md` or `result.md` can't be read, or the plan's status isn't recognized. |
| `its folder was moved or removed` | The folder is gone. |

A long command that the user approved in a dialog shows as `waiting for you` until it ends, because agterm reports no work before that.

**Exit status.** 0 — every line was printed. 2 — bad usage, or agterm didn't answer or gave an answer the helper doesn't know. stdout is then empty.

## `watch`

Takes the same tasks and prints the same lines, all of them each time, when a task's state is news. Every state is news except `working` and `next · waits on …`, and only when it differs from the state last printed. So a task that still waits after more turns prints nothing, and it prints again once it stops after another completed step.

It reads every 5 seconds and trusts a state only when two readings in a row agree. `--seen` takes the states of the last print, from `status` or from an earlier watch. A new watch then reports what changed in between and repeats nothing else. Without it, the first print shows every state that is news.

- `watch ended: every task is finished` — every task is finished or its folder is gone. Exit 0.
- `watch stopped: <reason>` — agterm gave no usable answer three times in a row. Exit 2. The line is on stdout too, because Claude Code's `Monitor` reports only stdout.

Bad usage exits 2 with nothing on stdout.
