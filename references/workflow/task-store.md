# Store-Level Artifacts and the Root Registry

## Store-level artifacts (optional)

A task store groups folders under a directory tree. Detect optional files by existence and continue silently when absent. Derive listings by walking registered roots (`./task-layout.md` § *Discovery rules for skills*); keep no standing listing artifact. The one exception is a group file's per-child Scope lines (§ *Shared group context*).

- **`DECISIONS.md`**: numbered, dated decisions that bind a whole root or area, or several tasks that share no inherited group file. Tasks outside registered roots inherit no group file. A decision binding only tasks that inherit one group's file goes to that group's Decisions list (§ *Shared group context*), which may cite an existing `Decision #N`. A group question's answer may also bind tasks that do not inherit its group's file. That decision goes here or to an ancestor group's Decisions list, as above. Keep the question's `GQ<n>` id and cite that record under § *Shared group context*. Keep task-local decisions inside the task. Cite `Decision #N — <root-relative path>` as plain text (`./one-home.md`). A self-contained inline copy of a project decision names `DECISIONS.md` as its source. `start-group` never writes `DECISIONS.md`.
- **`DOC_CONVENTIONS.md`**: organization-specific people/mention tables, house style, published-page handling, and tracker project and field rules. Walk ancestors from the task to its containing registered root; the nearest file wins. For an unregistered task, stop at its project root. A start outside any task stops at its containing registered root, else its project root; outside both, walk nothing. Without a file, apply only generic kit formats. Documentation work and tracker writes consume these conventions.
- **`GROUP_CONTEXT.md`**: ordinary task work inherits the applicable ancestor chain under § *Shared group context*, on every invocation.
- **`GROUP_HISTORY.md`**: a group's dated history beside its `GROUP_CONTEXT.md`, under § *Shared group context*.

## The root registry (optional)

`~/.config/agents-kit/config.json` records machine-variant paths the kit cannot derive. Absence is normal: discovery uses the canonical root. No install creates it. `init-config` writes only on confirmation; users may author it directly.

```json
{
  "taskRoots": [
    { "path": "~/Documents/Tasks", "label": "personal" },
    { "path": "~/Work/tasks", "label": "work" },
    { "path": "~/Documents/Repositories/agents-kit/.agents/tasks", "label": "kit" }
  ],
  "kitRoot": "~/Documents/Repositories/agents-kit",
  "runbookRoot": "~/Documents/Notes/runbook"
}
```

- Registration expands listing and slug discovery. It grants no creation destination; apply `./task-destinations.md`. It also participates in inherited-root selection below.
- Skip a missing task-root path and report it once per run. It is not an error.
- Expand `~` wherever the registry is read. Before passing roots as script arguments, expand them to absolute paths; walkers accept no literal tilde. Scripts reading the registry themselves, such as `task-move.ts`, expand their own entries.
- Group task prompts by `label`. Labels are display grouping, not selectors or filtering syntax.
- Walk each registered root recursively to unbounded depth. Prune `node_modules`, dotted entries except `.agents`, and non-real directories, including symlinks. Test Archive/Backlog containers case-insensitively before task recognition: descend through them regardless of misplaced role files. Then recognize folders under `./task-layout.md` § *One task, one flat folder* and stop at each recognized task. Descend through other directories. An inner registered root is searched independently even when the outer root's prunes hide it.
- Keep configuration apart from run state. `~/.config/agents-kit/` holds config; derived markers and findings belong in `~/.local/state/agents-kit/`.
- `kitRoot` identifies a source checkout holding `setup.ts`, `CORE_RULES.md`, and `references/`, not an installed agent home.
- `runbookRoot` identifies one dedicated private runbook directory, separate from task-discovery roots. When present, it must be a nonempty string containing an absolute or `~/...` path; other relative paths and non-string values are invalid. Expand tilde and resolve directory identity before use. Entry and lookup behavior belongs to `./runbook.md`.
- Absent `runbookRoot` opts out silently. When runbook context is needed, report malformed configuration or a missing or unreadable configured source. Do not infer its path from task roots.
- `openStore` in `scripts/secretary-state.ts` preserves these `runbookRoot` rules, a sanctioned copy per `references/maintenance/repository.md` § *Consumer lists*.
- `secretary.duties["runbook-maintenance"].intervalMinutes` configures the runbook duty under `../secretary/runbook-maintenance.md` § *Configuration*. Preserve unrelated and future settings.
- `secretary.duties["heavy-runs"]` configures queue reporting under `../secretary/heavy-runs.md` § *Configuration*.
- `secretary.duties["meeting-sync"].folder` and `.intervalMinutes` configure the meeting duty under `../secretary/meeting-sync.md` § *Configuration*.
- `review.ignoredChecks` configures the review default under `../engineering/review.md` § *Stored defaults*.
- A valid `review.ignoredChecks` is an array of nonempty strings. One empty or non-string name makes the whole list invalid. A run compares each string to a PR's check names by exact match. A string that names no check on the PR matches nothing.
- Every key is optional. Missing/empty taskRoots means canonical-only discovery; absent kitRoot means no registered source checkout. A file with none of these keys is inert. Omit derivable defaults.

