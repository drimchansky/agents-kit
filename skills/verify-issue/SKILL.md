---
name: verify-issue
description: Use when asked to verify, confirm, check, validate, or investigate a reported bug, issue, or problem. Launches a verifier that may run the project's checks.
argument-hint: '[issue description]'
---

## Core Rules

1. Before selecting claims or applying project instructions, establish **Fork status** for the source's head and apply **Project instructions** under `./references/workflow/verifier-session.md` § *Source and execution*.
2. This is an engineering skill: also read `./references/engineering/rules.md` and apply it on top of the core.

Verify reported behavior and give the user fix options for confirmed issues. Leave implementation to the user's next instruction.

## 1. Understand the Claim

Identify the expected and observed behavior, location, triggering conditions, and frequency from the user's account. Clarify vague claims before launch. Include every supplied finding unless the user selects a subset.

## 2. Verify the Claim

Number the selected claims and group them into packets under `./references/workflow/verifier-session.md` § *Packet*.

Launch a verifier for each packet under `./references/workflow/verifier-session.md` § *Native launch*, even for a single claim. For an explicit request to investigate in session, take its inline route directly.

Check each return under `./references/workflow/verifier-session.md` § *Intake and fallback*.

## 3. Report the Verdicts

Report one numbered result per claim, ordered Critical, Major, then Minor. Use `./references/workflow/verifier-contract.md` §§ *Method* and *The return* for evidence and fix options. For an unsettled refused claim, report **Inconclusive** with the missing evidence and refusal.

Present fix options once. With exactly one Confirmed verdict, put its options in Handoff's Next. With several Confirmed verdicts, put each recommendation and its options in the corresponding verdict.

Name the pass that supplied the verdicts: `Verify pass: delegated (<model>)` using the model resolved at launch, or `Verify pass: inline (<reason>)` using the actual fallback reason. Use the reason `intent check` for a verdict that the **Intent check** in `./references/workflow/verifier-session.md` § *Intake and fallback* changed. If both contributed, identify the findings for each. If a refusal or an unrepairable packet gap prevented any pass, report `Verify pass: blocked (<reason>)`, such as `packet gap: <field>`.

## 4. Close with the Handoff

End with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** the verdicts, as counts when several, pointing at each verdict's report.
- **Know:** what changes the fix's urgency or reach, such as a workaround or matching patterns elsewhere, and any assumption a verdict rests on. Beside a Confirmed verdict, name what would settle an Inconclusive one. For `execution: none (fork status unknown)`, report the outcome and its cause, and explain that project checks require a fork lookup confirming a non-fork head. When the session or any packet, delegated or inline, applied no project instructions, report `project instructions: none (<reason>)` with the reason `./references/workflow/verifier-session.md` § *Source and execution* → **Project instructions** names.
- **Next:** when exactly one verdict is Confirmed, the fix options with one recommended; its last line applies that option, such as `/implement <option>`. Several Confirmed verdicts collapse to one line applying each verdict's recommended option. With no Confirmed verdict, an **Inconclusive** one names what would settle it, then `/verify-issue <claim>` once supplied. For a refused check, name only permitted evidence that could settle the claim. Omit Next when every verdict is **Not an issue**.
