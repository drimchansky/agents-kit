---
name: review-code-triage-verify
description: Use when asked for a verified review of a PR, branch, range, or file set. May run project checks and minimal reproductions in scratch. Edits no code and posts nowhere.
argument-hint: '[scope, or an open PR as #<n> or its URL; defaults to the current branch against its base] [-n N (independent passes, per slice when sliced, default 1)] [-x [N] (cross-vendor second reviews, default 1)] [-d (draft PR description)] [-s (with -d: draft from the review summary, not the whole diff)] [-i (delta: only commits after your last published review)]'
---

## Core Rules

1. Before Phase 1 or applying project instructions, establish **Fork status** for the reviewed head and apply **Project instructions** under `./references/workflow/verifier-session.md` § *Source and execution*.
2. This is an engineering skill: also read `./references/engineering/rules.md` and apply it on top of the core.

Review the object (`review-code`) and batch its findings by concern (`triage-findings`). One verifier investigates each batch with an in-scope finding.

Apply `./references/workflow/verify-pipeline.md` with this composite's specific rules below.

The review phase's Git writes follow `../review-code/SKILL.md` § *Setup*: the PR-form head fetch (`FETCH_HEAD` only), the base fetch, and PR-form worktree addition and removal. User-invoked and model-invoked runs both make these writes. No phase edits code, posts to the PR, or writes to any source.

## Flags

`-n N` passes through to the review phase. The standing returns pool by location inside phase 1 (`./references/workflow/verify-pipeline.md` § *The review phase*), so phase 2 batches one candidate per distinct claim with its `cited by k/N` marker.

`-x`, with its count when given, `-d`, and `-s` pass through to the review phase (`../review-code/SKILL.md`; `./references/workflow/verify-pipeline.md` § *Flags through the review phase*). The review phase pools the `-x` probes' novel candidates, one per distinct claim, without verifying them (`./references/workflow/verify-pipeline.md` § *The review phase*). Phase 3 verifies each, and one it scopes out takes `Unverified (out of verify scope — candidate never settled)`.

`-i` passes through to the review phase (`../review-code/SKILL.md` § *Flags*). Phase 1 prints the review skill's `delta from <prev-head>` or `full review (<reason>)` announcement. A refused `-i` reaches Output through the forwarded **Delta refused** slot. Under a resolved delta, phases 2 and 3 use the batch scopes in `./references/workflow/review-delta.md`. The review phase's **Still open** entries skip both phases and reach Output unverified.

## Setup

Resolve the object per `../review-code/SKILL.md`'s Setup and hand it to phase 1.

On the PR form, keep the worktree that Setup's **Resolve the PR** adds until Phase 3 ends. Remove it from the caller's checkout with `git worktree remove --force <path>` after Phase 3, or where the run ends sooner: a stop, a failure, or the no-findings route. Before removing it, collect each finished `-x` probe and stop each one still running in it, each through its own background command (`./references/workflow/delegated-waiting.md` §§ *Per-host primitives* and *Shell commands*). Remove only a worktree this run's Setup added; when its `worktree add` failed, remove nothing.

Then confirm no path of the reviewed set appears in the working-tree change set: the union of `git diff HEAD --name-only` and `git ls-files --others --exclude-standard --full-name`. The reviewed set is `git diff --name-only <merge-base>...<head>` on a `pr` object and `git ls-files --full-name --error-unmatch -- <paths>` on a `paths` object. Run every command at the effective root; `--full-name` keeps both listings root-relative. On the PR form, skip this check. Setup populated the PR-form worktree from the reviewed head, and `./references/workflow/pr-checkout.md` § *PR checkout* allows no working-tree read there.

A range needs one condition more: `b` is an ancestor of `HEAD`, and no commit in `b..HEAD` touches a reviewed path. A range on another branch fails it; review that one with the branch checked out, or with standalone `/review-code`. This is the composite's instance of `./references/workflow/verify-pipeline.md` § *The tree-agreement precondition*: on failure, name the diverging paths, which need committing or stashing first.

## Phase 1 — Review

Run `./references/workflow/verify-pipeline.md` § *The review phase* with `../review-code/SKILL.md` as the review skill. A usable phase prints three lines: its **Summary**, its **Reviewed** provenance line, and its **Review pass** line with every drop and inline-recovery entry. Those are `reviewer <i> dropped` on an unsliced fleet, and `reviewer <i> (slice <s>) dropped` and `slice <s> inline (reviewer failed)` on a sliced review. A safety-blocked terminal phase prints only the blocked `Review pass:` line and any unattached `Cross-check:` evidence, then stops the composite.

Keep **Summary** descriptive until verification ends. Retain **Evidence** for Output.

## Phase 2 — Triage

