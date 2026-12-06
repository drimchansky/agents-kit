# Script maintenance

Maintainer-only helper contracts, rationale, and mirror notes. Before editing a helper, read its section and any mirror sections it cites. Shared conventions are in `references/maintenance/repository.md` § *Shared conventions*; runtime contracts remain in `references/scripts/<name>.md`.

Paths are source-root-relative unless explicitly linked.

## `scripts/corpus.ts`

Imports supply the corpus for `dup-check.ts`; this module has no CLI. `corpusFiles(root, handlers)` returns sorted absolute paths, with callers deciding how to handle unreadable entries.

**The corpus contains:** every `.md` recursively under `references/`, every `skills/*/SKILL.md`, `CORE_RULES.md`, and root `AGENTS.md`. This paragraph alone defines that set. The duplicate scan includes run-time script contracts through their directory. `tests/` and `scripts/` remain outside, including their nested `AGENTS.md` files. The `.ts` sources copy prose under sanctioned mirror notes, not duplicate suppression. Maintainer detail under `references/maintenance/` is scanned; the nested entry files remain outside the corpus.

**Every entry is `lstat`ed; symlinks are not followed.** `onSymlink` reports each link and leaves its meaning to the caller. This includes enumerated entries, named members such as `SKILL.md` or root rule files, and the `references/` and `skills/` roots themselves. Roots require inspection before `readdirSync`, which otherwise follows a root link and reads outside the kit. Per-entry checks cannot catch that escape. `dup-check.ts` skips all such links and names them on stderr.

A directory listing failure calls `onUnreadable` with its error code. Missing `skills/` is exempt because a legitimate kit root may contain no skills. Absent or non-regular root rule files call `onMissing` with the reason; nothing else supplies those members. A skill directory without `SKILL.md` is not a skill and produces no report.

## `scripts/dup-check.ts`

Reports normalized sentences of at least **12 words** appearing in two or more corpus files, with each occurrence's `{file, line}`. This detects the drift `references/workflow/one-home.md` prevents: one rule edited at its owner while a restatement silently stays stale.

```
node scripts/dup-check.ts [--allow FILE] <kit-root>
```

**The corpus it reads** comes from the module defined in § *`scripts/corpus.ts`*.

**Symlinks are skipped and named on stderr.** The corpus walker inspects both discovered links and links occupying named members or roots. Following a link back into the corpus would report its target's prose as a duplicate of itself.

**Cross-file only.** Repetition inside one file does not qualify. Once two distinct files share a sentence, report every occurrence, including within-file repeats, so a collapse accounts for them all.

**What the scan does not read.** Skip YAML frontmatter, fenced code, ATX headings, each SKILL.md's `## Core Rules`, and paragraphs containing `a sanctioned copy per`. The first three are not rule prose. Shared-rule skills repeat Core Rules boilerplate; reporting it would bury useful findings. Sanctioned copies already carry mirror decisions (`references/maintenance/repository.md` § *Consumer lists*), so the phrase excludes them without another allow-file argument. The Core Rules skip ends at the next level-1 or level-2 heading, not at a deeper subheading.

**Paragraphs are joined before sentences are split.** Different wrapping must not hide identical sentences. A blank line, heading, fence, list item, table row, or blockquote opening ends a paragraph. Drop each blockquote line's `>` prefix before joining so quoted and plain rules match. A quoted fence closes with the quote, preventing an unterminated fence from swallowing later prose. Join lines with single spaces and report each sentence at its starting line. Sentence boundaries are `.`, `!`, `?`, or `;` followed by whitespace or paragraph end. This also splits abbreviations such as "e.g.", identically in both copies, yielding shorter matching groups.

**Markup is blanked before the split and stripped after it.** Replace markup with equal-width spaces in a shadow paragraph, preserving source offsets. This exposes the boundary in `…keep one inline.** No consumer states…`, where a period otherwise abuts bold markup. Splitting raw text would join both sentences and miss a plain-text twin. Then extract each sentence from the original paragraph and normalize it for reporting and allow-file matching.

**Normalization is what makes two wordings one sentence.** Remove HTML comments, leading list markers, and any following `[ ]` or `[x]` checkbox. Reduce links and images to text; strip backticks, emphasis, and table pipes. Lowercase and collapse whitespace. A word is a token containing a letter or digit; punctuation cannot pad a fragment past the floor. Twelve words separates restated rules from incidental shared phrases.

**The allow-file names intentional mirrors.** Default to `<kit-root>/tests/dup-allow.json`, overridden by `--allow`. Its array entries are `{sentence, reason, files?}`. Normalize sentences again on read, so original casing or markup still matches the report. Optional `files` names the expected kit-relative paths. Suppress only when a group's distinct files equal that set; a third copy or moved copy remains a finding. Without `files`, suppress the sentence wherever it appears. A missing allow-file means an empty list, making the scan useful before mirror decisions exist. Missing reasons refuse the run, preventing unexplained suppressions from becoming permanent. Invalid `files`, anything other than a non-empty path array, also refuse.

**A listed sentence that no longer occurs twice is `stale`, and stale fails.** Otherwise obsolete entries would silently excuse future text after their original copies were collapsed or reworded. Failure requires removing the stale allowance in the same change.

**Contract.** stdout is exactly one JSON object: `{"root":<absolute kit root>,"files":N,"groups":[…],"allowed":N,"stale":[…]}`. Groups are `{sentence,occurrences:[{file,line}]}`, with kit-relative files and occurrences sorted by file, then line. Sort groups by descending occurrence count, then sentence. `allowed` counts entries suppressing a group. `stale` returns each obsolete entry verbatim, preserving casing, markup, reason whitespace, and optional `files` for exact lookup. An entry whose sentence still repeats in different files is neither allowed nor stale; report its group. Skipped links and failure summaries go to stderr.

**Exit status.** Zero means no surviving groups or stale entries; 1 means either kind of finding. Status 2 covers missing/invalid roots, unknown options, unreadable directories or corpus files, and malformed or unreadable existing allow-files. Allow-file defects include invalid JSON, non-array data, missing fields, repeated sentences, or invalid `files`. Unexpected failures also exit 2, not 1. Unlike reporting scripts, this check refuses unreadable corpus files: skipping one could falsely report an incompletely scanned corpus as clean.

## `scripts/executor-run.ts`

Contract: `references/scripts/executor-run.md`.

**Role selection.** The optional request role is the closed executor/tester set. The selected contract, Codex bootstrap, Claude source definition, randomized role name, and receipt must agree. Omission preserves existing executor requests. Tester Claude definitions additionally deny Skill and Agent; the executor route retains its existing frontmatter behavior.

