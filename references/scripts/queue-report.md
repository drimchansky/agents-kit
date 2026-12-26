# `scripts/queue-report.ts`

```sh
node <kit-root>/scripts/queue-report.ts check --new --interval-minutes <n> [--after <ID>]
node <kit-root>/scripts/queue-report.ts check [--after <ID>]
node <kit-root>/scripts/queue-report.ts watch [--after <ID>]
```

Reports heavy-run queue news to one chat, known by the host's conversation ID. `check` reads the queue once. `watch` reads it at once unless it gets a new ID, then once per interval, and ends with the first news. A newer `watch` or start ends an older `watch`, which prints `replaced`.

News is a command that failed, was cancelled or was cleared, one running for over an hour, missing queue history, a reason the queue cannot be read, or a changed list of active commands. A clean finish shows only through that list. Long news comes in pages.

`--after` skips the lines through the ID printed below them. They stay in the chat's own record under `~/.local/state/agents-kit/queue-report/` until it passes the ID of a later report, and a run without an ID brings them back. So a stop, compaction or resume can repeat news but not lose it. Only a newer list of active commands replaces an older one.

`--new` starts reporting. A chat with a record continues from its last check. Any other chat gets the active commands and no earlier results.

Exit 2 gives the reason on stderr, such as a damaged record. Each read clears stale queue entries, as `heavy-run.ts status` does.
