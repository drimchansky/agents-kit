# Repository maintenance

Maintainer-only guidance for the source checkout. Load only the section relevant to the edit; installed runtime skills do not load this file.

Paths without `./` are relative to the source checkout. Entry rules and the supported Node floor remain in root `AGENTS.md`.

## Ownership

- `skills/<name>/SKILL.md` owns the skill's protocol and direct reference citations.
- `references/workflow/tester-contract.md` owns independent testing, coordinator intake, and the three implementation-consumer bindings. Its thin host adapters follow the existing agent distribution paths.
- `references/workflow/verifier-contract.md` owns verifier permissions, packets, investigation, verdicts, and authorized callers. `references/workflow/verifier-session.md` owns native dispatch, intake, and inline fallback.
- `references/workflow/` owns shared workflow methodology. Its `references/workflow/domain-packs.md` defines the domain-pack interface.
- `references/<domain>/` owns domain guidance.
- `references/secretary/` owns secretary duty definitions, one file per duty. It is not a domain pack. `skills/start-secretary/SKILL.md` selects the enabled duties. Its coordinator runs heavy-run checks. The delegated packet in `references/workflow/secretary-contract.md` loads only runbook maintenance or meeting sync.
- `references/templates/` owns the copy-ready task-file shapes, including the optional approach comparison. Each file's contracting workflow reference owns its rules.
- `setup.ts` owns installation and distribution. This file's § *Source contracts* owns its CLI, stdout, exit behavior, and rationale.
- `.claude-plugin/` owns the Claude Code plugin and its single-plugin marketplace. The plugin root is the repository root, so skill `./references` links and `../../CORE_RULES.md` citations resolve inside the plugin cache. The plugin delivers no always-on core rules; only `setup.ts` installs them. Neither manifest pins `version`, so every commit is a new version for `/plugin update`. Antigravity adapter sources live in `antigravity/agents/` because the plugin scans `agents/` recursively and would register them.
- `scripts/` owns zero-dependency Node helpers. For a helper skills run, `references/scripts/<name>.md` owns CLI and stdout contracts, installed with other references. Its `references/maintenance/scripts.md` section owns rationale and mirror notes. For maintainer-only helpers, that section owns all three. Sources carry no comments; change a contract at its owner in the same edit.
- `tests/` owns verification. `references/maintenance/tests.md` owns the testing strategy and explains suite commands and dependencies; § *Change routing* maps scripts to suites. `tests/dup-allow.json` records intentional prose mirrors, each entry explaining why its copy stays.
- `.agents/tasks/` owns task artifacts and active work context.

## Type stripping and verification

Unflagged type stripping also works from 22.18. A single supported floor avoids carrying two branches; it is a support choice, not a code limitation. Below either threshold, parsing a type annotation fails without a version message. Under `node --test`, the globbed suites match and then fail to load for the same reason.

Annotations are erased, not validated. The engineering pack's typecheck, lint, and build recipe has no target here (`references/engineering/rules.md` § *Before presenting changes*). Its test command does: `node --test "tests/*.test.ts"` covers the whole verification surface.

No linter, formatter, or graph-aware runner exposes a narrowing class, so every boundary runs that whole-tree command. `references/engineering/boundary-scope.md` § *Reference and delta* still writes each boundary's manifest; here it narrows nothing and serves only the commit gate's reuse. Adding a checker would introduce `package.json`, a lockfile, and `node_modules` into a Markdown-and-TypeScript tree. That dependency cost is why checking was declined; weigh it again if revisiting the decision.

## Source contracts

Run-time helper contracts live in `references/scripts/<name>.md`. This section holds shared conventions and installation behavior. `references/maintenance/scripts.md` holds maintainer-only helper contracts, helper rationale, and mirrors. `references/maintenance/tests.md` holds the testing strategy, suite commands, and dependencies. Read the relevant helper or suite section before editing its source. Callers read decisions in these places before assembling commands; sources contain no comments.

`setup.ts` installs `CORE_RULES.md` beside `references/` at `~/.claude`, `~/.codex`, and Antigravity's `~/.local/share/agents-kit`. Under `~/.claude` and `~/.codex`, `../../CORE_RULES.md` resolves from both skills and `references/*/*.md`. On Antigravity, `../../CORE_RULES.md` resolves from `references/*/*.md` against `~/.local/share/agents-kit/CORE_RULES.md`, while skills receive core rules through `~/.gemini/config/rules/agents-kit-core-rules.md`. Keep maintainer citations as source-root-relative text; they do not add runtime reading.

