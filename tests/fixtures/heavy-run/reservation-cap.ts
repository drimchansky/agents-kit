import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { formatStatus, identity, now, replaceJson, retainTerminal, run } from "../../../scripts/heavy-run.ts";

const [mode, ...hold] = process.argv.slice(2);
const stateFile = join(homedir(), ".local/state/agents-kit/heavy-runs/state.json");
const readState = () => JSON.parse(readFileSync(stateFile, "utf8"));
const base = existsSync(stateFile) ? readState().lastStart : now();
const pending = new Map<string, () => void>();
const queued = new Set<string>();
const lapse = AbortSignal.timeout(600000);
const pause = () => delay(10, undefined, { signal: lapse });
let tick = 0;
let peak = 0;
const time = () => ({ wall: base.wall + 5000 * tick, mono: base.mono + 5000 * tick });
const queue = (label: string, argv: string[], permit?: Promise<void>) => {
  queued.add(label);
  return run({ label, receipt: join(homedir(), label + ".json"), argv }, {
    timing: {
      now: time,
      counters: () => [{ model: "fixture", times: { user: 0, idle: 100 * tick, nice: 0, sys: 0, irq: 0 } }],
      wait: () => new Promise<void>(resolve => pending.set(label, resolve))
    },
    barrier: async stage => {
      if (stage !== "ready") return;
      queued.delete(label);
      await permit;
    }
  }).finally(() => queued.delete(label));
};
const parked = async () => {
  while (![...queued].every(label => pending.has(label))) await pause();
  peak = Math.max(peak, readState().active.filter((run: { reservedAt: number | null }) => run.reservedAt !== null).length);
};
const step = async () => {
  await parked();
  tick++;
  const due = [...pending.values()];
  pending.clear();
  for (const resolve of due) resolve();
  await parked();
};
const phases = () => formatStatus({ state: readState(), cleared: [], snapshotTime: time() }, "unmeasured", null).active.map(run => [run.ordinal, run.phase]);
const confirmed = async (ordinal: number) => {
  while (!readState().active.find((run: { ordinal: number }) => run.ordinal === ordinal)?.startedAt) await pause();
};
const settle = async () => {
  while (time().mono < readState().lastStart.mono + 20000) await step();
  return phases();
};

if (mode === "simultaneous") {
  const release = (label: string) => join(homedir(), "release-" + label);
  const codes = ["a", "b", "c", "d"].map(label => queue(label, [...hold, release(label)]));
  await parked();
  const labels = new Map<number, string>(readState().active.map((run: { ordinal: number; label: string }) => [run.ordinal, run.label]));
  const end = async (...ordinals: number[]) => {
    for (const ordinal of ordinals) writeFileSync(release(labels.get(ordinal)!), "");
    while (readState().active.some((run: { ordinal: number }) => ordinals.includes(run.ordinal))) await pause();
  };
  await confirmed(1);
  while (queued.has(labels.get(2)!)) await step();
  await confirmed(2);
  const full = await settle();
  await end(1);
  await step();
  const third = queued.has(labels.get(3)!) ? "queued" : "admitted";
  if (third === "admitted") await confirmed(3);
  const refilled = await settle();
  await end(2, 3);
  await step();
  const fourth = queued.has(labels.get(4)!) ? "queued" : "admitted";
  await end(4);
  process.stdout.write(JSON.stringify({ peak, full, third, refilled, fourth, codes: await Promise.all(codes) }));
} else if (mode === "stored" && hold.length) {
  const seeded = readState();
  for (const run of seeded.active) if (!run.command) run.caller = identity(process.pid);
  replaceJson(stateFile, seeded);
  const end = (ordinal: number) => {
    const state = readState();
    const run = state.active.find((run: { ordinal: number }) => run.ordinal === ordinal);
    run.result ??= { launch: "started", code: 0, signal: null, reason: null };
    state.active.splice(state.active.indexOf(run), 1);
    retainTerminal(state, run, "finished", time().wall);
    replaceJson(stateFile, state);
  };
  let permit = () => {};
  const code = queue("waiter", hold, new Promise<void>(resolve => permit = resolve));
  const three = await settle();
  end(1);
  for (let steps = 0; steps < 4; steps++) await step();
  const two = phases();
  end(2);
  await step();
  const waiter = queued.has("waiter") ? "queued" : "admitted";
  while (queued.has("waiter")) await step();
  const later = queue("later", hold);
  await parked();
  end(3);
  for (let steps = 0; steps < 4; steps++) await step();
  const unstarted = phases();
  permit();
  while (queued.has("later")) await step();
  process.stdout.write(JSON.stringify({ three, two, waiter, unstarted, codes: await Promise.all([code, later]) }));
}