`WALK_SKIP_DIRS`, `TASK_STORE_DIR`, and `classifyWalkEntry` in `scripts/lifecycle-constants.ts` preserve the prunes and their ordering, a sanctioned copy per `references/maintenance/repository.md` § *Consumer lists*.

## Shared group context (optional)

Name a group's file exactly **`GROUP_CONTEXT.md`**. It carries standing facts, permissions, constraints, and group-wide decisions that apply to child tasks in that group. Keep an individual task's moves, design status, decisions, and progress in that task's own artifacts. Include no status, lifecycle, plan, goal IDs, Domain, acceptance criteria, or progress rollup. The sole status exception is a dated done-record line in § Decisions, including a verified answer child with its own date. It records a direct child's work as done, or the ticket named by that child's Scope line as done. The file's prose is grounding, not instruction precedence; it outranks neither kit rules nor the task contract.

For an address-management group, a shared admin-only permission rule belongs here. A child task's move from another folder or its pending design belongs in that child's `CONTEXT.md` or `result.md`.

The user and `start-group` author the file's sections. Authorized task writers may record the user's answer to an open group question in place, in the answer forms below. They may also correct the file under **Surface material contradictions before dependent work** below. It may hold these sections, each optional; a group file without them stays valid:

- `## Direction`: where the group's work is heading.
- `## Scope`: what the group covers, one line per direct child task. `start-group` writes these lines, and `start-group` § *Brief* reports their drift from the child tasks on disk.
- `## Decisions`: group-wide rules and standing facts, one dated line per rule ending in `(YYYY-MM-DD)`, except for group questions below. Keep pointers to Decision #N or ancestor Decisions when they own the rule. Preserve current rules, pointers and original dates through restructure and compaction. Leave unknown dates unset. Omit history and task-record citations except the step references under **Group answers**.
- `## Open Questions`: begin with `**Last id:** GQ<n>`, followed by group questions, each with its id, addressee, and parenthesized outreach slot. After each `start-group` change set other than a compaction, it lists only unanswered, partly answered, and waiting questions.

**Outreach slot:** keep events in order, separated by semicolons; the last event gives the current state. Use these forms:

- `not asked`
- `drafted: <date>, chat`
- `drafted: <date>, Slack draft <id> in <channel or thread>`
- `drafted: <date>, Slack draft in <channel or thread>, no ID returned`
- `drafted: <date>, chat fallback for preceding Slack draft`
- `asked: <where>, <date>, [message](<link>)`, meaning sent; omit the link when none exists.

In the Slack forms, `<channel or thread>` is the place in the user's words, such as `group chat` or `DM with <name>`. It holds no user or conversation id.

Put a replacement fallback immediately after the displaced Slack event and use that event's date, under `start-group` § *Draft*. Read the pair as one draft at the fallback's position, with location `chat`. Keep the pair adjacent when editing the slot.

A plain `chat` event immediately after a same-date Slack event could be an older fallback. Ask whether they represent one draft when that affects a match or an edit and their relationship is unclear. Leave older slots as written on read.

