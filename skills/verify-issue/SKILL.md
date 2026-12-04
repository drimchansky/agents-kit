---
name: verify-issue
description: Use when asked to verify, confirm, check, validate, or investigate a reported bug, issue, or problem. Launches a verifier that may run the project's checks.
argument-hint: '[issue description]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. This is an engineering skill: also read `./references/engineering/rules.md` and apply it on top of the core.

Verify reported behavior and give the user fix options for confirmed issues. Leave implementation to the user's next instruction.

## 1. Understand the Claim

Identify the expected and observed behavior, location, triggering conditions, and frequency from the user's account. Clarify vague claims before launch. Include every supplied finding unless the user selects a subset.

## 2. Verify the Claim

Prepare one packet under `./references/workflow/verifier-session.md` § *Packet*. Number the selected claims and include their original wording and supporting evidence verbatim, including logs pasted earlier. Set the read target and execution permission under § *Source and execution* of that file.

Launch one verifier for the entire packet, even for a single claim, under `./references/workflow/verifier-session.md` § *Native launch*. For an explicit request to investigate in session, take its inline route directly.

Check the return under `./references/workflow/verifier-session.md` § *Intake and fallback*. Apply its inline fallback to unavailable launches and ordinary failures, including missing or malformed returns. Carry a security or policy refusal verbatim beside every affected finding. Retain completed independent verdicts and settle any remaining independent claims under the same intake rules. Never retry refused validation.

## 3. Report the Verdicts

Report one numbered result per claim, ordered Critical, Major, then Minor. Use `./references/workflow/verifier-contract.md` §§ *Method* and *The return* for evidence and fix options. For an unsettled refused claim, report **Inconclusive** with the missing evidence and refusal.

Name the pass that supplied the verdicts: `Verify pass: delegated (<model>)` using the model resolved at launch, or `Verify pass: inline (<reason>)` using the actual fallback reason. If both contributed, identify the findings for each. If a refusal prevented any pass, report `Verify pass: blocked (<reason>)`.

## 4. Close with the Handoff

End with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** the verdicts, as counts when several, pointing at each verdict's report.
- **Know:** what changes the fix's urgency or reach, such as a workaround or matching patterns elsewhere, and any assumption a verdict rests on. Beside a Confirmed verdict, name what would settle an Inconclusive one.
- **Next:** when exactly one verdict is Confirmed, the fix options with one recommended; its last line applies that option, such as `/implement <option>`. Several Confirmed verdicts collapse to one line applying each verdict's recommended option. With no Confirmed verdict, an **Inconclusive** one names what would settle it, then `/verify-issue <claim>` once supplied. For a refused check, name only permitted evidence that could settle the claim. Omit Next when every verdict is **Not an issue**.
