# Write-Mode Posture: Delegation by Judgment

The one posture for the write-mode consumers registered in `./executor-routing.md` § *The registry and its authorization*. No consumer states a posture, a packet-cost prior, or a cadence of its own.

Before each unit, decide whether the coordinator does it inline or delegates it under `./executor-contract.md`'s packet and `./executor-coordinator.md`'s gates. Weigh the named signals below; use no score or automatic trigger. Reassess when new evidence changes a signal.

- **Delegate** when units are independent and run at the same time, the user's `-e` selection names `codex`, `claude`, a model, or an effort, or the unit would flood the coordinator's context.
- **Work inline** when the coordinator already holds the unit's context, the unit is small, or its shape is discovered by doing it. That covers a next action that depends on the last one's output and expected mid-unit user interaction.

Any delegate signal outweighs the inline signals, so a selection naming an external engine, a model, or an effort delegates every unit.

Keep the unit inline when delegation is unavailable: the selected engine's adapter, CLI, model, or launch support is missing, or a live sandbox, permission setting, or standing session instruction forbids it. Report what blocked it. When the inline unit would replace what the selection chose, first take the ask in `./executor-routing.md` § *External launches and recovery*. Never weaken or bypass a live security or permission boundary to delegate. Apply selection, standing authorization, and fallback under `./executor-routing.md`.

Launch one unit unless `./executor-coordinator.md` § *Segment launches* and the consumer's binding authorize a segment. Before launch, complete every `./executor-contract.md` § *Launch packet* item, closing gaps by reading, searching, or asking.

Record each unit's placement and its concrete basis in the consumer's execution record. Announce each inline unit in chat as it starts. A selected tester pass launches under `./tester-contract.md` § *Coordinator selection* whatever the unit's placement.
