# `scripts/health-check.ts`

Reports task health and install drift for `maintain`.

```
node <kit-root>/scripts/health-check.ts [--stale-days N] [--task-max-kb N] <root> [<root>...]
node <kit-root>/scripts/health-check.ts --installs <kit-root> <home> [<home>...]
```

**Contract.** stdout is one JSON object: `{"findings":[…],"scanned":N,"unreadable":N,"unreadablePaths":[…]}`. Task findings are `{check,path,detail,root}`; `root` is the resolved absolute task root. Install findings are `{check,path,detail}`. `scanned` counts task folders or marker-owned items compared. Warnings go to stderr; exit status is always 0, including partial reads.

`unreadablePaths` names absolute paths under walked roots that could not be opened, deduplicated across passes. Treat scanned as a floor when coverage is incomplete; empty findings do not establish a clean store. Unlistable citation targets outside every walked root are excluded from this store-coverage measure.

**Unknown options.** Each unknown option is ignored with the stderr warning `ignoring unknown option <option>`. An option starting with `--` and holding no `=` also drops the next argument when it is only digits and names no existing path. The one warning then reads `ignoring unknown option <option> and its value <N>`. Any other next argument is read as usual, so an existing path named by digits stays a positional argument.

**Emitted `check` values.** Tasks: `stale`, `done-unarchived`, `started-in-backlog`, `unknown-status`, `legacy-result-status`, `dead-anchor`, `dead-citation`, `citation-form`, `goal-id`, `result-shape`, `no-current-state`, `oversized-task`, `duplicate-slug`, and `nested-task`. `--installs` walks no tasks and emits only `install-drift`.

**Archived and backlogged folders.** Archived tasks count in scanned but receive only duplicate-slug, nested-task, dead-citation, citation-form, and result-shape checks. Backlogged tasks are exempt only from stale (`../workflow/task-backlog.md`). Both remain subject to slug uniqueness because discovery can resolve them (`../workflow/task-layout.md` § *Discovery rules for skills*).

`nested-task` alone descends into claimed tasks, including archived ones, listing hidden task descendants (`../workflow/task-store.md` § *Shared group context*). Apply container-before-recognition classification (§ *The root registry* there), regardless of misfiled role files.

`done-unarchived` reports terminal tasks outside Archive, including those parked in Backlog. Its `detail` gives the status, its source when derived, and the current location (`parked in Backlog/` or `outside Archive/`). The walked root’s own name does not affect placement.

`started-in-backlog` covers a live plan past `to-do`, a plan without a parseable status, or a planless folder holding `result.md`. A `done` or `skipped` plan in Backlog triggers `done-unarchived`. An unrecognized plan status triggers `unknown-status`.

Age uses the newest scanned `.md` mtime; unreadable files contribute nothing, potentially making a folder look older. Cloning or bulk touches reset ages, so a young mtime does not prove recent work.

`duplicate-slug` spans all roots recursively: one finding per colliding folder, retaining its root and naming peers by absolute directory.

`dead-anchor` reports a checked step whose last result link outside inline code fails to reach its own level-2 step record. The detail distinguishes a missing anchor from an anchor that resolves to another heading.

**`goal-id` validates goal definitions and task-local references** with `scripts/goal-structure.ts`. It reads task Markdown through `scripts/task-repair.ts`'s walk, the one `scripts/task-state.ts` uses. It includes subfolders and reports scan gaps as `incomplete-reference-scan`, including a goals file that exists but cannot be read. Walk read failures also enter `unreadablePaths`; symlinks and non-UTF-8 files are gaps without being read failures. Reference findings read `<code> <id> in <file>:<line>`; scan gaps read `incomplete-reference-scan in <file>`. `goal-id` also reports task-state's plan Scope and step Goal citations: retired IDs as `retired-goal-reference`, and unknown IDs the prose scan skips, such as one in inline code. It reads these through `scripts/task-state.ts`'s `taskState`, so the two tools agree on `task-state.md`'s retired-goal rule.

**`result-shape` reports each [loader shape diagnostic](./task-state.md) for `result.md`, including in Archive and Backlog.** It uses the status of `plan.md` when present. Findings read `<code> <detail> in result.md:<line>`, with line 0 for a required section that is absent. `goal-id` reports goal diagnostics only.

**The two citation checks skip task history and the observations ledger.** History contributes no mtime or folder bytes. Folder statistics count the ledger by its file metadata without opening it.

For `dead-citation`, read inline Markdown links with no `<scheme>:` prefix and no bare `#fragment`. Remove fragments, percent-decode targets, and resolve each segment by exact directory-listing case, regardless of filesystem case folding. Leading `/` resolves from the walked root; other link targets resolve from the task folder. Reference-style definitions are not read.

Angle-bracketed targets run through the closing `>` and may contain spaces. Trim padding with `angledTargetText` from `scripts/lifecycle-constants.ts`, also used by `scripts/sweep-scope.ts`.

Citation parsing excludes:

