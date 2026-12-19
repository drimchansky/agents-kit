# Running heavy commands

Queue every Nx command that targets multiple projects, even when `nx affected` or `nx run-many` selects named spec files. For example, queue `npx nx run-many -t e2e -p checkout-e2e account-e2e --spec='**/guest.cy.ts'`.

Queue e2e runs that cover a whole project or more, such as `npx nx e2e checkout-e2e`. Run named spec files in one project directly, with or without a test-name filter. Examples include `npx nx e2e checkout-e2e --spec=src/e2e/guest.cy.ts` and, outside Nx, `npx playwright test e2e/guest.spec.ts --grep "saved card"` and `node --test tests/cart.test.ts`.

For background checks where [managed checks](./delegated-waiting.md#managed-background-checks) apply, follow their launch and collection. Direct means outside the queue. Keep each queued invocation inside a script on the heavy runner. Redirect the runner itself when the phase writes to a log.

Wrap each queued command from its original working directory. Preserve the executable, argument boundaries, environment and standard streams. Label the run with the repository and suite, affected target or run-many target, for example `shop checkout e2e`, `shop nx affected test` or `shop nx run-many test`.

## Launcher preflight

For either launcher, read `kitRoot` from `~/.config/agents-kit/config.json` and expand a leading `~/` against the user's home. Verify the launcher file and each kit module it loads, resolved against `kitRoot`. Both launchers load `scripts/watchdog.ts`, `scripts/watchdog-events.ts`, `scripts/silence-watch.ts` and `references/hooks/watchdog.mts`. `scripts/direct-run.ts` also loads `scripts/heavy-run.ts` and `scripts/watchdog-recovery.ts`. In the command's original directory and environment, require `env -u NODE_OPTIONS -u NODE_V8_COVERAGE node -p process.features.typescript` to print `strip` or `transform`.

Where [managed checks](./delegated-waiting.md#managed-background-checks) apply, also confirm before launch that the launcher can write its notice store. Run this probe in the same environment.

```sh
mkdir -p -m 700 "$HOME/.local/state/agents-kit/watchdog" && rm "$(mktemp "$HOME/.local/state/agents-kit/watchdog/probe.XXXXXXXX")"
```

If the probe fails, managed checks don't apply to that command. Launch it under the [manual watch](./delegated-waiting.md#manual-watch) instead. Queued commands still use the queue.

## Queue preparation

For `scripts/heavy-run.ts`, create one private receipt directory per invocation after preflight. Use absolute paths.

- [Assigned scratch](./agent-scratch.md#agent-rules) — `mktemp -d "<scratch>/heavy.XXXXXXXX"`. With `none (<reason>)` skip creation and treat the reason as failure.
- [Session-owned scratch](./agent-scratch.md#session-owned-scratch) — `mktemp -d "<root>/agents-kit-heavy.XXXXXXXX"` under the shared scratch root.

Keep the returned path and use a fresh `receipt.json` inside it.

If queue preflight or preparation fails, [launch and collect](#launch-and-collect) the original command directly once. Beside that run in your reply include exactly `heavy-run queue unavailable: <reason>`. Fill in the applicable reason.

- Missing config or key — `no kitRoot configured`
- Unreadable file — `config unreadable: <error>`
- Invalid JSON object or `kitRoot` other than a nonempty string — `config malformed`
- Missing launcher or module file — `helper missing at <path>` with its absolute path
- Failed or unexpected Node probe — `node cannot strip TypeScript types`
- Directory failure — the `mktemp` error or assigned scratch refusal reason

## Launch and collect

Run from the original directory with the exact command arguments. Keep the subshell inside scripts so receipt handling and later phases run. Omit the parentheses for a standalone launch.

```sh
(
exec /bin/sh -c 'exec env -u NODE_OPTIONS -u NODE_V8_COVERAGE node "$@" 3<<OPTIONS 4<<COVERAGE
${NODE_OPTIONS+=$NODE_OPTIONS}
OPTIONS
${NODE_V8_COVERAGE+=$NODE_V8_COVERAGE}
COVERAGE
' sh "$kit_root/scripts/heavy-run.ts" run --worker-node-env --label "$run_label" --receipt "$receipt" -- "$@"
)
```

Follow [shell collection](./delegated-waiting.md#shell-commands) through exit. A waiting diagnostic means the invocation still owns its place. The [watchdog](../scripts/heavy-run.md) starts at command spawn, even inside a quiet script. Match a `queued` notice to the receipt ID. It concerns a running command. Queued commands and their workers are observation-only. Never replay a worker, parent or script on the strength of a notice.

Keep both `exec` calls. Add the pid-file prefix only where [manual watching](./delegated-waiting.md#manual-watch) requires one. For a direct fallback before launch, apply [the direct check procedure](./delegated-waiting.md#managed-background-checks) where available.

### Claude Code subagents

Add `-u CLAUDE_CODE_SESSION_ID` after `-u NODE_V8_COVERAGE` in the recipe's inner `env` call. The runner then sends no notices to the main session, which cannot match them. The queued command also runs without that variable. Watch the launch under the [manual watch](./delegated-waiting.md#manual-watch). The managed fallback in [Decide whether to retry](#decide-whether-to-retry) does not apply. Use `heavy_result "$collected_status" "$receipt" "$@"` there.

## Decide whether to retry

Collect the numeric exit status first. Run the function below **once** in the original directory and environment. Use the original private receipt path and exact command arguments. Preserve the function's return status.

For a [managed fallback](./delegated-waiting.md#managed-background-checks) with the direct launcher available, use a fresh ID path beside the receipt. Include `--log` for each known progress file. Apply [direct cancellation](../scripts/direct-run.md#cancellation) during the fallback.

```sh
heavy_result "$collected_status" "$receipt" /bin/sh -c 'exec env -u NODE_OPTIONS -u NODE_V8_COVERAGE node "$@" 3<<OPTIONS 4<<COVERAGE
${NODE_OPTIONS+=$NODE_OPTIONS}
OPTIONS
${NODE_V8_COVERAGE+=$NODE_V8_COVERAGE}
COVERAGE
' sh "$kit_root/scripts/direct-run.ts" --worker-node-env --run-id-file "${receipt%/*}/run-ids" -- "$@"
```

Otherwise use `heavy_result "$collected_status" "$receipt" "$@"`.

```sh
heavy_result() {
  heavy_status=$1
  heavy_receipt=$2
  shift 2
  if [ "$heavy_status" != 125 ]; then return "$heavy_status"; fi
  if env -u NODE_OPTIONS -u NODE_V8_COVERAGE node - "$heavy_receipt" <<'RECEIPT'
const fs = require("node:fs");
try {
  const fd = fs.openSync(process.argv[2], fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  if (!fs.fstatSync(fd).isFile()) throw new Error();
  const r = JSON.parse(fs.readFileSync(fd, "utf8"));
  if (r.complete !== true || r.launch !== "not-started" || r.code !== null ||
      r.signal !== null || r.cancellation !== null || typeof r.reason !== "string" || !r.reason.trim() ||
      typeof r.id !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(r.id)) throw new Error();
  process.stderr.write("heavy-run queue unavailable: " + r.reason + "\n");
} catch { process.exitCode = 1; }
RECEIPT
  then
    "$@"
  else
    return 125
  fi
}
```

A direct retry can itself be long-running. Collect its command session as above. A child exit of 125, an interrupted receipt, an unknown launch, or cancellation supplies no retry authorization. Keep the receipt through the decision and any required evidence collection. Then remove the invocation's temporary files.

## Inspect the queue

Run `node "$kit_root/scripts/heavy-run.ts" status` in a second terminal. Add `--since` with a timezone-qualified ISO timestamp to filter terminal records. Match the invocation by its label, cwd and ID. Check the history coverage and the reason for an unavailable measurement.

The first reservation can start immediately. An additional reservation needs two consecutive five-second CPU windows under 80% that began at or after the last confirmed start. See the [CLI and status fields](../scripts/heavy-run.md).

## Upgrade from a helper that requires `spacingMs`

1. Pause new heavy-run launches in every session sharing the queue before checking whether it is idle.
2. Let queued and running commands finish. Check the user's process list for any remaining `heavy-run.ts run` or `heavy-run.ts --runner` processes. Wait until none remain.
3. [Inspect the queue](#inspect-the-queue) with the old helper. Proceed only if `status` exits 0 and `active` is an empty array.
4. With launches still paused, pull the update and run `node setup.ts` from the updated checkout. After setup succeeds, restart every session that shares the queue. Resume launches only once all sessions use the updated helper.
