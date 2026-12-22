import { writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { run } from "../../../scripts/heavy-run.ts";
const [receipt, ready, marker] = process.argv.slice(2);
let signaled = false;
process.exitCode = await run({ label: "gated", receipt, argv: [process.execPath, "-e", "require('node:fs').writeFileSync(process.argv[1],'started')", marker] }, { barrier: async stage => {
  if (stage !== "registered") return;
  process.once("SIGTERM", () => { signaled = true; });
  writeFileSync(ready, "registered");
  for (const lapse = AbortSignal.timeout(600000); !lapse.aborted && !signaled;) await delay(10);
} });
