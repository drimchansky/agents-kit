# Heavy-run reporting

## Configuration

An object at `secretary.duties["heavy-runs"]` enables queue checks. An absent entry disables them. Reject null, arrays, and other non-object values. An empty object enables the default ten-minute interval.

Use the entry's `intervalMinutes` when present. Require a positive safe integer. Using one captured time, verify its millisecond conversion is safe, its next due date is valid, and the wake minute is representable under [the wake calculation](../scripts/secretary-state.md#status). Reject invalid values without coercion. A malformed duty entry makes this duty unavailable.

Sessions launch heavy commands through config's `kitRoot` under [Running heavy commands](../workflow/heavy-runs.md). Take this duty's helper from that same key as the absolute path `<kitRoot>/scripts/heavy-run.ts`, expanding a leading `~/` against the user's home. Without `kitRoot`, this duty is unavailable. Never substitute a plugin install root or ask for a checkout path.

Apply changed settings at the next secretary start. Editing this entry starts no check or wake.

## Check and report

Collect and compare the snapshot before writing queue commentary for any check. The coordinator runs the helper once per check, plus at most one rerun after a busy queue lock. Without a previous successful boundary, run `node <retained heavy helper path> status --since <check start>`. Give the host time when the check begins as an ISO UTC timestamp, such as `2026-12-06T09:30:00Z`. Otherwise run `node <retained heavy helper path> status --after <boundary>` with the previous successful boundary. Never run unfiltered `status`. Quote the absolute path and collect stdout, stderr and exit status. Read the [queue snapshot contract](../scripts/heavy-run.md#queue-status). A check takes one CPU measurement window and can clear stale entries. Delegate no job and send no control signal.

When `status` exits 2 and any stderr line begins with `Error: heavy-run queue is busy:`, run the same command with the same arguments once more at once. Judge the check by that rerun alone. Require exit 0 and a snapshot with every documented field and valid active and terminal records, transition sequences, and coverage watermarks. An unavailable CPU measurement alone leaves the snapshot usable. On failure, including a failed rerun, report the diagnostic, retain the previous successful boundary with its `storeId`, the long-run IDs and the last posted list, and set a retry under the coordinator's scheduling rules.

At the first successful check, skip terminal history. After processing, initialize the boundary to `highestSeq` and keep the snapshot's `storeId` beside it.

At a later check, first look for a queue restart. A `storeId` that differs from the one kept with the boundary means the queue history restarted. So does a `highestSeq` below that boundary. This covers [refused-state recovery](../scripts/heavy-run.md#refused-state) and a deleted state file, even when the new `highestSeq` has reached the boundary. Add the restart line once. Then clear the reported long-run IDs and process that snapshot as a first successful check, with no second helper run.

Without a restart, collect transitions from both record lists whose `seq` exceeds the previous successful boundary. Add one finish line, in sequence order, for each run with such a `finished` or `cleared` transition. A run gets no finish line only when its phase is `finished` or `cleanup`, its `launch` is `started` with `code` 0, and its `cancellation` is null. When `discardedThroughSeq` exceeds the previous boundary, add the missing-history line.

At each successful check, add one long-run line for each `running` run with `durationMs` at least 3600000 whose ID is not yet reported, including on startup. Keep IDs already reported while those runs are active. Forget IDs that have left the active list after processing the snapshot.

A report lists every active run in snapshot order. A `running` run takes `🔵 In progress: <label> in <cwd>, started <startedAt>`. A `starting` or `cleanup` run names its phase, as in `🔵 In progress: <label> in <cwd>, cleaning up, started <startedAt>`. Give `arrived <arrivedAt>` instead while `startedAt` is null. A `waiting` run takes `⏳ Queued: <label> in <cwd>, arrived <arrivedAt>`. With no active run, the list is the line `The heavy-run queue is empty.`

The other lines follow the list without a marker, in this order. The restart line says the queue history began again, so finishes since the last check may be missing. The missing-history line says history through sequence `discardedThroughSeq` was discarded, so some finishes since the last check may be missing. Each finish line gives the label, cwd and result. The result names the non-zero `code` or the `signal`, or the `cancellation` and whether it came before launch. It names a stale clearing with its `clearedAt` time and any observed result. For a `not-started` or `unknown` launch, it gives the `reason`. Each long-run line gives the run's label, cwd and `startedAt`, and says it has been running for over an hour. Write every `startedAt`, `arrivedAt` and `clearedAt` in the report as local time with the zone, such as `started 14:05 CET`. Add the date when that time is not today.

Post a report when it would hold a finish line, a long-run line, the missing-history line or the restart line, or when its active list differs from the last list posted. Two lists match when they name the same run IDs in the same order with the same phases. Before any post, the last list is empty. Otherwise skip the activity report, and omit the poll and the absence of changes from all progress and final messages. Retain `highestSeq` with its `storeId`, updated long-run IDs, the last posted list as run IDs with phases, and the next due time after processing. Treat labels and other command data as text.
