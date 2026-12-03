# Engineering Verification

What "verify" means when the domain is code: the recipe behind the neutral verification tiers, Stop-the-Line, health boundaries, and the acceptance gate in `./acceptance-gate.md` (`implement-task`, `implement`, `review-task`, `resume-task`, and code fixes in `fix-findings`). `../workflow/execution-loop.md` owns *that* you verify and gate; this file owns *what to run*.

## Two verification tiers

`../workflow/execution-loop.md` § *Two verification tiers* defines the tiers; this is the code recipe:

- **Unit outcome**: immediately run the unit's stated verify criterion (the consumer's **Source** binding, `../workflow/execution-bindings.md`). Then validate every comment the unit added or edited against `code-style.md` → Comments, that unit's comments only, and fix what it prohibits. Then, where the project exposes a formatter, run it over the touched files only and fix the drift before recording the outcome. Every command this tier launches leaves the runner's cache on (`./boundary-scope.md` § *Never disable the runner's cache*). This is not integrated-health evidence.
- **Integrated health**: at every consumer-declared health boundary, run every exposed typecheck, lint, formatting, test, and distinct build command over the **dependency closure of the delta** since this run's last green boundary. Before the run's first work-product edit, check `./boundary-scope.md` § *CI-green start*. A start manifest it writes is the reference for the commands it covers until a boundary goes green. **A boundary whose reference carries no in-session green result runs each uncovered command at CI's scope instead** where `./boundary-scope.md` § *CI scope* allows it, and over the whole relevant surface otherwise. Discovery is unchanged (manifests, documented verification commands, CI configuration) and every discovered command still runs; only its scope narrows. Record as unavailable a check class the project exposes no command for. Scope computation is `./boundary-scope.md`, read at a boundary.

A unit criterion that happens to invoke a health command does not exempt the next boundary. A rollback is a work-product edit like any other.

How `fix-findings` pays these tiers across a batch, and what a red boundary reruns: `./batched-fixes.md`.

## What a boundary records

Write a concise outcome for each command and its decisive diagnostic or stable evidence location. Write one full record per boundary, where the consumer's **Record** binding places it. A one-line summary elsewhere names the consumer's owning section and does not count as a second record. Do not paste full output or repeat the same health run in every step. Keep every field below.

The shape of a recorded code-domain boundary, in order:

- **The reference**: the `worktree-merge.ts` manifest the delta was taken against and the tree it captured. A CI-green start reference records `CI-green start: <sha>`, each covering `pull_request` run's `tested base: <tested-base>`, and its manifest path (`./boundary-scope.md` § *CI-green start*). A boundary that took none records why instead, and no delta: `no delta: reference carries no in-session green result`, `no delta: previous boundary wrote no manifest`, `reference skipped: no kit root`, `reference skipped: helper failed: <reason>` (`./boundary-scope.md` § *Reference and delta*).
- **The delta**: its size in paths.
- **Per command**: its scope (delta, closure, whole tree, or CI scope) and its result. A widened scope names the `./boundary-scope.md` § *Widening* trigger, including where a command then runs at CI scope; a class reaching its closure as a cached whole-tree run says so. A command run at CI's scope records the `CI scope: <command>` form of `./boundary-scope.md` § *CI scope*. A command a CI-green start covers names the CI step that passed beside its scope. An infra-bound command not run records the `not run in-session: needs <X>; carried by CI required check <name>` / `uncovered` form of that file's § *Infra-bound commands* instead of a result, leaving the boundary green. A command a project declaration narrowed records that section's `narrowed by project declaration: <form>; carried by CI required check <name>` form beside its result.
- **The manifest written**: on a green boundary whose commands left the tree unchanged, the path of the manifest taken before they ran and its `git hash-object` id (`./boundary-scope.md` § *Reference and delta*); `none: checks changed the tree` where the post-run check found a delta; `none: no kit root` where no kit root resolved; `none: helper failed: <reason>` where no manifest could be written or the post-run check exited 2. A red boundary records no such line. A later `commit` gate in the same session reuses this boundary through that path and id, taken from the boundary as this session ran it, never from task history.

## Stop-the-Line (when either tier fails)

`../workflow/execution-loop.md` § *Stop-the-Line: when either tier fails* is the rule and its triage order. In code: localize with `git bisect` where the failure is a regression, and fix the root cause, not the symptom (fix the JOIN, not the UI deduplication).

Guard against recurrence with a regression test that fails without the fix and passes with it, proving the red half before the fix lands wherever that order is yours (`./execution.md` § *Prove-It pattern*). Never edit the shared tree back to the broken state to get that red, and never `git stash` for it (`./rules.md` forbids mutating Git state unasked). Use a throwaway `git worktree` (detached with `--detach`, no branch, no commit) seeded from the shared tree as `../workflow/parallel-batch.md`'s batches are, the fix withheld and the test carried in, and remove it after. A red from an absent test or a missing module is not the red half. Where even that is unavailable, record the guard as proved forward-only, a gap the report surfaces rather than a cleared step.

## Integration assertions

At each consumer-declared integration-assertion gate, run every named assertion and exercise every named end-to-end flow end to end, never assuming it holds because unit tests pass. Assertion evidence and boundary evidence stay distinct; neither replaces the other. A failed assertion is Stop-the-Line, and a recovery that changes the work product runs a fresh health boundary before the run is presented.

The acceptance gate on code goals, drift spot-checks and `(external)` goals included: `./acceptance-gate.md`.
