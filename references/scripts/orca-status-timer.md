# `scripts/orca-status-timer.ts`

Schedules the status wakes in `../../skills/start-orca/SKILL.md` § *Report status*. Deciding whether a wake is current and posting the status remain with the coordinator.

```
node <kit-root>/scripts/orca-status-timer.ts arm --run <run-id> --at <iso-utc-instant> --orca <executable>
node <kit-root>/scripts/orca-status-timer.ts status --run <run-id>
node <kit-root>/scripts/orca-status-timer.ts cancel --run <run-id>
```

`--run` takes the Orca Run id: letters, digits, `_`, or `-`, starting with a letter or digit, at most 128 characters. `--at` takes an ISO UTC instant such as `2026-01-01T12:15:00Z`, with optional milliseconds. `--orca` takes the Orca executable the coordinator selected, as a path or a command name on `PATH`.

**Arm.** `arm` makes the new timer the Run's one current timer. It first cancels an earlier current timer that is `pending`, `sending`, or `lost`, as `cancel` does. It then starts one detached process, which runs the helper's internal `fire` command, and prints `{timer,superseded}`. Callers never run `fire`. `timer` is the new timer's view under § *Status*. `superseded` is null, or `{token,state,process}` for the earlier timer it cancelled. A deadline at or before the current time exits 2 without creating state.

After publishing the token, `arm` releases the child and waits up to two seconds for it to open its named pipe (FIFO) for reading. The wait ends sooner if the child exits or records a send result. After opening the reader, the child checks its claim and the Run's current token periodically until its deadline. It exits early if anyone claims its token or another token becomes current.

**The wake.** At the deadline, the process re-checks that its token is still the Run's current token and claims it for sending. After winning the claim, it checks the current token again. A cancelled or superseded timer fails one of those checks and exits without sending. A timer superseded during its claim keeps its `send` claim without a result. Otherwise it runs the Orca executable once, with no shell and a 60-second limit. That run sends one Orca orchestration mail to the Run's coordinator mailbox, with the subject `agents-kit start-orca status wake`.

The body is three lines:

```
agents-kit start-orca status-wake v1
run: <run-id>
token: <token>
```

The process records the send result and exits: 0 when the send exited 0, and 1 otherwise. It never retries a send. A failed send stays visible only through `status`.

## Status

stdout is `{run,timer}`. `timer` is null when the Run has no timer. Otherwise it is `{run,token,at,armedAt,pid,orca,state,result}`. `state` is one of:

- `pending`: the process is waiting for its deadline. Before its deadline, an unclaimed legacy timer also reports `pending` while its original PID is live or its migration is starting.
- `sending`: the token has a send claim and no result. The recorded FIFO has a reader, or the legacy PID check below still applies.
- `sent`: the send exited 0.
- `failed`: the send failed to start, exited non-zero, was killed, or exceeded its limit.
- `cancelled`: `cancel` or a later `arm` claimed the token first. No wake follows from it.
- `lost`: the timer has no live FIFO reader, cancellation claim, or send result and no longer qualifies as `pending` or `sending`. This can happen after a kill or reboot. A child still starting after the readiness wait can also report `lost`, then `pending` once it opens the FIFO. Treat the token as stale while its state is `lost`.

`result` is null until the send finishes. Then it is `{outcome,at,status,signal,error,stdout,stderr}`, with the outcome `sent` or `failed` and the last 4096 characters of each output stream.

While the original PID of an unclaimed legacy timer is live, the original process remains responsible for the wake. Before the deadline, `status` reports that timer as `pending`. A reused original PID keeps the timer `pending` until its deadline and then `lost`, with no wake. Once the original PID exits, an unclaimed legacy timer without a FIFO reader can migrate only when its Orca executable is an absolute path. Migration can start before the deadline or less than one minute afterward. Once that minute passes, `status` reports the unclaimed timer as `lost`. With a bare command name or a relative `--orca` path, the timer reports `lost` once the original PID exits. To migrate a timer, `status` starts a FIFO-backed worker for the recorded token and deadline and registers it under § *State*. Before the deadline, the timer reports `pending` while any registered worker for its token is live, including a worker that another `status` call started. Concurrent checks adopt one worker. If every registered worker exits before one publishes its PID, the unclaimed timer reports `lost`. Once a worker publishes its PID in `<token>.migration`, the timer follows that worker. If that worker exits without a result, the unclaimed timer reports `lost`, even when a process again holds the original PID before the deadline. The original process had already exited when migration started, so a live PID there is a reused one. The original process and the worker use the same exclusive send claim. For 60 seconds after the claim file’s modification time, a live original PID owned by the same user can establish `sending`. Without a result or live FIFO reader, the send reports `lost` once the window expires. It also reports `lost` if the original PID is gone or belongs to another user. Only this send check treats a process that this user cannot signal as gone. Every other PID check counts such a process as live. The claim stays in place to prevent a second send. Migration never signals the original PID. Other status checks only read state.

## Cancel

`cancel` claims the current token so its process can no longer send. It prints `{run,timer,process}`, with `timer` viewed after the claim. When the Run has no timer, `timer` and `process` are null. `process` is one of:

- `stopped`: the recorded token-and-PID FIFO had a reader when probed and lost it during the wait.
- `still-running`: that FIFO still had a reader after two seconds. The cancellation claim prevents a send.
- `not-running`: the recorded token and PID had no live FIFO reader when first probed.
- `untouched`: the token was already claimed. A `sending` or `sent` state means a wake may still arrive with this token.

After claiming the token, `cancel` checks the FIFO and waits up to two seconds for its reader to disappear. The timer observes the claim and exits on its own. Neither `cancel` nor a replacing `arm` sends a signal to the recorded PID.

## State

Timers live under `~/.local/state/agents-kit/orca-status-timer/<run-id>/`, with directories `0700` and files `0600`. `current.json` names the current token. Each token keeps its timer record, claim, and send result beside it. The child uses `mkfifo` to create `<token>.<pid>.alive` with mode `0600`. On normal completion or handled failure, it closes the reader and removes its FIFO. An external `SIGKILL` closes the child's reader but can leave the FIFO on disk.

New timer records store `version: 2`. While arms overlap, each keeps the current token’s files and any files another arm is still publishing, even after the worker exits. A legacy record has no version. Its FIFO worker publishes its PID in `<token>.migration` after opening its reader. `status` registers each migration worker it starts as `<token>.<pid>.migrating` before the worker begins. The worker removes that file when it exits, including on a handled failure. An external `SIGKILL` can leave the registration behind, and a reused PID can then keep the timer `pending` until its deadline.

A later `arm` checks each earlier FIFO independently. It keeps the FIFO while it has a reader or its named PID is alive. A starting child may still be opening its FIFO. For version-2 timers, `arm` keeps the record, claim, and result while the recorded PID is alive or its FIFO has a reader. A reused PID can keep those files until a later cleanup. Each legacy token keeps its record, claim, send result, and migration PID file when present. A later `arm` removes every migration registration of an earlier token. The state belongs to the coordinator's session.

## Exit status

`arm`, `status`, and `cancel` exit 0 after printing their JSON. Exit 2 means bad usage, a past deadline, unreadable or malformed timer state, or a failure to write state or start the process. An unexpected error probing the timer's FIFO endpoint or checking its process also exits 2. A refusal writes one reason to stderr and nothing to stdout. The timer process exits 1 after recording a failed send.
