# Archiving Finished Tasks (Optional)

Archive a `done` or `skipped` task relative to its own parent, removing it from active listings (`./task-layout.md`):

```
<parent>/<slug>/  →  <parent>/Archive/<slug>/
```

An existing archive may contain unrelated user content; add beside it. Refuse an occupied `<parent>/Archive/<slug>/` rather than overwrite.

Leave a task in place when the move would relocate a store or break a configured path to it. Protect the physical store and every symlink its configured paths traverse, even when several paths name the same store.

The source and destination must belong to the same store. The innermost containing store owns each path, including a registered Archive directory or the canonical `.agents/tasks`. A task outside all stores can archive when its destination also lies outside them.

**Immediate Backlog parent exception.** For a task parked under `./task-backlog.md` § *Recognizing the directory is case-insensitive*, archive it in the grandparent's Archive:

```
<grandparent>/Backlog/<slug>/  →  <grandparent>/Archive/<slug>/
```

The helper and a user's manual move use the same destination.

## Already archived is asked of the whole path up to the store

Check the whole path up to the store, not the immediate parent alone. An Archive container anywhere between task and its containing registered or canonical `.agents/tasks` root means already archived. Refuse another archive move and name that container. Un-archive the folder before parking it manually. Ignore an archive name above the store root. Without a containing store, inspect the whole path.

## Recognizing the directory is case-insensitive

Create new containers as `Archive/`; recognize existing spellings case-insensitively in scans, slug fallbacks, destination guards, and refusal checks. `maintain` normalizes stray lowercase spelling.

`ARCHIVE_DIR` in `scripts/lifecycle-constants.ts` is a sanctioned copy per `references/maintenance/repository.md` § *Consumer lists*.

`archive-task` invokes `scripts/task-move.ts` to check terminal status and destination guards before moving the whole folder. A user's manual move may reach the same destination but skips those guards, including protection against nested archives.

Internal `./` links survive the move; rewrite no contents. Group inheritance also survives (`./task-store.md` § *Shared group context*): Archive is transparent, and its own group file contributes nothing. Do not copy, snapshot, or rewrite shared grounding.
