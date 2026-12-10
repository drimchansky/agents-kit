---
name: maintain
description: Reports agents-kit format, task health across roots, install drift, uncommitted work, leftover worktrees, session misbehavior and possible GitHub review misses. Confirms changes except .maintain-last-run and .review-misses-last-run. Never commits.
argument-hint: '[kit path and/or task-root path — defaults to the registered roots]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.

**Model invocation:** requires a confirmed proposal (`./references/workflow/skill-conventions.md` § *The invocation gate*).

Run five phases in order: kit task-format sweep, health sweep, active-task listing, session analysis, and review-miss reporting. Work on task envelopes, lifecycle bookkeeping, store artifacts, and session logs. Read GitHub pull requests the authenticated user reviewed or authored only after the user answers yes to Phase 5's question on that run. Handle task-content drift in the Handoff's Next under `resume-task`. Run the maintenance phases without loading a domain pack or invoking another skill.

Report first. Apart from assigned scratch-directory creation and removal (`./references/workflow/agent-scratch.md` § *Assignment*), only the `.maintain-last-run` and `.review-misses-last-run` markers update without a confirmation of their own, as derived run metadata. Preview and confirm every other mutation separately, or hand it off: format fixes, archive moves, installation, worktree removals, findings-file writes, and folder removals. Detection authorizes reporting, never automatic document edits or deletion.

The only Git writes are confirmed removal of spent task worktrees and their branches, or recorded branches whose worktrees are gone. The removal predicate may first run `git fetch origin <default-branch>`, updating only that remote-tracking ref. Never add, commit, push, checkout, stash, or revert in any repository. Report dirty paths for the user to handle.

Every phase runs inline under its cited contracts. Print one progress line (`./references/workflow/user-facing-messages.md` § *Blocks*) per phase and retain every confirmation gate. Consolidate findings in **Output**, closed by one Handoff block. Apply only the phase-specific overrides below.

## Setup — resolve targets

Resolve and existence-check targets, then print one setup line with paths and labels for the kit root, every task root, and the three install homes `~/.claude`, `~/.codex`, and `~/.gemini/config`. Include the GitHub reads of PRs the authenticated user reviewed or authored, and say they wait for Phase 5's own question on every run. Name both automatic marker writes under `~/.local/state/agents-kit/` (`.maintain-last-run` and `.review-misses-last-run`) and the `git fetch origin <default-branch>` the removal predicate may run in the kit repository. A model-invoked run asks this scope proposal as a question and waits for confirmation before any sweep (`./references/workflow/skill-conventions.md` § *The invocation gate*). A user-invoked run has passed this gate. Both retain the per-item confirmations above and Phase 5's question. Read `./references/workflow/task-store.md` § *The root registry*.

- **Kit root:** use the source checkout, with an argument holding `setup.ts` overriding configuration. When resolving the configured checkout, apply `./references/workflow/task-store.md` § *Resolving `<kit-root>`* without its plugin fallback. No installed home or plugin root can substitute: later phases act on the checkout's task store and Git state.
- **Task roots:** use all configured `taskRoots` with their labels; other path arguments add task roots. Report absent registered paths as skipped for scanning. Pass them to the Phase 2 task check so it can check archive destinations.

Without configuration, name `~/.config/agents-kit/config.json` and `/init-config`, then continue on the kit's canonical root (`./references/workflow/task-layout.md` § *One task, one flat folder*). With no kit root either, say so and stop. Do not guess task roots.

Keep both markers and session-findings files under the state directory named in the proposal. Neither task roots nor the configuration directory hold this state.

Phase 2 always checks `~/.claude`, `~/.codex`, and `~/.gemini/config`; these are fixed install homes, not arguments or questions. Report an absent home as uninstalled. When `${CLAUDE_PLUGIN_ROOT}` is an absolute path, the plugin manages `~/.claude`: leave it out of the install check and report it as plugin-managed.

## Phase 1 — Format-conformance sweep (kit)

Sweep only `<kit-root>/.agents/tasks/`, including its groups. Other registered roots receive Phase 2 detection, not format transforms. An absent canonical root means no sweep; report the absence, not a clean result.

**Derive the format at run time** from `./references/workflow/`:

