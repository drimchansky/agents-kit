import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";

export interface Terminal {
  readonly session: string;
  readonly pane: string;
  readonly main: boolean;
}

const BUNDLED_CONTROL = "/Applications/agterm.app/Contents/MacOS/agtermctl";
const REPLY_TIMEOUT_MS = 2_000;
const TIMED_OUT = 124;

export function currentTerminal(): Terminal | undefined {
  const { AGTERM_SESSION_ID: session, AGTERM_PANE_ID: id, AGTERM_PANE: role = "left" } = process.env;
  if (session) return { session, pane: id || `${session}-${role}`, main: role === "left" };
}

function controlPath(): string {
  if (process.env.AGTERMCTL) return process.env.AGTERMCTL;
  try {
    accessSync(BUNDLED_CONTROL, constants.X_OK);
    return BUNDLED_CONTROL;
  } catch {
    return "agtermctl";
  }
}

function control({ session }: Terminal, args: readonly string[], timeout: number): Promise<unknown> {
  const socket = process.env.AGTERM_SOCKET;
  const target = ["--target", session, ...(socket ? ["--socket", socket] : [])];
  return new Promise((resolve) => {
    execFile(controlPath(), ["session", ...args, ...target], { timeout }, (error) => resolve(error ? error.code : 0));
  });
}

export async function showLine(terminal: Terminal, text: string, expiresAfterSeconds: number): Promise<boolean> {
  const content = text === "" ? ["--clear"] : [text, "--hide-after", String(expiresAfterSeconds)];
  return (await control(terminal, ["info", ...content], REPLY_TIMEOUT_MS)) === 0;
}

export type StatusWait = (terminal: Terminal, seconds: number) => Promise<"reached" | "timed out" | "failed">;

function waitFor(...statuses: readonly string[]): StatusWait {
  const until = statuses.flatMap((status) => ["--until", status]);
  return async (terminal, seconds) => {
    const result = await control(terminal, ["wait", ...until, "--timeout", String(seconds)], (seconds + 2) * 1_000);
    return result === 0 ? "reached" : result === TIMED_OUT ? "timed out" : "failed";
  };
}

export const waitUntilBlocked = waitFor("blocked");
export const waitUntilUnblocked = waitFor("idle", "active", "completed");
export const waitUntilIdle = waitFor("idle");
export const waitUntilNotIdle = waitFor("active", "completed", "blocked");
