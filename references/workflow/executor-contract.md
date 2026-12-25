# Write-Mode Executor Contract

Execute the supplied unit/segment and return evidence (§ *Launch packet*, § *Consumers*). Host defaults/engine: `./executor-routing.md`; probes: `./agent-fanout.md`. This file addresses the executor. The coordinator's segment, routing, intake, and binding rules are in `./executor-coordinator.md`, which an executor does not read.

## Launch packet

The coordinator supplies:

- Unit text, verify criterion, and the full text of cited completion contracts.
- Exact edit paths, or the unit's stated scope.
- The area in scope for `../../CORE_RULES.md` § *Ask Before Assuming*.
- Context unavailable to the executor, with absolute paths. For reachable files, give paths and non-obvious facts; otherwise provide verbatim content.
- Prior decisions, who made each one, and agreed boundaries.
- The `../../CORE_RULES.md` excerpts below, verbatim, only when the coordinator's session did not start with the always-on core rules. Those rules come from the `setup.ts` Claude Code rule file `~/.claude/rules/agents-kit-core-rules.md`, the Antigravity rule file `~/.gemini/config/rules/agents-kit-core-rules.md`, or the marked core-rules block in `~/.codex/AGENTS.md`. Reading `CORE_RULES.md` during the session does not count.
    - Relevant `../../CORE_RULES.md` § *Ask Before Assuming* text.
- Domain guidance: universal per-unit sections verbatim, including code-style Comments for code and documentation's link sweep for documents; overlays/triggered pack files as absolute paths, or explicit `none`.
- Required checks: the criterion and every domain per-unit check (`./execution-loop.md` § *Two verification tiers*). Each names its owner (`executor` by default, or `coordinator`), exact command/procedure, assertion, passing condition, absolute execution root, and needed capability. Preserve assertions and passing conditions when assigning ownership or retargeting paths. Every check leaves the runner's cache on (`../engineering/boundary-scope.md` § *Never disable the runner's cache*).
    - For extra engineering lint, type and spec checks, specify the runner, fixed options and per-tree target procedure from `../engineering/verification.md` § *Two verification tiers*. Assign the edited run to the executor at the effective root, unless `./executor-engines-cross-vendor.md` § *Prepare and collect* gives it to the coordinator. In a batch worktree, keep a heavy run as a coordinator `pending` leg under `./parallel-batch.md` § *Coordinator-side parallel batch* → **Heavy commands wait for the integrated tree**. Name the coordinator and the segment's absolute comparison worktree path for the conditional pre-unit check. Resolve only target arguments after edits.