- `task-layout.md`, `task-goals.md`, `task-observations.md`, `task-approaches.md`, `task-history.md`, `doc-task-files.md`, and `task-siblings.md` for folder and role-file shapes.
- `task-archiving.md`, `task-backlog.md`, and `task-store.md` for containers, store files, and § *Shared group context*.
- `task-lifecycle.md`, `task-authorship.md`, and `task-result.md` for status, per-file write rules, and the result's Current state, record keys, and format marker.
- `context-schema.md`, `ticket-format.md`, or `acceptance-criteria.md` when classifying their internal shapes.

Use those sources, not remembered formats. Surface any expected rule without a documented home; do not enforce it. Legacy names below are the sole recognition exception.

**Classify** top-level directories and task leaves inside groups at every depth. A directory without role files is a group when it holds `GROUP_CONTEXT.md` or **holds a task** under `./references/workflow/task-destinations.md` § *A matched project area*. Count archived and backlogged descendants for occupancy. Archive/Backlog containers, matched case-insensitively, are traversed as containers rather than classified as tasks.

A group is not migrated, renamed, or proposed for removal. Report it only for an unsupported shared-prose file under needs-judgment below; otherwise print nothing for it. A group with `GROUP_CONTEXT.md` remains a group even without tasks, whether registered or not.

Assign each task folder exactly one label:

- **conformant:** matches the derived format; absent optional files are permitted.
- **structurally-fixable:** only lossless, content-free transforms are needed. Rename role files, normalize case, repoint within-folder role links, or normalize a container's case when no distinct canonical container exists. Apply container normalization at every reached depth, including groups.
- **needs-judgment:** content must be derived, remapped, or deleted; a distinct destination file collides; or classification remains uncertain. Examples include assigning goal IDs, extracting criteria, changing status, stripping headers, and creating Current state. Unsupported shared prose such as `PROJECT.md` is reported against its group. Two distinct containers of one kind, such as `archive/` and `Archive/`, also require judgment; leave both intact.
- **stray:** no task content, role file, renameable legacy suffix form, or nested task exists. Flag for removal, never auto-delete. A `GROUP_CONTEXT.md` group cannot be stray.

**Judgment takes precedence:** leave the whole folder untouched when any judgment issue exists, even if some structural fixes are straightforward.

Permitted transforms:

- Match `*.plan.md`, `*.result.md`, and `*.ticket.md` by suffix, independent of the folder's slug. Rename case variants to their current role names.
- Rename `spec.md` or `*.spec.md` only when already goal-shaped; otherwise classify needs-judgment.
- Repoint every header and in-body link naming a renamed file or reaching this folder's own role file without its `./`-relative role name. Include plan-step result links. Preserve anchors verbatim, surrounding prose, and cross-folder targets. The sole label change is `**Spec:**` to `**Goals:**`.
- Leave lifecycle-conformant prose placeholders in link headers alone; do not invent links to absent files.
- Treat a case-only path alias as a rename, not a collision. Use a temporary name if the filesystem requires it. A distinct destination file remains a collision.

Preview all operations as concrete `old → new` lines. On the phase's single confirmation, apply exactly that list. Without operations or container renames, skip the gate and continue, carrying judgment and stray findings forward. Declining applies nothing. Delete no content, rewrite no prose or status, and mutate no Git state. Re-running on conformant folders must change nothing.

## Phase 2 — Health sweep (tasks, installs, git, worktrees)

Run the four probes below. Interpret `scripts/health-check.ts` JSON through `./references/scripts/health-check.md`, including `unreadablePaths`. Findings do not establish coverage; `scanned` is a floor when `unreadable` is non-zero. Detection changes no disk content; the three confirmed gates below are this phase's only content writes.

**Tasks:**

```
node <kit-root>/scripts/health-check.ts --task-max-kb <KB> <kit-root>/.agents/tasks <every resolved task root>
```

Pass all roots in one run, including the kit's canonical root exactly once regardless of registration. Read the folder budget from `./references/workflow/task-layout.md` § *One task, one flat folder*. Pass its current value; retain the script's default stale threshold by omitting `--stale-days`.

Attribute each finding by its absolute `root`, never its basename-prefixed display `path`. Report ages with the caveat that `.md` mtimes reset on cloning or bulk touches; youth is not evidence of recent work.

**Installs:**

