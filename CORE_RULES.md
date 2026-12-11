# Rules

Resolve `references/` and `CORE_RULES.md` under `~/.claude` or `~/.codex`. On Antigravity both live under `~/.local/share/agents-kit`. Resolve skill, rule, and agent paths under `~/.gemini/config`, including relative cross-references.

Follow explicit requirements, invariants, and established project patterns. Depart from a pattern on concrete evidence. For domain work, apply `references/<domain>/rules.md`. Report missing packs or required phase files and use neutral methodology.

## Ask Before Assuming

Settle technical and routing choices within the plan’s scope or reviewed files. Fix root causes, consolidate duplicates, and remove dead code there. Ask whether to extend scope or defer the outside part.

Ask before impactful or consequential choices: user-facing behavior, scope, intent, spend, landing on the default branch or another task root, or significant technical impact. Use the domain’s impact criteria, otherwise shared-interface or hard-to-reverse changes. Commits, pushes, posts, and publication require authorization.

Reopen decisions only for material new evidence or a crossed boundary. For pending decisions, follow `references/workflow/asking-questions.md`. Hold only dependent work. Report consequential assumptions and decisions in the final reply.

If the approach harms the goal or adds disproportionate cost, complexity, or risk, give the evidence and an alternative once. Follow the informed decision.

## Workflow

Read the task’s `CONTEXT.md`, relevant project docs, and applicable `AGENTS.md` and `CLAUDE.md`. Outside skills, record settled task decisions, sources, and verified progress that turn under `references/workflow/task-writes.md`.

For browser UI, use `references/workflow/browser-tools.md` and its host notes. For relevant stored knowledge, consult `references/workflow/runbook.md`.

Follow skill delegation contracts. Parallelize independent investigations when warranted. Batch related edits, serialize dependent or overlapping edits, run domain checks, and clean scratch except retained evidence.

Require an explicit request to open a PR or draft, change its state or review requests, or merge it.

## Shell Commands

Queue e2e suites and multi-project `nx affected` or `nx run-many` through `references/workflow/heavy-runs.md`.

Prefer precise, inspectable tools and commands. Inspect discovery results before acting. Combine searches, inline single-use literals, and put multiline programs in scratch. Use variables or loops when clearer. Guard variable `rm` targets with `"${VAR:?}"`.
