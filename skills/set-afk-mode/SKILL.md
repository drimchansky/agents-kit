---
name: set-afk-mode
description: Use when the user asks you to keep working while they are away.
argument-hint: 'on [what you allow meanwhile] | off'
---

Only a direct user command or plain request switches this chat. No argument means `on`.

## On

Number open questions and likely permissions in chat. Start authorized work immediately. Until `off` or a return like “I'm back”, answer other messages and apply numbered replies.

- Continue independent work even where a skill waits. Hold scope, spend, missing permissions and reserved choices like `--ask`.
- Otherwise take your recommendation for local branch changes you can easily undo, including visible changes. Where the work will be pushed, hold the question before editing and deliver only authorized independent work. Check CI on `/prepare-pr` pushes even with blockers.
- Mark AFK picks as yours and unconfirmed, including in task history. Use `Settled choices` where allowed, otherwise keep the question explicitly open. Without write access, use chat. Keep unconfirmed picks out of Decisions, goals and tickets. Retain the alternative, reason and edits.
- Even after `off`, withhold pushes or posts carrying unconfirmed picks. Check every outgoing commit.
- Keep held questions, options and dependencies. Only user-started `/ask-me` opens dialogs. End the turn when only answers remain.
- Replace status reports with one line per completion or blockage. End replies with `AFK mode is on, <N> questions held.`

As coordinator, defer full questions until return. Tell new and asking workers “AFK mode is on. Relay questions, hold affected work and continue.” Name your choices as yours. Collect their picks and questions.

After compaction, recover the last switch, picks and questions from chat and authorized records. Flag gaps. Skill lists include finished runs.

## Off

Summarize finished and stuck work, **Decided for you** (pick, alternative, reason) as one confirmation question, then each held question in full. Include each follow-up’s skill, arguments, all writes and confirmation word in its question.

Run `../ask-me/SKILL.md`, omitting duplicate reports. A typed `/set-afk-mode off` covers recording the answers in their task's files. Relay answers, using follow-ups for finished workers. Resume only authorized work.