### Shared conventions

**Zero dependencies; direct Node type stripping.** The supported floor is stated in root `AGENTS.md` § *The `.ts` sources are unchecked by design*.

**Exit conventions.** `task-move.ts`, `task-state.ts`, `pr-comments.ts`, `dup-check.ts`, `worktree-merge.ts`, `secretary-state.ts`, and `meeting-sync-state.ts` share 0/1/2. Zero completes the job; 1 reports a decided outcome; 2 means the run could not reach that decision. `sweep-scope.ts` uses 0 for a completed report and 2 for an error. `health-check.ts` and `session-triage.ts` always exit 0, keeping reports parseable when part of the corpus is unreadable. `silence-watch.ts` runs until stopped. It exits 2 on bad usage and 0 at its first notice after its stdout reader closes. `orca-status-timer.ts` commands exit 0 or 2; its detached timer process exits 1 after recording a failed send. `heavy-run.ts run` returns the wrapped command's status, or 128 plus the signal number for a command signal or a cancellation before launch. It returns 125 for a definite pre-launch failure and 1 for an uncertain launch; `references/scripts/heavy-run.md` defines when 125 licenses a retry. `heavy-run.ts status` exits 0 with its snapshot and 2 for invalid input, unreadable state, a busy state lock or failed process inspection.

`review-misses.ts` exits 0 for either a complete or a partial report. An unavailable or unauthenticated `gh`, a failed search, or an interrupted run exits 1. Invalid arguments exit 2.

**Piped stdout is asynchronous.** After emitting JSON, let the module end so buffered output flushes. Calling `process.exit` would truncate reports exceeding the pipe buffer, often 64 KB. Swallow EPIPE and ENOTCONN from readers closing early so that unawaited stream error does not change the promised status.

**No script calls `process.exit` to set status.** Write the non-zero reason before assigning `process.exitCode`, preserving both the explanation and pending output. `task-move.ts`, `task-state.ts`, `pr-comments.ts`, `review-misses.ts`, `sweep-scope.ts`, `silence-watch.ts`, `orca-status-timer.ts`, `secretary-state.ts`, and `meeting-sync-state.ts` throw an `Exit` carrying the code. `worktree-merge.ts` throws `Refused` or `Unrunnable`. One handler at each module's end reports every refusal. `dup-check.ts` handles thrown `Refused` as status 2, but assigns status 1 after writing its findings report. `task-state.ts --repair` also writes its JSON report first, carrying the reason in `unresolved` or `error`. It then assigns status 1 or 2 directly instead of throwing `Exit`. `heavy-run.ts` throws plain errors and assigns `process.exitCode` directly. Its `run` mode assigns the status that `run` returns. Its one handler at the module's end writes a thrown error to stderr first. It then assigns 2 for `status` and 125 for any other mode. `references/scripts/heavy-run.md` defines what those statuses mean.

`executor-run.ts` uses process-specific 0/1/2 meanings defined in `references/scripts/executor-run.md`. It emits its receipt before assigning `process.exitCode`.

### `setup.ts`

Installs skills, `references/`, `CORE_RULES.md`, and native agent definitions into `~/.claude` and `~/.codex`. For Antigravity, it installs skills, native agent definitions, and the rule file into `~/.gemini/config`, and installs `references/` and `CORE_RULES.md` into `~/.local/share/agents-kit` while retargeting each installed skill's `references` symlink to the relative path from the skill's resolved directory to the resolved shared `references/`. The kernel resolves each `..` from the link's physical directory, so a fixed `../../../../.local/share/agents-kit/references` would point outside the user home when `~/.gemini` or `~/.gemini/config` links to a directory at another depth. Antigravity's hardcoded protection boundary denies `read_file` under `~/.gemini/config/references/` even through symlinks from `skills/`, while allowing normal paths outside `~/.gemini/`. Earlier kit-marked `references/` and `CORE_RULES.md` under `~/.gemini/config` are reclaimed on upgrade. It copies `CORE_RULES.md` to the Claude Code rule file `~/.claude/rules/agents-kit-core-rules.md`, and writes `CORE_RULES.md` with `trigger: always_on` YAML frontmatter to `~/.gemini/config/rules/agents-kit-core-rules.md`. It merges into `~/.claude/settings.json` a `SubagentStart` hook that gives Explore and Plan that file. It writes `CORE_RULES.md` into a marked block of `~/.codex/AGENTS.md`. Ownership markers let later runs reclaim installed items while preserving user content.

