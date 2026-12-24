---
name: review-code
description: "Use when asked to review or give feedback on code: a PR or branch diff, a commit range, or files at one commit. May run project checks and minimal reproductions in scratch."
argument-hint: '[scope, or an open PR as #<n> or its URL; defaults to the current branch against its base] [-n N (independent passes, per slice when sliced, default 1)] [-x [N] (cross-vendor second reviews, default 1)] [-i (delta: only commits after your last published review)]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. This is an engineering skill: also read `./references/engineering/rules.md` and apply it on top of the core.

Review the object Setup resolves (the current branch's diff against its base with no argument, or the commit range, path set, or open PR the invocation names) for correctness, unintended impact, and adherence to project patterns.

## Flags

- `-n N`: request N independent passes. Each pass assigns one reviewer to the entire unsliced object or one reviewer to each slice. Pool their returns into one findings list before assigning verdicts. Default 1, no ceiling. N is a positive whole integer; anything else stops the review with a question, and a count that reads as a stray digit is confirmed before launching. Only reviewer 1 runs the project's verification scripts, and none does on the PR form or a fork PR; every reviewer fetches only the links its packet allows (`./references/workflow/reviewer-contract.md` § *Posture*).
  For a sliced review or `-n N` above 1, apply `./references/workflow/reviewer-fleet.md` at launch, intake, pooling, and Output. <!-- cold -->
- `-x [N]`: cross-check. Launch N independent cold reviews of the same object on the cross-vendor engine and merge them before findings are finalized (`./references/workflow/probe-cross-check.md`; shape `./references/workflow/probe-shape-cold-review.md`; contract `./references/workflow/agent-fanout.md`; engine `./references/workflow/probe-engines-cross-vendor.md`). Off by default. `-x` without a count launches one, and N has no ceiling. A token directly after `-x` made only of decimal digits can be its count. Any other token, including `#<n>` or a PR URL, is not a count and goes on to object resolution. Before taking a digits token as the count, try it as a commit (`git rev-parse --verify <token>^{commit}`) and as a tracked path (`git ls-files --error-unmatch -- <token>`). When either succeeds, stop and ask whether the token is the count or the object; otherwise take it as the count. N is a positive whole integer; a count of zero stops the review with a question before anything launches, and a count that reads as a stray digit is confirmed before launching. The probes are read-only; their outcome is recorded on the `Cross-check:` line. <!-- cold -->
- `-i`: delta review. The reviewer reads only the commits after the head of your latest published review whose coverage chain is intact (`./references/workflow/review-delta.md`). The object, its identity, and its PR context stay whole. Off by default. Only the no-argument branch and the PR form take it. When that file's § *Full-review reasons* gives a reason, the run is a full review naming it.

## References

Read `./references/engineering/review.md` before working; its lenses apply to every review. A delegated reviewer reads its own installed copy and the per-surface checklists beside it.

## Setup

Preserve the caller's branch, index, and working tree. Use a separate worktree or clone when the review needs another checkout. Git writes include the PR form's `refs/pull/<n>/head` fetch (`FETCH_HEAD` only), the base fetch under `./references/workflow/pr-lookup.md` § *The PR base*, and the PR form's worktree add and remove. User-invoked and model-invoked runs both make these writes.

`review-pr-loop` may supply a selected PR number, host, repository, expected head and base branch for a no-argument branch review. Use that number for both branch-context reads, with every `gh` call scoped to the supplied host and repository. Require each read to return `OPEN` at the expected head with the exact supplied `baseRefName`. A head mismatch reports only `Review stopped: head moved (<expected-head> -> <live-head>)`; lookup failure, another state, or another identity stops without falling back to branch discovery.

With supplied loop context, apply `../review-pr-loop/SKILL.md` § *Review head checks* throughout this skill, including cancellation and late-return handling. <!-- cold -->

**Resolve the object.** Consume flags, `-n`'s value, and `-x`'s count before reading the object. Take `-x`'s count only after § *Flags* finds that its token names no commit or tracked path. `--` terminates the object's own tokens, so `-- <path>… -n 3` names one path set and a count. With no argument the object is the current branch's diff against its base: run **Determine base branch** and take `<base>...HEAD`.

With an argument, select the form before applying it. Before any `--`, a bare `#<n>` token or a PR URL `https://<host>/<owner>/<repo>/pull/<n>` selects the PR form, `<n>` being decimal digits. A tracked path spelled like `#<n>` goes after `--`. The PR token must be the object's only bare token; another bare token beside it stops with a question.

A bare positional token naming a directory the recognition set in `./references/workflow/task-layout.md` § *One task, one flat folder* claims is task context.

Compare its `result.md` `**Pointers:**` branch with `git branch --show-current` from the session's own checkout. A project-local folder also requires equal `git rev-parse --path-format=absolute --git-common-dir` output at that checkout and the folder. Externally stored folders use the session repository.

When the recorded branch equals the nonempty current branch in that repository, select the no-argument branch object. Immediately run **Determine base branch** and announce `reviewing <branch> vs <base> (from task folder <slug>)` in chat. Then continue Setup's remaining identity and context work with that object's branch kind, base, and PR context.

Otherwise, stop and ask which work the folder tracks (a branch, a range, or a PR), offering the branch its `result.md` `**Pointers:**` line records (repository per `./references/workflow/task-delivery.md` § *Branch and worktree creation* → **Which repository**) and naming `/review-task` alongside; with no recorded branch, ask with no default.

Probe what remains bare both ways: as pathspecs (`git ls-files --error-unmatch -- <tokens>`), and as a rev or range by splitting the token on `...` or `..` and running `git rev-parse --verify <endpoint>^{commit}` on each side. A token that resolves both ways stops and asks. Everything after a `--` is a path set, and no other probe runs. Only once a form is selected does its own failure stop the review; an argument no form claims stops with a question.

The selected form is one of:

- **A path set:** arguments naming tracked paths under the repository root, and everything after a `--`. The object is the tracked files the index lists under those paths, from `git ls-files --error-unmatch -- <paths>`. Setup compares the index against the head commit with `git diff --cached --name-status --no-renames HEAD -- <paths>`: a staged addition (`A`) has no content at the head SHA, so record it under **Divergence** as staged-only and settle a Critical or Major finding there by the verify route `./references/workflow/agent-fanout.md` fixes; a `git rm --cached` path (`D`) is recorded under **Divergence** as dropped from the index though in the head commit; a staged edit (`M`) reads from the head SHA like any other path. An unmerged path counts once per stage in the digest. Exit 1 stops the review before anything is launched, naming every pathspec that matched nothing; any other non-zero exit is reported as the git error it is. <!-- cold -->
- **A range:** `<a>..<b>` or `<a>...<b>`, or a single rev standing for `<rev>..HEAD`, a rev being whatever `git rev-parse --verify <rev>^{commit}` accepts. Either range form reviews the diff from `merge-base(a, b)` to `b`, so echo the resolved object back before reviewing (`reviewing <merge-base>...<b>`). The single-rev form names a base by hand, but the kind is `range`, which `/publish-pr-review` posts as `COMMENT`; a review meant to approve the branch runs with no argument. **Resolve `b` to a SHA here, once** (`git rev-parse --verify <b>^{commit}`) and use that SHA everywhere `b` is recorded or compared. That merge-base is the base, so **Determine base branch** does not run.
- **A PR:** `#<n>` or `https://<host>/<owner>/<repo>/pull/<n>`, naming an open PR of the checkout's repository. The object is the PR's head commit against its merge-base with the PR's base branch, reviewed in a detached worktree that **Resolve the PR** adds.

With `-i`, a selected range or path set refuses the flag. Render `-i refused: <range | path set>; delta needs the branch or PR form` in Output's **Delta refused** slot. Then review the object in full.

**Resolve the PR** (PR form only). These commands run in the caller's checkout:

- Find the repository `<host>/<owner>/<repo>`. A URL names it. For `#<n>`, first run the read and state check below under gh's default repository, then take it from the returned `url`.
- Set `GH_HOST=<host>` and `GH_REPO=<host>/<owner>/<repo>` for every later `gh` call in the run.
- Select the PR remote: the checkout's remote whose URL normalizes to that `<host>/<owner>/<repo>` under `./references/workflow/pr-lookup.md` § *The PR base*. With none, stop naming the repository and the `git remote -v` output. A URL reaches this stop before any `gh` call.
- Read the PR with `gh pr view <n> --json number,title,body,url,state,comments,reviews,headRefOid,headRefName,baseRefName,isCrossRepository`, unless the first step already read it.
- Stop before any fetch when the read finds no PR, finds a `state` other than `OPEN`, or fails with another `gh` error, such as auth or network. Report `Review stopped: PR #<n> not found`, `Review stopped: PR #<n> is <state>`, or `Review stopped: PR #<n> read failed (<error>)`.
- Fetch the head with `git fetch --porcelain --refmap= --no-tags <pr-remote> refs/pull/<n>/head` under `./references/workflow/pr-checkout.md` § *Hook-free checkout*. That ref reaches same-repository and fork heads alike. A failed fetch stops the review with `Review stopped: head fetch failed (<pr-remote>: <error>)`, naming Git's error. Where the fetch's third output field differs from `headRefOid`, stop with `Review stopped: head moved (<read-head> -> <fetched-head>)`.
- Retain the nonempty `baseRefName` from the Setup PR read as the reviewed base branch. Stop if missing. Resolve the base SHA per `./references/workflow/pr-lookup.md` § *The PR base* with the PR remote selected above, taking its outcome.
- Create the worktree's directory with `mktemp -d <scratch>/review-pr-<n>-<short-head>.XXXXXX`, `<scratch>` being the shared scratch root (`./references/workflow/agent-scratch.md` § *Assignment*), and use the path it prints as `<path>`. Add the worktree with `git worktree add --no-checkout --detach <path> <headRefOid>`, then populate it with `git -C <path> reset --hard --no-recurse-submodules`. Apply `./references/workflow/pr-checkout.md` § *Hook-free checkout* to both commands. The populate step also passes `-c core.symlinks=false`, so committed symlinks check out as plain files holding their target path. Once that add succeeds, remove the worktree from the caller's checkout with `git worktree remove --force <path>` when the run ends, including on a later stop or failure. Before that removal, handle each launched `-x` probe through its own background command: collect it if it has finished, or stop it if it still runs there (`./references/workflow/delegated-waiting.md` §§ *Per-host primitives* and *Shell commands*). A failed populate step is such a failure and stops the review. When the add fails or the host refuses it, remove nothing and stop with `Review stopped: worktree add failed (<error>)`, giving Git's or the host's exact message. Never review in the caller's checkout instead, because nothing pins its tree and index to the PR head. A composite caller removes that added worktree after its own last phase instead.

The object is kind `branch` at head `headRefOid`, with base `<base-sha>` and merge-base `git merge-base <base-sha> <headRefOid>`. **Determine base branch** does not run for this form. Announce `reviewing PR #<n>: <headRefName> vs <baseRefName>` in chat.

The effective root is the tree the object lives on, the added worktree on the PR form. Run Setup's Git commands there except **Resolve the PR**. Run that step and both base resolutions for **Read the PR's checks** in the caller's checkout. Every other PR-form session read of the reviewed object after Setup runs at the effective root or uses `git show <head-sha>:<path>`. This includes settle spot-checks, the inline fallback, and composite phases that cite this skill, including verify re-checks. On the PR form and with supplied `review-pr-loop` context, every Git command and file-tool read or search at the effective root follows `./references/workflow/pr-checkout.md` § *PR checkout*. The no-argument, range, and PR objects make a `pr`-kind packet; a path set makes a `paths`-kind one.

**Determine base branch** (for the no-argument object): with supplied loop context, read `gh pr view <number> --json state,baseRefName,headRefOid` and apply the supplied-context guards above; the context names `<host>/<owner>/<repo>`. Otherwise, read the current branch's PR with `gh pr view --json state,baseRefName,url`, taking it only when `state` is `OPEN`; its `url` names `<host>/<owner>/<repo>`. With either open PR, resolve the base SHA per `./references/workflow/pr-lookup.md` § *The PR base*, taking its outcome. Use that SHA as the base; `/publish-pr-review` resolves the same base when it re-checks. On that section's fallback, follow its declared-ref order before using local heuristics. With no open PR, or when neither fallback ref resolves, use the local heuristics in `./references/workflow/pr-lookup.md` § *Local base*. Announce any PR base fallback in chat as `reviewing <branch> vs <base> (PR base <baseRefName> unresolved: <reason>; possibly stale)`, naming the base used and why.

For local branch reviews outside the loop, retain the open PR's nonempty `baseRefName` only if its declared ref supplied the base. Leave it unset for local heuristics. Never take it from a later lookup.

**Resolve the review object's identity:** record the **kind** (`branch`, `range`, or `paths`), the reviewed head commit (`git rev-parse HEAD`, or the SHA `b` resolved to), and its merge-base with the base. A path set has no merge-base: its identity is the head SHA and the digest `git ls-files --full-name --error-unmatch -- <paths> | LC_ALL=C sort | git hash-object --stdin`, computed at the effective root keeping `LC_ALL=C` and `--full-name` (`./references/workflow/reviewer-contract.md` § *Launch packet*).

**Launch the cross-vendor probes** (only with `-x`): start N background probes per `./references/workflow/probe-cross-check.md`, N being `-x`'s count. Each is a cold second review of that same object at the effective root, demanding findings with severity and `file:line` evidence. Start each as its own background command per `./references/workflow/probe-engines-cross-vendor.md`. On the PR form, each probe's prompt carries the PR checkout line from `./references/workflow/probe-shape-cold-review.md`. Launch the probes before the review pass, continue while they run, and merge them in the Settle. On the PR form and a path set, launch them as soon as the object is resolved. On the PR form, that follows the fork-status read in **Resolve the PR**. On the no-argument object and a range, launch them once **Gather context** below finishes its PR lookups and fork-status reads. With `-i`, launch them only once **Resolve the delta base** below finishes. Under a resolved delta, each probe's prompt names the diff `<prev-head>...<head-sha>` in place of the object's diff. <!-- cold -->

Give each probe its own assigned scratch directory (`./references/workflow/agent-scratch.md` § *Assignment*). Before the first probe starts, announce the launch as one progress line: `🔵 In progress: cross-check (<engine> ×<N>) on <object>`, without ` ×<N>` when N is 1. Launch no probe when a Setup PR lookup returns a PR reading `isCrossRepository` true in any state (`./references/engineering/review.md` § *Verification Scripts*), and record the outcome as `Cross-check: skipped (fork PR)`.

**Gather context:**

- Read the object's own commit messages (`merge-base(a, b)..b` on a range).
- On the no-argument object, and on a range whose `b` is the current branch's HEAD, check for an open PR with `gh pr view --json number,title,body,state,url,comments,reviews,baseRefName,headRefOid,isCrossRepository`, taking the result as PR context only when `state` is `OPEN`. The fork rules for scripts, reproductions, instruction files and `-x` read `isCrossRepository` from a result in any state. It runs on no other range. With supplied loop context, target its number and apply the supplied-context guards above. Without that context, missing `gh` or a non-GitHub remote skips the lookup, and a repository with no remote completes it with no PR. When `gh pr view` reports no pull request for the branch, read fork status at the reviewed head per `./references/workflow/pr-lookup.md` § *Fork status at a head SHA*. That read supplies no PR context.
- On the PR form, use the read from **Resolve the PR** as PR context. That step stops the review unless the PR is `OPEN`.
- On the PR form, the PR's checks replace the project's verification scripts on both passes. The session reads them after the review, under **Read the PR's checks** below.
- On a range with any other `b`, find the PR whose head is that SHA per `./references/workflow/pr-lookup.md`, naming `isCrossRepository` among its fields; this skill is its **no-stop consumer**: no match, no `gh`, or no remote means no PR context. Then read fork status at that SHA per `./references/workflow/pr-lookup.md` § *Fork status at a head SHA*. That read supplies no PR context.
- If a PR exists: read its title, description, and review threads, and extract every URL from them. Sort each URL once here, so no reviewer resolves it again:
  - Drop links that carry no review context: bot-posted preview addresses, tool attribution links, and links to this kit's own skill files that a posted review adds.
  - Resolve a tracker ticket once, through the session's connector for that tracker or the session task's `ticket.md`. Keep its text for the packet, because a reviewer has no connector. Mark a ticket the session cannot read `no fetch`.
  - Resolve each linked pull request other than the reviewed one once. Read `gh pr view <url> --json state,headRefOid` and save `gh pr diff <url>` to one file in session scratch. Keep `counterpart: <owner>/<repo>#<n> <state> head <sha> diff <absolute path>` for the packet, so every reviewer judges the same version. On a failed read, keep the link as a plain GitHub URL.
  - Leave every other GitHub URL unmarked, since a reviewer reads it through `gh`.
  - Mark each remaining URL `fetch` only when it is a public page that needs no sign-in. Mark every other one `no fetch`, including internal hosts and any host the session cannot place.

  The sorted URLs travel to the reviewer. The session fetches the allowed ones itself only on the inline fallback.
- With no PR, proceed on the commits and the user's context. A path set has neither: its context is whatever the user gave.

**Read earlier findings** (only with an open PR, on the no-argument and PR forms). Read the authenticated login with `gh api user --jq .login`, scoped with `GH_HOST=<host>` from the PR's URL. Read the review threads per `./references/workflow/review-delta.md` § *Earlier findings*, with `<kit-root>` per `./references/workflow/task-store.md` § *Resolving `<kit-root>`*, asking for a path only under `-i`. Take the PR's `reviews` from the PR read this Setup already made. Before the launch, build the packet's `earlier findings:` list per `./references/workflow/review-delta.md` §§ *Outside reports* and *Earlier findings*.

**Resolve the delta base** (only with `-i`, on the no-argument and PR forms). Resolve `<prev-head>` from those reads per `./references/workflow/review-delta.md` § *Resolving the previous head*. When that file's § *Full-review reasons* gives no reason, announce `delta from <prev-head>` in chat. Otherwise announce `full review (<reason>)`, and review as without `-i`.

**Size the diff.** Only for a full delegated `pr` object, including a requested delta that fell back to full review, check the rename-aware shortstat between the merge-base and reviewed head at the effective root.

Above 3,000 raw additions plus deletions, apply `./references/workflow/review-slices.md` to decide whether to slice and build any assignments. Finish its coverage check before launching any slice reviewer. <!-- cold -->

## Review pass

**Launch.** Unless the user explicitly asked for an in-session pass (**Inline fallback**), launch the native `reviewer` adapter under `./references/workflow/reviewer-session.md` § *The launch*. For a sliced review, prepare all S × N packets before dispatch, numbering reviewers under `./references/workflow/reviewer-contract.md` § *Launch packet*. Apply **Wait** across all dispatched reviewers until the last returns or fails. The session puts in each packet:

- the review object named concretely (`<base>...HEAD`, `<merge-base>...<b>` with the SHA `b` resolved to, or the path set at the head SHA), never pasted diff or file text, with the identity Setup resolved
- the absolute effective working root
- one scratch directory per reviewer under `./references/workflow/agent-scratch.md` § *Assignment*: an absolute path, or `none (<reason>)` when creation fails
- the silence-watch command `node <kit-root>/scripts/silence-watch.ts` with an absolute kit root, or `none (<reason>)` when none resolves.
  Supply it under `./references/workflow/delegated-waiting.md` § *Manual watch*.
- the kind, `pr` or `paths`
- the line `base tip: <sha>` in every reviewer's packet on a `pr` object, naming the base SHA Setup resolved, or on a range the SHA `a` resolved to (`./references/workflow/reviewer-contract.md` § *Launch packet*)
- in every reviewer's packet, the line `earlier findings: <list | none>` once **Read earlier findings** has built it, and the line `delta: <prev-head>..<head-sha>` under a resolved delta (`./references/workflow/reviewer-contract.md` § *Launch packet*)
- only on a sliced review, the four lines from `./references/workflow/reviewer-contract.md` § *Launch packet*: `slice: <s>/<S> — <name>`, `slice files: <normalized assignment paths, retaining rename endpoints for reads>`, `slice pass: <p>/<N>`, and `change map: <all slice IDs, names, files and counted per-file lines>`. Send the same whole change map to every reviewer.
- the PR context Setup gathered, with its sorted URLs, any tracker text and each `counterpart:` line, or an explicit `none`
- the line `reproduction: verify route only — fork PR` in every reviewer's packet when a Setup PR lookup returns a PR reading `isCrossRepository` true in any state (`./references/engineering/review.md` § *Verification Scripts*)
- the line `instruction files: merge-base only — fork PR` in every reviewer's packet when a Setup PR lookup returns a PR reading `isCrossRepository` true in any state (`./references/workflow/reviewer-contract.md` § *Posture*)
- the line `git commands: PR checkout rule` in every reviewer's packet on the PR form and with supplied `review-pr-loop` context (`./references/workflow/pr-checkout.md` § *PR checkout*)
- the line `git reads: stored objects only — PR-form review worktree` in every reviewer's packet on the PR form only (`./references/workflow/pr-checkout.md` § *PR checkout*)
- the absolute paths of `references/engineering/review.md`, the checklist directory beside it, `references/engineering/rules.md`, and `CORE_RULES.md` under the install root (`./references/workflow/reviewer-session.md` § *Adapter defaults*)
- the user's own context and constraints, verbatim, or `none`
- this skill's § *Review Focus*, verbatim
- the instruction that the reviewer builds its own change map for its assigned slice or the unsliced object and searches blast radius across the tree. Assign verification scripts over the whole review object to reviewer 1 only. Give all others the skip line from `./references/workflow/reviewer-contract.md` § *Launch packet*. On the PR form, every reviewer's packet carries `verification scripts: skip — the session reads the PR's checks` in place of the scripts instruction. Off the PR form, when a Setup PR lookup returns a PR reading `isCrossRepository` true in any state, every reviewer's packet carries `verification scripts: skip — fork PR` instead. A caller that substitutes its own evidence keeps its own skip line.

A packet with a missing or ambiguous item is completed by reading or asking, never launched short. Announce the launch as one progress line, `🔵 In progress: reviewer (<model>[, <effort>]) on <object>`, resolving `<model>` and optional `, <effort>` from the installed adapter (`./references/workflow/reviewer-session.md` § *Adapter defaults*). For an unsliced review with `-n N` above 1 that line names `reviewer ×N`. For a sliced review use `🔵 In progress: reviewer ×<count> (<model>[, <effort>]) on <object> in <S> slices`, where count is S × N.

**Wait.** While the reviewer is in flight the session runs no command against the tree: no diff reads, no scripts, no scratch runs. The loop's supplied PR context permits its remote head checks during this wait. Wait per `./references/workflow/delegated-waiting.md` § *How to wait*, reporting where each launch stands at each check-in as one progress line per launch; under `-n N` that holds until the last of the N is in. The `-x` probes are read-only and may overlap the wait.

**Settle.** The return is evidence, not a verdict; this skill assigns the verdicts per `./references/workflow/reviewer-session.md` § *The settle*. First classify an explicit safety signal under that file's § *Safety blocks*; it takes the **Blocked output** below, not an inline retry. Then the two intake checks, in order: the `Identity` echo against the identity Setup resolved, any delta base included (a mismatch means the reviewer resolved a different object: stop and report, settle nothing, launch nothing), then every return heading present, under that section's `Earlier findings` exception (a malformed return takes the inline fallback with reason `reviewer failed`). After intake and any pooling, settle any `earlier findings:` list the packet carried per `./references/workflow/review-delta.md` §§ *Outside reports* and *Earlier findings*. Each one still present joins the findings the pass holds. Then take **Read the PR's checks** on the PR form, then **Assess risk** and **Prepare finding wording** below. Then adopt, spot-check, and assign the final verdicts as that section orders; `Summary` and `Improvements` pass through uncited.
With `-x`, pool the completed probes among themselves, then merge the pooled set once (`./references/workflow/agent-fanout.md` § *Merge contract*). Render the `Cross-check:` line per `./references/workflow/probe-cross-check.md`, naming each probe that did not complete with its reason. <!-- cold -->

**Read the PR's checks** (PR form only). The session reads them per `./references/engineering/review.md` § *Verification Scripts*. It reads them after intake and any pooling on a delegated pass, and after **Review Focus** on the inline pass.

Immediately before and after the checks read, run `gh pr view <n> --json state,headRefOid,baseRefName`. Require both reads to return `OPEN` at the reviewed head with Setup's exact `baseRefName`. Before the first PR read and after the second, resolve that branch against the reviewed head from the caller's checkout per `./references/workflow/pr-lookup.md` § *The PR base*. Require both fresh merge-bases to match Setup's recorded merge-base.

Treat a missing or changed base branch or merge-base as a failed PR read. If any guard or the checks read fails, discard the checks and continue with Setup's identity and CI unknown. Otherwise add the Major findings that section makes and settle them like any other.

**Assess risk.** Apply `./references/engineering/review.md` § *Risk* once to the whole object, including earlier commits and all slices. Retain **Evidence** for Output and any caller, even with no findings.

**Prepare finding wording.** Apply `./references/engineering/review.md` § *Finding wording* before findings leave this pass. Use it on inline findings and any later script or `-x` candidate before session verification and adoption. Preparation runs even when a composite suppresses standalone settlement.

A composite driving this skill through `./references/workflow/verify-pipeline.md` § *The review phase* runs intake, pooling of the reviewers' returns and of the `-x` probes, any `earlier findings:` settlement, **Read the PR's checks** on the PR form, **Assess risk**, the `Pre-existing` label spot-check, and wording preparation, then defers adoption, anchor spot-checks, and verdicts to its verify phase; any other composite runs the settle in full. The PR-form check findings and every `earlier findings:` item still present join the set the review phase holds and forwards to triage. The `-x` probes' novel candidates reach the verify phase pooled, one per distinct claim. <!-- cold -->

**Blocked output.** When `./references/workflow/reviewer-session.md` § *Safety blocks* makes the primary review terminally blocked, use the line for the review's shape:

- On a sliced review, use `./references/workflow/review-slices.md` § *Review pass output*. <!-- cold -->
- On an unsliced review, use `Review pass: blocked (completed 0/<requested>; reviewer <i> safety blocked: <error>; …)`, every unavailable reviewer's reason included.

That line, and with `-x` the `Cross-check:` line (`unattached (<n> findings; primary pass blocked)` or `skipped (<reason>)`, never adopted as the pass), is the whole output: no Summary, Findings, **Reviewed** provenance, or Handoff, since an empty Findings list would be publishable as a clean review.
With `-x` above one probe, the `Cross-check:` line takes its coverage form from `./references/workflow/probe-cross-check.md`. <!-- cold -->

**Inline fallback.** Where the user explicitly asked for an in-session pass, the reviewer cannot launch, or a launched one failed (the reasons `./references/workflow/reviewer-session.md` § *Degrade rule* closes), announce which it was and run the pass in-session, recording the reason on the `Review pass:` line. Only the runner changes. On a detected fork PR (`./references/engineering/review.md` § *Verification Scripts*), the session loads AGENTS.md and CLAUDE.md only from the merge-base. It applies the `instruction files` rule in `./references/workflow/reviewer-contract.md` § *Launch packet*. Where the packet would carry a `delta:` or `earlier findings:` line, the session applies that section's rule for it itself, building the whole-object map below.
On a sliced review, a launch stopped for any reason other than `reviewer failed` first drops the slices (`./references/workflow/review-slices.md` § *Launch failure*). <!-- cold -->

Build the change map:

- Get the full diff against the merge-base. Keep every path for **Assess risk**. Skip generated hunks (lockfiles, build artifacts, snapshots) unless manually edited.
- Group changes by intent: new feature, bug fix, refactor, configuration, tests.
- For each modified export or shared component, search all usages to understand blast radius.
- If the diff exceeds ~1000 non-generated lines and is not one cohesive change, the first finding is "split this PR".
- If the diff bundles refactoring with feature work or bug fixes, flag "separate the refactor", except refactors required to enable the feature.
- On a `paths` object the map is the reviewed files grouped by concern, with the blast-radius search unchanged; the two split findings do not arise.

Read the links Setup extracted:

- Fetch the GitHub links through `gh` and the links marked `fetch` concurrently, or one native probe batching the retrieval per `./references/workflow/agent-fanout.md`, and merge what comes back into the review context. Leave links marked `no fetch` unfetched. <!-- cold -->
- Record a link that cannot be accessed under **Inaccessible context** with the URL and reason. Do not fabricate what is behind it.

Launch verification scripts per `./references/engineering/review.md` § *Verification Scripts*, always, unless the caller substitutes its own evidence, the PR form's checks stand in for them, or a Setup PR lookup returned a fork PR (`isCrossRepository` true, any state): as soon as the reviewed set is determined, start them over it and review while they run; failures and warnings land as findings before output.
`./references/workflow/agent-fanout.md` fixes the route a candidate raised there settles by. <!-- cold -->

Then apply **Review Focus** below, take **Read the PR's checks** on the PR form, then **Assess risk** and **Prepare finding wording**, and render the output.

## Review Focus

Applied by the reviewer on a delegated pass and by the session on the inline fallback.

**On a `pr` object, examine tests first.** Test diffs reveal intent and expected behavior; read them before the implementation.

**On a `paths` object, read the tests for the behavior they intend** rather than examining them first: no diff dates them. Spend the effort on the exports the rest of the project consumes, then the security surfaces, then the complexity and dead code that collect where nothing has changed in a while.

Apply the full review process from `./references/engineering/review.md`; its lenses apply to a diff and a path set alike, with § *Reviewing a path set* saying where the second reads differently.

## Output

- **Summary:** what changed, intent, and the assessment after settlement. Give each outside report's outcome (`./references/workflow/review-delta.md` § *Outside reports*). Apply `./references/engineering/review.md` § *Approval Bar* even if a reviewer recommended approval. Report only the code assessment while verification or the caller's CI is pending. For `paths`, use § *Reviewing a path set* instead.
- **Evidence:** the field from **Assess risk**.
- **Findings:** in the shape `./references/engineering/review.md` § *Findings output shape* defines, Minors included and never capped, each rendered as a finding entry with its canonical severity marker. With `-n N` above 1 each entry carries its `cited by k/N` marker.
- **Still open** (only with any): each earlier finding `./references/workflow/review-delta.md` § *Earlier findings* marks **Still open**, as a finding entry with that link.
- **Reviewed:** the provenance line `Reviewed <kind> at <head-sha> (merge-base <merge-base-sha>) by <model>`, `<kind>` being `branch` or `range`; on the PR form `Reviewed branch at <head-sha> (merge-base <merge-base-sha>) in <host>/<owner>/<repo>#<n> by <model>`, naming the repository **Resolve the PR** found and `<n>` being the PR number it read; on a `paths` object `Reviewed paths <paths-digest> at <head-sha> (<n> files) by <model>`. For a fleet with usable delegated returns, use the adapter model followed by `×<completed>`. Count only those returns, including when other slices recovered inline. Resolve the delegated model under `./references/workflow/reviewer-session.md` § *Adapter defaults*. When the entire review ran inline, use the session model alone. Under a resolved delta, the line names `delta from <prev-head>` (`./references/workflow/review-delta.md` § *Reviewed line*). `/publish-pr-review` reads the line to anchor, re-check currency, attribute, and pick its `Coverage:` form.
- **Delta refused** (only when `-i` was refused): the line `-i refused: <range | path set>; delta needs the branch or PR form`, outside the **Reviewed** line.
- **Review pass:** mandatory (`./references/workflow/reviewer-session.md` § *Degrade rule* and § *Safety blocks*). On an unsliced review with N = 1 start with `Review pass: delegated (<model>)`, `Review pass: inline (<reason>)`, or use **Blocked output**.
  For a sliced review use `./references/workflow/review-slices.md` § *Review pass output*, or the unsliced inline form after that file's § *Launch failure*. <!-- cold -->
  For local checks at every N, append the whole-object result inside the parentheses. Use `scripts: none exposed` when the project exposes no required checks. Report `scripts: passed` only when all required checks passed and `scripts: failed` if any failed. For incomplete runs, record `scripts: <check> denied: <error>` for denials and `scripts: unavailable (<reason>)` for other gaps unless already recorded by the fleet.
  On local branch passes at every N, insert `baseRefName: <string>;` before `scripts:` when **Determine base branch** retained a name. Encode it as a JSON string.
  On the PR form, end delegated and inline passes at every N with `baseRefName: <string>; review.ignoredChecks: <array>; ignored failing checks: <array>; scripts: CI (<failing> failing, <pending> pending)`. Use compact JSON for Setup's reviewed base branch, the full resolved ignore list and the ignored failing check names. Use `[]` for each empty list. These fields replace the fleet's script-run name even if reviewer 1 drops (`./references/workflow/reviewer-fleet.md` § *Intake and verification*). <!-- cold -->
  Failing counts the checks that become findings under `./references/engineering/review.md` § *Verification Scripts*; pending counts bucket `pending` and checks whose `state` is `ACTION_REQUIRED`. A check that section reads as skipped under `review.ignoredChecks` enters neither count. An empty check list renders `scripts: CI (no checks)`, and a failed checks read renders `scripts: CI (unavailable: <reason>)`. When a PR read around the checks read discards them, render its reason instead: `scripts: CI (unavailable: PR is <state>)`, `scripts: CI (unavailable: head moved <reviewed-head> -> <live-head>)`, or `scripts: CI (unavailable: PR read failed: <error>)`. Where the two reads find different reasons, render the first in that order.
  Under the fork-PR skip, the delegated and inline forms end with `scripts: skipped (fork PR)` at every N, as in `delegated (<model>; scripts: skipped (fork PR))`. The fleet form keeps it in place of its script-run name, a dropped reviewer 1 included (`./references/workflow/reviewer-fleet.md` § *Intake and verification*). <!-- cold -->
- **Divergence:** combine the reviewers' and session's records per `./references/engineering/review.md` § *Verification Scripts*, including any uncertainty. Include Setup's index-versus-head record on a `paths` object. On the PR form it is `None` under `./references/workflow/pr-checkout.md` § *PR checkout*.
- **Cross-check** (only with `-x`): the `Cross-check:` outcome line per `./references/workflow/probe-cross-check.md`, with its coverage segment above one probe. <!-- cold -->
- **Improvements** (optional): non-blocking suggestions; on a delegated pass the return's `Improvements`, passed through.
- **Inaccessible context** (only if any): links that could not be fetched, with URL and reason, and which findings might shift with that context. Include any failed read that left outside reports and your earlier findings unchecked.

End with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** the assessment and finding counts by severity, pointing at **Summary** and **Findings**; the count of any **Still open** entries, pointing at **Still open**.
- **Know:** what limits the review's coverage: an inline or degraded **Review pass**, a denied or skipped script, **Divergence** entries, a **Cross-check** disagreement or dropped probe, or **Inaccessible context** that could shift findings. Under a resolved delta, say that the review covers the commits since `<prev-head>`, not the whole PR. Name the invoked review skill without `-i` as the whole-PR route, with the PR's URL when **Reviewed** names a PR (**Rerun a PR-form review** in `./references/workflow/pr-lookup.md`). Name each **Still open** entry as blocking an approval recommendation. Name any PR base fallback, the base used, and its reason, marking it possibly stale. Name any `full review (<reason>)` fallback after an `-i` request, with its reason. Name the reviewed object and any PR. On the PR form, name what leaves CI unknown: each pending check, no checks, a failed read's reason, the PR's non-OPEN state, or a moved head. On the PR form, also name each ignored failing check (`./references/engineering/review.md` § *Verification Scripts*). When **Review pass** renders a moved head, also name the fresh review per **Rerun a PR-form review** in `./references/workflow/pr-lookup.md`.
  For a sliced review, include the disclosures from `./references/workflow/review-slices.md` § *Review pass output*. <!-- cold -->
- **Next:** on a `pr` object, `/publish-pr-review` posts the selected tier under `./references/engineering/review.md` § *Approval Bar*, or nothing when the PR holds every entry and one blocks approval. Give each **Still open** entry and outside report the route `../publish-pr-review/SKILL.md` step 4 names. When **Review pass** renders a moved head or a non-OPEN state, say that `/publish-pr-review` stops on that head or state. A `paths` object sits on no PR; its findings go to `/fix-findings`. On a `branch` object, name `/update-pr-description` as the route to a PR title and description. On the PR form, append the Reviewed PR's URL, `https://<host>/<owner>/<repo>/pull/<n>`.
