# Running heavy commands

Queue every Nx command that targets multiple projects, even when `nx affected` or `nx run-many` selects named spec files. For example, queue `npx nx run-many -t e2e -p checkout-e2e account-e2e --spec='**/guest.cy.ts'`.

Queue e2e runs that cover a whole project or more, such as `npx nx e2e checkout-e2e`. Run named spec files in one project directly, with or without a test-name filter. Examples include `npx nx e2e checkout-e2e --spec=src/e2e/guest.cy.ts` and, outside Nx, `npx playwright test e2e/guest.spec.ts --grep "saved card"` and `node --test tests/cart.test.ts`.

For background checks where [managed checks](./delegated-waiting.md#managed-background-checks) apply, follow their launch and collection. Direct means outside the queue. Keep each queued invocation inside a script on the heavy runner. Redirect the runner itself when the phase writes to a log.

Run a command directly, outside the queue, when it queues runs of its own. Inside the queue, the outer command would hold a place while its inner runs waited for one. The helper therefore refuses those inner runs, and the launcher runs them directly. Several at once then run under the outer command's single place.

Wrap each queued command from its original working directory. Preserve the executable, argument boundaries, environment and standard streams. Label the run with the repository and suite, affected target or run-many target, for example `shop checkout e2e`, `shop nx affected test` or `shop nx run-many test`.

## Launcher preflight

Read `kitRoot` from `~/.config/agents-kit/config.json` and expand a leading `~/` against the user's home. For a queued command, verify that `scripts/heavy-launch.sh` exists under `kitRoot`. That launcher runs the queue's remaining checks itself.

Before you start the [direct launcher](../scripts/direct-run.md) yourself, verify `scripts/direct-run.ts` and each kit module it loads, resolved against `kitRoot`. It loads `scripts/heavy-run.ts`, `scripts/watchdog.ts`, `scripts/watchdog-events.ts`, `scripts/watchdog-recovery.ts`, `scripts/silence-watch.ts` and `references/hooks/watchdog.mts`. In the command's original directory and environment, require `env -u NODE_OPTIONS -u NODE_V8_COVERAGE node -p process.features.typescript` to print `strip` or `transform`.

Where [managed checks](./delegated-waiting.md#managed-background-checks) apply, also confirm before launch that the launcher can write its notice store. Run this probe in the same environment.

```sh
mkdir -p -m 700 "$HOME/.local/state/agents-kit/watchdog" && rm "$(mktemp "$HOME/.local/state/agents-kit/watchdog/probe.XXXXXXXX")"
```

If the probe fails, managed checks don't apply to that command. Launch it under the [manual watch](./delegated-waiting.md#manual-watch) instead. Queued commands still use the queue.

## Queue preparation

After preflight, create one private receipt directory per queued invocation. Use absolute paths.

- [Assigned scratch](./agent-scratch.md#agent-rules) — `mktemp -d "<scratch>/heavy.XXXXXXXX"`. With `none (<reason>)` skip creation and treat the reason as failure.
- [Session-owned scratch](./agent-scratch.md#session-owned-scratch) — `mktemp -d "<root>/agents-kit-heavy.XXXXXXXX"` under the shared scratch root.

Keep the returned path and use a fresh `receipt.json` inside it.

If queue preflight or preparation fails, run the original command directly once. Apply [the direct check procedure](./delegated-waiting.md#managed-background-checks) where available. Beside that run in your reply include exactly `heavy-run queue unavailable: <reason>`. Fill in the applicable reason.

- Missing config or key — `no kitRoot configured`
- Unreadable file — `config unreadable: <error>`
- Invalid JSON object or `kitRoot` other than a nonempty string — `config malformed`
- Missing launcher file — `helper missing at <path>` with its absolute path
- Directory failure — the `mktemp` error or assigned scratch refusal reason

## Launch and collect

Run one [queue launcher](../scripts/heavy-launch.md) command from the original directory with the exact command arguments. Where [managed checks](./delegated-waiting.md#managed-background-checks) apply:

```sh
sh "$kit_root/scripts/heavy-launch.sh" --label "$run_label" --receipt "$receipt" --managed-fallback -- "$@"
```

Everywhere else, except in [Claude Code subagents](#claude-code-subagents):

```sh
sh "$kit_root/scripts/heavy-launch.sh" --label "$run_label" --receipt "$receipt" -- "$@"
```

For each progress file the command writes itself, add `--log <absolute-path>` after `--receipt "$receipt"`, so its writes count as progress.

Put `exec` before a standalone launch, so a host stop sent to the shell reaches the launcher. Omit it inside scripts, where later phases must still run. Add the pid-file prefix only where [manual watching](./delegated-waiting.md#manual-watch) requires one.

Follow [shell collection](./delegated-waiting.md#shell-commands) through exit. A waiting diagnostic means the invocation still owns its place. The [watchdog](../scripts/heavy-run.md) starts at command spawn, even inside a quiet script. Match a `queued` notice to the receipt ID. It concerns a running command. Queued commands and their workers are observation-only. Never replay a worker, parent or script on the strength of a notice.

### Claude Code subagents

```sh
sh "$kit_root/scripts/heavy-launch.sh" --label "$run_label" --receipt "$receipt" --subagent -- "$@"
```

`--subagent` keeps the runner from sending notices to the main session, which cannot match them. The queued command also runs without `CLAUDE_CODE_SESSION_ID`. Watch the launch under the [manual watch](./delegated-waiting.md#manual-watch).

## Decide whether to retry

The launcher makes this decision, so never rerun the command yourself. It runs the command directly once in either case:

- The queue's tooling failed its preflight — `helper missing at <path>` or `node cannot strip TypeScript types`
- The helper returned 125 with a complete, uncancelled `not-started` receipt from this invocation — the receipt's reason

Before that run it writes `heavy-run queue unavailable: <reason>` to stderr. Include that exact line beside the run in your reply. The collected status then belongs to the direct run if the command started.

Without that line, status 125 is final. A child exit of 125, an interrupted receipt, an unknown launch, or cancellation supplies no retry authorization.

Three diagnostics mean the command [never ran](../scripts/heavy-launch.md#exit-status). Correct the invocation and launch it with a fresh private receipt directory.

- `heavy-launch: expected`
- `heavy-launch: receipt already exists`
- `direct-run: command launch failed run ID file unavailable`, with status 2

The direct run can itself be long-running and stays in the same command session. With `--managed-fallback` it runs under the [direct launcher](../scripts/direct-run.md) after a refused launch. Match its notices to the `run-ids` file beside the receipt, and apply [direct cancellation](../scripts/direct-run.md#cancellation). If stderr shows `heavy-launch: managed fallback unavailable` or a failed preflight, arm the [manual watch](./delegated-waiting.md#manual-watch) for the run.

Keep the receipt through collection of the exit status and any required evidence. Then remove the invocation's temporary files.

## Inspect the queue

Run `node "$kit_root/scripts/heavy-run.ts" status` in a second terminal. Add `--since` with a timezone-qualified ISO timestamp to filter terminal records. Match the invocation by its label, cwd and ID. Check the history coverage and the reason for an unavailable measurement.

The first reservation can start immediately. A second reservation needs two consecutive five-second CPU windows under 80% that began at or after the last confirmed start. At most two runs hold a reservation at once. Both places are taken when two `active` records have a `reservedAt`. Later runs then wait until one of those commands ends or is cancelled. A reserved command that waits for a queued run never ends by itself, so [launch such commands directly](#running-heavy-commands). See the [CLI and status fields](../scripts/heavy-run.md).

## Upgrade from a helper that requires `spacingMs`

1. Pause new heavy-run launches in every session sharing the queue before checking whether it is idle.
2. Let queued and running commands finish. Check the user's process list for any remaining `heavy-run.ts run` or `heavy-run.ts --runner` processes. Wait until none remain.
3. [Inspect the queue](#inspect-the-queue) with the old helper. Proceed only if `status` exits 0 and `active` is an empty array.
4. With launches still paused, pull the update and run `node setup.ts` from the updated checkout. After setup succeeds, restart every session that shares the queue. Resume launches only once all sessions use the updated helper.
