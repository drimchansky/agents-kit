import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { run } from "../../../scripts/heavy-run.ts";

const [full, releaseHolder, refilled, releaseThird, ...command] = process.argv.slice(2);
const stateFile = join(homedir(), ".local/state/agents-kit/heavy-runs/state.json");
const readState = () => JSON.parse(readFileSync(stateFile, "utf8"));
const base = readState().lastStart;
const pending = new Map<string, () => void>();
const queued = new Set<string>();
const lapse = AbortSignal.timeout(600000);
const pause = () => delay(10, undefined, { signal: lapse });
let tick = 0;
const timing = (label: string) => ({
  now: () => ({ wall: base.wall + 5000 * tick, mono: base.mono + 5000 * tick }),
  counters: () => [{ model: "fixture", times: { user: 0, idle: 100 * tick, nice: 0, sys: 0, irq: 0 } }],
  wait: () => new Promise<void>(resolve => pending.set(label, resolve))
});
const record = (label: string) => readState().active.find((run: { label: string }) => run.label === label);
const queue = async (label: string, argv: string[]) => {
  queued.add(label);
  const done = run({ label, receipt: join(dirname(full), label + ".json"), argv }, { timing: timing(label), barrier: async stage => {
    if (stage === "ready") queued.delete(label);
  } }).finally(() => queued.delete(label));
  while (!pending.has(label) && queued.has(label)) await pause();
  return { done };
};
const step = async () => {
  while (![...queued].every(label => pending.has(label))) await pause();
  tick++;
  const due = [...pending.values()];
  pending.clear();
  for (const resolve of due) resolve();
  while (![...queued].every(label => pending.has(label))) await pause();
};
const third = await queue("third", command);
const fourth = await queue("fourth", [process.execPath, "-e", ""]);
for (let steps = 0; steps < 6; steps++) await step();
writeFileSync(full, readFileSync(stateFile));
writeFileSync(releaseHolder, "");
while (queued.has("third")) await step();
while (!record("third")?.startedAt) await pause();
for (let steps = 0; steps < 6; steps++) await step();
writeFileSync(refilled, readFileSync(stateFile));
writeFileSync(releaseThird, "");
while (queued.has("fourth")) await step();
process.stdout.write(JSON.stringify(await Promise.all([third.done, fourth.done])));
