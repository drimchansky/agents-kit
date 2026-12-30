import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { sep } from "node:path";

const log = fs.openSync(process.env.SETUP_CHANGE_LOG!, "a");
const required: readonly string[] = JSON.parse(process.env.SETUP_REQUIRED_FILES!);
const killAfter = Number(process.env.SETUP_KILL_AFTER);
const overlapAfter = Number(process.env.SETUP_OVERLAP_AFTER);
const overlapWith = process.env.SETUP_OVERLAP_WITH!;
const requiredFolded = required.map((path) => path.toLowerCase());
let count = 0;

function missingAt(paths: readonly string[]): string[] {
  const changed = paths.map((path) => path.toLowerCase());
  return required.filter((path, index) =>
    changed.some((parent) => requiredFolded[index] === parent || requiredFolded[index].startsWith(parent + sep)) &&
    !fs.lstatSync(path, { throwIfNoEntry: false })?.isFile());
}

function record(entry: object): void {
  fs.writeSync(log, `${JSON.stringify(entry)}\n`);
}

for (const name of [
  "chmodSync", "copyFileSync", "cpSync", "mkdirSync", "openSync", "renameSync",
  "rmSync", "rmdirSync", "symlinkSync", "unlinkSync", "writeFileSync",
] as const) {
  const real = fs[name] as (...args: unknown[]) => unknown;
  Object.assign(fs, {
    [name]: (...args: unknown[]) => {
      const result = real(...args);
      const paths = args.filter((arg) => typeof arg === "string");
      record({ name, paths, missing: missingAt(paths) });
      if (++count === killAfter) process.kill(process.pid, "SIGKILL");
      if (count === overlapAfter) {
        const { status, stderr } = spawnSync(process.execPath, [overlapWith], { encoding: "utf8" });
        if (status !== 0) throw new Error(`the overlapping setup exited ${status}: ${stderr}`);
        record({ name: "overlap", paths: [overlapWith], missing: [] });
      }
      return result;
    },
  });
}
syncBuiltinESMExports();