Append follow-ups to this slot, preserving earlier events. Read existing `(asked: …)` entries as sent without rewriting them. A missing slot means the state is not recorded. `start-group` § *Group file entries* governs new entries.

**Group answers.** In Open Questions and Decisions, read and write one entry per question, including all its children. Keep the id, addressee and outreach slot on the Open Questions parent. Write one child per settled part, even for a single answer.

```markdown
- GQ3 — Which label, theme and size? — ask you (not asked)
  - Required by: Web/04-ui Step 1 — theme
  - Required by: Web/04-ui Step 2 — label
  - (2026-12-02) Rule: Red (2026-12-01) | Blue
  - (2026-12-03) Rule: Use the dark theme
    - Awaits: Settings/DECISIONS.md
  - Open: Which size?
```

Before rewriting a question, remainder or answer, preserve each step dependency from the whole entry under its original id. Keep one `Required by:` child per dependent step before the answers. Give the task path under **Group dependencies**, step number and required parts, omitting parts for a whole-answer dependency. Keep these references through promotion, correction, restructure and compaction. Use them only for dependency checks. They contribute no rule text, answer part or decision and authorize no task edits.

Prefix each rule with its decision date `(YYYY-MM-DD)` when known. Treat each field's entire value as literal text. Prefix each continuation with `> ` at the field's content indent. Only a separate answer child starts another part. Keep earlier parts in order. An unanswered question has no answer children. After the first answer, put any remainder in one final `Open:` child. Narrow or remove that child as answers arrive.

Find each part's home under `DECISIONS.md` in § *Store-level artifacts*. Nest `Awaits: <home>` under each external rule. Only `start-group` replaces a matching wait with `Recorded: <record>`.

- **Partly answered:** an open remainder, even with pending records.
- **Waiting:** no unanswered part but a record still pending.
- **Answered in place:** nothing unanswered or pending. Count it as answered before promotion.

Read older inline answers and `see <record>` pointers in both sections without rewriting on read. Keep any `expected rule:` and date. Recognize `partly answered:` with `; open:`, full answers without waits and other explicit remainders. Attach `; awaits record in` or `; recorded in` to its preceding part. Keep any following local rule and its date. Treat ` | ` as a separator only when the evidence establishes separate parts. Preserve the entry if boundaries or ownership are ambiguous. Ask for clarification before classifying it, changing it or applying dependent edits. Use children when rewriting an unambiguous answer.

`<home>` is `<path>/DECISIONS.md` or `<path>/GROUP_CONTEXT.md § Decisions`, cited by its path from the group's selected root. Use the absolute path when the home's file lies directly in that root, or when the group lies outside every registered root.

`<record>` identifies the specific decision by `Decision #N — <path>` or by the ancestor's `<home>` and decision subject.

On promotion use `- GQ<n>:` as the Decisions parent. Keep all children in order with their original rules and dates. For each external part replace `Recorded:` with `See:` and `Rule:` with `Expected rule:`. Retain that answer verbatim for comparison only. The cited home alone governs. Preserve the pointer, expected rule and original date through restructure and compaction, even when the record no longer matches.

**Restatements.** Under a superseded local answer's `Rule:` in Decisions, nest `Restates: GQ<n>` for the authoritative question in this file's Open Questions or Decisions. Use `Restates: standalone` for a Decisions entry without a question id. The copied rule text and date identify the exact part within that target. Copy both verbatim, leaving an unknown date unset.

Before drafting a change to Open Questions or Decisions, resolve each restatement against the unchanged file under **Check each part independently**. When correcting a part in place or replacing it, follow any replacements to the unique final governing part in the draft. In the same edit, point every verified copy of the changed part directly to that unmarked part. Copy its rule and date verbatim. Preserve each original id with its step dependencies under **Group answers**, unrelated siblings and any remaining open parts. Leave each external pointer, expected rule and original date intact. Include these updates in any required proposal or offer.

Check each new or refreshed copy against the draft under **Check each part independently**. Leave broken copies and those without a unique successor unchanged and pending. Report them and hold dependent edits. Hold any change that would silently make such a copy resolve to an unconfirmed target.