```
node setup.ts
```

**Contract.** stdout names each home and every installed or skipped item. stderr names refused homes and each file left uninstalled or unmerged, with the reason. Exit 0 means every home installed and every merge completed. Exit 1 means at least one home was skipped or one file was left uninstalled or unmerged; the rest of the install still runs.

**Why the staging dirs.** Skills stage under `skills/.agents-kit-staging.*`. References stage under each home's shared root as `.agents-kit-references.staging.*` (`~/.local/share/agents-kit/.agents-kit-references.staging.*` on Antigravity). Each staging directory receives its marker before atomic rename, preventing a visible unmarked payload. The next run's staging sweep removes interrupted staging directories under both prefixes. On Antigravity, `reclaimLegacyAntigravityPayload` runs after `installCoreRules` and sweeps legacy `.agents-kit-references.staging.*` directories under `~/.gemini/config`. `CORE_RULES.md`, agent definitions, and both rule files instead call `touchMarker` before writing directly at their visible paths. `CORE_RULES.md`, agent definitions, and the Claude Code rule file use `copyFileSync`, while the Antigravity rule file uses `writeFileSync` with frontmatter. Because those writes use neither staging nor rename, an interruption mid-write can leave a partial marked file.

**Why a home is refused.** Skills symlink `./references` to the installed `references/` (`~/.local/share/agents-kit/references` on Antigravity). Relative `../../CORE_RULES.md` citations reach the installed `CORE_RULES.md` from skills and `references/*/*.md` in `~/.claude` and `~/.codex`, and from `references/*/*.md` on Antigravity (Antigravity skills load core rules from `~/.gemini/config/rules/agents-kit-core-rules.md`). A user-owned `references/` or `CORE_RULES.md` at that shared root would redirect those reads into non-kit content, so the installer refuses that entire home. The installer also refuses `~/.gemini/config` when `~/.local/share/agents-kit` is a symlink or non-directory, because `./references` and `../../CORE_RULES.md` resolve under that shared root. A kit-owned `skills/` symlink is reclaimed, including links into this repository, dangling leftovers, or moved clones. Other `skills/` symlinks are refused because installing through them would dangle the per-skill links.

**Why the copy modes differ.** Skills use `verbatimSymlinks` to preserve relative targets. Without it, `cpSync` rewrites them as absolute checkout paths instead of resolving inside the installed home. References contain no symlinks and use `dereference`. References and core rules remain available during the skills loop; each is replaced only at its own installation site. The references replacement is staged before removing its predecessor.

**Why the reclaim sweep skips a symlinked entry.** `isDirectory` follows links, so a linked skill entry reaches the sweep as a directory. Following its target to an `.agents-kit` marker would wrongly claim and remove the user's link. The skip preserves links the kit did not install, even when their targets contain markers; `tests/setup-install.test.ts` pins this behavior.

**Why reclaiming a kit-owned `skills/` link uses `unlinkSync`.** Only the link is removed. `rmSync` rejects links targeting directories with `ERR_FS_EISDIR`; every reclaimable non-dangling link has that shape. Ownership requires an absolute target named `skills` whose parent contains `setup.ts`, `CORE_RULES.md`, and `references/`. This recognizes a clone that has moved since installation.

**Why each replacement removes before it renames.** `renameSync` cannot replace a non-empty directory. Removing references first permits the rename, leaving an absence window one rename wide. Core rules need no removal: `copyFileSync` overwrites the regular file after the conflict gate excludes an unmarked predecessor. Writing its marker first prevents an unmarked visible payload.

**Why the agent sweep is marker-driven.** The marker alone establishes ownership. Sweep each definition with its marker, reclaiming installs interrupted between the two writes. The copy loop preserves and skips any same-named unmarked file.

