# Delta Reviews

A delta review keeps the object of a full branch review: kind `branch` at the PR's current head and merge-base. Only the reviewer's reading narrows, to the commits after a previous reviewed head (`./reviewer-contract.md` § *Launch packet*). Risk and CI stay at whole-PR scope at the current head.

## Reviewed line

A delta review's `Reviewed` line (`../../skills/review-code/SKILL.md` § *Output*) names `delta from <prev-head>` after the merge-base:

- `Reviewed branch at <head-sha> (merge-base <merge-base-sha>) delta from <prev-head> by <model>`.
- On the PR form: `Reviewed branch at <head-sha> (merge-base <merge-base-sha>) delta from <prev-head> in <host>/<owner>/<repo>#<n> by <model>`.

A run that announced `full review (<reason>)` prints its line without `delta from`. Consumers read the kind, head, merge-base, PR reference, and model as on a full review's line.

## Coverage forms

The `Coverage:` line of a published review (`../../skills/publish-pr-review/SKILL.md` step 3) takes one of three forms:

- `PR changes; base <merge-base>; head <reviewed-head>`: a full review, from a `branch` Reviewed line without `delta from`.
- `PR changes since <prev-head>; base <merge-base>; head <reviewed-head>`: a delta review, from a `branch` Reviewed line naming `delta from <prev-head>`.
- `commit range; base <merge-base>; head <reviewed-head>`: a range review.

`reviewKind` in `scripts/review-misses.ts` mirrors these three forms. Update it when a Coverage form changes.

## Coverage chain

A link is a review on the PR by the authenticated login, with non-null `submittedAt`, whose `Coverage:` line takes the full or the delta form. A range review is never a link, and neither is a review without a `Coverage:` line. A review whose metadata block (`../../skills/publish-pr-review/SKILL.md` step 3) carries an `Unsettled:` line is never a link either. A dismissed review (`state` `DISMISSED`) counts as a link.

A chain is one full link followed by zero or more delta links. The link before a delta link is a link whose head is that delta's `<prev-head>`. A link's chain is intact when every condition below holds:

- Following each delta link to the link before it reaches a full link. Where several links share that head, one intact chain among them suffices.
- Every link names `base <current merge-base>`.
- Every link's head is a commit in the checkout: `git cat-file -e <sha>^{commit}` succeeds.
- Each link's head is an ancestor of the next link's head, and the newest link's head is an ancestor of the current head. Check each pair with `git merge-base --is-ancestor <earlier> <later>`.

## Resolving the previous head

Walk the authenticated login's links on the PR newest first by `submittedAt`. Skip each link whose head is the current head. Take the first link whose head is a strict ancestor of the current head, whose `base` is the current merge-base, and whose chain is intact. Its head is `<prev-head>`, and the run is a delta from it. A rerun at an unchanged head repeats the delta the last review read.

The resolution reads the PR's `reviews`, the authenticated login on the PR's host, and the current head and merge-base. Run its Git checks at the effective root.

## Full-review reasons

The run is a full review when a read fails, the walk takes no link, or another login reported a defect outside the delta. Check the reasons below in order and name the first that applies:

- `no open PR`: the object has no open PR context. This covers no PR for the branch, a non-OPEN PR, missing `gh`, and a repository with no GitHub remote.
- `read failed (PR: <error>)`: the PR read failed with another `gh` error, such as auth or network.
- `PR base from fallback (<ref | local heuristics>)`: the base fetch failed, so the base came from a fallback ref or local heuristics.
- `read failed (login: <error>)`: the authenticated-login read failed.
- `read failed (reviews: <error>)`: the PR read returned no `reviews` list.
- `no earlier review`: the login has no link at a head other than the current head.

Otherwise, check the newest link not at the current head and its chain in this order, and name the first failure:

- `merge-base changed (<link-base> -> <merge-base>)`: a link in that chain names another base.
- `<sha> missing from checkout`: a link head in that chain is not a commit in the checkout.
- `<earlier> is not an ancestor of <later>`: a link head is not an ancestor of the next head or of the current head.
- `chain does not reach a full review`: following the chain back finds no full link.

After the walk takes a link, the threads read under § *Earlier findings* can still make the run full:

- `read failed (review threads: <reason>)`: that read failed.
- `finding outside the delta (<file:line | review by <login>>)`: § *Outside reports* **Reach** makes the run full. Name the first such report, because **Summary** lists them all.

On the PR form and under `review-pr-loop` context, a missing, non-OPEN, or unreadable PR and a failed base fetch stop the review instead (`../../skills/review-code/SKILL.md` § *Setup*).

## Outside reports

Another login can report a serious defect that earlier reviews missed. The report counts until a review by the authenticated login has checked it and given its outcome. So every review of an open PR, full or delta, checks each report that counts. § *Earlier findings* **Read** fetches the threads and review bodies. When that read or the login read fails, say in **Summary** that outside reports went unchecked.

