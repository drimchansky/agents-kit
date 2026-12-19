import { existsSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import timers from "node:timers/promises";

const gate = process.env.WATCHDOG_GATE;
const wall = Date.now();
const mono = process.hrtime.bigint();
const delay = timers.setTimeout;
let elapsed = 0;
Date.now = () => wall + elapsed;
process.hrtime.bigint = () => mono + BigInt(elapsed) * 1_000_000n;
timers.setTimeout = async (ms, value, options) => {
  if (options?.ref !== false) return delay(ms, value, options);
  if (elapsed === 300_000 || elapsed === 600_000) {
    writeFileSync(gate + "." + elapsed, "");
    while (elapsed === 600_000 || !existsSync(gate + ".resume")) await delay(5, undefined, options);
  }
  elapsed += ms;
  return value;
};
syncBuiltinESMExports();
