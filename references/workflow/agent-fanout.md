# Agent Fan-Out: Probes

How a skill delegates read-only work to other agents as **probes**. The probe contract and the merge contract below govern every engine and every prompt shape. Engines: `./probe-engines.md` and `./probe-engines-cross-vendor.md`; the `-x` cross-check: `./probe-cross-check.md`; prompt shapes: `./probe-shape-*.md`. Delegated reviewer returns (`./reviewer-contract.md`) and verifier returns (`./verifier-contract.md`) merge under § *Merge contract*.

## What a probe is

A **probe** is one self-contained, read-only question posed to a separate agent, whose answer comes back as text evidence. It sees only what its prompt carries: no session context, no accumulated assumptions, no stake in the answer.

## Probe contract (every engine)

- **Self-contained prompt.** Paste in everything the probe must judge: the claims under check, the diff scope or doc paths, absolute paths to the artifacts. The probe cannot see the session.
- **Own scratch directory.** Assign each probe a directory under `./agent-scratch.md` § *Assignment*, and name its absolute path in the prompt. Tell the probe to keep any file it creates in that directory and to create nothing in any worktree (`./agent-scratch.md` § *Agent rules*, § *Worktrees*). Remove the directory after intake under `./agent-scratch.md` § *Cleanup*.
- **History and source ledger stay closed.** A prompt naming a task folder or a store root tells the probe not to open, search, or cite a task folder's own `history.md` or `observations.md`, or any `GROUP_HISTORY.md`.
- **One concern per probe.** A claim list for one check is one probe with one merged answer, not a per-claim swarm.
- **Read-only, promised always, enforced where the engine can.** Probes verify by reading. A granted Codex probe may also run scratch reproductions under its paragraph in `./probe-engines-cross-vendor.md`, confined by prompt only. No probe mutates a work product or runs the project's build or suite. Pass only the sandbox and approval settings the engine's recipe gives. Never pass a `--dangerously-*` flag, such as Codex `--dangerously-bypass-approvals-and-sandbox` or `--dangerously-bypass-hook-trust`, or Claude `--dangerously-skip-permissions`.
- **Demand cited verdicts.** Require a locator with each verdict: `file:line` for file-backed claims, a stable source or record locator for external facts. A verdict that no evidence bears lists the sources and locations searched instead. An uncited answer is an opinion, not evidence.
- **Evidence, not authority.** Weigh the answer and spot-check it where surprising. It assigns no verdict and overrides no session pass; the invoking skill owns its verdicts.
- **Degrade gracefully.** Native approach research uses its skill's coverage and inline-fallback rules. For cross-checks, report a missing engine found before launch as `Cross-check: skipped (<reason>)`, and a dead probe the same way when it is the only probe. Among several `-x` probes, a dead probe is a drop and the completed probes stand; `./probe-cross-check.md` gives the line form. Either way, proceed on the session's own pass. A probe never blocks a skill, but slowness alone is not failure: wait on a probe still making progress per `./delegated-waiting.md` § *How to wait*. Skipping it is the user's call.
- **Content leaves the machine.** A probe ships its prompt to the engine's vendor. Run a cross-vendor probe only on work the user already uses that vendor's CLI on; when in doubt, ask first.
- **Scratch, not record.** Probe output lands in the probe's assigned scratch directory, never in the task folder. Result files record the merged outcome, not probe transcripts.

## Merge contract

Approach research uses `./probe-shape-approach-research.md` § *Synthesis* instead of the review-specific rules below. Other consumers compare the probe's answer against the session's own pass:

- **Agreement** strengthens the evidence: cite it and move on.
- **Contradiction is never silently dropped.** Re-check the spot before assigning the verdict; a confirmed contradiction becomes a finding. In `review-task`, a `CONTRADICTED` claim is evidence toward `conflicts with what exists` / `infeasible as stated`, and a `NOT FOUND` on a load-bearing reference is a gap.
- **Novel probe findings are candidates, not findings.** Verify each against the artifact under the session's own severity calibration before adopting it. A reproducible failure mode is settled by its reproduction; for code, the bar is `../engineering/review.md` § *Verification Scripts*.
- **Pool candidates by location before adopting any.** Pool the primary findings for every sliced review and for an unsliced review with `-n N` above 1 (`./reviewer-fleet.md` § *Pooling*). On a sliced review, each `-x` probe still reviews the whole object. Pool the completed probes separately. Within each pool, group candidates by `file:line` or enclosing block. Combine equivalent claims and retain distinct claims, including contradictions at the same location. Then walk the other branches of each function a pooled candidate lands in, in the session's own read.
- **The probes' pooled set merges once.** Compare it with the primary pass under the agreement, contradiction, and candidate bullets above, so a claim several probes report arrives as one candidate. Probe agreement shows only on the `Cross-check:` line; findings carry no probe `cited by k/N` marker (`./reviewer-fleet.md` § *Pooling*).
- **The outcome line closes the loop.** For the `-x` shapes, the `Cross-check:` line leads with `clean`, `merged: …`, `skipped (…)`, or `unattached (…)` per `./probe-cross-check.md`, which adds a coverage segment above one probe. Verify composites report their settled verifier returns under `./verify-pipeline.md` § *Output: Batches and the Verified line*. The options-research shape uses its consumer's `Question research:` line only when the review surfaced candidate questions (`./probe-shape-options-research.md`).
