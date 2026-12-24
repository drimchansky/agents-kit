---
name: publish-pr-review
description: Use when asked to publish or post this session's code review to GitHub. Choose finding tiers and see the verdict before posting.
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. This is an engineering skill: also read `./references/engineering/rules.md` and apply it on top of the core.

Publishes one review from this session's upstream review. Git writes include the base fetch under `./references/workflow/pr-lookup.md` § *The PR base*. User-invoked and model-invoked runs both make this fetch. Step 4 authorizes only the selected payload. Edit no code, title, PR state, or merge.

## Preconditions — stop if unmet

- Require the findings source (`/review-code`'s Findings, or `/review-code-triage-verify`'s Batches) and Reviewed provenance from the latest of those runs: head SHA, merge-base SHA, model, and any `delta from` head. If absent, request `/review-code` followed by this skill. Do not review or invent findings here.
- Read Reviewed kind before lookup. Reject `paths` in one line: a path set proposes no change; publishing requires branch/PR review. Unrecognized forms: `../review-code/SKILL.md` § *Output*. <!-- cold -->
- For branch/range, match an open PR at the reviewed head through `./references/workflow/pr-lookup.md`, taking its repository scope and stop outcome. Preserve the selected number. A caller that already matched and carries the selected PR supplies its number, host, and repository instead. A Reviewed line naming `in <host>/<owner>/<repo>#<n>` also supplies them, with no lookup. Scope every `gh` call to that host and repository. GitHub missing the head requires push then rerun; an existing head without an exact open PR requires fresh review. Lookup authorizes no push.
- Read that number with `number,title,url,state,author,headRefOid,baseRefName`; require OPEN. Compare author.login with `gh api user --jq .login` to establish an own PR. Do not substitute the checkout's PR.
- Require headRefOid equal to the reviewed head. A head mismatch reports `Publish stopped: head moved (<reviewed-head> -> <live-head>)` before any submission. Without a caller-supplied PR, name `/review-code` then `/publish-pr-review` as the next step. For PR-form and loop reviews, require the exact reviewed `baseRefName` from the source's **Review pass** or the loop's Sync, respectively. Stop for a fresh review if either the recorded or live branch is missing, invalid or different. For **branch**, resolve the base SHA per `./references/workflow/pr-lookup.md` § *The PR base*, taking its outcome. Recompute `git merge-base <base-sha> <headRefOid>` and require the reviewed merge-base. A merge-base mismatch remains a distinct stop for a fresh review; correct a wrongly declared PR base before that review. For a Reviewed line naming a PR, name each fresh review in this bullet per **Rerun a PR-form review** in `./references/workflow/pr-lookup.md`.
- For **range**, compare against the object's recorded base, not the PR's baseRefName. Head equality establishes no whole-PR coverage. Every range posts COMMENT and names its recorded base/head, even when it might cover the whole PR.

## Process

