import { existsSync, writeFileSync } from "node:fs";
import { setImmediate, setTimeout as delay } from "node:timers/promises";
import { run } from "../../../scripts/heavy-run.ts";
const [receipt, ready, release, marker] = process.argv.slice(2);
process.exitCode = await run({ label: "gated", receipt, argv: [process.execPath, "-e", "require('node:fs').writeFileSync(process.argv[1],'started')", marker] }, { barrier: async stage => {
  if (stage !== "registered") return;
  writeFileSync(ready, "registered");
  while (!existsSync(release)) await delay(10);
  await setImmediate();
} });
