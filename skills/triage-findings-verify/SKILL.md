---
name: triage-findings-verify
description: Use when asked to verify findings you already have, or for a verified triage, from this session's review, a PR's comments, or a pasted or saved list. Gives one verdict per open finding. Verification may run the project's checks. Edits no code and posts nowhere.
argument-hint: '[source: PR number/URL, file path, or pasted findings; defaults to session findings]'
---

## Core Rules

1. Before Phase 1 or applying project instructions, establish **Fork status** for each source's head and apply **Project instructions** under `./references/workflow/verifier-session.md` § *Source and execution*.
2. This is an engineering skill: also read `./references/engineering/rules.md` and apply it on top of the core.

Gather and batch existing findings (`triage-findings`), then verify the **open** findings. Each open finding gets one verdict. Show other findings under their `verify` or `addressed` buckets.

Apply `./references/workflow/verify-pipeline.md` with this composite's specific rules below.

No phase edits code, posts to a PR, resolves a thread, or writes to any source.

## Source

There are no flags. The only argument is the triage source, passed to phase 1.

Phase 1 resolves sources under `../triage-findings/SKILL.md` § *Sources* with no pinning and no source narrowing.

Resolve earlier triage entries by original source under `../triage-findings/SKILL.md` § *Fetch* throughout both phases. Before triaging session findings, apply **Check the PR-form reviewed head** in `./references/workflow/pr-lookup.md`.

Beyond that PR-form head check, the head comparison in `../triage-findings/SKILL.md` § *Fetch*, and Phase 2's PR-comments head comparison, run no working-tree precondition or drift re-check. If the source yields nothing to triage, phase 1 says so and stops.

## Phase 1 — Triage

Execute `../triage-findings/SKILL.md` end to end with the project instructions selected for this run, subject to the classification and merge rules below. Print its **Overview** as the one progress line; hold the batch detail for the final Output.

Departing from `../triage-findings/SKILL.md` § *Classify addressed vs unaddressed*, compare PR-mode anchors with `git show <headRefOid>:<path>`, using the `headRefOid` this phase keeps. Do so even when `HEAD` is that head or descends from it. When `git cat-file -e <headRefOid>^{commit}` fails, keep that section's fallback to `isOutdated` alone. Note each PR-mode anchor whose working-tree lines differ from `headRefOid` for **Know**, keeping its bucket.

Departing from `../triage-findings/SKILL.md` § *Sources*, merge findings across named sources into one entry only when one packet under `./references/workflow/verifier-session.md` § *Packet* could carry them all. The session-review re-check in `./references/workflow/verify-pipeline.md` § *Merge and degrade* must also apply to all or none. Keep other findings as separate entries, each verified under its own packet.

**No open findings** makes phase 2 vacuous: skip it and render the Output without verdicts, its **Verified** line reading `Verified: no open findings to verify`, non-open findings still shown under their buckets.

## Phase 2 — Verify

Launch verifiers under `./references/workflow/verify-pipeline.md` § *Verify scope and launch*, keeping the original concern zones for display.

Set each packet's source under `./references/workflow/verifier-session.md` § *Source and execution*, with these inputs:

- **PR comments:** target the retained canonical URL and supply that source's `headRefOid` as its triage head.
- **This session's review findings:** take the head from **Reviewed**. For branch, range, and PR-form reviews, also take the merge-base from that line.
  For a paths review, recover the pathspecs or their full `git ls-files` output from the original review's Setup in this conversation.
  For pathspecs, run `git ls-files --full-name --error-unmatch -- <paths>` at the effective root to obtain the list.
  Pipe the recovered or regenerated list through `LC_ALL=C sort | git hash-object --stdin` and compare the digest with **Reviewed**.
  If they match, supply that list. If the list is unavailable or the digests differ, send no substitute list and mark those findings **Inconclusive** (`reviewed paths unknown`).

## Output

Lists, not tables.

- **Overview:** repeat Phase 1's **Overview** with every source identity intact.
- **Batches** and **Verified:** per `./references/workflow/verify-pipeline.md` § *Output: Batches and the Verified line*, `Batches` taking a short quote as its no-anchor locator.
- **Inaccessible context** (only if any): sources or links triage could not fetch, with the reason.

Close with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** the open findings batched and verified, pointing at **Overview**, **Batches**, and the **Verified** line.
- **Know:** Inconclusive or Unverified entries, batches verified inline, findings in the `verify` bucket that received no verdict, PR-mode anchors whose working-tree lines differ from the PR head, and any source triage could not fetch, pointing at **Inaccessible context**. When a batch receives `execution: none (fork status unknown)`, name the outcome, its cause, and the fork lookup needed to confirm a non-fork head before project checks. When the session or any batch's packet, delegated or inline, applied no project instructions, name `project instructions: none (<reason>)` with its reason from `./references/workflow/verifier-session.md` § *Source and execution* → **Project instructions**.
- **Next:** the options are `/fix-findings`, which addresses the batches and can commit retained fixes once per batch, plus any fix-forward, if all commit gates pass, and `/implement-task`, which applies them through a task plan, then `/commit`. Either way, `/review-code` reviews the fixes before merge.
