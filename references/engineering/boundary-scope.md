# Boundary Scope

How a code-domain health boundary's scope is computed and recorded (`./verification.md` § *Two verification tiers*). Read it whole at a boundary; other sites read only the sections they cite.

## Per check class

- **Lint**: lint packages containing changed paths and all direct and transitive dependents. Type-aware and cross-module rules report errors in unchanged importers. Run each package's own lint command, or pass each package's lint targets, one argument per path. Skip an empty selection. For a single program, lint its configured scope when affected. Use `eslint --cache --cache-strategy content` for ESLint.
- **Formatting**: check surviving changed files within the formatter's targets. Exclude deleted paths and symlinks (`test -L <path>`). Deduplicate paths and skip an empty selection. Pass one argument per path to `prettier --check --ignore-unknown <paths>` or one comma-joined list to `nx format:check --files=<paths>`. Split lists over 100,000 bytes into smaller invocations. For Nx, check paths against any `.nxignore` with `git -C <nx-root> -c core.excludesFile=<nx-root>/.nxignore check-ignore --no-index -z --stdin`. A match or a comma in a path makes `--files=` unreliable. Use the project's equivalent file check when available, otherwise record the reason and use `nx format:check --all`. Never use bare `nx format:check`.
- **Typecheck**: check packages containing changed paths and all direct and transitive dependents. Build any declarations they consume first. For a single program, run its typecheck when affected.
- **Tests and build**: use the project's documented path-to-check map first. Union the matching entries. An aggregate command for mapped checks adds no separate suite. For unmapped suites and builds, feed changed paths to graph-aware selectors (`nx affected --files=<paths>`, `vitest related <paths>`, `jest --findRelatedTests <paths>`). Where unavailable, run the affected packages' own commands, including dependents. For `turbo --filter`, map paths to package directories and use the `...` prefix for dependents. Avoid revision selectors for manifest deltas.

When a consumer requires an independent comparison, union its paths with the changed paths before § *Widening* and dependency selection. Include permission-only changes even when Git reports no difference. Cover all potentially affected tests and builds if the comparison is incomplete or the selection cannot account for every changed path. Apply the same guard at § *CI scope*.

Apply § *Widening* to each selection. Include both sides of renames and deleted paths when determining affected packages and checks. Run an affected build at its configured scope if no narrower target exists.

**Suites that cannot be narrowed.** A suite with no map entry, file-based selection or package command narrower than the repository runs once per run. Defer it through intermediate checkpoints and merges, including when a shared input changes. Run it even with an empty final delta at `implement-task`'s final implementation boundary or `implement`'s end-of-run boundary. For `fix-findings`, run it before the last commit or report. A coincident merge or checkpoint uses the final rule. Apply normal failure recovery.

## Never disable the runner's cache

A runner's cache hit is a result: the check ran on these exact bytes, replayed against a hash of the task's declared inputs. It satisfies a boundary the way a fresh run does and needs no reuse proof (`../workflow/execution-loop.md` § *Health boundaries*). Evidence reuse skips the check and qualifies only under § *Reference and delta*.

`--skip-nx-cache`, `turbo --force`, `eslint --no-cache` and their equivalents never appear on a project verification command a kit skill launches, at a boundary or anywhere else, except the diagnosis run below. Disable a cache only to diagnose one suspected stale; that run is a diagnosis, records no scope or result, and is never a later boundary's reference. A confirmed stale cache is a bug in the task's declared inputs; fix the inputs.

## Reference and delta

Immediately before launching a boundary's commands, write the manifest wherever a kit root resolves. Save its `git -C <tree> hash-object <manifest>` id before launch. A green boundary's manifest is the next boundary's reference. A unit manifest proves individual results only.

**Permission proof.** Use the version 3 manifest for every regular file it measures (`../scripts/worktree-merge.md`). Supplement only missing work-product permissions across the root, including ignored and pruned paths. Capture `lstat` modes masked with `0o7777` without following links. Save any supplement and its digest alongside the manifest before launch.

