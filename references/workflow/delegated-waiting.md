# Delegated Waiting

## How to wait

Use [managed checks](#managed-background-checks) where their hooks are active. On Claude Code, that requires the context line `agents-kit watchdog active` and no [hook that replaces the watch list](#managed-background-checks). [Watch other background commands manually](#manual-watch). Continue independent work, then receive the launch notification or collect the same session through [the host](#per-host-primitives). Collect output and exit status before interpreting results under the launching contract.

At each check-in while work remains, give one line per launch. Report launched, still running, silent or collected. After readiness, mark servers and other processes you stop yourself `still running and ready`. Report watched commands still running until a full silence interval elapses. Then give `⚠️ Silent since <time>` and the last output or progress-log line, or `none yet`. Use the measured start of silence, even for delayed notices.

Without a listed host surface or watch tool, run commands awaited through exit in the foreground at the scheduled launch point. Honor stricter launch contracts and permission denials. If the host backgrounds the command anyway, collect it normally. Report missing watches to the launching contract as gaps. Mark affected commands `still running, watch missing`. Keep collecting the original command. A gap never authorizes a repeat.

## What is not a wait

Never block on foreground `sleep`. Watch conditions in the background. Before waiting on a command or condition, name the crash and hang signals. For a condition also name its producer. Without those signals, don't arm the wait. Collecting a command whose watch went missing stays allowed once that gap is [reported](#how-to-wait). Reject an `until` loop on an unwritten path or a grep for a marker never printed. Pair a success marker with the command's silence watch and collect its exit status even on failure. The command's exit status reports crashes and its watch flags possible hangs.

## Per-host primitives

Without a stop primitive, request cooperative termination and collect confirmation. Completion confirms termination.

- **Claude Code** — Background `Agent` tasks notify on completion. Use `Monitor` for repeated condition notifications and `TaskStop` with the task ID to stop work.
- **Codex** — Agents notify on completion. For critical results use `wait_agent` with `timeout_ms`. On empty timeout, wait again or rely on notification. `close_agent` shuts down an agent and returns its prior status. Where offered instead, `interrupt_agent` stops its turn and returns its previous status, leaving it available. Shell commands require cooperative termination. Confirm it through `write_stdin` with `exit_code` or report the command outstanding and termination unconfirmed.
- **Antigravity** — Background `invoke_subagent` tasks notify on completion. Stop agents with `manage_subagents` (`kill` or `kill_all`), shell commands and timers with `manage_task` (`kill`).

## Shell commands

Run in the assigned working root. For both managed and manual watches, use the host's collection procedure.

- **Claude Code** — Use `Bash` with `run_in_background`. Keep the task ID. On completion collect the notified exit status and read the named output file.
- **Codex** — Use `exec_command({cmd:<command>, workdir:<root>, yield_time_ms:1000})`. Keep every response. Until `exit_code` arrives, collect with `write_stdin({session_id, chars:"", yield_time_ms:300000})` on the returned session. Don't relaunch or end the turn expecting notification.
- **Antigravity** — Use [Manual watch](#manual-watch).

### Managed background checks

Managed checks need the Claude Code or Codex watchdog hooks that `setup.ts` installs, in a session started after that setup. Plugin installs ship no hooks. On Claude Code, the SessionStart hook adds the line `agents-kit watchdog active` to the session's context and adds it again after compaction. Use managed checks there only when your context carries that exact line. The line proves only the registration at session start. A user, project or plugin `CwdChanged` or `FileChanged` hook can return `watchPaths`, which replaces the watch list and silently stops wakes. On Claude Code, use the [manual watch](#manual-watch) while any such hook is installed. [`health-check --installs`](../scripts/health-check.md#--installs-mode) flags those in user settings. Codex needs no such line. Use the [manual watch](#manual-watch) on plugin installs, with missing or disabled hooks, in sessions started before setup, on Claude Code without that line and on other hosts. Also use it when the [notice-store probe](./heavy-runs.md#launcher-preflight) fails, as in Codex executors under `workspace-write` and other sandboxed sessions. Where managed checks apply, [launch and collect](#shell-commands) checks under supervision, including specs and scripts. On Claude Code this covers only the main session's own checks. Claude Code subagents inherit the main session's ID, so notices for their checks wake only that session. Claude Code subagents and Claude executors launched via `claude -p` use the [manual watch](#manual-watch) for their checks. Follow [heavy runs](./heavy-runs.md) for queued commands, even inside scripts. Claude Code subagents use its [subagent variant](./heavy-runs.md#claude-code-subagents). Wrap the script once. Never wrap the heavy runner.

For direct checks, [preflight](./heavy-runs.md#launcher-preflight) the [direct launcher](../scripts/direct-run.md) and its imports. Preserve host identity variables and exact arguments, including isolation. Check permission for the full invocation. Never broaden permissions to arbitrary launcher arguments.

```sh
exec /bin/sh -c 'exec env -u NODE_OPTIONS -u NODE_V8_COVERAGE node "$@" 3<<OPTIONS 4<<COVERAGE
${NODE_OPTIONS+=$NODE_OPTIONS}
OPTIONS
${NODE_V8_COVERAGE+=$NODE_V8_COVERAGE}
COVERAGE
' sh "$kit_root/scripts/direct-run.ts" --worker-node-env --run-id-file "$run_ids" --log "$progress_log" -- "$@"
```

Pass one `--log` per known progress file, none without logs. Pair each fresh private ID path with its task ID or `session_id`. Match direct notices by recorded UUID, including retries. The launcher records invocation-gate workers beside that path for [cleanup](../scripts/direct-run.md#invocation-gate-recovery). Without private scratch omit `--run-id-file`. Report unmatched notices without guessing.

To cancel a direct check, [signal the host job's process group](../scripts/direct-run.md#cancellation). Signaling only the launcher PID kills ordinary workers after three seconds without cleanup, and the launcher returns 137. After a hard group stop or launcher crash, run the [invocation-gate worker cleanup](../scripts/direct-run.md#invocation-gate-recovery).

Launch arms the watch. On Claude Code, skip manual steps. On Codex, `exec_command` hands the launcher a pipe or terminal, which the watch cannot observe. Also run the [manual watch's Codex check](#manual-watch) from launch and judge silence from command output as it does. After each return without `exit_code`, run the collector separately via `exec_command` in the same thread. Read stdout before waiting again.

```sh
env -u NODE_OPTIONS -u NODE_V8_COVERAGE node "$HOME/.codex/references/hooks/codex-watchdog.mts" --collect
```

Codex cannot wake an idle thread. Empty output proves neither progress nor completion. Ignore superseded notices and those for finished commands. Report run, phase, last observed progress, interval and [activity](../scripts/heavy-run.md). For a notice saying output is not observable, report `⚠️ Output not observable` instead of silence. On Codex, add the silence the manual check measured.

If direct tooling is missing before launch, [report the gap and run once in the foreground](#how-to-wait). Report observation or collection failures, missing or disabled hooks and ambiguous routing as gaps. Keep collecting. A launcher that prints `watchdog observation unavailable` has stopped observing that command. Arm the [manual watch](#manual-watch) for it through collection, judging silence alone. Only the launcher may perform [invocation-gate recovery](../scripts/direct-run.md#invocation-gate-recovery).

### Manual watch

Use for unmanaged commands, servers, other installations and hosts. Arm before ending a turn to await a background command. Watch output and every progress log through collection or stop. For processes you stop yourself, watch only until ready. Never run these in the foreground. If you cannot arm a watch, don't launch them. If their watch goes missing before readiness, [stop them](#per-host-primitives).

Measure silence from launch or the latest output or log change, whichever is later. Count absent logs as unchanged. Notify once per full five-minute interval. State a longer interval at launch only for known longer quiet periods. A deadline alone doesn't extend it when a step can block past it.

An unavailable, denied, failed or prematurely ended watch counts as [missing](#how-to-wait). Don't re-arm a missing watch.

**Delegate packets.** Supply the manual watch command by the delegate's host, including Claude executors launched via `claude -p` from Codex.

- Claude Code — Resolve [the kit root](./task-store.md#resolving-kit-root) once per session on first need. Pass `node <kit-root>/scripts/silence-watch.ts` with its absolute path or `none (<reason>)` if unresolved.
- Codex — `none (unused on Codex)`.
- Antigravity — `none (unused on Antigravity)`.

Delegates use the packet value without re-resolving `none`. Without that field use only configured `kitRoot` or the delegate's plugin root. Never ask. An unresolved Claude root means a missing watch tool.

**Launch.** On Claude Code and Antigravity, pass this whole line without `exec` as `Bash` command or `CommandLine` respectively.

```sh
echo $$ > <pid-file>; ps -o lstart= -p $$ >> <pid-file>; <command>
```

Give each command a distinct absolute pid file in your scratch directory beside its other files. Remove it after collection or stop. On Codex or with [no scratch](./agent-scratch.md#agent-rules), launch the plain command. Report samples unavailable and judge silence alone.

**Activity.** With a pid file, sample the shell's process tree at arming and after each silence notice before waiting again. Record each PID and cumulative CPU time. Before each sample verify the pid file names a live process with the recorded start time. Missing or incomplete files, missing processes and identity mismatches make samples unavailable. Record an unavailable initial sample without declaring silence.

At each notice [report status](#how-to-wait) and keep watching. Save the current sample as the next baseline.

- Current sample unavailable — Say so and judge silence alone.
- Previous sample unavailable or older than the last output or log change — Report activity not yet measured.
- A shared process used more CPU or a new child appeared — Report silent but working and name the signal.
- Otherwise report no activity. The process lives, CPU time didn't grow, no new child appeared and no watched file changed. Mention a possible hang or wait on network, lock or another process.

Leave stop and relaunch decisions to the launching contract.

**Claude Code.** Arm `Monitor` with [the watch command](../scripts/silence-watch.md) plus `--interval <seconds> <output-file> <progress-log>...`. Use the launch result's output file. Only modification checks and reading the last line at silent check-ins override its polling and reading restriction.

Set `timeout_ms` to `1800000` or the lower host maximum, e.g. `600000` in `claude -p`. Re-arm the same command only on expiry. Count one notice if silence crossed an interval multiple since the latest notice or, before any notice, first arming. Report and sample as above. Early exit without `TaskStop` means a missing watch. Use `TaskStop` on collection, stop or readiness. For a condition, launch a background command that exits when satisfied.

**Codex.** Before the first `write_stdin` and after each return without `exit_code`, run a separate short `exec_command` printing current time and each watched log's modification time. A failed check means a missing watch. Use first check time instead of launch time and the following check's time for each return with new output. Empty returns with unchanged logs don't reset silence. Count one notice per check crossing an interval multiple, regardless of return count.

**Antigravity.** Launch via `run_command` with `NotificationTimeoutSeconds` set to the silence interval. Commands exceeding `WaitMsBeforeAsync` continue in the background and notify on completion. For persistent servers use `IsDaemon: true` without `NotificationTimeoutSeconds`.

On notification inspect recent output with `manage_task` (`status`) and check watched logs' modification times. Measure from launch or the latest observed change. Report and sample at each full interval.

Use `schedule` for subsequent intervals and daemon readiness where available. Otherwise, including in custom subagents, run a background `run_command` timer such as `sleep <interval>`. For daemon readiness without `schedule` and for other conditions, run a background `run_command` that exits when satisfied alongside the timer. Stop watches and timers with `manage_task` (`kill`) on collection, stop or readiness. An unexpected early exit or failed status check means a missing watch.
