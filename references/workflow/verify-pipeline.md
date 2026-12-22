# Verify Pipeline: Shared Composite Mechanics

## Pipeline-wide overrides

Each phase executes its skill file in full, under three overrides:

- **Core Rules blocks:** the composite's own block covers the pipeline; inner skills do not repeat reading the project's `AGENTS.md` and `CLAUDE.md`.
- **Chat display:** findings render once, in the final Output; phases print only what their own section allows.
- **Handoff:** inner skills' Handoff blocks are dropped; the composite's Output composes one block for the pipeline (`./user-facing-messages.md` § *Blocks*).

A phase departs from its skill only where the composite's own section says so.

## The review composite

`review-code-triage-verify` chains a review skill into the pipeline; `triage-findings-verify` runs no review phase.

### The tree-agreement precondition

Before the review phase, the composite's Setup confirms the live working tree carries no change its review object does not. The PR form skips this check (`../../skills/review-code-triage-verify/SKILL.md` § *Setup*). On failure, stop, name the diverging paths, and say what they need first. The review skill run alone carries no such constraint; its verification scripts run under the divergence bar in `../engineering/review.md` § *Verification Scripts*.

### Flags through the review phase

Pass review-phase flags through to the review skill under the composite's Flags section.

### The review phase

Execute the sibling review skill end to end against the object its Setup resolves. As a usable phase completes, print its provenance line and its **Review pass** line; hold the rest for the final Output. If a later phase fails hard, print the held sections before stopping.

**The standalone settle is suppressed.** Classify safety signals and run the identity and completeness checks under `./reviewer-session.md` § *The settle*. For an unsliced fleet, apply `./reviewer-fleet.md` § *Intake and verification* to survivors and failures. For sliced reviews, complete `./review-slices.md` § *Intake and recovery* before pooling. On any terminal safety block, report completed `-x` evidence only as unattached.

Defer adoption, anchor spot-checks, and final verdicts. Apply the Critical/Major `Pre-existing` label spot-check, including disagreements, under `./reviewer-session.md` § *The settle*. Forward every distinct primary claim from the covered review, including inline findings and any cited base-tip changes. Apply `./reviewer-fleet.md` § *Pooling* and retain the `cited by k/N` markers only when the requested N exceeds 1. Carry the drops on `Review pass:`.

With `-x`, record the `Cross-check:` line. Merge the completed probes' separate pool once with the primary findings under `./agent-fanout.md` § *Merge contract*. Forward novel candidates with that set to triage, one per distinct claim. Each candidate takes one verdict in the verify phase.

Run the review skill's **Assess risk** and **Prepare finding wording** before triage, including for inline findings and `-x` candidates (`../engineering/review.md` § *Finding wording*). Forward the prepared findings; retain raw reviewer and probe returns separately.

**No findings from a usable review pass** makes the triage and verify phases vacuous: skip them and render **Batches** as `none`, its Verified line reading `Verified: no findings to verify`.

### The triage phase

Execute `triage-findings` with the source pinned to the review phase's findings: no PR-comment merge, no other sources. Expect everything **open**; the classify step still applies, and anything landing outside open keeps its bucket into the final display. Print one progress line with the zones and their counts; hold the batch detail for the final Output.

## Verify scope and launch

In `triage-findings-verify`, verify every open finding. With no tier instruction, `review-code-triage-verify` verifies open Critical, Major, and Minor findings. An explicit tier governs both scopes (`../engineering/review.md` § *Published tier*). A finding marked `🔵 FYI` is in the Improvements tier (`../engineering/review.md` § *Finding markers*). An unmarked finding is in scope under every tier. An open finding outside scope takes `Unverified (out of verify scope)`. Findings outside **open** keep their triage bucket.

Launch one verifier per packet of each batch's in-scope findings under `./verifier-session.md` § *Native launch*. Announce the in-flight batches in one progress line.

## Merge and degrade

