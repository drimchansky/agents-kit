# Review Fallbacks

`review-code` reads this when the user asks for an in-session pass or delegated returns cannot carry the review. Bold step names refer to `../../skills/review-code/SKILL.md` § *Review pass*.

## Blocked output

When `./reviewer-session.md` § *Safety blocks* makes the primary review terminally blocked, use the line for the review's shape:

- On a sliced review, use `./review-slices.md` § *Review pass output*.
- On an unsliced review, use `Review pass: blocked (completed 0/<requested>; reviewer <i> safety blocked: <error>; …)`, every unavailable reviewer's reason included.

That line, and with `-x` the `Cross-check:` line (`unattached (<n> findings; primary pass blocked)` or `skipped (<reason>)`, never adopted as the pass), is the whole output: no Summary, Findings, **Reviewed** provenance, or Handoff, since an empty Findings list would be publishable as a clean review. Above one probe, that line takes its coverage form from `./probe-cross-check.md`.

## Inline fallback

Where the user explicitly asked for an in-session pass, the reviewer cannot launch, or a launched one failed (the reasons `./reviewer-session.md` § *Degrade rule* closes), announce which it was and run the pass in-session, recording the reason on the `Review pass:` line. Only the runner changes. On a sliced review, a launch stopped for any reason other than `reviewer failed` first drops the slices (`./review-slices.md` § *Launch failure*).

On a fork PR, one a Setup PR lookup returned reading `isCrossRepository` true in any state, load AGENTS.md and CLAUDE.md only from the merge-base. Apply the `instruction files` rule in `./reviewer-contract.md` § *Launch packet*. Where the packet would carry a `delta:` or `earlier findings:` line, apply that section's rule for it yourself, building the whole-object map below.

Build the change map:

- Get the full diff against the merge-base. Keep every path for **Assess risk**. Skip generated hunks (lockfiles, build artifacts, snapshots) unless manually edited.
- Group changes by intent: new feature, bug fix, refactor, configuration, tests.
- For each modified export or shared component, search all usages to understand blast radius.
- If the diff exceeds ~1000 non-generated lines and is not one cohesive change, the first finding is "split this PR".
- If the diff bundles refactoring with feature work or bug fixes, flag "separate the refactor", except refactors required to enable the feature.
- On a `paths` object the map is the reviewed files grouped by concern, with the blast-radius search unchanged; the two split findings do not arise.

Read links under `../engineering/review.md` § *Linked sources*.

Launch verification scripts per `../engineering/review.md` § *Verification Scripts*, always, unless the caller substitutes its own evidence, the PR form's checks stand in for them, or it is a fork PR. Start them over the reviewed set as soon as it is determined and review while they run; failures and warnings land as findings before output. `./agent-fanout.md` fixes the route a candidate raised there settles by.

Then apply **Review Focus**, take **Read the PR's checks** on the PR form, then **Assess risk** and **Prepare finding wording**, and render the output.
