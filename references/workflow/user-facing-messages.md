# User-Facing Messages: Markers, Blocks, and Surface Adapters

Markers, Blocks, and Surface adapters govern final chat responses, progress updates, PR comments and descriptions, and Jira drafts. They fix visual grammar and ordering; Handoff also fixes what each slot admits. Each skill's Output owns its content. Those sections exclude questions, approvals, refusals, errors, and internal returns. Only § *Coordinator attention requests* formats user questions and actions in the Orca coordinator conversation. A run that asks through a question dialog still renders its Output and, where the skill closes with one, its Handoff (§ *Blocks*). Plain wording has its own scope, set in `../../CORE_RULES.md` § *Communication*.

## Plain wording

Plain wording's scope and exclusions are in `../../CORE_RULES.md` § *Communication*. This section owns its drafting rules, which add no marker or Handoff requirements:

- Before saving or returning a draft, revise its wording under these rules. State the actor's action or observable result directly. Prefer ordinary verbs and literal relationships to nominalizations and unnecessary abstractions.
- Remove repetition, artificial contrasts, staged emphasis, candor framing, and closing restatements when they add no meaning.
- Replace structural metaphors with the relationship they describe. Keep necessary technical terms; use context rather than a replacement dictionary.
- Compare the revised draft with its source. Preserve facts, conditions, permissions, comparisons, uncertainty, negation, thresholds, identifiers, and logical scope. Add no claims or recommendations.
- Preserve quotations, commands, code, required formats, recorded decisions, delivery identifiers, and explicitly requested tone or language. When adapting source text, preserve its intended tone and simplify wording the request does not require verbatim.

Wording examples; § *Blocks* still governs Handoff structure:

- Handoff Know: “Release is approval-gated; the staging test result is not yet verified.” → “Release requires approval. The staging test result has not been verified.”
- PR comment: “The retry seam may double-submit on timeout; gate retries on idempotency to protect the payment path.” → “Retries after a timeout may submit the payment twice. Require idempotency before retrying.”

## Finding entry wording

When preparing a new review finding for people, keep the raw return and draft a separate finding under § *Plain wording*. Compare it with its source before accepting the wording: preserve severity, locator, the `Pre-existing` label, recommendation, impact, certainty, and every distinct claim. Change wording without inferring a new fix or cause.

Prepare once before triage, verification, or publication, even when chat display waits. Apply this also to candidates first raised during verification, before the session verifies and adopts them. Preparation assigns no verdict and adopts no candidate.

Downstream copy rules preserve the prepared text. Their existing marker, corroboration, and verdict transformations still apply. Existing findings imported from a report, PR, file, or pasted list retain their wording.

## Markers

A marker is a text label with a fixed emoji before it. The pair reads the same on every host without color; the emoji never stands alone, and the label never takes another emoji.

- Severity: `🔴 Critical`, `🟡 Major`, `🟢 Minor`. Meaning: `../engineering/review.md` § *Calibrate Severity*.
- Progress and outcome: `🔵 In progress` for launched or still-running work; `⏳ Queued` for work waiting for its turn to start; `⚠️ Silent` for a watched background command whose measured silence has reached its interval (`./delegated-waiting.md` § *How to wait*); `✅ Complete` for collected work.
- Informational PR note: `🔵 FYI`.
- Fact verification: `✅ Verified`, `❌ Incorrect`, `⚠️ Unverified`.

Each item carries exactly one marker, at its start. A finding whose source supplies no severity takes none, keeping its locator and text verbatim. No other emoji, ANSI code, or host color carries meaning.

**Legacy prefixes.** Findings written before this contract, PR comments included, open with `Critical:`, `Major:`, `Nit:`, `Optional:`, or `FYI:`. Accept them on input. Earlier chat output also emitted the emoji-plus-label form `🔴 **Critical:**`; accept that too. One recognized prefix or marker is the whole leading run of severity emoji, label, bold markup, and colon, in any combination. It counts only when it carries an emoji or a colon and is followed by whitespace or a delimiter. Before rendering or publishing, remove that whole run, then attach the canonical marker; the text after it stays verbatim.

- `Critical:` renders `🔴 Critical`; `Major:` renders `🟡 Major`.
- `Nit:` and `Optional:` render `🟢 Minor`.
- `FYI:` renders `🔵 FYI`.

`findingMarker` in `scripts/review-misses.ts` mirrors the severity and FYI markers and their legacy prefixes. Keep it in sync when changing them.

## Blocks

