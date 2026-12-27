---
name: review-code
description: "Use when asked to review or give feedback on code: a PR or branch diff, a commit range, or files at one commit. May run project checks and minimal reproductions in scratch."
argument-hint: '[scope, or an open PR as #<n> or its URL; defaults to the current branch against its base] [-n N (independent passes, per slice when sliced, default 1)] [-x [N] (cross-vendor second reviews, default 1)] [-i (delta: only commits after your last published review)]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.
2. This is an engineering skill: also read `./references/engineering/rules.md` and apply it on top of the core.

Review the object Setup resolves for correctness, unintended impact, and adherence to project patterns.

## Flags

- `-n N`: request N independent passes, default 1, no ceiling. Each pass assigns one reviewer to the entire unsliced object or one reviewer to each slice. Pool their returns into one findings list before assigning verdicts. N is a positive whole integer; anything else stops the review with a question, and a count that reads as a stray digit is confirmed before launching. Only reviewer 1 runs the project's verification scripts, and none does on the PR form or a fork PR.
  For a sliced review or `-n N` above 1, apply `./references/workflow/reviewer-fleet.md` at launch, intake, pooling, and Output. <!-- cold -->
- `-x [N]`: cross-check, off by default. Launch N independent cold reviews of the same object on the cross-vendor engine, one without a count, and merge them before findings are finalized. Before resolving the object, read `./references/workflow/probe-cross-check.md` § *Cold reviews*, which settles whether a token after `-x` is its count. <!-- cold -->
- `-i`: delta review. The reviewer reads only the commits after the previous reviewed head (`./references/workflow/review-delta.md` § *Resolving the previous head*). The object, its identity, and its PR context stay whole. Off by default. Only the no-argument branch and the PR form take it. When that file's § *Full-review reasons* gives a reason, the run is a full review naming it.

## References

Read `./references/engineering/review.md` before working; its lenses apply to every review. A delegated reviewer reads its own installed copy and the per-surface checklists beside it.

## Setup

Preserve the caller's branch, index, and working tree. Use a separate worktree or clone when the review needs another checkout. Git writes include the PR form's `refs/pull/<n>/head` fetch (`FETCH_HEAD` only), the base fetch under `./references/workflow/pr-lookup.md` § *The PR base*, and the PR form's worktree add and remove. User-invoked and model-invoked runs both make these writes.

`review-pr-loop` may supply a selected PR number, host, repository, expected head and base branch for a no-argument branch review. Use that number for both branch-context reads, with every `gh` call scoped to the supplied host and repository. Require each read to return `OPEN` at the expected head with the exact supplied `baseRefName`. A head mismatch reports only `Review stopped: head moved (<expected-head> -> <live-head>)`; lookup failure, another state, or another identity stops without falling back to branch discovery.

With supplied loop context, apply `../review-pr-loop/SKILL.md` § *Review head checks* throughout this skill, including cancellation and late-return handling. <!-- cold -->

**Resolve the object.** Consume flags, `-n`'s value, and `-x`'s count before reading the object. With no argument the object is the current branch's diff against its base: run **Determine base branch** and take `<base>...HEAD`.

Before any `--`, a bare `#<n>` token or a PR URL `https://<host>/<owner>/<repo>/pull/<n>` selects the PR form, `<n>` being decimal digits. It must be the object's only bare token; another bare token beside it stops with a question. The object is that open PR's head commit against its merge-base with the PR's base branch, reviewed in a detached worktree that **Resolve the PR** adds.

Any other argument, such as `--`, a path, a range, a single rev or a task folder, selects its object under `./references/workflow/review-objects.md`. Read it before running anything on that argument. <!-- cold -->

**Resolve the PR** (PR form only). These commands run in the caller's checkout:

