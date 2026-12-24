# `scripts/task-move.ts`

Archive one recognized task with a terminal plan at the destination in `../workflow/task-archiving.md`. Read the terminal statuses from `scripts/lifecycle-constants.ts`, the sanctioned copy of `../workflow/task-lifecycle.md` § *Status values*.

```
node <kit-root>/scripts/task-move.ts <slug-or-path> --to archive
```

**Contract.** Success prints `moved <src> -> <dest>` to stdout, both paths absolute, and exits 0. Refusal prints one reason to stderr and exits 1 with no disk changes. Exit 2 means bad usage, no/ambiguous slug match, incomplete store lookup, or unexpected failure, with one stderr line.

Read lifecycle headers using `./task-state.md`'s shared comment/fence classification. A refusal quotes the Status value with comments masked to equal-width spaces.

Warnings also go to stderr without changing the outcome: malformed registry ignored wholesale, non-array taskRoots ignored, pathless entries ignored, and absent/non-directory registered roots skipped. An absent registry is normal.

If a failed move created its container, remove it only with `rmdirSync`. Preserve pre-existing containers and any newly created container another writer populated.

**Archive checks use the containing store.** Apply `../workflow/task-archiving.md` within the resolved bound for both archive ancestors and the Backlog parent exception. Both argument forms use the innermost containing registered or canonical store. Path-based bound lookup tolerates absent/unreadable/malformed registries silently, preserving the one-line refusal contract (`../workflow/task-relocation.md`). Without any containing store, inspect the whole path.

**Resolution.** An argument containing a path separator resolves verbatim relative to cwd. Otherwise search the bare slug in canonical `<cwd>/.agents/tasks` and configured taskRoots from `~/.config/agents-kit/config.json` (`../workflow/task-store.md`).

Read canonical roots one level deep, including their immediate Archive/Backlog containers. Search registered roots recursively through groups under `../workflow/task-store.md` § *The root registry*, as `../workflow/task-layout.md` § *Discovery rules for skills* specifies.

Match folder names exactly against directory listings, independent of filesystem case folding. Empty subjects, `.` and `..` match no slug and exit 2. Lifecycle containers are transparent at any depth, regardless of their contents. All matches count equally; active-first selection belongs to the calling skill.

Expand configured tildes and resolve physical root identities before searching. Search aliases once, but search nested registered roots independently even if an outer walk prunes or claims their ancestors. Deduplicate matches by physical path. Zero or multiple matches after deduplication exit 2 and request a path.

Absent or non-directory registered roots warn and skip. Any unreadable directory in a present search root, including the root itself or a canonical container, aborts every root's lookup with exit 2 before moving. A present unreadable registry likewise aborts slug lookup. Missing/non-directory canonical roots and absent registry contribute no search entries; continue with remaining roots. Incomplete lookup never establishes uniqueness.

An explicit path to an Archive or Backlog directory, matched case-insensitively, exits 1 before task files are checked. Both forms require task contents recognized by `scripts/lifecycle-constants.ts`, as in the health walk. Position cannot qualify a folder. No recognized slug match exits 2; an unrecognized path exits 1.

After resolution, either form exits 1 if the move would relocate a store, break a configured path to it, or cross store boundaries under `../workflow/task-archiving.md`. A refusal for crossing boundaries names the source and destination stores before creating the archive or moving the task. An immediate child directory named Archive or Backlog, in any case, also causes exit 1. This child-directory check ignores files and symlinks.

Rename the whole folder once. Read its listing and plan status. Preserve contents and internal `./` links.
