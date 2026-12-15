---
name: ask-me
description: Use when the user wants one questionnaire for unanswered questions from this conversation, the session task and its inherited groups. Records task and group answers unless asked to stay read-only.
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. Load no domain pack. Only the recording step may write files.

## Collect

Collect still-unanswered questions printed for the user in this conversation, including compaction summaries and dismissed dialogs. Open no session transcripts. Without a session task, go straight to § *Ask*.

### With a session task

With exactly one task established in this session, use only that task. With several, list only those tasks and ask which one to use. Without a choice, continue without a session task. On every run, collect with the read-only loader command in `./references/workflow/task-layout.md` § *Reading a resolved folder* step 2. Defer its identifier repair to § *Record*. Build the Open questions set from `resume-task` § *Output Template*.

- Read `## Open Questions` in both `CONTEXT.md` and `plan.md`. Take only the open parts under `./references/workflow/task-writes.md` § *Answered entries under Open Questions*.
- Under `goals.md` `## Goals`, turn each `_(unresolved: …)_` note into the question needed to clarify that goal. Leave goals under `## Retired` as written.
- For a `blocked` plan, add each user decision or input the active `result.md` section `## Blocked` needs. Exclude waits on other people or outside events (`./references/workflow/task-result.md` § *Record keys*).
- Add each decision still needed in the active `result.md` section `## Open findings` whose owner is the user. Exclude entries owned by other people, skills or outside events (`./references/workflow/task-result.md` § *Record keys*).
- Check each approach-wait entry, `approaches.md`, the plan's `## Approach` and questions citing the comparison under `./references/workflow/task-approaches.md` §§ *Approach-wait entries* and *Other readers and writers*. List approach holds and choice pointers separately from the questionnaire. Collect independent open parts even when they cite the same research.

Read every inherited `GROUP_CONTEXT.md` and resolve task citations by group file and id under `./references/workflow/task-store.md` § *Shared group context*.

Before filtering, check each inherited group answer in Open Questions and Decisions under that section's **Check each part independently**. Match the session task's live entries by group path, id and decision, or by unambiguous content for uncited entries. Exclude settled parts from every question source. Collect outstanding edits under `./references/workflow/task-writes.md` § *Waiting edits* even when no questions remain.

Take only each group question's open parts. A citation adds no group question of its own, even when it points outside the inherited chain. Keep any separate task-local open part.

Retain the plan's presence, identity and status even when no question cites it. Confirm absence only when neither `plan.md` nor a legacy `*.plan.md` entry exists, checking without following links.

For recovery, retain the session task's directory identity, root and location under `./references/workflow/task-backlog.md` and `./references/workflow/task-archiving.md`. For a parked task outside Archive, collect affected `CONTEXT.md` and `ticket.md` passages and matching citations, even after promotion.

For each question, retain the task entries it came from and those its answer could change, including absent destinations.

## Ask

Merge all sources by the decision needed, even when worded differently. Ask once and retain every source for recording. Apply exclusions to every mention, including printed lists and summaries. With a session task, leave out other tasks and group questions outside the inherited set.

For group questions, take only open parts whose originating entry addresses `ask you` or names no addressee.

Follow `../../CORE_RULES.md` § *Ask Before Assuming* and `./references/workflow/asking-questions.md`, including eligibility under its § *Closing questions*. A needed input with no options stays eligible and is asked in chat. Report what the evidence settles with its answer. Ask the remaining user questions during the run, using chat for inputs the dialog cannot collect.

Print each asked question with its answer and each evidence-based answer with its source before any write. Name every dismissed or deferred question as still open. Say when there are no open questions.

## Record

Without a session task or on a read-only request, skip all recording and repair. Apply `./references/workflow/task-writes.md` § *Evidence and consent* and `./references/workflow/skill-conventions.md` § *The invocation gate*.

- A typed command authorizes task and group writes and identifier repair. With a confirmed proposal, reuse approval for each unchanged write it names. Propose only omitted or changed writes. On a model-invoked run, propose all writes.
- In each proposal, name the affected files and edits, including each required group lock, history and Current state where applicable. Show repair as one unit with the read-only diagnostics it would fix. Wait for explicit approval of the proposed writes before applying them.
- Without `plan.md`, omit repair entirely, including its proposal and diagnostic recheck. Just before a proposal-authorized repair, rerun the read-only loader. If diagnostics changed, propose the revised repair and wait for approval.
- Run authorized repair before other writes under `./references/workflow/task-layout.md` § *Reading a resolved folder* step 1. Report `applied`, `mappings` and `unresolved` once before using repaired identities. Hold edits depending on skipped or unresolved repairs.

Leave answers unrelated to the task or its inherited groups in the conversation. Keep there too these answers, recording only their task-local parts:

- An answer that binds an inherited group but has no group-question source.
- A group answer the user did not give this run and its home has not recorded.
- An answer that an inherited group's direct child, or the ticket its Scope line names, is done. Its home is a done-record line in that group's Decisions (`./references/workflow/task-store.md` § *Shared group context*).