- Fenced content and paired inline code spans. An unclosed backtick run opens no span; adjacent real links remain readable.
- Blockquotes through their blank-line boundary, including lazy continuations. A following ATX heading, list item, or thematic break ends the quote and is read normally.
- Paired HTML comments. Find delimiters only in live lines with inline code blanked, then blank those spans in the raw lines. A delimiter inside a fence or code span cannot consume real prose. An unclosed comment opener opens no span.

The same blanked lines supply plain-text `DECISIONS.md`, `DOC_CONVENTIONS.md`, and `GROUP_CONTEXT.md` citations outside recognized links. Backticked paths are illustrations. Recognized links cover text and target, preventing duplicate plain-text findings.

A plain path must contain `/` before the filename and start with none of `/`, `~`, `./`, or `../`. Resolve it from the walked root holding the citing task. Begin with the narrow path-character run around the filename, widening across preceding spaces until a candidate resolves. This supports group names with spaces. Skip the citation once a widened candidate starts with `/`, `~`, `./`, or `../`, as for the narrow token. Otherwise, if none resolves, report only the narrow token. Widening can reach an earlier word made only of path characters, even one unrelated to the citation. If that word starts with `/`, `~`, `./`, or `../`, the skip still applies. A dead root-relative citation after such a word on the same line therefore goes unreported, as in `Copied ~/Downloads/spec.pdf into Old Fruit/GROUP_CONTEXT.md`.

`citation-form` reports:

- Links beginning `../` regardless of resolution, and any other spelling resolving outside the citing folder, including `./../` and mid-path climbs.
- Links naming a store-level document at least one segment below their starting point, as `store-level doc link`.
- Other root-absolute links, as `root-absolute link`, regardless of resolution.

Under `../workflow/one-home.md` § *One home per fact*, `detail` supplies the replacement where expressible:

- A unique target task's bare slug when directly under its walked root or that root's own Archive/Backlog.
- A `./` link for a target inside the citing folder.
- A store-level document's root-relative path, or the target's own root-relative path otherwise.
- The holding root's absolute directory when different from the citing task's root.

The innermost walked root owns the target. If that root is itself a task in an outer store, its direct task role files belong to the outer task (`../workflow/task-layout.md` § *One task, one flat folder*). Store-root and outside-store targets receive notes, not replacements or empty paths. Dead checked-step links appear under dead-citation and dead-anchor.

**Where the lifecycle is read.** Plan status alone controls lifecycle and unknown-status (`../workflow/task-lifecycle.md` § *`result.md` — no status field*). A result's legacy Status header is reported with comments masked as legacy-result-status without vocabulary validation. Unknown-status details quote their source text with comments masked the same way. Without a plan, result existence establishes started work; only its closing `**Completed:**` line with colon and date establishes finished work.

**Walk rules.** Walk each distinct physical root once, including supplied roots below pruned or claimed folders. For each task, measure placement and resolve root-relative citations from the innermost supplied root above it. A citation that climbs out of a symlinked root follows its physical parent. Report the owning root in `root` using the first supplied spelling of that root, made absolute. Its basename prefixes the task's display path. Citation replacements that name the root use its full supplied path. Prune node_modules and dotted names except `.agents` at every depth. The walk passes directory listings down to child tasks. Citation resolution may also list directories again. Coverage paths are deduplicated. Archive anywhere below the store root marks all descendants archived, even Backlog beneath it. Backlog applies only to the immediate parent; tasks under groups or Archive inside it are not parked (`../workflow/task-archiving.md` § *Already archived is asked of the whole path up to the store*).

**What a scan reads.** Apply `./task-state.md`'s shared comment/fence classification to structural task-file reading. Read status only above the first `##`-or-deeper heading.

**The folder budget measure has no second reader.** Oversized-task sums on-disk bytes of direct `.md` files, excluding `history.md`, `ticket.md`, and legacy `*.ticket.md`. It triggers strictly above budget, defaults from `scripts/lifecycle-constants.ts`, accepts `--task-max-kb`, and exempts archived tasks.

## `--installs` mode

`--installs` mode compares marked kit items and kit items wholly absent from a home. An unreadable marker is a coverage gap, not proof of user ownership; compare that item anyway. Ignore `.DS_Store`, `.localized`, `Thumbs.db`, and `._*` sidecars, not dotfiles generally. Marked staging entries are interrupted installs. Compare two symlinks by target; a link on only one side is drift. `setup.ts` preserves skill symlinks and materializes reference symlinks. For `.gemini/config`, `references/` and `CORE_RULES.md` live at the sibling `.local/share/agents-kit` under the same user home, and each skill's `references` symlink compares against the relative path from the skill's resolved directory to the resolved `.local/share/agents-kit/references`. Without symlinked ancestors, that path is `../../../../.local/share/agents-kit/references`.

