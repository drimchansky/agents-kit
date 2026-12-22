import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const [mode, ready, member] = process.argv.slice(2);
if (mode === "member" || mode === "resistant") {
  if (mode === "resistant") {
    for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => {});
  }
  writeFileSync(member, String(process.pid));
  setTimeout(() => {}, 600000);
} else {
  const resist = mode === "stray" || mode === "orphan";
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), resist ? "resistant" : "member", ready, member], { stdio: "inherit" });
  const lapse = AbortSignal.timeout(600000);
  while (!existsSync(member)) await delay(10, undefined, { signal: lapse });
  writeFileSync(ready, String(process.pid));
  if (mode === "stray" || mode === "orphan") {
    if (mode === "orphan") while (!existsSync(ready + ".release")) await delay(10, undefined, { signal: lapse });
    child.unref();
    process.exitCode = 17;
  } else setTimeout(() => {}, 600000);
}
