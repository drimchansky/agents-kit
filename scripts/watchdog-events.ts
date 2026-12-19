import { rmSync } from "node:fs";
import { join } from "node:path";
import { channel, directory, ensurePrivate, type SilenceEvent } from "../references/hooks/watchdog.mts";

export type { SilenceEvent };

function destination() {
  const { CLAUDE_CODE_SESSION_ID, CODEX_THREAD_ID, CODEX_SESSION_ID } = process.env;
  if (CODEX_THREAD_ID === undefined && CODEX_SESSION_ID === undefined) return channel("claude", CLAUDE_CODE_SESSION_ID);
  if (CLAUDE_CODE_SESSION_ID === undefined) return channel("codex", CODEX_SESSION_ID, CODEX_THREAD_ID);
}

export function localEvents(id: string, replace: (path: string, value: SilenceEvent) => void) {
  const file = join(directory, id + ".json");
  const notify = destination()?.publisher();
  return (event: SilenceEvent | null) => {
    ensurePrivate(directory);
    if (event) replace(file, event);
    else rmSync(file, { force: true });
    notify?.(event ? file : null);
  };
}
