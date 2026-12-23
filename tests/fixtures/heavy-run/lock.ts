import { renameSync, rmSync } from "node:fs";

let releaseCount = 0;

export function releaseStateLock(lock: string) {
  const aside = `${lock}.release-${process.pid}-${++releaseCount}`;
  try {
    renameSync(lock, aside);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  rmSync(aside, { recursive: true, force: true });
}
