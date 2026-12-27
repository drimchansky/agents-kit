# Review slices

## When to slice

In Setup, size the primary review after gathering context and resolving any requested delta. Leave a path set, a resolved delta, or an explicitly requested in-session pass unsliced. A full delegated branch, PR, or range review takes the size check even when a requested delta fell back to full review.

At the effective root, run `git diff --find-renames --shortstat <merge-base> <head-sha>`. At 3,000 additions plus deletions or fewer, keep the review unsliced. Above that, read `git diff --find-renames --numstat -z <merge-base> <head-sha>` for the same two commits.

Decode each record's two tab-separated counts and NUL-terminated path. An empty path after the counts introduces two NUL-terminated paths for a rename. Retain both endpoints for reading and use the destination as its assignment key. Use the old path for a deletion and the recorded path for every other file.

Count additions plus deletions per file. Count generated files (lockfiles, build artifacts, and snapshots) and binary entries (two `-` counts) as zero. Keep those files in the inventory. Slice automatically only when the resulting total exceeds 3,000 lines. Use these same file counts for packing and reporting overflow.

## Build the slices

Use paths, per-file counts, commit subjects, and the available PR description to identify likely concerns. Before assigning files, establish the required groups with targeted source reads and searches at the reviewed head. Use the merge-base for deleted files and old rename endpoints. Apply Setup's PR checkout flags and read and search gates wherever they govern the effective root. Finish these reads before launching reviewers. Read no diff hunks for grouping.

- For each changed test, trace the imports, helper calls, and commands whose behavior it checks. Follow references through fixtures and helpers to identify every changed file it tests, including files outside its namesake module.
- For each changed schema or migration, trace references to its changed consumers. For each changed interface, locate its changed implementations. Resolve unclear references at the pinned commits before packing.

Keep each test with the changed code it tests, each schema or migration with its changed consumers, and each interface with its changed implementations. Merge overlapping groups transitively, including every group linked by a shared test. When a merged group exceeds 3,000 lines, drop its shared-test links first, because a test that two groups share need not bind them into one slice. Merge again on the remaining schema, migration, and interface links, because a shared test must fit the group as it will be packed. Then assign each shared test to the largest linked group that stays within 3,000 lines with it and the tests already assigned, or to the largest linked group when none fits. Each remaining file can move independently.

Pack the intact groups into the fewest nonempty slices that fit within 3,000 lines each, up to six slices. Start at the total divided by 3,000, rounded up. Try alternate placements at that slice count before increasing it. Prefer related concerns together among equally small feasible partitions.

If no bounded partition fits, put each group above 3,000 lines alone in its own slice. This includes a single file above 3,000 lines. Pack the remaining groups under the bounded rule above, counting the isolated slices toward the six-slice cap.

If that packing needs more than six slices, use six nonempty slices instead. Balance the line counts by placing the largest groups first, one per slice, then placing each remaining group in a lightest slice. Break equal-weight choices by concern.

Mark each slice above 3,000 lines as oversized.

Number each slice and give it a short concern name. Build the whole change map from each slice's name, number, assigned files, and per-file counts. Before launch, check that the assignment keys across all slices are disjoint and together equal the full inventory, including zero-line files.

## Launch failure

When the launch stops for a `./reviewer-session.md` § *Degrade rule* reason other than `reviewer failed`, before any slice reviewer runs, drop the slices. Run the unsliced pass under `./review-fallbacks.md` § *Inline fallback* and record that reason on its `Review pass: inline (<reason>)` form. The sections below then do not apply.

## Intake and recovery

Run no commands against the tree during **Wait**, until every launched reviewer returns or fails. Classify explicit safety signals first under `./reviewer-session.md` § *Safety blocks*. Compare each returned object identity and its exact `slice:` and `slice pass:` echoes with the packet. Any conflicting identity stops the whole review, even with a usable same-slice return. Report the mismatch without settlement or further launches. Apply the session's completeness check to the remaining unblocked returns.

Record every unavailable reviewer at intake with its reviewer number, slice, pass, and fleet drop reason. Include launch failures such as host capacity refusals. Count only usable delegated returns as completed. Keep the requested denominator at S × N, including on blocked output.

Check coverage for every slice before recovering any:

- Keep each slice with at least one usable return. Drop its unavailable reviewers without repeating their work.
- If any uncovered slice has a safety-blocked reviewer, stop the whole review under `./review-fallbacks.md` § *Blocked output*. Print no findings or Reviewed provenance.
- Recover each remaining uncovered slice inline only when all its failures were ordinary. Apply the slice packet's reading and safety rules to its assigned files and whole-tree dependencies. Supply its findings and change map.

Recovery runs no verification scripts. Apply the reviewer 1 verification rule in `./reviewer-fleet.md` § *Intake and verification* once for the whole object.

## Pooling

Once every slice has coverage, pool the findings from all standing returns and inline recoveries under `./agent-fanout.md` § *Merge contract*. Keep findings anchored outside the reporting slice and retain any base-tip changes they cite. Include whole-object script findings once.

When N exceeds 1, mark each pooled claim `cited by k/N`. N is the number of passes requested per slice, including dropped passes. For k, count the distinct delegated pass numbers that reported the claim across all slices. Several reports from the same pass count once. Inline recovery adds no pass number, so an inline-only claim has k = 0. Omit the marker when N is 1, whether default or explicit.

Join one `Change map` per slice. Use its lowest-numbered standing reviewer's map, or the inline map for a recovered slice. Return the joined map to `./reviewer-fleet.md` § *Pooling*.

## Review pass output

Choose the line from the slice coverage recorded at intake:

- With at least one usable delegated return and all slices covered: `Review pass: delegated (<model> ×<completed>; <S> slices; completed <completed>/<requested>; …)`. Use the installed adapter's resolved model.
- With all slices recovered inline after their launched reviewers failed: `Review pass: inline (reviewer failed; <S> slices; completed 0/<requested>; …)`. Attribute the review to the session model on `Reviewed`, without a multiplier.
- On a terminal safety block: `Review pass: blocked (<S> slices; completed <completed>/<requested>; …)`. Count usable returns from the other slices. End the line after the drops and follow `./review-fallbacks.md` § *Blocked output*.

In place of the ellipsis, list every `reviewer <i> (slice <s>) dropped (<reason>)` in reviewer order. On a usable review, follow the drops with `slice <s> inline (reviewer failed)` for each recovery, then the whole object's `scripts:` record from `./reviewer-fleet.md` § *Scripts on the Review pass line*. Separate entries with `; `. Use only the entries that apply.

For a usable review, name every slice recovered inline and every oversized slice with its counted lines in the final Handoff's **Know** slot. When a caller suppresses the inner Handoff, retain that pass's disclosures for **Know** in the caller's final Handoff.

When a usable review mixes delegated returns and inline recoveries, **Reviewed** names only the adapter model (`../../skills/review-code/SKILL.md` § *Output*). The published `Reviewed by` line inherits it (`../../skills/publish-pr-review/SKILL.md` step 2). This limit is accepted. Only **Know** discloses the session model's share, and publication does not carry **Know**.
