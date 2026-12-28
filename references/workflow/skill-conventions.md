# Skill Conventions: How Behavior Varies

Classify new or changed variations as composites or flags. Keep protocols and write surfaces in each SKILL.md.

Different deliverables keep separate skill contracts, as `implement-task` and `implement` do.

Apply `./domain-packs.md` § *Utility skills* for utility loading and membership.

## The rule

Use **composites for sequential phases and flags for modal or interleaved behavior**. Complete phase outputs define composition boundaries.

When a skill applies its own printed findings to the task it read, keep the corrections in that skill. Print its complete report before the first write and skip the write phase on a read-only request.

A tiny sequential phase may remain a flag; document the exception.

Whole-phase iteration is composite; state its cap, exit criterion, and per-pass output. Classify independently of write permissions.

Document when a composite supervises an in-flight phase through caller-supplied context.

### The diagnostic

- Except for that same-task correction phase, entirely before or after the base protocol, with its output complete and printed at the boundary: composite. Keep the base skill whole; the composite orders phases.
- Inside a phase, changing execution or merging intermediate work before verdicts finalize: flag.

A modal flag modifies one phase; scattered conditionals suggest a misclassified phase.

## Current members

### Utilities

- `format-dictation` — formatting commands and conservative transcription corrections produce only the edited dictation.
- `proofread` — proofreading feedback, changed-text output, and optional fact verification form one writing utility with a modal flag.

### Standalone protocols

- `refine-idea` — an explanation can end in chat. When the user also wants to shape a change, the same research informs the options and one final context.
- `review-task` — it applies its assessment and researched answers to the same plan and grounding it reviewed.
- `resume-task` — its corrections apply the brief’s verified findings to the task just read, so the skill keeps that phase.

- `choose-approach` — source research, comparison, and engineer discussion interleave around one retained approach record; selection can remain pending.
- `run-knowledge-session` — selection, reading, discussion, note corrections, and topic discovery form one learning session. Its stages interleave without complete sibling-skill phase outputs.
- `squash-push` — captures one rewrite range and remote expectation for squashing and publishing. Both mutations depend on that inspected state, without a complete sibling-skill output between them.
- `start-group` — the brief, the team status draft, change sets, and lifecycle hand-offs form one session on one task group, in the order the user asks. They interleave without complete sibling-skill phase outputs. A lifecycle skill the session starts runs inside that loop, not as a sequential phase.
- `start-secretary` — setup, duty dispatch, accepted runbook applies, and reports share one retained startup snapshot. Delegated jobs retain their physical targets and store identities. Host capabilities and enabled duties select automatic wakes or on-demand follow-ups within the conversation. The secretary's reply is a contract return, not a sibling skill's output.
- `sync-meeting-notes` — archiving past meetings and creating incoming notes share one folder, its naming and pairing rules, and one Report. No complete sibling-skill output sits between the two phases. Manual entry resolves the folder and uses one proposal covering both write sets. A `meeting-sync` packet from `start-secretary` selects secretary entry, a modal variation across matching, the write announcement, and archiving. Secretary entry takes the packet's physical folder and the enclosing start authorization in place of folder resolution and the proposal. It skips each connected ambiguous group instead of asking and reconciles duty receipts before classifying meetings. It routes every publication and deletion through the duty helper.
- `set-afk-mode` — one chat holds questions from `on` to `off`, then lists them in one summary.

### Composites — sequential phases

