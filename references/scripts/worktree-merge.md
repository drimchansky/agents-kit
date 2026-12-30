# `scripts/worktree-merge.ts`

Merge gates: `../workflow/parallel-batch.md` § *Coordinator-side parallel batch*. Serial baseline/check: `../workflow/executor-coordinator.md` § *Write-mode routing*.

```
node <kit-root>/scripts/worktree-merge.ts baseline <tree> --out <manifest> [--prune <path>]...
node <kit-root>/scripts/worktree-merge.ts check <worktree> --baseline <manifest> --surface <path>...
                               [--prune <path>]... [--out <manifest>]
node <kit-root>/scripts/worktree-merge.ts apply <worktree> --baseline <manifest> --into <tree>
                               --surface <path>... --receipt <file> [--shared <path>]...
                               [--prune <path>]...
node <kit-root>/scripts/worktree-merge.ts remove <worktree> --receipt <file>
node <kit-root>/scripts/worktree-merge.ts discard <worktree>
node <kit-root>/scripts/worktree-merge.ts index <tree> --baseline <manifest> [--base <rev>]...
node <kit-root>/scripts/worktree-merge.ts supplement <tree> --baseline <manifest> --out <supplement>
                               [--exclude <path>]...
node <kit-root>/scripts/worktree-merge.ts verify <tree> --baseline <manifest> --supplement <supplement>
```

**Contract.** stdout gives delta/outcome with raw paths, so one holding a newline spans lines. Exit 0 succeeds. Exit 1 reports refusal on stderr and stops: surface escape, conflict, unverified incorporation, missing verified receipt, attempted repository-content removal, an index that does not hold the manifest's bytes, or a changed path the manifest omits. Exit 2 refuses before writes: bad usage, unreadable tree, invalid manifest or supplement, or incompatible measurement, such as a manifest of another root; or cannot write any of the result, except in `apply`, `remove`, `discard` and an escaping `check`, which exit 1.

After apply copies, a failed measurement instead exits 1 and reports the landed/did-not-land split as uncomputable. An unreadable root fails; unreadable subdirectories are deferred until check-ignore determines whether they are ignored. Unignored unreadability refuses the run.

Reserve a fresh absolute `--receipt` path and its `.pending` sibling for each attempt in private persistent storage outside both trees.
Record both paths with the operation before launch. Exclude other writers and links in the storage path through cleanup.
`apply` exits 2 before writes if `--receipt` or its `.pending` path falls inside either tree or crosses an unresolvable symlink.
`apply` exits 1 before incorporation if either path exists. It creates evidence exclusively.
`apply` creates the receipt's parent directory if absent and exits 2 before incorporation unless that parent is a writable directory.
After copying, `apply` measures the worktree again. It writes a receipt only if nothing differs from the first measurement and every copied path matches. It cannot see a later change, so nobody may write there until cleanup is done.
If the receipt write fails, `apply` prints the delta, shared paths, and verified `landed` paths on stdout.
It exits 1 with `incorporation verified, receipt not written` and the filesystem error on stderr.
Failed incorporation earns no receipt. `remove` requires a verified one. Resolve **Pending displacement** before discard or retry.
Use `discard` for failed, hung, or escaping worktrees that earned none.

Resolve `<tree>`, `<worktree>`, and `--into` in filesystem order, following symlinks before applying `..`.
Exit 2 if any component cannot be resolved.
Open and print `--out` as given.
Manifests and receipts record each tree argument's spelling after resolving symlinks, preserving case.
`apply` exits 2 unless the resolved `--into` matches the baseline's `root` exactly, including case.

`apply` exits 2 if the worktree and `--into` identify the same directory or either contains the other.
Compare each root's device and inode with the other root and its ancestors, including across case aliases.

For relative `--shared`, `--surface`, `--prune`, and `--exclude` arguments, resolve `.`, `..`, and repeated `/` before validation.
For absolute paths, resolve existing ancestors in filesystem order, following symlinks before applying `..`.
If an ancestor is a symlink that cannot be resolved, exit 2 and name it.
Keep missing components and the literal leaf, even when the leaf is a symlink.
Before each `.` or `..`, exit 2 if the preceding path resolves to an existing entry other than a directory.
Ordinary child names can describe a directory that will replace a file.
If the baseline directory is absent, `check` resolves the stored root's nearest existing ancestor and keeps the missing components.
`apply` still requires that directory as its destination.
Only a leaf outside the tree that resolves to the baseline root counts as a root alias.
Exit 2 for paths outside the tree or for `--prune`, `--exclude` or `--shared` naming the root. A root surface covers the whole tree.

**`apply --shared <path>` hands one declared shared path to the coordinator's merge.** It matches that root-relative path exactly. A change there still counts against the surface. `apply` neither copies nor refuses it, and leaves it out of verification and the receipt, so `remove` skips it. After the delta, stdout lists each such change as `shared   <path>`.