```
node <kit-root>/scripts/health-check.ts --installs <kit-root> ~/.claude ~/.codex ~/.gemini/config
```

Read marker-owned comparisons and kit items wholly absent from each home. User-installed paths remain outside comparison; classify reported conflicts under the setup-rerun gate below. A markerless home receives one `never installed` line, including any conflict, rather than a finding per kit file.

An installed home also reports drift in its always-on core rules. In `~/.claude`, that covers the rule file `rules/agents-kit-core-rules.md` and the Explore/Plan `SubagentStart` entry in `settings.json`. In `~/.codex`, it covers the marked core-rules block in `AGENTS.md` and a non-empty `AGENTS.override.md` that hides it. In `~/.gemini/config`, it covers `rules/agents-kit-core-rules.md` with its `always_on` frontmatter. A missing hook entry often means a synced `settings.json` copy replaced the installed one.

**Uncommitted work:** read `git worktree list --porcelain` once from the kit root for this probe and the husk probe. Run `git -C <root> status --porcelain` for the kit, each task root inside a repository, and every listed linked worktree. Deduplicate paths already covered. Include worktrees belonging to no kit task. A root below a repository's top level still reports that repository. Report dirty paths only.

When explaining where a task's working changes reside, consult `./references/workflow/task-delivery.md` § *Branch and worktree creation*; status detection itself needs only the listing.

**Worktree husks:** candidates come from two sources:

1. Every linked worktree in that same listing, wherever located. Its first entry identifies the main checkout; do not reconstruct moved worktree paths.
2. Existing branches recorded in kit tasks' result Current-state `**Pointers:**` lines that no listed worktree carries. Traverse the kit's groups and lifecycle containers as in Phase 1. Unrecorded branch-only entries are not candidates.

With no candidates, report `none` and load no delivery or terminal-state contracts. With candidates, apply `./references/workflow/task-delivery.md` § *Branch and worktree creation* and § *Repo delivery declarations*. Resolve each branch token to kit task folders, including archived ones: exact folder name for `<slug>`, the declared reverse mapping for `<name>`. Report ambiguous matches first, naming all folders, and leave the entry untouched. Report no-match entries as outside this sweep and leave them alone. Branch-only candidates originate in their recorded task folders.

Read terminal states from `./references/workflow/status-transitions.md` at run time.

Judge matched candidates only under `./references/workflow/task-delivery-edges.md` § *Removal*, including its missing-worktree handling. An entry neither merged nor terminal is live work and omitted. Report terminal-but-unmerged entries without offering removal. Where `./references/workflow/task-delivery-edges.md` § *Removal* gives such an entry its missing-PR-head refusal, report that refusal as the entry's reason. Other failed predicates yield `not removable (<predicate>)`; only candidates passing the removal checks reach the gate. This contract loads only when candidates exist. <!-- cold -->

When the health helper or Node is unavailable, skip both script probes and state why. A non-repository root skips its status line with the reason. Do not report skipped probes as clean.

**Gate — archive the finished tasks.** Read each `done-unarchived` finding's `detail`. When archiving would move a task store or cross stores, report the reason with its store paths and leave the task in place. Send parked tasks to the judgment list for their route out of Backlog (`./references/workflow/task-backlog.md`). For tasks reported as `outside Archive/`, preview the location-relative move from `./references/workflow/task-archiving.md`: `<parent>/<slug>/ → <parent>/Archive/<slug>/`. Check each destination for collision before proposing it. Send collisions and Phase 1 needs-judgment folders to the judgment list. Leave other folders without `plan.md` out of the batch. Report each as finished in place: a recorded-done part without a plan stays in its parent (`./references/workflow/task-siblings.md`).

On one confirmation, pass each previewed task's absolute path to the archive helper in `./references/scripts/task-move.md`. Report any refusal. Declining moves nothing.

