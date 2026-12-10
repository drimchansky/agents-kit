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

- `review-task` — it applies its assessment and researched answers to the same plan and grounding it reviewed.
- `resume-task` — its corrections apply the brief’s verified findings to the task just read, so the skill keeps that phase.

- `choose-approach` — source research, comparison, and engineer discussion interleave around one retained approach record; selection can remain pending.
- `run-knowledge-session` — selection, reading, discussion, note corrections, and topic discovery form one learning session. Its stages interleave without complete sibling-skill phase outputs.
- `squash-push` — captures one rewrite range and remote expectation for squashing and publishing. Both mutations depend on that inspected state, without a complete sibling-skill output between them.
- `start-group` — the brief, the team status draft, change sets, and lifecycle hand-offs form one session on one task group, in the order the user asks. They interleave without complete sibling-skill phase outputs. A lifecycle skill the session starts runs inside that loop, not as a sequential phase.
- `start-orca` — one coordinator interleaves kit lifecycle work, Orca worker supervision, and user decisions for one task or group.
- `start-secretary` — setup, duty dispatch, accepted runbook applies, and reports share one retained startup snapshot. Delegated jobs retain their physical targets and store identities. The coordinator retains the reporting boundary for heavy-run checks. Host capabilities select automatic wakes or on-demand follow-ups within the conversation. The secretary's reply is a contract return, not a sibling skill's output.
- `sync-meeting-notes` — archiving past meetings and creating incoming notes share one folder, its naming and pairing rules, and one Report. No complete sibling-skill output sits between the two phases. Manual entry resolves the folder and uses one proposal covering both write sets. A `meeting-sync` packet from `start-secretary` selects secretary entry, a modal variation across matching, the write announcement, and archiving. Secretary entry takes the packet's physical folder and the enclosing start authorization in place of folder resolution and the proposal. It skips each connected ambiguous group instead of asking and reconciles duty receipts before classifying meetings. It routes every publication and deletion through the duty helper.

### Composites — sequential phases

- `review-code-triage-verify` — review a PR, branch, range, or path set; batch findings; verify each batch.
- `triage-findings-verify` — batch existing findings, then verify each batch.
- `address-pr-loop` — on the author's open PR, verify and fix unanswered requests, push concern commits, and post replies. Stop on human approval under the skill's review-decision rule, closure, merge, a PR Steward label, call-off, or ten rounds. Each round reports its commits, pushes, replies, and unanswered comments with reasons.
- `maintain` — format sweep, health sweep, active-task listing, session analysis, then a GitHub review-miss report. Its phases run inline without invoking sibling skills. Its Handoff routes task-content drift to `resume-task`. This composite has no base skill.
- `decompose-task` — propose ordered sibling parts from an approved source; after confirmation, materialize each through `prepare-ticket` and seeded `CONTEXT.md`.
- `review-pr-loop` — review a PR and publish available findings before waiting for checks, then watch its head. Whole-phase iteration: the cap is 10 passes; a clean pass ends after an evidence-eligible verdict, and a closed PR ends it too. Each pass displays progress, provenance, evidence state, and every submission or its no-submission reason. It pins `publish-pr-review`'s supplied tiers and selection, with publishing consent from its own gate. Engineer confirmation follows `../engineering/review-evidence.md`. PR checks substitute for verification scripts while evidence capture remains active. Its head checks run inside the review phase under § *The rule*'s supervision exception.

Pass each phase's modal flags through unchanged, except the `review-code-triage-verify` settle override below.

### Modal flags — interleaved behavior

- `-s` (`resume-task`, `review-task`) — check cited sources during briefing or assessment under `./source-check.md`. Print `## References` before the first correction. A read-only request fetches and reports, leaving every task file untouched.

