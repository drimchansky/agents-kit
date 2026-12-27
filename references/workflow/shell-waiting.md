# Shell Waiting

How to launch, watch and collect a background command. Check-ins, silence reports and missing watches follow [How to wait](./delegated-waiting.md#how-to-wait).

## Shell commands

Run in the assigned working root. For both managed and manual watches, use the host's collection procedure.

- **Claude Code** — Use `Bash` with `run_in_background`. Keep the task ID. On completion collect the notified exit status and read the named output file.
- **Codex** — Use `exec_command({cmd:<command>, workdir:<root>, yield_time_ms:1000})`. Keep every response. Until `exit_code` arrives, collect with `write_stdin({session_id, chars:"", yield_time_ms:300000})` on the returned session. Codex cannot wake an idle thread, so don't relaunch or end the turn expecting notification.
- **Antigravity** — Use [Manual watch](#manual-watch).

### Managed background checks

Managed checks rely on watchdog notices reaching the launching session. They need the Claude Code or Codex watchdog hooks that `setup.ts` installs, in a session started after setup. The launcher must also pass the [notice-store probe](./heavy-runs.md#launcher-preflight), which fails in Codex executors under `workspace-write` and other sandboxed sessions. Otherwise use the [manual watch](#manual-watch), since a hung check would still read as running.

On Claude Code, the SessionStart hook adds the line `agents-kit watchdog active` to your context, again after compaction. Without the hook, notices drop silently, so use managed checks only when your context carries that exact line. The line proves only registration at session start. A non-kit `FileChanged` hook in user, project or plugin settings that returns `watchPaths` replaces the watch list and silently stops wakes, so use the manual watch while any is installed. [`health-check --installs`](../scripts/health-check.md#--installs-mode) flags those in user settings. Claude Code subagents inherit the main session's ID, so their notices wake only that session; they and Claude executors launched via `claude -p` use the manual watch.

Where managed checks apply, [launch and collect](#shell-commands) checks under supervision, including specs and scripts. Follow [heavy runs](./heavy-runs.md) for queued commands, even inside scripts. In Claude Code subagents, follow its [subagent variant](./heavy-runs.md#claude-code-subagents). Wrap a script once, never the heavy runner, which publishes its own notices.

For direct checks, [preflight](./heavy-runs.md#launcher-preflight) the [direct launcher](../scripts/direct-run.md) and its imports. Preserve exact arguments, including isolation, and the host identity variables that route notices. The launcher runs whatever follows `--`, so check permission for the full invocation and never broaden permissions to arbitrary launcher arguments.

```sh
exec /bin/sh -c 'exec env -u NODE_OPTIONS -u NODE_V8_COVERAGE node "$@" 3<<OPTIONS 4<<COVERAGE
${NODE_OPTIONS+=$NODE_OPTIONS}
OPTIONS
${NODE_V8_COVERAGE+=$NODE_V8_COVERAGE}
COVERAGE
' sh "$kit_root/scripts/direct-run.ts" --worker-node-env --run-id-file "$run_ids" --log "$progress_log" -- "$@"
```

Pass one `--log` per known progress file, none without logs. Notices name runs by UUID, so pair each fresh private ID path with its task ID or `session_id` and match notices by recorded UUID, including retries. The launcher records invocation-gate workers beside that path for [cleanup](../scripts/direct-run.md#invocation-gate-recovery). Without private scratch omit `--run-id-file`. Report unmatched notices without guessing.

To cancel, [signal the host job's process group](../scripts/direct-run.md#cancellation): a signal to the launcher PID alone kills ordinary workers after three seconds without cleanup, returning 137. After a hard group stop or launcher crash, run the [invocation-gate worker cleanup](../scripts/direct-run.md#invocation-gate-recovery).

Launch arms the watch. On Claude Code, back it up instead of watching manually. Keep one backup per session running while any managed check runs. Start it with `run_in_background` in the same message as the launch:

```sh
env -u NODE_OPTIONS -u NODE_V8_COVERAGE node "$HOME/.claude/references/hooks/claude-watchdog.mts" --wait
```

It needs no watch of its own. Stop it when no managed check remains.

- Exit 0 — it prints a notice no hook collected. Report the silence, then restart the backup if a managed check still runs.
- Exit 1 with `watchdog backup lost its launching process (session <ID>)` — the session may continue in a new process. If `<ID>` is still your `CLAUDE_CODE_SESSION_ID`, restart the backup once, because that inbox is still in use.
- Any other exit you didn't cause, including a repeat or another `<ID>` — [report the gap](./delegated-waiting.md#how-to-wait) and arm the [manual watch](#manual-watch) for each running check.

On Codex, `exec_command` gives the launcher a pipe or terminal the watch cannot observe. So also run the [manual watch's Codex check](#manual-watch) from launch, judging silence from command output. After each return without `exit_code`, run the collector in a separate `exec_command` in the same thread and read stdout before waiting again.

```sh
env -u NODE_OPTIONS -u NODE_V8_COVERAGE node "$HOME/.codex/references/hooks/codex-watchdog.mts" --collect
```

Empty collector output proves neither progress nor completion. Ignore superseded notices and those for finished commands. Report run, phase, last observed progress, interval and [activity](../scripts/heavy-run.md). For a notice that output is not observable, report `⚠️ Output not observable` instead of silence. On Codex, add the silence the manual check measured.

Report observation or collection failures, missing or disabled hooks and ambiguous routing as gaps and keep collecting. A launcher printing `watchdog observation unavailable` has stopped observing that command, so arm the [manual watch](#manual-watch) for it through collection, judging silence alone. Only the launcher, which verifies ownership, inactivity and unchanged inputs, may perform [invocation-gate recovery](../scripts/direct-run.md#invocation-gate-recovery).

### Manual watch

Use for servers and commands managed checks don't cover. Arm before ending a turn to await a background command, and watch output and every progress log through collection or stop. Servers and other processes you stop yourself run until stopped, so never run them in the foreground, or unwatched before ready. If their watch goes missing before readiness, [stop them](./delegated-waiting.md#per-host-primitives).

Measure silence from launch or the latest output or log change, whichever is later, counting absent logs as unchanged. Notify once per full five-minute interval. State a longer interval at launch only for known longer quiet periods. A deadline alone doesn't extend it when a step can block past it. An unavailable, denied, failed or prematurely ended watch counts as [missing](./delegated-waiting.md#how-to-wait): report that gap instead of re-arming.

**Launch.** On Claude Code and Antigravity, pass this whole line as `Bash` command or `CommandLine` respectively, without `exec`, which would cut compound lines short.

```sh
echo $$ > <pid-file>; ps -o lstart= -p $$ >> <pid-file>; <command>
```

Give each command a distinct absolute pid file beside its other scratch files, removed after collection or stop. On Codex or with [no scratch](./agent-scratch.md#agent-rules), launch the plain command; samples are unavailable.

**Activity.** CPU growth or a new child shows activity, not progress. With a pid file, sample the shell's process tree, each PID with its cumulative CPU time, at arming and after each silence notice before waiting again. A sample is unavailable unless the pid file names a live process with the recorded start time, so a reused PID rarely passes. Record an unavailable initial sample without declaring silence.

At each notice [report status](./delegated-waiting.md#how-to-wait), keep watching, and save the current sample as the next baseline:

- Current sample unavailable — Say so and judge silence alone.
- Previous sample unavailable or older than the last output or log change — Report activity not yet measured.
- A shared process used more CPU or a new child appeared — Report silent but working and name the signal.
- Otherwise report no activity: the process lives, CPU time didn't grow, no new child appeared and no watched file changed. Mention a possible hang or wait on network, lock or another process.

Leave stop and relaunch decisions to the launching contract.

**Claude Code.** Arm `Monitor` with [the watch command](../scripts/silence-watch.md), from your packet or resolved under [Delegate packets](./delegated-waiting.md#delegate-packets), plus `--interval <seconds> <output-file> <progress-log>...`, using the launch result's output file. Only modification checks and reading the last line at silent check-ins override its polling and reading restriction. Set `timeout_ms` to `1800000` or the lower host maximum, e.g. `600000` in `claude -p`. Re-arm the same command only on expiry. Count one notice if silence crossed an interval multiple since the latest notice or, before any notice, first arming. Early exit without `TaskStop` means a missing watch. Use `TaskStop` on collection, stop or readiness. For a condition, launch a background command that exits when satisfied.

**Codex.** Before the first `write_stdin` and after each return without `exit_code`, run a separate short `exec_command` printing current time and each watched log's modification time. A failed check means a missing watch. Use the first check's time instead of launch time, and the following check's time for each return with new output. Empty returns with unchanged logs don't reset silence. Count one notice per check crossing an interval multiple, regardless of return count.

**Antigravity.** Launch via `run_command` with `NotificationTimeoutSeconds` set to the silence interval. Commands exceeding `WaitMsBeforeAsync` continue in the background and notify on completion. For persistent servers use `IsDaemon: true` without `NotificationTimeoutSeconds`. On notification, inspect recent output with `manage_task` (`status`) and check watched logs' modification times. Use `schedule` for later intervals and daemon readiness where available. Otherwise, including in custom subagents, run a background `run_command` timer such as `sleep <interval>`. For a condition, run a background `run_command` that exits when satisfied. Stop watches and timers with `manage_task` (`kill`) on collection, stop or readiness. An unexpected early exit or failed status check means a missing watch.