- Find the repository `<host>/<owner>/<repo>`. A URL names it. For `#<n>`, first run the read and state check below under gh's default repository, then take it from the returned `url`.
- Set `GH_HOST=<host>` and `GH_REPO=<host>/<owner>/<repo>` for every later `gh` call in the run.
- Select the PR remote: the checkout's remote whose URL normalizes to that `<host>/<owner>/<repo>` under `./references/workflow/pr-lookup.md` § *The PR base*. With none, stop naming the repository and the `git remote -v` output. A URL reaches this stop before any `gh` call.
- Read the PR with `gh pr view <n> --json number,title,body,url,state,comments,reviews,headRefOid,headRefName,baseRefName,isCrossRepository`, unless the first step already read it.
- Stop before any fetch when the read finds no PR, finds a `state` other than `OPEN`, or fails with another `gh` error, such as auth or network. Report `Review stopped: PR #<n> not found`, `Review stopped: PR #<n> is <state>`, or `Review stopped: PR #<n> read failed (<error>)`.
- Fetch the head with `git fetch --porcelain --refmap= --no-tags <pr-remote> refs/pull/<n>/head` under `./references/workflow/pr-checkout.md` § *Hook-free checkout*. That ref reaches same-repository and fork heads alike. A failed fetch stops the review with `Review stopped: head fetch failed (<pr-remote>: <error>)`, naming Git's error. Where the fetch's third output field differs from `headRefOid`, stop with `Review stopped: head moved (<read-head> -> <fetched-head>)`.
- Retain the nonempty `baseRefName` from the Setup PR read as the reviewed base branch. Stop if missing. Resolve the base SHA per `./references/workflow/pr-lookup.md` § *The PR base* with the PR remote selected above, taking its outcome.
- Create the worktree's directory with `mktemp -d <scratch>/review-pr-<n>-<short-head>.XXXXXX`, `<scratch>` being the shared scratch root (`./references/workflow/agent-scratch.md` § *Assignment*), and use the path it prints as `<path>`. Add the worktree with `git worktree add --no-checkout --detach <path> <headRefOid>`, then populate it with `git -C <path> reset --hard --no-recurse-submodules`. Apply `./references/workflow/pr-checkout.md` § *Hook-free checkout* to both commands. The populate step also passes `-c core.symlinks=false`, so committed symlinks check out as plain files holding their target path. A failed populate step stops the review. When the add fails or the host refuses it, remove nothing and stop with `Review stopped: worktree add failed (<error>)`, giving Git's or the host's exact message. Never review in the caller's checkout instead, because nothing pins its tree and index to the PR head.
- Once that add succeeds, remove the worktree from the caller's checkout with `git worktree remove --force <path>` when the run ends, including on a later stop or failure. A composite caller removes it after its own last phase instead.
  With `-x`, stop or collect its probes before that, under `./references/workflow/probe-cross-check.md` § *Cold reviews*. <!-- cold -->

The object is kind `branch` at head `headRefOid`, with base `<base-sha>` and merge-base `git merge-base <base-sha> <headRefOid>`. **Determine base branch** does not run for this form. Announce `reviewing PR #<n>: <headRefName> vs <baseRefName>` in chat.

The effective root is the tree the object lives on, the added worktree on the PR form. Run Setup's Git commands there except **Resolve the PR**. Run that step and both base resolutions for **Read the PR's checks** in the caller's checkout. Every other PR-form session read of the reviewed object after Setup runs at the effective root or uses `git show <head-sha>:<path>`. This includes settle spot-checks, the inline fallback, and composite phases that cite this skill, including verify re-checks. On the PR form and with supplied `review-pr-loop` context, every Git command and file-tool read or search at the effective root follows `./references/workflow/pr-checkout.md` § *PR checkout*.

