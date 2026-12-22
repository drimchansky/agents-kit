# Cross-Vendor Executors

Prepare external launches under [executor routing](./executor-routing.md) and the selected consumer's [binding](./executor-coordinator.md#bindings).
Select only a route admitted by that routing contract.

## Prepare and collect

Resolve `<kit-root>` through [the helper-root rules](./task-store.md#resolving-kit-root); a `setup.ts`-installed home cannot supply the helper.
Use [the launcher contract](../scripts/executor-run.md) to write a launch request. Executor packets follow [Launch packet](./executor-contract.md#launch-packet). Selected testing sets `role: tester` and follows [tester inputs](./tester-contract.md#launch-packet).
Write both files inside the executor's [assigned scratch directory](./agent-scratch.md#assignment), and set `outputDir` to `<assigned directory>/output`.
Create `<assigned directory>/work` and use it as the child scratch directory only when the selected policy permits writing there. An external Codex workspace-write root does not automatically include the coordinator's scratch directory. For a tester without writable scratch, supply `none (<reason>)` and use [case design before inspection](./tester-contract.md#case-design-before-inspection); keep launch artifacts in the coordinator's assigned directory.
Keep the request, packet, and `outputDir` outside `work`.
Keep the effective root and placement chosen by the coordinator; apply [parallel placement](./parallel-batch.md) where required.
Pass the coordinator's [install root](./reviewer-session.md#adapter-defaults) as `contractRoot`, even when the helper comes from another source checkout or plugin.

For testing, use the selected engine's installed tester adapter in place of the executor adapter below.
Take the model and effort from the run's selection when it names them (`./executor-routing.md` § *Selection*). Resolve the rest from the selected engine's installed executor adapter. For `codex` that adapter is `~/.codex/agents/executor.toml`; for `claude` it is `agents/executor.md` under the Claude install root.
When neither the selection nor the adapter supplies a value, ask the user for it before launch.
Name each value's source in `model.provenance`, such as "effort from `-e`; model from `~/.codex/agents/executor.toml`". The launcher carries no model pins.
Select permission settings within the user's grant and live restrictions, then record their source in `policy.provenance`.
Native adapters retain their existing permission inheritance.

Settle who runs each required check before launch, because a denied check returns the executor `blocked`.
Compare what each check needs with what the selected policy blocks. Read its command, target, test files and configuration. Judge a test that isn't written yet by the behavior it will exercise, the runner and the configuration.
The coordinator runs each check that uses the [queued heavy-run recipe](./heavy-runs.md#launch-and-collect), needs something the policy blocks, or can't be shown to run under it. The executor or tester runs the rest.
When the policy blocks only some tests in a check, the coordinator keeps the original check unchanged, because those tests fail the whole command. If the runner can leave them out, give the executor a second check whose command does, and which must pass.
After a launch returns `blocked` on a kind of check, give that kind to the coordinator in every later packet of the run.
Leave the coordinator's checks out of a tester's packet, because the tester contract covers only checks the tester runs. If no check remains, don't launch the tester. Keep its pass pending under [tester intake](./tester-contract.md#coordinator-intake).

Invoke the helper as [the launcher contract](../scripts/executor-run.md) shows, using the host's [existing collection primitives](./delegated-waiting.md).
Watch `run.stdout`, `run.stderr`, and `events.jsonl` in `outputDir` as the command's progress logs under the [silence watch](./delegated-waiting.md#manual-watch).
The helper command needs network access and write access to the vendor CLI's home directory. Under a sandboxed host shell, request the host's approval for that command before launch, and report a denial instead of working around it.
Read executor reports through [executor intake](./executor-coordinator.md#write-mode-routing), and tester reports through [tester intake](./tester-contract.md#coordinator-intake). Preserve role identity in the execution record; process success never settles the selected tests.
When no receipt arrived, stop any surviving process group the output directory's `child.json` names, after confirming it still runs the recorded command.
After a failed or interrupted process, confirm that no process the executor started still runs, then apply [interrupted execution](./executor-coordinator.md#write-mode-routing) before consumer recovery.
Copy needed diagnostics into the coordinator's record, then remove the assigned directory under [scratch cleanup](./agent-scratch.md#cleanup).

## Codex

The Claude Code coordinator launches Codex CLI through [the launcher contract](../scripts/executor-run.md).
Select `codex` only for an effective root inside a Git repository.

Start from `workspace-write`, approval `never`, and command networking disabled. Enable networking only within an applicable grant.
Broader access requires an applicable user grant before launch; denial does not authorize a broader retry.
These are [Codex sandbox controls](https://learn.chatgpt.com/docs/agent-approvals-security), not a general network ban on hosted tools or existing connectors.

This starting policy blocks:

- Writes outside the effective root and temp folders, and writes to `.git`, `.agents`, `.codex` and `.aws` at the top of the root.
- All command network use, including listening on or connecting to `127.0.0.1`, and Unix sockets.
- Process listing with `ps`, `top` or `pgrep`.

Checks that need Docker, a database server or a browser test server are therefore the coordinator's.

Write an executor check that uses pnpm as a direct call to the installed tool. Run the same binary in the same directory as pnpm would. Put the package's and the workspace root's `node_modules/.bin` on `PATH`, as pnpm does, because a tool can start another by name. For example, use `PATH="$PWD/node_modules/.bin:$PATH" node_modules/.bin/vitest run <spec>` in place of `pnpm exec vitest run <spec>`. In a [parallel batch](./parallel-batch.md), this call replaces the command only in the retargeted form. The verbatim criterion stays unchanged.
In a project that [pins a pnpm version](https://pnpm.io/package_json#packagemanager), pnpm may first write a lockfile or fetch that version. The sandbox can block either before the tool starts.
Under this policy, a check in such a project is the coordinator's when its script or target itself calls pnpm, because it can fail the same way. A check that doesn't use pnpm keeps its command.

## Claude

The Codex coordinator launches `claude -p` with an invocation-local executor role through [the launcher contract](../scripts/executor-run.md).

Use `acceptEdits` with permission prompts `none` for conservative write-capable execution.
Supply only applicable scoped shell allowances for required checks; the helper adds read access to the contract root's `references/` and `CORE_RULES.md`. Existing permission rules and hooks continue to apply.
This policy blocks any check without an exact scoped allowance. An allowance shows that the check will run unless an existing deny rule, ask rule or hook stops it. The executor watches its background checks under the [manual watch](./delegated-waiting.md#manual-watch).
Add scoped `Read(//<assigned directory>/work/**)` and `Edit(//<assigned directory>/work/**)` allowances for the executor's scratch directory from [Prepare and collect](#prepare-and-collect).
Add the same pair for its resolved path when that path differs.
Beyond the check allowances, add the scoped `Bash(node <kit-root>/scripts/silence-watch.ts *)` allowance, using the absolute `<kit-root>` from [Prepare and collect](#prepare-and-collect).
Claude Code applies `Bash` rules to [`Monitor` commands](https://code.claude.com/docs/en/tools-reference#monitor-tool), so this allowance lets the executor arm its [silence watch](./delegated-waiting.md#manual-watch).
Supply the silence-watch command from `./executor-contract.md` § *Launch packet*: `node <kit-root>/scripts/silence-watch.ts` with that same absolute kit root.
Claude's file tools otherwise reach only `root` and the contract paths. Supply other packet context verbatim, or add a scoped `Read(//<absolute-path>/**)` allowance.
Each added `Read` or `Edit` allowance path holds no `*`, `?`, `[`, `]`, `!`, `\`, `(`, or `)`.
Unresolved permission requests are denied after those controls run, as defined by [unattended permissions](https://code.claude.com/docs/en/headless#turn-off-permission-prompts-in-unattended-runs).
Claude edit approval does not provide Codex workspace confinement. Its network field records inherited controls rather than promising equivalent isolation.
Broader modes require a coordinator-selected applicable grant; the helper does not repair a denial by changing policy.
