import { run } from "../../../scripts/heavy-run.ts";
import { writeFileSync } from "node:fs";
const [stage, receipt, marker, runnerFile] = process.argv.slice(2);
const code = `const fs = require("node:fs"); const { execFileSync } = require("node:child_process"); fs.writeFileSync(process.argv[1], process.pid + " " + execFileSync("ps", ["-p", String(process.pid), "-o", "pgid="]).toString().trim());`;
process.exitCode = await run({ label: "barrier", receipt, argv: [process.execPath, "-e", code, marker] }, { barrier: async (point, pid) => {
  if (point !== stage) return;
  writeFileSync(runnerFile, String(pid));
  process.kill(process.pid, "SIGKILL");
} });
