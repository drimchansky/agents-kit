# Write-Mode Routing and the Engine Registry

Resolve the write executor, its authorization, and its launch route before writing or launching work.

## The registry and its authorization

**The registry.** Three consumers launch write-mode executors: **`implement-task`**, **`implement`**, and **`fix-findings`**. Each one's unit, packet, fallback, and merge order are its binding in `./executor-coordinator.md` § *Bindings*. Its edit surface is its entry in `./executor-contract.md` § *Consumers*. `fix-findings` delegates every fix it applies, Auto or approved (`fix-findings` § *Execution strategy: every fix delegates*). Each consumer's `SKILL.md` authorization provisions name executor delegation among its sanctioned writes. Selected engineering testing follows `./tester-contract.md` § *Coordinator selection*. Name executor delegation and any selected tester delegation in the proposal (`./user-facing-messages.md` § *Blocks* → **The proposal line**).

**Standing authorization.** A user invoking a registered consumer by typed command, or by a caller launch whose parent grant names executor delegation, requests executor delegation and coordinator-selected tester passes. A caller launch grants tester delegation only when that grant names those passes. An `address-pr-loop` typed command or caller launch requests executor delegation and coordinator-selected tester passes for each `fix-findings` run it starts (`fix-findings` § *The Gate: Auto vs Ask*). A verified Orca request for a task-free consumer requests executor delegation too when the request names the consumer or the user's words ask for delegation, unless the user excluded delegation (`./skill-conventions.md` § *Orca verified request*). A verified Orca `implement-task` entry requests delegation only when its grant names it (`./skill-conventions.md` § *Orca inherited entry*). These routes satisfy an instruction permitting agents when the user asks. Without authorization, ask before delegating or keep the unit inline under exception 2 of `./write-mode-posture.md`. For inherited Orca entry, hold ungranted delegation for the coordinator. Apply exception 2 when a live instruction, sandbox, or permission setting forbids spawning. Announce and record inline execution without weakening the live boundary.

## Selection

Accept `-e native|codex|claude` with a required value, or an equivalent explicit natural-language selection.
The flag is a standalone `-e` token among the invocation's trailing flags, outside quoted or code text. Any other `-e` is request text.
Reject a flag with a missing or unknown value, or two flags with different values, before writes or executor launches.
Reject same-vendor CLI nesting; the registry below admits only cross-vendor external routes. There is no `--executor` alias.

Omission retains the prior selection only within the active run; otherwise use `native`.
Keep the selected engine for subsequent units, batches, and corrective relaunches unless the user explicitly changes it.
Selection changes neither the consumer's authorization nor its delegation eligibility. Review `-x` remains a read-only cross-check (`./probe-cross-check.md`).

## Write-mode engine registry

- **`native`**: Claude Code's native subagents on Claude, Codex multi-agent on Codex, and Antigravity's native subagents on Antigravity. The coordinator launches the named `executor` adapter and supplies its effective root under `./executor-contract.md` § *Execution boundaries*. On Codex, call `spawn_agent` with `agent_type` set to `executor` and `fork_turns` set to `"none"`, so the executor starts without parent history. The adapter loads its installed copy of that contract.

  **Adapter defaults.** Claude's adapter is `agents/executor.md` under the install root (`./reviewer-session.md` § *Adapter defaults*), launched as `agents-kit:executor` from the plugin; Codex installs `~/.codex/agents/executor.toml`; Antigravity installs `~/.gemini/config/agents/executor.md`. The Claude and Codex definitions inherit parent permissions; the Codex definition omits sandbox, approval, and network overrides. The Antigravity definition declares `tools` (`read_file`, `write_file`, `edit_file`, `run_command`, `search_web`), because omitting `tools` withholds file-write and shell tools. It omits `commandExecutionPolicy`, leaving parent command-approval rules in effect. Managed security policy remains authoritative. Each carries its own model pin (plus effort on Claude and Codex). Where a pin does not resolve, or the coordinator is below it, retune a `setup.ts` install's definition and remove its sibling `.agents-kit-executor` marker, or the next `setup.ts` run restores the kit copy. A plugin install cannot be retuned durably (`./reviewer-session.md` § *Adapter defaults*); take **Degradation** below.

  **Degradation.** If the adapter, its model, or native subagent support is unavailable, report the failure and take the coordinator-owned fallback in `./executor-contract.md` § *Verification and fallback*, the same on every host. Adapter availability never changes placement or scope.

- **`codex`**: a Claude Code coordinator launches Codex CLI under § *External launches and recovery*.
- **`claude`**: a Codex coordinator launches Claude CLI under that same section.

## Independent tester route

Use the selected engine for tester passes and executor corrections; selecting testing adds no engine switch.
Native Claude Code launches `tester` (`agents-kit:tester` in the plugin) from `agents/tester.md`.
Native Codex launches `agent_type: tester` with `fork_turns: "none"` from its installed `agents/tester.toml`.
Native Antigravity launches `tester` from `~/.gemini/config/agents/tester.md`, sourced from `antigravity/agents/tester.md`.
Require a fresh context on each host; native availability does not prove that control succeeded.
Adapters load `./tester-contract.md` and preserve inherited restrictions. Use their own model settings, not a competing effort-selection policy.
An unavailable tester, model, or fresh-context control takes `./tester-contract.md` § *Coordinator intake*, not executor inline fallback.
The two external routes use § *External launches and recovery* with the tester packet and tester intake.

## External launches and recovery

Prepare, launch, and collect through `./executor-engines-cross-vendor.md` § *Prepare and collect*.

Report an unavailable selected CLI, unsupported launch, or failed process. Executor recovery uses the consumer's fallback without silently switching vendors; tester recovery retains the pending independent pass under `./tester-contract.md` § *Coordinator intake*.
An inline fallback for an explicitly selected external engine runs on the host's own vendor, so ask the user before taking it (`../../CORE_RULES.md` § *Ask Before Assuming*).
An announced inline fallback requires the existing authorization and live policy to permit it. It cannot bypass a denial's governing restriction.
Use the selected engine again when delegated recovery relaunches the unit.

In the consumer's execution record, name explicit selections, external launches, and every announced fallback; only native selected by default may remain implicit.
Record the receipt's model, effort, and policy with their provenance, its `helperExitCode`, and a short diagnostic summary. Process success does not accept the unit.
The receipt's model and effort are the requested values, not proof of what the CLI applied.
