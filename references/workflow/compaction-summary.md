# Compaction Summary

Write the summary so the session can resume its work without the dropped conversation. Use exact names, paths, IDs, and commands. Quote the user's decisions and requirements word for word. For each decision the session made on the user's behalf, keep the finding or question, chosen option, main rejected alternative, and any later choice that replaced it.

Keep each item below in the summary. Write `none` for an item with nothing to keep.

- **Running skill.** Keep the running skill and its current step. Name each skill the session is running, the step or phase it reached, and the next action that step requires.
  For `fix-findings`, preserve the choice mode (default, `--ask`, or `-a`) even before the first pick. Keep the typed command or the proposal with its confirmation or pending status. Identify pasted sources by reference only. Record whether choice history initialization began and the file's exact absolute path once created. Keep the run ID and any Codex thread ID separately from the path. Preserve this binding through cleanup, even without a task. Note reporting-only status, output already delivered and any evidence of final delivery. Flag any gaps.
  Preserve any PR-bound target and source identities, including the expected HEAD and branch hash, even during `commit`. Keep the pending batch, approved index digest, guarded call and its exact result, any recorded advance and outstanding checks. For separate recovery keep the fresh request and its evidence apart from the closed run.
  For `implement` and `fix-findings`, keep each parallel-batch directory's exact absolute path until its cleanup completes.
  For a `start-group` batch, keep the approval in full: the order, the limit, the pairs that must not overlap, and each task's folder, agent, model, effort, repository, brief and writes. Also keep the last stage started for each task, each `go <task>` the user gave, and the last `seen:` line.
- **Task folder.** Keep the task folder. Give its absolute path and the task files the session read or changed.
- **Running work.** Keep the running sub-agents and background commands, with what each is for. Give each one's ID or output file, and what the session does with its result.
- **Open questions.** Keep the open questions with their options. Preserve each question's recommendation or the reason none is supportable, whether the user was asked yet, and the work that waits on its answer.
- **Last checked state.** Keep the last checked code state with its results. Give the working root, branch, and changed files, each check's exact command and result, and the edits made after that check.

Name a skill and the `SKILL.md` path the conversation shows for it. Do not copy skill text into the summary.
