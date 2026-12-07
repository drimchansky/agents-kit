import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { run } from "../../../scripts/heavy-run.ts";

const [held] = process.argv.slice(2);
const stateFile = join(homedir(), ".local/state/agents-kit/heavy-runs/state.json");
const base = JSON.parse(readFileSync(stateFile, "utf8")).lastStart;
const pending = new Map<string, () => void>();
let tick = 0;
const timing = (label: string) => ({
  now: () => ({ wall: base.wall + 5000 * tick, mono: base.mono + 5000 * tick }),
  counters: () => [{ model: "fixture", times: { user: 0, idle: 100 * tick, nice: 0, sys: 0, irq: 0 } }],
  wait: () => new Promise<void>(resolve => pending.set(label, resolve))
});
const queue = (label: string, options?: Parameters<typeof run>[1]) =>
  run({ label, receipt: join(dirname(held), label + ".json"), argv: [process.execPath, "-e", ""] }, { ...options, timing: timing(label) });
const withdrawn = queue("withdrawn", { barrier: async stage => {
  if (stage === "ready") throw new Error("withdrawn before registration");
} });
const reserved = queue("held", { barrier: async stage => {
  if (stage !== "ready") return;
  const from = tick;
  while (tick < from + 4) await delay(10);
  writeFileSync(held, readFileSync(stateFile));
} });
const waiter = queue("waiter");
let settled = false;
const codes = Promise.all([withdrawn, reserved, waiter]).finally(() => { settled = true; });
while (!settled) {
  await delay(25);
  if (!pending.has("withdrawn")) await withdrawn;
  if (++tick > 400) throw new Error("admissions did not settle");
  const due = [...pending.values()];
  pending.clear();
  for (const resolve of due) resolve();
}
process.stdout.write(JSON.stringify(await codes));
