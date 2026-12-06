# Heavy command runner

```
node <kit-root>/scripts/heavy-run.ts run --label <text> --receipt <absolute-path> -- <command> [args...]
```

Give each invocation a fresh private temporary directory and an unused receipt path inside it. Keep that directory until the helper exits and the caller has read its receipt. A path that already exists refuses launch.

The helper preserves the command's current directory, environment, arguments, standard streams and numeric exit status. A signal returns 128 plus its signal number. Diagnostics use stderr.

The receipt begins with a unique `id` and `complete: false`. A final receipt sets `complete: true` and includes `launch`, `code`, `signal`, and the helper failure `reason`. Unavailable fields contain null. A `started` receipt records the observed command result, including code 125. A definite pre-launch failure returns 125 with `not-started`. An uncertain launch returns 1 with `unknown`.

Only status 125 together with a complete `not-started` receipt from this invocation licenses a direct retry. An unavailable receipt, incomplete receipt, or an observed command exit never supplies that proof.

Queue order follows the arrival committed under the shared state lock, including ties in wall time. A run arriving at an empty queue is admitted at its first check, without waiting. A waiting run waits one five-second interval between checks. When no run holds a reservation, the oldest waiter takes the first available place at its next check. It can therefore be admitted up to about one interval after the last reservation ends. While a run is active, the helper samples CPU counters in consecutive five-second windows. Candidate admission requires two fresh windows strictly below 80% utilization and 30 seconds since the last confirmed command start. Unavailable counters leave the waiter queued. A busy state lock after the arrival commits also leaves the waiter queued. The helper prints one waiting diagnostic to stderr.

SIGINT, SIGTERM and SIGHUP cancel the invocation. A waiting or gated invocation records the received signal in `cancellation` and returns its shell signal status. After launch the runner forwards the signal to its process group. An observed command result takes precedence and remains distinct from the cancellation request. When the leader returns with ordinary descendants still running, cleanup sends TERM and allows three seconds before KILL. The wrapper returns only after cleanup confirms that no group member other than the runner remains. A failing process listing delays that return until a listing succeeds. A child that creates a different session is outside the group.

Each admission checks for abandoned entries. A dead caller and an absent registered process group release the place. The helper prints each newly cleared label and invocation ID to stderr after committing the change. A different process at the recorded PID cannot keep the old entry alive. A surviving group with uncertain ownership retains its place until absence is established. Process inspection failures refuse the decision. Clearing retains any observed command outcome and records a separate clearing time.

## Queue status

```
node <kit-root>/scripts/heavy-run.ts status [--since <ISO timestamp with time zone> | --after <seq>]
```

Status samples CPU utilization over one five-second window, reconciles entries, and prints one JSON object. A missing queue returns an empty snapshot. `--after` takes a non-negative safe integer written in decimal without leading zeros, and the two filters exclude each other. Invalid input, unreadable state or a failed process inspection returns 2 with a reason on stderr. [Refused state](#refused-state) covers recovery from unreadable state. Unavailable CPU counters leave the snapshot readable.

- `snapshotAt` and times ending in `At` are Unix milliseconds. `settings` gives `intervalMs`, `spacingMs` and the utilization fraction `threshold`. `lastReservation` holds its ID and wall time. `lastStart` holds the confirmed wall and monotonic millisecond readings. Unknown values are null.
- `utilization.window` holds `from`, `to` and the busy fraction `utilization`. Each endpoint holds `wall` and `mono` in milliseconds. An unavailable window is null with a diagnostic in `utilization.reason`.
- `active` and `terminal` list runs in committed arrival and retention order respectively. Each record includes `id`, `label`, `cwd`, `ordinal`, `phase`, `launch`, `arrivedAt`, `waitingAt`, `reservedAt`, `startedAt`, `finishedAt`, `clearedAt`, and `endedAt`. Active phases are `waiting`, `starting`, `running` and `cleanup`. Terminal phases are `finished` and `cleared`. A clearing preserves the observed command finish time when known. `endedAt` is the terminal outcome time used by `--since`.
- Each run includes `durationMs`, observed `code` or `signal`, received `cancellation`, and any failure or uncertainty in `reason`. An active running command's duration is elapsed monotonic time. A never-started command has null duration. `settings` retains the applied policy. `admissionWindows` holds the two qualifying measurements or null. `admissionReason` distinguishes floor admissions, qualifying windows, never-started runs and unavailable evidence.
- `transitions` holds each run's `waiting`, `started`, `finished` and `cleared` events. Each has a committed integer `seq`, `kind` and observed wall time `at`. A finished transition can record a pre-start cancellation. Check `launch` and `finishedAt` for an observed command run. `clearedIds` lists the runs this status call cleared.
- `highestSeq` covers all committed transitions. `discardedThroughSeq` is the highest sequence among pruned records, initially zero. Retained records hold every sequence above `discardedThroughSeq`, and state missing one of them is unreadable. Retention keeps the latest 500 terminal records. `discardedThroughTime` is the largest discarded terminal outcome time.
- Filters change only `terminal` and `historyComplete`; every other field and every `active` record stay. `--since` keeps terminal records whose `endedAt` is at or after the given time. `--after` keeps terminal records holding a transition whose `seq` exceeds the given sequence. A sequence above `highestSeq` keeps no terminal record and is not refused; the reader detects that regression by comparing it with `highestSeq`. `historyComplete` is false when the `--since` interval intersects discarded outcomes, when `discardedThroughSeq` exceeds the `--after` sequence, or when an unfiltered request follows pruning.

## Refused state

`run` and `status` never write a state file they cannot read, and both print the reason on stderr. When the file parses but fails validation, the reason names the failing header field, or the failing record and its field or rule. A record is named by `id`, or by list and index when its `id` is missing, invalid or repeated. A transition reason adds the transition's index, and a coverage reason gives the first missing sequence.

To recover, first confirm that no `heavy-run.ts run` or `heavy-run.ts --runner` process remains for that user. Then rename `~/.local/state/agents-kit/heavy-runs/state.json` aside, for example to `state.json.refused` in the same directory. The next invocation starts from an empty queue. That queue drops the terminal history, its watermarks, `nextOrdinal`, `lastReservation` and `lastStart`. It also drops every `active` record, including a reservation that a surviving command group still holds. `highestSeq` restarts from zero, so a reader that kept an earlier sequence sees it regress.
