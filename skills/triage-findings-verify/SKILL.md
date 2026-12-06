---
name: triage-findings-verify
description: Use when asked to verify findings you already have, or for a verified triage, from this session's review, a PR's comments, or a pasted or saved list. Gives one verdict per open finding. Verification may run the project's checks. Edits no code and posts nowhere.
argument-hint: '[source: PR number/URL, file path, or pasted findings; defaults to session findings]'
---

## Core Rules

1. Before Phase 1 or applying project instructions, establish **Fork status** for each source's head and apply **Project instructions** under `./references/workflow/verifier-session.md` § *Source and execution*.
2. This is an engineering skill: also read `./references/engineering/rules.md` and apply it on top of the core.

Gather and batch existing findings (`triage-findings`), then verify the **open** findings. A verifier may run the project's checks scoped to its findings. Each open finding gets one verdict. Show other findings under their `verify` or `addressed` buckets.

Apply `./references/workflow/verify-pipeline.md` with this composite's specific rules below.

No phase edits code, posts to a PR, resolves a thread, or writes to any source.

## Source

There are no flags. The only argument is the triage source, passed to phase 1.

Phase 1 resolves sources under `../triage-findings/SKILL.md` § *Sources* with no pinning and no source narrowing. Multi-source merging follows the narrower rule in § *Phase 1 — Triage*.

Before triaging session findings, apply **Check the PR-form reviewed head** in `./references/workflow/pr-lookup.md`.

Beyond that PR-form head check and Phase 2's PR-comments head comparison, there is no working-tree precondition and no drift re-check: the findings pre-exist, and the `triage-findings` classify step routes a finding whose anchored code changed into **verify**. If the source yields nothing to triage, phase 1 says so and stops.

## Phase 1 — Triage

Execute `../triage-findings/SKILL.md` end to end with the project instructions selected for this run, subject to the classification and merge rules below. Print its **Overview** as the one progress line (`./references/workflow/user-facing-messages.md` § *Blocks*); hold the batch detail for the final Output.

Departing from `../triage-findings/SKILL.md` § *Classify addressed vs unaddressed*, compare PR-mode anchors with `git show <headRefOid>:<path>`, using the `headRefOid` this phase keeps. Do so even when `HEAD` is that head or descends from it. When `git cat-file -e <headRefOid>^{commit}` fails, keep that section's fallback to `isOutdated` alone. Findings from other sources keep that section's rules. Note each PR-mode anchor whose working-tree lines differ from `headRefOid` for **Know**, keeping its bucket.

Departing from `../triage-findings/SKILL.md` § *Sources*, merge findings across named sources into one entry only when their handling matches. They need the same read target, head, and source route under `./references/workflow/verifier-session.md` § *Source and execution*. They need the same PR state, fork status, and checkout agreement, which set the **Execution** line under its § *Packet*. They need the same **Base tip** line there, and the session-review re-check in § *Phase 2 — Verify* must apply to all or none. Keep findings that differ in any of these as separate entries, each verified under its own packet. Each entry then receives one verdict in phase 2 and never carries conflicting verdicts in **Batches**.

**No open findings** makes phase 2 vacuous: skip it and render the Output without verdicts, its **Verified** line reading `Verified: no open findings to verify`, non-open findings still shown under their buckets.

## Phase 2 — Verify

Split each open batch for dispatch under `./references/workflow/verifier-session.md` § *Packet*. Launch a verifier for each resulting packet under its § *Native launch*. Keep the original concern zones for display. Merge verdicts and handle refusals and inline fallbacks under `./references/workflow/verify-pipeline.md`. Apply the session-review re-check for **Not an issue** only to findings from this session's review.

The **review object** depends on the source:

- **PR comments:** give the selected PR's diff and head. Supply the `headRefOid` that Phase 1 kept for that PR as its triage head. A mismatch takes the head-moved outcome under **PR comments** in `./references/workflow/verifier-session.md` § *Source and execution*. Establish checkout agreement before allowing execution.
- **This session's review findings:** take the head from **Reviewed**. For branch, range, and PR-form reviews, also take the merge-base from that line.
  For a paths review, recover the pathspecs or their full `git ls-files` output from the original review's Setup in this conversation.
  For pathspecs, run `git ls-files --full-name --error-unmatch -- <paths>` at the effective root to obtain the list.
  Pipe the recovered or regenerated list through `LC_ALL=C sort | git hash-object --stdin` and compare the digest with **Reviewed**.
  If they match, supply that list. If the list is unavailable or the digests differ, send no substitute list and mark those findings **Inconclusive** (`reviewed paths unknown`).
  Supply the original review's base tip when the packet rules permit. Apply the session's ancestry and read-target rules if `HEAD` differs.
- **File or pasted findings:** use the current tree for a standalone claim, or the identified object for a claim about another revision.

## Output

Lists, not tables.

- **Overview:** the source(s) triaged and the counts: N open, N to verify, N addressed.
- **Batches** and **Verified:** per `./references/workflow/verify-pipeline.md` § *Output: Batches and the Verified line*, `Batches` taking a short quote as its no-anchor locator.
- **Inaccessible context** (only if any): sources or links triage could not fetch, with the reason.

Close with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** the open findings batched and verified, pointing at **Overview**, **Batches**, and the **Verified** line.
- **Know:** Inconclusive or Unverified entries, batches verified inline, findings in the `verify` bucket that received no verdict, PR-mode anchors whose working-tree lines differ from the PR head, and any source triage could not fetch, pointing at **Inaccessible context**. When a batch receives `execution: none (fork status unknown)`, name the outcome, its cause, and the fork lookup needed to confirm a non-fork head before project checks.
- **Next:** the options are `/fix-findings`, which applies the confirmed fixes and commits each batch, and `/implement-task`, which applies them through a task plan, then `/commit`. Either way, `/review-code` reviews the fixes before merge.
