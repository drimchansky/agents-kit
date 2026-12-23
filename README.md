# Agents Kit

My personal collection of skills, agents, and workflows for Claude Code, Codex, and Antigravity, shaped around my preferences and habits.

## Features

- **Planning and tasks:** refine ideas, plan work, and keep context and results across sessions. A [group session](./skills/start-group/SKILL.md) can run its ready tasks in their own [agterm](https://agterm.com) sessions.
- **Implementation and agents:** execute plans, or make changes of any size directly without a plan.
- **[Reviews](./skills/review-code/SKILL.md) and Git:** review code and docs, verify findings, and manage commits and rebases.
- **Writing:** tickets, status updates, diagrams, proofreading, dictation, and translation.
- **Knowledge upkeep:** review notes and revisit topics.
- **[Secretary](./skills/start-secretary/SKILL.md):** maintain a private runbook, sync meeting notes, and report changes in the [heavy-run queue](./references/workflow/heavy-runs.md). The queue covers whole-project e2e runs and every Nx command spanning multiple projects, including `nx affected` and `nx run-many`. Named spec files in a single project bypass the queue regardless of any test-name filter. Heavy-run reporting is an opt-in duty that [`/init-config`](./skills/init-config/SKILL.md) turns on.
- **[Shared rules](./CORE_RULES.md):** conventions for engineering, documentation, and task work.

[Browse the skills](./skills/).
