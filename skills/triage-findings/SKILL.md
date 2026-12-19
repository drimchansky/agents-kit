---
name: triage-findings
description: Use when asked to triage, sort, or batch findings from this session's review, a PR's comments, or a pasted or saved list. Shows which are still unaddressed, grouped by concern. Reads and displays only; never edits code or posts anywhere.
argument-hint: '[source: PR number/URL, file path, or pasted findings; defaults to session findings]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. This is an engineering skill: also read `./references/engineering/rules.md` and apply it on top of the core.

Gather findings from a source, filter to the ones still unaddressed, cluster them by concern, and display the batches.

This skill only reads and displays: no code edits, no `gh pr comment` or `gh pr review`, no thread resolution, no edit to the findings file. `/fix-findings` takes these batches as a source.

## Sources

Resolve the source in this order:

1. **Explicit argument wins.** A PR number or URL selects PR mode. An existing file path is parsed. Pasted text or a session pointer selects those findings.
2. **No argument:** triage this session's most recent review findings. With none, fall back to the open PR for the current branch.
3. **Several sources named:** one merged view, one entry per issue citing each source. When sources disagree on whether an issue is addressed, put it in **Verify** with the disagreement noted; on severity, lead with the most severe.

## Fetch

**PR mode.** Use the given number or URL, else `gh pr view --json number,url,title,state` for the current branch's open PR. If `gh` is missing or the repo has no GitHub remote, say so and stop.

Read the opening head with `gh pr view <target> --json url,headRefOid`. Require the canonical PR URL and use it as the target for all subsequent reads, including the thread helper and retries. Fetch all three comment sources in this order:

- **Review threads:** `node <kit-root>/scripts/pr-comments.ts <pr-number-or-url>`, with `<kit-root>` per `./references/workflow/task-store.md` § *Resolving `<kit-root>`* <!-- cold -->. Read its JSON per `./references/scripts/pr-comments.md`. Resolution status has no other source: if the kit root, the script, `node`, or `gh` is unavailable, say so and stop. `paginationComplete: false` means a prefix of the review: report the gap under **Inaccessible context**, never as a clean fetch.
- **Review summary bodies** and **general PR comments:** `gh pr view <target> --json headRefName,headRefOid,reviews,comments`. They carry no resolution state; treat a non-empty body as **open** unless a later comment clearly supersedes it. Its `headRefOid` is the closing head.

When the closing head differs from the opening head, discard this fetch and repeat it once, starting from the opening head read. When the repeat's two heads also differ, stop with `PR head moved during fetch (<opening-head> -> <closing-head>)` from the repeat, and classify nothing. A failed head read also stops triage, naming the cause. Keep the matching `headRefOid` for anchor classification below.

**Session findings.** Take each finding as the review emitted it: severity, any `Pre-existing` label, `file:line`, recommendation. Do not re-review or re-rank. A verify composite's findings are its **Batches**, read per `./references/workflow/verify-pipeline.md` § *Reading Batches downstream*.

**File or pasted text.** Parse the findings-shaped list, preserving wording and any severity prefix or marker. With no discernible findings, say so and stop.

**Source identity.** Keep every original source attached to its findings through merges and repeated triage. For PR comments, retain the canonical URL and the matching fetch's closing head SHA and branch. Never create a **Reviewed** line for comments. For a PR-form review, retain **Reviewed** and the `headRefName` from `../review-code/SKILL.md` § *Setup*. Stop on a missing or ambiguous source mapping or PR identity.

## Classify addressed vs unaddressed

Every finding lands in exactly one bucket: **open**, **verify**, or **addressed**. Never drop one silently.

- PR thread `isResolved: true` → **addressed** (counted only).
- A verify composite's **Withdrawn** entry → **addressed**, citing the verdict.
- Unresolved thread whose last comment is the PR author acknowledging the fix → **Verify**.
- Any anchored finding whose code changed after it was produced (thread `isOutdated: true`, blame on those lines, or a quoted snippet that no longer matches) → **Verify**. Code unchanged, or nothing to establish "after" by → **open**.
  For session findings whose **Reviewed** line names `in <host>/<owner>/<repo>#<n>`, run `git merge-base --is-ancestor <head-sha> HEAD` with that line's head SHA. When it succeeds, `HEAD` is the reviewed head or descends from it: classify against the working tree. When it fails, compare those findings' anchors with `git show <head-sha>:<path>`, not the working tree.
  For PR-mode findings, run `git merge-base --is-ancestor <headRefOid> HEAD`. When it succeeds, classify against the working tree. When it fails, check `git cat-file -e <headRefOid>^{commit}`. When that succeeds, compare anchors with `git show <headRefOid>:<path>`. Otherwise rely on `isOutdated` alone, and never compare against an unrelated working tree.
- No anchor and no resolution state → **open**, unless its own source shows it superseded → **addressed**.

## Batch

Cluster open findings into named concern zones (error handling, naming, tests, …), keeping same-file findings together within a zone. Preserve each finding's wording, severity, and any `Pre-existing` label; do not rewrite or re-rank. When a finding opens with a legacy text prefix, accept the prefix and render it as its canonical marker (`./references/engineering/review.md` § *Finding markers*). <!-- cold -->

## Output

Lists, not tables.

- **Overview:** list each original source with its identity from § *Fetch* and give counts: N open, N to verify, N addressed.
- **Batches:** one section per concern zone, ordered by most severe member. Each entry is a finding entry: its canonical severity marker, any `(Pre-existing)` label, its anchor (GitHub permalink, `path:line`, or a short quote), the original text, and who raised it, citing every source that raised it.
- **Verify** (only if any): likely-handled findings with the reason (author said done, code changed, thread outdated).
- **Inaccessible context** (only if any): sources or links that could not be fetched, with the reason. Do not fabricate what is behind them.

Close with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** the open findings batched by concern, pointing at **Overview** and **Batches**.
- **Know:** likely-handled findings to confirm, pointing at **Verify**, and a partial or failed fetch, pointing at **Inaccessible context**.
- **Next:** `/fix-findings` applies the batches and can commit retained fixes once per batch, plus any fix-forward, if all commit gates pass. It applies eligible fixes without asking when this session's verification confirmed the finding on the reviewed object. Without that verification, only eligible low-risk non-functional fixes that leave tests unchanged qualify for Auto. It chooses among Auto options that differ only technically. For Ask findings, the default takes a recommended fix only within reviewed files and only with that same verification. Before any fix, it asks whether to include `Pre-existing` findings and about every other choice. `/triage-findings-verify <source>` sends each open batch to a verifier that may run the project's checks.
