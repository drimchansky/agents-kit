import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { run } from "../../../scripts/heavy-run.ts";

const [held] = process.argv.slice(2);
const stateFile = join(homedir(), ".local/state/agents-kit/heavy-runs/state.json");
const base = JSON.parse(readFileSync(stateFile, "utf8")).lastStart;
const pending = new Map<string, () => void>();
const live = new Set<string>();
let tick = 0;
const park = (label: string) => new Promise<void>(resolve => pending.set(label, resolve));
const timing = (label: string) => ({
  now: () => ({ wall: base.wall + 5000 * tick, mono: base.mono + 5000 * tick }),
  counters: () => [{ model: "fixture", times: { user: 0, idle: 100 * tick, nice: 0, sys: 0, irq: 0 } }],
  wait: () => park(label)
});
const queue = (label: string, options?: Parameters<typeof run>[1]) => {
  live.add(label);
  return run({ label, receipt: join(dirname(held), label + ".json"), argv: [process.execPath, "-e", ""] }, { ...options, timing: timing(label) })
    .finally(() => live.delete(label));
};
const lapse = AbortSignal.timeout(600000);
const arrived = async (label: string) => {
  while (!JSON.parse(readFileSync(stateFile, "utf8")).active.some((run: { label: string }) => run.label === label)) {
    if (!live.has(label)) throw new Error(label + " ended before it joined the queue");
    await delay(5, undefined, { signal: lapse });
  }
};
const withdrawn = queue("withdrawn", { barrier: async stage => {
  if (stage === "ready") throw new Error("withdrawn before registration");
} });
await arrived("withdrawn");
const reserved = queue("held", { barrier: async stage => {
  if (stage !== "ready") return;
  const from = tick;
  while (tick < from + 4) await park("held");
  writeFileSync(held, readFileSync(stateFile));
} });
await arrived("held");
const waiter = queue("waiter");
let settled = false;
const codes = Promise.all([withdrawn, reserved, waiter]).finally(() => { settled = true; });
while (!settled) {
  await delay(10, undefined, { signal: lapse });
  if (!live.size || ![...live].every(label => pending.has(label))) continue;
  if (++tick > 100) throw new Error("admissions did not settle");
  const due = [...pending.values()];
  pending.clear();
  for (const resolve of due) resolve();
}
process.stdout.write(JSON.stringify(await codes));
