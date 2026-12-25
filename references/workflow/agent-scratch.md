# Agent Scratch Directories

Where delegated reviewers, verifiers, probes, executors, and testers keep scratch files. § *Agent rules* and § *Worktrees* address launched agents; other sections address the coordinator, the session that launches them.

## Assignment

The host's scratch area is the shared scratch root. On Codex, use `${TMPDIR:-/tmp}`. On Antigravity, use `/tmp` instead of `<appDataDir>/brain/<conversation-id>/scratch`. Subagents run in separate conversation sandboxes and cannot access the coordinator's brain directory. Before each reviewer, verifier, probe, executor, or tester launch, create one directory under the shared scratch root:

```bash
mktemp -d "<shared scratch root>/<role>-XXXXXX"
```

Substitute the absolute path of the shared scratch root, and set `<role>` to `reviewer`, `verifier`, `probe`, `executor`, or `tester`. Put the printed absolute path in that agent's launch packet or prompt as its scratch directory. Never give one directory to two agents in a session.

If `mktemp -d` fails, still launch the agent. In place of the path, give `none (<reason>)` as its scratch directory, using the `mktemp` error as the reason. Cross-vendor probes are the exception. Do not launch one with `none (<reason>)`; its recipe keeps its prompt and output files in its scratch directory (`./probe-engines-cross-vendor.md`).

Creating an assigned directory and removing it under § *Cleanup* count as launch bookkeeping. Both fall outside every skill's write limits and confirmation gates.

## Agent rules

- Write and remove scratch files only inside the assigned directory. Exception: save Chrome DevTools MCP files as `./browser-tools.md` § *Act and verify* says.
- When the scratch directory is `none (<reason>)`, create no scratch files.
- Delete by exact path, never by glob at the shared scratch root.
- Create links with `ln -sn`, so an existing link at the destination fails instead of being followed into its target.

## Worktrees

A reviewer, verifier, or probe creates no file, directory, or symlink inside any worktree through its own commands. This covers saved diffs, extracted trees, links, and reproduction scripts. Only output from verification scripts a reviewer's or verifier's packet permits may be written at the effective root (`../engineering/review.md` § *Verification Scripts*).

An executor edits its effective root under `./executor-contract.md` § *Execution boundaries* and follows § *Agent rules* for its scratch files.

A tester follows `./tester-contract.md` § *Test edits and checks* for work-product writes and keeps its case draft in assigned scratch.

## Cleanup

After intake of an agent's return, copy anything still needed out of its assigned directory. Then remove that directory by its exact path. Also remove, by exact path, each Chrome DevTools MCP original the return reports as left behind. If that is denied, give the user its path.

The agent's return is its record. Never copy, move, or link a launched agent's host transcript or task output file. On Claude Code, this includes `tasks/<agent-id>.output`, which links into `~/.claude/projects/`.

A launch can also end with no return: a failed, dropped, or cancelled run, an executor run with no receipt, or a dead probe. Remove its directory only once the agent is confirmed stopped and needed diagnostics are copied out.

## Session-owned scratch

The inline review pass and other work the session runs itself use the shared scratch root directly, with no assigned directory.
