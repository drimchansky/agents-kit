# `scripts/heavy-launch.sh`

```
sh <kit-root>/scripts/heavy-launch.sh --label <text> --receipt <absolute-path> [--log <absolute-path>]... [--managed-fallback | --subagent] -- <command> [args...]
```

Run one command through the [heavy-run queue](../workflow/heavy-runs.md). The launcher checks the queue's tooling, starts [`heavy-run.ts run`](./heavy-run.md) and decides whether to run the command directly instead. It needs a POSIX `sh` and takes the kit root from its own location.

`--label`, `--receipt` and `--log` have the helper's meaning. Create a fresh private directory for each launch's receipt and remove it after collection. The launcher refuses a receipt path that already exists, because an earlier refusal left there would otherwise authorize a direct run.

The command keeps its working directory, argument boundaries, standard streams and numeric exit status. It keeps its environment too, except for names that start with `heavy_launch_` and variables that `/bin/sh` itself drops or resets, such as `OLDPWD`. The launcher writes nothing to stdout.

## Modes

- Default — a direct fallback runs the original command in that environment.
- `--managed-fallback` — after a refused launch, the fallback runs under the [direct launcher](./direct-run.md) with every `--log`. It records run IDs in `<receipt>.run-ids`, so the receipt's directory must be private. When that launcher or a module it loads is missing, the launcher says so on stderr and runs the original command.
- `--subagent` — the helper and the queued command run without `CLAUDE_CODE_SESSION_ID`, `CODEX_SESSION_ID` and `CODEX_THREAD_ID`. A fallback runs the original command with them.

## Direct fallback

Before any fallback the launcher writes `heavy-run queue unavailable: <reason>` to stderr. It then runs the command and returns that run's status, unless a managed fallback [cannot record its run ID](#exit-status). The reasons are:

- `helper missing at <absolute path>` — the queue helper or a module it loads does not exist.
- `node cannot strip TypeScript types` — the Node probe failed or printed neither `strip` nor `transform`.
- The receipt's `reason`, joined into one line — the helper returned 125 and its receipt is complete and uncancelled with `launch` set to `not-started`. A launch from inside a queued command ends here, because the helper [refuses nested runs](./heavy-run.md).

These are the only cases that run the command outside the queue. The first two use the original command in every mode, because the direct launcher needs the same tooling.

## Exit status

- A usage error, such as a command that starts with `-`, starts nothing, writes the expected form to stderr and returns 125.
- An existing receipt path starts nothing, writes `heavy-launch: receipt already exists at <path>` to stderr and returns 125. The launcher checks the path only after the queue's tooling passes, because a direct run without that tooling uses no receipt.
- After a fallback, the status is the fallback's own. Status 2 with `direct-run: command launch failed run ID file unavailable` on stderr means the command never ran, because the managed fallback could not create `<receipt>.run-ids`.
- Otherwise the status is the [helper's](./heavy-run.md).

Launcher diagnostics other than the fallback line start with `heavy-launch: `. They never contain the command's arguments.

## Signals

SIGINT, SIGTERM or SIGHUP cancels the queued invocation, whether it goes to the launcher's process group or to its PID alone. The launcher returns the helper's status after cleanup, and no fallback starts. While the receipt's directory exists, one that arrives before the helper has created its receipt starts nothing, leaves no receipt and ends the launcher with that signal's status.

A fallback replaces the launcher process, so later signals reach it as in a direct launch. For a managed fallback, follow [direct cancellation](./direct-run.md#cancellation).

A shell cannot catch a signal it inherited as ignored. A launcher that a script starts with `&` inherits SIGINT this way. SIGINT then cancels the invocation only when sent to the process group. One that arrives before the helper has created its receipt can be lost, and the command then runs. Under bash 3.2, a signal to the PID just before the launcher waits is relayed only once the helper ends.

SIGKILL sent to the launcher alone, as [direct cancellation](./direct-run.md#cancellation) does after three seconds, loses the status and leaves an uncancelled invocation waiting or running.
