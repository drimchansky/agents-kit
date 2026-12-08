# Review-miss report

```
node scripts/review-misses.ts --since <date-or-instant>
```

Supply a valid ISO date at UTC midnight or a timezone-qualified instant at or before the start of the run. The helper prints one JSON report for the UTC interval `[since, until)`. Its end is the instant the run began. Exit 0 returns a complete or partial report. Exit 2 reports invalid arguments. Exit 1 reports an unavailable or unauthenticated `gh`, a failed search, or an interrupted run. A no-report exit writes one reason to stderr.

## Discovery and reads

The helper uses the authenticated login on the default GitHub CLI host. Separate reviewer and author searches cover accessible PRs updated since the UTC second containing the start. A later update can expose an eligible earlier event. Deduplicate both searches by PR node ID. `found` counts the unique discovered PRs and `read` counts those with readable identity, author and size, including partially read connections.

Each search can return up to 1,000 results. PR reviews, threads, commits and necessary dismissal events each allow 20 pages of 100. Each thread contributes only its opener.

GitHub lists at most 250 commits on a PR. A PR's commit list can end below its commit count without another read problem. The helper then reads REST `repos/{owner}/{repo}/compare/{base}...{head}` for the PR's base and head commits instead. It requests pages of 100 and keeps only each commit's SHA, parent SHAs and committer date. Those commits become the PR's commit membership and graph nodes. Compare also allows 20 pages, so the helper does not compare a PR above 2,000 commits. These cases leave the commits partial: a missing base or head, a failed page, a `total_commits` other than the PR's commit count, or fewer distinct commits than that count. The `commits:` diagnostics then name both the short list and the compare reason.

A single scheduler runs every GraphQL and REST request and allows six concurrent children. Each child has a 60-second timeout and a 64 MiB output limit. `requests` counts every child. A run reuses blame results for the same host, repository, original commit and path. The helper keeps these results in memory. All GitHub operations are GraphQL read queries or REST GET requests.

The report includes `since`, `until`, `login`, `found`, `read`, `requests`, `complete`, `diagnostics`, `repositories`, `totals` and `pullRequests`. The diagnostics identify failed reads, truncated connections, missing required fields and analysis omissions by search or PR and affected data. Any such diagnostic makes `complete` false. A missing coordinate or an unexpanded parent boundary alone leaves the read complete. Review and comment bodies appear only in temporary classification input. Partial totals are provisional and can repeat on retry. Inaccessible repositories, deleted comments and indexing delays limit what a run can observe.

## Reviews and threads

A named PR has its repository, number, URL, role, size in added plus deleted lines, retained reviews, and listed rows. The role is `own` for the login's PRs and `reviewed` otherwise. Only PRs with rows appear in `pullRequests`. Repositories and PRs have deterministic order. Rows sort by publication time then opener ID. Each row gives the opener ID, link, UTC publication time, path and display line. Use the thread's current line with its original line as fallback. Preserve null when both are absent.

Reviews have `id`, `submittedAt`, `state`, `head` and `kind`. List the login's submissions strictly before the cutoff by submission time then ID. The three published Coverage forms yield `full`, `delta` and `range`. Other reviews are `manual`. An empty-body COMMENTED review with comments is reply-only when a complete opener scan finds none of its own. Retain empty approvals, zero-comment reviews and reviews that opened a thread. Read the head from the review commit, including for manual, dismissed and Unsettled reviews. A range review establishes neither coverage nor a round. [Coverage forms](../workflow/review-delta.md#coverage-forms)

A thread's event time is its submitted opener's `publishedAt` for window membership, ordering, earlier reviews and proximity. Pending comments are excluded. A missing or invalid publication time makes the analysis partial. Earlier history can establish opportunities and overlap even when it predates the window. Equal timestamps cannot establish precedence.

Missing identities make the report partial. A review with a known submission time can affect timing or approval only for threads published later. An opener with an unknown author can affect overlap only when its available time, path and line allow a match.

Count a teammate thread when its author differs from both the login and the PR author. Its timing uses covering reviews submitted strictly before publication, in this order.