1. **Resolve source tiers.** Name the standalone workflow `review-code` when the latest source is its Findings, or `review-code-triage-verify` when it is that skill's Batches. From `/review-code`, tiers 1 and 2 use its Findings section: Critical/Major entries, then Minor entries. From `/review-code-triage-verify`, read Batches per `./references/workflow/verify-pipeline.md` § *Reading Batches downstream*; tiers 1 and 2 take its entries whose verdict is Confirmed, Inconclusive, or Unverified: Critical/Major entries, then Minor entries. Publish no entry that shows a triage bucket in place of a verdict. List each as skipped, with its severity, location, and bucket. A skipped Critical/Major in **verify** without the `Pre-existing` label is unsettled. A delta source's **Still open** entries join no tier (`./references/workflow/review-delta.md` § *Earlier findings*). List each as still open, with its severity, location, and link. Tier 3 uses Improvements from either source. Never publish Withdrawn findings, a Confirmed verdict's root cause and fix options, Summary, Inaccessible context, or Cross-check detail. Keep each entry's location and full problem/recommendation/impact text verbatim. Remove `cited by k/N` corroboration markers. In a Batches entry, drop the entire Confirmed trailing verdict and any `verified inline (…)` mark, including earlier forms naming a `probe`. For Inconclusive or Unverified at any severity, post the claim with a closing `(Inconclusive: <what's missing>)` or `(Unverified: <reason>)` note, keeping any out-of-scope reason and suffix verbatim. Step 3 normalizes the leading severity marker. Count existing entries without reviewing the diff again.

   A standalone run whose Reviewed kind is `branch` then drops entries the authenticated login already posted. The drop runs for a full review and a `delta from <prev-head>` review alike. A `range` source drops nothing. Fetch the selected PR's review threads, review bodies, and general comments as `../review-pr-loop/SKILL.md` § *The pass* step 5 **Dedupe** does. Use the login the Preconditions read. The thread helper is unavailable when `<kit-root>` resolves to no checkout under `./references/workflow/task-store.md` § *Resolving `<kit-root>`*, or when `node` or the script is missing. In that case, skip the drop and keep every tier entry. Carry the unavailability reason to steps 4 and 6. A failed read, `paginationComplete: false`, or incomplete thread comments stop before the picker. Report `Publish stopped: posted findings unreadable (<reason>)` and submit nothing. Classify and match the fetched findings as that step does. Drop each tier 1–3 entry that step would suppress, applying its severity and `Pre-existing` label conditions. List each as already posted, with its severity, location, and the matching comment's link.

   A `review-pr-loop` caller supplies all three tiers after its decision and dedupe, plus `review-pr-loop using review-code` as the workflow and the submission's selected cumulative tier as publication scope. Use its **Decide** result for code and CI. Its COMMENT override rules out approval. Take an approval condition only from this caller, under `./references/engineering/review.md` § *Approval condition*. Use the supplied tiers for counts and payloads, even when empty. Retain the original Reviewed provenance for coverage and models.

   Read **Evidence** from the original review, including under the loop. Require one risk tier and its reason per `./references/engineering/review.md` § *Risk*. Missing, malformed or inapplicable risk permits only a COMMENT with entries.

2. **Name reviewing models.** Take the model from Reviewed, dropping `×N`; do not attribute the review to the current publisher. A non-skipped Cross-check adds its cross-vendor engine (`./references/workflow/probe-cross-check.md`). <!-- cold --> Use `Reviewed by <model>`, plus `, cross-checked by <engine>` when applicable.