**Check each part independently.** Match each restatement to exactly one unmarked part in the named question or among this file's standalone Decisions. Require identical rule text and date, including an absent date. Check that the target still governs and verify its own records before using it under the original id. Treat missing, ambiguous, stale, chained or cyclic targets as pending.

For each wait, recorded reference or external Decisions pointer, read its own home. Require one current record equivalent to the original answer and matching any cited identity and rule date. Count only the authoritative part, never a restatement. Keep unmarked matches distinct even when identical. For an older pointer without the rule, require independent evidence of the original answer. Neither the current record alone nor a matching number, subject or date establishes equivalence.

Report missing, unreadable, ambiguous, stale or conflicting evidence. Keep the reference and treat that part as pending without asking the settled question again. Apply dependent edits only when every part they need is settled and every required record matches. Continue independent edits.

**`GROUP_CONTEXT.md` has a 40 KB budget**, measured as the file's size on disk with 1 KB = 1,024 bytes (40,960 bytes). The `start-group` brief reports a file over the budget.

Only `start-group` assigns question ids. Take the next number one above the larger of Last id and the highest `GQ<n>` anywhere in the live group file. With neither, start at GQ1. Update Last id in the same write that assigns an id. A restructure retains the highest allocated number. When an edit would remove its last occurrence, preserve that number in Last id before removing it. An empty new group starts at `**Last id:** GQ0`.

**A task cites a group question by id.** `start-group` writes the entry `- GQ<n>: see <group path>/GROUP_CONTEXT.md` in that task's `CONTEXT.md` `## Open Questions`. The answered form reads `- GQ<n>: answered, see <group path>/GROUP_CONTEXT.md` and copies no part of the answer. A section name after the file path leaves the form and its id lookup unchanged. Either form may carry the task's own partial answer or task-local facts after the citation.

The group path is root-relative when the task's selected root is the group's registered root and the group lies below that root. It is absolute otherwise, including when the group is that root itself. Resolve a root-relative group path against the citing task's selected root. Look up the id in the cited file, even when that file lies outside the task's inherited chain, as for a task in an inner registered root. Take no other grounding from a file outside the chain. Resolve root-relative paths written in the cited file against the most specific registered root containing that file.

For either form, read the whole live entry starting with that id, regardless of the citation label. In either section, read every local rule and apply **Group answers** and **Check each part independently** before classifying the id.

- A missing or unreadable file or absent id makes the citation unresolvable. Report it.
- Any unanswered part or pending record keeps the citation open, even in Decisions.
- Otherwise a Decisions entry starting with the id or an answer in place answers the question.

