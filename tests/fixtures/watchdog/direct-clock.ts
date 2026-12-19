import { publishJson } from "./clock.ts";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import timers from "node:timers/promises";

const file = (name: string) => join(homedir(), name);
const delay = timers.setTimeout;
const realTime = Date.now;
async function wait(name: string, signal?: AbortSignal) {
  const deadline = realTime() + 15_000;
  while (!existsSync(file(name))) {
    if (realTime() >= deadline) throw new Error("timed out awaiting " + name);
    await delay(5, undefined, { signal });
  }
}

if (process.argv[2] === "run") {
  timers.setTimeout = async (ms, value, options) => {
    if (ms !== 5000) return delay(ms, value, options);
    writeFileSync(file("waiting"), "");
    await wait("release", options?.signal);
    return delay(10, value, options);
  };
  syncBuiltinESMExports();
}

if (process.argv[1]?.endsWith("/direct-run.ts")) {
  const wall = Date.now();
  const mono = process.hrtime.bigint();
  let elapsed = 0;
  Date.now = () => wall + elapsed;
  process.hrtime.bigint = () => mono + BigInt(elapsed) * 1_000_000n;
  const snapshot = (name: string) => {
    const dir = file(".local/state/agents-kit/watchdog");
    const files = existsSync(dir) ? readdirSync(dir).filter(path => path.endsWith(".json")) : [];
    publishJson(file(name), files.map(path => JSON.parse(readFileSync(join(dir, path), "utf8"))));
  };
  timers.setTimeout = async (ms, value, options) => {
    if (options?.ref !== false) return delay(ms, value, options);
    if (process.env.LOSS && !elapsed) {
      elapsed += 300_000;
      return value;
    }
    if (elapsed === 0) await wait("waiting", options.signal);
    if (elapsed === 360_000) {
      snapshot("release");
      await wait("899000", options.signal);
    }
    if (elapsed === 1_260_000) {
      snapshot("queued");
      await wait("e2e", options.signal);
    }
    if (elapsed === 1_559_000) writeFileSync(file("e2e.log"), "more progress");
    if (elapsed === 1_859_000) snapshot("before");
    if (elapsed === 1_860_000) {
      snapshot("direct");
      return delay(1000, value, options);
    }
    elapsed += ms;
    return value;
  };
  syncBuiltinESMExports();
}