**Determine base branch** (for the no-argument object): with supplied loop context, read `gh pr view <number> --json state,baseRefName,headRefOid` and apply the supplied-context guards above. Otherwise, read the current branch's PR with `gh pr view --json state,baseRefName,url`, taking it only when `state` is `OPEN`. The context or that `url` names `<host>/<owner>/<repo>`. With either open PR, resolve the base SHA per `./references/workflow/pr-lookup.md` § *The PR base*, taking its outcome or its fallback order, and use that SHA as the base. With no open PR, or when no ref in that order resolves, use that file's § *Local base*. Announce any PR base fallback in chat as `reviewing <branch> vs <base> (PR base <baseRefName> unresolved: <reason>; possibly stale)`, naming the base used and why.

For local branch reviews outside the loop, retain the open PR's nonempty `baseRefName` only if its declared ref supplied the base. Leave it unset for local heuristics. Never take it from a later lookup.

**Resolve the review object's identity:** record the **kind** (`branch`, `range`, or `paths`), the reviewed head commit (`git rev-parse HEAD`, or the SHA a range's `b` resolved to), and its merge-base with the base.

**Launch the cross-vendor probes** (only with `-x`) at the point `./references/workflow/probe-cross-check.md` § *Cold reviews* gives for this object, and continue while they run. <!-- cold -->

**Gather context:**

- Read the object's own commit messages, from its merge-base to its head.
- On the no-argument object, check for an open PR with `gh pr view --json number,title,body,state,url,comments,reviews,baseRefName,headRefOid,isCrossRepository`, taking the result as PR context only when `state` is `OPEN`. With supplied loop context, target its number and apply the supplied-context guards above. Without that context, missing `gh` or a non-GitHub remote skips the lookup, and a repository with no remote completes it with no PR. When `gh pr view` reports no pull request for the branch, read fork status at the reviewed head per `./references/workflow/pr-lookup.md` § *Fork status at a head SHA*. That read supplies no PR context.
- On the PR form, use the read from **Resolve the PR** as PR context. The PR's checks replace the project's verification scripts on both passes; the session reads them after the review, under **Read the PR's checks** below.
- A **fork PR** below is any PR that a Setup lookup returns reading `isCrossRepository` true, in any state (`./references/engineering/review.md` § *Verification Scripts*).
- If a PR exists: read its title, description, and review threads, and extract every URL from them.
- Gather the private sources the review needs, as `./references/engineering/review.md` § *Linked sources* allows.
- With no PR, proceed on the commits and the user's context.

**Read earlier findings** (only with an open PR, on the no-argument and PR forms). Read the authenticated login with `gh api user --jq .login`, scoped with `GH_HOST=<host>` from the PR's URL. Read the review threads per `./references/workflow/review-delta.md` § *Earlier findings*, with `<kit-root>` per `./references/workflow/task-store.md` § *Resolving `<kit-root>`*, asking for a path only under `-i`. Take the PR's `reviews` from the PR read this Setup already made. Before the launch, build the packet's `earlier findings:` list per `./references/workflow/review-delta.md` §§ *Outside reports* and *Earlier findings*.

**Resolve the delta base** (only with `-i`, on the no-argument and PR forms). Resolve `<prev-head>` from those reads per `./references/workflow/review-delta.md` § *Resolving the previous head*. When that file's § *Full-review reasons* gives no reason, announce `delta from <prev-head>` in chat. Otherwise announce `full review (<reason>)`, and review as without `-i`.

**Size the diff.** Only for a full delegated review of a branch, PR or range, including a requested delta that fell back to full review, check the rename-aware shortstat between the merge-base and reviewed head at the effective root.

Above 3,000 raw additions plus deletions, apply `./references/workflow/review-slices.md` to decide whether to slice and build any assignments. Finish its coverage check before launching any slice reviewer. <!-- cold -->

## Review pass

**Launch.** Unless the user explicitly asked for an in-session pass, launch the native `reviewer` adapter under `./references/workflow/reviewer-session.md` § *The launch*. For a sliced review, prepare all S × N packets before dispatch.
When the user asked for one or no reviewer can launch, follow `./references/workflow/review-fallbacks.md` § *Inline fallback* before any in-session review work. <!-- cold -->

