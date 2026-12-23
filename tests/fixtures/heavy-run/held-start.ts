import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { run } from "../../../scripts/heavy-run.ts";
import { releaseStateLock } from "./lock.ts";
const [receipt, ...command] = process.argv.slice(2);
const lock = join(homedir(), ".local/state/agents-kit/heavy-runs/lock");
process.exitCode = await run({ label: "held start", receipt, argv: command }, { barrier: async stage => {
  if (stage !== "registered") return;
  mkdirSync(lock);
  writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: "held" }));
  setTimeout(() => releaseStateLock(lock), 600000).unref();
} });
