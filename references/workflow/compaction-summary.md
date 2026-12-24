# Compaction Summary

Write the summary so the session can resume its work without the dropped conversation. Use exact names, paths, IDs, and commands. Quote the user's decisions and requirements word for word. Mark each quoted request the session already carried out, so a later run does not treat a used request as still open. For each decision the session made on the user's behalf, keep the finding or question, chosen option, main rejected alternative, and any later choice that replaced it.

Keep each item below in the summary. Write `none` for an item with nothing to keep.

- **Running skill.** Keep the running skill and its current step. Name each skill the session is running, the step or phase it reached, and the next action that step requires.
  For `fix-findings`, preserve the choice mode (default, `--ask`, or `-a`) even before the first pick. Keep the typed command or the proposal with its confirmation or pending status. Identify pasted sources by reference only. Record whether choice history initialization began and the file's exact absolute path once created. Keep the run ID and any Codex thread ID separately from the path. Preserve this binding through cleanup, even without a task. Note reporting-only status, output already delivered and any evidence of final delivery. Flag any gaps.
  Preserve any PR-bound target and source identities, including the expected HEAD and branch hash, even during `commit`. Keep the pending batch, approved index digest, guarded call and its exact result, any recorded advance and outstanding checks. For separate recovery keep the fresh request and its evidence apart from the closed run.
  For `implement` and `fix-findings`, keep each parallel-batch directory's exact absolute path until its cleanup completes.
- **Task folder.** Keep the task folder. Give its absolute path and the task files the session read or changed.
- **Running work.** Keep the running sub-agents and background commands, with what each is for. Give each one's ID or output file, and what the session does with its result.
- **Open questions.** Keep the open questions with their options. Preserve each question's recommendation or the reason none is supportable, whether the user was asked yet, and the work that waits on its answer.
- **Unsettled findings.** Keep each finding this session holds or has reported from a review, triage, or verify step that still awaits a verdict, a decision, or a fix. Copy its whole entry word for word under its concern batch, with any `Pre-existing` label and chosen fix option, because the verify and fix skills take findings verbatim.
  Once per source, copy what identifies the reviewed object: the **Reviewed**, **Evidence**, **Review pass** and **Divergence** lines, a paths review's pathspecs, a PR's head branch, and a comment source's URL and head SHA. Copy the latest review's lines even when it left no finding open. Without them, the verify, fix, and publish skills stop or ask for a new review.
- **Last checked state.** Keep the last checked code state with its results. Give the working root, branch, and changed files, each check's exact command and result, and the edits made after that check.

Name a skill and the `SKILL.md` path the conversation shows for it. Do not copy skill text into the summary.