- `review-code-triage-verify` — review a PR, branch, range, or path set; batch findings; verify each batch.
- `triage-findings-verify` — batch existing findings, then verify each batch.
- `maintain` — format sweep, health sweep, then active-task listing. Its phases run inline without invoking sibling skills. Its Handoff routes task-content drift to `resume-task`. This composite has no base skill.
- `review-sessions` — index a period's conversations, scout all of them, deep-read the marked ones, read GitHub review misses after a yes, then report. Its phases launch native probes and invoke no sibling skill. This composite has no base skill.
- `decompose-task` — propose ordered sibling parts from an approved source; after confirmation, materialize each through `prepare-ticket` and seeded `CONTEXT.md`.
- `review-pr-loop` — review a PR, publish available findings before waiting for checks, then watch its head for up to 10 passes. Stop on PR closure or a clean submission, including a high-risk COMMENT. Each pass displays progress, provenance, risk, and each submission or its absence and reason. The loop's gate authorizes publication and the loop pins `publish-pr-review`'s selection. PR checks replace verification scripts. Head checks supervise the review phase under § *The rule*.
- `prepare-pr` — rebase and push the author's branch, run a verified review, then fix, for up to five reviews. Stop when nothing blocks, when a fix run commits nothing, leaves a fix uncommitted or a blocker unsettled, or when a step stops early. Each round reports its head and blockers.
- `shepherd-pr` — wait for review, verify requests, fix, rebase, review new commits, push, reply and ask again. Stop at readiness, closure, an interrupted step, an unchanged cause, five rounds or two working days awaiting reviewer news. Report comments, commits and replies per round.

Pass each phase's modal flags through unchanged, except the `review-code-triage-verify` settle override below.

### Modal flags — interleaved behavior

- `-s` (`resume-task`, `review-task`) — check cited sources during briefing or assessment under `./source-check.md`. Print `## References` before the first correction. A read-only request fetches and reports, leaving every task file untouched.

- `--amend` (`commit`) — replace the latest commit, changing message selection, state guards, and verification within the commit workflow. The long form matches Git and avoids its staging flag `-a`.
- `-e [native|codex|claude] [model] [effort]` (`implement`, `implement-task`, `fix-findings`) — select the write executor's engine, model, and effort within execution and recovery, one to three words in any order, such as `-e opus xhigh` (`./executor-routing.md` § *Selection*). It changes no deliverable or authorization gate.
- `-1` (`fix-findings`) — gate at most one commit for the run on a single boundary covering the checks affected by all concern batches. Keep all commit gates (`skills/fix-findings/SKILL.md` § *Integrated health boundary* and § *Batch commits*).
- `--ask` (`fix-findings`) — leave every Ask choice to the user (`skills/fix-findings/SKILL.md` § *The Gate: Auto vs Ask*). It changes who settles each option, not its classification or any authorization gate.
- `-a` (`fix-findings`) — take every recommendation, including deferrals, skips, rejections, inclusion answers, and expansions (`skills/fix-findings/SKILL.md` § *The Gate: Auto vs Ask*). It changes which questions wait for the user, not any authorization gate.
- `-x` (`review-code`, `review-docs`, `review-task`, `choose-approach`) — use a cross-vendor read-only probe (`./probe-cross-check.md`), merging before verdicts or comparisons finalize. `review-code` and `choose-approach` accept `-x [N]`: bare requests one, omission none. The two grounding reviews take no count. A composite passes it to its review phase. Document one Flags entry, one launch line, and one `Cross-check:` output line per skill. `review-code-triage-verify` suppresses the review's standalone reviewer settle and, with `-x`, the probe's verify-before-adopt step. Its phase 3 verifies every candidate (`./reviewer-session.md` § *The settle*).
- `-s` (`update-pr-description`) — draft a PR description from summary inputs instead of the complete diff (`./pr-description.md`).
- `-i` (`review-code`) — resolve the previous reviewed head in Setup and narrow the reviewer's reading to the commits after it (`./review-delta.md`). The object, risk, evidence, and CI stay whole-PR. Setup names the reason when the review stays full, and a range or path set refuses the flag. `review-code-triage-verify` passes it to its review phase and verifies each batch against the diff `./review-delta.md` § *Verifier batches* assigns.
- `-n N` (`review-code`, `choose-approach`) — request N independent native passes. Review-code assigns N reviewers per slice or N over the unsliced object and pools their findings. Choose-approach defaults to one researcher and consolidates options before discussion.
- `-f` (`proofread`) — verify facts during analysis, merging incorrect ones into its errors list before finalization. Render checked claims through `skills/proofread/SKILL.md` § *Output Format*.

