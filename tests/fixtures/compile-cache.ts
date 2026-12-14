import { lstatSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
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
  const uid = process.getuid?.();
  const preferred = join(tmpdir(), `agents-kit-node-compile-cache-${uid ?? "user"}`);
  try {
    mkdirSync(preferred, { mode: 0o700 });
  } catch {}
  if (isPrivateOwnedDir(preferred, uid)) {
    return preferred;
  }
  const fallback = mkdtempSync(join(tmpdir(), "agents-kit-node-compile-cache-"));
  process.once("exit", () => rmSync(fallback, { recursive: true, force: true }));
  return fallback;
}

if (!process.env.NODE_COMPILE_CACHE) {
  process.env.NODE_COMPILE_CACHE = resolveCompileCacheDir();
}

export const NODE_COMPILE_CACHE = process.env.NODE_COMPILE_CACHE;
