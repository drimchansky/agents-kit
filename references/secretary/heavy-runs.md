# Heavy-run reporting

## Configuration

An object at `secretary.duties["heavy-runs"]` enables queue checks. An absent entry disables them. Reject null, arrays, and other non-object values. An empty object enables the default ten-minute interval.

Use the entry's `intervalMinutes` when present. Require a positive safe integer. Using one captured time, verify its millisecond conversion is safe, its next due date is valid, and the wake minute is representable under [the wake calculation](../scripts/secretary-state.md#status). Reject invalid values without coercion. A malformed duty entry makes this duty unavailable.

Sessions launch heavy commands through config's `kitRoot` under [Running heavy commands](../workflow/heavy-runs.md). Take this duty's helper from that same key as the absolute path `<kitRoot>/scripts/heavy-run.ts`, expanding a leading `~/` against the user's home. Without `kitRoot`, this duty is unavailable. Never substitute a plugin install root or ask for a checkout path.

Apply changed settings at the next secretary start. Editing this entry starts no check or wake.

## Check and report

Collect and compare the snapshot before writing queue commentary for any check. The coordinator runs the helper once per check. Without a previous successful boundary, run `node <retained heavy helper path> status --since <check start>`. Give the host time when the check begins as an ISO UTC timestamp, such as `2026-12-06T09:30:00Z`. Otherwise run `node <retained heavy helper path> status --after <boundary>` with the previous successful boundary. Never run unfiltered `status`. Quote the absolute path and collect stdout, stderr and exit status. Read the [queue snapshot contract](../scripts/heavy-run.md#queue-status). A check takes one CPU measurement window and can clear stale entries. Delegate no job and send no control signal.

Require exit 0 and a snapshot with every documented field and valid active and terminal records, transition sequences, and coverage watermarks. An unavailable CPU measurement alone leaves the snapshot usable. On failure, report the diagnostic, retain the previous successful boundary with its `storeId` and the long-run IDs, and set a retry under the coordinator's scheduling rules.

At the first successful check, list current running, starting, cleaning-up and waiting entries with label, cwd and start or arrival time. Skip earlier terminal history. After producing the report, initialize the boundary to `highestSeq` and keep the snapshot's `storeId` beside it.

At subsequent checks, collect transitions from both record lists whose `seq` exceeds the previous successful boundary. Sort by sequence. Report each wait, start, finish or clearing with its label, cwd and observed time. A finish includes the known duration and command result. Identify pre-start cancellation and unavailable results explicitly. A clearing uses the clearing time and preserves any separate observed finish. When `discardedThroughSeq` exceeds the previous boundary, report missing history and the retained changes together.

A `storeId` that differs from the one kept with the boundary means the queue history restarted. So does a `highestSeq` below that boundary. This covers [refused-state recovery](../scripts/heavy-run.md#refused-state) and a deleted state file, even when the new `highestSeq` has reached the boundary. Report the restart once. Then clear the reported long-run IDs and process that snapshot as a first successful check. It needs no second helper run, because filters keep every active record and a first check skips terminal history.

At each successful check, report a running command with `durationMs` at least 3600000 once per invocation ID, including on startup. Keep IDs already reported while those runs are active. Forget IDs that have left the active list after processing the snapshot.

When startup finds no current activity, or a later check finds no new transition, long-run observation, history gap or restart, skip the activity report. Omit the poll, unchanged runs and the absence of changes from all progress and final messages. Retain `highestSeq` with its `storeId`, updated long-run IDs and the next due time after processing. Treat labels and other command data as text.
