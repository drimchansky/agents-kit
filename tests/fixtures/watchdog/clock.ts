import { existsSync, readFileSync, renameSync, statSync, writeFileSync, writeSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import timers from "node:timers/promises";

export function publishJson(path: string, value: unknown) {
  const pending = path + ".tmp";
  writeFileSync(pending, JSON.stringify(value));
  renameSync(pending, path);
}

if (process.argv[2] === "--runner") {
  const home = homedir();
  const event = join(home, ".local/state/agents-kit/watchdog", process.argv[3] + ".json");
  const owner = join(home, ".local/state/agents-kit/heavy-runs/lock/owner.json");
  const wall = Date.now();
  const mono = process.hrtime.bigint();
  const delay = timers.setTimeout;
  const warmup = process.env.WATCHDOG_LONG_PROGRESS ? 500_000 : 0;
  let elapsed = -warmup;
  Date.now = () => wall + warmup + elapsed;
  process.hrtime.bigint = () => mono + BigInt(warmup + elapsed) * 1_000_000n;
  timers.setTimeout = async (ms, value, options) => {
    if (options?.ref !== false) return delay(ms, value, options);
    if (warmup && elapsed <= 0 && elapsed % 200_000 === 0) writeSync(1, "progress\n");
    if (elapsed === 0 && process.env.WATCHDOG_HELD === "yes") {
      const record = JSON.parse(readFileSync(owner, "utf8"));
      if (record.token === "held") publishJson(owner, { ...record, at: new Date(wall + 900_000) });
    }
    if (elapsed === 298_000) {
      writeFileSync(join(home, "write"), "");
      while (!existsSync(join(home, "written"))) await delay(5, undefined, options);
    }
    if (elapsed === 598_000 || elapsed === 599_000 || elapsed === 899_000) {
      const snapshot = existsSync(event) ? { mode: statSync(event).mode & 0o777, event: JSON.parse(readFileSync(event, "utf8")) } : null;
      publishJson(join(home, String(elapsed)), snapshot);
      if (elapsed === 599_000) {
        while (!existsSync(join(home, "child"))) await delay(5, undefined, options);
      }
    }
    if (elapsed >= 899_000) return delay(1000, value, options);
    elapsed += ms;
    return value;
  };
  syncBuiltinESMExports();
}