**Gate — rerun `setup.ts`.** Withhold this gate when the plugin manages `~/.claude`: `setup.ts` always writes all three homes, so every Claude skill would be listed twice. Report any Codex or Antigravity drift with that reason. Preview drifted paths grouped by home. Before confirmation, warn that `node <kit-root>/setup.ts` replaces installed skills and references (`~/.local/share/agents-kit` for Antigravity) beneath live sessions, including this one. Also warn that it rewrites `~/.claude/rules/agents-kit-core-rules.md`, `~/.gemini/config/rules/agents-kit-core-rules.md`, and the core-rules block in `~/.codex/AGENTS.md`. It also rewrites `~/.claude/settings.json` as reformatted JSON holding the kit's `SubagentStart` entry. Label every drift whose health-check detail names a user action as the user's fix in the preview. A `setup.ts` rerun cannot clear it; see `./references/scripts/health-check.md` § *`--installs` mode* for the cases. Run only on confirmation and only as a whole installation; there is no per-path mode. Declining leaves all three homes unchanged. Retain drift findings in Output either way.

**Gate — remove the worktree husks.** Preview each eligible path, branch, and merge proof; label branch-only entries as having no worktree. Confirm **per item**, never as a batch. Exclude terminal-but-unmerged entries. On confirmation, use the resolved path, checks, order, and unforced commands in `./references/workflow/task-delivery-edges.md` § *Removal*. Branch-only candidates run `git branch -d` alone. Report refusals without forcing cleanup. If worktree removal succeeded before branch deletion failed, report partial cleanup and the surviving branch. Declining removes nothing. With no removable candidate, skip this gate and its contract load. <!-- cold -->

## Phase 3 — List the active tasks

List kit task leaves through Phase 1's group traversal, excluding Archive and Backlog case-insensitively (`task-archiving.md`, `task-backlog.md`). Read terminal states from `./references/workflow/status-transitions.md` at run time and include non-terminal plans. Take `./references/workflow/implement-task-edges.md` § *Existing-task gate* → **Recorded-done check** for each recognized folder without a plan. List each recorded-done folder as `no plan; recorded done` with one file that records it. Other recognized folders without a plan count as active; label them `no plan yet`.

Use paths for grouped tasks whose slugs cannot resolve in an unregistered canonical root (`./references/workflow/task-layout.md` § *Discovery rules for skills*). Omit groups, strays, and needs-judgment folders. This phase only lists the handoff set; it reads no task Domain.

## Phase 4 — Session analysis (Claude + Codex logs)

Inspect recent tool signals and conversational friction, including user corrections without tool failures. The fixed corpora are `~/.claude/projects` and `~/.codex/sessions`, not arguments or questions. Report a missing corpus as an uninstalled host. Reads are detection-only.

**Window.** Read the single ISO date in `~/.local/state/agents-kit/.maintain-last-run`. If absent, empty, or unparseable, use 30 days before today. Report the start date and its source.

**Triage.** Run:

```
node <kit-root>/scripts/session-triage.ts --since <window-start> ~/.claude/projects ~/.codex/sessions
```

Apply `./references/scripts/session-triage.md`; use its grouped `flagged` and `sampled` selections. Leave `--top` at its default. Report the helper's bounds and omissions. If Node or the helper is absent, report the skipped phase.

Compute kit share from `sessions`, expanding `~` in the resolved kit root. A project equals that root, starts with that root plus `/`, or sits under `<kit-root>.worktrees/` to count as kit work. Everything else, including `null`, counts elsewhere. Worktree placement follows `./references/workflow/task-delivery.md` § *Branch and worktree creation*.

**Deep-read.** Launch one read-only probe for each `flagged` or `sampled` conversation under `./references/workflow/agent-fanout.md` and `./references/workflow/probe-engines.md`. Supply every member path; do not widen the selection. Apply these bindings:

- Use only the **native** engine. Never send transcripts through a cross-vendor probe; they must stay with the machine's configured vendor.
- Supply the absolute paths, evidence locators, classes, candidate kinds, diagnostics, and selection source. These are review hypotheses.
- Read the user's request, prior authorization and decisions, assistant response, subsequent recovery, and eventual outcome. Include relevant context before the window. Ignore copied fork history as a new user intervention.
- Classify each reviewed episode as kit-rule defect, execution mistake, environment limitation, expected decision, or already fixed. Cite the governing kit rule for a kit-rule defect. Preserve uncertainty when context cannot establish a verdict.
- A phrase, clarification, or recovered tool error alone establishes no failure. Identify an actual deviation, its consequence, and whether it still needs action.
- Demand cited findings with minimal evidence and a suggested kit fix only when a kit contract caused it. Before returning, replace credentials, secrets, tokens, PII, proprietary payloads, and sensitive path components with `[redacted]`. When redaction erases the useful signal, cite the record/line and paraphrase. The parent checks sanitization again before preview, chat, or file output. A probe finding nothing actionable returns `benign` with its classification; unresolved context returns `uncertain`.

