import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { run } from "../../../scripts/heavy-run.ts";
const store = join(homedir(), ".local/state/agents-kit/heavy-runs");
const lock = join(store, "lock");
const [mode, ...args] = process.argv.slice(2);
if (mode === "contend") {
  const [caller, trigger, restored] = args;
  const name = `claim-${process.pid}-held.json`;
  for (;;) {
    const staged = readdirSync(store).find(entry => entry.startsWith(`lock.new-${caller}-`));
    try {
      if (staged !== undefined) {
        renameSync(join(store, staged, "owner.json"), join(store, staged, name));
        break;
      }
    } catch {}
    await delay(5);
  }
  const aside = join(homedir(), "planted-aside");
  renameSync(lock, aside);
  rmSync(aside, { recursive: true, force: true });
  while (!existsSync(trigger)) await delay(25);
  const claim = join(lock, name);
  const found = { entries: readdirSync(lock), pid: JSON.parse(readFileSync(claim, "utf8")).pid };
  renameSync(claim, join(lock, "owner.json"));
  writeFileSync(restored, JSON.stringify(found));
} else {
  const [receipt, pids, trigger, restored, ...command] = args;
  process.exitCode = await run({ label: "claimed release", receipt, argv: command }, { barrier: async (stage, runner) => {
    if (stage !== "ready") return;
    const planted = join(homedir(), "planted-lock");
    mkdirSync(planted);
    writeFileSync(join(planted, "owner.json"), JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: "held" }));
    renameSync(planted, lock);
    const contender = spawn(process.execPath, [fileURLToPath(import.meta.url), "contend", String(process.pid), trigger, restored], { stdio: "ignore" });
    writeFileSync(pids, JSON.stringify({ runner, contender: contender.pid }));
  } });
}
