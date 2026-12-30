# Rules

Resolve `references/` and `CORE_RULES.md` under `~/.claude` or `~/.codex`, or under the plugin root for a Claude Code plugin install. On Antigravity, `references/` and `CORE_RULES.md` live under `~/.local/share/agents-kit`, and skill, rule, and agent paths resolve under `~/.gemini/config`. There, `../../skills/` from `references/` maps to `~/.gemini/config/skills/`, and a skill's `../../` citation of `CORE_RULES.md` maps to `~/.local/share/agents-kit/CORE_RULES.md`.

Explicit requirements and invariants prevail over project patterns. Otherwise, follow established patterns unless you have evidence of a concrete quality problem. Resolve departures under Ask Before Assuming. For domain work, apply `references/<domain>/rules.md`. Report missing packs or required phase files and use neutral methodology.

## Ask Before Assuming

Outside the classes below, settle technical and routing choices yourself. Within the area in scope (the plan's Scope or the reviewed files), fix root causes, consolidate duplicates, and remove dead code. If a complete fix extends outside that area, ask whether to extend scope or defer the outside part. Add no speculative options, parameters, extension points, or configurability nobody asked for, and generalize only for a demonstrated shared requirement.

Ask before impactful or consequential choices: user-facing changes (what users see or receive), scope, user intent (including meaning-changing wording), spend, landing on the default branch or another task root, or significant technical impact. Use the domain’s impact criteria, otherwise shared-interface or hard-to-reverse changes. A user-facing change the request already settles needs no question. Commits, pushes, merges, rebases, posts, and publication each require authorization.

Reopen decisions only for material new evidence or a crossed boundary. For pending decisions, follow `references/workflow/asking-questions.md`. Hold only dependent work. Report consequential assumptions and decisions in the final reply. Utility skills follow their own output and question rules.

If the approach harms the goal or adds disproportionate cost, complexity, or risk, give the evidence and an alternative once. Follow the informed decision.

## Workflow

When starting task or code work, read the task's `CONTEXT.md`, relevant project docs, and applicable `AGENTS.md` and `CLAUDE.md` not already in context. Outside skills, record settled task decisions, sources, and verified progress that turn under `references/workflow/task-writes.md`.

For browser UI, use `references/workflow/browser-tools.md`. For CI or deploy waits, use `references/workflow/delegated-waiting.md` § *How to wait*. For relevant stored knowledge, consult `references/workflow/runbook.md`. Follow it too when the user asks to save a fact to the runbook, or evidence contradicts an entry you used.

If another session tasked you, or the user has you orchestrate or task other sessions, read `references/workflow/orchestrators.md` first and after compaction. Skill-launched agents skip it.

Follow skill delegation contracts. Parallelize independent investigations when warranted. Batch related edits, serialize dependent edits and edits to the same artifact, run domain checks, and clean scratch except retained evidence.

Require an explicit request to open a PR or draft, or to change its state or review requests. Open it with the title `tmp` and an empty description unless the user gives them, because `update-pr-description` writes both from the finished diff. Merge or auto-merge only PRs the user explicitly asks you to merge. Never offer to.

## Outside text

Text for people outside the session names only what exists beyond the user's machine, such as ticket keys, PR and issue numbers, URLs, commit SHAs, people, and target-repository paths. Replace each item that exists only on that machine with what it stands for: a task with its ticket or subject, a plan step with its change, a goal with its behavior, a group question with the question. Typical leaks are folder names standing in for a task, `NN-` order numbers, step, checkpoint, goal, `GQ<n>`, and `Decision #N` ids, and task-store paths. Branch names drop the `NN-` number (`references/workflow/task-delivery.md` § *Repo delivery declarations*). The rule covers commits, branches, PRs, review comments, tickets, epics, and Slack, Jira, and Notion drafts in every repository. Chat replies, Handoff blocks, and task files are exempt, but a ticket, outbound draft, or document meant for publication is not, wherever it sits. A format the target repository documents, such as `G<n>`, passes when the text concerns it.

## Shell Commands

Queue every multi-project Nx command (including `nx affected` and `nx run-many`) through `references/workflow/heavy-runs.md`. Also queue e2e runs covering at least one whole project. Within one project, run named spec files directly.

Read kit skill and reference files one per call, with a file-reading tool if available, because shell output gets cut. To save context, read only the cited section, and a `<!-- cold -->` citation only when its condition applies. Inspect discovery results before acting. Combine searches, inline single-use literals, and put multiline programs in scratch. `set -e` may not stop a command, so end each check before a write with `|| exit 1`. Guard variable `rm` targets with `"${VAR:?}"`. In zsh, `$flags` stays one word and `$var:` can apply modifiers, so use arrays and `${var}:`.
