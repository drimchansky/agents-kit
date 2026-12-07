import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { run, reconciledSnapshot } from "../../../scripts/heavy-run.ts";
const [mode, receipt, marker] = process.argv.slice(2);
const lock = join(homedir(), ".local/state/agents-kit/heavy-runs/lock");
if (mode === "read") {
  console.log(JSON.stringify(reconciledSnapshot()));
} else {
  process.exitCode = await run({ label: "registration", receipt, argv: [process.execPath, "-e",
    "require('node:fs').appendFileSync(process.argv[1], 'x')", marker] }, { barrier: async (point, pid) => {
    if (point !== "ready") return;
    if (mode === "identity") {
      process.kill(pid, "SIGKILL");
      await new Promise(resolve => setTimeout(resolve, 50));
    } else if (mode === "held") {
      const staged = join(homedir(), "held-lock");
      mkdirSync(staged);
      writeFileSync(join(staged, "owner.json"), JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: "held" }));
      renameSync(staged, lock);
      setTimeout(() => rmSync(lock, { recursive: true, force: true }), 2500);
    } else {
      writeFileSync(lock, "");
    }
  } });
  if (mode === "store") rmSync(lock);
}
