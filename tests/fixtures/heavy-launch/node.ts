import { mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";

export function nodeShim(directory: string, branches: string) {
  const bin = join(directory, "node-shim");
  mkdirSync(bin);
  writeFileSync(join(bin, "node"), `#!/bin/sh\ncase "$1 $2" in\n${branches}\nesac\nexec '${process.execPath.replaceAll("'", "'\\''")}' "$@"\n`, { mode: 0o755 });
  return bin + delimiter + process.env.PATH;
}

export const refusedHelper = (status: number, writeReceipt = ":") => `*"/heavy-run.ts run") while [ "$1" != --receipt ]; do shift; done; ${writeReceipt}; exit ${status} ;;`;
