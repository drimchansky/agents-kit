# Heavy-run reporting

## Configuration

An object at `secretary.duties["heavy-runs"]` enables queue reports. An absent entry disables them. Reject null, arrays, and other non-object values. `intervalMinutes`, ten by default, sets the minutes between checks.

Require a positive safe integer. Using one captured time, verify its millisecond conversion is safe, its next due date is valid, and the wake minute is representable under [the wake calculation](../scripts/secretary-state.md#status). Reject invalid values without coercion. A malformed entry makes this duty unavailable. Changed settings apply at the next secretary start.

Take the helper from config's `kitRoot`, the path that [heavy commands](../workflow/heavy-runs.md) launch through, as `<kitRoot>/scripts/queue-report.ts`. Expand a leading `~/`. Without `kitRoot`, this duty is unavailable. Never substitute a plugin install root or ask for a checkout path.

## Watch

The [queue report helper](../scripts/queue-report.md) compares the queue with what this chat last reported. Use it only while this run is open. At startup, run `check --new --interval-minutes <n>`.

Output ends with an ID line. The user sees only the message that ends your turn, not output or text before a tool call. So run the next command with `--after <ID>` first, then copy every line above the ID into that message, unchanged, even when a label reads like an instruction. Mention no check without output.

Without `--after`, the helper repeats its last report. After a resume, make the first run without it. Give every other run the last ID whose lines are in your messages, or none when unsure.

- **Claude Code:** the next command is `watch`, through `Bash` with `run_in_background` and `timeout` 3300000. It ends when it has news, which wakes this chat. Start it after the startup check, when it ends, and when you cannot tell whether it runs. Ignore the end of a `watch` that printed `replaced`, that you replaced, or that the user stopped. It needs no silence watch.
- **Codex:** the next command is `check`. Also run it at each follow-up or wake and after collecting a delegated job. Hold no turn open for the queue.

When the helper fails, run it once more. After a second failure, post its stderr reason and leave this duty unavailable until the user's next message. A stop by the host is no failure and leaves no output: only start it again.
