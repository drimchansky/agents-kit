# Multiple reviewer passes

Load for a sliced review or when `review-code -n N` requests more than one reviewer. These rules replace single-return handling; the host's Setup, Review Focus, safety-block output, capture, and settlement otherwise apply.

## Launch

Dispatch all requested primary packets in one message using the host primitive from `./delegated-waiting.md` § *Per-host primitives*. Wait for reviewers only after dispatch. The N unsliced packets differ only in scratch directory (`./agent-scratch.md` § *Assignment*) and verification-scripts instruction. Send the S × N sliced packets in the order `./reviewer-session.md` § *The launch* sets.

## Intake and verification

Classify and check each return. Record drops on `Review pass:` with the reason `identity mismatch`, `malformed return`, `no return`, `reviewer failed: <error>`, or `safety blocked: <error>`. For an unavailable adapter use `reviewer failed: <role> <reason>` with the reason from `./reviewer-session.md` § *Degrade rule*. Preserve only the available error code and message.

For a sliced review, apply `./review-slices.md` § *Intake and recovery* for the identity stop, per-slice coverage, and drop record. For an unsliced fleet, record each `reviewer <i> dropped (<reason>)` and settle on the standing returns with `completed <completed>/<requested>` coverage. When none stands, stop for any identity mismatch, then for any safety block (**Blocked output**). Only ordinary failures permit inline fallback with reason `reviewer failed`.

If reviewer 1 stands, retain its whole-object verification results. If reviewer 1 is lost and the review continues, run the scripts once in-session over the whole object before Output. Record `scripts: session (reviewer 1 <reason>)`. When the packet substitutes its own evidence or carries the PR-form skip (`verification scripts: skip — the session reads the PR's checks`) or the fork-PR skip (`verification scripts: skip — fork PR`), run nothing and keep its `scripts:` rendering. If reviewer 1 was safety blocked and scripts would otherwise run in-session, do not repeat the denied operation; run only checks the signal shows are independent and already authorized, recording `scripts: session independent checks only (reviewer 1 safety blocked: <error>)`, or `scripts: unavailable (reviewer 1 safety blocked: <error>)` where the signal does not distinguish the denied operation.

## Pooling

Pool every sliced review under `./review-slices.md` § *Pooling*. For an unsliced review with N above 1, pool the standing returns under `./agent-fanout.md` § *Merge contract*. Mark each unsliced pooled claim `cited by k/N` with the count of returns making it over the requested N. Use the lowest-numbered standing reviewer's `Change map` for the unsliced pool.

Draw the `Summary` from all standing returns and any recovered slices. Merge their `Improvements` and take the union of their `Divergence` and `Inaccessible context`. Include Setup's index-versus-head record in `Divergence` on a `paths` object. Apply adoption and the Critical/Major spot-check once per distinct pooled claim.

## Review pass output

For both `Review pass:` and `Reviewed`, group usable delegated returns by resolved model in pass order. Render each as `<model> ×<count>`, joining groups with ` + `. Counts sum to the completed total. Omit models with no usable returns and exclude inline recoveries.

For a sliced review use `./review-slices.md` § *Review pass output*. For an unsliced review with `-n N` above 1, use `delegated (<model groups>; completed <completed>/<requested>)`, naming every dropped return as `reviewer <i> dropped (<reason>)`.

### Scripts on the Review pass line

For either shape on a usable review, name the script run: `scripts: reviewer 1`, `scripts: session (reviewer 1 <reason>)`, the safety-blocked form above, or a substituting, PR-form, or fork-PR packet's own `scripts:` rendering. On review-code's PR form, that rendering is `scripts: CI (…)`, and under its fork-PR skip it is `scripts: skipped (fork PR)`, both per `../../skills/review-code/SKILL.md` § *Output*. A denied check is named on this line at every N as `scripts: <check> denied: <error>`, on the fleet form's `scripts: reviewer 1`.