**Why transport is a helper.** Literal stdin, fixed cwd, fresh output, complete logs, and process cancellation prevent shell recipes from losing evidence. Unit interpretation stays with the executor contract and coordinator.

**Why children use owned process groups.** Detached POSIX groups contain the launcher-owned CLI and its ordinary descendants. Cancellation signals only those groups, then collects the child. `codex exec` runs its app server in-process, so the owned group holds no shared service.

**Why output files are fresh.** Reusing a directory could present an earlier final reply after a failed launch. Creating the directory exclusively rejects that ambiguity before any vendor process starts.

**Why the helper reopens no artifact during a run.** A vendor sandbox may let the executor write inside `outputDir`, for example under `/tmp`. The executor could then swap an artifact, or `outputDir` itself, for a symlink. A path the helper or the CLI opened after launch would follow it, redirecting an unsandboxed write. The helper opens the event log and `report.txt` before launch and writes both only through those descriptors. Codex's final reply comes from its event stream instead of a file the CLI writes.

**Why approval uses exec configuration.** A root-level approval flag does not propagate into `codex exec`. The helper sets `approval_policy` through `exec -c`, which also overrides a conflicting saved default.

**Why Claude adapter edits run `tests/executor-run.test.ts`.** The Claude route builds its session-local agent from that adapter's text at run time. It requires top-of-file frontmatter fences, an exact name line matching the selected role, and a `description:` value on the same line. The body also needs a line starting `Install root: ` followed by text. Breaking any of these refuses every Claude launch with status 2, before any CLI probe. The helper replaces the first `Install root:` line whole with one naming the request's `contractRoot`. Other text on that line never reaches the launched prompt. A block-scalar description such as `description: >-` still passes and ships `>-` as the agent description. The launched role takes only the adapter's description and body; its model, effort, and permission mode come from the request. Apart from the tester-specific deny list above, other adapter frontmatter keys never reach the external route. The adapter's `disallowedTools` line therefore leaves `Skill` and `Agent` available to an external Claude executor.

**Why the Claude role takes a per-run name.** A managed agent outranks a `--agents` definition with the same name. With a fixed `executor` name, an organization's agent would run in place of the kit role while the receipt still named the kit adapter.

**Why effort is pinned through `--settings`.** `CLAUDE_CODE_EFFORT_LEVEL` outranks `--effort` and the agent's `effort`, and an `env` block in any settings file sets it at startup. Removing the inherited variable alone leaves those files in force. The command-line settings layer outranks user, project, and local files; only managed settings sit above it. `maxEffortLevel` is the exception: the lowest cap from any scope applies, so the pin cannot raise a capped effort.

**Why Claude runs with an empty fallback chain.** A saved `fallbackModel` chain can finish the packet on another model while the receipt names the requested one. `--settings` outranks user, project, and local files, and the highest source owns the chain whole. Managed chains, model-not-found fallback, and refusal fallback can still switch, so the helper also reads their `system` events. Claude Code 2.1.311 emits `model_fallback` for chain switches, which the Agent SDK reference does not document. A legacy model remap emits neither event and stays undetected.

**Why the Claude role keeps startup instructions.** The session-local role replaces the default agent prompt. Bare mode or stripped startup instructions would also drop the repository instructions the executor contract applies.

## `scripts/goal-structure.ts`

This pure module parses goal definitions and scans task-local Markdown references for task-state and health-check. Keep definition parsing shared so health-check's `goal-id` findings and task-state coverage cannot disagree about malformed or duplicate IDs. Measure offsets on the original line, not the CR-stripped text, or CRLF repairs will target the wrong characters. The reference scanner excludes illustrative Markdown and link destinations; repair uses its offsets to update exactly the references validation recognizes. Inline and reference-style link labels retain destination classification so an outside or unproved target cannot become a local remap. Nested labels resolve to their enclosing link, and a label, code span, or quotation left open across a line break marks its tokens ambiguous for the same reason. Retired IDs come only from goals.md's `## Retired` list. Validation therefore needs no Git history, so untracked stores and moved folders validate alike.

## `scripts/health-check.ts`

Contract: `references/scripts/health-check.md`.

**Markdown reading.** `goal-structure.ts`'s `markdownLines` classifies comments before opening fences. It preserves original text and UTF-16 offsets beside equal-width comment-masked structural text. Comment delimiters inside real fences, code spans, and quotations cannot change comment state. Blockquote comments stay inside their quoted context. A closing fence matches the opener's marker, at least its length, with only trailing whitespace and no greater indentation. Relative indentation accommodates list fences beyond CommonMark's flat 0–3 columns. Status scanning stops at the first `##`-or-deeper heading, bounding the header (`references/workflow/doc-task-files.md`).

Anchor slugs lowercase, retain letters/digits/hyphens/underscores/spaces, then replace each space with a hyphen. Repeated headings receive `-1`, `-2`, …, advancing past allocated slugs.

**The store walk.** `collect`, `nestedTaskDirs`, and task-move's registered-root search use `classifyWalkEntry` (§ *`scripts/lifecycle-constants.ts`*). This shares prunes, container-before-recognition ordering, and stopping at claimed folders. Root sets still differ intentionally in two ways. Move searches nested registered roots independently; this walk folds them into containers (§ *Why physical identity is settled before ambiguity is*). Move searches the canonical root one level deep; this walk recurses into groups. Each difference can expose a task to only one tool. Check these two causes before treating conflicting slug resolution and scan counts as defects.

**Why `nested-task` is the one check that looks inside a claimed folder.** A misfiled role file can make a group qualify as a task. Ordinary walks stop there, hiding every descendant task without a diagnostic. This check descends under the same prunes and reports hidden folders without changing recognition or `scanned`. The group still counts as one task; descendants appear only in this finding.

**Why the citation checks read a line the way they do.** Inline code binds tighter than links. Both scans blank paired backtick spans so illustrated `](` text cannot become a citation. The plain-text store-level scan also uses this blanked line: a backticked path in a fixture description is illustrative. Reading it raw would label an intentional example `dead-citation`. Write intended citations unbackticked, per `references/workflow/one-home.md` § *One home per fact*.