- **Set.** Take each unresolved thread whose first comment another login wrote, and each defect that a review body of theirs reports. Drop a report its reporter withdrew, in the thread or by a later review that approves or supersedes it. A reply from anyone else withdraws nothing. Leave out general PR comments. They carry no anchor, commit or resolved state, so a handled one looks the same as an open one.
- **Checked.** Drop a report submitted before the login's newest link at the current head or an ancestor of it, because that review checked the report. A review that posts nothing leaves no link, so its reports still count in the next run. Under `review-pr-loop`, also drop each report that an earlier pass of the run checked and did not keep as a finding. Date a thread by the `submittedAt` of the review its first comment's `reviewId` names, because `createdAt` is when a pending comment was drafted. Use `createdAt` only without that review. A link records only when its review was posted. So a report submitted while that review ran, or missed because its reads failed, is dropped unseen.
- **Severity.** Keep a defect that would be Critical or Major if true. Take its severity from a recognized marker (`../engineering/review.md` § *Finding markers*), otherwise judge the claim's text (that file's § *Calibrate Severity*). Drop one labeled `(Pre-existing)`, or outside the PR's changed files and their blast radius, because the PR does not own it.
- **Repeat.** Check a report that repeats one of the login's earlier findings as that finding, matched as **Supersede** matches copies. Send only the finding, and never make the run full for it.
- **Reach.** A report makes a requested delta full when its code is unchanged by the delta's diff, `<prev-head>...<head-sha>`, and by every commit since the report, because the delta would not read that code. A thread's `isOutdated` shows a later change. For a review body, run `git diff <oid>...<head-sha> -- <path>` from that review's `commit.oid`. When that commit is missing from the checkout, or the report's code cannot be located, count the code as unchanged.
- **Check.** Send each report that counts in the packet's `earlier findings:` line, marked `outside report by <login>`. A full review with one to check also sends and settles the login's own findings there, because it would otherwise lose the recheck a delta makes. Apply **Verify** and **Pre-existing** to both. **Verify**'s default of still present covers only the login's findings, because no earlier review settled an outside claim. An outside report joins **Findings** as this review's own, never **Still open**, only when a return marks it still present with evidence at the head or the session confirms it there. Leave it out when an entry there already makes its claim. Give each report's outcome in **Summary**, including one dropped as pre-existing or left unsettled.

## Earlier findings

A delta review carries forward the authenticated login's earlier Critical/Major findings on the PR, whichever review posted them. So does a full review with an outside report to check (§ *Outside reports*).

- **Read.** Fetch review threads with `node <kit-root>/scripts/pr-comments.ts <PR-URL>`, reading its JSON per `../scripts/pr-comments.md`. Take review bodies from the PR's `reviews`. Missing tools, a failed read, `paginationComplete: false`, or incomplete thread comments count as a failed threads read.
- **Set.** Take each thread whose first comment the login wrote and each entry in a body of the login's reviews. Keep those that open with the GitHub marker for Critical or Major (`../engineering/review.md` § *Finding markers*). Drop entries labeled `(Pre-existing)` after the marker. Drop CI entries, whose locator is a check name rather than a `file:line` or tracked path.
- **Supersede.** When a later review of the login's posted the same finding again, the earlier copy is superseded. Match copies as `../../skills/review-pr-loop/SKILL.md` § *The pass* step 5 **Dedupe** matches entries. Send only the latest copy, so the run lists each finding once.
- **Send.** On each of these passes, send every finding left after **Supersede** to the reviewer in the packet's `earlier findings:` line. Send each one whether or not its thread is resolved or its anchored lines changed.
- **Verify.** The reviewer returns each sent finding as fixed, still present, or not a defect. The session checks each `not a defect` mark against the head, for example with `git show <head-sha>:<path>` at the cited lines. For a finding that cites the base tip's changes, the check also reads `git diff <merge-base> <base-tip>` (`./reviewer-contract.md` § *Launch packet*). It judges the cited lines at the head with those changes applied. A mark passes only when that evidence shows the finding's claim never held. Drop a sent finding only when every standing return marks it fixed or with a passing `not a defect`, a single reviewer included. Every other sent finding counts as still present, including one a return omits or marks any other way.
- **Pre-existing.** Drop a finding still present when `../engineering/review.md` § *Pre-existing findings* covers it at the current merge-base, as **Set** drops one already labeled. The defect can reach the base branch through another change, and the PR then no longer owns it. Keep the finding when that check is unclear.
- **Place.** A finding still present whose thread has `isResolved: true` re-enters **Findings** at its current anchor. When no return gave it a current anchor, it keeps its original anchor. List any other finding still present under the review's **Still open** and never post it again. That covers an unresolved thread and a body entry, which has no thread. When the review raised the same defect itself, matched as **Supersede** matches copies, keep only the earlier finding. If the new entry's severity is higher and it is not labeled `Pre-existing`, keep only that entry. Final verdicts come later, so restore the earlier finding if that entry is then withdrawn or ends below its severity.
- **Approval.** Both groups count as standing findings under `../engineering/review.md` § *Approval Bar* until withdrawn.

## Verifier batches

A verify composite under a resolved delta (`../../skills/review-code-triage-verify/SKILL.md` § *Phase 3 — Verify*) gives each batch one diff:

- A whole-object finding takes the whole object's diff, `<merge-base>...<head-sha>`. Four kinds are whole-object findings:
  - A re-entered finding: an earlier finding that § *Earlier findings* **Place** returns to **Findings**, one still present whose thread is resolved.
  - An outside report that § *Outside reports* **Check** adds to **Findings**.
  - A PR-form CI finding from **Read the PR's checks** (`../../skills/review-code/SKILL.md` § *Review pass*).
  - A base-tip finding: a defect that the base tip's changes since the merge-base expose (`./reviewer-contract.md` § *Launch packet*, the `delta:` rule). Identify it by its citation of the base tip's changes.
- A delta finding takes the delta's diff, `<prev-head>...<head-sha>`. Delta findings are every other finding from the reviewers and the `-x` probes.

Keep whole-object and delta findings in separate batches, splitting a concern zone that holds both. **Still open** entries take no batch and no verdict.