- **Headline.** Optional. One sentence, outcome first.
- **Finding entry.** The marker, then `(Pre-existing)` where the finding carries that label (`../engineering/review.md` § *Pre-existing findings*), then the locator in backticks (`file:line`, or the locator the workflow names), the text retained under § *Finding entry wording* with its recommendation and impact verbatim, then the verdict or note when the workflow carries one. One entry per issue, never collapsed, ordered by severity where the workflow fixes no other order. Example: 🟡 Major `src/export.ts:42`: rows load into memory before streaming; stream from the cursor; large tenants time out. Confirmed: the loop awaits `toArray()`. A labeled entry opens 🟡 Major (Pre-existing) `src/export.ts:42`, then its text.
- **Progress line.** Launched or still-running work takes `🔵 In progress: <action> <target>`. Example: `🔵 In progress: reviewer on abc1234...HEAD`. A silent background command takes `⚠️ Silent since <time>: <action> <target>; last output: <last output line>; activity: <verdict and evidence>`. Fill `<time>` and `<last output line>` under `./delegated-waiting.md` § *How to wait*. Fill `<verdict and evidence>` from that section's activity check. Its verdicts are `silent but working` with the signal that moved, `no activity` with its evidence, `sample unavailable`, and `activity not yet measured`. Collected work takes `✅ Complete: <what finished>`.
- **Fact ledger.** One line per checked claim, each claim once, quoted: `✅ Verified: "<claim>" (<evidence>)`, `❌ Incorrect: "<claim>" is <corrected fact> (<evidence>)`, `⚠️ Unverified: "<claim>" (<missing evidence>)`.
- **Settled without asking.** A `**Settled without asking**` lead line, then one line per choice between viable alternatives that the run settled itself. Each line names the choice, the main alternative it rejected, and the reason. Omit a choice whose rejected alternative would fail the requirement, since that alternative was never viable. The list includes choices that delegated agents report to the run. Place the block in the final response's body, before the Handoff. Omit it when the run settled no such choice. Example: `- Export batching: stream from the cursor, not offset pages; offset paging rescans earlier rows on large tenants.`
- **Handoff.** Chat only: the last element of the final response that renders the skill's Output, whatever ended the run. A response that only asks a question, requests approval, refuses, or reports an error renders no Output and carries none. A question dialog under `../../CORE_RULES.md` § *Ask Before Assuming* is a tool call inside the run, not a separate response. The closing dialog asks the run's closing question list under that section's rule 9. Print the Output body, its question list included, before the closing dialog. Compose the Handoff after its answers arrive and keep it the last element of the final response. When the host rejects the closing dialog and ends the turn, open the run's next response with its Handoff. That Handoff lists the asked closing questions as declined under Awaiting you. Print the question list once; the Handoff carries only what the closing dialog left open. The skill's Output reports the answers to a dialog asked earlier in the run. A `**Handoff**` lead line opens it, then one `- **<Slot>:**` item per non-empty slot, in the order Done, Know, Awaiting you, Next. Omit an empty slot. The skill names what fills each slot. A skill that another skill runs as a step prints no block; the run the user invoked composes one for the whole run, a composite's pipeline included (`./skill-conventions.md` § *Adding a behavior*). A Handoff that names `/squash-push` or `/rebase` tells the user to start it in a fresh session: `/clear` on Claude Code, `/new` on Codex. Resume a rebase paused in this session here.
    - **Done:** at most three bullets. Each names an outcome of the run and points at the body section holding its detail, repeating none of its entries.
    - **Know:** only items that change the user's next action. Draw them from what was verified versus not run, surprises and risks, and where the work sits: branch, uncommitted changes, PR, the task's handoff token. After the closing dialog, say for each of its answers whether it was written to a file, naming the file, or remains only in the conversation. A skill with a write surface applies an answer under its own write rules before composing the Handoff. A skill that writes no file leaves the answer in the conversation.
    - **Awaiting you:** decisions that block further work, kept apart from optional next steps. Where the body carries an Awaiting decision bucket, point at it and repeat none of its options. After the closing dialog, keep each question the Output lists as awaiting the user unless the dialog answered it. Point at those questions' entries rather than the whole bucket.
    - **Next:** two or more alternative routes render as nested options lettered A, B, C. Each option gives its pros and cons; exactly one carries `(recommended: <reason>)`. A single route collapses to one line; invent no alternative (`../../CORE_RULES.md` § *Ask Before Assuming*). Steps that all apply, or that follow in order, are not alternatives: list them plainly ahead of any lettered options, each with its own command in backticks.
        - **The proposal line** sits directly above a closing command that names a skill. Compose its question from the target skill's `SKILL.md` authorization provisions and proposal gate, including required sweep scope. Name the skill, its arguments, and all sanctioned writes, Git mutations included. Close with the confirmation word under `./skill-conventions.md` § *The invocation gate*. Where the closing command follows plain steps, the proposal names those steps as its condition. A confirmation given before they are done asks about them instead of launching. A confirmation opens the run through that section's second door; the agent then starts the skill itself with those arguments, through the skill tool on Claude Code or by reading its `SKILL.md` as implicit invocation does on Codex. A closing line that is not a skill command, such as a shell command, a push request, or a request form, carries no proposal line; the owning skill's own gate governs it. Rule 9 of `../../CORE_RULES.md` § *Ask Before Assuming* exempts the proposal line from the closing dialog.
        - **The closing command** is the command that applies the selected, recommended, or sole route, after any plain steps. It sits on the slot's last line, in backticks, for a cold reader. A single route keeps the same two lines, proposal and command, below its one line. A task-bound command carries the handoff token `./task-layout.md` § *One task, one flat folder* fixes. Where its skill resolves the session's task (`./task-layout.md` § *Discovery rules for skills*), the command prints bare and that handoff token goes in Know; the bare command relies on the token, which a cold reader appends. A command addressing another task keeps its token.

