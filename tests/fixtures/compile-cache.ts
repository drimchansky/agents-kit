import { lstatSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function isPrivateOwnedDir(path: string, uid: number | undefined): boolean {
  try {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      return false;
    }
    if (uid !== undefined && stat.uid !== uid) {
      return false;
    }
    return (stat.mode & 0o077) === 0;
  } catch {
    return false;
  }
}

function resolveCompileCacheDir(): string {
  const base = tmpdir();
  const uid = typeof process.getuid === "function" ? process.getuid() : undefined;
  const preferred = join(base, `agents-kit-node-compile-cache-${uid ?? "user"}`);
  try {
    mkdirSync(preferred, { mode: 0o700 });
  } catch (error) {
    if (typeof error !== "object" || error === null || (error as { code?: unknown }).code !== "EEXIST") {
      return mkdtempSync(join(base, "agents-kit-node-compile-cache-"));
    }
  }
  if (isPrivateOwnedDir(preferred, uid)) {
    return preferred;
  }
  return mkdtempSync(join(base, "agents-kit-node-compile-cache-"));
}

if (!process.env.NODE_COMPILE_CACHE) {
  process.env.NODE_COMPILE_CACHE = resolveCompileCacheDir();
}

export const NODE_COMPILE_CACHE = process.env.NODE_COMPILE_CACHE;
