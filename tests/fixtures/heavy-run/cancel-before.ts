import { writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { run } from "../../../scripts/heavy-run.ts";
const [receipt, ready, marker] = process.argv.slice(2);
process.exitCode = await run("gated", receipt, [process.execPath, "-e", "require('node:fs').writeFileSync(process.argv[1],'started')", marker], async stage => {
  if (stage !== "registered") return;
  writeFileSync(ready, "registered");
  await delay(150);
});