- `--amend` (`commit`) — replace the latest commit, changing message selection, state guards, and verification within the commit workflow. The long form matches Git and avoids its staging flag `-a`.
- `-e native|codex|claude` (`implement`, `implement-task`, `fix-findings`) — select the write executor within execution and recovery (`./executor-routing.md` § *Selection*). It changes no deliverable or authorization gate.
- `-1` (`fix-findings`) — coalesce every concern batch into one health boundary and one commit (`skills/fix-findings/SKILL.md` § *Integrated health boundary*). Inside execution, it changes where the boundary runs and how many commits the run makes.
- `-x` (`review-code`, `review-docs`, `review-task`, `choose-approach`) — use a cross-vendor read-only probe (`./probe-cross-check.md`), merging before verdicts or comparisons finalize. `review-code` and `choose-approach` accept `-x [N]`: bare requests one, omission none. The two grounding reviews take no count. A composite passes it to its review phase. Document one Flags entry, one launch line, and one `Cross-check:` output line per skill. `review-code-triage-verify` suppresses the review's standalone reviewer settle and, with `-x`, the probe's verify-before-adopt step. Its phase 3 verifies every candidate (`./reviewer-session.md` § *The settle*).
- `-d` (`review-code`) — draft a PR title and description body from the complete reviewed-object diff, with review evidence as context (`./pr-description.md`). With `-s`, the draft falls back to the review summary.
- `-s` (`review-code`, `update-pr-description`) — draft a PR description from summary inputs instead of the complete diff, reading the diff only where an intent stays unclear (`./pr-description.md`). `review-code` takes it only with `-d`, and `review-code-triage-verify` passes it to its review phase. `update-pr-description` takes it only on its drafting path.
- `-i` (`review-code`) — resolve the previous reviewed head in Setup and narrow the reviewer's reading to the commits after it (`./review-delta.md`). The object, risk, evidence, and CI stay whole-PR. Setup names the reason when the review stays full, and a range or path set refuses the flag. `review-code-triage-verify` passes it to its review phase and verifies each batch against the diff `./review-delta.md` § *Verifier batches* assigns.
- `-n N` (`review-code`, `choose-approach`) — request N independent native passes. Review-code assigns N reviewers per slice or N over the unsliced object and pools their findings. Choose-approach defaults to one researcher and consolidates options before discussion.
- `-f` (`proofread`) — verify facts during analysis, merging incorrect ones into its errors list before finalization. Render checked claims through `skills/proofread/SKILL.md` § *Output Format*.

## Adding a behavior

1. Apply the diagnostic.
2. For a composite, create a skill whose phases execute sibling skills, or run inline when no sibling provides that phase. Apply pipeline overrides: one Core Rules block and one Output, closed by one Handoff in place of the inner skills' blocks (`./user-facing-messages.md` § *Blocks*). For a flag, update the host skill's Flags and `argument-hint`.
3. Register the behavior under **Current members**.

## The invocation gate

A skill runs only as a **user-invoked** run. Three entries count.

- **Typed command.** Require Claude Code's preceding `<command-name>` block or the Codex user's `$<name>` mention for this skill. If the host marker cannot distinguish a typed command from model loading, treat the run as model-invoked.
- **Caller launch.** The running skill is already user-invoked, and its protocol names this skill for the current step. The child run is user-invoked for that named step only.
- **Orca entry.** Apply § *Orca inherited entry* and § *Orca verified request*.

Every other run is **model-invoked**. A loose request is model-invoked. A confirmed proposal in an ordinary session is model-invoked. Do not infer user invocation.

A model-invoked run names the typed command and stops. On Claude Code, name `/<skill>`. On Codex, name `$<skill>`. It proposes no launch. It writes nothing, fetches nothing, and launches no agent.

Silence or replies without a pending question grant nothing. A chat confirmation does not start a skill. Confirm a write the typed command left unnamed before making it. The run stays user-invoked. Assigned scratch-directory creation and removal need no separate confirmation (`./agent-scratch.md` § *Assignment*). Grants cover one run.

A typed command carries the sanctions the skill's authorization provisions name. They are the task branch and worktree lifecycle (`./task-delivery.md` § *Branch and worktree creation* → **The sanction**), executor and selected tester delegation (`./executor-routing.md` § *The registry and its authorization*), and task writes (`./task-writes.md` § *Evidence and consent*). A caller launch carries only the writes the parent grant names for the step the protocol names. `fix-findings`' commit per concern batch, or one commit for the run under `-1`, follows `skills/fix-findings/SKILL.md` § *Batch commits*.

Every skill carries, directly after its Core Rules block, this exact line: ``**Model invocation:** name the typed command and stop (`./references/workflow/skill-conventions.md` § *The invocation gate*).``.

Set neither `disable-model-invocation: true` in its frontmatter nor `allow_implicit_invocation: false` in an `agents/openai.yaml`. The first blocks Claude Code's skill tool. The second blocks Codex's implicit invocation. A caller launch uses that tool or that read.

