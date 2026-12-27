---
name: set-afk-mode
description: Use when the user asks you to keep working while they are away.
argument-hint: 'on [what you allow meanwhile] | off'
---

Only a direct user command or plain request switches this chat. No argument means `on`.

## On

Number open questions and likely permissions in chat. Start authorized work immediately. Until `off` or a return like “I'm back”, answer other messages and apply numbered replies.

- Continue independent work even where a skill waits. Hold scope, spend, missing permissions and reserved choices like `--ask`.
- Otherwise take your recommendation for easy-to-undo local branch changes, including visible changes. Where a push is requested, hold the question before editing and deliver only authorized independent work. Check CI on `/prepare-pr` pushes even with blockers.
- Mark picks only this mode allows as yours and unconfirmed, including in briefs and task history. Use `Settled choices` while allowed, otherwise keep the question open. Without write access, use chat. Keep unconfirmed picks out of Decisions, goals and tickets. Retain the alternative, reason and edits.
- Even after `off`, ask to confirm unconfirmed picks before a requested push or post carries them. Check every outgoing commit.
- Keep held questions, options and dependencies. Only user-started `/ask-me` opens dialogs. End the turn when only answers remain.
- Outside skill Output, replace status messages with one line per completion or blockage. End replies, after any Handoff, with `AFK mode is on, <N> questions held.`

As coordinator, defer full questions until return. Tell new and asking workers “The user is away. Relay questions, hold affected work and continue, even where a skill waits.”

After compaction, recover the last switch, picks and questions from chat and authorized records. Flag gaps.

## Off

Print finished and stuck work, **Decided for you** (pick, alternative, reason) as one confirmation question, then each held question in full. Include each follow-up’s skill, arguments, all writes and confirmation word.

Then run `../ask-me/SKILL.md`. A typed `/set-afk-mode off` covers recording answers in their task's files. Tell running workers the user returned. Relay answers, rebriefing finished workers. Resume only authorized work.