**Version 3 manifests** record each regular file's SHA-256 hash and integer `mode` (`lstat` permissions masked with `0o7777`).
Compare both exactly for deltas, conflicts, incorporation verification and live-tree checks against a manifest.
Count a permission-only change as a modification.
Older manifests and missing or invalid file modes cause exit 2 before writes. Recapture the baseline.
Receipts remain at version 2.

The coordinator supplies exact restoration bytes. Reports name applied paths and, after verification failure, the landed/did-not-land split or its unavailability.

**Baseline roles:** batch baseline, ordered pre-unit capture, serial pre-launch surface reference, health reference (`../engineering/boundary-scope.md` § *Reference and delta*), and the commit gate's reuse proof.

**`check --out` writes the tree it measured as a manifest**, only when the check exits 0. The manifest is the one `baseline` would write for that tree with the check's combined prunes. It drops a path the check measured only because its baseline did, now git-ignored and untracked. Two closing lines follow the trailer, as `baseline` prints them.

**`index` proves the index holds a manifest's measured bytes** (`skills/commit/SKILL.md`, verification gate). `<tree>` must be a checkout's top level and the manifest's `root`, measured through its git-ignore filter. Each stage-0 index path must be a manifest entry whose live bytes match both the entry and the index blob. Its index mode must match the entry's type and the owner's execute bit, the only bit Git stages. No index path may be an intent-to-add entry, which `git commit` omits. Every manifest entry must be in the index. No index path, and no path a `--base` tree tracks, may be pruned. A path a `--base` tree tracks but the index lacks must hold no file or symlink in the tree under that exact name. A directory at that path, a symlink among its ancestors, or a name differing only in case counts as absent. Exit 0 when all hold; stdout names the tree and the path count. Otherwise exit 1 with its reasons on stderr; an unmerged index exits 1 too. Clean, smudge, and end-of-line filters make index blobs differ from tree bytes, so affected paths exit 1. Exit 2 for a tree that is not a checkout's top level, a manifest of another root or measured without the filter, or an unresolvable `--base`. `HEAD` is unresolvable before the first commit.

Some checkouts never pass `index`, so their commits run the full gate. A populated submodule makes the git-ignore filter exit 2, so no manifest is written. A tracked path under `node_modules` is pruned by name. An untracked nested repository's files are measured but never in the index.

**`supplement` records what a manifest omits** (`../engineering/boundary-scope.md` § *Reference and delta* → **Omitted-path proof**). `<tree>` must be the manifest's `root`. It walks the whole tree without following links, so content behind a link out of the tree goes unproved. It records every path under the root except the regular files the manifest measured. That covers ignored paths, `.git`, `node_modules`, `--prune` paths, directories, and special files such as sockets. The root directory is not an entry, so `verify` does not compare its own mode. Each entry holds:

- `t`, the entry type: `f` file, `l` symlink, `d` directory, `p` FIFO, `s` socket, `c` character device, `b` block device.
- `mode`, the `lstat` permissions masked with `0o7777`.
- `h`, the SHA-256 of a file's bytes or of a symlink's target bytes.

Symlinks the manifest measured appear too, because its link entries hold no mode. Nothing is excluded by default. `--exclude` is root-relative like `--prune`, hides that path and everything under it, and may name a path that does not exist yet. The file also records the exclusions and the SHA-256 of the manifest's bytes. Keep `--out` outside `<tree>` or under an excluded path, or `verify` reports it as added. An `--out` that is the manifest itself exits 2. stdout names the tree, the file and the path count. A path that disappears during the walk counts as absent. Exit 2 without writing when a path outside the exclusions changes type or mode during the walk or cannot be read, even an ignored one, or when any name outside an excluded directory is not valid UTF-8.

**`verify` compares a saved supplement with the live tree.** It repeats that walk with the recorded exclusions and takes none of its own. Exit 0 prints `delta 0`. Exit 1 prints each path as `added`, `modified` or `deleted`, then a `delta <n>` trailer. A path both walks record is `modified` when its type, content, link target or mode differs. A path only the live walk records is `added`. That is one created since the supplement, even one a new `baseline` would measure, or a measured regular file replaced by another type. New directories above an excluded path, even an absent one, go unlisted and unproved while they hold no other path the walk records. Exit 2 when the walk refuses, a file cannot take the whole result, the supplement is malformed, the manifest measured another root, or the supplement was written for other manifest bytes. `verify` does not compare the regular files the manifest measured. Pair it with `check` or `index`.