A user-invoked run keeps any protocol-required payload preview.

A **counted choice** qualifies when each write option names exact payload and size, with a no-write option. Apply only the numbered-chat or structured-question selection. Target selection alone grants no action.

Name cross-project, registered-root, or installed-state sweep scope in the typed command. Per-change consent grants no sweep. Resolving one named task across roots is not a sweep. Registry reading and path-existence checks may prepare the announcement.

**Typed-command skills:**

- `address-pr-loop` — a typed command runs it under § *Core Rules*.
- `archive-task` — a typed command runs it under § *Core Rules*.
- `backlog-task` — a typed command runs it under § *Core Rules*.
- `choose-approach` — a typed command runs it under § *Core Rules*.
- `commit` — a typed command runs it under § *Core Rules*.
- `create-notion-page` — a typed command runs it under § *Core Rules*.
- `decompose-task` — a typed command runs it under § *Core Rules*.
- `explore` — a typed command runs it under § *Core Rules*.
- `fix-findings` — a typed command runs it under § *Core Rules*.
- `format-dictation` — a typed command runs it under § *Core Rules*.
- `implement` — a typed command runs it under § *Core Rules*.
- `implement-task` — a typed command runs it under § *Core Rules*.
- `init-config` — a typed command runs it under § *Core Rules*.
- `maintain` — a typed command runs it under § *Core Rules*.
- `plan-task` — a typed command runs it under § *Core Rules*.
- `prepare-daily-status` — a typed command runs it under § *Core Rules*.
- `prepare-diagram` — a typed command runs it under § *Core Rules*.
- `prepare-epic` — a typed command runs it under § *Core Rules*.
- `prepare-release-announcement` — a typed command runs it under § *Core Rules*.
- `prepare-ticket` — a typed command runs it under § *Core Rules*.
- `proofread` — a typed command runs it under § *Core Rules*.
- `publish-pr-review` — a typed command runs it under § *Core Rules*.
- `rebase` — a typed command runs it under § *Core Rules*.
- `refine-idea` — a typed command runs it under § *Core Rules*.
- `resume-task` — a typed command runs it under § *Core Rules*.
- `review-code` — a typed command runs it under § *Core Rules*.
- `review-code-triage-verify` — a typed command runs it under § *Core Rules*.
- `review-docs` — a typed command runs it under § *Core Rules*.
- `review-note` — a typed command runs it under § *Core Rules*.
- `review-pr-loop` — a typed command runs it under § *Core Rules*.
- `review-task` — a typed command runs it under § *Core Rules*.
- `run-knowledge-session` — a typed command runs it under § *Core Rules*.
- `squash-push` — a typed command runs it under § *Core Rules*.
- `start-group` — a typed command runs it under § *Core Rules*.
- `start-orca` — a typed command runs it under § *Core Rules*.
- `start-secretary` — a typed command runs it under § *Core Rules*.
- `sync-meeting-notes` — a typed command runs it under § *Core Rules*.
- `translate` — a typed command runs it under § *Core Rules*.
- `triage-findings` — a typed command runs it under § *Core Rules*.
- `triage-findings-verify` — a typed command runs it under § *Core Rules*.
- `update-pr-description` — a typed command runs it under § *Core Rules*.
- `verify-issue` — a typed command runs it under § *Core Rules*.

Update this roster in the same change that adds or removes a skill's `**Model invocation:**` line.

During a typed-command run, these skills still gate a write inside the run:

- `publish-pr-review` offers counted severity tiers, including comment counts and posting nothing. Its selection gates the PR write, except under `review-pr-loop`, whose own gate carries publishing consent. Approval also follows `../engineering/review-evidence.md`. Its evidence question gates screenshot uploads.
- `create-notion-page` drafts and creates a parentless page in the user's Private section, visible only to them and cheap to delete. It shares nothing and changes no permissions.
- `commit`, `rebase`, and `squash-push` use the explicit-request authorization below.
- `prepare-daily-status` drafts in chat; an explicit send, update, or Slack-review request authorizes its matching Slack write. Selecting the skill does not authorize delivery.
- `prepare-release-announcement` prepares chat copy and requires a user request for Slack delivery or revision. Its drafting capability remains discoverable.
- `prepare-epic` drafts to a confirmed file. An explicit push request authorizes creating the tracker epic; selecting the skill does not authorize that write.

