# Boundary Scope

How a code-domain health boundary's scope is computed and recorded (`./verification.md` § *Two verification tiers*). Read it whole at a boundary; other sites read only the sections they cite.

## Per check class

- **Lint**: lint packages containing changed paths and all direct and transitive dependents. Type-aware and cross-module rules report errors in unchanged importers. Run each package's own lint command, or pass each package's lint targets, one argument per path. Skip an empty selection. For a single program, lint its configured scope when affected. Use `eslint --cache --cache-strategy content` for ESLint, except for a configuration with type-aware rules, such as one setting `parserOptions.project` or `projectService`. ESLint keys each cached result only on that file and the configuration, so an unchanged importer replays its pass after a dependency changes. Run such a configuration without `--cache`, passing `--no-cache` when the project's lint command enables it.
- **Formatting**: check surviving changed files within the formatter's targets. Exclude deleted paths and symlinks (`test -L <path>`). Deduplicate paths and skip an empty selection. Pass one argument per path to `prettier --check --ignore-unknown <paths>` or one comma-joined list to `nx format:check --files=<paths>`. Split lists over 100,000 bytes into smaller invocations. For Nx, check paths against any `.nxignore` with `git -C <nx-root> -c core.excludesFile=<nx-root>/.nxignore check-ignore --no-index -z --stdin`. A match or a comma in a path makes `--files=` unreliable. Use the project's equivalent file check when available, otherwise record the reason and use `nx format:check --all`. Never use bare `nx format:check`.
- **Typecheck**: check packages containing changed paths and all direct and transitive dependents. Build any declarations they consume first. For a single program, run its typecheck when affected.
- **Tests and build**: use the project's documented path-to-check map first. Union the matching entries. An aggregate command for mapped checks adds no separate suite. For unmapped suites and builds, feed changed paths to graph-aware selectors (`nx affected --files=<paths>`, `vitest related <paths>`, `jest --findRelatedTests <paths>`). Where unavailable, run the affected packages' own commands, including dependents. For `turbo --filter`, map paths to package directories and use the `...` prefix for dependents. Avoid revision selectors for manifest deltas.

**Paths a check does not read.** Drop a changed path from a class only when that check's configuration shows it does not read the path. Read the lint globs, the typecheck's included files, the runner's test patterns and any declared task inputs. Those settings name entry points, so a file they reach by import, directly or transitively, is read too. Keep the path when the configuration leaves it unclear, since a document or data file can be a suite's input. A project's path-to-check map still selects every check it names for that path.

When a consumer requires an independent comparison, union its paths with the changed paths before § *Widening* and dependency selection. Include permission-only changes even when Git reports no difference. Cover all potentially affected tests and builds if the comparison is incomplete or the selection cannot account for every changed path. Apply the same guard at § *CI scope*.

Apply § *Widening* to each selection. Include both sides of renames and deleted paths when determining affected packages and checks. Run an affected build at its configured scope if no narrower target exists.

**Dependents left to CI.** This rule narrows every class above. A local run checks the packages that contain changed paths. It leaves their direct and transitive dependents to CI for each command the project's CI config runs on this change's pull request or branch before it lands, at a scope covering those dependents. No trigger filter may skip the change. That CI run proves the same result, and a local dependent run holds a shared machine at every boundary. The CI step must not mask the command's exit status (§ *CI-green start* → **Coverage for both uses**). At `in-review → done` finalization CI has already run, so require the step to meet all of that rule on the delivered source. Otherwise run those dependents locally. Map each changed path to its package root and run those packages' targets by name, such as `nx run-many -t <target> -p <projects>` or `turbo --filter=<package>` without the `...` prefix. A file-level selector (`vitest related`, `jest --findRelatedTests`) keeps its own selection inside those packages. Record `dependents left to CI: <check name>` beside the command's result (`./verification.md` § *What a boundary records*). The boundary stays green.

