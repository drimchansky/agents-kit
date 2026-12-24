# `scripts/session-view.ts`

Lists the Claude and Codex conversations active in a period and writes one short plain view of each. It scores and selects nothing.

```
node <kit-root>/scripts/session-view.ts --since <N>d|YYYY-MM-DD|<instant> [--until YYYY-MM-DD|<instant>] [--out <directory>] <dir> [<dir>...]
```

`<kit-root>` per `../workflow/task-store.md` § *Resolving `<kit-root>`*. The directories are the host log roots: `~/.claude/projects`, `~/.codex/sessions` and `~/.codex/archived_sessions`, where Codex moves an archived thread. The helper reads every `.jsonl` file under them that was written since the period began. It then adds the older files of the conversations it found, such as a parent that stayed quiet or a subagent that finished earlier.

`--out` names an existing directory for the views. They hold unredacted transcript text, so give a private one, such as `mktemp -d` makes, and remove it after use. The helper writes each file for its owner only and never replaces one. Without `--out`, the index names and sizes the same views and none is written.

## Period

The period is `[since, until)`. `<N>d` starts N times 24 hours before the helper's start. A start date begins at local midnight. An end date includes that whole day. An instant names its time zone. Without `--until`, or with a later one, the period ends at the helper's start.

## Index

stdout is one JSON object. Each top-level field starts its own line, and each batch and conversation takes one line, so a caller can read the head of the file or search for one conversation.

- `since`, `until`: the exact period as UTC instants, or null when the period is invalid.
- `totals`: how many `conversations` the index lists, how many of them are `scripted`, and how many `uncountedTranscripts` their `uncountedPaths` name.
- `scanned`: how many files written since the period began the helper opened. This count and the diagnostics below leave out the older files it added.
- `compressedFiles`: how many `.jsonl.zst` logs were written since the period began. Codex compresses a log after about a week, and the helper cannot read one, so its conversation is missing. A log that Codex compressed during the run counts too.
- `unreadablePaths`, `unreadableDirs`: what it could not read. Treat the period as not fully covered when either has an entry. A directory that does not exist gets a warning only, since a host may not be installed. So does a file deleted during the run, because no later run could read it. A log that its host moved during the run is read at its new place.
- `unrecognizedPaths`: files in neither host's format.
- `unidentifiedPaths`: files with no usable session identity. Each one stands as its own conversation.
- `unknownTypes`: how often each unknown record type appeared. An entry means a host changed its log format and the index may miss content.
- `malformedRecords`, `undatedRecords`: counts. An undated message takes the time of the record before it, or the file's modification time when none precedes it.
- `batches`: every view file, packed into groups of at most 400 KB (409,600 bytes), each with its `bytes` and `views`. One reader takes one batch.
- `conversations`: the conversations with a message in the period, ordered by their first one. A message queued while Claude worked counts. In a Codex log, a record that no view shows does not.

Each conversation has these fields:

- `id`: `c001` onward, valid within this index.
- `host`: `claude` or `codex`. `project`: the working directory it started in, or null.
- `scripted`: true when every parent transcript comes from `claude -p` or `codex exec`. A `claude -p` run started inside another host app can carry that app's label and count as typed.
- `startedAt`, `durationMs`: its first message in the period, and the time from there to its last one, idle time included.
- `tokens`: input, cache and output tokens of the period's model responses, across every member. Each response counts once. It is null when `uncountedPaths` names every member with a message in the period.
- `uncountedPaths`: Codex members with a message in the period and no usage record anywhere in the file, so `tokens` leaves them out. A Codex member with usage records only outside the period adds zero, and so does a Claude member without any.
- `members`: every readable transcript, with the parent first and its subagents after it. One with no message in the period is still listed.
- `views`: its view files, each with `file` and `bytes`. One file unless the view exceeds a batch.

Subagents join their parent through the identities the logs record, never through a shared folder or a close start time. History that Codex copied into a child transcript counts for neither messages nor tokens. A branched Claude session starts with a copy of the earlier session's records, and both conversations show and count that copy.

## Views

A view covers the parent and then each subagent. Its first line gives the conversation's ID, host, `scripted` or `typed`, duration, tokens and project. A line such as `f2 = <path> (subagent, from 2026-03-11 13:01, 912 tokens)` names each transcript before its first entry.

Every entry is one line that starts with its transcript and source line. `f2:140` is line 140 of the file `f2` names. `(+7m)` after it marks a gap of a minute or more since the latest entry before it in that transcript. A host can log an entry late, so its time can lie before its neighbours'.

- `user:`, `assistant:`: a message, cut to 400 characters. In a subagent's transcript, `user:` can also be its coordinating agent, such as the prompt that launched it.
- `user (refused <tool>):`: what the user said when they refused a Claude call. `user (answered <tool>):`: their answers to a question tool, with any note they added.
- `queued:`: a message sent to Claude while it was working. `injected:`: text the host added in the user's name, such as a skill body, a reminder, a compaction summary, a command's output, editor context, the rules a forked subagent starts with or a prompt for Codex's approval reviewer. It is cut to 120 characters, enough to name it. The user's own words in the same message get their own entry.
- `agent <id or name>:`: a report or message from another Claude agent or session, without the text the host wraps around it. `agent coordinator:` is a message to a subagent that was already running. A note sent with a report comes first, as its own entry. Between Codex agents the label is `agent <author> to <recipient>:`.
- `task:`: a notice that a background command, a monitor or an agent stopped or has news, with the report the notice carries.
- `tool <name> <input>`: a call, with its input cut to 120 characters. In a longer input, a long path keeps only its last two parts, as in `…/scripts/setup.ts`.
- `failed <name>: <output>`: a failed result, cut to 200 characters.
- `declined <name>: <input>`: a Codex command or patch that never ran, because the user or a policy refused it. The log does not say which.
- `event:`: a compaction, or a turn that was stopped. In a Codex log also a turn that ended on an error, with its message, and in a Claude log also a hook that failed.

Whitespace collapses to single spaces, and `…` ends a text that was cut. `(encrypted)` stands for text that Codex logs only in encrypted form. Names in a label, such as a tool's or an agent's, are cut at 120 characters. Reports, notices and the user's answers are cut at 400 characters too. Other successful results, reasoning, developer messages and copied Codex history are left out. Open the transcript at the named line to read the rest.

A view above the batch limit splits into `c012-1.txt`, `c012-2.txt` and so on. Each part repeats the heading and names its own files.

## Exit status

- 0: the index is complete for every file it could read.
- 2: an argument is invalid, or a view could not be written. The reason is on stderr. After an invalid argument the index still prints with a null period. It lists the given directories under `unreadableDirs`, unless the options themselves could not be parsed. After a failed write, some views can be missing.
