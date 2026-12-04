# Heavy command runner

```
node <kit-root>/scripts/heavy-run.ts run --label <text> --receipt <absolute-path> -- <command> [args...]
```

Give each invocation a fresh private temporary directory and an unused receipt path inside it. Keep that directory until the helper exits and the caller has read its receipt. A path that already exists refuses launch.

The helper preserves the command's current directory, environment, arguments, standard streams and numeric exit status. A signal returns 128 plus its signal number. Diagnostics use stderr.

The receipt begins with a unique `id` and `complete: false`. A final receipt sets `complete: true` and includes `launch`, `code`, `signal`, and the helper failure `reason`. Unavailable fields contain null. A `started` receipt records the observed command result, including code 125. A definite pre-launch failure returns 125 with `not-started`. An uncertain launch returns 1 with `unknown`.

Only status 125 together with a complete `not-started` receipt from this invocation licenses a direct retry. An unavailable receipt, incomplete receipt, or an observed command exit never supplies that proof.

Queue order follows the arrival committed under the shared state lock, including ties in wall time. The oldest waiter takes the first available place immediately when no run holds a reservation. While a run is active, the helper samples CPU counters in consecutive five-second windows. Candidate admission requires two fresh windows strictly below 80% utilization and 30 seconds since the last confirmed command start. Unavailable counters leave the waiter queued. The helper prints one waiting diagnostic to stderr.

SIGINT, SIGTERM and SIGHUP cancel the invocation. A waiting or gated invocation records the received signal in `cancellation` and returns its shell signal status. After launch the runner forwards the signal to its process group. An observed command result takes precedence and remains distinct from the cancellation request. When the leader returns with ordinary descendants still running, cleanup sends TERM and allows three seconds before KILL. A child that creates a different session is outside the group.