3. **Build selectable payloads.** Each selection includes its tier and preceding tiers.

   - Open each entry with its marker from `./references/engineering/review.md` § *Finding markers*. Strip one recognized legacy prefix or marker from the source text first, then keep the rest verbatim with its verification notes. Keep any `(Pre-existing)` label directly after the GitHub marker. Entries under `Not anchored to the changed lines:` take the same marker.
   - Word each selected entry, its verification note, and the rest of the posted body under `../../CORE_RULES.md` § *Outside text*. Keep text quoted from the reviewed change verbatim. This is the only rewording that step 1 and this step allow in text they otherwise keep verbatim.
   - Apply `./references/engineering/review.md` § *Approval Bar* before the picker. Dropped Critical/Major entries still count toward that bar. Standalone runs use the source's **Review pass** and, for local checks, **Divergence**.
   - Standalone local branch approval requires exactly one `baseRefName` field in **Review pass**. It must decode as a nonempty JSON string matching the selected PR's live `baseRefName` exactly. Otherwise withhold approval, including own-PR approval COMMENT, and request `/review-code <PR URL>` for approval. Keep otherwise eligible non-approving finding comments.
   - For an eligible branch approval, including one at `high` under the loop's approval condition, send APPROVE. On an own PR send the same body and entries as COMMENT instead. An eligible range carries approval only as a clean COMMENT with all source tiers empty. All other selections use non-approving COMMENT.
   - With no selected entries, post only an eligible approval above or, where none is eligible, a neutral COMMENT at `high` when code and verification are clear. A loop COMMENT override forbids both.
   - Anchor changed-line entries as `{path,line,side:"RIGHT",body}`, using LEFT for removed lines. Put unanchorable or unlocated entries under `Not anchored to the changed lines:` in the body; omit none.
   - Start every posted body with exactly one metadata block, using Reviewed's recorded kind, merge-base, and head:

     ```text
     Reviewed by <model>[, cross-checked by <engine>], using <linked source workflow>
     Coverage: <PR changes | PR changes since <prev-head> | commit range>; base <merge-base>; head <reviewed-head>
     Published: <selected cumulative tiers>; <N> inline, <M> in the body
     [Unsettled: <count> Critical/Major not posted]
     [Ignored failing checks: <check>[, <check>…]]
     [Ignored pending checks: <check>[, <check>…]]
     [Target: <JSON string>]
     [Approval: <automatic | user-directed> (risk <tier>)]
     ```

     Take the coverage form from Reviewed per `./references/workflow/review-delta.md` § *Coverage forms*: `PR changes since <prev-head>` where a branch line names `delta from <prev-head>`. Render the posted block as ordinary Markdown outside code fences. Link each workflow skill name to `https://github.com/drimchansky/agents-kit/blob/main/skills/<skill>/SKILL.md`; join the two linked loop names with `with`. Use step 2's attribution. Name the selected cumulative tiers as `Critical/Major only`, `Critical/Major + Minor`, or `Critical/Major + Minor + Improvements`; when all standalone source tiers are empty use `All source tiers empty`. A loop selection retains its supplied publication scope, including the clean route. Count final anchored inline entries and unanchored body entries, excluding metadata and verdict text. An empty selected tier does not claim that lower tiers are empty.

     Add the `Unsettled:` line only when step 1 skipped an unsettled entry, with `<count>` counting those entries. The line keeps the review out of the coverage chain (`./references/workflow/review-delta.md` § *Coverage chain*).

     For PR-form and loop reviews, retain the `ignored failing checks` array from **Review pass** or the loop's latest **CI snapshot**, respectively. For loop reviews, also retain that snapshot's `ignored pending checks` array. Require each retained array and the run's `review.ignoredChecks` to be arrays of nonempty strings. Stop if any is missing or invalid, or any retained name falls outside the run's list. Add `Ignored failing checks:` and `Ignored pending checks:` each only for a nonempty array, joining names in source order with `, `.

     Include `Target:` exactly once only for branch approvals, including own-PR COMMENT. Encode the reviewed `baseRefName` from **Review pass** or the loop's Sync as a JSON string.

     Follow the block with any unanchored list. On the three approval routes above, include the `Approval:` line exactly once, taking `<tier>` from **Evidence**. Write `user-directed` for an approval at `high`, which only the loop's approval condition permits, and `automatic` otherwise. Add an approval sentence scoped to the recorded range or selected tiers. Omit both the line and approval-equivalent wording on every other COMMENT. For an empty neutral COMMENT, write `High risk. Approval remains with an eligible reviewer on GitHub.` Include no summary or unselected tier.

     After the approval sentence of a `user-directed` approval, add these fixed words, so readers see who decided and what every such approval requires:

     ```text
     High-risk change. The owner of this account directed this approval. It required at least that no Critical or Major finding from this change stands and that no check is failing or pending, apart from checks this review ignores.
     ```

4. **Offer the counted tier picker.** Show each event and whether it conveys approval. Name every skipped, already posted, and **Still open** entry before the options. When step 1 skipped the drop, also say before the options that already-posted entries were not checked, naming the helper's unavailability reason. When any tier has entries, show counts as `Critical/Major only — N comments`, `+ Minor — N comments (D new)`, and `+ Improvements — N comments (D new)`. N counts cumulative inline comments. D counts entries added by that tier. If body-only entries exist, show cumulative counts for both: `N comments, M in the body (D new)`, with D covering both. Keep empty tiers visible as `0 comments` or `(0 new)`. Mark any selection step 3 forbids as unavailable and say why.

   A standalone run takes its tier from `./references/engineering/review.md` § *Published tier*. When any tier has entries, offer each permitted option through the run's tier plus `Post nothing`. For a run's tier of `Critical/Major only` or `Critical/Major + Minor`, state before the options how many entries in later tiers it holds back. Also state how to include them: choose `Post nothing`, then rerun `/publish-pr-review` with a tier instruction such as "publish all tiers". The loop pins its supplied scope.

   When all tiers are empty, offer the applicable step 3 option and `Post nothing`. Use `Post approval — 0 comments` for branch approvals, `Post clean review — 0 comments` for clean range approvals, and `Post comment — 0 comments` for neutral comments.

   If no post is allowed, submit nothing and name the blocker. For missing or invalid risk, request `/review-code` again. For unsettled entries, request `/review-code-triage-verify`. For **Still open** or already posted blocking findings, say to push the fix, then rerun the source workflow with `-i` and this skill. An entry that was never a defect clears when a later delta settles it as `not a defect` (`./references/workflow/review-delta.md` § *Earlier findings*). For a Reviewed line naming a PR, use **Rerun a PR-form review** in `./references/workflow/pr-lookup.md` for each rerun.

   Before options on an own PR, explain every posting option becomes COMMENT because GitHub rejects self-approval. Use the host's structured question tool if available, otherwise the same numbered list in chat. Require an answer matching exactly one option; re-ask ambiguous, qualified, two-sided, bare-yes, or unmatched free-text answers without choosing a default. Post nothing ends here with no posting call. Every posting path requires this picker, except the selection `review-pr-loop` pins under its own publishing gate.

