# Backend

Apply each check the change touches.

## Queries and Loops

- [ ] For each loop or query sized by uploaded or stored rows or by a backlog, look for a repeated full pass, a per-item round trip, and whole-dataset retention.
- [ ] Check that such reads page, that an index's expression matches the query, and that each statement stays under the database's bind-parameter limit.

## Concurrency

- [ ] For worker code, walk two instances, a sweep, and a delivery acting on the same item.
- [ ] Check that the lease renews during long work, and where the work's time budget starts.
- [ ] No decision uses a read taken before the lock.
- [ ] No external side effect runs before the lock is held or before the commit.
- [ ] A timestamp that a decision, lease, or time budget uses is taken after the lock.
- [ ] For each lock, list every path that takes it and every other writer of its rows, with mode, acquisition order, hold time, and NOWAIT or blocking wait.
- [ ] Reads inside a transaction pass the transaction handle.

## State Logic

- [ ] Each predicate, grouping, or dedup carries every key of the entity.
- [ ] A fingerprint or snapshot that a confirm step approves covers every input the later build uses.
- [ ] Write and resume compare against the approved fingerprint or snapshot.

## Migrations and Rollout

- [ ] When the change adds a column, a validation check, or a phase, check what happens to rows and verdicts already stored.
- [ ] Look for a missing backfill or a missing version bump.
- [ ] When two processes or deploy steps read the same setting or table, walk a rolling deploy and a mode that never publishes.
- [ ] Read every migration the base added or changed since the merge-base, and check that the change's migrations still sort and apply after them. In a review, the base is the base tip (`./review.md` § *Impact on Existing Code*). While implementing, it is the base branch's remote-tracking ref, such as `origin/main`, as last fetched.
- [ ] For each down migration, trace its effect on realistic data and on live readers.
- [ ] Check the deploy order against the release gate.

## Retries and Caches

- [ ] For each cached refusal or circuit-breaker marker, check whether a transient condition can write it and how long it lasts.
- [ ] Check what clears the marker, whom it blocks, and who can overwrite it.

## Failure Paths

- [ ] No guard, validator, or invariant can fail open, for example through a branch that returns an empty analysis or a comparison against its own output.

## Inputs and External Data

- [ ] Trace each new path through a headers-only file, a blank optional column, an empty group, a missing row, and an external answer with no entries.
- [ ] For each field read from an external service, check the absent, missing, failed, and special-key cases.
