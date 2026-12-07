import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { run } from "../../../scripts/heavy-run.ts";

const [mode, label, receipt, ...command] = process.argv.slice(2);
const stateFile = join(homedir(), ".local/state/agents-kit/heavy-runs/state.json");
const state = () => JSON.parse(readFileSync(stateFile, "utf8"));
let tick = 0;
let idle = 0;
let busy = 0;
const start = (existsSync(stateFile) && state().lastStart) || { wall: Date.now(), mono: Number(process.hrtime.bigint() / 1_000_000n) };
const timing = {
  now: () => ({ wall: start.wall + 5000 * tick, mono: start.mono + 5000 * tick }),
  counters: () => [{ model: "fixture", times: { user: busy, idle, nice: 0, sys: 0, irq: 0 } }],
  wait: async () => {
    await delay(25);
    tick++;
    if (mode === "overlap" && tick > 2) idle += 100;
    else busy += 100;
    if (mode === "overlap" && tick > 6) throw new Error("missed first eligible reservation");
  }
};
process.exitCode = await run({ label, receipt, argv: command }, { timing });