Keep the dependents of a command no such CI check carries. Treat that wider run as a suite that cannot be narrowed, below: defer it through intermediate boundaries and run it once. Select it under § *CI scope* even with a green reference, because an earlier run may have stopped before its own. `fix-findings` selects it from the run's recorded change sets instead, and a standalone `commit` from the paths it commits.

Also keep the dependents of a changed path CI's checkout cannot hold: git-ignored content, or a permission Git does not record. Run them at the boundary that selects the path, because a green boundary drops it from the task's **Unchecked paths** (`../workflow/task-result.md` § *Record keys*).

§ *Widening* still adds every direct reader of a changed input. Its entries for cross-package dependencies and built artifacts select dependents, so they follow this rule.

**Suites that cannot be narrowed.** A suite with no map entry, file-based selection or package command narrower than the repository runs once per run. Defer it through intermediate checkpoints and merges, including when a shared input changes. Run it even with an empty final delta at `implement-task`'s final implementation boundary or `implement`'s end-of-run boundary. For `fix-findings`, run it before the last commit or report. A coincident merge or checkpoint uses the final rule. Apply normal failure recovery.

**Landed bytes.** Once a run has landed a commit, these suites must also pass on the bytes it last landed. When the run's last commit ran them on its staged bytes and Git modes, nothing more is due. Otherwise, as when a later gate stages nothing, no grant covers it or commits are off, run them before `fix-findings`' final report or `implement-task`'s or `implement`'s acceptance, whether or not a final commit is authorized. Step-by-step pauses and **Blocked** stops owe none of these suites. Run them on the bytes and Git modes of the run's last landed commit, as the consumer's record names it, never assuming HEAD is that commit. Use an isolated copy built from that commit whenever the shared tree differs from it. When HEAD has moved past it, also run them on HEAD's bytes the same way. Keep the shared-tree run as well. The consumer's recovery routes a failure.

## Never disable the runner's cache

A runner's cache hit is a result: the check ran on these exact bytes, replayed against a hash of the task's declared inputs. It satisfies a boundary the way a fresh run does and needs no reuse proof (`../workflow/execution-loop.md` § *Health boundaries*). Evidence reuse skips the check and qualifies only under § *Reference and delta*.

`--skip-nx-cache`, `turbo --force`, `eslint --no-cache` and their equivalents never appear on a project verification command a kit skill launches, at a boundary or anywhere else, except the diagnosis run below and the type-aware ESLint configurations of § *Per check class* → **Lint**. Disable a cache only to diagnose one suspected stale; that run is a diagnosis, records no scope or result, and is never a later boundary's reference. A confirmed stale cache is a bug in the task's declared inputs; fix the inputs.

## Reference and delta

Immediately before launching a boundary's commands, write the manifest wherever a kit root resolves. Save its `git -C <tree> hash-object <manifest>` id before launch. A green boundary's manifest is the next boundary's reference. A unit manifest proves individual results only.

**Omitted-path proof.** The manifest omits ignored and pruned paths, and some permissions, that a check can read. Write its supplement with the helper after the manifest and before launch, even when it lists nothing. Without it, neither `commit` nor a later boundary can reuse this boundary's results. CLI contract: `../scripts/worktree-merge.md`.

```
node <kit-root>/scripts/worktree-merge.ts supplement <tree> --baseline <scratch>/health/<n>.json --out <scratch>/health/<n>.omitted.json --exclude .git --exclude <output-dir>...
node <kit-root>/scripts/worktree-merge.ts verify <tree> --baseline <scratch>/health/<n>.json --supplement <scratch>/health/<n>.omitted.json
```

Exclude only Git's own state, known tool output and the two cases below, because an excluded path goes unproved. Name every output and cache directory the commands write, including each `--prune` directory, directories that do not exist yet, and caches under ignored paths or `node_modules`. `verify` takes no exclusions, so an output left unnamed fails the proof after the run. Save the supplement's `git -C <tree> hash-object` id with the manifest's before launch.

