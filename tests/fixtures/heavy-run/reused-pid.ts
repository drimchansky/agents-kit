import { existsSync, readFileSync } from "node:fs";

const file = process.env.HEAVY_RUN_REUSED_PID;

if (file) {
  const signal = process.kill.bind(process);
  process.kill = ((pid: number, kind?: string | number) =>
    (kind === 0 && existsSync(file) && Math.abs(pid) === Number(readFileSync(file, "utf8"))) || signal(pid, kind)) as typeof process.kill;
}
