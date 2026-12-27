# The `-x` Cross-Check

The opt-in cross-vendor second pass the review skills and `choose-approach` accept. The probe contract and the merge contract are `./agent-fanout.md`; the engines and their launch recipes are `./probe-engines-cross-vendor.md`; the prompt is the citing skill's own shape (`./probe-shape-grounding.md` for a grounding pass, `./probe-shape-cold-review.md` for a cold review, `./probe-shape-approach-research.md` for an approach-research pass).

With `-x`, run probes on the **cross-vendor engine** (host Claude Code → `codex`; host Codex → `claude`), each an independent second pass over the skill's own object. `review-code` and `choose-approach` run N probes for `-x N` and one for bare `-x`. `review-task` and `review-docs` take no count and always run exactly one. Off by default. Every other probe fan-out stays `native`.

What each probe checks, per skill:

- **`choose-approach`:** independent approach research from the same common brief (`./probe-shape-approach-research.md`), supplementing native passes. Its skill validates counts and task inputs. Pool equivalent options under the dedicated prompt's synthesis before merging with native research. Its native and inline coverage stays separate. These rules change no review consumer's merge or outcome grammar.
- **`review-task`:** independent grounding of the plan's reality claims, verdict per claim.
- **`review-code`:** a cold second review of the resolved object, findings with severity.
- **`review-docs`:** independent grounding of the doc's verifiable claims, verdict per claim.

Shared mechanics:

- **Launch early, merge late.** Start each probe in the background as soon as its input is ready, and run the skill's primary pass while the probes run, inline or delegated (the reviewer launches no probe of its own, `./reviewer-contract.md` § *Posture*). Collect and merge per `./agent-fanout.md` § *Merge contract* before verdicts or findings are finalized; the probes supplement the primary pass, never replace it. No time cap bounds the wait (`./delegated-waiting.md` § *How to wait*); calling a stalled probe off is the user's call (`./agent-fanout.md` § *Probe contract (every engine)*).
- **Record the outcome.** The output carries exactly one `Cross-check:` line: `clean` (nothing new, nothing contested) · `merged: <what the probe added or contested, and how it settled>` · `merged: corroborated <file:line>` where the probe only re-found a finding the primary pass cites · `skipped (<reason>)` · `unattached (<n> findings; primary pass blocked)` where the probe completed but the primary pass ended blocked (`./reviewer-session.md` § *Safety blocks*), its findings neither rendered nor adopted. With `-x` the line is mandatory; without the flag it does not appear. Bare `-x` and `-x 1` render these single-probe forms unchanged.
- **Report coverage above one probe.** With `-x N` above 1, the completed probes pool among themselves and merge as one answer (`./agent-fanout.md` § *Merge contract*). Read each form above with that pooled set as the probe. The line keeps its leading outcome word and ends with a coverage segment: `completed <c>/<N>`, then `probe <i> dropped (<reason>)` for each probe that did not complete, joined by `; `. In `skipped` and `unattached`, the segment follows their content inside their parentheses; `clean` and `merged:` gain a closing parenthetical that holds it. The line leads with `skipped` only when no probe completed. In `unattached`, `<n>` counts distinct claims after the probes pool:
  - `Cross-check: clean (completed 3/3)`
  - `Cross-check: merged: corroborated <file:line> (completed 2/3; probe 3 dropped (no return))`
  - `Cross-check: unattached (<n> findings; primary pass blocked; completed <c>/<N>; probe <i> dropped (<reason>); …)`
  - `Cross-check: skipped (completed 0/<N>; probe <i> dropped (<reason>); …)`
- **Name each drop's reason.** Give a probe that did not complete one reason. Use `no scratch directory: <reason>` when it never launched because its scratch directory is `none (<reason>)` (`./agent-scratch.md` § *Assignment*). Use `probe failed: <error>` when its command exited non-zero, keeping only the error code and message it reported. Use `no return` when it exited 0 and left its output file empty or missing. Use `stopped by user` when the user called it off. With one probe, that reason fills `skipped (<reason>)`.
- **A skip before launch keeps the single-probe form.** A skip decided for the whole cross-check before any probe launches, such as a fork PR or a missing engine, reads `skipped (<reason>)` at every N, as in `Cross-check: skipped (fork PR)`. Put no engine name and no `×<c>` count on the line; `/publish-pr-review` takes the engine from the host mapping above.

## Cold reviews

Only `review-code -x` follows this section, whether run alone or by a composite. Bold step names refer to `../../skills/review-code/SKILL.md` § *Setup*.

**Read the count before resolving the object.** A token directly after `-x` made only of decimal digits can be its count. Any other token, including `#<n>` or a PR URL, is not a count and goes on to object resolution. Before taking a digits token as the count, try it as a commit (`git rev-parse --verify <token>^{commit}`) and as a tracked path (`git ls-files --error-unmatch -- <token>`). When either succeeds, stop and ask whether the token is the count or the object; otherwise take it as the count. N is a positive whole integer with no ceiling. A count of zero stops the review with a question before anything launches, and a count that reads as a stray digit is confirmed before launching.

**Launch before the review pass.** Launch no probe when a Setup PR lookup returns a PR reading `isCrossRepository` true in any state (`../engineering/review.md` § *Verification Scripts*), and record the outcome as `Cross-check: skipped (fork PR)`. Otherwise launch at the first point the object allows:

- On the PR form, after the fork-status read in **Resolve the PR**; on a path set, as soon as the object is resolved.
- On the no-argument object and a range, once **Gather context** finishes its PR lookups and fork-status reads.
- With `-i`, only once **Resolve the delta base** finishes.

Before the first probe starts, announce the launch as one progress line: `🔵 In progress: cross-check (<engine> ×<N>) on <object>`, without ` ×<N>` when N is 1. Start each probe at the effective root as its own background command per `./probe-engines-cross-vendor.md`, with its own assigned scratch directory (`./agent-scratch.md` § *Assignment*). Fill its prompt from `./probe-shape-cold-review.md`, including the lines that file adds for the PR form and for a resolved delta.

**Before removing the PR-form worktree,** stop each launched probe still running there through its own background command (`./delegated-waiting.md` § *Per-host primitives*), and collect each finished one (`./shell-waiting.md` § *Shell commands*).