Name every unread selected conversation's member paths: failed or missing probe returns, plus every `remainderPaths` entry. Report uncertain reviews separately. Report `remainder` as conversation groups and `sampleOmitted` as unreviewed sample-eligible groups; do not silently cap paths or claim complete conversational coverage.

**Gate — write the findings file.** Preview the findings themselves: classification, conversation paths, sanitized evidence, and suggested fix. Refuse the write until every excerpt passes the parent's redaction check. Offer one file, `~/.local/state/agents-kit/session-findings-YYYY-MM-DD.md`, with today's date, the window, findings, review outcomes, uncertainty, and remainder/sample omissions. Check existence first; confirmation explicitly authorizes overwrite when the file already exists.

On confirmation, create the state directory if needed and write only that file. Declining writes no findings file; findings still appear in the gate and Output.

**Marker.** After findings are rendered and the gate answered either way, write today's ISO date as the marker's single line. A declined findings-file gate still permits this metadata update. Leave the prior marker intact when the phase was skipped or triage's `unreadable` is non-zero, including both `unreadablePaths` and `unreadableDirs`. Report partial coverage and the unchanged marker. `skippedUnrecognized` is reported but does not hold the marker.

## Phase 5 — Review misses

**Window.** Read the single instant in `~/.local/state/agents-kit/.review-misses-last-run` as the start. If the marker is absent or invalid, including a future instant, use the instant 30 days before the current UTC time. Report the start and which source supplied it.

**Gate — read GitHub.** On every run, model-invoked and user-invoked alike, ask one yes/no question before any `gh` call. Name the searches for PRs the authenticated login reviewed or authored, across every repository that login can read. Also name the reads of those PRs, the window start, and the `.review-misses-last-run` marker write. Confirming the Setup scope proposal or invoking the skill does not answer this question.

On no, run no helper and report `skipped (declined)` in **Review misses**. Preserve the previous marker bytes or leave an absent marker absent. Continue to Output with the earlier phases' results. Never report a declined phase as clean.

**GitHub read.** After a yes, run the helper with a ten-minute overall limit. At the limit, cancel only this invocation's helper and its children. Read its JSON using `./references/scripts/review-misses.md`.

```
node <kit-root>/scripts/review-misses.ts --since <window-start>
```

**Outcome.** A declined gate reports `skipped (declined)`. If the helper fails, times out, is interrupted, or returns missing or invalid output, report `skipped` and the reason in **Review misses**. Identify an unavailable or unauthenticated `gh` or a failed search from the helper's error. Omit review and comment bodies from diagnostics. Continue to Output with the earlier phases' results.

For a valid report with `complete: false`, label it `partial`. Name each affected search or PR and what its `diagnostics` say was missed. Render the available rows and mark totals provisional. Explain that rows may repeat on retry and persistent incompleteness can hold the marker indefinitely.

**Report.** For a valid report, print these three counts from the global `totals` in **Review misses**.

- Teammate threads at a reviewed head on reviewed PRs (`atReviewedHead`), including how many followed an approval (`afterApproval`).
- Teammate threads on the user's own PRs (`ownThreads`).
- Later-round findings on lines with ancestry evidence of earlier coverage (`oldLineFindings`) out of all later-round findings (`laterRoundFindings`).

Give the date-based estimate (`approximateOldLineFindings`) separately. For each entry in `pullRequests`, print one line with its repository and number, role, size in added plus deleted lines, and PR link. Under that line, link every row in `threads` whose `class` is `at-reviewed-head` and label its PR role (`own` or `reviewed`). Omit review and comment text.

State that an old-line finding is only a candidate miss because a newer change elsewhere may have caused it. History rewrites can hide earlier coverage. Delta reviews reduce opportunities to recover older findings. Reposted findings can appear as late findings.

**Marker.** Only after successfully rendering a valid report with `complete: true`, write its exact `until` as the marker's single line. Create the state directory if needed. Write to a unique temporary file in that directory and rename it atomically over the marker. Report a failed write or replacement and remove this run's temporary file if it remains. On every decline, failure, interruption, skipped or partial report, preserve the previous marker bytes or leave an absent marker absent.

