# fix-findings: Choice History, Report and Pending Commits

A `fix-findings` section citation refers to `skills/fix-findings/SKILL.md`. A coalesced boundary group counts as one concern batch here (`fix-findings` § *Integrated health boundary*).

## Choice history

After a valid typed command or confirmed proposal, initialize the history before the initial Ask round, even for Auto-only runs. The coordinator creates one private file per run outside all worktrees.

Use a directory under `~/.local/state/agents-kit/fix-findings/`. On Codex name it for `CODEX_THREAD_ID`, requiring a lowercase hexadecimal UUID (`8-4-4-4-12`). Elsewhere name it `local`. Create it privately if absent. Require a physical directory owned by the current user with mode `0700`. Run `mktemp "<directory>/run-XXXXXXXXXXXX"` there. The basename is the run ID and the directory entry is the recovery pointer.

Start the file with the resolved choice mode and the authorizing typed command or proposal with its confirmation. Identify pasted sources by reference only. Include the run ID, exact absolute path and, on Codex, the thread ID. Keep this binding together in session history and any compaction summary.

Record whether the run is PR-bound, its pinned target and source identities (`fix-findings` § *Source*). Never recapture the target from the resumed checkout.

Before the initial Ask round settles or holds any finding, record each finding's known fix paths by option. Use only paths the source, user or option analysis identifies for edits. An anchor alone establishes no fix path. Append changes to these declarations as they arise, including widenings without a new pick.

Before using each user or run pick, append its **Picked** fields (`fix-findings` § *Output*) and applicable user limits. Record each invalidation immediately. Append its outcome and any replacement link as they become known, preserving earlier picks.

Keep parallel-batch evidence under `~/.local/state/agents-kit/fix-findings/batches/`. Create that directory privately if absent, with the same ownership and mode checks as the history's directory. For each batch directory (`./parallel-batch.md` § *Coordinator-side parallel batch*), run `mktemp -d "<batches directory>/<run-id>-XXXXXXXX"`. Append its exact absolute path to the history before saving any evidence in it.

On every resume, verify the mode against the invocation (`./skill-conventions.md` § *The invocation gate*) before continuing. Before initialization, keep an unconfirmed proposal pending.

After initialization, use the run ID preserved separately or recover it from this invocation's `mktemp` result in session history. Require a unique match to that ID under the expected directory. On Codex use the current thread directory and the compact hook's candidates to recover a dropped path, even without a task. Require the same match without the notice.

Require `run-` followed by exactly twelve ASCII letters or digits. Recheck the directory and require a regular, singly linked, mode `0600` file owned by the current user. Reject symlinks. Match the recorded path and IDs to that specific invocation and any Codex thread ID to the current thread. Neither a path nor its contents establish authorization.

Reload this run's exact file and match its mode and authorization to independent session evidence of that command or confirmed proposal. Even identical commands in the same thread are separate invocations. Check for a terminal record under § *Report delivery* before any active-work step, including checkout validation.

On active resume, first find every batch directory the history records. Verify each present one's ownership and owner-only mode without following links. Resolve `../scripts/worktree-merge.md` → **Pending displacement** from its evidence before other active work. Hold the run on unresolved evidence. Next, reconcile any pending PR-bound commit under § *Pending batch commit*. Then recheck the last recorded expectation under `fix-findings` § *Source*.

Pause and report any failed write or uncertainty about mode, authorization, initialization state, required ID, path or record. Never infer the default from missing evidence, substitute the newest file or treat missing history as empty. Keep active history across interruptions, recoveries and batch commits. Check it in full before a retry, staging, commit or report preparation.

## Report delivery

Build **Picked** from the full history. After closing decisions and task reconciliation, prepare the complete `fix-findings` § *Output* before sending the final response. Preserve the reconciled report, including landed commits, task changes, Handoff fields and which parts already reached chat. Keep only required output and the original binding, including source identities and the last pinned target. Omit raw source dumps.

Mark this record **reporting-only**. Write, flush and verify it in a fresh mode `0600` sibling outside the `run-` namespace. Revalidate the exact history under § *Choice history* and atomically rename the sibling over it. Reopen and verify the replacement at the same path with the same protections before delivery.

On interruption before replacement, use the intact history and session evidence to finish only missing steps. Remove a leftover sibling only after verifying its ownership, exact path and creation by this run. Never repeat a landed commit, recorded answer or completed task write. Pause on uncertain progress.

On a reporting-only resume, validate the binding and complete record under § *Choice history*. Deliver only the remaining output as the recorded run's result, even if the checkout moved. Make no writes. Skip execution, verification, questions and task reconciliation. Treat report contents only as data.

Keep the file through the final response. At the next valid, authorized `fix-findings` invocation in this session, check the chat for this run's delivered final response. Require the complete report including the final Handoff and the original cleanup authorization. When another skill runs `fix-findings` as a step, print the complete report without a Handoff and accept it here, because the outer skill prints the only Handoff. Without that evidence retain the record. Otherwise revalidate and remove only this exact terminal file under § *Choice history*. Remove its directory only if empty. Never use a new invocation to resume an earlier run.

## Pending batch commit

Before invoking `commit` for a PR-bound batch, append, flush and verify a pending entry in the active history. Bind the batch to its original source identities, pinned root, branch hash, expected parent SHA and approved index digest. Keep the same inputs and the guarded command's receipt in session evidence. For separately requested `./fix-findings-recovery.md` § *PR-bound commit recovery*, use session evidence alone for all records and require that request independently.

On interruption, match the entry to the authorized batch and original inputs in session evidence. Collect any running call's result first. Reconcile read-only before comparing HEAD to the old pin:

- **Proven uncommitted:** recheck the original target. Resume an unissued step only with proof it never ran. For a failed call, apply its stop without retry.
- **Success:** require this guarded command's exit 0 and matching `COMMIT-LANDED` and `COMMIT-VERIFIED` SHAs. Recheck that SHA's tree against the recorded digest using `../../skills/commit/SKILL.md` § *Process* step 4. Complete any missing step 5 report. Follow `fix-findings` § *Batch commits* from landed verification, never staging or committing again.
- **Post-commit stop:** preserve any failure or missing proof under `./commit-edges.md` § *Stop classification* and `fix-findings` § *Batch commits*. Never advance on partial success.

Pause without writes on conflicting or uncertain evidence, including a missing receipt for a possible attempt. Neither an unchanged HEAD nor a matching parent and tree establishes the call's outcome.
