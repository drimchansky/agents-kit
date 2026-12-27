---
name: ask-me
description: Use when the user wants the questions awaiting their input gathered from this conversation, the session task and its inherited groups, then asked one by one. Records answers about the session task in its files, unless the request is read-only.
---

## Collect

Collect each question this conversation printed for the user that the user has not answered. Include lists a compaction summary carries, and ask questions from an earlier dismissed dialog again. Read no session transcript.

With a session task, use only the one task this session established; with several, ask which. For collection, load it with the read-only command under `./references/workflow/task-layout.md` § *Reading a resolved folder*. Then add each question below that names the user, such as `ask you`, or names no other person or team to answer it. A kit skill named as owner does not exclude a question:

- Each open entry under `## Open Questions` in `CONTEXT.md` and `plan.md`. Take only the open part of a partly answered entry (`./references/workflow/task-writes.md` § *Answered entries under Open Questions*). Do not ask an approach-wait entry, or a plan entry that cites `approaches.md` and gates a step. `/choose-approach` settles both (`./references/workflow/task-approaches.md` §§ *Approach-wait entries* and *Other readers and writers*).
- The question behind each goal in `goals.md` marked `_(unresolved: …)_`.
- Each unresolved deciding question in the `## Current decision` of an `approaches.md` that reads `**Decision:** pending` (`./references/workflow/task-approaches.md` § *Other readers and writers*).
- On a `blocked` or `in-review` plan, each decision, input or permission the result's active `## Blocked` or `## In review` section needs from the user. Skip a wait that only another person or an outside event can clear.
- Each pending decision under the result's `## Open findings`.
- Each open question in every `GROUP_CONTEXT.md` the task inherits (`./references/workflow/task-store.md` § *Shared group context*). Skip waiting questions.

Resolve a task entry that cites a group question by its group file and id under that same section. It adds no question of its own: ask the cited question once under the same addressee and waiting rules, even when its file lies outside the inherited chain. Keep any open part the task entry adds.

## Ask

Ask the collected questions under `../../CORE_RULES.md` § *Ask Before Assuming* and `./references/workflow/asking-questions.md`, one screen per question. Report a question the evidence settles with its answer instead of asking it. When no question is open, say so and name the sources checked.

## Record

With a session task, record each answer about that task under `./references/workflow/task-writes.md`. On a model-invoked run, name the affected files and wait for approval before the first write. Leave group answers, and the task's citations of those questions, to `/start-group`. Leave answers to a comparison's deciding questions to `/choose-approach`.

## Output

Close with the Handoff in `./references/workflow/user-facing-messages.md` § *Blocks*. **Done** counts the questions asked and answered. **Know** gives the task token when there is one. When the user answered any question, it also names the file each answer was written to, or says the answer remains only in the conversation. **Awaiting you** names each declined or deferred question. **Next** gives `/start-group "<absolute group path>"` or `/choose-approach` with any answers to state there. It also gives `/choose-approach` when an open entry was left to it.

A coordinator sends a status message instead (`./references/workflow/orchestrators.md`). <!-- cold -->
