# `scripts/heavy-launch.sh`

```
sh <kit-root>/scripts/heavy-launch.sh --label <text> --receipt <absolute-path> [--log <absolute-path>]... [--managed-fallback | --subagent] -- <command> [args...]
```

Run one command through the [heavy-run queue](../workflow/heavy-runs.md). The launcher checks the queue's tooling, starts [`heavy-run.ts run`](./heavy-run.md) and decides whether to run the command directly instead. It needs a POSIX `sh` and takes the kit root from its own location.

`--label`, `--receipt` and `--log` have the helper's meaning. Create a fresh private directory for each launch's receipt and remove it after collection. The launcher refuses a receipt path that already exists, because an earlier refusal left there would otherwise authorize a direct run.

The command keeps its working directory, environment, argument boundaries, standard streams and numeric exit status. The environment has one exception, because `/bin/sh` can drop inherited variables. `dash` drops those whose names are not shell identifiers, and bash 3.2 drops `OLDPWD`. The launcher writes nothing to stdout.

## Modes

- Default — a direct fallback runs the original command in the original environment, except for variables `/bin/sh` drops.
- `--managed-fallback` — after a refused launch, the fallback runs under the [direct launcher](./direct-run.md) with every `--log`. It records run IDs in `run-ids` beside the receipt, so the receipt's directory must have mode 0700 and serve one launch only. When that launcher or a module it loads is missing, the launcher says so on stderr and runs the original command.
- `--subagent` — the helper and the queued command run without `CLAUDE_CODE_SESSION_ID`. A fallback runs the original command in the original environment, except for variables `/bin/sh` drops.

## Direct fallback

Before any fallback the launcher writes one line to stderr, `heavy-run queue unavailable: <reason>`. It then runs the command once and returns that run's status, unless a managed fallback [cannot record its run ID](#exit-status). A reason that spans several lines is joined into one. The reasons are:

- `helper missing at <absolute path>` — the queue helper or a module it loads does not exist.
- `node cannot strip TypeScript types` — the Node probe failed or printed neither `strip` nor `transform`.
- The receipt's `reason` — the helper returned 125 and its receipt is complete and uncancelled with `launch` set to `not-started`. A launch from inside a queued command ends here, because the helper [refuses nested runs](./heavy-run.md).

These are the only cases that run the command outside the queue. The first two use the original command in every mode, because the direct launcher needs the same tooling.

## Exit status

- A usage error, such as a command that starts with `-`, starts nothing, writes the expected form to stderr and returns 125.
- An existing receipt path starts nothing, writes `heavy-launch: receipt already exists at <path>` to stderr and returns 125. The launcher checks the path only after the queue's tooling passes, because a direct run without that tooling uses no receipt.
- After a fallback, the status is the fallback's own. Status 2 with `direct-run: command launch failed run ID file unavailable` on stderr means the command never ran. The managed fallback could not create `run-ids`, because the directory is not private or already holds one.
- Otherwise the status is the [helper's](./heavy-run.md). Without a fallback line, status 125 means the command never ran if this launch left no receipt.

Launcher diagnostics other than the fallback line start with `heavy-launch: `. They never contain the command's arguments.

## Signals

SIGINT, SIGTERM or SIGHUP cancels the queued invocation, whether it goes to the launcher's process group or to its PID alone. The launcher returns the helper's status after cleanup, and no fallback starts. One that arrives before the helper has created its receipt starts nothing, leaves no receipt and ends the launcher with that signal's status.

A fallback replaces the launcher process, so later signals reach it as in a direct launch. For a managed fallback, follow [direct cancellation](./direct-run.md#cancellation).

A shell cannot catch a signal it inherited as ignored. A launcher that a script starts with `&` inherits SIGINT this way. SIGINT then cancels the invocation only when sent to the process group. One that arrives while the helper is still starting can be lost, and the command then runs in the queue.

SIGKILL sent to the launcher alone leaves the queued invocation running.
