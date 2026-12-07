import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { homedir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { run, policy } from "../../../scripts/heavy-run.ts";

const home = homedir();
if (!isAbsolute(home) || readdirSync(home).length) throw new Error("run with a fresh empty temporary HOME");
const path = (name: string) => join(home, name);
const marker = path("executions");
const release = path("release");
const ready = path("ready");
const blocker = `const fs=require('node:fs');fs.writeFileSync(process.argv[1],'ready');const t=setInterval(()=>{if(fs.existsSync(process.argv[2]))clearInterval(t)},100);setTimeout(()=>clearInterval(t), 17*60*1000).unref()`;
const first = run({ label: "host competitor", receipt: path("first.json"), argv: [process.execPath, "-e", blocker, ready, release] });
try {
  for (let i = 0; !existsSync(ready); i++) {
    if (i === 100) throw new Error("competitor did not start");
    await delay(100);
  }
  let busy = 0;
  let waitingSince: number | null = null;
  const mono = () => Number(process.hrtime.bigint() / 1_000_000n);
  const result = await run({ label: "host waiter", receipt: path("second.json"), argv: [process.execPath, "-e",
    "require('node:fs').appendFileSync(process.argv[1], new Date().toISOString()+'\\n');console.log('host marker');process.exitCode=3", marker] }, { timing: {
    now: () => ({ wall: Date.now(), mono: mono() }),
    counters: () => [{ model: "host-fixture", times: { user: ++busy, idle: 0, sys: 0, nice: 0, irq: 0 } }],
    wait: async () => {
      waitingSince ??= mono();
      await delay(policy.intervalMs);
      if (mono() - waitingSince >= 15 * 60_000) writeFileSync(release, "release");
    }
  } });
  if (result !== 3 || readFileSync(marker, "utf8").trim().split("\n").length !== 1) throw new Error("marker or exit mismatch");
  process.exitCode = result;
} finally {
  writeFileSync(release, "release");
  if (await first !== 0) throw new Error("competitor failed");
}
console.log(readFileSync(path(".local/state/agents-kit/heavy-runs/state.json"), "utf8"));
console.log(readFileSync(path("second.json"), "utf8"));
