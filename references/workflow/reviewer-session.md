# Delegated Review Session

This file is for the session that launches and settles delegated reviewers. Its reviewers follow the companion `./reviewer-contract.md` and do not open this one.

## The launch

Select the native adapter for each pass under § *Adapter defaults*. Build each packet from host Setup.
On an unsliced review, each primary reviewer independently reviews the complete object. `-n N` requests N complete passes.
On a sliced review, launch N independent passes per slice, in pass order and then slice order within each pass.
Include the whole object's identity and change map in each slice packet under `./reviewer-contract.md` § *Launch packet*.
Generic or targeted probes cannot substitute for primary reviewers.

Use inline review only when the user explicitly asks for it or for a listed § *Degrade rule* failure, recording its concrete reason on `Review pass:`.
Review size, simplicity, available context, and the pinned model's standing relative to the session model do not establish failure.

## Safety blocks

Require an explicit security-denial signal preventing a usable pass: non-None Safety blocked, or a denied-launch host signal. A denied check within a complete return takes ordinary intake; other failures take § *Degrade rule*. Preserve only the supplied code/message. Infer neither the triggering operation nor a code defect from the denial.

Denied work cannot retry through the session, another reviewer, `-x`, or a later composite phase. Keep completed verification outcomes. Remaining scripts are unavailable unless the signal establishes independence from the denied operation and existing authorization.

A blocked fleet member is unavailable. Other usable returns for the same slice, or any other usable return when unsliced, stand with reduced coverage. If none stands for that slice, or none at all when unsliced, terminally block the review without inline fallback or clean/no-findings rendering. Report cross-check output only as unattached evidence, not a primary-review substitute.

## The settle

The host owns final verdicts (`./agent-fanout.md`). Classify explicit safety signals first under § *Safety blocks*. Before settlement or post-return launches, check in order:

1. **Identity:** match the Setup-recorded identity, including any delta base and any slice and pass echoes required by the packet. Report a mismatch and stop without settlement or further launches, except under the unsliced fleet's survivor rule below.
2. **Completeness:** require every return heading; an explicit None counts as present. Identity, Verification scripts, Change map, and Summary require the content `./reviewer-contract.md` § *The return* states. Treat a malformed return as an ordinary reviewer failure.

For sliced reviews, apply `./review-slices.md` § *Intake and recovery* before pooling. Each slice needs its own usable return or inline recovery. For unsliced fleets, check whether any return stands for the whole object. Apply `./reviewer-fleet.md` § *Intake and verification* for unsliced survivors, drops, and replacement of reviewer 1's verification. Pool the covered review's findings by location under `./agent-fanout.md` § *Merge contract*.

After intake:

- Adopt cited findings; re-derive or drop uncited ones. Pass Improvements through.
- Spot-check only Critical/Major anchors against the object. Also spot-check each Critical/Major `Pre-existing` label against the merge-base and the diff (`../engineering/review.md` § *Pre-existing findings*). Remove the label when the merge-base lacks the defect or the diff reaches or worsens it. Remove it too when either check is unclear. Keep the finding's severity; pooled returns that disagree on a label leave the entry unlabeled. Use `git show <head-sha>:<path>` for Divergence paths; Minor findings settle on citations.
- Assign final verdicts and mark changed severities.
- Merge `-x` before finalizing findings (`./probe-cross-check.md`).

Composites running `./verify-pipeline.md` § *The review phase* suppress these post-intake steps because their verify phase assigns each finding's verdict. Intake and the `Pre-existing` label spot-check still run.

On every path, including composites and identity hard stops, remove each reviewer's scratch directory under `./agent-scratch.md` § *Cleanup*, whether or not that reviewer returned.

## Adapter defaults

The install root holding `references/` and `CORE_RULES.md` is `~/.claude`, `~/.codex`, `~/.local/share/agents-kit` for Antigravity, or the plugin root for a Claude Code plugin install. Adapters: `agents/reviewer.md` under the Claude install root, launched as `agents-kit:reviewer` from the plugin, `~/.codex/agents/reviewer.toml`, and `~/.gemini/config/agents/reviewer.md`. Claude uses `model:`/`effort:`; Codex uses `model =`/`model_reasoning_effort =`; Antigravity uses `model:` with no effort key. Prompt posture supplements withheld tools (`./probe-engines.md`); live security remains authoritative.

Use `reviewer` for every pass by default. On Codex with `-n 2`, use `reviewer` for pass 1 and `reviewer_astra` from `~/.codex/agents/reviewer_astra.toml` for pass 2. Apply this pair to each slice on every reviewed revision. Select by pass within the review, independent of global reviewer number and PR loop iteration.

On Codex call `spawn_agent` with the selected `agent_type`, `fork_turns: "none"`, and no model or effort override. Give each reviewer a fresh context. Check each selected adapter independently. If only one of the pair is available, dispatch its packets and record the missing returns under `./reviewer-fleet.md` § *Intake and verification*. Keep the requested count and the original reviewer numbers. If no adapter can launch, apply § *Safety blocks* and § *Degrade rule*.

Read each adapter's model and effort pins for the launch announcement. For multiple adapters list each `<model>, <effort>` pair in pass order, separated by ` + `. Use the resolved model names for `Review pass:` and `Reviewed` under `./reviewer-fleet.md` § *Review pass output* for fleets. Resolve `model: inherit` to the parent session's model in all three places. If Antigravity's `reviewer.md` sets another tier keyword (`pro`, `flash`, `flash_lite`), report the concrete model that tier resolves to when known, otherwise the tier name. When the adapter defines no effort key, omit `, <effort>` from launch announcements, rendering `(<model>)`.

The Claude and Codex adapters inherit the parent session's permissions; the Codex adapter omits sandbox, approval, and network overrides. The Antigravity adapter declares `tools` (`read_file`, `run_command`, `search_web`), since omitting `tools` defaults to `[]` and withholds `run_command`. It omits `commandExecutionPolicy`, whose documented default is `sandbox`, so parent command-approval rules govern execution. Verification writes require permission from the parent; the reviewer's no-edit posture still applies.

Unresolved pins in a `setup.ts` install require user retuning in the installed definition and removal of its sibling `.agents-kit-<role>` marker (`./executor-routing.md` § *Write-mode engine registry*). A plugin install has no durable retune: each update replaces its cached definition. Report the unavailable adapter and make no installation edits. A kit adapter cites installed reviewer-contract.md in its body. Other same-name definitions are user agents: do not launch them with this packet; report `adapter not installed`.

## Degrade rule

Apply § *Safety blocks* and fleet intake first. When the whole review falls back inline, announce the user request or delegation failure and run the host's inline pass. Preserve object, root, and output obligations. For a single unsliced reviewer, record `Review pass:` as `delegated (<model>)` or `inline (<reason>)`. Reasons are limited to:

- `user requested`: the user explicitly asked for an in-session review pass.
- `no subagent support`: host cannot launch subagents.
- `adapter not installed`: absent kit adapter or definition missing the `reviewer-contract.md` citation.
- `adapter not registered`: kit file exists but launch reports unknown agent type.
- `unresolved model pin`: the pinned model does not resolve on this host.
- `reviewer failed`: no return, ordinary non-security error, or malformed report. A consumer's deliberate cancellation is not a failure (`../../skills/review-pr-loop/SKILL.md` § *Review head checks*).
