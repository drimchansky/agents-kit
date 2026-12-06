import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { run, reconciledSnapshot } from "../../../scripts/heavy-run.ts";
const [mode, receipt, marker] = process.argv.slice(2);
const lock = join(homedir(), ".local/state/agents-kit/heavy-runs/lock");
if (mode === "read") {
  console.log(JSON.stringify(reconciledSnapshot()));
} else {
  process.exitCode = await run("registration", receipt, [process.execPath, "-e",
    "require('node:fs').writeFileSync(process.argv[1], 'started')", marker], async (point, pid) => {
    if (point !== "ready") return;
    if (mode === "identity") {
      process.kill(pid, "SIGKILL");
      await new Promise(resolve => setTimeout(resolve, 50));
    } else {
      writeFileSync(lock, "");
    }
  });
  if (mode === "store") rmSync(lock);
}
