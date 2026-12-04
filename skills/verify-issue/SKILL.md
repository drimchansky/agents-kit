---
name: verify-issue
description: Use when asked to verify, confirm, check, validate, or investigate a reported bug, issue, or problem.
argument-hint: '[issue description]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. This is an engineering skill: also read `./references/engineering/rules.md` and apply it on top of the core.

Verify reported behavior and give an evidence-backed verdict. Do not fix anything; confirmed issues receive options for the user to choose.

## Multiple Findings

Verify every supplied finding separately, Critical → Major → Minor, unless the user selected a subset. Return one verdict per finding.

## 1. Understand the Claim

Extract expected behavior, observed behavior, location, and triggering conditions/frequency. Clarify vague claims before investigation.

## 2. Verify the Claim

Investigate inline under `./references/workflow/verifier-contract.md` §§ *Posture* and *Method*. Apply its execution limits to the checkout and the source of the claim. Use session-owned scratch under `./references/workflow/agent-scratch.md` § *Session-owned scratch*.

## 3. Close with the Handoff

End with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** the verdicts, as counts when several, pointing at each verdict's report.
- **Know:** what changes the fix's urgency or reach, such as a workaround or matching patterns elsewhere, and any assumption a verdict rests on. Beside a Confirmed verdict, name what would settle an Inconclusive one.
- **Next:** when exactly one verdict is Confirmed, the fix options with one recommended; its last line applies that option, such as `/implement <option>`. Several Confirmed verdicts collapse to one line applying each verdict's recommended option. With no Confirmed verdict, an **Inconclusive** one names what would settle it, then `/verify-issue <claim>` once supplied. Omit Next when every verdict is **Not an issue**.