- **Task folder.** Exclude the resolved task folder inside `<tree>` when no launched check reads it. The run writes its own records there after the checks.
- **Unreadable path.** Exclude a git-ignored path the session's user cannot read when it is neither work product nor an input to a launched check. Anything a service or container behind a check reads from it is an input. Record the path and this reason with the supplement's id.

After the commands finish and again before each reuse, verify the saved ids. Require `check <tree> --baseline <this manifest> --surface .` to exit 0 with `delta 0` and `verify` to exit 0. For commit reuse, `index` replaces `check` (`skills/commit/SKILL.md`, verification gate). A permission-only difference counts as a tree change.

Discard red, changed, stale or incomplete evidence. Never recapture after checks to qualify their results. Only a green boundary with unchanged proof supplies the next reference (`./verification.md` § *What a boundary records*). Before computing a later delta, verify the saved ids and run `verify` on the reference's supplement. On exit 1, add the path column of its change lines under **Supplement paths** below, dropping the `delta N` trailer. With missing or invalid proof, including a `verify` exit 2, take § *CI scope* without that reference.

**Supplement paths.** The proof counts every path `verify` lists, but a selection and **Unchecked paths** do not. For those two, drop an install that matches its tracked lockfile and a content-keyed tool cache, as § *CI-green start* → **Input eligibility** does. Keep a hand-patched package, because no lockfile pins it. Also drop a directory whose changed contents are listed.

```
node <kit-root>/scripts/worktree-merge.ts check <tree> --baseline <reference> --surface . --out <scratch>/health/<n>.json --prune <output-dir>...
node <kit-root>/scripts/worktree-merge.ts baseline <tree> --out <scratch>/health/<n>.json --prune <output-dir>...
```