**Why the rule file is a marked regular copy.** Claude Code loads a user rule without `paths:` frontmatter at launch and again after compaction, with no skill or file read. Antigravity loads global rules under `~/.gemini/config/rules/*.md` across App, CLI, and IDE when they carry `trigger: always_on` frontmatter, while silently discarding frontmatter-less rule files. Cowork skips symlinked user rules, and health-check compares bytes, so both homes receive a regular file. Its marker is `rules/.agents-kit-core-rules`, written before writing the file like the core rules. Each run refreshes a marked file. A same-named unmarked file or symlink is the user's and is reported as skipped. Claude Code and Antigravity homes receive it; Antigravity prepends `ANTIGRAVITY_RULE_FRONTMATTER`.

**Why Explore and Plan get a `SubagentStart` hook.** Those two agents start without the `CLAUDE.md` hierarchy, so user rules never reach them. The kit entry matches `^(Explore|Plan)$` and runs an inline `node -e` command. That command reads the installed rule file at run time and prints it as `hookSpecificOutput.additionalContext`. The entry therefore stays the same when the rules change. The command finds the file through `os.homedir()`, so the entry can be copied into synced settings unchanged. Claude Code caps hook output at 10,000 characters, so `CORE_RULES.md` must stay under that limit.

**Why the settings merge rewrites only parsed JSON.** `setup.ts` recognizes its hook by the exact command it writes, so a user command that only names the rule file stays the user's. It inserts its entry where the first entry holding that command stood and removes the command from every entry. An entry left with other hook commands keeps them, after the kit entry; an entry left empty is dropped. Without the command, it appends the entry. Changing the command leaves its predecessor in installed settings. Other keys and hooks keep their values and order. The file is written as `JSON.stringify(value, null, 2)` plus a newline, so a rerun reproduces its bytes. Setup leaves the file untouched when it is not valid JSON or has no place for the entry: a non-object root or `hooks`, or a non-list `hooks.SubagentStart`. A `null` `hooks` or `hooks.SubagentStart` counts as absent. Rewriting such a file could drop the user's settings. That refusal exits 1 like a skipped home. The write follows a symlinked `settings.json`, so a linked file stays linked.

**Why the two merges replace their file by rename.** The settings merge and the Codex block write a temporary file beside the file a link resolves to. They copy its permission bits, then rename it over that file. A failed write therefore leaves the user's original intact; an in-place write would truncate it first. An interrupted run can leave the temporary file `.<name>.agents-kit-tmp.<pid>` beside the target. A hard link to the file stops sharing it after the rename.

**Why the Codex block sits between markers.** Codex loads `~/.codex/AGENTS.md` into every session and subagent, and the file also holds the user's own lines. `setup.ts` writes `CORE_RULES.md` bytes between `<!-- agents-kit:core-rules:start -->` and `<!-- agents-kit:core-rules:end -->`. It replaces one existing marker pair in place, so a rerun reproduces the file. Without markers, it appends the block after a blank line, or creates the file. Lines outside the block keep their bytes. Any other marker count or order leaves the file untouched and exits 1. Replacing between unmatched markers could overwrite user lines. The write follows a symlinked file. Only the Codex home receives the block.

## Change routing

Root `AGENTS.md` § *Change routing* owns the pre-edit inspection, reverse-search, and dup-check rules. This section holds the suite map and the reasons behind those rules.

Git history preserves existing contract reasons. Installation changes include `setup.ts`, native agent definitions, and installed payload behavior. Their checks hardcode markers, payload categories, per-host agent extensions, and always-on delivery shapes, so `tests/setup-install.test.ts` and `scripts/health-check.ts` change together.

Run the suite covering each changed surface:

