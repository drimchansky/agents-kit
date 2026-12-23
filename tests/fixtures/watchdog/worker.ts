import { releaseStateLock } from "../heavy-run/lock.ts";
import { ownerGone } from "../process.ts";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const home = homedir();
const deadline = process.argv[2] === "nested" ? Infinity : Date.now() + 10_000;
async function waitFor(name: string) {
  while (!existsSync(join(home, name))) {
    if (Date.now() >= deadline) throw new Error("watchdog fixture timed out awaiting " + name);
    if (ownerGone()) throw new Error("watchdog fixture lost its test process awaiting " + name);
    await delay(5);
  }
}
try {
  await waitFor("write");
  if (process.argv[2] === "delivery") await waitFor("stall");
  writeSync(1, "private output\n");
  writeSync(2, "private error\n");
  writeFileSync(join(home, "written"), "");
  await waitFor("599000");
  if (process.argv[2] === "delivery") await waitFor("first");
  const child = spawn("/bin/cat", [], { stdio: ["pipe", "ignore", "ignore"] });
  try {
    writeFileSync(join(home, "child"), "");
    await waitFor("899000");
    if (process.argv[2] === "nested" || process.argv[2] === "delivery") await waitFor("next");
  } finally {
    child.stdin.end();
  }
} finally {
  if (process.argv[2] === "held") {
    const queue = join(home, ".local/state/agents-kit/heavy-runs");
    const state = readFileSync(join(queue, "state.json"), "utf8");
    writeFileSync(join(home, "held.json"), state);
    releaseStateLock(join(queue, "lock"));
  }
}
process.exitCode = 3;
