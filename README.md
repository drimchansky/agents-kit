# Agents Kit

My personal collection of skills, agents, and workflows for Claude Code, Codex, and Antigravity, shaped around my preferences and habits.

## Features

- **Planning and tasks:** refine ideas, plan work, and keep context and results across sessions.
- **Implementation and agents:** execute plans, or make changes of any size directly without a plan.
- **[Reviews](./skills/review-code/SKILL.md) and Git:** review code and docs, verify findings, and manage commits and rebases.
- **Writing:** tickets, status updates, diagrams, proofreading, dictation, and translation.
- **Knowledge upkeep:** review notes and revisit topics.
- **[Secretary](./skills/start-secretary/SKILL.md):** maintain a private runbook, sync meeting notes, and report changes in the [heavy-run queue](./references/workflow/heavy-runs.md). The queue covers whole-project e2e runs and every Nx command spanning multiple projects, including `nx affected` and `nx run-many`. Named spec files in a single project bypass the queue regardless of any test-name filter. Heavy-run reporting is an opt-in duty that [`/init-config`](./skills/init-config/SKILL.md) turns on.
- **Progress in [agterm](https://agterm.com):** each Claude Code and Codex session shows its task step, running sub-agents and open question under its sidebar row. A [board](./references/hooks/agterm-board.html) in the sidebar lists every agent running in that window, starting with those that wait for you. `node setup.ts` installs both and prints the command that opens the board, which needs agterm 0.48.0. Install agterm's own agent status hooks too. The board needs them to tell working agents from idle ones, and Codex approvals show only with them. An agterm session has one info line, so a tool that also sets it, such as the `claude-git-info` recipe, overwrites this one. After an agterm restart, a line comes back with the agent's next event.
- **[Shared rules](./CORE_RULES.md):** conventions for engineering, documentation, and task work.

[Browse the skills](./skills/).
