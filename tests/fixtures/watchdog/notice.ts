import { randomUUID } from "node:crypto";
import { linkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SilenceEvent } from "../../../references/hooks/watchdog.mts";

export function publishNotice(signal: string, phase: SilenceEvent["phase"], age = 0): string {
  const inbox = dirname(signal);
  const id = randomUUID();
  const written = new Date(Date.now() - age);
  const lastProgressAt = written.getTime() - 300_000;
  const event: SilenceEvent = { id, phase, at: written.getTime(), lastProgressAt, interval: 1, activity: "inactive", observable: true };
  const file = join(dirname(inbox), id + ".json");
  writeFileSync(file, JSON.stringify(event), { mode: 0o600 });
  utimesSync(file, written, written);
  linkSync(file, join(inbox, `${randomUUID()}.${process.pid}`));
  return `Watchdog: ${phase} run ${id} silent since ${new Date(lastProgressAt).toISOString()} (interval 1, activity inactive).\n`;
}
