# Engineering Verification

What "verify" means when the domain is code: the recipe behind the neutral verification tiers, Stop-the-Line, health boundaries, and the acceptance gate in `./acceptance-gate.md` (`implement-task`, `implement`, `review-task`, `resume-task`, and code fixes in `fix-findings`). `../workflow/execution-loop.md` owns *that* you verify and gate; this file owns *what to run*.

## Two verification tiers

`../workflow/execution-loop.md` § *Two verification tiers* defines the tiers; this is the code recipe:

- **Unit outcome**: immediately run the unit's stated verify criterion (the consumer's **Source** binding, `../workflow/execution-bindings.md`). Then validate every comment the unit added or edited against `code-style.md` → Comments, that unit's comments only, and fix what it prohibits. Then, where the project exposes them, run its formatter and linter only on touched files present in the edited tree. Where it exposes a typecheck, run it in each package that holds a touched file. Dependents wait for a health boundary (`./boundary-scope.md` § *Per check class*). Build first any package whose built output a typechecked package or covering spec reads. Where spec files can run by name, run the existing ones that directly cover a touched source file, within one project, to catch broken fixtures early. Skip any that need external infrastructure or that a later unit updates. Apply the diagnostic procedure below to the added lint, type and spec checks. After the final edit, including any autofix, re-prove each affected criterion and per-unit check. Every command this tier launches leaves the runner's cache on (`./boundary-scope.md` § *Never disable the runner's cache*), with ESLint's keyed on content (`./boundary-scope.md` § *Per check class*). The unit outcome alone cannot establish integrated health.
- **Integrated health**: discover checks from project instructions, manifests, documented commands and CI configuration. At each declared boundary, run only checks affected by the changed paths under `./boundary-scope.md`. Read that file at the boundary. For `implement-task` and `implement`, check `./boundary-scope.md` § *CI-green start* before the first work-product edit and for same-tree reuse at a boundary. Record unavailable classes when the project exposes no command. Report a test command as passing only when it ran, and one filtered by test name only for the cases that ran and passed.

Once before final implementation health in `implement` and `implement-task`, apply `./design-to-code.md` § *Verify* to every screen this run or plan visibly changed. In `fix-findings`, check and correct only each boundary's visual fixes before its last outcome sweep. Record corrections with their fixes.

Apply `./boundary-scope.md` § *Per check class* and § *Widening* for scope and the final boundary's once-per-run suites.

**Diagnostic procedure.** Before each path's first edit in this unit, capture its state, including uncommitted and untracked work. Preserve absence or the entry type, full permissions (`lstat` mode masked with `0o7777`) and file bytes or symlink target. Capture, restore and compare entries without following links, including in parent directories. Count permission-only changes among touched paths.

Run the scoped check on the edited tree first. Treat diagnostics on newly added files as new. Fix new diagnostics and rerun, even when mixed with older ones. An exit of 0 passes without comparison. Report any remaining warnings for integrated health.

Require a comparison only when a scoped lint, typecheck or covering spec still exits nonzero with diagnostics. A failing test is a diagnostic, matched by its name and failure. Only the coordinator repeats the same check on the pre-unit tree under `../workflow/executor-coordinator.md` § *Write-mode routing* → **Engineering diagnostics**. Leave the working tree intact. Before matching diagnostics, record proof that the prepared tree still represents the pre-unit inputs. Without that proof, keep the comparison `open`.

Resolve lint targets separately in each tree from the same touched paths. Omit deleted files on the edited tree and newly added files on the pre-unit copy. For an empty file list, record no targets and skip that invocation. An empty comparison supplies no diagnostic matches. Keep the full touched path set, including additions and deletions, for package typechecks in both trees.

Record each command, root, raw output and exit status, any diagnostic matches and the procedure verdict. For each required comparison, match every remaining diagnostic to a distinct unchanged occurrence in the pre-unit output. Pass only if those matches fully account for the nonzero exit. Report them for integrated health. Uncertain attribution, incomplete checks and other command failures fail the procedure. This allowance never relaxes the stated criterion or integrated health.

After selecting affected checks, reuse passing results under `./boundary-scope.md` § *Reference and delta*. Run every uncovered check. Count a common launch only under `../workflow/parallel-batch.md` § *Coordinator-side parallel batch* → **Shared invocation**.

How `fix-findings` pays these tiers across a batch, and what a red boundary reruns: `./batched-fixes.md`.

## What a boundary records

Write a concise outcome for each command and its decisive diagnostic or stable evidence location. Write one full record per boundary, where the consumer's **Record** binding places it. A one-line summary elsewhere names the consumer's owning section and does not count as a second record. Do not paste full output or repeat the same health run in every step. Keep every field below.

The shape of a recorded code-domain boundary, in order:

- **The reference**: the `worktree-merge.ts` manifest the delta was taken against and the tree it captured. A CI-green start reference records `CI-green start: <sha>`, each covering `pull_request` run's `tested base: <tested-base>`, and its manifest path (`./boundary-scope.md` § *CI-green start*). Without a usable green manifest, name the base or other path source and why the manifest was unavailable. For `fix-findings`, identify the batch or group's recorded change sets.
- **The delta**: the number of distinct changed paths for each reference.
- **Per command**: record the check class, command, affected scope and result. Name the mapping, selected targets or `./boundary-scope.md` § *Widening* trigger that determined coverage. For each reused pass, name its checked scope and source. Within a run, give the unit or boundary and its manifest path and id. Across runs, give the tree ID and the Last green boundary or CI commit, run ID and step. Distinguish empty selections and suites deferred to the final boundary from passing results. For a CI-green start, name each covering run ID and step. An infra-bound command not run records the `not run in-session: needs <X>; carried by CI required check <name>` / `uncovered` form of `./boundary-scope.md` § *Infra-bound commands* instead of a result, leaving the boundary green. A command a project declaration narrowed records that section's `narrowed by project declaration: <form>; carried by CI required check <name>` form beside its result.
- **The manifest written**: on green, record the pre-launch manifest path and id, its selection list's path and id, and any supplement's path and id only after the omitted-path proof passes (`./boundary-scope.md` § *Reference and delta*). Otherwise record `none: checks changed the tree` for any delta, including permissions, or `none: incomplete proof` for stale or missing evidence. Keep the specific reasons `none: no kit root` and `none: helper failed: <reason>` for missing roots and helper failures. When Git modes cannot reproduce a retained permission change, append `; ineligible for commit reuse: local-only permissions` to the recorded manifest path and id. Every consumer recording a code boundary writes this suffix so the manifest stays available as the next boundary's delta reference while `commit` rejects reuse. A red boundary records no such line. A later `commit` gate takes this evidence only from the current session, never from task history.

## Stop-the-Line (when either tier fails)

`../workflow/execution-loop.md` § *Stop-the-Line: when either tier fails* is the rule and its triage order. In code: localize with `git bisect` where the failure is a regression, and fix the root cause, not the symptom (fix the JOIN, not the UI deduplication).

Guard against recurrence with a regression test that fails without the fix and passes with it, proving the red half before the fix lands wherever that order is yours (`./execution.md` § *Prove-It pattern*). Never edit the shared tree back to the broken state to get that red, and never `git stash` for it (`./rules.md` forbids mutating Git state unasked). Use a throwaway `git worktree` (detached with `--detach`, no branch, no commit) seeded from the shared tree as `../workflow/parallel-batch.md`'s batches are, the fix withheld and the test carried in, and remove it after. A red from an absent test or a missing module is not the red half. Where even that is unavailable, record the guard as proved forward-only, a gap the report surfaces rather than a cleared step.

## Integration assertions

At each consumer-declared integration-assertion gate, run every named assertion and exercise every named end-to-end flow end to end, never assuming it holds because unit tests pass. Assertion evidence and boundary evidence stay distinct; neither replaces the other. A failed assertion is Stop-the-Line, and a recovery that changes the work product runs a fresh health boundary before the run is presented.

The acceptance gate on code goals, drift spot-checks and `(external)` goals included: `./acceptance-gate.md`.
