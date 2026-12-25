import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import timers from "node:timers/promises";
import type { SilenceEvent } from "../../../scripts/watchdog-events.ts";

if (process.argv[2] === "--runner") {
  const home = homedir();
  const notice = join(home, ".local/state/agents-kit/watchdog", process.argv[3] + ".json");
  const notices: SilenceEvent[] = [];
  const wall = Date.now();
  const mono = process.hrtime.bigint();
  const delay = timers.setTimeout;
  let elapsed = 0;
  Date.now = () => wall + elapsed;
  process.hrtime.bigint = () => mono + BigInt(elapsed) * 1_000_000n;
  timers.setTimeout = async (ms, value, options) => {
    if (options?.ref !== false) return delay(ms, value, options);
    if (existsSync(notice)) {
      const event = JSON.parse(readFileSync(notice, "utf8"));
      if (event.at !== notices.at(-1)?.at) notices.push(event);
    }
    if (elapsed > 0 && elapsed <= 800_000 && elapsed % 200_000 === 0) {
      appendFileSync(join(home, `step-${elapsed / 200_000 % 2}.log`), "progress\n");
    }
    if (elapsed === 1_101_000) {
      writeFileSync(join(home, "observing"), JSON.stringify(notices));
      renameSync(join(home, "observing"), join(home, "observed"));
      return delay(1000, value, options);
    }
    elapsed += ms;
    return value;
  };
  syncBuiltinESMExports();
}