`<kit-root>` per `../workflow/task-store.md` § *Resolving `<kit-root>`*. `<reference>` is the previous green boundary's manifest, or the CI-green start manifest before the run's first green boundary (§ *CI-green start*). With one, the first form takes the delta and writes this boundary's manifest in one walk. The delta is the path column of its change lines; drop the `delta N · escapes N` trailer and the closing `baseline` and `paths` lines. A boundary without a reference writes its manifest with the second form. Either runs before this boundary's commands launch. `<tree>` is the checkout's top level (`git rev-parse --show-toplevel`), or the shared tree itself outside a checkout. Every path list this file hands a runner, the helper's delta and § *CI scope*'s listings included, is relative to `<tree>`: run each listing as `git -C <tree> …` (`ls-files` with `--full-name`). Before passing the paths, rebase them to the directory the runner resolves path arguments against: the working directory for Prettier, Vitest's resolved `root` (`--root` or the config's `root`), Jest's `cwd`, the Nx workspace root for `nx format:check` and `nx affected --files`, and the documented input root for any other runner. Run every `nx format:check` form from the Nx workspace root, the nearest directory holding `nx.json`. Below it, `--files=` drops every path and exits 0, and `--all` checks only the working directory.

Select from paths changed since this run's last green boundary. For each command without a usable green reference, use § *CI scope*. Apply § *Per check class* to either path set. Keep writing the manifest even when no command has targets.

For `fix-findings`, always select from the recorded change sets of the concern batch or coalesced group. Use those paths even without a manifest. Skip § *CI-green start* and § *CI scope*.

**Selection list.** Before launch, save the union of paths this boundary's commands select from beside its manifest, as `<scratch>/health/<n>.paths`. Write each path relative to `<tree>`, NUL-terminated. Include any independent comparison's paths. Save its `git -C <tree> hash-object` id with the manifest's. `commit` reuse covers only paths on this list (`skills/commit/SKILL.md`, verification gate).

**Reuse within a run.** After selection and widening, take a passing result from a unit or earlier green boundary only when all of these hold:

- The same command exited 0 on the shared tree and covered every selected path and target. Match the working directory, options and inputs. A unit's lint over touched files does not cover the packages and dependents § *Per check class* selects. A unit's diagnostic allowance cannot cover a nonzero exit.
- For a unit, accepted evidence shows the check ran after the segment's last edit. The tree stayed unchanged through intake. Use the post-unit manifest and supplement from `../workflow/executor-coordinator.md` § *Write-mode routing* → **Surface check**. A unit without a recorded supplement supplies no result. For a boundary, use its recorded green manifest.
- The source manifest and any supplement still hash to their recorded ids. `check <tree> --baseline <source manifest> --surface .` exits 0 with `delta 0`, and `verify` exits 0 on its supplement under **Omitted-path proof**. Check once per source manifest, without additional prunes.

An intervening work-product edit invalidates that proof. Keep the boundary's own manifest even when every result was reused.

**Reuse across runs.** At an `implement-task` or `implement` boundary, require a clean checkout for cross-run reuse. Capture HEAD and its full tree ID with `git -C <tree> rev-parse HEAD HEAD^{tree}`. Require `git -C <tree> status --porcelain --untracked-files=all` to succeed with empty output. Apply both § *CI-green start* equality proofs to the captured HEAD and current boundary manifest. Reject drift during these checks.

After selection and widening, take each remaining result from the first matching source:

- **Last green** in the task result (`../workflow/task-result.md` § *Record keys*). Require the same tree ID and a recorded pass for the same command, working directory and options covering all selected targets. Apply § *CI-green start* → **Input eligibility**. Toolchain drift between runs stays an accepted exposure. An empty selection, deferral or unrun check supplies no pass.
- **CI** on a commit with that tree ID, under § *CI-green start*, including its **Input eligibility**. A broader passing invocation can cover selected targets, including mapped suites run together.

A dirty checkout, different tree or missing proof allows no reuse from that source. Run every uncovered check. Never import a previous run's scratch manifest. Record each reused result under `./verification.md` § *What a boundary records*.

**The prune set** is the project's build, coverage, and cache output (`dist/`, `coverage/`, `.nx/`, `.turbo/`, `.eslintcache`, `playwright-report/`, `test-results/`) restricted to paths the project neither tracks nor git-ignores; on a Git checkout the walk already drops ignored untracked paths on both sides, so the set is usually empty. Name what remains, and every output directory on a tree outside a checkout, or it reads as a delta at every later boundary. Never prune a tracked output directory: that drops a real change before § *Widening* can see it (`../scripts/worktree-merge.md` owns both guards).

Without a kit root, record `reference skipped: no kit root`. No manifest is available. A diff against HEAD alone cannot replace the missing reference.

**A helper exit 2 does not stop the boundary.** `<reason>` is the helper's first stderr line. A delta `check` exiting 2 yields no delta and no manifest: write the manifest with `baseline` and record `reference skipped: helper failed: <reason>`. When `supplement` exits 2 before launch on a path **Unreadable path** covers, exclude it and rerun, because that exit is often the first sign of such a path. On any other exit 2 from `baseline`, `supplement`, or the post-run `check` or `verify`, record `none: helper failed: <reason>` as the manifest written on green. The next boundary then uses its fallback path source and records `previous boundary wrote no manifest`.

The manifest, selection list and any supplement live in session scratch. Only a later `commit` gate in the same session reads them across runs; nothing persists them across sessions. Presentation's scratch cleanup keeps the last green boundary's manifest, selection list and any supplement, removing earlier ones.

## CI-green start

**Before the first work-product edit**, check HEAD for a green reference. At a boundary, check CI for remaining commands under § *Reference and delta* even on runs without edits. Consider HEAD and known same-tree commits, including the delivered revision. Apply **Input eligibility** below to each candidate. Resolve each candidate's tree locally or through the host (`../workflow/task-delivery-edges.md` § *Verification source after delivery*). Require both conditions:

- `git -C <tree> status --porcelain --untracked-files=all` prints nothing.
- CI ran on the candidate commit: `gh run list --commit <sha> --limit 200 --json databaseId,workflowName,event,status,conclusion`. For the pre-edit reference use only `<sha>` from `git -C <tree> rev-parse HEAD`.

At run start, before any work-product edit and even in a run that makes none, write `<scratch>/health/start.json` with the `baseline` form of § *Reference and delta*, and its supplement under **Omitted-path proof**, whatever CI shows; § *CI scope* reads its delta. Use it as the pre-edit reference only for a candidate that meets both conditions, and then require both equality proofs to exit 0 before editing:

```
git -C <tree> diff --cached --quiet <sha> --
node <kit-root>/scripts/worktree-merge.ts index <tree> --baseline <scratch>/health/start.json --base <sha>
```

Use the captured HEAD commit for both proofs. `../scripts/worktree-merge.md` owns the `index` contract. For cross-run reuse, substitute the current boundary manifest for `start.json`.

**Input eligibility.** A tree ID covers tracked bytes and the owner's execute bit only. A command is ineligible when its result can depend on inputs outside that. Count git-ignored configuration or data, such as dotenv and local override files. Count environment values a runner or the project declares as task inputs. Count other permission bits, tags and other refs, such as `origin/<base>`. Dependency installs pinned by a tracked lockfile and content-keyed tool caches do not count. An ineligible command takes no credit from Last green, CI, the pre-edit reference or **Zero delta**. Until this run's first green boundary, select it under § *CI scope*. A command whose documented inputs include commit metadata or ancestry reads its **metadata commit**: HEAD's own commit, or at finalization the delivered commit (`../workflow/task-delivery-edges.md` § *Verification source after delivery*). It takes only a pass that checked that commit.

**Coverage for both uses.** Reject a lookup that fails or reaches the listing limit. Identify the workflow step that ran the command on that source. Require all of the following (`gh run view <databaseId> --json jobs`):

- Its CI step concluded `success` in at least one completed run on that commit, and in every completed run that ran it. Any other conclusion covers nothing. Require `status == completed` for every run of the step's workflow on that commit.
- Identify each covering run's executed workflow revision and inspect the step's definition there. An unknown revision or unavailable definition leaves the command uncovered. The definition has no `continue-on-error` or `run:` wrapper that can mask the command's exit status, such as `|| true`, `set +e`, or a trailing `exit 0`.
- Establish the source each covering command checked: `<sha>`'s source, or the permitted `pull_request` merge source. Account for preceding checkouts, ref changes, and source rewrites before the check step. Unknown or mismatched source leaves the command uncovered.
- The successful command covers the selected targets after § *Widening*. For a pre-edit reference, establish coverage against § *CI scope*. Check the invoked scripts and their exit propagation before crediting individual commands in a combined step.
- A base-selecting step selected from the merge base with the target base, as `nx-set-shas` does on `pull_request` events. A base taken from an earlier successful run covers nothing.
- A `pull_request` run names the base it merged with: its checkout step logs the subject `Merge <sha> into <tested-base>` (`gh run view <databaseId> --job <job-id> --log`), and `git -C <tree> cat-file -e <tested-base>^{commit}` succeeds. A `pull_request` run without both covers nothing.

**Zero delta.** Require the tree actually tested to equal the clean checkout's tree, including the tested merge tree for `pull_request`. A matching head SHA alone cannot prove this for a merge. Take covered results that meet **Input eligibility**, even for lint, typecheck and suites that cannot be narrowed. Record the covering CI invocation and scope, including a whole suite that covers the selected tests.

**Pre-edit reference.** Until this run's first green boundary, use `start.json` only for commands that support narrowing and meet **Input eligibility**. Record `CI-green start: <sha>` under `./verification.md` § *What a boundary records*. Run covered commands over the delta against `start.json` under § *Per check class* and § *Widening*. For each covering `pull_request` run, add the paths from `git -C <tree> diff -z --no-renames --name-only <tested-merge-base> <tested-base>`, with `<tested-merge-base>` from `git -C <tree> merge-base <sha> <tested-base>`.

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

Without a usable in-session green reference, select the branch's changes against its target base plus uncommitted and untracked paths. Use the target's remote-tracking ref as `<base>`, such as `origin/main`. Fetch nothing. Resolve `<merge-base>` with `git -C <tree> merge-base HEAD <base>`. Union and deduplicate these listings:

- `git -C <tree> diff -z --no-renames --name-only <merge-base> HEAD` for branch changes.
- `git -C <tree> diff -z --no-renames --name-only --cached HEAD` and `git -C <tree> diff -z --no-renames --name-only` for staged and unstaged changes.
- `git -C <tree> ls-files -z --others --exclude-standard --full-name` for untracked files.
- The delta of `node <kit-root>/scripts/worktree-merge.ts check <tree> --baseline <scratch>/health/start.json --surface .`, read as § *Reference and delta* directs, plus the start supplement's changes under that section's **Supplement paths**, for this run's changes. It lists permission-only changes, of which Git records only the owner's execute bit, and changes to ignored paths.
- Each path the task result's **Unchecked paths** line lists (`../workflow/task-result.md` § *Record keys*), for such changes an earlier run left unchecked. When it reads `too many to list`, cover all potentially affected targets.
- `git -C <tree> log -z --format= --name-only --no-renames --diff-merges=combined <merge-base>..HEAD` to retain paths restored within the branch, including across merges.

Apply § *Per check class* and § *Widening* to the resulting paths. Select every command locally, even one CI also runs. Only § *Per check class* → **Dependents left to CI** hands part of a selection to CI. Pass paths explicitly so revision pins or CI environment variables cannot drop local changes. For tests and builds, union any required independent comparison under § *Per check class*, infra-bound commands included. Cover all potentially affected targets unless that comparison is complete.

If the merge base or a listing is unavailable, record the gap and cover all potentially affected targets. Do the same on the base branch or when `git merge-base --is-ancestor HEAD <base>` succeeds. Only for an ancestor on a separate branch, check its reflog for proof of no commits since creation. Require the oldest entry to say `branch: Created from` and `git rev-list --count <creation-sha>..HEAD` to print zero. With that proof and complete listings, use only local changes and untracked paths. Never take this exception at the `in-review → done` finalization (`../workflow/implement-task-edges.md` § *Reaching done from in-review*). There, select from the task's merged delta instead of the branch's commits, whether or not HEAD is an ancestor. The rest of the base branch is not this task's change, and a branch's own commits can miss an earlier merged PR. Union the delta of every merged PR the task records. Read each PR's `mergeCommit`, because a `merged at <sha>` marker can name a branch or base tip. For a squash or merge commit `<merge>`, list `git -C <tree> diff -z --no-renames --name-only <merge>^1 <merge>`. For a rebase merge, diff the parent of the PR's first landed commit against its last. For a merge without a PR, take its commits from the delivered source (`../workflow/task-delivery-edges.md` § *Verification source after delivery*). Cover all potentially affected targets when any of these deltas cannot be proved. Outside Git, use recorded work-product changes, covering all potentially affected targets when those records are incomplete.

The start manifest's delta is the exception. When only that listing is unavailable, such as without a kit root or after a `baseline` exit 2, record the gap and use the Git listings. Cover all potentially affected targets then only for commands that § *CI-green start* → **Input eligibility** counts as reading git-ignored inputs or permission bits.

## Infra-bound commands

A command whose precondition is external infrastructure (a database, running services, network) is recognized by documented precondition first (a README, a compose file, a project run skill) and by a precondition-level failure second, never by a bare run-time probe. It runs when the precondition can be met in-session; otherwise record `not run in-session: needs <X>; carried by CI required check <name>`, naming a carrier only when the project's CI config runs that command, `uncovered` otherwise. CI carries a check the session could not run, the part a project declaration assigns it below, and the dependents § *Per check class* leaves it. It carries nothing else the session could run.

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
