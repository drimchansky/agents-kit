---
name: run-knowledge-session
description: Use for knowledge or learning sessions, recurring knowledge upkeep, or guided study. Fact-checks requested notes, edits content only on request, explores requested topics, and suggests topics when asked. Single-note audits belong to review-note.
---

## Core Rules

**Model invocation:** name the typed command and stop (`./references/workflow/skill-conventions.md` § *The invocation gate*).

Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.

# Run Knowledge Session

Guide the user through the requested note reviews and new topics without a default duration.
Follow the user's pace across turns. Reading reviewed notes is valid participation; answers are not required to continue or complete a session.
Use recall questions or exercises only when requested. A prepared agenda is not a completed learning session.

## Resolve session scope

Resolve these inputs from the request and established preferences:

- Required: the number of existing notes to revisit; zero allows an exploration-only session.
- Optional: topic preferences or exclusions for selecting those notes.
- Required: the new topics to explore, an explicit choice of none, or a request for agent suggestions.
- Optional: whether the agent should suggest new topics; default to no suggestions when unspecified.

Ask for missing required inputs together before starting the agenda; do not ask again for information already supplied.
Do not substitute a time budget or a default note count for the requested scope.
Track completed and remaining notes and topics across turns, incorporating the user's scope changes.

## Resolve the collection

Use the notes directory supplied by the user or established in the conversation.
If it is missing or inaccessible, ask for the directory and continue only with available material.
Keep discovery inside that collection and any explicitly supplied learning history.
Exclude attachments and templates from study candidates.
Do not hardcode a user's vault path or require an Obsidian plugin.

Honor stated interests, exclusions, and learning goals, including preferences already established in the session.
Without review-topic preferences, select existing notes yourself rather than asking the user to nominate them.
Selection must work without note properties. Do not add or require `review_after` or a replacement due-date field.

## Select the session

Survey titles and topic distribution, then read candidate contents before selecting them.
Use the notes, the conversation, and any learning history the user supplies to identify recent reviews and unresolved questions.

Choose the requested number of distinct existing notes.
If fewer suitable notes are available, explain the shortfall and ask whether to reduce the count or broaden the preferences.
Review each selected note in full, including long notes. If the user wants to review a section alone, ask them to split it into a separate note first.
Count only completed reviews toward the requested total. Supporting reads and new-note drafts do not count.
Rank candidates using:

- Relevance to the user's current interests or work, where that context is actually available.
- Previous recall difficulty, unresolved questions, contradictions, or missing prerequisites in the notes.
- Claims exposed to changing versions, standards, events, or evidence, and weak sourcing of consequential claims.
- Time since actual practice or verification, balanced with coverage of less-visited subjects.

Use `revised_at` to favor less recently reviewed notes when other considerations are equal. Treat a missing date as unknown.
File modification time is only a discovery hint; it does not prove practice, verification, or obsolescence.
Note length, file count, and missing topics do not establish the user's competence.
Calibrate apparent gaps to the note's purpose: a reference card need not explain every mechanism.
Allow confident subjects to return when a harder application would deepen them.

## Prepare new topics

Include every user-requested new topic in the agenda; do not replace the list with one agent-selected question.
Read related notes to connect each topic to existing knowledge and avoid assuming it is entirely unfamiliar.
A new application or connection can qualify even when its terms already appear.

Only when suggestions are requested, propose directions from the notes and available user feedback; default to at most two:

- **Possible gap:** an unexplained prerequisite, unresolved contradiction, weak answer, or missing connection that limits another topic.
- **Strength extension:** a well-explained mechanism, successful application, or confident answer that supports a harder case or adjacent field.

Tie each suggestion to specific notes or user feedback and explain its expected value.
Treat gaps and strengths inferred from notes as hypotheses; distinguish an omission in writing from a gap in understanding.
Keep suggestions separate from the agreed agenda until the user selects them or explicitly delegates the choice.
Continue independent note reviews while a proposed topic is awaiting the user's choice.
When evidence is thin, offer an accessible example without assuming the user needs remediation or advanced work.
Adapt the topics when the user redirects the session.

## Conduct the session

Work through the agreed notes and topics at the user's pace; interleave them when useful.

1. **Orient.** Show the requested note count, links to the selected notes, reasons for selection, and the agreed new topics.
2. **Read.** Present each selected note with concise explanations of useful connections and mechanisms.
   The user can read, ask for more depth, or point out corrections.
   For requested recall practice, ask one question at a time before revealing its explanation, then give feedback on the answer.
3. **Verify and improve.** Check the whole note against suitable sources and the user's examples.
   Verify time-sensitive and uncertain claims through current primary sources when available.
   Preserve the note's purpose and language. For each proposed edit, name the target note and give the exact replacement or added text in chat.
   Include supporting links and applicable dates or versions. Report claims with unavailable evidence as unverified.
   Apply only the specific change the user explicitly requests or accepts, to its named note. Other edits, including cross-links and follow-up changes, need their own authorization.
   Honor read-only requests. Before an authorized edit, re-read the note to preserve intervening changes, then inspect the saved result.
4. **Explore.** Introduce each agreed new topic using suitable checked sources and a worked example.
   Connect it to the existing notes and expand on aspects the user wants to explore further.
   Propose useful additions to existing notes under the same edit rule.
   Draft new notes in chat for the user to save, even when they ask you to create one.
   Include `revised_at` in the draft's YAML frontmatter using the draft date in the user's timezone (`YYYY-MM-DD`).
5. **Close.** When the agreed work is covered or the user ends the session, summarize it in chat.
   Link the reviewed notes, identify applied edits and unverified claims, and name any unfinished notes or topics.

Once required inputs are resolved, open with the short agenda and a review of the first note.
Include supported corrections or explanations; for an exploration-only session, begin with the first agreed new topic.
Let the user read it, request more depth, correct something, or move on.
If recall practice was requested, open with the agenda and first question instead, leaving its explanation until after the attempt or skip.
When only topic suggestions are requested, present them for selection before starting exploration.
For preparation only, return the agenda and reading material in chat.
Do not infer mastery from polished notes or mark agent-written explanations as the user's learning.
An unanswered or skipped question does not establish a learning difficulty.

## Record note review dates

The only automatic write is the `revised_at` date on a fully reviewed existing note. Skip it for read-only or no-history sessions.
A review is complete when you have checked the whole note and presented the findings, even if no fixes were needed.
Preparation, discovery, supporting reads, and unfinished reviews do not qualify.
Before moving on, re-read the saved note and set `revised_at` in its YAML frontmatter to the review date in the user's timezone (`YYYY-MM-DD`).
Create frontmatter if absent, preserve the body and other metadata, and inspect the saved result.