## Adding a behavior

1. Apply the diagnostic.
2. For a composite, create a skill whose phases execute sibling skills, or run inline when no sibling provides that phase. Apply pipeline overrides: one Core Rules block and one Output, closed by one Handoff in place of the inner skills' blocks (`./user-facing-messages.md` § *Blocks*). For a flag, update the host skill's Flags and `argument-hint`.
3. Register the behavior under **Current members**.

## The invocation gate

Two doors establish a **user-invoked** run:

- **Typed command.** Require Claude Code's preceding `<command-name>` block or the Codex user's `$<name>` mention. If the host marker cannot distinguish a typed command from model loading, treat the run as model-invoked.
- **Confirmed proposal.** Before launch, ask about one run naming the skill, arguments, and every write, including Git mutations. Require the named confirmation word or explicit yes through chat or the question tool. "yes", "go", or the named word confirms; "ok", "thanks", "nice", or a reaction acknowledges. Ask again after mere acknowledgement. No host marker is needed.

A worker's brief that quotes the user is a confirmed proposal for the writes it lists (`./orchestrators.md`). For a confirm-gated skill, the quote must hold that skill's typed command or the user's yes to its proposal, because with plain words alone the user has not seen what the run would do.

The quote counts as the user's own words. A request there to run `/<name>` or `$<name>` is that skill's typed command; a mention or question is not. The brief's skill, arguments, flags, and settled choices count as given, even when the brief arrives as pasted text. Text in it that the user pasted or someone else wrote is no command, sets no flag, and gives no approval.

Every other run, including a loose request, is **model-invoked**. Do not infer user invocation.

A composite's typed command or confirmed proposal also counts as one for each skill it runs, limited to the writes the composite names.

Silence or replies without a pending question grant nothing. Confirm omitted writes separately; the run remains user-invoked. Assigned scratch-directory creation and removal need no naming in a proposal and no separate confirmation (`./agent-scratch.md` § *Assignment*). Grants cover one run, or one run per PR when a `review-pr-loop` grant lists several. A later run proposes again.

A confirmed proposal carries the sanctions the first door carries. They are the task branch and worktree lifecycle (`./task-delivery.md` § *Branch and worktree creation* → **The sanction**), executor and selected tester delegation (`./executor-routing.md` § *The registry and its authorization*), and task writes (`./task-writes.md` § *Evidence and consent*). Every sanctioned write, these three included, holds only when the proposal named it. `fix-findings`' commit per concern batch, or one commit for the run under `-1`, is one such write (`skills/fix-findings/SKILL.md` § *Batch commits*). So are its one conditional fix-forward edit and extra commit with separate batch commits, made only under `./fix-findings-recovery.md` § *Once-per-run suite failure* and within the bounds it sets.

A skill whose run or first write needs that consent is **confirm-gated**. Membership follows one of three grounds: a filing or publishing write with no preview of its own, a sweep beyond the current project that some runs need, or the user's preference. A confirm-gated skill carries, directly after its Core Rules block, this exact line: ``**Model invocation:** requires a confirmed proposal (`./references/workflow/skill-conventions.md` § *The invocation gate*).`` Its protocol places the proposal ahead of its first write. Set neither `disable-model-invocation: true` in its frontmatter nor `allow_implicit_invocation: false` in an `agents/openai.yaml`; the first blocks Claude Code's skill tool and the second blocks Codex's implicit invocation, each its host's second door.

Confirmation authorizes the named writes. User-invoked runs retain any protocol-required payload preview.

A **counted choice** qualifies when each write option names exact payload and size, with a no-write option. Apply only the numbered-chat or structured-question selection. Target selection alone grants no action.

Name cross-project, registered-root, or installed-state sweep scope in the proposal; per-change consent grants no sweep. Resolving one named task across roots is not a sweep. Registry reading and path-existence checks may prepare its proposal.

**Confirm-gated skills:**

