# Compaction Summary

Write the summary so the session can resume its work without the dropped conversation. Use exact names, paths, IDs, and commands. Quote the user's decisions and requirements word for word. Mark pasted text and finished parts, so a later run knows who wrote it and what is open. For each decision the session made on the user's behalf, keep the finding or question, chosen option, main rejected alternative, and any later choice that replaced it.

Keep each item below in the summary. Write `none` for an item with nothing to keep.

- **Running skill.** Keep the running skill and its current step. Name each skill the session is running, the step or phase it reached, and the next action that step requires.
  For `fix-findings`, preserve the choice mode (default, `--ask`, or `-a`) even before the first pick. Keep the typed command or the proposal with its confirmation or pending status. In that record, identify pasted sources by reference only. Record whether choice history initialization began and the file's exact absolute path once created. Keep the run ID and any Codex thread ID separately from the path. Preserve this binding through cleanup, even without a task. Note reporting-only status, output already delivered and any evidence of final delivery. Flag any gaps.
  Preserve any PR-bound target and source identities, including the expected HEAD and branch hash, even during `commit`. Keep the pending batch, approved index digest, guarded call and its exact result, any recorded advance and outstanding checks. For separate recovery keep the fresh request and its evidence apart from the closed run.
  For `implement` and `fix-findings`, keep each parallel-batch directory's exact absolute path until its cleanup completes.
- **Task folder.** Keep the task folder. Give its absolute path and the task files the session read or changed.
- **Running work.** Keep the running sub-agents and background commands, with what each is for. Give each one's ID or output file, and what the session does with its result.
- **Open questions.** Keep the open questions with their options. Preserve each question's recommendation or the reason none is supportable, whether the user was asked yet, and the work that waits on its answer.
- **Reviews and findings.** Name each triage and review, oldest first, so skills find the latest. From each source, clean reviews included, copy whatever a skill or final report can still use, printed or not, including:
  - the **Reviewed**, **Evidence**, **Review pass** and **Divergence** lines
  - the base tip SHA, fork status, and any pathspecs with their file list
  - any PR's URL, head branch, and head SHA as read

  For each finding awaiting a verdict, decision, or fix, pasted ones included, copy word for word:
  - its whole entry, under its batch or section name
  - its latest verdict, fix options, recommendation, and any choice made
  - all evidence, or where it is kept
  - the skills that reported and verified it in this session

  Mark anything withdrawn, fixed, or stale since.
- **Last checked state.** Keep the last checked code state with its results. Give the working root, branch, changed files, boundary manifest directory with saved ids, each check's exact command and result, and the edits made after that check.

Name a skill and the `SKILL.md` path the conversation shows for it, instead of copying its instructions.