When writing the citation, use the open form unless the lookup confirms the whole answer. The writer answering in place and `start-group` promoting that answer use the answered form. Any task writer may use it for a confirmed Decisions entry. Preserve task-local text through promotion, including attached [waiting edits](./task-writes.md#waiting-edits). Their expected rules are separate from the citation and cannot establish the live answer.

**Group dependencies.** Resolve each dependency by file and whole `GQ<n>` under **A task cites a group question by id**. For a bare id in a task file, use `GROUP_CONTEXT.md` in the task's [group folder](./task-siblings.md). This shorthand does not qualify a task citation for rewriting. A dependency requires the parts it names, or every part when it names none. An unresolved dependency blocks. Require a unique, settled answer for each required part under **Check each part independently**. A confirmed part can clear its own dependency while the citation stays open.

For execution and status, check group dependencies in Current state, including [retained Pointers](./task-result.md#record-keys), and the active Blocked or In review section of `result.md`. Check each against live evidence for its dependent step or acceptance, including waits without a pending step. The named step identifies the dependent work. Only unmet dependencies block it.

On a plan step's `**Depends on:**` line, use a bare id or either citation form above without the bullet. Separate group dependencies from other items with semicolons. Treat the span from the id through `/GROUP_CONTEXT.md` as one citation, including spaces and numbers in the path. `GROUP_CITATION` in `scripts/task-state.ts` mirrors these path citations under `references/maintenance/repository.md` § *Consumer lists*.

Check the actual line in `plan.md`, never task-state's `steps[].dependsOn`. A line starting with `none` cites nothing. Check group questions naming the step in `CONTEXT.md` or `plan.md` Open Questions. Include open and answered citations outside the inherited chain. Keep each step and its required parts with the citation through rewrites and promotion.

Independently check Open Questions and Decisions in every group file the task inherits under **Read root-to-task**. Match the task path and step number in `Required by:` children and in the wording, including open remainders and older entries. Resolve each match in the file containing the question, even without a task citation. Use only inherited grounding and specific lookups, including the required records.

Write and match the full task directory path relative to the group owning the question. Use `Web/04-ui` for a nested task and `./04-ui` for a direct child. Omit lifecycle containers under **Lifecycle containers are transparent**. Accept an older bare directory name only when it identifies one task below that group. Check directory identities under § *The root registry* without importing other tasks' grounding. If the target is ambiguous, preserve the reference and hold every candidate's named step and dependent edits for clarification.

**`GROUP_HISTORY.md`** sits beside `GROUP_CONTEXT.md`. Only `start-group` appends it, once per decision made in a change set that writes a live file. A restructure, compaction, or new group file appends one record for the entire operation. Use the [task history entry](./task-history.md) with the prior and new wording of each rewritten or removed Decisions entry, including its children. Preserve task ticket and grounding edits in the affected task's own history. Append without reading any existing contents. Topics may repeat. A skill reads or cites this history only at the user's explicit request. Tasks cite the live group file. Report a group that still holds `GROUP_LOG.md` as needing hand repair.

A group file alone establishes no task. A recognition-set file such as `CONTEXT.md` does: the walk claims that group and hides tasks beneath it. Keep role files out of grouping directories. `health-check.ts` reports such hidden tasks as `nested-task` (`../scripts/health-check.md`).

**Select the root** as the most specific registered directory physically containing the task, whether resolution used a slug or path. Expand tilde, resolve directory identities, compare whole components, and collapse aliases. Missing registered paths select nothing. An explicitly registered canonical root participates normally; outside registered roots, inherit nothing.

**Read root-to-task**: the selected root's own group file, then those in ancestors through the task's immediate parent, then task-local context. Apply **Check each part independently** to inherited group answers before relying on them. Exclude siblings, descendants, and everything above the selected root. Identify the selected root and cite each source by its plain root-relative path throughout the work. Also read each `Decision #N` that a chain file's `## Decisions` entry points at, under `./task-layout.md` § *Reading a resolved folder* step 4.

Registering an inner root shortens this chain without warning. Register it when only inner grounding should apply; leave it unregistered to retain outer constraints.

**Lifecycle containers are transparent.** Ignore a group file directly inside an Archive/Backlog container below the selected root, case-insensitively (`./task-archiving.md`, `./task-backlog.md`). Ordinary groups on either side still apply. Always read the selected root's own file, whatever its name. Filing in place preserves inheritance; moving between groups may change it.

**Absence is silent; unreadability is reported.** Name an applicable file that cannot be read and why; treat grounding as incomplete. Report symlinks and other non-regular group entries as unsupported rather than following them.

**Surface material contradictions before dependent work.** Quote both statements with their sources; do not resolve conflicts by read order. Apply the running skill's clarification and write rules. `implement-task` may correct a group statement disproved during execution under its Correcting Grounding rules. Task writers apply `./task-writes.md` § *Ticket and group corrections*. Record the full decision in the task's history. An answer that stays in Open Questions may point to its live rule. Keep that evidence pointer out of the Decisions entry when the answer moves. An answered question may stay in place until the next `start-group` change set other than a compaction moves it into Decisions.

Read files from disk on every invocation; introduce no cache, manifest, CLI, or registry key. Do not bulk-copy group prose into tasks or sweep its links. DOC_CONVENTIONS retains its independent nearest-file lookup.

### Group write lock

Every kit writer takes one set of locks for an answer, correction, change set, [sibling citation](./task-siblings.md#writing-sibling-citations) or [step revision](./task-siblings.md#revising-a-cited-plan), including task-only edits. Lock each group whose file changes and each group whose question or decision governs an edit. Follow required records through every governing `GROUP_CONTEXT.md`, including ancestor decisions. Recheck `DECISIONS.md` records without locking that file. Skip locking for read-only work and barred writes.

**Step references.** When adding or redirecting a step's group dependency, lock the question's group and the dependent task's [group folder](./task-siblings.md). Include references in wording, `Required by:` and task files. Apply these checks even when no task file changes.

- When drafting, resolve only the named task under **Group dependencies**. Retain its directory identity, selected root, plan state, step number and intended work across retries.
- Under all locks before writing, recheck the task and root. Compare the live regular plan and named step with that baseline. For a step first defined in the same plan write, confirm the original plan state, including absence, and check the draft step.
- For a reference in the group file, check inheritance under **Read root-to-task** at drafting and again under lock. An inherited reference needs no task citation. Otherwise require a durable citation in the task's Open Questions or the step's `**Depends on:**` line under **Group dependencies**. Match the resolved group file path, whole id, step and required parts or whole answer. Check the live sources and all proposed rewrites.
- Outside the chain, require the question and id live before adding the citation. For a new id, first save the question without the reference only if authorized. Under the same locks, verify the task citation on disk against the live question and draft before writing the reference. Preserve existing dependencies throughout. If any prerequisite is barred or fails, hold the reference and dependent edits.
- Hold on missing, ambiguous, unreadable or changed evidence. Release before resolving drift. Never transfer a reference to different work at the same number without clarification.

Locking a group folder solely for coordination requires no group file read. For task grounding outside the inherited chain, limit lookups to explicit citations and required records.

1. Resolve the groups under § *Shared group context* and collapse directory aliases. Hold the write unless the full set resolves on one filesystem. Name creation and removal of each temporary lock in proposals and offers. Obtain all required consent first under [the invocation gate](./skill-conventions.md#the-invocation-gate). Locking changes neither inheritance nor file write permissions.
2. In physical path order, acquire each group's lock once by atomic `mkdir` of `.group-write.lock` beside `GROUP_CONTEXT.md`, without `-p`. Retain each directory identity. On any failure, write nothing, release acquired locks and report the path and error. Never wait for or remove an existing lock, even if apparently stale.
3. With all locks held, reread each applicable live `GROUP_CONTEXT.md` in full or confirm its absence. Compare with the draft's baseline and recheck the lock set, sources, permissions, dependent targets and required records before writing. For edits to Open Questions or Decisions, repeat the **Restatements** checks against this read and the draft. On any drift, write nothing and release all locks before rebuilding from current files. Preserve intervening answers and events. Match each proposed answer against the saved parts and open remainder. Add only distinct, still-open parts and narrow the remainder accordingly. Hold unclear or conflicting changes and their dependents.
4. Keep all locks through dependent edits, history appends and verification. In `finally`, even on partial acquisition or write failure, release only the locks this attempt acquired. Use `rmdir` only after matching each directory identity without following links. Report failed releases and partial writes. Release before asking, waiting or calling external services. On retry, repeat from step 1 with the full set. Reuse approval for unchanged named writes unless the skill requires a fresh offer. Renew required approval for changed or omitted writes.

## Resolving `<kit-root>`

For `node <kit-root>/scripts/<name>.ts`, use the source checkout from config's `kitRoot`, expanding tilde before joining the path. Without that key, a Claude Code plugin install root (`./reviewer-session.md` § *Adapter defaults*) serves, since the plugin ships `scripts/`. A `setup.ts` home cannot substitute: it contains no scripts directory.

- Missing config or key outside a plugin install: ask for the checkout path, rather than infer one from the installation.
- No available checkout: report the helper unavailable and use only the citing skill's stated fallback; otherwise stop.
- Read `references/scripts/<name>.md` for CLI/stdout contracts. Skills cite `./references/scripts/<name>.md`; references cite `../scripts/<name>.md`. Maintainer rationale: `references/maintenance/scripts.md` § *`scripts/<name>.ts`* (maintainers only).