The store scan initially takes the contiguous path characters around a filename. Walking backward through prose would absorb unrelated slashes and report fragments the author never meant as paths. Widen across preceding spaces only to seek a resolvable candidate; stop at the first resolution. Group names can contain any number of spaces at any depth, including directly under a root. Restricting widening to a preceding slash would handle `Hub/Account Management/DECISIONS.md` but miss equally valid multiword paths. The narrow token's start guard also applies to each widened candidate. A space inside an absolute, home, or file-relative path would otherwise widen into a path the root cannot hold, reporting a live citation dead. The guard cannot tell whether the earlier word it meets belongs to the citation. An unrelated word such as `~2` or `/tmp/spec.pdf` also triggers the skip. The dead root-relative citation that follows it on that line then raises no finding. The scan accepts this miss because the guard stops false dead reports for live absolute, home, and file-relative paths with spaces. Resolving guarded candidates on disk would restore the finding but make the scan read outside the walked roots. If nothing resolves, report only the original narrow token. Widening therefore discovers live paths without introducing prose noise. A reported failure keeps the narrow token, but a guard skip drops the failure entirely.

`citation-form` recommends bare slugs only within `references/workflow/task-layout.md` § *Discovery rules for skills*' canonical depth. That means one level, plus the root's own Archive/Backlog. The walk's recursive reach is broader, so uniqueness among walked folders does not prove a slug resolves. Registered roots allow deeper resolution, but this pass cannot distinguish root kinds; the narrower rule gives a valid fallback for either.

Measure depth and fallback paths from the root holding the target, not the citing task. Slug uniqueness spans all roots. Measuring from the citer would falsely label targets in another root outside the store, producing an unfixable recommendation. Name the target's root when different; reserve outside-store notes for targets no walked root contains. This requires finishing all root walks before citation checking. `dead-citation` and `citation-form` stay separate because broken targets permit mechanical repair, while nonconformant forms require deciding which task was intended.

**Markdown mirrors.** Health-check, task-state, task-move, and sweep-scope import `goal-structure.ts`'s line classifier. Task-repair consumes its reference and anchor scans. Health-check and task-state share the heading allocator. Status, steps, and section bounds remain caller-owned readers. Change each affected reader together; they must agree on anchors, terminal status, sweep section bounds, and link grammar. Raw text remains available for Current state reporting. The reference scan mirrors health-check's citation blockquote skip, including lazy continuation lines; only the reference scan ends a quote at a fence line. A line-start comment ends a quote in both only when it leaves its line blank. The classifier strips a trailing CR without shifting original-file offsets.

Both citation readers import `angledTargetText` from `lifecycle-constants.ts`. Shared code prevents the angle-target padding rule from drifting again. Health-check retains paired-comment citation filtering over original live lines, so an unclosed opener remains readable there. It blanks inline code and skips blockquotes, then percent-decodes targets to resolve paths. Sweep-scope instead percent-encodes interior spaces so URLs match its ledger. Preserve these deliberate differences while keeping the shared literal angle-target interpretation.

**Why the core-rules delivery checks copy `setup.ts`'s shapes.** `setup.ts` runs its installer at import, so this script cannot import its constants. The rule-file name and marker, `ANTIGRAVITY_RULE_FRONTMATTER`, `ANTIGRAVITY_SHARED_ROOT` (`.local/share/agents-kit`), the skill `references` target built from resolved paths (`antigravitySkillLinkRewrite` mirrors `installSkills`), `HOOK_ENTRY`, the command test in `isKitHookEntry`, and both block markers are copies. Change them with `setup.ts` in the same edit, along with the hook command, frontmatter, and Antigravity shared root `tests/health-check.test.ts` writes into its clean homes. A stale copy would report every current install as drifted, or pass a broken one. The `references` target mirror resolves only the parents of the skill directory and the shared root. `setup.ts` refuses a linked shared root, so following that link would add a second drift finding beside the shared-root conflict. Registered under `references/maintenance/repository.md` § *Consumer lists*.

**Why the hook entry compares structurally.** Synced settings copies can reorder keys while keeping the entry intact. `isDeepStrictEqual` ignores key order, so only a changed matcher, hook type, or command counts. `setup.ts` keeps one kit entry, so a second one is drift.

