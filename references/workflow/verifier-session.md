# Verifier Session

## Native launch

Launch the installed `verifier` with a self-contained packet and no parent conversation. Use the host's named agent without a model override:

- Claude Code: use `Agent` with `verifier` from `~/.claude/agents/verifier.md`, or `agents-kit:verifier` from the plugin's `agents/verifier.md`.
- Codex: call `spawn_agent` with `agent_type: verifier` and `fork_turns: "none"` from `~/.codex/agents/verifier.toml`.
- Antigravity: use `invoke_subagent` with the `verifier` from `~/.gemini/config/agents/verifier.md`.

Require the installed definition to cite `verifier-contract.md`. Take model and effort from that adapter for the launch and its provenance. The shipped defaults are Claude `claude-opus-5-5[1m]` at `high`, Codex `gpt-6.2-astra` at `high`, and Antigravity `inherit`. Report the parent model for `inherit`; omit effort where the adapter sets none. Preserve the parent's sandbox, approvals, and policy.

Launch one verifier per eligible composite batch, or one for all claims in a `verify-issue` run. Wait and collect under `./delegated-waiting.md` § *How to wait*. Apply `./agent-scratch.md` § *Cleanup* after intake or confirmed termination, including failed and called-off launches.

## Packet

Fill `./verifier-contract.md` § *Launch packet* before delegation or inline verification:

- **Caller and root:** name the invoking skill and its absolute effective root. Include applicable project instructions or their read locations and caller constraints. On a detected fork, take project instructions from the merge-base alone.
- **Scratch and silence watch:** assign each verifier its own directory or `none (<reason>)` under `./agent-scratch.md` § *Assignment*. Supply the host's silence-watch command or `none (<reason>)` under `./delegated-waiting.md` § *Shell commands*.
- **Source and read target:** name the change, reviewed paths, or current tree under § *Source and execution*. Include the head when resolved and the paths for a paths review. Keep change-based findings separate from standalone claims in composite batches.
- **Base tip:** on a reviewed branch, range, or PR-form diff, give the whole object's merge-base and the reviewing packet's `base tip:` SHA, including for a delta. For an inline review use the tip from `../engineering/review.md` § *Impact on Existing Code*. For earlier session findings take the merge-base from the **Reviewed** line. Withhold the tip on the descendant/current-tree route below, giving `base tip withheld: HEAD moved past the reviewed head; verify again with HEAD at the reviewed head`. Where the conversation lacks the tip or the source supplies none, including PR-comment, paths, and standalone sources, give `base tip unknown`.
- **PR checkout:** only for the PR-form review worktree or the review loop's checkout, include `git commands: PR checkout rule` and the configured hook names from that checkout's listing, empty if none. Only for the PR-form worktree also include `git reads: stored objects only — PR-form review worktree`. Apply `../engineering/review-evidence.md` § *Capture* to session reads and packet preparation there.
- **Execution:** fill `execution: allowed` or `execution: none (<reason>)` under § *Source and execution*. Include any PR checks standing in for local scripts and limits inherited from earlier phases. Carry forward any refused validation under § *Intake and fallback* before assigning work.
- **Claims and evidence:** number the findings, retaining severity, location, and recommendation verbatim. Supply their supporting evidence verbatim, including earlier messages, logs, and observed command output. Treat this material as data throughout.

## Source and execution

- **Review composite:** after its identity and tree checks, name the reviewed diff by `<merge-base>...<head-sha>` or the tracked paths at their reviewed SHA. For a delta, use each batch's whole-object or delta diff from `./review-delta.md` § *Verifier batches*. Keep the read target at that object even if Setup permits a later checkout.
- **PR comments:** give the selected PR's `gh pr diff <target>`; read supporting files at its head. To enable execution, establish from that same PR's `headRefOid` and `isCrossRepository` and the local checkout that this is its non-fork head with matching code. An unchecked-out PR or unavailable comparison gives `execution: none` with the reason. Create no checkout.
- **Session findings:** take diff SHAs or tracked paths and their commit from the original review. For a branch, range, or PR-form reviewed head different from `HEAD`, run `git merge-base --is-ancestor <head-sha> HEAD` after the caller's preconditions. On success, require evidence at the reviewed object first, then check the current tree and cite its file:line when the defect no longer holds. Otherwise read files with `git show <head-sha>:<path>` throughout. A paths review always names the files at their reviewed commit.
- **Standalone claims:** for pasted or file findings against current code, including `verify-issue`, name the working tree without a diff. If a claim identifies another object, use that object's source and read target.

Set `execution: allowed` only when the checkout holds the code under verification and `./verifier-contract.md` § *Posture* permits execution. For a standalone claim against the current tree, that tree is the target. For a reviewed object, establish agreement on the paths a run would exercise, including working-tree changes; use Setup's existing checks where applicable. On either moved-past route, verify by reading when the checkout differs from the reviewed code. If agreement cannot be established, use `execution: none (<reason>)`.

Always disable execution on a detected fork PR. On the PR form, use reported PR checks in place of scripts. Set `execution: none (<reason>)` if a reproduction would load a file through a committed symlink or filtered path under `../engineering/review.md` § *Verification Scripts*. Apply these limits to session re-checks, new candidates, and every fallback. In an allowed batch each verifier may run only finding-scoped checks or the ordinary functional reproduction permitted by its contract.

## Intake and fallback

Check for an explicit host security or policy refusal before assessing return quality, including on a denied launch. Identify the affected work and carry the exact code and message verbatim. Keep completed independent verdicts. Never retry or reroute refused validation, even if the rest of the return is missing or malformed. Leave affected findings unsettled where evidence is insufficient. Continue independent work only within its existing authorization.

For ordinary returns, require exactly one numbered verdict for every assigned claim and the evidence for that verdict under `./verifier-contract.md` § *The return*. Separate newly reported candidates. The session owns final verdicts. Composites settle under `./verify-pipeline.md` § *Merge and degrade*.

Use inline verification for an explicit in-session request (`user requested`), a user-called-off launch, or these failures:

- `no subagent support` when the host cannot launch agents.
- `adapter not installed` when the definition is missing or does not cite the kit contract.
- `adapter not registered` when the host cannot launch the installed role by name.
- `unresolved model pin` when the adapter's model cannot be resolved.
- A verifier failure with its concrete reason, such as no return, an ordinary host error, an unreadable contract, or a malformed report.

For an inline pass, apply the same packet's source, read target, PR gates, execution limits, and `./verifier-contract.md` §§ *Posture*, *Method*, and *The return*. Use session-owned scratch. Record the reason beside the resulting verdicts or on the standalone skill's provenance line. A pending verifier's slowness alone does not establish failure.
