import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const log = process.env.SETUP_CHANGE_LOG!;
const required: readonly string[] = JSON.parse(process.env.SETUP_REQUIRED_FILES!);
const killAfter = Number(process.env.SETUP_KILL_AFTER);
const overlapAfter = Number(process.env.SETUP_OVERLAP_AFTER);
let count = 0;
let isLogging = false;

for (const name of [
  "chmodSync", "copyFileSync", "cpSync", "mkdirSync", "openSync", "renameSync",
  "rmSync", "rmdirSync", "symlinkSync", "unlinkSync", "writeFileSync",
] as const) {
  const real = fs[name] as (...args: unknown[]) => unknown;
  Object.assign(fs, {
    [name]: (...args: unknown[]) => {
      const result = real(...args);
      if (isLogging) return result;
      isLogging = true;
      const missing = required.filter((path) => !fs.lstatSync(path, { throwIfNoEntry: false })?.isFile());
      fs.appendFileSync(log, `${JSON.stringify({ name, paths: args.filter((arg) => typeof arg === "string"), missing })}\n`);
      isLogging = false;
      if (++count === killAfter) process.kill(process.pid, "SIGKILL");
      if (count === overlapAfter) {
        const { status, stderr } = spawnSync(process.execPath, [process.argv[1]], { encoding: "utf8" });
        if (status !== 0) throw new Error(`the overlapping setup exited ${status}: ${stderr}`);
      }
      return result;
    },
  });
}
syncBuiltinESMExports();