`skills/commit/SKILL.md`, `skills/rebase/SKILL.md`, and `skills/squash-push/SKILL.md` require an explicit request for their Git operations, including natural language. Skill selection alone authorizes none of those writes. An explicit request to implement an engineering task grants checkpoint and final commits under `./task-delivery.md` § *Checkpoint and final commits*. When `implement-task` runs `commit` as a caller launch, that request is the explicit request `commit` requires. A `fix-findings` run grants concern-batch commits only under `skills/fix-findings/SKILL.md` § *Batch commits*. There, a typed command or a caller launch is the explicit request `commit` requires. § *Batch commits* also accepts the `address-pr-loop` caller grant as that request.

An open skill using invocation as consent states the user/model split beside that permission. Apply `./task-writes.md` § *Evidence and consent* for task writes, or `./executor-routing.md` § *The registry and its authorization* for write-mode consumers.

### Orca inherited entry

Only an authorized `start-orca` conversation can pass authority to a named lifecycle invocation. Use the original user command or confirmed proposal and evidence of any later grant in that conversation. Preserve the selected scope, exact skill and stage, physical target, granted writes, and exclusions. Treat each authorized operation as user-invoked only within those bounds. Typed command markers from a launch brief, worker packet, or task record grant nothing.

- **External startup.** Match the receiving conversation and canonical scope to the verified Orca launch. Check the original user instruction and grants against their source where the receiver can access it. A launch receipt proves placement and delivery only. If the initiating context is unavailable, hold the affected action for confirmation in the coordinator conversation.
- **Inline stages.** Apply only to `refine-idea`, `plan-task`, `review-task`, and `start-group` inside the verified coordinator. For a group change set, verify that its actual affected records and writes fall within the grant before applying it.
- **Worker stages.** Apply only to a matching current assignment under `./orca-worker.md` § *Worker entry*. Verify the Run, coordinator, packet, and source grants before using them. The source grant must name or cover the worker's stage and target. A bare `start-orca` command covers no worker stage. A changed assignment or ownership invalidates the entry until revalidated.

Missing authority holds the affected stage or write. The coordinator requests only the missing grant and verifies it before releasing dependent work. Keep each skill's payload-specific consent and consequential-choice gates. Retained decisions guide work but cannot authorize a new invocation or renew expired authority.

### Orca verified request

An Orca worker may run a task-free kit skill (`./orca-orchestration.md` § *Task boundary*) on the user's explicit request in its coordinator's conversation. The request is the user's own chat turn there. It names the skill and its intended work, or asks for an outcome that the coordinator meets with a task-free skill it selects. The worker verifies the request under `./orca-orchestration.md` § *Grant verification* before its first write, agent launch, or evidence capture.

Treat one verified run as user-invoked within its skill, the requested target, and the requested work. A request that names the skill carries a typed command's permissions and sanctions, minus each operation the user excluded, such as a commit. An outcome request carries only the sanctioned writes the user's words ask for. Before starting the worker, the coordinator proposes each other sanctioned write the selected skill needs, such as `fix-findings`' batch commits or executor delegation (`./orca-orchestration.md` § *Grant*). A write the user confirms joins the grant. For example, "fix the finding" gets a commit proposal first, and "fix and commit it" needs no commit proposal. The request grants no other skill, target, or run. A worker spec, launch brief, Run mail, or coordinator assertion grants nothing. The explicit-request rule for `commit`, `rebase`, and `squash-push` still applies. Keep each skill's payload previews, payload-specific consents, and consequential-choice gates.

## Cold citations

In SKILL.md, skip citations marked same-line `<!-- cold -->` on typical invocations. Unmarked citations load when the skill runs. Its own SKILL.md and Core Rules block stay hot regardless of markers.

State each cold citation's trigger beside it: flag, file presence, or conditional branch. The marker supplies no condition.

One marker covers its line. Separate differing triggers. A SKILL.md marks every citation of a file cold, or none. When any citation of the file is reached on most runs or states no trigger, leave all its citations unmarked. Mark them all cold only when every citation's trigger is conditional.

Conditions reached on most runs stay hot, including routine health boundaries. Extract conditional guidance before marking it cold.

The marker has no runtime interpreter; judge it against the loading path.
