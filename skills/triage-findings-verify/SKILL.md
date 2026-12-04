---
name: triage-findings-verify
description: Use when asked to verify findings you already have, or for a verified triage, from this session's review, a PR's comments, or a pasted or saved list. Gives one verdict per open finding. Verification may run the project's checks. Edits no code and posts nowhere.
argument-hint: '[source: PR number/URL, file path, or pasted findings; defaults to session findings]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. This is an engineering skill: also read `./references/engineering/rules.md` and apply it on top of the core.

Gather and batch existing findings (`triage-findings`), then launch one verifier per **open** batch. A verifier may run the project's checks scoped to its findings. Each open finding gets one verdict. Show other findings under their `verify` or `addressed` buckets.

Apply `./references/workflow/verify-pipeline.md` with this composite's specific rules below.

No phase edits code, posts to a PR, resolves a thread, or writes to any source.

## Source

There are no flags. The only argument is the triage source, passed to phase 1.

Phase 1 runs `../triage-findings/SKILL.md` § *Sources* in full, with no pinning and no source narrowing.

Before triaging session findings, apply **Check the PR-form reviewed head** in `./references/workflow/pr-lookup.md`.

Beyond that PR-form head check, there is no working-tree precondition and no drift re-check: the findings pre-exist, and the `triage-findings` classify step routes a finding whose anchored code changed into **verify**. If the source yields nothing to triage, phase 1 says so and stops.

## Phase 1 — Triage

Execute `../triage-findings/SKILL.md` end to end. Print its **Overview** as the one progress line (`./references/workflow/user-facing-messages.md` § *Blocks*); hold the batch detail for the final Output.

**No open findings** makes phase 2 vacuous: skip it and render the Output without verdicts, its **Verified** line reading `Verified: no open findings to verify`, non-open findings still shown under their buckets.

## Phase 2 — Verify

Fill each batch's packet and launch its verifier under `./references/workflow/verifier-session.md`. Merge verdicts and handle refusals and inline fallbacks under `./references/workflow/verify-pipeline.md`. Apply the session-review re-check for **Not an issue** only to findings from this session's review.

The **review object** depends on the source:

- **PR comments:** give the selected PR's diff and head. Establish its fork status and checkout agreement before allowing execution.
- **This session's review findings:** take the merge-base and head, or the reviewed paths and head, from **Reviewed**. Supply the original review's base tip when the packet rules permit. Apply the session's ancestry and read-target rules if `HEAD` differs.
- **File or pasted findings:** use the current tree for a standalone claim, or the identified object for a claim about another revision.

A batch spanning change-based and standalone findings is split along that line.

## Output

Lists, not tables.

- **Overview:** the source(s) triaged and the counts: N open, N to verify, N addressed.
- **Batches** and **Verified:** per `./references/workflow/verify-pipeline.md` § *Output: Batches and the Verified line*, `Batches` taking a short quote as its no-anchor locator.
- **Inaccessible context** (only if any): sources or links triage could not fetch, with the reason.

Close with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** the open findings batched and verified, pointing at **Overview**, **Batches**, and the **Verified** line.
- **Know:** Inconclusive or Unverified entries, batches verified inline, findings in the `verify` bucket that received no verdict, and any source triage could not fetch, pointing at **Inaccessible context**.
- **Next:** the options are `/fix-findings`, which applies the confirmed fixes and commits each batch, and `/implement-task`, which applies them through a task plan, then `/commit`. Either way, `/review-code` reviews the fixes before merge.
