# Running heavy commands

Wrap e2e suites and multi-project `nx affected` commands from their original working directory. Preserve the executable, argument boundaries, environment and standard streams. Label the run with the repository and suite or affected target, for example `shop checkout e2e` or `shop nx affected test`.

Read `kitRoot` from `~/.config/agents-kit/config.json`. Expand a leading `~/` against the user's home. Before launch, confirm that `scripts/heavy-run.ts` exists as a file in the resolved checkout. Then create the receipt directory once. With an assigned scratch directory, run `mktemp -d "<scratch>/heavy.XXXXXXXX"` with `<scratch>` set to its absolute path. With `none (<reason>)` as your scratch directory, create no directory under [the agent scratch rules](./agent-scratch.md#agent-rules); this step fails with that reason. Otherwise, run `mktemp -d "<root>/agents-kit-heavy.XXXXXXXX"` with `<root>` set to the absolute path of the shared scratch root under [session-owned scratch](./agent-scratch.md#session-owned-scratch). Retain the returned absolute path and use an unused `receipt.json` inside it. Keep this private directory for this invocation alone.

If any of these steps fails, report `heavy-run queue unavailable: <reason>` and launch the original command directly once. Submit and collect that launch with the host steps in [Launch and collect](#launch-and-collect). Use `no kitRoot configured` when the config file or key is absent. Use `config unreadable: <error>` when the file exists but cannot be read. Use `config malformed` when the file does not parse as a JSON object or `kitRoot` is not a nonempty string. Use `helper missing at <path>` with the helper's absolute path when it does not exist as a file. Use the `mktemp` error when `mktemp` cannot create the receipt directory.

## Launch and collect

From the original working directory, launch the following command with the resolved checkout, chosen label and fresh receipt path. Replace the final arguments with the original command's exact argument list.

```sh
exec node "$kit_root/scripts/heavy-run.ts" run --label "$run_label" --receipt "$receipt" -- "$@"
```

On Claude Code, submit the command with Bash background execution. Retain the task ID, collect the completion status, and read its output file. On Codex, use a persistent command session. Retain the session ID, collect all output and wait for its exit status. On every host, apply [the shell collection and silence-watch procedure](./delegated-waiting.md#shell-commands). A waiting diagnostic means the invocation still owns its place. Continue collecting that same invocation.

Keep `exec` in the helper command above, although that procedure launches without `exec`. On Claude Code and Antigravity, launch the procedure's pid-file prefix followed by the helper command. On Codex, and wherever the procedure omits that prefix, launch the helper command alone. With `exec`, the helper replaces the shell under the same process ID, so a host stop signals the helper itself. The helper treats SIGINT, SIGTERM and SIGHUP as cancellation under its [CLI contract](../scripts/heavy-run.md). Without `exec`, whether a stop reaches the helper depends on how the host signals the shell. `exec` also keeps the shell's start time, so the pid file still identifies the helper for activity checks.

## Decide whether to retry

Use the collected numeric status, the original private receipt path, and the exact command arguments from launch. Run the following function **once** in the original working directory and environment. Invoke it as `heavy_result "$collected_status" "$receipt" "$@"`. Preserve its return status. A missing completion status needs further collection.

```sh
heavy_result() {
  heavy_status=$1
  heavy_receipt=$2
  shift 2
  if [ "$heavy_status" != 125 ]; then return "$heavy_status"; fi
  if node - "$heavy_receipt" <<'RECEIPT'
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

The first reservation can start immediately. Additional reservations use two five-second CPU windows and a startup guard. See the [CLI and status fields](../scripts/heavy-run.md).