Run `./references/workflow/verify-pipeline.md` § *The triage phase* over the findings phase 1 held. For a resolved delta, separate whole-object findings from delta findings as `./references/workflow/review-delta.md` specifies.

## Phase 3 — Verify

First re-confirm the reviewed identity at the effective root, the PR-form worktree on that form, in the form its kind takes:

- **`branch`:** `git rev-parse HEAD` still resolves to the reviewed head, and the merge-base recomputed against Setup's own base (not the PR's `baseRefName`) still matches.
- **`range`:** re-run Setup's ancestry condition; the recorded SHAs are constants, so comparing them proves nothing.
- **`paths`:** re-run Setup's ancestry condition with the reviewed head as `b`, and confirm the digest recomputed over Setup's pathspecs still matches. When a commit in `b..HEAD` touches a reviewed path, name each such path.

Setup's working-tree check still passes on every kind outside the PR form, which skips it again. Any mismatch is drift: stop and report.

Launch verifiers under `./references/workflow/verify-pipeline.md` § *Verify scope and launch*. Fill each packet from Setup and the review phase under **Review composite** in `./references/workflow/verifier-session.md` § *Source and execution*.

## Output

Lists, not tables.

- **Summary:** restate the review assessment after verification, even with no findings. Apply `./references/engineering/review.md` § *Approval Bar* to **Review pass**, **Divergence** and the remaining findings, including any re-entered finding unless **Withdrawn**. Keep the health verdict for `paths`.
- **Evidence:** forward the review field unchanged.
- **Batches** and **Verified:** per `./references/workflow/verify-pipeline.md` § *Output: Batches and the Verified line*; `Batches` takes the whole reviewed object as its no-anchor locator and carries one entry per distinct claim with its `cited by k/N` marker. Batches is the only render of the findings: no separate Findings list follows it.
- **Still open** (only under a delta with any): forwarded from the review phase unverified, as `review-code` specs it.
- **Cross-check** (only with `-x`), **Improvements**, **Inaccessible context** (only if any), **PR description** (only with `-d`), **Delta refused** (only when `-i` was refused): forwarded from the review phase as `review-code` specs them. Improvements pass through unverified.
- **Reviewed:** the provenance line exactly as `review-code` specs it, in its kind's form; `/publish-pr-review` reads it to anchor and to pick its currency-check base.
- **Review pass** and **Divergence:** forwarded from the review phase as `review-code` specs each.

Close with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** the verified assessment and verdict counts, pointing at **Summary** and the **Verified** line; with `-d`, the drafted description, pointing at **PR description**.
- **Know:** what the verdicts leave unsettled: Inconclusive and Unverified entries, any **Improvements** left unverified, and any **Still open** entry. Name the verify scope and the published tier (`./references/engineering/review.md` § *Published tier*). When verification excluded open findings, give their count and the instruction that includes them on a rerun, such as "verify all tiers". Name what narrowed the review: batches verified inline, an inline or degraded **Review pass**, **Divergence** entries, a **Cross-check** disagreement or dropped probe, or **Inaccessible context**. When phase 1 announced `full review (<reason>)` for an `-i` run, name that fallback and its reason, as `../review-code/SKILL.md` § *Output* Know does. Name the reviewed object and any PR. On the PR form, name what leaves CI unknown and each ignored failing or cancelled check, as `../review-code/SKILL.md` § *Output* Know lists them. If verification reports `execution: none (fork status unknown)`, give that result and its cause, and say project checks require a fork lookup establishing a non-fork head. If the session or any verifier packet, delegated or inline, applied no project instructions, give `project instructions: none (<reason>)`, taking the reason from `./references/workflow/verifier-session.md` § *Source and execution* → **Project instructions**.
- **Awaiting you:** when **PR description** holds a draft, report its leftover placeholders as `../review-code/SKILL.md` § *Output* Awaiting you names them.
- **Next:** the options are `/publish-pr-review` on a `pr` object, `/fix-findings`, and `/implement-task`. `/fix-findings` addresses the batches and can commit retained fixes once per batch, plus any fix-forward, if all commit gates pass. `/implement-task` addresses them through a task plan, then `/commit`. On the PR form, name a same-repository PR's `headRefName` beside each fix and task-plan route as the checkout that route must run in. When the PR form names a fork PR (`isCrossRepository` true), say this run has no pushable checkout for those routes, and offer none of them. A `paths` object sits on no PR, leaving the fix and task-plan routes. When **PR description** holds a draft, also name `/update-pr-description` with the reviewed-head condition and the drafting after a push that `../review-code/SKILL.md` § *Output* Next states. When `-d` was refused, name `/update-pr-description` and the PR it would describe, as that Next states.