For each answer that edits or depends on a group, apply `./references/workflow/task-store.md` § *Group write lock* before the checks below. Include task-only edits and recovered waiting edits. Keep the full set through verification of the answer's live edits and history append.

Just before each answer's first write, reread its task sources and affected live targets. Compare their presence, identity, wording, ownership and state with what you collected, even if diagnostics match. Account for this run's identifier mappings and earlier writes. Report discrepancies or unreadable entries and hold dependent edits. Continue independent answers. Renew approval for changed proposals and repeat the checks after waiting. Answers with group sources must also pass the group recheck below.

Recheck the plan on disk just before each answer's first task write, including a history append. Apply this check before any earlier group edit requiring that history too. Account for this run's repairs and edits. Require the same regular `plan.md` with unchanged, recognized status other than `skipped`, or confirm continued absence under § *Collect*. Otherwise report the discrepancy and hold the answer's task writes and any dependent group edit.

Record settled task answers under `./references/workflow/task-writes.md` § *Write at the owning surface*. Apply its § *Answered entries under Open Questions* to previously recorded answers and § *Result and open findings* to all task writes, including Open findings and Current state. Append one decision entry to `history.md` per answer that changes a file.

- Create a missing `CONTEXT.md` just before the first write needing it, from `./references/templates/CONTEXT.md` under `./references/workflow/context-schema.md` § *The schema*. Name it in the change list.
- Check each proposed edit against the session task's notes under `task-writes.md` § *Waiting edits*, including edits recovered from live entries. Apply **First answer** there to each group answer, even without a proposed target edit. For edits requiring external group records, maintain those notes and apply eligible `result.md`, `plan.md` and `goals.md` edits. Leave planning to `plan-task` and group changes for recovered answers to `start-group`.
    - Leave active tasks' `CONTEXT.md`, `ticket.md` and citation recovery to `start-group`. For the parked session task, recheck directory identity, root, parking and archive state under lock alongside each plan recheck. Hold recovery on any change or inside Archive.
    - In that parked task, recover eligible `CONTEXT.md` and `ticket.md` edits in place under `task-writes.md` §§ *Grounding corrections* and *Ticket and group corrections*. For a confirmed Decisions entry, give matching citations the answered form under `task-store.md` § *Shared group context* → **A task cites a group question by id**. Do this even when no note remains. Preserve task-local text and outstanding notes.
- For other answers, update matching task entries except parts awaiting their home. Settle task-local parts of group citations, preserving open parts and leaving the citation itself to the group write below.
- Remove only a goal's unresolved marker if its wording, including any `(external)` marker, states the answer and meets `./references/workflow/acceptance-criteria.md`. Otherwise rewrite it to that standard without the unresolved marker under `./references/workflow/task-writes.md` § *Grounding corrections*. Keep the marker if the answer cannot settle the wording.
- Record a Blocked answer as a decision. Leave `## Blocked` byte-identical and plan status unchanged for `implement-task`.

Just before each answer's first write, reread its group sources. Verify continued inheritance, section, id, wording, addressee, outreach slot and open remainder. Compare each part's rule, date and home status, including older forms. Account for this run's earlier writes. Reread all records each edit requires and verify their identity, dates and decisions still match. Report changed or unreadable evidence and hold dependent task and group edits. For unambiguous additions by another writer, rebuild under `task-store.md` § *Group write lock* and use the reconciled sources for the retry.

For a new group answer from the user, preserve step dependencies and combine new and earlier parts under `./references/workflow/task-store.md` § *Shared group context* → **Group answers**. Apply independent local edits. For each pending part, keep dependent task entries open and record each held edit under `task-writes.md` § *Waiting edits*. Update only the session task's matching citations when the whole entry qualifies for the answered form. Keep unrelated task-local text. Record the group edit in the answer's one history entry beside its task edits, naming the group path and wording as `./references/workflow/task-writes.md` § *Ticket and group corrections* requires. Leave the move into Decisions and group history to `start-group`.

## Output

After the answers, give the change list under `./references/workflow/task-writes.md` § *Change list*. Close with the Handoff in `./references/workflow/user-facing-messages.md` § *Blocks*.

- **Done** points to the answers and changes.
- **Know** gives the task token when present. Name each answer's file or say it remains only in the conversation.
- **Awaiting you** names outstanding user decisions and each home record a waiting or partly answered group answer still needs, with the task edits held for it.
- **Next** follows `./references/workflow/task-approaches.md` § *Other readers and writers* for approach holds and pointers. Route each goal an answer left marked and each edit held for a missing `plan.md` to `/plan-task`. Route each group-binding answer kept in the conversation to `/start-group`. Once a home records an answer, route remaining `CONTEXT.md`, `ticket.md` and citation edits to `/ask-me` for the parked task or `/start-group` for an active task. Route its held `result.md`, `plan.md` and `goals.md` edits to a rerun of `/ask-me`, or to `/plan-task` when plan or goal changes need planning. After a Blocked answer, route to `/implement-task` to resume once remaining blockers clear.
