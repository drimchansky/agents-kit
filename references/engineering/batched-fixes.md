# Batched Finding Fixes

## Batched finding fixes

For `fix-findings`, select affected checks under `./boundary-scope.md` § *Reference and delta*, § *Per check class* and § *Widening*. Use `skills/fix-findings/SKILL.md` § *Integrated health boundary* for cadence and recovery.

Both failure isolations require a green control (`../workflow/execution-recovery.md` § *Evidence lifecycle*). For health, establish it with the failed command at baseline. For a final outcome, include the finding's change set and dependency closure in the control. Replay the full outcome tier, including per-unit checks (`../workflow/fix-findings-recovery.md` § *Dependency-safe recovery*).