Example, closing an implementation run:

```markdown
**Handoff**
- **Done:**
    - CSV export streams rows from the cursor (see Changes).
    - A regression test covers a 50k-row tenant (see Verification).
- **Know:** Unit suite green; the e2e suite was not run. Changes sit uncommitted on `feat/csv-export`.
- **Next:**
    - Stage the change: `git add -p`.
    - Commit it: `/commit`.
    - A. Review the branch before pushing (recommended: the change touches the download flow, and the review traces its callers): `/review-code`. Pros: catches a defect before it lands. Cons: about fifteen minutes.
    - B. Push right after the commit: `git push`. Pros: the work lands now. Cons: a defect found later needs a follow-up commit.
    - Once committed, review `feat/csv-export` against `main` with `review-code`? It saves evidence under `~/.local/state/agents-kit/review-evidence/` and may build and start the app in a disposable checkout. It posts nothing. Say go.
    - `/review-code`
```

## Coordinator attention requests

In `start-orca`, and in an Orca coordinator that starts workers under `./orca-orchestration.md`, use `⏸️ Awaiting you: <affected task, group, or worker Task>` when the user must decide, grant permission, or take an action. State the exact decision or action, what waits, what independent work can continue, and how to answer here. Apply existing consent and evidence gates to the content.

An attention request is chat text in the coordinator conversation, posted as soon as the decision or action is needed. It opens no question dialog. It is exempt from three parts of `../../CORE_RULES.md` § *Ask Before Assuming*: the question-tool channel, finishing independent work before asking, and the closing question dialog. The section's other rules still govern the request's content. This applies to every user question in either coordinator's conversation. That includes a question from a skill the coordinator runs inline, such as `refine-idea`, `review-task`, or `plan-task`.

Use the progress and outcome markers under § *Markers* for running work and collected returns. Name what finished. A collected worker result does not assert task acceptance. Report waits on workers, CI, or other dependencies as status unless the user has an action to take.

Only the coordinator formats these requests in its conversation. Create no other notification surface. Internal returns and standalone skill outputs keep their own formats.

## Coordinator status reports

In `start-orca`, open each timed status with `Status: <task or group> at <time>`. Then give three labeled parts in this order:

- **Work:** each current item with its task, its stage, and a progress marker under § *Markers*. Stages are refinement, planning, plan review, implementation, and review. Mark work collected since the last status `✅ Complete`.
- **Awaiting you:** each open attention request, named by its task and its existing question identity, such as its `GQ<n>` entry or Orca question. Point to the original request instead of asking again.
- **Blockers and changes:** important blockers, failed checks or timer sends, held work, and other changes since the last status.

Write `none` for an empty part. A status asks nothing new. Post each attention request when its need arises; never hold one for the next status. A status appears only in the coordinator conversation and adds no notification surface.

## Surface adapters

**Final chat.** A headline first where the skill's Output declares one, then the blocks in the skill's Output order, then the Handoff block where the skill closes with one. Lists, never tables (`../../CORE_RULES.md` § *Communication*). Findings render as finding entries with canonical markers, a legacy prefix normalized first.

**Intermediate progress.** One progress line per update while delegated or long-running work is in flight (`./delegated-waiting.md` § *How to wait*). Per-finding text and verdicts wait for the final response; aggregate counts may appear in progress lines.

**GitHub PR review comments.** Each inline comment body, and each body entry for an unanchored finding, opens with its marker: `🔴 Critical` or `🟡 Major` by the finding's severity, `🟢 Minor` for minor findings, `🔵 FYI` for improvements. Any `(Pre-existing)` label follows the marker, then the preserved text and notes. Attribution, verdict, and tier gates stay with `skills/publish-pr-review/SKILL.md`.

`findingMarker` in `scripts/review-misses.ts` reads the `(Pre-existing)` label only where it opens the text after any marker, a sanctioned copy per `references/maintenance/repository.md` § *Consumer lists*.

**GitHub PR replies.** Answer the reviewer's specific point in plain Markdown. Replies from `../../skills/address-pr-loop/SKILL.md` end with its model and linked skill marker as the final paragraph.

**PR descriptions.** Any Task and link header first, then the explainer sections in `./pr-description.md` (only when drafting a PR description). No markers, no review verdict, no AI footer.

**Jira task drafts.** The ticket structure of `./ticket-format.md` in plain Markdown that pastes into the Jira editor: headings, paragraphs, and `-` bullets, Acceptance Criteria included (`./ticket-format.md` § *Hard rules*). No markers appear in a ticket body.