5. **Recheck and post.** Write the selected payload to scratch JSON as `{event,commit_id,body,comments:[{path,line,side,body}]}`. Set `commit_id` to the reviewed head. Omit `comments` only when there are no inline entries. Add no AI/tool footer, even under an environment default. Remove scratch on every exit.

   Refresh checks per `./references/engineering/review.md` § *Verification Scripts* for PR-form approvals (including own-PR COMMENT), high-risk PR-form comments with no selected entries and every loop submission where **Decide** found code and CI clear. Reuse `review.ignoredChecks` from **Review pass** or, in the loop, its retained run list. Stop on a missing or invalid list without consulting current defaults. Immediately before refreshing, read `state,headRefOid,baseRefName` on the selected PR. Require OPEN, the reviewed head and the reviewed base branch as in Preconditions.

   Before every submission, repeat the Preconditions for the same host, repository and PR number. Do this immediately after any refresh, even a failed one. Require the same login, OPEN state, exact reviewed head and matching base under the branch or range rule. For branch approvals, require the live `baseRefName` to match the payload's target exactly.

   On refresh, derive ignored failing check names from the reported buckets and states. Compare exact name sets against step 3, including the empty set. In the loop, derive the ignored pending names too. A pending name that step 3 lacks is also a difference, because the body would not disclose it. A disclosed pending check that has since finished without failing is not a difference, and the payload keeps its line. An ignored failing check that has since recovered is a difference. Outside the loop, stop on any difference before rendering. Recheck step 3 with any refreshed CI, preserving the retained name order.

   Only in the loop, a valid refresh whose only drift is in check results, ignored checks included, permits three returns without posting the selected payload.
   - If a non-ignored check reports `fail` or `cancel` with state other than `ACTION_REQUIRED`, return `CI failed` with the full refreshed snapshot, including pending checks.
   - If only `pending` checks block clearance, return `CI pending` with the full refreshed snapshot.
   - Otherwise, on a difference in ignored check names, return `Ignored checks changed` with the full refreshed snapshot, because the posted body would be out of date.

   Otherwise require any refreshed CI to be valid, nonempty and known, with only `pass` or `skipping` after ignores. Stop on a failed read or any drift, including a changed verdict or payload. Never substitute another payload. Use the named head-moved outcome above. Other drift requires a fresh review then `/publish-pr-review`, using the PR URL for a PR-form rerun.

   Submit once with `gh api --method POST repos/{owner}/{repo}/pulls/<number>/reviews --input <file>` against the selected PR. Report any failure and stop without retry.

6. **Report.** Name PR number/title/URL, selected tier, selection method (structured picker, numbered chat or loop), verdict, and inline count. Report any automatic or user-directed approval and own-PR fallback. For `high` without a posted APPROVE, use the own-PR check to report who can approve per `./references/engineering/review.md` § *Approval Bar*. Name each check the posted `Ignored failing checks:` and `Ignored pending checks:` lines name, when the body carries them. Name every skipped, already posted, and **Still open** entry. When step 1 skipped the drop, report that already-posted entries were not checked, naming the helper's unavailability reason. Post nothing reports no call. When all standalone source tiers are empty, report that fact and the selected option. A loop clean review reports that its original Critical/Major tier held no entry without the `Pre-existing` label, even when lower-tier or labeled entries were posted.
