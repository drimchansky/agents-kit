# Write-Mode Routing and the Engine Registry

Resolve the write executor, its authorization, and its launch route before writing or launching work.

## The registry and its authorization

**The registry.** Three consumers launch write-mode executors: **`implement-task`**, **`implement`**, and **`fix-findings`**. Each one's unit, packet, fallback, and merge order are its binding in `./executor-coordinator.md` § *Bindings*. Its edit surface is its entry in `./executor-contract.md` § *Consumers*. Each consumer places every unit inline or delegated under `./write-mode-posture.md`. Each consumer's `SKILL.md` authorization provisions name executor delegation among its sanctioned writes. Selected engineering testing follows `./tester-contract.md` § *Coordinator selection*. Name executor delegation and any selected tester delegation in the proposal (`./user-facing-messages.md` § *Blocks* → **The proposal line**).

**Standing authorization.** A user invoking a registered consumer by command authorizes executor delegation and requests coordinator-selected tester passes. Consumers that accept a confirmed proposal grant executor delegation when the proposal names it. A confirmed proposal grants tester delegation only when it names those passes. These routes satisfy an instruction permitting agents when the user asks. Without authorization, ask before delegating or keep the unit inline. A live instruction, sandbox, or permission setting that forbids spawning keeps it inline under `./write-mode-posture.md`.

## Selection

Accept `-e` with one to three words, in any order, or an equivalent explicit natural-language selection:

- **Engine:** `native`, `codex`, or `claude`.
- **Effort:** `low`, `medium`, `high`, `xhigh`, or `max`, on both vendors. Codex's `none`, `minimal`, `ultra`, and `persistent` are effort words too, and **Refusals** below always refuses them.
- **Model:** any other word, placed under **Model placement** below.

The flag is a standalone `-e` token among the invocation's trailing flags, outside quoted, code, or pasted text. Its value runs to the next flag or the end of the invocation. Any other `-e` is request text.
Reject same-vendor CLI nesting; the registry below admits only cross-vendor external routes. There is no `--executor` alias.

**Model placement.** Place a model word with a vendor from what the kit already holds. Keep no model table of its own.

1. A word matching an installed executor adapter's pin places with that adapter's vendor. A word matches a pin when it equals the pin with or without its bracketed suffix, or is one hyphen-separated part of it, such as `astra` in `gpt-<version>-astra`. When both vendors' pins match, the engine word's vendor applies.
2. Otherwise, a `claude-` prefix places with Claude and a `gpt-` prefix with Codex.
3. Otherwise, a model the host's subagent launch offers places with the host's vendor. On Claude Code these are the aliases the Agent tool's `model` parameter lists, such as `sonnet`; Codex lists its models through `list_agent_models`. A short word must match exactly one listed model.

Without an engine word, a model of the host's vendor selects `native`, and a model of the other vendor selects that vendor's external engine. After `codex` or `claude`, a model no rule places goes to that CLI as written, and the CLI judges it.
A model word matching a pin resolves to the pin as the adapter writes it, an alias included, and every external launch of the run carries that value.

**Refusals.** Refuse these selections before any write or executor launch. Name the accepted values for the refused part: the engines the host can route to, the efforts the route can apply, or the models the route can launch.

- No value, more than three words, two words of one kind, or two `-e` flags with different values.
- An effort other than the five above, such as `ultra` or `persistent`.
- A model no rule places, without a `codex` or `claude` engine word.
- An unplaced word after `codex` or `claude` that names an existing path, PR, or task folder.
- A model the external launcher refuses as unresolved, such as `default` (`../scripts/executor-run.md` § *Request*).
- A model placed with a vendor other than the engine word's, where `native` names the host's vendor.
- An engine the registry gives the host no route to, whether named or implied by the vendor a model places with.
- A word matching both vendors' pins without an engine word, or no pin and more than one listed model, naming the candidates the route can launch.
- A model or effort the selected native route cannot apply (§ *Write-mode engine registry* → **Launch overrides**).

An effort word alone keeps the run's engine and model: an earlier selection's, or else `native` with the adapter's pinned model.
Apply a named model and effort to every executor and tester launch of the run. A native launch takes them through § *Write-mode engine registry* → **Launch overrides**. An external launch takes them in the request's `model` (`./executor-engines-cross-vendor.md` § *Prepare and collect*).

Omission retains the prior selection only within the active run; otherwise use `native` with each adapter's pinned model and effort.
A later selection within the run replaces only the parts it names. When it changes the engine's vendor, a model from the old vendor reverts to the new adapter's pin, and the effort carries over. Onto a Codex or Antigravity native route, which apply only the adapter's own effort, an effort the new selection does not name reverts to the adapter's setting instead.
Keep the selection for subsequent units, batches, and corrective relaunches unless the user explicitly changes it.
Selection changes no consumer authorization. An explicit `codex` or `claude` engine, or a named model or effort, is a delegate signal under `./write-mode-posture.md`. Review `-x` remains a read-only cross-check (`./probe-cross-check.md`).

## Write-mode engine registry