If `.local/share/agents-kit` is a symlink or exists as a non-directory, `setup.ts` refuses `.gemini/config`. Health-check then emits one user-action `install-drift` finding on `.local/share/agents-kit`, skips probing its children, and excludes them from `scanned`. On a markerless `.gemini/config`, that conflict rides on the single `never installed` line. If `.local/share/agents-kit` cannot be `lstat`ed, health-check records the coverage gap and skips probing its children.

`agents-kit/` beside each installed `references/` is compared with the kit's `scripts/`, `agents/` and `references/hooks/` and counts as one item.

Ownership is decided as `setup.ts` does, without following links. A skill, `references/` or `agents-kit/` is the kit's only as a real folder with a regular marker file. A skill whose marker holds another skill's name is the user's copy. `CORE_RULES.md` or an agent definition is the kit's only beside a regular marker file, as a regular file or missing. Anything else at `references/`, `CORE_RULES.md` or `agents-kit/` is one finding that asks the user to move it aside, and nothing inside it is compared. It comes before the home's other findings, because `setup.ts` refuses the home until then. Any other skill or agent is the user's and no finding.

A detail naming a user action marks drift that `setup.ts` cannot clear. Every other install-drift detail is cleared by a rerun, once every marker is readable and nothing of the user's makes `setup.ts` refuse that home.

Once any kit marker shows `setup.ts` ran, the home's name selects its core-rules and hook checks. A markerless home keeps its one `never installed` line instead. Each check reports `install-drift`:

- `.claude/rules/agents-kit-core-rules.md` is missing or differs from the kit's `CORE_RULES.md`. Its marker `rules/.agents-kit-core-rules` counts toward `scanned`. A same-named unmarked file or symlinked rule file is drift that `setup.ts` never replaces.
- `.gemini/config/rules/agents-kit-core-rules.md` is missing or differs from the `always_on` YAML frontmatter plus the kit's `CORE_RULES.md`. Its marker `rules/.agents-kit-core-rules` counts toward `scanned`, and the same unmarked, symlink, and directory checks apply.
- `.claude/settings.json` lacks or changes a kit `SubagentStart`, `PreCompact`, `SessionStart`, `CwdChanged`, `FileChanged`, `SessionEnd` or `PreToolUse` entry. The two start entries appear as `SessionStart` for compaction and `SessionStart watchdog` for observation.
- `.claude/settings.json` holds a non-kit `FileChanged` entry. Such a hook can return `watchPaths`, which replaces the watchdog's watch list and silently stops managed-check wakes. Each entry is its own finding, naming its list and index. `setup.ts` leaves these entries, so the user removes them or uses the manual watch. A misshapen kit event list suppresses them. A non-kit `CwdChanged` entry is no finding, because Claude Code merges its paths with the kit entry's.
- `.codex/hooks.json` lacks or changes a kit `SessionStart`, `UserPromptSubmit` or `SessionEnd` entry. Check enablement and trust separately on both hosts.
- Each missing or differing kit entry is its own finding. A kit entry holds the exact kit command, or the [bare watchdog command](../maintenance/repository.md#setupts) that `setup.ts` also replaces. That bare form counts as a differing kit entry. A duplicate also differs. The comparison ignores key order and unrelated settings.
- Either hook file contains invalid JSON, a non-object root or `hooks`, or a non-list value for a kit event. `setup.ts` refuses to merge into that file. A non-object root or `hooks` is one finding naming the file's first kit event, as `setup.ts` does. Each non-list event value is its own finding, and the kit entries are not compared. A `null` `hooks` or event list counts as absent, so its kit entry reads as missing.
- Either hook file holds a number that JavaScript reads as a different decimal, such as an integer past JavaScript's safe range. `setup.ts` refuses the file. The finding names the number and the value JavaScript reads it as.
- Either hook file repeats a key within one object. `JSON.parse` keeps only the last value, so `setup.ts` refuses the file rather than drop the others.
- `.codex/AGENTS.md` lacks the marked core-rules block, or the block differs from the start marker, a newline, `setup.ts`'s Codex note, a blank line, the kit's `CORE_RULES.md`, and the end marker. Any other marker count or order is drift that `setup.ts` refuses to repair.
- `.codex/AGENTS.override.md` is a file with non-whitespace text. Codex then reads it instead of `AGENTS.md`, hiding the block. An empty or whitespace-only override hides nothing.
- `.claude/settings.json`, `.codex/hooks.json`, `.codex/AGENTS.md`, `.claude/rules`, or `.gemini/config/rules` is a dangling symlink. `setup.ts` cannot write through it, so the user repairs or removes the link.
- `.claude/rules` or `.gemini/config/rules` exists but is not a directory after following links. `setup.ts` cannot create the rule file, so the user moves it aside. The rule marker is then neither read nor counted toward `scanned`.
- `.claude/settings.json`, `.codex/hooks.json` or `.codex/AGENTS.md` is a directory, or a link to one. `setup.ts` cannot write it, so the user moves it aside.
- A marked `.claude/rules/agents-kit-core-rules.md` or `.gemini/config/rules/agents-kit-core-rules.md` is a directory, or a link to one. `setup.ts` cannot write it, so the user moves it aside.