**Git-ignored content.** Checkout walks drop ignored untracked paths and record `gitignore`. Refuse comparisons unable to reproduce a `gitignore: true` measure. Each tree uses its own index, but paths measured in the baseline remain measured on the other side. Thus a shared-tree staged force-add is not mistaken for a deletion in a worktree whose index is HEAD.

An ignored worktree path inside the surface differing from the shared tree is `ignored <path> NOT MEASURED`. Count it in `ignored-divergent`; apply refuses before writes. Check neither the reverse absence of shared ignored files nor paths outside the surface. Same-tree comparisons do not diverge.

**Prunes and tracked content.** Prunes filter both baseline and current walk. Name only untracked paths. Outside declared surfaces, ignored paths need no explicit prune; inside a surface, ignored generated/tool state needs one to avoid ignored-divergent refusal. Do not place unit output there: dropped paths are never incorporated. Name output neither tracked nor ignored, and applicable state in non-checkout trees (`../workflow/parallel-batch.md` § *Coordinator-side parallel batch*).

`.git` and `node_modules` are pruned by name at every depth, regardless of entry type. A `--prune` is root-relative and hides only that path: `cache` does not hide `src/cache`.

A manifest records its baseline's prunes in `prunes`: root-relative, `/`-separated, trailing slash stripped. Every later `check` applies them as stored alongside its own normalized `--prune` paths.

**What an entry is.** Every measured filename is a literal own key, including `__proto__` and `constructor`, across saved manifests and reloads. Record symlink targets without following them. Exit 2 before writes, naming the path, when a measured link target or any listed name, even an ignored one, is not valid UTF-8. A copy would change the target or omit the entry. `apply` checks the worktree and the shared paths it touches; `baseline` checks the rest. Directories are not entries; empty directories carry no delta. File-to-directory changes therefore delete the original file. Before any writes, refuse destinations beneath symlinks or other non-directories unless `apply` will delete the blocking ancestor. A deletion handed off through `--shared` leaves that ancestor in place. Apply deletions before writes and clear a destination before copying its replacement.

Repoint absolute links at each physical entry into the transient worktree, including through outside aliases or alternate spellings.
Keep the traversal after the last entry under the shared root, even if another symlink leads outside.
An absolute intermediate link inside the worktree that points inside it preserves its indirection under the shared root.
Resolve through the final `..` in filesystem order when that prefix reaches a directory inside the worktree.
When `..` exits the worktree outside an in-tree symlink, keep the physical outside target unless a later component re-enters.
Preserve unresolved suffixes verbatim, including `missing/..`, when copying and verifying links.
On `lstat` failure with `EACCES` or `EPERM`, keep the link text as rewritten so far if the resolved parent is disjoint from the worktree.
That text is the original unless the walk already entered the worktree; then it names the shared tree.
Exit 2 before writes if disjointness is uncertain or the denied lookup leaves a `..` unresolved.
Redirect worktree loops with their remaining suffix. For external loops, keep the link text as rewritten so far, as for a denied lookup.
If the loop's location is uncertain, including `..` after an unresolved link, refuse before writes with exit 1.
If resolving one absolute link target takes more than 256 symlink expansions, refuse before writes with exit 1.

**Case-only rename precondition.** Before invoking `apply`, inspect the checked delta for deletions and additions whose names differ only in case or Unicode normalization.
If they may alias on the destination, secure exclusive writer access to both names and the underlying entry through `apply`'s return.
Confirm all other writers have paused, including those using aliases or already-open handles. If uncertain, do not invoke `apply`.
The inputs saved under **Displacement** include each possible alias's original and parent device and inode.
This applies to manual callers too. The helper takes no lock.
On a volume that folds case or Unicode normalization, the native move can accept a different spelling after the final spelling check.

A case- or normalization-only replacement on such a volume requires a planned deletion matching the original spelling and baseline entry.
A deletion handed off through `--shared` cannot authorize that replacement.

**Displacement.** Before invoking `apply`, save the checked delta with the pre-unit capture.
Also save the device and inode of every modified or deleted path in that delta and of its parent directory.
Inventory existing holding directories. Preserve these inputs through reconciliation.
`apply` displaces every modified or deleted shared entry, including a case- or normalization-only rename's source.
It writes, syncs and verifies `<receipt>.pending` before each move. It processes one displacement at a time.
It rechecks the original entry and spelling against the baseline immediately before moving it into a private directory beside the source.
It verifies the displaced entry's data and device and inode against the baseline before discarding it.
On drift it restores the entry exclusively at the original path and exits 1 without a receipt.
When an error leaves the displaced entry held, stderr names the retained path with `preserved at`.
This covers blocked or failed restoration, pending-record drift, and failed disposal.
A save landing after the move occupies the original path. `apply` preserves it and exits 1 without a receipt.
After disposal or restoration and removal of the empty directory, `apply` removes only its unchanged pending record.

