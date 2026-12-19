import { readFileSync, writeFileSync } from "node:fs";

if (readFileSync("mode", "utf8") === "cancel-stuck") process.on("SIGTERM", () => {});
else process.removeAllListeners("SIGTERM");
writeFileSync("stuck", "");
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