## Output

Use lists, not tables. Confine writes to the resolved kit/task roots, listed linked worktrees, state directory, and confirmed installation homes, apart from assigned scratch-directory creation and removal (`./references/workflow/agent-scratch.md` § *Assignment*). Apply the narrower phase-specific scopes above.

- **Targets:** resolved kit and task roots with labels; every absent registered path named as skipped.
- **Format:** `N conformant, M structurally-fixable, K needs-judgment`; each issue and whether fixes applied or were declined. Include strays and unsupported expected rules. Report a missing canonical root as no sweep.
- **Health:** findings grouped by `check`, or `skipped (<reason>)`. Attribute labels from absolute `root`, not the display prefix. Apply lifecycle exemptions from **Archived and backlogged folders** in `./references/scripts/health-check.md`.
  - `stale`: path, plan status, and age with the mtime caveat. Label a folder Phase 3 lists as `no plan; recorded done` as finished in place.
  - `done-unarchived`: path, terminal status, and archive outcome: applied, declined, refused with reason, collision, backlogged judgment item, or finished in place because it lacks a plan or archiving would move or cross stores.
  - `started-in-backlog`: path and live or unjudgeable status; the user decides whether location or lifecycle is wrong.
  - `unknown-status`: plan path and unrecognized value for manual remapping.
  - `legacy-result-status`: result path and value as inert inventory; propose no repair (`./references/workflow/task-lifecycle.md` § *`result.md` — no status field*).
  - `dead-anchor`: checked step whose result link does not reach its step section.
  - `dead-citation`: citing file and target as written, including plain store-document paths. A dead checked-step link also appears under dead-anchor; it is one defect detected twice.
  - `citation-form`: one line per citing file with a count, not one per link. Keep replacement details in the JSON worklist.
  - `goal-id`: the reported defect: a malformed or duplicate definition, or `<code> <id> in <file>:<line>` for an unknown, retired, malformed, outside, or ambiguous reference, or `incomplete-reference-scan in <file>` for an unread file.
  - `result-shape`: group `overfull-result-record` findings on one line per task, naming the task and all its overfull sections. Give each other diagnostic its own line with the file, section, and diagnostic.
  - `no-current-state`: live result lacking its Current-state block.
  - `oversized-task`: affected folder and measured budget.
  - `duplicate-slug`: each colliding folder and its peers, labelled by root; propose no move or rename.
  - `nested-task`: claimed folder and hidden task descendants; propose no move.
  - `coverage`: when unreadable is non-zero, name every absolute `unreadablePaths` entry as unseen coverage and attribute it by path.
- **Installs:** one line per home with drift count, clean, never installed, or plugin-managed, plus installation outcome. Name unreadable paths and qualify coverage; unreadable content cannot support a bare clean verdict.
- **Git:** one line per read tree, identified by its path, with dirty paths or clean. Add this run's subsequent writes, including archive moves, findings, and markers, explicitly labelled as such; no second status read is needed.
- **Worktrees:** each husk's path or `no worktree (branch only)`, branch, merge proof or `terminal, unmerged (report only)`, and outcome. For `./references/workflow/task-delivery-edges.md` § *Removal*'s missing-PR-head refusal, extend that label to `terminal, unmerged (report only; PR head <headRefOid> missing locally, fetch refs/pull/<n>/head)`. Use removed, declined, partially removed with surviving branch, or not removable with reason. Include out-of-scope and ambiguous entries, naming competing folders; report none when no source yields a husk. <!-- cold -->
- **Active kit tasks:** Phase 3's list for handoff, without analysis.
- **Sessions:** window, findings, or skipped reason.
  - `window`: start/date source, scanned files, recognized conversation groups, flagged and sampled counts; telemetry count and diagnostics by kind/path/line; unreadable transcript/directory paths; unrecognized paths; missing corpora. Report unknown and malformed records distinctly from telemetry. Qualify uncertainty instead of reporting a clean scan.
  - `kit share`: `N of M transcript files ran in the kit checkout, R elsewhere (P%)`. N comes from the project comparison, M is scanned, R is M − N, and P is kit percentage.
  - `findings`: one entry per actionable conversation, with classification, host/member paths, classes/candidates, sanitized excerpt or cited paraphrase, consequence, and suggested fix. Use `no kit fix — execution mistake` or `no kit fix — environment limitation` when appropriate.
  - `review outcomes`: every benign or uncertain conversation, selection source, classification, and cited reason. Keep expected decisions and already-fixed episodes visible without presenting them as open kit defects.
  - `remainder`: all member paths of failed/missing probe returns and beyond-top groups, with the helper's remainder count and sampleOmitted count. Distinguish completed uncertain reviews from unread work.
  - `findings file`: written path or declined, nothing written.
  - `marker`: updated date or not updated with skipped/partial-read reason.