**Pending displacement.** On failure or interruption, settle the writer and confirm exclusive access before measuring or rolling back.
Check the reserved pending path without following links. If absent, continue normal reconciliation unless a holding directory remains unexplained.
On any uncertainty, stop and preserve the worktree, captures, record and displaced data.

1. Verify the private reservation, file ownership and absence of a success receipt. Match `receipt`, `worktree`, `into` and `baseline` against the saved invocation.
   `worktree` and `into` hold each tree argument's resolved spelling, as manifests record it.
   `receipt` holds the absolute `--receipt` path without resolving symlinks. Compare the saved invocation in these forms.
   The baseline digest is lowercase SHA-256 of the UTF-8 `JSON.stringify` of the parsed batch manifest.
   Compare `record`, `parent`, `directory` and `source` identities using decimal `lstat` device and inode joined by `:` without rounding.
2. Derive `original` and `replacement` independently from the checked delta. Match exact relative spellings.
   A modification records its own path as `replacement`, and a plain deletion records `null`.
   A case- or normalization-only rename's source records the addition's spelling.
   Require `entry`, `source` and `parent` to match the pre-unit capture. Require `entry` to match the batch baseline too.
   Verify the physical root, plain parent chain, original parent identity and exact listings before each write.
   Accept `held` only under that parent in a new private `.worktree-merge-` directory with six alphanumeric suffix characters.
   If present, require its recorded identity and no contents except the optional original basename. Never trust record paths alone.
3. If held, verify the entry's identity, type, bytes and mode or literal link target. Require `original` and any non-null `replacement` vacant.
   Record restoration intent. Restore exclusively with `linkSync(held, original)` for files or `symlinkSync(readlinkSync(held, "buffer"), original)` for links.
   Verify exact spelling and restored data before unlinking the unchanged held entry. Never replace an occupant.
   If both entries exist, finish only a proven interrupted restoration with matching identities and data. Otherwise hold both.
4. Without a held entry, verify an intact original or a proven restoration.
   If both names are absent, require proof of attributable disposal. Restore exclusively from the pre-unit capture and verify the result.
   Hold on changed data, spelling, identity, unexpected contents or conflicting occupancy.
   Remove only the verified empty directory with `rmdirSync`. Accept an absent directory only after verifying restoration.
   Record settlement and recheck the record's identity and bytes before unlinking it last.
5. Reconcile the whole operation against the pre-unit capture, including earlier deletions and later unapplied changes.
   An unrecorded empty directory alone proves no ownership. Never remove by prefix.

Before writing, `apply` refuses a change if an ancestor directory resolves under a different spelling.
It exits 1 with `refusing <path>: <ancestor> is spelled differently in the shared tree, nothing applied`.

Before writing, `apply` refuses to replace a shared directory that another addition or modification needs as an ancestor. This includes aliases such as `Demo` and `demo` on a case-insensitive destination. Before each mutation, recheck that the parent path stays inside the physical shared root. `apply` moves each modified or deleted entry aside under **Displacement** and creates added or replacement entries exclusively. Saves that replace, recreate or rewrite a path during `apply` therefore exit 1 without a receipt instead of being overwritten. A write through a handle opened before displacement can land in the displaced entry and be discarded while `apply` succeeds. Pause such writers before `apply`, as **Case-only rename precondition** already requires for aliases.

If a directory replacement would remove an already empty subdirectory, `apply` names it and exits 1 before any writes.
An empty target directory itself can be replaced.

For a directory replacement, remove subdirectories emptied by the planned deletions deepest first, then remove the target directory. Each removal requires an empty directory. If any entry remains or a parent check fails during incorporation, stop with exit 1 and no receipt. Earlier changes may have landed.

After successful copying, remove emptied directories upward from deleted paths, deepest-first. Stop at a non-empty or non-plain directory, or outside the declared surface. Skip this pass after copy failure. Directory removals appear in neither delta nor receipt. Removal errors are tolerated. A failed parent check stops cleanup with exit 1 and no receipt. When verification then finds no missed change, stderr reads `cleanup refused at <dir> (unsafe parent), no receipt written; landed <n>`.

`apply` verification and `remove` check each name below the shared root against its parent directory's listing.
A file or symlink counts as present only if every name matches exactly, including case.
Additions and modifications require presence. Deletions require absence.

**Removal.** A linked worktree has a `.git` file and is removed through Git. Plain scratch without `.git` is removed directly. Refuse a checkout with a `.git` directory and any plain directory inside a checkout. A Git refusal never falls back to recursive deletion. `remove` rechecks presence, not hashes, because later ordered units may legitimately rewrite verified paths.

`remove` repeats the disjointness check against the receipt's `into` directory. On overlap, exit 1 without removing anything. If that directory no longer exists, skip only the disjointness check.
