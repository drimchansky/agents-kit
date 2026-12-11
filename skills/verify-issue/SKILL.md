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

Name the pass that supplied the verdicts: `Verify pass: delegated (<model>)` using the model resolved at launch, or `Verify pass: inline (<reason>)` using the actual fallback reason. If both contributed, identify the findings for each. If a refusal or an unrepairable packet gap prevented any pass, report `Verify pass: blocked (<reason>)`, such as `packet gap: <field>`.

## 4. Report limits and next actions

Name assumptions, workarounds, and evidence that changes the urgency or reach. Report the cause of `execution: none (fork status unknown)` and the fork lookup needed before checks can run. If project instructions were unavailable, give `project instructions: none (<reason>)` under `./references/workflow/verifier-session.md` § *Source and execution*.

For one confirmed claim, give the options, recommendation, and applicable `/implement <option>` command. With several, give each recommendation with its verdict. For an inconclusive claim, name the evidence that could settle it and suggest `/verify-issue <claim>` once supplied. For a refused check, name only permitted evidence. If every claim is **Not an issue**, finish with the verdicts.