- Whether this unit ends at a selected tester boundary; the executor returns after that unit without launching a tester.
- The manual silence-watch command `node <kit-root>/scripts/silence-watch.ts` or `none (<reason>)`. Follow [Shell commands](./delegated-waiting.md#shell-commands) for all background commands, including required checks. On Claude Code, arm the [manual watch](./delegated-waiting.md#manual-watch) as [managed checks](./delegated-waiting.md#managed-background-checks) direct.
- One absolute effective root and its placement (§ *Execution boundaries*).
- One absolute scratch directory under `./agent-scratch.md` § *Assignment*, or `none (<reason>)` if executor scratch is unavailable or unwritable. Follow its § *Agent rules*.
    - For an engineering unit with `none`, include the absolute path to the coordinator's pre-edit capture.
- Consumer label naming a § *Consumers* entry and its coordinator binding. Supply all context; interpreting the packet requires no skill/consumer-definition fetch.

A segment packet gives domain guidance, the effective root, the scratch directory, and the consumer label once for all its units, and every other item per unit.

Report missing/ambiguous items or unregistered packets (§ *Consumers*) without editing. Infer no root from adapter, installation, or shell.

## Execution boundaries

Placement is independent of engine. Serial units use the shared tree; eligible parallel units use coordinator-managed worktrees (`./parallel-batch.md`).

- Work within the effective root except for scratch files. Only the coordinator creates, switches or substitutes worktrees. Outside that root, keep any file you create yourself in the assigned scratch directory.
- Edit only the packet's surface. Apart from the complete-fix need below, report a needed outside edit as an attempted scope escape. Writes in the assigned scratch directory are not scope escapes. Neither is output that required checks and their tools write outside the root, such as temp directories and runner or package caches.
- Change work products only; records, statuses, and completion verdicts remain with the coordinator.
- Apply the effective root's instruction hierarchy and packet guidance before editing. Make the cleanup `../../CORE_RULES.md` § *Ask Before Assuming* requires inside the packet's surface. Exclude other cleanup and unlisted units; execute segment units in packet order.
- When the complete fix needs an edit outside the packet's surface, make no outside edit. Return a pending choice that names the outside part and says whether it lies inside the packet's area. Give extending the surface and deferring that part as its options. Leave the decision to extend to the coordinator. That need is not an attempted scope escape.
- Read `../../CORE_RULES.md` § *Ask Before Assuming* before editing if neither your context nor the packet supplies it. Its absence from the packet is then not a missing item.
- Return unresolved impactful choices to the coordinator before dependent edits. Continue independent authorized work under `../../CORE_RULES.md` § *Ask Before Assuming*.
- Live sandbox, approval, and managed security policies override adapter defaults and this contract. Preserve those boundaries. On denied writing or verification, stop and report a blocker without requesting or assuming broader access.

## Verification and fallback

Run only required checks assigned to you, using the effective root. Use the authorized runner and fixed options with the targets resolved for that tree. Report the actual arguments for each run and identify any empty target list skipped under the procedure.

For engineering diagnostics, use the coordinator's pre-edit capture when supplied. Otherwise, capture each unit separately in assigned scratch before editing under `../engineering/verification.md` § *Two verification tiers* → **Diagnostic procedure**. Report the capture paths under `Verification`. Return remaining diagnostics with the edited run's four evidence fields. Mark the coordinator's comparison `pending` only when that procedure requires it.

Fix and rerun failures within scope. Report required coordinator checks as pending, retaining their packet definitions. Prove each unit's executor-owned checks before its successor. End the segment on failure, at a selected tester boundary or at the first unit requiring a coordinator check. This includes a diagnostic comparison as soon as it becomes required. Return that unit's evidence and mark unreached units `not-started`. Health remains coordinator-only.

Report execution blockers without changing root/scope. The coordinator applies the binding's fallback. A check the packet declared open is not an execution blocker; it takes the open-check pause under `./executor-coordinator.md` § *Write-mode routing* → **Coordinator-owned checks**.

Pending impactful choices require user input under `../../CORE_RULES.md` § *Ask Before Assuming*; a fix-findings coordinator settles them under the run's choice mode (`./executor-coordinator.md` § *Write-mode routing*).
Fallback cannot select an option, authorize dependent work, or establish completion while that choice remains pending.

## Evidence report

Use the same report for native and external execution. Report each unit in packet order. Include every heading, using `None` for empty fields except `Outcome`:

- `Outcome`: `ready` means ready for coordinator intake, never accepted completion. Use `blocked` when execution or required verification cannot proceed, apart from the checks `ready` may include below. Use `needs-decision` for work held on an impactful choice. Use `not-started` for unreached work, naming what prevented its start.
- `Commands run`: every command/tool action materially reading, changing, or verifying the unit.
- `Changes`: each changed `file:line` within the effective root, and its change.
- `Comments added or edited`: each comment and its non-obvious invariant.
- `Verification`: retain each required check's packet definition and identify its proof owner. Executed checks give the exact command/procedure, its output or evidence, exit status or pass/fail result, and absolute execution root. Report all four fields separately for each run. A command gives its raw output verbatim. Past 50 lines, a whole-line verbatim excerpt may stand in when it keeps the command's result and summary lines and every failure diagnostic. The excerpt marks each elision with its line count. A procedure gives the observable evidence its domain's `verification.md` names. Anything else in place of a command's raw output counts as a missing field, including a summary, paraphrase, or unmarked elision. Label assigned coordinator checks `pending`; checks unavailable to both parties remain `open`, naming the missing capability. A covering spec that `ready` may include unrun takes the `not run in-session` form of `../engineering/boundary-scope.md` § *Infra-bound commands* instead.
  Mark engineering commands that ran on the shared tree after the segment's last edit and left the work product unchanged.
- `Sources consulted`: external sources, linked where available.
- `Blockers or attempted scope escapes`: active denials, missing capabilities, host failures, outstanding required-check failures, and outside edits considered or made. A complete-fix need returned under `Pending choices` (§ *Execution boundaries*) does not belong here.
- `Pending choices`: researched viable options, material trade-offs, any user preference already supplied, a recommendation with its reasons, or why none is supportable, and the held dependent work.
- `Settled choices`: for each choice between viable alternatives settled within the unit, name the decision, main alternative, and reason.
- `Recovered incidents`: failures of a tool or step that no required check names, overcome within the authorized packet, with successful replacement evidence under `Verification`. A required check stays under `Blockers or attempted scope escapes` while the latest run of its unchanged packet definition fails. A failure that rerun cleared needs no entry beyond `Commands run` and the passing run under `Verification`.

Keep security denials, scope concerns, pending choices, and outstanding required-check failures in their active fields. A recovered incident cannot conceal them.
`ready` may include pending checks only when explicitly assigned to the coordinator, and open checks only when the packet declared them open. A covering spec whose infrastructure neither party can reach counts as unrun, not failed, and `ready` may include it unless the unit's criterion names it (`../engineering/verification.md` § *Two verification tiers*). While an assigned comparison is pending, report the edited run's nonzero exit under `Verification` and leave the diagnostic verdict pending. Every other executor-owned check must pass. Failed or unassigned checks cannot be deferred as coordinator work.

Send the report only as the coordinator reply. Make no completion claims, status updates, or report-file writes.

## Consumers

Only these consumers issue coordinator packets.

### implement-task

- **Edit surface:** Touches paths, else What's scope. Exclude task folders/records, GROUP_CONTEXT files, and `GROUP_HISTORY.md`, which only `start-group` writes; grounding corrections and records belong to the coordinator.

### implement

- **Edit surface:** declared paths, else stated scope. Write work only; the coordinator's chat is the sole record.

### fix-findings

- **Edit surface:** selected working-tree code and documentation within the packet's surface. No staging, commits, other Git mutation, findings-report edits, source replies/resolution/push, or live-page writes. The coordinator's chat report and each concern batch's commit, or the run's one commit under `-1`, are the record.
- **Outside the delegation surface:** findings the run does not fix receive no edits, including Withdrawn and Inconclusive findings.