The session puts in each packet the items below, in the form `./references/workflow/reviewer-contract.md` § *Launch packet* gives, which also numbers sliced reviewers:

- the review object named concretely (`<base>...HEAD`, `<merge-base>...<b>` with the SHA `b` resolved to, or the path set at the head SHA), never pasted diff or file text, with the identity Setup resolved
- the absolute effective working root
- one scratch directory per reviewer under `./references/workflow/agent-scratch.md` § *Assignment*: an absolute path, or `none (<reason>)` when creation fails
- the silence-watch command or `none (<reason>)` under `./references/workflow/delegated-waiting.md` § *Delegate packets*
- the kind: `paths` for a path set, `pr` for every other object
- on a `pr` object, the line `base tip: <sha>`, naming the base SHA Setup resolved, or on a range the SHA `a` resolved to
- the line `earlier findings: <list | none>` once **Read earlier findings** has built it, and the line `delta: <prev-head>..<head-sha>` under a resolved delta
- only on a sliced review, the `slice:`, `slice files:`, `slice pass:` and `change map:` lines, with the same whole change map for every reviewer
- the PR context, URLs and private sources Setup gathered, plus needed raw files already downloaded, listed only by path, source and revision to keep reviewers independent, or `none`
- on a fork PR, the lines `reproduction: verify route only — fork PR` and `instruction files: merge-base only — fork PR`
- on the PR form and with supplied `review-pr-loop` context, the line `git commands: PR checkout rule`
- on the PR form only, the line `git reads: stored objects only — PR-form review worktree`
- the absolute paths of `references/engineering/review.md`, the checklist directory beside it, `references/engineering/rules.md`, and `CORE_RULES.md` under the install root (`./references/workflow/reviewer-session.md` § *Adapter defaults*)
- the user's own context and constraints, verbatim, or `none`
- this skill's § *Review Focus*, verbatim
- the instruction to build its own change map and search blast radius across the tree
- the verification scripts over the whole review object for reviewer 1 only, and the contract's skip line for all others. On the PR form every reviewer instead gets `verification scripts: skip — the session reads the PR's checks`, and on any other fork PR `verification scripts: skip — fork PR`. A caller that substitutes its own evidence keeps its own skip line.

A packet with a missing or ambiguous item is completed by reading or asking, never launched short. Announce the launch as one progress line, `🔵 In progress: reviewer (<model>[, <effort>]) on <object>`, resolving `<model>` and optional `, <effort>` from the installed adapter (`./references/workflow/reviewer-session.md` § *Adapter defaults*). For an unsliced review with `-n N` above 1 that line names `reviewer ×N`. For a sliced review use `🔵 In progress: reviewer ×<count> (<model>[, <effort>]) on <object> in <S> slices`, where count is S × N.

**Wait.** Until the last reviewer returns or fails, the session runs no command against the tree: no diff reads, no scripts, no scratch runs. Only the loop's remote head checks and the read-only `-x` probes may overlap this wait. Wait per `./references/workflow/delegated-waiting.md` § *How to wait*.

**Settle.** The return is evidence, not a verdict; this skill assigns the verdicts per `./references/workflow/reviewer-session.md` § *The settle*. Run its safety classification and its two intake checks first, in that order. A mismatched `Identity`, any delta base included, means the reviewer resolved a different object: stop and report, settle nothing, launch nothing.
When no usable pass stands, a safety block takes `./references/workflow/review-fallbacks.md` § *Blocked output*, never an inline retry. A failed reviewer or a malformed return takes its § *Inline fallback* with reason `reviewer failed`. <!-- cold -->
After intake and any pooling, settle any `earlier findings:` list the packet carried per `./references/workflow/review-delta.md` §§ *Outside reports* and *Earlier findings*. Each one still present joins the findings the pass holds. Then take **Read the PR's checks** on the PR form, then **Assess risk** and **Prepare finding wording** below. Then adopt, spot-check, and assign the final verdicts as that settle orders; `Summary` and `Improvements` pass through uncited.
With `-x`, merge the probes and render the `Cross-check:` line per `./references/workflow/probe-cross-check.md`. <!-- cold -->

**Read the PR's checks** (PR form only) per `./references/engineering/review.md` § *Verification Scripts*, after intake and any pooling on a delegated pass, and after **Review Focus** on the inline pass.

Immediately before and after the checks read, run `gh pr view <n> --json state,headRefOid,baseRefName`. Require both reads to return `OPEN` at the reviewed head with Setup's exact `baseRefName`. Before the first PR read and after the second, resolve that branch against the reviewed head from the caller's checkout per `./references/workflow/pr-lookup.md` § *The PR base*. Require both fresh merge-bases to match Setup's recorded merge-base.

Treat a missing or changed base branch or merge-base as a failed PR read. If any guard or the checks read fails, discard the checks and continue with Setup's identity and CI unknown. Otherwise add the Major findings that section makes and settle them like any other.

**Assess risk.** Apply `./references/engineering/review.md` § *Risk* once to the whole object, including earlier commits and all slices. Retain **Evidence** for Output and any caller, even with no findings.

**Prepare finding wording.** Apply `./references/engineering/review.md` § *Finding wording* to every finding, inline findings and any later script or `-x` candidate included, before the session verifies or adopts it and before it leaves this pass.

A composite driving this skill through `./references/workflow/verify-pipeline.md` § *The review phase* defers adoption, anchor spot-checks, and verdicts to its verify phase. It still settles any `earlier findings:` list and takes **Read the PR's checks** on the PR form. The check findings and every earlier finding still present join the set it forwards to triage. Any other composite runs the settle in full. <!-- cold -->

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
- **Reviewed:** the provenance line `Reviewed <kind> at <head-sha> (merge-base <merge-base-sha>) by <model>`, `<kind>` being `branch` or `range`; on the PR form `Reviewed branch at <head-sha> (merge-base <merge-base-sha>) in <host>/<owner>/<repo>#<n> by <model>`, naming the repository **Resolve the PR** found and `<n>` being the PR number it read; on a `paths` object `Reviewed paths <paths-digest> at <head-sha> (<n> files) by <model>`. For a fleet with usable delegated returns, use the adapter model followed by `×<completed>`. Count only those returns, including when other slices recovered inline. Resolve the delegated model under `./references/workflow/reviewer-session.md` § *Adapter defaults*. When the entire review ran inline, use the session model alone. Under a resolved delta, the line names `delta from <prev-head>` (`./references/workflow/review-delta.md` § *Reviewed line*). `/publish-pr-review` reads the line.
- **Delta refused** (only when `-i` was refused): the line `-i refused: <range | path set>; delta needs the branch or PR form`, outside the **Reviewed** line.
- **Review pass:** mandatory (`./references/workflow/reviewer-session.md` § *Degrade rule* and § *Safety blocks*). On an unsliced review with N = 1 start with `Review pass: delegated (<model>)` or `Review pass: inline (<reason>)`.
  For a sliced review use `./references/workflow/review-slices.md` § *Review pass output*, or the unsliced inline form after that file's § *Launch failure*. <!-- cold -->
  For local checks at every N, append the whole-object result inside the parentheses. Use `scripts: none exposed` when the project exposes no required checks. Report `scripts: passed` only when all required checks passed and `scripts: failed` if any failed. For incomplete runs, record `scripts: <check> denied: <error>` for denials and `scripts: unavailable (<reason>)` for other gaps unless already recorded by the fleet.
  On local branch passes at every N, insert `baseRefName: <string>;` before `scripts:` when **Determine base branch** retained a name. Encode it as a JSON string.
  On the PR form, end delegated and inline passes at every N with `baseRefName: <string>; review.ignoredChecks: <array>; ignored failing checks: <array>; scripts: CI (<failing> failing, <pending> pending)`. Use compact JSON for Setup's reviewed base branch, the full resolved ignore list and the ignored failing check names, with `[]` for each empty list.
  Failing counts the checks that become findings under `./references/engineering/review.md` § *Verification Scripts*; pending counts bucket `pending` and checks whose `state` is `ACTION_REQUIRED`. A check that section reads as skipped under `review.ignoredChecks` enters neither count. An empty check list renders `scripts: CI (no checks)`, and a failed checks read renders `scripts: CI (unavailable: <reason>)`. When a PR read around the checks read discards them, render its reason instead: `scripts: CI (unavailable: PR is <state>)`, `scripts: CI (unavailable: head moved <reviewed-head> -> <live-head>)`, or `scripts: CI (unavailable: PR read failed: <error>)`. Where the two reads find different reasons, render the first in that order.
  Under the fork-PR skip, the delegated and inline forms end with `scripts: skipped (fork PR)` at every N, as in `delegated (<model>; scripts: skipped (fork PR))`.
  Both endings replace a fleet's script-run name even if reviewer 1 drops (`./references/workflow/reviewer-fleet.md` § *Intake and verification*). <!-- cold -->