- `setup.ts`: `node --test tests/setup-install.test.ts`.
- Verifier adapters: `node --test tests/setup-install.test.ts tests/health-check.test.ts`. For a skill that launches verifiers, also run the invocation-gate suite. For native behavior, use [the verifier smoke](./tests.md#opt-in-live-verifier-smoke).
- `scripts/health-check.ts`: `node --test tests/health-check.test.ts`.
- `scripts/task-move.ts`: `node --test tests/task-move.test.ts`.
- `scripts/task-state.ts`: `node --test tests/task-state.test.ts`, plus health-check and sweep-scope suites for its exported helpers.
- `scripts/goal-structure.ts`: task-state, health-check, sweep-scope, task-move, and templates suites; its reference classification also governs task-repair.
- `scripts/task-repair.ts`: task-state, health-check, and sweep-scope suites, because task-state imports it for the direct CLI.
- `scripts/sweep-scope.ts`: `node --test tests/sweep-scope.test.ts`.
- `scripts/session-triage.ts`: `node --test tests/session-triage.test.ts`.
- `scripts/silence-watch.ts` or `references/scripts/silence-watch.md`: `node --test tests/silence-watch.test.ts`.
- `scripts/orca-status-timer.ts` or `references/scripts/orca-status-timer.md`: `node --test tests/orca-status-timer.test.ts tests/start-orca.test.ts`.
- `scripts/pr-comments.ts`: `node --test tests/pr-comments.test.ts`.
- `scripts/review-misses.ts` or `references/scripts/review-misses.md`: `node --test tests/review-misses.test.ts`.
- `scripts/dup-check.ts` or its `corpus.ts` import: `node --test tests/dup-check.test.ts tests/corpus-links.test.ts`.
- `scripts/worktree-merge.ts`: `node --test tests/worktree-merge.test.ts`.
- `scripts/secretary-state.ts` or `references/scripts/secretary-state.md`: `node --test tests/secretary-state.test.ts`, plus the start-secretary suite, which runs the skill's helper commands.
- `scripts/meeting-sync-state.ts` or `references/scripts/meeting-sync-state.md`: `node --test tests/meeting-sync-state.test.ts tests/sync-meeting-notes.test.ts tests/start-secretary.test.ts`.
- `skills/sync-meeting-notes/SKILL.md` or `references/secretary/meeting-sync.md`: `node --test tests/sync-meeting-notes.test.ts tests/start-secretary.test.ts tests/invocation-gate.test.ts tests/setup-install.test.ts`.
- `scripts/heavy-run.ts`, its [CLI contract](../scripts/heavy-run.md), `references/secretary/heavy-runs.md`, or `references/workflow/heavy-runs.md`: `node --test tests/heavy-run.test.ts tests/start-secretary.test.ts tests/setup-install.test.ts`. For host command collection, use the manual fixture in [Heavy command runner](./tests.md#heavy-command-runner).
- `scripts/executor-run.ts`, `references/scripts/executor-run.md`, or either Claude executor/tester adapter: `node --test tests/executor-run.test.ts`. Native tester adapters also use the setup-install suite; generic agent drift stays covered by health-check fixtures.
- `scripts/lifecycle-constants.ts`: health-check, task-move, task-state, sweep-scope, and templates suites, which cover its six importers.
- `references/templates/` and the three scripts its suite drives: `node --test tests/templates.test.ts`.
- `skills/review-pr-loop/SKILL.md` or `references/workflow/delegated-waiting.md`: `node --test tests/review-pr-loop.test.ts`.
- `skills/address-pr-loop/SKILL.md` or `references/workflow/delegated-waiting.md`: `node --test tests/address-pr-loop.test.ts`.
- `references/engineering/review-evidence.md`, `references/engineering/review.md`, `skills/publish-pr-review/SKILL.md`, `skills/review-code/SKILL.md`, `skills/review-code-triage-verify/SKILL.md`, or `skills/review-pr-loop/SKILL.md`: `node --test tests/review-evidence.test.ts`.
- `skills/init-config/SKILL.md`, `skills/start-secretary/SKILL.md`, `references/workflow/secretary-contract.md`, `references/secretary/runbook-maintenance.md`, `agents/secretary.md`, `agents/secretary.toml`, `references/workflow/skill-conventions.md`, or `references/workflow/domain-packs.md`: `node --test tests/start-secretary.test.ts tests/setup-install.test.ts`.
- `skills/start-group/SKILL.md`, `references/workflow/skill-conventions.md`, or `references/workflow/domain-packs.md`: `node --test tests/start-group.test.ts`.
- `skills/start-orca/SKILL.md`, `references/workflow/orca-worker.md`, or `references/scripts/orca-status-timer.md`: `node --test tests/start-orca.test.ts`.
- Invocation-gate changes: `node --test tests/invocation-gate.test.ts`. This checks that no SKILL.md frontmatter or `agents/` policy file closes a host door, and that the `**Typed-command skills:**` roster in `references/workflow/skill-conventions.md` matches the skills carrying the `**Model invocation:**` line. The protocol stops a model-invoked run.
- Any corpus Markdown file (`skills/*/SKILL.md`, `references/**/*.md`, `CORE_RULES.md`, or `AGENTS.md`), including links, headings, section citations, `references/workflow/domain-packs.md`, `references/workflow/skill-conventions.md`, or `<!-- cold -->` markers: `node --test tests/corpus-links.test.ts`.

Helper rationale belongs in its `references/maintenance/scripts.md` section. Skills invoking helpers cite the contract path.

The dup-check corpus includes both root rule files and these maintenance references (`references/maintenance/scripts.md` § *`scripts/corpus.ts`*). The one-home rule is `references/workflow/one-home.md`.

## Consumer lists

Root `AGENTS.md` § *Consumer lists* owns the derive, retain, and mirror rules. A list is derivable when reverse search recovers every member; uncited consumers or authored classification rationale make it semantic. Header enumerations drift when new consumers omit themselves, so derivable lists are removed. A semantic registry states which uncited consumer or authored classification prevents deriving its membership.

These owners keep no derivable citation list; find their consumers by reverse search:

- `references/workflow/task-layout.md` and `references/workflow/ticket-format.md`: no "Cited by" header.
- `references/workflow/decomposition.md`: no citer sentence. A split of responsibilities is separate from membership.
- `references/workflow/agent-fanout.md`: review and maintain citers. The semantic write-mode registry is in `references/workflow/executor-routing.md`, beside `references/workflow/executor-coordinator.md` § *Bindings* and `references/workflow/executor-contract.md` § *Consumers*.
- `references/workflow/verify-pipeline.md`: composite callers cite its path.
- `references/workflow/task-store.md` § *Resolving `<kit-root>`*: helper callers cite the section at invocation; each chooses its unavailable-helper behavior.
- `references/engineering/rules.md`: loaders cite the overlay. `commit` cites its Git discipline but does not load the overlay. Preserve that semantic exception in `references/workflow/domain-packs.md` § *Which skills resolve a domain vs. load a fixed pack*. Citation alone cannot establish membership.
- `references/documentation/rules.md`: loaders cite it; no semantic exception accompanies the list.
- `references/engineering/review.md` § *Findings output shape*: search finds review skills and `references/workflow/reviewer-contract.md` § *The return*, plus composites through review-code.

Semantic registries remain maintained for these reasons:

- `references/workflow/task-lifecycle.md` propagate list: task writers act on status fields through the shared progress gate.
- `references/workflow/context-schema.md` consumer registry: its members are the task review, implementation, briefing, planning, group, orchestration, sibling-proof, and source-check readers and the task-write rules in `references/workflow/task-writes.md`. The review, implementation, briefing, orchestration, sibling-proof, and source-check readers use section names without citing the schema.
- `references/workflow/skill-conventions.md` § *Current members*: entries author classification reasons. Register each new member there.
- `references/workflow/skill-conventions.md` § *The invocation gate*: typed-command skills are searchable by their `**Model invocation:**` line. The skills that still gate a write inside a typed-command run are authored beside that roster. Record a skill added or removed with its line.
- `references/workflow/executor-coordinator.md` § *Bindings*: defines each consumer's unit, packet, fallback, and merge order. `references/workflow/executor-contract.md` § *Consumers* holds each consumer's edit surface.
- `references/workflow/tester-contract.md` § *Consumers*: defines which coordinators can issue independent tester packets; its consumer bindings retain acceptance and recovery ownership.
- `references/workflow/reviewer-contract.md` § *Consumers*: defines authorized reviewer launchers and consumers, checked by § *Launch packet*.
- `references/workflow/verifier-contract.md` § *Consumers*: authorizes verifier launchers. A citation alone grants no launch permission.
- `references/workflow/secretary-contract.md` § *Consumers*: defines the one authorized secretary launcher.
- `references/workflow/execution-loop.md` introduction: keys the consumer sections of execution-bindings.md.
- `references/workflow/domain-packs.md` § *The split*: classifies methodology-only spine skills rather than enumerating citations.
- `references/engineering/verification.md` gate-runner parenthetical: domain resolution reaches consumers without a direct citation. Fix-findings, implement-task, and implement also cite it directly. Commit cites § *What a boundary records* only to read a boundary's `manifest written` line, not to run the recipe.
- `references/documentation/verification.md` gate-runner parenthetical: reached by domain resolution and fix-findings' per-fix routing. Review-docs cites it to distinguish its judgment pass from mechanical tiers, not to run those tiers.
- `references/engineering/exploration.md` loader gloss: refine-idea reaches the recipe through `references/workflow/ideation.md` § *Ground in what exists*, without citing this path.
- `references/engineering/execution.md` loader sentence: implement and fix-findings resolve the execution recipe through the shared loop.

Sanctioned copies require these mirror updates:

- `references/engineering/code-style.md` § *Comments*: `agents/executor.md`, `agents/executor.toml`, and `antigravity/agents/executor.md` embed the same condensed discipline for direct access. When that section changes, update all three host adapters; its owner carries one mirror note covering all of them.
- `references/engineering/review-evidence.md` § *Capture*, the PR checkout rule: update the fenced checkout lines in `references/workflow/probe-shape-cold-review.md` when the rule changes. The probe sees only its prompt, and dup-check skips fenced code. The stored-objects Git limit applies only on the PR-form worktree line. The copy gates reads and searches on `HEAD` where the owner names `<head-sha>`. These agree only while `HEAD` sits at the reviewed head.
- `references/workflow/task-lifecycle.md` § *Status values* and `references/workflow/status-transitions.md` § *Terminal vs. live states*: update the status vocabulary and terminal set in `scripts/lifecycle-constants.ts` with their prose.
- `references/workflow/task-layout.md` § *One task, one flat folder*: update that module's recognition set, the role files outside it, and the folder budget together.
- `references/workflow/task-layout.md` § *Reading a resolved folder*: update that module's skipped task files (`TASK_HISTORY_FILE`, `TASK_OBSERVATIONS_FILE`, `skipsTaskMarkdown`) with the ordinary-load exclusion.
- `references/workflow/task-store.md` § *The root registry*: update that module's walk prunes and ordering with their prose.
- `references/workflow/task-archiving.md` and `references/workflow/task-backlog.md`, each under § *Recognizing the directory is case-insensitive*: update the module's container names together.
- `references/workflow/task-result.md` § *Record keys* and `references/workflow/task-lifecycle.md` § *Companion result file*: update `COMPLETED_LINE` in `scripts/lifecycle-constants.ts` with the form of the closing `**Completed:** YYYY-MM-DD` line.

These seven homes carry ten mirror notes because scripts cannot consume prose definitions at run time. The per-symbol import registry stays here, since no single home covers the other homes' values:

- `scripts/health-check.ts`: `PLAN_VOCAB`, `LIVE_STATUSES`, `TERMINAL_STATUSES`, `UNSTARTED_STATUS`, `COMPLETED_LINE`, `TASK_MAX_KB`, `ARCHIVE_DIR`, `BACKLOG_DIR`, `classifyWalkEntry`, `angledTargetText`, `TASK_HISTORY_FILE`, `skipsTaskMarkdown`.
- `scripts/task-move.ts`: `PLAN_VOCAB`, `TERMINAL_STATUSES`, `UNSTARTED_STATUS`, `ARCHIVE_DIR`, `BACKLOG_DIR`, `TASK_STORE_DIR`, `holdsRoleFile`, `classifyWalkEntry`.
- `scripts/task-state.ts`: `PLAN_VOCAB`, `COMPLETED_LINE`, `ARCHIVE_DIR`, `BACKLOG_DIR`.
- `scripts/sweep-scope.ts`: `holdsRoleFile`, `angledTargetText`, `NON_DELIVERABLE_FILES`, `TASK_OBSERVATIONS_FILE`.
- `scripts/task-repair.ts`: `holdsRoleFile`, `WALK_SKIP_DIRS`, `skipsTaskMarkdown`, `TASK_HISTORY_FILE`.
- `scripts/goal-structure.ts`: `holdsRoleFile`, `NON_DELIVERABLE_FILES`, `skipsTaskMarkdown`.

Both walkers receive recognition and prunes through `classifyWalkEntry`. Sweep-scope calls `holdsRoleFile` on the supplied task folder. Task-repair calls it on each subfolder to skip nested tasks, and imports `WALK_SKIP_DIRS` for the same prune. Sweep-scope and goal-structure call it with `NON_DELIVERABLE_FILES` to tell a deliverable from the fixed-name role files. Task-move imports `TASK_STORE_DIR` for `boundingRoot`'s `.agents/tasks` bound, not as a prune. Health-check and sweep-scope import `angledTargetText` to share angle-target trimming, which no prose home defines (`references/maintenance/scripts.md` § *`scripts/health-check.ts`*). Compare this registry to actual import symbols when changing it.

- `references/workflow/review-delta.md` § *Coverage forms*: update `reviewKind` in `scripts/review-misses.ts` when the published full, delta, or range form changes.
- `references/workflow/user-facing-messages.md` § *Markers*, and the `(Pre-existing)` label placement in its § *Blocks* (Finding entry) and § *Surface adapters* (GitHub PR review comments): update `findingMarker` in `scripts/review-misses.ts` when the severity or FYI markers, their legacy prefixes, or that placement change. `findingMarker` reads the label only where it opens the text after any marker. A stale copy would turn every `preExisting` flag false once another label sits between the marker and `(Pre-existing)`. The mirror notes are in § *Markers* and § *Surface adapters*.
- `references/workflow/task-siblings.md` sibling citation form and the `**Depends on:**` placeholder in `references/templates/plan.md`: update `taskCitation` and `stepRefsIn` in `scripts/task-state.ts` with that form. The form is `<folder>` or `<folder> Step <n>`. A stale copy would list a changed form's step numbers in `dependsOn` as the plan's own steps, or drop the plan's real ones. The mirror note is in `references/workflow/task-siblings.md`.
- `references/workflow/task-store.md` § *The root registry*: update `scripts/secretary-state.ts`'s `runbookRoot` resolution in `openStore` with the `runbookRoot` bullets. A stale copy would accept a path the registry rejects or refuse one it allows.
- `references/secretary/runbook-maintenance.md` § *Configuration*: update `configuredInterval`, `intervalMinutes`, and `REVIEW_INTERVAL_MS` in `scripts/secretary-state.ts` with the interval rules. A stale copy would accept or reject intervals differently from the coordinator and `init-config`.
- `references/secretary/meeting-sync.md` § *Configuration*: keep `scripts/meeting-sync-state.ts` functions `configure` and `cadence` aligned with folder enablement, physical resolution, and interval validation. `skills/init-config/SKILL.md` consumes the same duty rules; configuration tests cover preserved unknown keys and disabled-duty interval handling.
- `scripts/secretary-state.ts` lock (`LOCK_ATTEMPTS`, `LOCK_RETRY_MS`, `LOCK_CLOCK_SLACK_MS`, `LOCK_ABANDONED_MS`, `abandonedLockTokens`, `sleep`, `readOwner`, `readOwnerFile`, `alive`, `claimerAlive`, `ownerAlive`, `pidReused`, `breakStaleLock`, `breakAbandonedLock`, `claimLock`, `restoreOwner`, `removeLock`, `claimHolds`, `releaseLock`, and `withLock`): `scripts/meeting-sync-state.ts` and `scripts/heavy-run.ts` copy it for their separate stores. Change all three together. The two copies' `withLock` inlines `LOCK_ATTEMPTS` as `40` and `LOCK_RETRY_MS` as `50`. Update those literals when either constant changes. The two secretary-store copies report a busy lock as `secretary records are busy:`. The heavy-run copy keeps its own `heavy-run queue is busy:` prefix, which `unlessBusy` in `scripts/heavy-run.ts` matches to retry a busy lock. Keep that prefix when syncing the copies. A stale copy would reclaim or report busy locks differently across stores.
- `setup.ts`'s always-on delivery and Antigravity shared-root shapes: update the rule-file name and marker, `ANTIGRAVITY_RULE_FRONTMATTER`, `ANTIGRAVITY_SHARED_ROOT`, the skill `references` target `installSkills` builds from resolved paths, `HOOK_ENTRY`, `isKitHookEntry`'s command test, and the block markers in `scripts/health-check.ts` with them. Health-check cannot import an installer that runs at import, and a stale copy reports every current install as drifted. The mirror note is in `references/maintenance/scripts.md` § *`scripts/health-check.ts`*.