1. `before-first-review` requires a complete history with no such review.
2. `at-reviewed-head` requires proof that the opener's original commit equals or precedes at least one earlier reviewed head.
3. `newer-commit` requires complete review history and proof that every earlier head strictly precedes the opener's original commit.
4. `commit-unknown` records the remaining threads, including divergent and unplaced commits.

Follow direct parent edges returned with commits, reviews, openers and blame. Equality and a returned path prove ancestry even with another incomplete parent branch. A fully known walk to every root can disprove ancestry. A proven strict reverse path also disproves it. Missing endpoints, parent lists and unexpanded boundaries leave the relationship unknown unless a proof applies. Cycles and contradictory commit data make the report partial.

Own PRs list every teammate thread. Reviewed PRs list at-reviewed-head and commit-unknown rows. Each thread gives its author, class and whether GitHub typed the author as a Bot. `afterApproval` uses earlier retained approvals, including an approval recovered from its dismissal event. It is false on complete evidence of absence and null when necessary history is missing. For any listed row, `overlap` means an earlier published login-authored opener on the same path had a display line within 15 inclusive. A proven match is true. A complete comparable scan with no match is false. A missing row line or incomplete necessary comparison yields null with a reason.

Each PR's `threads` array holds its listed teammate threads. The fields are `id`, `url`, `publishedAt`, `path`, `line`, `author`, `bot`, `class`, `afterApproval`, `overlap` and `overlapReason`.

## Later-round findings

A round is a distinct non-null covering head, in order of first submission. Repeated submissions at one head share a round. Use the publishing review ID to assign the opener's round. Missing reviews, associations or heads that prevent a reliable assignment make the PR partial. Only the login's findings in round two or later on reviewed PRs enter the denominator.

Blame the inclusive range containing a RIGHT-side original line at its original commit and path. LEFT-side, file-level, missing and unmatched anchors yield `blame-unavailable` with a reason. For a usable blamed commit B, apply these tests in order.

1. `before-round-1` requires complete PR commit membership, B outside that set, and a strict path from the first head back to B.
2. `present-at-round-1` requires B equal to or an ancestor of the first head, including a head outside the current PR's commits.
3. `present-at-earlier-round` requires a proven path from an earlier round's head back to B.
4. `new-code` requires a proven negative ancestry result for B against every earlier head.
5. With complete PR membership, B outside the set and no exact result, B's commit date strictly before the first round's first submission yields `approximate-before-round-1`. A date at or after the latest earlier round's first submission yields `approximate-new-code`. Test the former first.
6. Otherwise use `blame-unavailable` with a reason, including an unproved date between earlier rounds. A failed request or malformed required response also makes the report partial.

Count every established later-round finding once. The PR's `findings` array lists every class except exact new-code. Each row contains `id`, `url`, `publishedAt`, `path`, `line`, `round`, `class`, `reason`, `severity`, `preExisting`, `overlap` and `overlapReason`. The reason explains an unavailable blame class and is null for other classes. The leading marker sets severity to `critical`, `major`, `minor` or `fyi` ([Finding markers](../workflow/user-facing-messages.md#markers)). Comments without a recognized marker have severity `unmarked`. The optional `(Pre-existing)` label sets `preExisting` only where it opens the text after any marker ([GitHub PR review comments](../workflow/user-facing-messages.md#surface-adapters)).

## Totals

Each item in `repositories` contains `repository` (owner/name) and `totals`. The global `totals` has the same fields. `threads.reviewed` and `threads.own` each count all four timing classes by name. `atReviewedHead` counts reviewed PR threads at a reviewed head. `afterApproval` counts the subset with a proven earlier approval. `ownThreads` sums all four own-PR timing classes. Global counts sum repository counts, including count-only rows.

The seven counts in `blame` sum to `laterRoundFindings`. `oldLineFindings` sums before-round-1, present-at-round-1 and present-at-earlier-round. Only approximate-before-round-1 contributes to `approximateOldLineFindings`. Each flag describes its row and leaves counts unchanged.