- **Review misses:** Phase 5's window and source, totals, PRs, thread links, caveats, and marker outcome. Report skips with their reason, including `skipped (declined)` for a declined gate, and partial reports with diagnostics and provisional totals.
- **Deferred (not yet wired):** memory GC, including deduplication of memory silos and the `MEMORY.md` index, awaits a procedure. Run no store-index refresh; no standing listing artifact exists (`./references/workflow/task-store.md` § *Store-level artifacts*).

Close with one Handoff block for the whole run (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** the findings reported and the confirmed changes applied, each pointing at its bucket.
- **Know:** that this run's writes sit uncommitted, pointing at **Git** for the paths. Ask the user to review `git diff` and commit them in the kit and each affected root's repository; this skill commits nothing. Name skipped phases or probes and partial coverage.
- **Next:** the routes below that this run's findings reach.

Use a bare slug only where `./references/workflow/task-layout.md` § *One task, one flat folder* resolves it. For grouped tasks in an unregistered canonical root, use paths. Resolve duplicate-slug ambiguity before other slug-based handoffs.

- For `result-shape`, identify the format under `./references/workflow/task-layout.md` § *Result format before writing*. Report legacy records as needing hand repair, with no route. For a current-format result with `overfull-result-record` findings, route the task once to `/resume-task <slug>` or `/review-task <slug>`. These skills move the extra lines from every overfull section into the task's history. For a skipped plan, report those overfull sections with no route, as needing a revive first under `./references/workflow/task-writes.md` § *Evidence and consent*. Route damaged current records to `/resume-task <slug>` for evidence-based repair, or `/implement-task <slug>` when execution must establish a blocker or pending verification. If the format is uncertain, report the diagnostic and the evidence needed to choose a route. Use the same disposition for related link and Current state findings.
- Report folder size findings as accepted, with no route. Documentation deliverables in an oversized folder may need their author.
- Route remaining dead-anchor, goal-id, no-current-state, and active tasks to `/resume-task <slug>` for task drift, adding `-s` only when the user requests a source check. Route a `no plan yet` task by its `approaches.md` decision under `./references/workflow/task-approaches.md` § *Other readers and writers*, using `/choose-approach <slug>` or `/plan-task <slug>`. Use `/plan-task <slug>` for a `no plan yet` task without a comparison.
- Route dead-citation there only when `resume-task` may correct its citing file. Hand-repair deliverables and skipped-plan tasks under `./references/workflow/task-writes.md`.
- Hand-rewrite citation-form findings under `./references/workflow/one-home.md` § *One home per fact*. An outside-store target requires moving it into a walked root or registering its root. A citation to the store root itself must name something it holds; neither case is fixed by rewriting form alone.
- Give a task Phase 3 lists as `no plan; recorded done` no route, including for its `stale` or `done-unarchived` finding. Report it as finished in place.
- Let the user decide other stale tasks: `/resume-task <slug>` or archive once finished. For started-in-backlog, activate with `mv` under `./references/workflow/task-backlog.md` if work is underway, otherwise repair lifecycle. Archive backlogged terminal tasks by hand out of Backlog once confirmed.
- Hand-rename duplicate slugs and repoint citations. Hand-rename or relocate nested-task content to restore discovery. Resolve judgment folders manually; remove strays only after confirmation.
- Have the user land dirty/unpushed work in non-removable husks and rerun maintenance; force neither removal command.
- For a husk with the missing-PR-head refusal, have the user fetch `refs/pull/<n>/head` and rerun maintenance (`./references/workflow/task-delivery-edges.md` § *Removal*). <!-- cold -->
- Suggest `/prepare-ticket` for concrete kit defects behind session findings. The user chooses whether to file; this ritual files no ticket.