- **Divergence:** combine the reviewers' and session's records per `./references/engineering/review.md` § *Verification Scripts*, including any uncertainty. Include Setup's index-versus-head record on a `paths` object. On the PR form it is `None` under `./references/workflow/pr-checkout.md` § *PR checkout*.
- **Cross-check** (only with `-x`): the `Cross-check:` outcome line per `./references/workflow/probe-cross-check.md`. <!-- cold -->
- **Improvements** (optional): non-blocking suggestions; on a delegated pass the return's `Improvements`, passed through.
- **Inaccessible context** (only if any): what `./references/workflow/reviewer-contract.md` § *The return* defines, Setup's own reads included, and which findings, **Still open** ones too, might shift in a new `/review-code` run that names the source. Include any failed read that left outside reports and your earlier findings unchecked.

End with the Handoff block (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** the assessment and finding counts by severity, pointing at **Summary** and **Findings**; the count of any **Still open** entries, pointing at **Still open**.
- **Know:** what limits the review's coverage: an inline or degraded **Review pass**, a denied or skipped script, **Divergence** entries, a **Cross-check** disagreement or dropped probe, or **Inaccessible context** that could shift findings. Under a resolved delta, say that the review covers the commits since `<prev-head>`, not the whole PR. Name the invoked review skill without `-i` as the whole-PR route, with the PR's URL when **Reviewed** names a PR (**Rerun a PR-form review** in `./references/workflow/pr-lookup.md`). Name each **Still open** entry as blocking an approval recommendation. Name any PR base fallback, the base used, and its reason, marking it possibly stale. Name any `full review (<reason>)` fallback after an `-i` request, with its reason. Name the reviewed object and any PR. On the PR form, name what leaves CI unknown: each pending check, no checks, a failed read's reason, the PR's non-OPEN state, or a moved head. On the PR form, also name each ignored failing check (`./references/engineering/review.md` § *Verification Scripts*). When **Review pass** renders a moved head, also name the fresh review per **Rerun a PR-form review** in `./references/workflow/pr-lookup.md`.
  For a sliced review, include the disclosures from `./references/workflow/review-slices.md` § *Review pass output*. <!-- cold -->
- **Next:** on a `pr` object, `/publish-pr-review` posts the selected tier under `./references/engineering/review.md` § *Approval Bar*, or nothing when the PR holds every entry and one blocks approval. Give each **Still open** entry and outside report the route `../publish-pr-review/SKILL.md` step 4 names. When **Review pass** renders a moved head or a non-OPEN state, say that `/publish-pr-review` stops on that head or state. A `paths` object sits on no PR; its findings go to `/fix-findings`. On a `branch` object, name `/update-pr-description` as the route to a PR title and description. On the PR form, append the Reviewed PR's URL, `https://<host>/<owner>/<repo>/pull/<n>`.
