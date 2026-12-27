import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";

const home = process.env.HOME!;
const points = process.env.CRASH_POINTS!;
const copy = fs.cpSync;
let count = 0;
let isCopying = false;

function keep(name: string): void {
  if (isCopying) return;
  isCopying = true;
  copy(home, join(points, `${String(++count).padStart(3, "0")}-${name}`), { recursive: true });
  isCopying = false;
}

for (const name of ["mkdirSync", "writeFileSync", "renameSync", "rmSync", "linkSync"] as const) {
  const real = fs[name] as (...args: unknown[]) => unknown;
  Object.assign(fs, {
    [name]: (...args: unknown[]) => {
      keep(name);
      return real(...args);
    },
  });
}
syncBuiltinESMExports();

const write = process.stdout.write.bind(process.stdout);
process.stdout.write = ((text: string) => {
  keep("output");
  return write(text);
}) as typeof process.stdout.write;
