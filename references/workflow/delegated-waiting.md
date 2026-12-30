# Delegated Waiting

## How to wait

A background command can hang without a completion notice, so watch every one you await: [managed checks](./shell-waiting.md#managed-background-checks) where they apply, else the [manual watch](./shell-waiting.md#manual-watch). Read that file before launching a background command or collecting one already running. Continue independent work, then receive the launch notification or collect the same session through [the host](#per-host-primitives). The exit status and output show how a command ended, so collect both before interpreting results under the launching contract.

At each check-in while work remains, give the user one line per launch: launched, still running, silent or collected. After readiness, mark servers and other processes you stop yourself `still running and ready`. Report a watched command still running until a full silence interval passes, then give `⚠️ Silent since <time>` and the last output or progress-log line, or `none yet`. Use the measured start of silence, even for delayed notices.

On Claude Code, base every check-in and status answer on output age, because a notice can be lost and an old line can read like progress. Read the clock with the modification time of the output file and each progress log. Give the time of the last change, or count from launch while there is no output.

Queue time is never silence. When a command that queues a run, directly or inside a script, has output at least five minutes old and no [direct fallback](./heavy-runs.md#decide-whether-to-retry), run [`heavy-run.ts status --since <launch time>`](../scripts/heavy-run.md#queue-status). Find its latest run by the receipt `id`:

- `startedAt` and `endedAt` both null — report `waiting in the queue since <arrivedAt>`, not silence.
- Otherwise — count silence from the latest of `startedAt`, `endedAt` and the last output.
- `status` failed twice — report the phase as unconfirmed with the last output time.

A queued CI run or deploy may never start, so run each wait in the background, returning if still queued after 10 minutes. Before waiting again, tell the user and offer work that doesn't need the result, such as testing the same commit locally.

Without a listed host surface or watch tool, run commands awaited through exit in the foreground at the scheduled launch point. Honor stricter launch contracts and permission denials. Collect normally any the host backgrounds anyway. Report each missing watch to the launching contract as a gap and mark the command `still running, watch missing`. Keep collecting it, since it may still finish: a gap never authorizes a repeat.

## What is not a wait

A wait must end however the command does: its exit status reports a crash and its silence watch a possible hang. Before waiting on a command or condition, name those signals and any condition's producer, or don't arm the wait. Never block on foreground `sleep`; watch conditions in the background. Pair a success marker with the silence watch and collect the exit status even on failure.

## Per-host primitives

Without a stop primitive, request cooperative termination and collect confirmation. Completion confirms termination.

- **Claude Code** — Background `Agent` tasks notify on completion. Use `Monitor` for repeated condition notifications and `TaskStop` with the task ID to stop work.
- **Codex** — Agent messages reach a root only while its turn runs, and never start one. Keep the turn open while you need a result. Finish independent work, then call `wait_agent`. When its description says user input ends the wait early, use `timeout_ms` 300000. That wait also returns on agent activity, so its length delays neither. Otherwise use 60000, because that wait ends only when an agent finishes or the timeout passes. An empty return shows only that no agent reported. Report each status from `list_agents`, or as unconfirmed without it. Wait again unless all stopped. `close_agent` shuts down an agent and returns its prior status. Where offered instead, `interrupt_agent` stops its turn and returns its previous status, leaving it available. Shell commands require cooperative termination. Confirm it through `write_stdin` with `exit_code` or report the command outstanding and termination unconfirmed.
- **Antigravity** — Background `invoke_subagent` tasks notify on completion. Stop agents with `manage_subagents` (`kill` or `kill_all`), shell commands and timers with `manage_task` (`kill`).

## Delegate packets

Supply the watch command for the delegate's host, including Claude executors launched via `claude -p` from Codex. For Claude Code, resolve [the kit root](./task-store.md#resolving-kit-root) once per session on first need. Pass `node <kit-root>/scripts/silence-watch.ts` with its absolute path, or `none (<reason>)` if unresolved. For Codex pass `none (unused on Codex)`, for Antigravity `none (unused on Antigravity)`. Delegates use the packet value as given. Without one, they use only configured `kitRoot` or their plugin root. Never ask. An unresolved Claude root means a missing watch tool.