Apply `./verifier-session.md` § *Intake and fallback* first. Mark an unsettled affected finding **Inconclusive** when the evidence establishes what is missing, otherwise **Unverified** with the exact error code and message. Keep the refusal beside any completed verdict it qualifies.

Settle usable returns under `./agent-fanout.md` § *Merge contract*, within the packet's read and execution limits:

- Keep **Confirmed** and **Inconclusive**. If a claim depends on base-tip changes and the packet lacks that tip, assign **Inconclusive** with the packet's missing-base reason. Skip any re-check of that claim.
- A **Not an issue** otherwise withdraws a finding from PR comments or a saved or pasted list. One that rests on intended behavior withdraws nothing until it passes the **Intent check** in `./verifier-session.md` § *Intake and fallback*. For the session's own review, re-check it at the reviewed head before withdrawing. On the descendant/current-tree route, re-check a cited current location there. For a claim citing base-tip changes, include the whole object's `git diff <merge-base> <base-tip>` and assess the reviewed head with those changes applied. If the evidence contradicts the return, explain what the verifier missed and assign **Confirmed** with the root cause and options, or **Inconclusive** with what is missing. A PR-check finding's root cause may be its check evidence under `./verifier-contract.md` § *Method*.
- Prepare a newly reported candidate under `../engineering/review.md` § *Finding wording*. Verify it against the same object before adopting it in its concern zone.
- For an ordinary fallback, mark each resulting verdict `verified inline (verifier failed: <reason>)`. For an explicit request or a user-called-off batch, mark it `verified inline (user requested)` or `verified inline (verifier called off)`. A verdict the **Intent check** changed carries that check's own mark and adds no inline fallback to the count. Never apply an inline mark to refused verification or an unrepairable packet gap.

## Output: Batches and the Verified line

In `triage-findings-verify`, cite each entry's original sources from **Overview**, including for merged findings and new candidates.

Every member's Output carries both:

- **Batches:** one section per concern zone, ordered by its most severe member. Each finding renders once as a finding entry: its canonical severity marker, a legacy prefix normalized first, then any `(Pre-existing)` label, then `file:line` (or the locator its own file names), the original text, then its verdict: **Confirmed** (root cause, fix options targeted → thorough), **Withdrawn** (the evidence that settled it), **Inconclusive** (what's missing), or **Unverified** (the reason). Beside a verdict on intended behavior, name the source it rests on, any linked ticket or PR left unread, and any skipped task lookup. When `./verifier-contract.md` § *Method* has the verdict quote recorded passages, list them with their locators on a separate `Recorded wording:` line, because only the user can settle them. Keep their text out of **what's missing**, which `publish-pr-review` posts. A finding outside open shows its bucket in place of a verdict.
- **Review pass** and **Divergence** (`review-code-triage-verify` only): forwarded from the review phase as the review skill specs each. The `Review pass:` line is owed on either path; a `Divergence` entry other than `None` is surfaced, never dropped.
- **Verified:** `Verified: <n> confirmed · <n> withdrawn · <n> inconclusive · <n> unverified — <k> verifiers (<model>)`. Before the dash, add ` · <n> triaged out` when any finding kept its bucket and ` · <m> inline fallbacks` when any batch ran inline. Count verifiers whose verdicts contributed, including partial returns. When none contributed, report `0 verifiers` without attributing verdicts to a model. Keep the reasons on the affected entries, including when every batch ran inline or was blocked. Preserve the caller's no-findings line on its vacuous route.

## Reading Batches downstream

A skill consuming a member's **Batches** reads each entry with its verdict or bucket, and assigns neither anew. A **Withdrawn** entry is settled: no consumer treats it as open, edits for it, or publishes it. An entry showing a triage bucket in place of a verdict keeps that bucket. A `Recorded wording:` line, and the **Intent check**'s note on what the verifier missed, are for the user alone. No consumer publishes them, because they can carry the text of private tickets and task files. Each consumer's own section decides which verdicts it acts on.