After the commands finish and again before each reuse, verify the original digests and compare against the pre-launch snapshot. Require `check <tree> --baseline <this manifest> --surface .` to exit 0 with `delta 0` and all supplemental paths and modes to match. For commit reuse, `index` replaces `check` (`skills/commit/SKILL.md`, verification gate). A permission-only difference counts as a tree change.

Discard red, changed, stale or incomplete evidence. Never recapture after checks to qualify their results. Only a green boundary with unchanged proof supplies the next reference (`./verification.md` § *What a boundary records*). Before computing a later delta, verify the saved digests and include supplemental permission changes. With missing or invalid proof, take § *CI scope* without that reference.

```
node <kit-root>/scripts/worktree-merge.ts check <tree> --baseline <reference> --surface . --out <scratch>/health/<n>.json --prune <output-dir>...
node <kit-root>/scripts/worktree-merge.ts baseline <tree> --out <scratch>/health/<n>.json --prune <output-dir>...
```

`<kit-root>` per `../workflow/task-store.md` § *Resolving `<kit-root>`*. `<reference>` is the previous green boundary's manifest, or the CI-green start manifest before the run's first green boundary (§ *CI-green start*). With one, the first form takes the delta and writes this boundary's manifest in one walk. The delta is the path column of its change lines; drop the `delta N · escapes N` trailer and the closing `baseline` and `paths` lines. A boundary without a reference writes its manifest with the second form. Either runs before this boundary's commands launch. `<tree>` is the checkout's top level (`git rev-parse --show-toplevel`), or the shared tree itself outside a checkout. Every path list this file hands a runner, the helper's delta and § *CI scope*'s listings included, is relative to `<tree>`: run each listing as `git -C <tree> …` (`ls-files` with `--full-name`). Before passing the paths, rebase them to the directory the runner resolves path arguments against: the working directory for Prettier, Vitest's resolved `root` (`--root` or the config's `root`), Jest's `cwd`, the Nx workspace root for `nx format:check` and `nx affected --files`, and the documented input root for any other runner. Run every `nx format:check` form from the Nx workspace root, the nearest directory holding `nx.json`. Below it, `--files=` drops every path and exits 0, and `--all` checks only the working directory.

Select from paths changed since this run's last green boundary. For each command without a usable green reference, use § *CI scope*. Apply § *Per check class* to either path set. Keep writing the manifest even when no command has targets.

For `fix-findings`, always select from the recorded change sets of the concern batch or coalesced group. Use those paths even without a manifest. Skip § *CI-green start* and § *CI scope*.

**Reuse within a run.** After selection and widening, take a passing result from a unit or earlier green boundary only when all of these hold:

- The same command exited 0 on the shared tree and covered every selected path and target. Match the working directory, options and inputs. A unit's lint over touched files does not cover the packages and dependents § *Per check class* selects. A unit's diagnostic allowance cannot cover a nonzero exit.
- For a unit, accepted evidence shows the check ran after the segment's last edit. The tree stayed unchanged through intake. Use the post-unit manifest from `../workflow/executor-coordinator.md` § *Write-mode routing* → **Surface check**. For a boundary, use its recorded green manifest.
- The source manifest and any supplement still hash to their recorded ids. `check <tree> --baseline <source manifest> --surface .` exits 0 with `delta 0`, and supplemental permissions match under **Permission proof**. Check once per source manifest, without additional prunes.

An intervening work-product edit invalidates that proof. Keep the boundary's own manifest even when every result was reused.

**Reuse across runs.** At an `implement-task` or `implement` boundary, require a clean checkout for cross-run reuse. Capture HEAD and its full tree ID with `git -C <tree> rev-parse HEAD HEAD^{tree}`. Require `git -C <tree> status --porcelain --untracked-files=all` to succeed with empty output. Apply both § *CI-green start* equality proofs to the captured HEAD and current boundary manifest. Reject drift during these checks.

After selection and widening, take each remaining result from the first matching source:

- **Last green** in the task result (`../workflow/task-result.md` § *Record keys*). Require the same tree ID and a recorded pass for the same command, working directory and options covering all selected targets. The tree ID covers tracked inputs only. Skip this source for a command whose documented inputs include git-ignored files or environment values. Toolchain drift between runs stays an accepted exposure. An empty selection, deferral or unrun check supplies no pass.
- **CI** on a commit with that tree ID, under § *CI-green start*. A broader passing invocation can cover selected targets, including mapped suites run together.

A dirty checkout, different tree or missing proof allows no reuse from that source. Run every uncovered check. Never import a previous run's scratch manifest. Record each reused result under `./verification.md` § *What a boundary records*.

**The prune set** is the project's build, coverage, and cache output (`dist/`, `coverage/`, `.nx/`, `.turbo/`, `.eslintcache`, `playwright-report/`, `test-results/`) restricted to paths the project neither tracks nor git-ignores; on a Git checkout the walk already drops ignored untracked paths on both sides, so the set is usually empty. Name what remains, and every output directory on a tree outside a checkout, or it reads as a delta at every later boundary. Never prune a tracked output directory: that drops a real change before § *Widening* can see it (`../scripts/worktree-merge.md` owns both guards).

Without a kit root, record `reference skipped: no kit root`. No manifest is available. A diff against HEAD alone cannot replace the missing reference.

**A helper exit 2 does not stop the boundary.** `<reason>` is the helper's first stderr line. A delta `check` exiting 2 yields no delta and no manifest: write the manifest with `baseline` and record `reference skipped: helper failed: <reason>`. If `baseline` or the post-run `check` exits 2, record `none: helper failed: <reason>` as the manifest written on green. The next boundary then uses its fallback path source and records `previous boundary wrote no manifest`.

The manifest and any permission supplement live in session scratch. Only a later `commit` gate in the same session reads them across runs; nothing persists them across sessions. Presentation's scratch cleanup keeps the last green boundary's manifest and any permission supplement, removing earlier ones.

## CI-green start

**Before the first work-product edit**, check HEAD for a green reference. At a boundary, check CI for remaining commands under § *Reference and delta* even on runs without edits. Consider HEAD and known same-tree commits, including the delivered revision. Resolve each candidate's tree locally or through the host (`../workflow/task-delivery-edges.md` § *Verification source after delivery*). Require both conditions:

- `git -C <tree> status --porcelain --untracked-files=all` prints nothing.
- CI ran on the candidate commit: `gh run list --commit <sha> --limit 200 --json databaseId,workflowName,event,status,conclusion`. For the pre-edit reference use only `<sha>` from `git -C <tree> rev-parse HEAD`.

For the pre-edit reference only, write `<scratch>/health/start.json` with the `baseline` form of § *Reference and delta*. Before editing, require both equality proofs to exit 0:

```
git -C <tree> diff --cached --quiet <sha> --
node <kit-root>/scripts/worktree-merge.ts index <tree> --baseline <scratch>/health/start.json --base <sha>
```

Use the captured HEAD commit for both proofs. `../scripts/worktree-merge.md` owns the `index` contract. For cross-run reuse, substitute the current boundary manifest for `start.json`.

**Coverage for both uses.** Reject a lookup that fails or reaches the listing limit. Identify the workflow step that ran the command on that source. Require all of the following (`gh run view <databaseId> --json jobs`):

- Its CI step concluded `success` in at least one completed run on that commit, and in every completed run that ran it. Any other conclusion covers nothing. Require `status == completed` for every run of the step's workflow on that commit.
- Identify each covering run's executed workflow revision and inspect the step's definition there. An unknown revision or unavailable definition leaves the command uncovered. The definition has no `continue-on-error` or `run:` wrapper that can mask the command's exit status, such as `|| true`, `set +e`, or a trailing `exit 0`.
- Establish the source each covering command checked: `<sha>`'s source, or the permitted `pull_request` merge source. Account for preceding checkouts, ref changes, and source rewrites before the check step. Unknown or mismatched source leaves the command uncovered.
- The successful command covers the selected targets after § *Widening*. For a pre-edit reference, establish coverage against § *CI scope*. Check the invoked scripts and their exit propagation before crediting individual commands in a combined step.
- A base-selecting step selected from the merge base with the target base, as `nx-set-shas` does on `pull_request` events. A base taken from an earlier successful run covers nothing.
- A `pull_request` run names the base it merged with: its checkout step logs the subject `Merge <sha> into <tested-base>` (`gh run view <databaseId> --job <job-id> --log`), and `git -C <tree> cat-file -e <tested-base>^{commit}` succeeds. A `pull_request` run without both covers nothing.

**Zero delta.** Require the tree actually tested to equal the clean checkout's tree, including the tested merge tree for `pull_request`. A matching head SHA alone cannot prove this for a merge. Take covered results even for lint, typecheck and suites that cannot be narrowed. Record the covering CI invocation and scope, including a whole suite that covers the selected tests.

**Pre-edit reference.** Until this run's first green boundary, use `start.json` only for commands that support narrowing. Record `CI-green start: <sha>` under `./verification.md` § *What a boundary records*. Run covered commands over the delta against `start.json` under § *Per check class* and § *Widening*. For each covering `pull_request` run, add the paths from `git -C <tree> diff -z --no-renames --name-only <tested-merge-base> <tested-base>`, with `<tested-merge-base>` from `git -C <tree> merge-base <sha> <tested-base>`.

Use § *CI scope* for other commands and whenever the start manifest, equality proofs or delta check are unavailable or fail. When `start.json` shows no changes, select from § *CI scope* and apply **Zero delta** before crediting CI.

## Widening

Include every check that reads a changed input, even when the selector misses that dependency. Expand to all affected targets of each reader. When the affected targets cannot be separated, use that reader's full configured scope. Keep unrelated checks at their selected scope. Observe § *Per check class* for suites that cannot be narrowed.

- **A lockfile, dependency manifest, or tool config.** A runner's own config (`moduleNameMapper`, `testPathIgnorePatterns`) decides what is a graph node and what counts as a test.
- **A codegen input.**
- **Any file on an edge no static import graph can contain**: a path reached by configuration (a build-tool target, a runner option, a `setupFilesAfterEnv` entry, a `__mocks__` file mapped by `moduleNameMapper`), an on-disk fixture, or a module reached only by a runtime-constructed dynamic `import()`.
- **Cross-package dependencies with per-package runners.** Include consuming packages whose local graphs cannot see the changed source.
- **Source consumed through built artifacts.** Rebuild before checking consumers, including consumers of ignored outputs.
- **A formatter input, for the formatting class.** A formatter config (`.prettierrc*`, `prettier.config.*`, the `prettier` key in `package.json`), `.prettierignore`, `.editorconfig`, or a file a formatter plugin names as its input (`tailwindStylesheet`, `tailwindConfig`). A lockfile or dependency manifest counts too, since it can move the formatter's or a plugin's version. An ignore file the formatting command reads counts too, since un-ignoring a tracked file exposes it to whole-tree checks without entering the delta. Prettier 3 reads `.gitignore` and `.prettierignore` in its working directory by default; an explicit `--ignore-path` replaces both with every file it names. Include all files governed by the changed input.

## CI scope

Without a usable in-session green reference, select the branch's changes against its target base plus uncommitted and untracked paths. Use the target's remote-tracking ref as `<base>`, such as `origin/main`. Fetch nothing. Resolve `<merge-base>` with `git -C <tree> merge-base HEAD <base>`. Union and deduplicate these NUL-delimited listings:

- `git -C <tree> diff -z --no-renames --name-only <merge-base> HEAD` for branch changes.
- `git -C <tree> diff -z --no-renames --name-only --cached HEAD` and `git -C <tree> diff -z --no-renames --name-only` for staged and unstaged changes.
- `git -C <tree> ls-files -z --others --exclude-standard --full-name` for untracked files.
- `git -C <tree> log -z --format= --name-only --no-renames <merge-base>..HEAD` to retain paths restored within the branch, including across merges.

Apply § *Per check class* and § *Widening* to the resulting paths, independent of which commands CI runs. Pass paths explicitly so revision pins or CI environment variables cannot drop local changes. For tests and builds, union any required independent comparison under § *Per check class*, infra-bound commands included. Cover all potentially affected targets unless that comparison is complete.

If the merge base or a listing is unavailable, record the gap and cover all potentially affected targets. Do the same on the base branch or when `git merge-base --is-ancestor HEAD <base>` succeeds. Only for an ancestor on a separate branch, check its reflog for proof of no commits since creation. Require the oldest entry to say `branch: Created from` and `git rev-list --count <creation-sha>..HEAD` to print zero. With that proof and complete listings, use only local changes and untracked paths. Outside Git, use recorded work-product changes, covering all potentially affected targets when those records are incomplete.

## Infra-bound commands

A command whose precondition is external infrastructure (a database, running services, network) is recognized by documented precondition first (a README, a compose file, a project run skill) and by a precondition-level failure second, never by a bare run-time probe. It runs when the precondition can be met in-session; otherwise record `not run in-session: needs <X>; carried by CI required check <name>`, naming a carrier only when the project's CI config runs that command, `uncovered` otherwise. CI carries a check the session could not run, or the part a project declaration assigns it below, never one the session could run undeclared.

**A project may narrow an infra-bound command's in-session form.** Its documented verification (a verification section in the README or a project instruction file such as AGENTS.md or CLAUDE.md) names the command, the form the session runs, and the CI required check that carries the rest. The boundary runs the declared form at the recipe's scope and records `narrowed by project declaration: <form>; carried by CI required check <name>` beside its result. A declaration is void unless the project's CI config runs the command under the named check, at a scope covering what the declared form drops. A void declaration leaves the command at the recipe's scope. A declaration never narrows a command that is not infra-bound.

Keep the affected scope for infra-bound commands. Apply § *Widening* and § *Per check class*.

**A boundary whose only shortfall is infra-bound commands recorded not-run is green**, and eligible as the next boundary's reference. A narrowed command that passed its declared form counts as passed. A test-level failure of that command under a met precondition is still red.

## Run independent recipe commands concurrently

For `../workflow/parallel-batch.md` § *Coordinator-side parallel batch* → **Shared invocation**, apply this launch order to the remaining commands. Keep the manifest taken before the shared launch and run the usual post-boundary check.

Launch independent checks together. Combine targets in one runner invocation only when their selected scopes match. Collect parallel tool calls or background processes before judging (`../workflow/delegated-waiting.md` § *How to wait*). Route multi-project Nx commands and qualifying e2e runs through the [heavy-run queue](../workflow/heavy-runs.md).

**Launch infra-bound commands after every other command has finished** (§ *Infra-bound commands*), whatever those results, since their container, database, or service start can time out under the other commands' load and read as red. Keep them out of the other commands' runner invocation.

A memory- or CPU-constrained run throttles the runner first: cap its workers (`--parallel=N`, `VITEST_MAX_WORKERS`, the runner's own limits) while the check classes still launch together. When a capped run still fails on a demonstrated resource limit, such as an out-of-memory kill, run the classes one after another: each in its own call, or at `--parallel=1` in one runner invocation. Collect every result before judging.

**Chaining recipe commands with `;` or `&&` inside one shell call is not launching them together.** `&&` short-circuits, hiding every later command's evidence; `;` exits with the last command's status, so a mid-chain failure reads green. Serialize only where one command consumes another's output (`&&` is then right, since a command must not run on a failed producer), where commands contend on the same outputs or caches or the project's runner documents an order (give the later command its own call), where a command is infra-bound (launch it after the rest, as above), or where a capped run fails on a demonstrated resource limit (sequence the classes as the paragraph above describes).

The boundary passes only when every command it launched has completed and passed (an infra-bound command recorded not-run is not among them); a failure is judged after all have finished, and Stop-the-Line applies unchanged.
