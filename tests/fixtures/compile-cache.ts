import { tmpdir } from "node:os";
import { join } from "node:path";

if (!process.env.NODE_COMPILE_CACHE) {
  process.env.NODE_COMPILE_CACHE = join(tmpdir(), "agents-kit-node-compile-cache");
}

export const NODE_COMPILE_CACHE = process.env.NODE_COMPILE_CACHE;
