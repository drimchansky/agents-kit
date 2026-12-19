# `scripts/direct-run.ts`

```
node <kit-root>/scripts/direct-run.ts [--worker-node-env] [--run-id-file <absolute-path>] [--log <absolute-path>]... -- <command> [args...]
```

Run one check outside the queue, without a receipt. Pass arguments separately and shell syntax through an explicit script. Repeat `--log` for progress files.

Use the [managed launch](../workflow/delegated-waiting.md#managed-background-checks) to isolate launcher startup. `--worker-node-env` reads `NODE_OPTIONS` on descriptor 3 and `NODE_V8_COVERAGE` on 4. For each exported variable send `=` and its exact value, even if empty. Always append one newline per descriptor.

Use a fresh absolute `--run-id-file` path in private scratch you own. The launcher creates it exclusively (0600) and writes one UUID per spawn attempt, original first. A failed write blocks that attempt. For [invocation-gate recovery](#invocation-gate-recovery) it also creates `<path>.groups` that way, with one `<pid> <group> <start>` line per worker. A failed group record only warns. After collection remove only the files this launch created.

The child inherits directory, environment and streams. Ordinary checks retain the host session, group and terminal.

Collect diagnostics on stderr. Expect the original child's status or 128 plus its signal number. Before launch, usage or ID recording errors return 2, missing executables 127 and other spawn failures 126. A missing launcher module stops Node before the launcher starts. It returns 1 with `ERR_MODULE_NOT_FOUND` for a path under the kit root on stderr. Report that as missing tooling, not as the check's result.

Apply [heavy runner silence and activity rules](./heavy-run.md) including declared logs. Missing logs count as unchanged. Keep home and process group stable across script phases. The direct watch yields during detected nested queue waits and runs, then restarts its interval. If queue state becomes unreadable, the watch warns once and keeps monitoring streams and logs. Automatic recovery stays disabled for that launch.

Cancellation or exit ends observation. Even on observer failure, collect the same command through exit. No diagnostic or status authorizes manual retry.

## Cancellation

Send SIGINT, SIGTERM or SIGHUP to the host job's process group. The launcher never repeats these signals to ordinary workers. A signal to the launcher PID alone therefore never reaches them. After the three-second grace below they receive SIGKILL without cleanup, and the launcher returns 137.

For launcher-only cancellation, replace PID signals with Node IPC. Spawn the launcher with an `"ipc"` entry in `stdio`, after any worker environment descriptors. Send one of those signal names with `launcher.send(signal)`. The launcher forwards the first request to the ordinary child and identified same-group descendants.

On either path the launcher waits for an ordinary worker's identified descendants through cleanup. Sampling can miss descendants orphaned between inspections. Failed initial inspection limits supervision to the child. After three seconds the launcher sends SIGKILL to survivors except verified heavy-run callers. It waits for those callers to finish their receipts and exit. Unreadable queue state prevents that exemption. Failed process inspections can delay return.

## Invocation-gate recovery

Use this recipe only when the exact direct command was requested. Run from the kit checkout with fresh regular files in private scratch.

```sh
exec /bin/sh -c 'exec env -u NODE_OPTIONS -u NODE_V8_COVERAGE node "$@" 3<<OPTIONS 4<<COVERAGE
${NODE_OPTIONS+=$NODE_OPTIONS}
OPTIONS
${NODE_V8_COVERAGE+=$NODE_V8_COVERAGE}
COVERAGE
' sh "$kit_root/scripts/direct-run.ts" --worker-node-env --run-id-file "$scratch/ids" -- node --test --test-isolation=none tests/invocation-gate.test.ts >"$scratch/out" 2>"$scratch/err"
```

Preserve the requested isolation and arguments. Only `node` resolving to the launcher's binary or its exact absolute path qualifies. Default isolation, scripts, queued workers and other checks remain observation-only. Ambient `NODE_*`, `LD_*` or `DYLD_*` variables disable recovery except `NODE_COMPILE_CACHE`.

The recipe runs in a separate group with group-wide cancellation. If the worker still runs after the three-second grace, the launcher sends SIGKILL to its group. Recovery requires 15 minutes elapsed, two full quiet five-minute intervals, observable regular files for both streams and all declared logs, verified ownership, isolation, inactivity and unchanged inputs. Only the launcher may send SIGKILL through the owned child handle. It can repeat once after confirmed exit, an empty group and renewed checks for cancellation, progress and input changes.

Collect both files and launcher status. Stderr reports the retry's new ID and status separately. The original interruption remains 137 even if the retry succeeds or cannot launch.

A hard stop of the host group or a launcher crash leaves the recipe worker running. Once the launcher is gone, run this cleanup with `$scratch/ids` replaced by that launch's run-ID path. It kills a recorded group only while its leader keeps the recorded PID, group and start time. Report each mismatch and a missing record. Never kill by PID or group alone.

```sh
while read -r pid group start; do
  live=$(LC_ALL=C TZ=UTC0 /bin/ps -p "$pid" -o pid=,pgid=,lstart=) || continue
  if [ "$pid" = "$group" ] && [ "$(echo $live)" = "$(echo $pid $group $start)" ]; then kill -KILL -"$group"
  else echo "direct-run cleanup: process $pid no longer matches its record" >&2
  fi
done <"$scratch/ids.groups"
```
