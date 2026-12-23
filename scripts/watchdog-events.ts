import { rmSync } from "node:fs";
import { join } from "node:path";
import { channel, directory, ensurePrivate, type SilenceEvent } from "../references/hooks/watchdog.mts";

export type { SilenceEvent };

interface LaunchingSession {
  readonly host: "claude" | "codex";
  readonly id?: string;
  readonly thread?: string;
}

export function launchingSession(): LaunchingSession | undefined {
  const { CLAUDE_CODE_SESSION_ID, CODEX_THREAD_ID, CODEX_SESSION_ID } = process.env;
  if (CODEX_THREAD_ID === undefined && CODEX_SESSION_ID === undefined) return { host: "claude", id: CLAUDE_CODE_SESSION_ID };
  if (CLAUDE_CODE_SESSION_ID === undefined) return { host: "codex", id: CODEX_SESSION_ID, thread: CODEX_THREAD_ID };
}

export function localEvents(id: string, replace: (path: string, value: SilenceEvent) => void) {
  const file = join(directory, id + ".json");
  const launcher = launchingSession();
  const notify = launcher && channel(launcher.host, launcher.id, launcher.thread)?.publisher();
  return (event: SilenceEvent | null) => {
    ensurePrivate(directory);
    if (event) replace(file, event);
    else rmSync(file, { force: true });
    notify?.(event ? file : null);
  };
}