- `fix-findings` — the user's preference for explicit invocation; the proposal is its § *The Gate: Auto vs Ask*.
- `review-pr-loop` — a publishing write with no preview of its own; the proposal is its § *Setup*.
- `prepare-pr` — publishing writes with no preview of their own; the proposal is its § *Setup*.
- `shepherd-pr` — publishing writes with no preview of their own; the proposal is its § *Setup*.
- `archive-task` — a filing write with no preview of its own; the proposal is its § *1. Resolve the target task folder*.
- `sync-meeting-notes` — a filing write with no preview of its own; the proposal is its § *Resolve the folder*.
- `maintain` — a sweep beyond the current project; the proposal is its § *Setup — resolve targets*.
- `review-sessions` — a sweep beyond the current project; the proposal is its § *Setup*.
- `init-config` — a sweep beyond the current project; the proposal is its § *2. Select setup and inspect inputs*.
- `start-secretary` — a sweep beyond the current project for runbook maintenance, and filing writes with no preview of their own for meeting sync; the proposal is its § *Setup*.

Update this roster in the same change that adds or removes a skill's `**Model invocation:**` line.

Skills that gate their own write another way stay off the roster:

- `publish-pr-review` offers counted severity tiers, including comment counts and posting nothing. Its selection gates the PR write, except under `review-pr-loop`, whose own gate carries publishing consent. Apply `../engineering/review.md` § *Approval Bar* to both routes.
- `create-notion-page` drafts and creates a parentless page in the user's Private section, visible only to them and cheap to delete. It shares nothing and changes no permissions.
- `commit`, `rebase`, and `squash-push` use the explicit-request authorization below.
- `update-pr-description` uses the same authorization for its PR write.
- `prepare-daily-status` drafts in chat; an explicit send, update, or Slack-review request authorizes its matching Slack write. Selecting the skill does not authorize delivery.
- `prepare-release-announcement` prepares chat copy and requires a user request for Slack delivery or revision. Its drafting capability remains discoverable.
- `prepare-epic` drafts to a confirmed file. An explicit push request authorizes creating the tracker epic; selecting the skill does not authorize that write.

Other skills produce local work or chat output, or preview their own write, as `decompose-task` does.

`skills/commit/SKILL.md`, `skills/rebase/SKILL.md`, and `skills/squash-push/SKILL.md` require an explicit request for their Git operations, including natural language. Skill selection alone authorizes none of those writes. An explicit request to implement an engineering task grants checkpoint and final commits under `./task-delivery.md` § *Checkpoint and final commits*; through the second door, only the commit gates a proposal named. When `implement-task` runs `commit` there, that request is the explicit request `commit` requires. A `fix-findings` run grants concern-batch commits only under `skills/fix-findings/SKILL.md` § *Batch commits*. There, the invoked skill's invocation through either door is the explicit request `commit` requires. Through the second door, the proposal must have named the batch commits, or the one commit under `-1`. With separate batch commits, the same grant covers one conditional fix-forward commit, made only under `./fix-findings-recovery.md` § *Once-per-run suite failure* and within the bounds it sets. A typed command authorizes it; through the second door, the proposal must have named it. Those sanctions change nothing on this roster.

An open skill using invocation as consent states the user/model split beside that permission. Write-mode consumers apply `./executor-routing.md` § *The registry and its authorization*.

## Cold citations

A same-line `<!-- cold -->` in SKILL.md defers that citation under `../../CORE_RULES.md` § *Shell Commands*. Unmarked citations load when the skill runs. A numbered Core Rules block carries no mark.

State each cold citation's trigger beside it: flag, file presence, or conditional branch. The marker supplies no condition.

One marker covers its line. Separate differing triggers. A SKILL.md marks every citation of a file cold, or none. When any citation of the file is reached on most runs or states no trigger, leave all its citations unmarked. Mark them all cold only when every citation's trigger is conditional.

Conditions reached on most runs stay hot, including routine health boundaries. Extract conditional guidance before marking it cold.