- **`native`**: Claude Code's native subagents on Claude, Codex multi-agent on Codex, and Antigravity's native subagents on Antigravity. The coordinator launches the named `executor` adapter and supplies its effective root under `./executor-contract.md` § *Execution boundaries*. On Codex, call `spawn_agent` with `agent_type` set to `executor` and `fork_turns` set to `"none"`, so the executor starts without parent history. The adapter loads its installed copy of that contract.

  **Adapter defaults.** Claude's adapter is `agents/executor.md` under the install root (`./reviewer-session.md` § *Adapter defaults*), launched as `agents-kit:executor` from the plugin; Codex installs `~/.codex/agents/executor.toml`; Antigravity installs `~/.gemini/config/agents/executor.md`. The Claude and Codex definitions inherit parent permissions; the Codex definition omits sandbox, approval, and network overrides. The Antigravity definition declares `tools` (`read_file`, `write_file`, `edit_file`, `run_command`, `search_web`), because omitting `tools` withholds file-write and shell tools. It omits `commandExecutionPolicy`, leaving parent command-approval rules in effect. Managed security policy remains authoritative. Each carries its own model pin (plus effort on Claude and Codex). Where a pin does not resolve, or the coordinator is below it, retune a `setup.ts` install's definition and remove its sibling `.agents-kit-executor` marker, or the next `setup.ts` run restores the kit copy. A plugin install cannot be retuned durably (`./reviewer-session.md` § *Adapter defaults*); take **Degradation** below.

  **Launch overrides.** On Claude Code, pass a selected model in the Agent tool's `model` and a selected effort in its `effort`; each replaces the definition's value. `CLAUDE_CODE_EFFORT_LEVEL` outranks that `effort`, and `maxEffortLevel` caps it. Refuse a named effort that a set variable contradicts. The Agent tool takes only the aliases its `model` parameter lists. Omit `model` when the word matches the definition's pin, so the pin applies as written. Codex and Antigravity native launches cannot apply either override. Antigravity's adapter inherits the session model and has no effort key. On Codex's native route, a model or effort that differs from the launched role's pin is refused; Antigravity's native route refuses every model and effort word. On Claude Code, a model that is neither one of those aliases nor a match for the pin is refused. Before a native launch under a named model or effort, search for a workspace `executor` or `tester` definition as `./verifier-session.md` § *Native launch* searches for `verifier`, and on Codex for a project `agents.<role>.config_file`. Refuse the selection on a match.

  **Degradation.** If the adapter, its model, or native subagent support is unavailable, report the failure and take the coordinator-owned fallback in `./executor-contract.md` § *Verification and fallback*, the same on every host. A fallback that replaces what the selection chose first takes the ask in § *External launches and recovery*. Adapter availability never changes the unit's root or scope.

- **`codex`**: a Claude Code coordinator launches Codex CLI under § *External launches and recovery*.
- **`claude`**: a Codex coordinator launches Claude CLI under that same section.

## Independent tester route

Use the selected engine for tester passes and executor corrections; selecting testing adds no engine switch.
Native Claude Code launches `tester` (`agents-kit:tester` in the plugin) from `agents/tester.md`.
Native Codex launches `agent_type: tester` with `fork_turns: "none"` from its installed `agents/tester.toml`.
Native Antigravity launches `tester` from `~/.gemini/config/agents/tester.md`, sourced from `antigravity/agents/tester.md`.
Require a fresh context on each host; native availability does not prove that control succeeded.
Adapters load `./tester-contract.md` and preserve inherited restrictions. Apply the model and effort the selection names, as § *Selection* applies them to executors. A part the selection leaves unnamed keeps the tester adapter's own setting.
An unavailable tester, model, or fresh-context control takes `./tester-contract.md` § *Coordinator intake*, not executor inline fallback.
The two external routes use § *External launches and recovery* with the tester packet and tester intake.

## External launches and recovery

Prepare, launch, and collect through `./executor-engines-cross-vendor.md` § *Prepare and collect*.

Report an unavailable selected CLI, unsupported launch, or failed process. Executor recovery uses the consumer's fallback without silently switching vendors; tester recovery retains the pending independent pass under `./tester-contract.md` § *Coordinator intake*.
Ask the user before an inline fallback that replaces what the selection chose: an external engine, whether named or implied by a model word, or a model or effort the selection names. That fallback runs on the host's own vendor and model, so report the failure or refusal first (`../../CORE_RULES.md` § *Ask Before Assuming*).
An announced inline fallback requires the existing authorization and live policy to permit it. It cannot bypass a denial's governing restriction.
Use the selected engine again when delegated recovery relaunches the unit.

In the consumer's execution record, name explicit selections, external launches, and every announced fallback.
When the selection names a model or effort, record the model and effort of every executor and tester launch, native ones included. Mark each value's source: the selection, the user's answer, or the adapter pin.
Record the receipt's model, effort, and policy with their provenance, its `helperExitCode`, and a short diagnostic summary. Process success does not accept the unit.
Every recorded model and effort is a requested value, not proof of what ran.