**Why the override check trims.** Codex skips a global instruction file whose trimmed text is empty and reads the first remaining candidate, override first ([`codex-rs/codex-home/src/instructions/mod.rs`](https://github.com/openai/codex/blob/main/codex-rs/codex-home/src/instructions/mod.rs)). A whitespace-only override therefore hides nothing, and reporting it would send the user to fix a working setup.

**Why the delivery checks skip a markerless home.** A home with no kit marker never ran `setup.ts`. Per-item delivery findings would bury its one `never installed` line, the fact that tells the user what to do.

**Why an unknown option can drop the number after it.** The `oversized-record` check and its `--record-max-kb N` option were removed. A `maintain` skill installed before that removal can still pass the option to the current script. Without the drop, `N` would become a task root that does not exist. It would then appear in `unreadablePaths`, and `maintain` would read the store as partly unscanned. The drop applies only when no path named `N` exists, so a numerically named root stays reachable after any unknown option.

## `scripts/lifecycle-constants.ts`

This module holds machine-readable copies of the task values whose prose homes `references/maintenance/repository.md` § *Consumer lists* names. Change the values with their prose. A stale status vocabulary reads renamed states as `unknown`, silently disabling stale, done-unarchived, and started-in-backlog checks.

`classifyWalkEntry` shares an ordering, not merely constants: prune, lifecycle container, recognition set, otherwise descend. Only the last two answers change what callers do. Separate implementations can silently omit the container question. `nestedTaskDirs` once did, claiming an Archive folder with a misfiled role file and hiding descendants. Sharing values alone would not prevent that ordering defect. A caller-supplied directory-read thunk preserves each error policy: `listEntries` warns and continues; `readOrRefuse` refuses. It also prevents reading pruned entries.

`holdsRoleFile` accepts names rather than a path, avoiding duplicate reads when callers already listed the directory. Suffix matching excludes the bare suffix itself, which is a dotfile rather than a role file.

`NON_DELIVERABLE_FILES` holds the fixed-name role files outside the recognition set (`references/workflow/task-layout.md` § *One task, one flat folder*). Goal-structure's deliverable exemption and sweep-scope's candidate filter both exclude them beside `holdsRoleFile` matches. Separate copies let the readers disagree on a file's role. An `approaches.md` with a stray Status header would then skip goal-reference diagnostics, although sweep-scope never sweeps it as the deliverable.

`COMPLETED_LINE` is a regex shared by health-check's lifecycle read and task-state's `resultRecords` and `checkpointOutcomes`. Without a plan, health-check counts a result as finished only when it holds this line. `resultRecords` ends an open Step or Checkpoint record at it, and `checkpointOutcomes` stops reading a Checkpoint's Outcome there. One copy keeps all three readers agreeing on what closes a result. Separate copies could let task-state end a record at a line health-check does not count as finished. The line's prose homes are `references/workflow/task-result.md`, which places the closing `**Completed:** YYYY-MM-DD` line only at done, and `references/workflow/task-lifecycle.md` § *Companion result file*. Change the regex with that line's form in either home.

`angledTargetText` is a shared helper, not a prose-home copy; its rationale is under § *`scripts/health-check.ts`*.

## `scripts/orca-status-timer.ts`

Contract: `references/scripts/orca-status-timer.md`.

**Why status wakes need a helper.** Codex exposes no idle wake timer, and an Orca automation persists apart from the coordinator's session. A detached one-shot process gives both hosts the same session-bound wake, with no extra model worker.

**Why the wake is Run mail.** Coordinators often run as Orca chats, which have no terminal to type into. Mail to the Run's coordinator mailbox wakes chat and terminal coordinators alike. The source fixes the send argv, and the suite's literal-transport case pins it. Recheck that argv against the installed Orca CLI's help when Orca changes.

**Why the Orca executable is an argument.** The coordinator selects the executable under Orca's installed guide. Passing it keeps every wake on that same binary and lets the suite substitute a fake.

**Why sending takes an exclusive claim.** The timer process and a `cancel` or `arm` can act on one token at the same moment. Linking a prepared claim file fails with `EEXIST` for the later caller, so exactly one of send and cancel wins. A process that loses sends nothing. A cancel that loses reports `untouched`, and the coordinator rejects that token's wake.

**Why the process also checks the current token.** Two `arm` calls racing on one Run can each launch a process, and only the last becomes current. The other token was never claimed, so only the current-token check stops it. `arm` prunes an earlier token's claim once its recorded process is gone, and the same check covers a process that outlives that prune.

**Why cancel checks the command line.** A recorded pid can belong to an unrelated process after the timer exits. Cancel signals only a process whose full command line names this Run and token. `ps -ww` prints that line whole, whatever the terminal width.

**Why the wait sleeps at most a minute.** Node timers run on a monotonic clock that pauses while the machine sleeps. Rechecking wall-clock time at least once a minute keeps a wake after system sleep at most a minute late.

**Why the deadline is absolute.** The caller states the instant, so tests can pass near-future instants as `scripts/secretary-state.ts wake --at` does. A past deadline would send at once, so `arm` refuses it.

**Why the send has a time limit.** A hung CLI would leave the token `sending` with no wake. The 60-second limit records `failed`, which the coordinator reports and replaces.

## `scripts/pr-comments.ts`

Contract: `references/scripts/pr-comments.md`.

**Why a URL's owner and repo go through `-f`.** `-F` expands `{owner}`/`{repo}` from the current checkout and converts digit-only values into JSON numbers. Both would corrupt literal URL values; GraphQL `String!` variables reject numbers. Use `-f` for the URL's owner and repository.

**Why the `gh` reply is read with a 64 MiB buffer.** `execFileSync` defaults to 1 MiB. Large reviews would abort with `ENOBUFS`, not return a shorter page, losing an otherwise fetchable report.

**Why the entry check goes through `realpath`.** Only direct execution may fetch; tests import the pure layer without network effects. Node leaves `process.argv[1]` as typed but resolves `import.meta.url`. Without normalization, a symlinked invocation compares unequal, looks like an import, and silently does nothing.

## `scripts/secretary-state.ts`

Contract: `references/scripts/secretary-state.md`.

**Why active commands carry paired settings.** Proposal IDs are local to each store. A coordinator-side status check cannot prevent configuration changing before the following decision or apply. Explicit root and cadence bypass configuration and validate physical identity before record access. Legacy no-option and expected-root calls keep configuration-selected behavior; an alias still passes the expected-root check. The store ID continues to derive only from the physical root.

**Why cadence stays outside the checkpoint.** The store carries the resolved interval as runtime data. Reopening with a new cadence changes due-state calculation without migrating events, proposals, approvals, or derived records. `REVIEW_INTERVAL_MS` remains the default export; `Store.intervalMinutes` is optional for existing API consumers.

**Why cadence validation checks the final wake minute.** A representable due date can overflow during minute rounding or the wake shift. Validation uses one captured clock and the runtime cron calculation before record access. The final-slot guard also covers deadlines derived from stored reviews and minimum-lead overflow without imposing a cadence cap.

**Why record access secures the root.** Proposal bodies copy runbook content into a separate tree. The caller's umask can otherwise expose private entries. Securing the existing store root protects existing descendants without an unbounded traversal; new entries receive private creation modes.

**Why events are linked into place.** `linkSync` fails with `EEXIST` instead of replacing a name, so a wrong seq or an unlocked writer cannot overwrite history. `renameSync` would replace silently. A crashed append leaves only an ignored `.tmp-*` file. Writes skip `fsync`, as other helpers do. Power loss can therefore truncate a just-linked file, which then reads as malformed instead of vanishing.

**Why the newest day directory holds the highest seq.** The tail lookup lists only the newest non-empty directory, and seq lookups binary-search day ranges. A backward clock keeps writing into the newest directory, so ranges never interleave. Each read stays bounded by one day's listing and a logarithmic probe, independent of total history.

**Why the helper assigns proposal ids.** An id derives from its first revision's seq, so a rejected id never returns. Revisions increase under the lock. A decision must name the latest revision; otherwise acceptance of an older body could authorize a newer one.

**Why one target holds one pending proposal.** Each body replaces the whole target, so two pending proposals for one target conflict as soon as either applies. A daily review would otherwise file a fresh duplicate for every undecided finding. Refusing the second points the review at the existing proposal's next revision.

**Why the checkpoint keeps each target's latest rejection.** A rejection removes its proposal from pending, and a decision names no target or body. Without this pointer, each review would scan every decision to avoid re-proposing a rejected body. One entry per target bounds that read by file count. An older rejected body for the same target is no longer remembered.

**Why status takes the mutation lock.** Append publishes its event before replacing the checkpoint. An unlocked status between those writes would report a live append as `checkpoint-behind`.

**Why one history call reads at most 1000 events.** A sparse filter could otherwise read the whole history in one call. The cap bounds disk reads as well as output; `next` resumes after the last event read.

**Why the credential guard scans decoded strings.** A raw-text scan misses shapes hidden behind JSON escapes such as `AKIA`. Field names are scanned too. A generic `password=` rule is absent on purpose. It would refuse Vault key names such as `ACCOUNTING_DB_READONLY_PASSWORD`, which are the references records should hold. The `url-password` rule skips a password part that is wholly one placeholder: uppercase `$NAME`, `${…}`, `${{…}}`, `{{…}}`, `<name>`, or `{…}`. Placeholders such as `<from-vault>`, `${PGPASSWORD:-postgres}`, or `${{secrets.DB_PASSWORD}}` pass. A real password shaped exactly like `$UPPERCASE` therefore passes too, since it matches the shell-variable form. Any other password containing `$`, braces, or angle brackets is still refused. The `api-key` rule requires a digit and an uppercase letter after `sk-`, so kebab-case names such as `sk-payments-service-staging-eu` pass. The `jwt` rule requires no word character or `-` before `eyJ`. With `\b`, each `-eyJ` inside a long run starts a new match, so the scan takes quadratic time.

**Why stale-lock reclaim claims the owner record.** Renaming the lock directory aside could move a live lock that changed hands after its owner was read, and leave `lock/` free for a third process. Renaming `owner.json` to a unique claim file keeps `lock/` in place: one contender wins that rename, and others see no owner record and wait. Only the dead owner's token in the claim lets the winner set the lock aside and remove it; any other token goes back unchanged. A crash during a claim leaves an ownerless lock, which reports busy until the abandonment rule below reclaims it. Publication renames a prepared directory that already holds `owner.json`, so a live lock is ownerless only during a claim. Release also sets the lock aside before removing it, so a recursive delete never reaches a successor's lock.

**Why an ownerless lock is reclaimed after ten unchanged seconds.** A claimer that dies between its claim rename and the removal leaves `lock/` without `owner.json`. Writes skip `fsync`, so power loss can also leave an empty `owner.json`. Without a time limit, no contender could reclaim either lock, and every caller would report busy until someone removed it by hand. Each claim rename updates the lock directory's modification time, and a claim finishes within microseconds. A non-empty lock with no readable owner record that changed within `LOCK_ABANDONED_MS`, ten seconds, may still be mid-claim, so contenders wait. After that, a contender renames one entry of the directory to its own claim file, then sets the directory aside and removes it. The contender lists the entries before reading the modification time, so an old time proves that no listed entry is another contender's claim still in progress. That rename has one winner, because each leftover name exists in one directory only and losers find it gone. It also updates the modification time, so no other contender acts on the directory while the winner removes it. A crash at that point leaves another ownerless lock that the same rule reclaims later. Removing the directory without that rename would let two contenders judge it abandoned, and the slower one could set aside the lock the faster one had just published. A readable `owner.json` taken this way means the directory changed hands after the check, so it goes back. The rule never reads a pid, so one case remains. A contender can claim a live successor's record after reading a dead owner's token. If it dies before putting that record back, the live lock is reclaimed ten seconds later, even while its holder still works.

**Why reclaim compares the owner pid's start with the lock time.** The owner record holds only the pid, the time the lock was taken, and a token. A dead owner's pid can pass to an unrelated long-lived process, and a pid check alone then reports busy until that process exits. The owner writes the lock time after it starts, so a process at that pid that started later cannot be the owner. `ps -o etime=` gives elapsed whole seconds with no locale or time-zone formatting. The earliest possible start is the check time minus that elapsed time and one more second. Reclaim requires that start to pass the lock time by `LOCK_CLOCK_SLACK_MS`, five seconds, which absorbs a wall-clock step during a hold. A larger forward step during a hold could still let two processes hold the lock. A failed or unreadable `ps` result keeps the lock busy, as does a pid reused within the slack.

**Why a started attempt holds a lease.** A coordinator cannot list another session's agents. A closed session leaves its attempt active with no stop event. Without a lease, a second session would either duplicate a live job or wait forever on a dead one. Review and apply jobs share one lease, so a review never runs beside a runbook write. The fixed hour bounds that uncertainty: inside it a competing start is refused as possibly live, and after it a new start supersedes. The lease guards starts only. An attempt running past its lease can still complete until another start supersedes it.

**Why proposals carry the attempt.** A stopped or superseded secretary can still return and try to record its results. Requiring the active attempt on each proposal, correction, completion, apply, and hold makes the helper refuse those late writes. A stopped review therefore adds no pending work and marks no review done; a stopped apply writes nothing. Decisions carry no attempt, because they come from the user through the coordinator rather than from a job.

**Why the checkpoint keeps every started token.** A reused token would let a late result from an earlier job pass as the active attempt's. The list grows by one short token per job.

**Why apply records an intent before writing.** A crash between the intent and the result leaves the target either untouched or fully replaced, because the replacement is one rename or link. Comparing the target's hash with the intent's `before` and `after` tells those apart. Settlement writes nothing: it records an already-landed body as applied, or an untouched target as held. The recovered hold ends that attempt, letting a fresh job recheck mutable evidence before retrying the accepted write. A third hash means someone else changed the target, so it becomes a conflict. A failure the helper observes after the intent settles by the same hashes at once, so only a crash leaves an intent for a later apply. Only `Exit` and system errors settle; any other exception stays a crash, which is how the suite simulates one.

**Why apply stages privately and validates before publication.** A sibling temporary file can expose private entries through traversable runbook directories. Private creation prevents that exposure before mode restoration, including after a crash. Capturing the new target's final mode before writing preserves the creation umask. Checking the staged file's device, inode, and bytes before publication rejects substitutions that could replace the target with unaccepted content.

**Why apply cleans only its current temporary file.** Runbook entries may use the same filename pattern as temporary files. A matching name establishes no ownership. Cleanup retains the exact path and identity captured when this invocation created its temporary file. Crash leftovers remain because no durable record proves their ownership. Created-directory cleanup checks each remaining ancestor before removal. Changed identities leave cleanup unresolved, preserving files reached through a replaced parent.

**Why an unsettled intent blocks revisions and decisions.** A new revision replaces the pointer and would erase the record of a half-finished write. A changed decision would let that write land without the acceptance it was recorded under. Only apply can settle the intent.

**Why a conflicted revision needs a new one.** A conflict ends that revision's apply authority, so accepting or applying it again is refused. A concurrent save may restore the original target bytes after replacement, leaving `before` current despite the conflict. The next revision may keep the same body, evidence, and `before`, but clears acceptance and requires a fresh decision. A held revision keeps its acceptance, because a hold for unreadable evidence may succeed on a later attempt.

**Why recovery saves progress apart from the checkpoint.** Append trusts `state.json` as the reduction of every event up to its position. A partial reduction written there would let appends resume on missing pending work. `recovery.json` holds the partial reduction, so `state.json` changes only when replay reaches the tail. Each call still saves its progress, so total replay work stays proportional to history even across interruptions.

**Why an ahead checkpoint replays from seq 1.** A checkpoint past the history tail describes events that do not exist, so none of its reduction can be trusted. A missing or malformed checkpoint gives no position either. Skipping to the newest event would drop every proposal and decision recorded before it.

**Why a malformed checkpoint reports not ready.** The checkpoint is derived state, and writes skip `fsync`, so power loss can truncate it. Reporting `checkpoint-malformed` lets recovery rebuild it from history instead of leaving the store unusable.

**Why apply walks the target with `lstat`.** `realpath` would follow a symlinked component and report a path outside the runbook as inside it. Refusing every symlink component, rechecking each directory's device and inode before the replacement, and reading through `O_NOFOLLOW` keep the write inside the physical runbook. Final verification, recovered-success verification, and failure settlement keep those identities and recheck them around their reads, so an outside file cannot satisfy the accepted hash. Node has no `openat`, so a swap within that last check remains possible but needs a concurrent local writer. The final hash check and the rename are separate calls, so an editor save between them is lost; Node has no compare-and-swap rename. Temporary-file validation and publication also use separate calls, leaving a race with another writer changing the staged path or contents.

**Why the wake minute avoids :00 and :30.** Claude Code may fire a one-shot cron on those minutes up to 90 seconds early, before the due instant. Moving them two minutes later keeps every fire at or after `at`. The one-minute lead covers a wake instant only seconds away. A five-field cron names no year, so a minute that passes before the coordinator arms it would next match a year later.

`openStore` copies the `runbookRoot` rules of `references/workflow/task-store.md` § *The root registry*: a nonempty string, absolute or `~/`, resolved to physical identity. Change both together.

`configuredInterval`, `intervalMinutes`, and `REVIEW_INTERVAL_MS` copy the interval rules of `references/secretary/runbook-maintenance.md` § *Configuration*. They read `secretary.duties["runbook-maintenance"].intervalMinutes`, default to 1440 minutes, and reject malformed known objects. A value must be a positive integer with safe milliseconds and a representable due date and wake minute. Change both together.

For every sanctioned copy of this lock and its functions, see `references/maintenance/repository.md` § *Consumer lists*.

## `scripts/session-triage.ts`

Contract: `references/scripts/session-triage.md`.

**Why `sessions` is tallied in the driving loop.** Count each file before classification. Readable, sniffable transcripts scoring nothing never enter ranked results; unreadable or unsniffable files never reach classification. A downstream tally would silently undercount its claimed window.

**Why selection groups explicit identities.** Codex child logs can repeat parent history and carry the parent's session_id. Only the first session_meta id identifies the current thread. Parent links and Claude sidechain identities join files without multiplying conversations. Stable operation IDs deduplicate counts while evidence retains every matching locator. Text equality cannot establish shared operations across tasks. User request comparisons follow conversation chronology, so copied prefixes in resumed logs cannot erase earlier context.

**Why the Codex fork message bounds inherited history.** Codex copies the parent's history into a child log, ending with a synthetic `turn_aborted` and a fork developer message. Codex stamps those copied records at fork time, a few milliseconds after the child's own session_meta. Timestamps alone therefore cannot identify them, and the copied abort raised false `user-abort` signals. The fork message marks the boundary. Use the last marker, because a nested fork can copy an earlier marker from its parent's history. Only developer-role `response_item` messages match, so quoted marker text elsewhere cannot move the boundary. The timestamp rule remains for copied records that keep their original, earlier timestamps. If Codex rewords the message, triage falls back to the timestamp rule; false aborts return without hiding real signals.

**Why grouping retains summaries.** Each file becomes identity and classification metadata before the next file is read, releasing raw bodies. Exact user fingerprints preserve event/response pairing; normalized fingerprints preserve repeated-request comparisons. Retry fingerprints preserve the existing signature comparison without retaining a slice backed by a large output string. Per-kind timestamps let ranking ignore discarded signals without retaining additional records.

**Why successful output is excluded before matching errors.** Reading code or old reports returns rejection and validation phrases without a new rejection. Only outer process headers and structured result envelopes establish success. An explicit nonzero status takes precedence over quoted success. Codex separates transport metadata and rejection text into blocks, so header removal preserves direct-envelope recognition. A patch event and its tool output describe one operation. File mtime discovers active logs, while record time excludes old incidents; undated fallback stays visible through diagnostics.

**Why conversational selection has a separate sample.** User corrections can occur with no tool failures. Conservative intervention and repeated-request candidates offer review locations, not findings. Three unflagged parent conversations add a bounded path beyond those phrases. Codex event/response pairs need shared identity or adjacent transport evidence; an event elsewhere cannot suppress unique response-only turns. Explicit message-ID conflicts take precedence over shared turns, keeping distinct messages eligible. Housekeeping commands and host command outputs do not establish substantive activity. Telemetry, malformed input, and unknown records remain separate so metadata volume does not imply missing conversations.

**Argument handling.** Peek at separate values and consume them only when their shape matches the flag. Blind `argv[++i]` can swallow a session directory and shorten the walk without a JSON warning. `--top` accepts whole integers, as health-check does; `parseInt` would silently accept `2junk` or truncate `1.5`. Date constructors normalize impossible dates, moving `2026-02-30` into March. An `isoDate` round-trip rejects those and NaN dates instead of shifting the window.

When the window cannot parse, mark every directory unread; stderr alone would leave JSON indistinguishable from a complete clean walk. Parsed JSON `null` and other non-objects count as malformed rather than being dereferenced. Unreadable mtime counts as in-window rather than being assumed out.

## `scripts/silence-watch.ts`

Contract: `references/scripts/silence-watch.md`.

**Why the watch is a helper.** Claude Code checks a `Monitor` command against `Bash` permission rules. A `claude -p` executor denies unresolved requests, and a watch command written at run time cannot match an allowance prepared before launch. One fixed command prefix lets the coordinator allow it with a scoped rule (`references/workflow/executor-engines-cross-vendor.md` § *Claude*).

**Why each sleep is capped.** Node's `setTimeout` replaces a delay above `2 ** 31 - 1` milliseconds with 1, which would turn a long interval into a busy loop. A capped wake finds no new multiple and sleeps again.

**Why a closed stdout ends the watch.** Without a reader, the watch can notify no one. On EPIPE or ENOTCONN it clears its pending sleep, so the process ends with status 0 instead of running until killed.

## `scripts/sweep-scope.ts`

Contract: `references/scripts/sweep-scope.md`.

The Markdown-reading mirror obligation is under § *`scripts/health-check.ts`*.

## `scripts/task-move.ts`

Contract: `references/scripts/task-move.md`.

**Why slug resolution refuses what it cannot read.** Reads deciding slug uniqueness treat `ENOENT` and `ENOTDIR` as silent absence. Other errors conceal possible matches: name path and cause, then exit 2 before renaming. Testing whether one folder holds a role file tolerates an empty answer; proving uniqueness does not. Otherwise an unreadable group could hide a duplicate and let the wrong match move.

Apply this policy to the canonical root, registry file, and all registered roots, because each can conceal candidates. Tolerant readers such as `readdirNames` and `isTaskFolder`'s listing remain only outside resolution. Missing roots warn instead of refusing: they conceal nothing, and one registry can serve several machines (`references/workflow/task-store.md` § *The root registry*).

Path arguments use `boundingRoot`'s tolerant registry read. They need only a containing bound, not a complete uniqueness search. An unreadable registry falls back to `.agents/tasks` with no registry warning. The path route promises one refusal line, and its result does not depend on reporting registry completeness.

### Why physical identity is settled before ambiguity is

Overlapping registrations can find one folder through several paths. Key matches by physical identity so ambiguity counts folders rather than discovery routes. Collapse only aliases of the same resolved root; search nested registered roots independently. Outer walks may prune dotted or `node_modules` ancestors, or stop at a role-bearing parent. Folding nested roots into their containers would make hidden tasks unresolvable by slug. Search surviving roots in identity order so candidate ordering is stable across differently ordered registries. Sorting affects the refusal's presentation, not deduplication.

Store-walk behavior and fence/status mirrors follow § *`scripts/health-check.ts`*.

## `scripts/task-state.ts`

Contract: `references/scripts/task-state.md`.

Markdown mirrors follow § *`scripts/health-check.ts`*.

**Why the entry check goes through `realpath`.** Only a direct run reads task files. Tests import the pure layer, so a module-scope walk would introduce filesystem effects on import. The symlinked-invocation mismatch and normalization are the same as § *`scripts/pr-comments.ts`* describes.

**Why `overfull-result-record` leaves structure reliable.** Readers take a Step or Checkpoint section's heading and its last Commit and Outcome lines, judged on their text outside HTML comments. The line test judges state lines the same way. It can still keep a line whose reading changes once neighbouring lines leave, such as one inside a code span, quotation, or lazy blockquote continuation that an extra line opens. The move's [scratch-copy check](../workflow/task-writes.md#overfull-step-and-checkpoint-sections) re-reads the kept fields and holds such a section. Counting the code in `reliable`, or in `--repair`'s `unresolved` and exit status, would hold work on results written before the thin record shape. `taskState` keeps it in `structure.diagnostics`, and health-check reports it under `result-shape`. `resultRecords` reports each Step and Checkpoint heading. Its `extraLines` lists the line numbers the [`overfull-result-record` entry](../scripts/task-state.md) classifies as extra. Its `commentLines` lists the kept Commit and Outcome lines that an HTML comment touches.

The `structure` report adds reliability and diagnostics without changing the existing coverage fields. The direct CLI scans supplementary task Markdown before reporting; pure callers can supply those documents. It also lists sibling task folders for `dependsOn`; pure callers pass them as `siblingTasks`, and without them `dependsOn` removes no task citation. `--repair` writes task files. The default invocation is read-only. Its command and output contract live in `references/scripts/task-state.md`.

## `scripts/task-repair.ts`

The repair entry point remains separate from task-state's pure readers. Task-state hands repair its full structure report as the validator, so a remap cannot open a coverage gap; importing task-state here would form a cycle. A fresh numeric ID requires a tracked goals file and reachable, non-shallow Git history reaching its creation. Scan historical goal bullets across that history, and reserve IDs listed under `## Retired`; current maximum alone cannot prove non-reuse. Normalize physical paths before looking up a nested task in Git history, since macOS aliases `/var` to `/private/var`.

Use `skipsTaskMarkdown` for the Markdown walk, goal scan, and health content reads. It skips the task-root history and observations ledger. The walk still reads a regular task-root `history.md`, but only to test `carriesStatusHeader`. A Status header makes that file a scan gap, since a deliverable may still use that name. Both files are outside deliverable candidates through `NON_DELIVERABLE_FILES`. Folder statistics also skip history. Read other task-local Markdown before proposing a remap, because an unread file could hold a reference the remap would miss. Write only the four core role files: other documents may be authored, published, or already sent, so their references block a remap instead. Its walk also feeds task-state's ordinary CLI and health-check's `goal-id`, so all three read the same documents and scan gaps. The walk skips subfolders holding a role file; health-check reports those as `nested-task`, except a subfolder named Archive or Backlog, which its walk treats as a lifecycle container. Compare normalized goal identities so decoration cannot hide duplicate definitions. No persistent transaction record exists, so a crash between renames leaves old references for the next structural scan to diagnose. Staging-file sweeping keys on the writer PID so a concurrent repair's files survive. The staging, inventory, and rollback mechanics live in `references/scripts/task-state.md`.

## `scripts/worktree-merge.ts`

Contract: `references/scripts/worktree-merge.md`.

**Why filename dictionaries have no prototype.** `__proto__` assignment on an ordinary object changes its prototype instead of storing a file entry. Null-prototype dictionaries preserve literal filenames during walks, manifest reloads, and filtered reconstruction. Own-property checks distinguish missing filenames from inherited names such as `constructor`. JSON fields and version remain unchanged.

**Why a path is cleared before it is copied onto.** `copyFileSync` follows a destination symlink into its target. Clear links with `unlinkSync`; `rmSync` rejects directory-targeting links unless recursive. Recursive removal would still remove only the link, but unlinking avoids depending on that behavior for either target shape.

Reject options unsupported by their subcommand. `discard` takes none, preventing a mistyped `remove` from becoming an ungated deletion. Dispatch also guards commands absent from the parser, so adding a subcommand in only one place reports it instead of throwing `TypeError`.

One `check-ignore` call filters the full walk. Pass paths over `--stdin` to avoid overflowing argv, with NUL delimiters both ways (`-z`) for newline-bearing filenames. Read replies with unbounded `maxBuffer`; a large ignored cache can exceed Node's 1 MiB default. Failing there would break precisely the trees the filter should drop. Exit 1 means no matches, a successful filter. Only "not a git repository" on stderr yields no checkout; other failures refuse instead of reporting an unfiltered tree. Collect leaves first, filter, then hash so ignored caches cost no hashing.

Normalize receipt and removal worktree paths through `realpath`. This makes `/private/tmp` receipts match `/tmp` removal requests on macOS. When physical resolution fails, retain the merely resolved path. Without normalization, equivalent temp paths would wrongly fail the gate.

**Why `index` hashes live bytes rather than reading blobs.** One read of each file yields both the manifest's SHA-256 and the index's blob id. That proves the index equals the measured bytes without `git cat-file` holding every blob in memory. A file changed since the manifest fails the comparison instead of passing on stale bytes.

**Why `index` asks `diff-files` for intent-to-add entries.** `ls-files -s` lists one at stage 0 with the empty blob, so an empty file matches its bytes, yet `git commit` omits it. `diff-files --diff-filter=A` lists only such entries: a real index entry shows as modified, deleted, or type-changed, never added.

**Why the base check reads directory listings.** On a case-insensitive filesystem, `lstat` resolves a base path's old case after a case-only rename. That rename would read as a deletion still on disk. Compare each component against its parent's listing, NFC-normalized for macOS's decomposed names. An unreadable listing counts as present, keeping the refusal.

**Why `check --out` drops the paths only its baseline measured.** A check keeps measuring a path its baseline measured, even one now ignored and untracked, so no false deletion appears. A fresh `baseline` drops that path. Keeping it in the written manifest would make `index` report it absent from the index and forfeit reuse.

## `scripts/meeting-sync-state.ts`

Contract: `references/scripts/meeting-sync-state.md`. Configuration mirrors `references/secretary/meeting-sync.md`; update both together.
The dedicated store avoids changing runbook history or proposal authorization. Retained settings bypass configuration after startup.
Exported functions accept a disposable home and explicit test clock.
`create` and `archive` accept an in-process `beforePublish` test hook; `archive` also accepts `afterPublish`, and `remove` accepts `beforeDelete` and `afterDelete`.
All three functions also accept an in-process `beforeLock` hook so tests can revoke or supersede a token before a mutation acquires the lock.
JSON cannot supply hooks.
A shared lock serializes attempt revocation and note publication. Identity and body checks preserve observed files, within Node's documented filesystem race limits.
Create-only hard links prevent overwriting racing destinations. Staging stays on the destination filesystem; abandoned private stages are retained unless ownership is known.
Archive receipts use a hash of the provider and stable operation ID, so title changes do not allocate another operation.
Atomic receipt replacement precedes publication. The staged inode identifies publication across an interrupted receipt update, even when unrelated files contain identical bytes.
Archive and incoming/template observations remain separate: recovery can recognize publication while refusing deletion of newer prep text.
Receipt-backed stages survive interrupted calls; cleanup checks the recorded file and directory identities and body hash.
Coverage and source-completeness attestations belong to the sync skill. The helper checks those attestations and filesystem observations, not semantic equivalence.
Interruption guarantees cover process failure, not power-loss durability. External filesystem writers remain subject to the race limits in the caller contract.

Its lock follows the sanctioned mirror list in `references/maintenance/repository.md` § *Consumer lists*.

## `scripts/heavy-run.ts`

The caller owns the receipt and reservation. The private runner is another invocation of the same script and accepts permission only over inherited IPC. Its detached process checks its registered identity before spawning the executable in its own group. The runner records the command outcome and waits for settlement acknowledgement while connected. It records the first cancellation it accepts only after forwarding that signal, and the caller's final write never replaces it. Queue mutations replace one JSON snapshot under the store lock. See the [CLI contract](../scripts/heavy-run.md).

A busy lock can outlast the runner's first start-write attempt. The runner then retries that write until it commits, keeping the spawn-time readings. Each attempt blocks the thread for the lock's whole attempt budget. Retries therefore yield between attempts, with backoff from 50 milliseconds capped at one second. IPC cancellation, signal forwarding and escalation timers run during those yields. Any other start-write failure warns and ends the retry. The `started` message follows the first attempt, and the caller ignores it. The outcome write ends the retry and commits any uncommitted start before `finished` in the same snapshot. The result message and cleanup therefore wait only for the outcome write's own lock contention.

Only the registered runner signals its own group. It retains the observed command outcome before descendant cleanup. Cancellation forwarding and cleanup TERM have separate guards. The runner forwards only the first accepted cancellation and starts the three-second KILL timer then. Cleanup sends TERM unless a forwarded SIGTERM already reached the group. That TERM restarts the timer unless escalation has already begun. A first cancellation that arrives after cleanup TERM still forwards its signal but leaves the timer unchanged. At most one escalation runs. The final KILL goes to each listed member except the runner and repeats until no other member remains. The runner therefore survives to reap the leader and report its signal. A PID reused between a listing and its KILL can still receive that signal. A failed listing during cleanup still lets the group TERM go out. Failed cleanup and escalation listings retry with backoff capped at one second and warn once per failure streak. A KILL that fails with any error except ESRCH warns once per refusal streak, and escalation continues. The runner settles only after a listing shows no other member. When another process KILLs the runner, the caller waits briefly for the group to empty and can still recover the committed result. On caller loss the runner continues supervision and leaves the record for reconciliation.

Admission and snapshot reads reconcile from one process listing under the queue lock. After arrival, the admission loop treats the lock's busy failure as another wait. The admission loop and the runner's start retry recognize that failure by the `heavy-run queue is busy:` message prefix, so the lock copy must keep that prefix. A new start identity at the recorded group leader PID establishes group reuse. After leader exit, surviving members retain the reservation even when no original member identity remains provable. Reconciliation observes processes and never signals them.

State validation runs before mutation. It requires the retained transitions above `discardedThroughSeq` to number exactly `highestSeq` minus that watermark. Because sequences are unique and bounded by `highestSeq`, that count proves no sequence above the watermark is missing. Retained sequences at or below the watermark, such as an older waiter's arrival, are not counted. Helper writes keep the count because transition assignment is the only sequence source and runs leave the active list only through terminal retention. Pruning raises the watermark to the pruned record's highest sequence. Terminal insertion, transition assignment and pruning commit together. The discarded-time watermark takes the maximum outcome time across all pruned records even when wall time regresses.

Status filters keep secretary checks bounded. An unfiltered snapshot at the 500-record cap reaches hundreds of kilobytes, while the other secretary helpers keep output under 32 KiB. `--after` keeps terminal records holding a transition above the reader's boundary, so output grows with activity since its last check. `historyComplete` is false exactly when `discardedThroughSeq` exceeds that boundary, because the watermark is the highest pruned sequence. A boundary above `highestSeq` is accepted because the helper cannot tell a reset store from a stale reader, and the reader already refuses a regressing boundary. The two filters exclude each other because no caller needs both.

Validation accepts a stored result only in a combination the helper writes. A `started` result comes from the child's `exit` event, which reports exactly one of `code` and `signal`. It carries no `reason`. A spawn failure emits only `error`, which writes `not-started`. A `not-started` or `unknown` result carries a `reason` and neither `code` nor `signal`.
