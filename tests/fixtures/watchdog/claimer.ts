import { readSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [hook, session, sentinels, name] = process.argv.slice(2);
const { channel } = await import(pathToFileURL(hook).href);
const drain = channel("codex", session, session);
const release = Buffer.alloc(1);
writeFileSync(join(sentinels, "ready-" + name), "");
for (let round = 0; readSync(0, release) > 0; round++) {
  const won = join(sentinels, `won-${round}-${name}`);
  writeFileSync(won + ".tmp", String(drain.collect().length));
  renameSync(won + ".tmp", won);
}
