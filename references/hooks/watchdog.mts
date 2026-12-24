import { createHash, randomUUID } from "node:crypto";
import { linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, type Stats, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface SilenceEvent {
  id: string;
  phase: "queued" | "direct";
  at: number;
  lastProgressAt: number;
  interval: number;
  activity: "working-cpu" | "working-child" | "inactive" | "insufficient";
  observable: boolean;
}

export const directory = join(homedir(), ".local/state/agents-kit/watchdog");
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const MAX_NOTICE_BYTES = 1024;
const MAX_AGE_MS = 300_000;

function privateStat(path: string) {
  const stat = lstatSync(path);
  if (stat.uid !== process.getuid?.() || stat.mode & 0o077) throw new Error("watchdog state is not private");
  return stat;
}

export function ensurePrivate(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  if (!privateStat(path).isDirectory()) throw new Error("invalid watchdog directory");
}

function diagnostic(event: SilenceEvent) {
  const { id, phase, lastProgressAt, at, interval, activity, observable } = event;
  if (typeof id !== "string" || !UUID.test(id) || (phase !== "queued" && phase !== "direct")) return;
  if (!Number.isSafeInteger(lastProgressAt) || !Number.isSafeInteger(at) || !Number.isSafeInteger(interval) || interval < 1) return;
  if (!["working-child", "working-cpu", "inactive", "insufficient"].includes(activity) || typeof observable !== "boolean") return;
  const status = observable ? "silent since " + new Date(lastProgressAt).toISOString() : "output not observable";
  return `Watchdog: ${phase} run ${id} ${status} (interval ${interval}, activity ${activity}).`;
}

const readable = (stat: Stats) => stat.isFile() && stat.size <= MAX_NOTICE_BYTES;

function claim(path: string, pid: number, minAge: number) {
  const published = privateStat(path);
  if (!readable(published) || (minAge > 0 && Date.now() - published.mtimeMs < minAge)) return;
  const claimed = path + ".claimed-" + randomUUID();
  renameSync(path, claimed);
  let stat: Stats;
  let contents: string;
  try {
    stat = privateStat(claimed);
    if (!readable(stat)) return;
    contents = readFileSync(claimed, "utf8");
  } finally {
    rmSync(claimed, { force: true });
  }
  const event = JSON.parse(contents);
  const message = diagnostic(event);
  if (!message || Date.now() - stat.mtimeMs > MAX_AGE_MS) return;
  process.kill(pid, 0);
  const current = privateStat(join(directory, event.id + ".json"));
  if (current.dev === stat.dev && current.ino === stat.ino) return message;
}

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function channel(host: "claude" | "codex", session: unknown, thread?: unknown) {
  if (typeof session !== "string" || !session) return;
  let prefix = "";
  if (host === "codex") {
    if (!UUID.test(session) || typeof thread !== "string" || !UUID.test(thread)) return;
    prefix = digest(thread) + ".";
  }
  const inbox = join(directory, host + "-" + digest(session));
  const signal = join(inbox, "signal");
  function privateInbox() {
    if (!privateStat(directory).isDirectory()) return;
    const stat = privateStat(inbox);
    if (stat.isDirectory()) return stat;
  }
  function active() {
    if (host === "codex") return true;
    const stat = privateStat(signal);
    return stat.isFile() && stat.nlink === 1;
  }
  const ready = () => Boolean(privateInbox() && active());
  return {
    signal,
    ready,
    start() {
      ensurePrivate(directory);
      ensurePrivate(inbox);
      if (!lstatSync(signal, { throwIfNoEntry: false })) writeFileSync(signal, "", { flag: "wx", mode: 0o600 });
      if (active()) return signal;
    },
    end() {
      if (privateInbox()) rmSync(inbox, { recursive: true, force: true });
    },
    publisher() {
      let opened: ReturnType<typeof privateStat> | undefined;
      let attempted = false;
      let pending: string | undefined;
      return (file: string | null) => {
        try {
          if (host === "codex" && !opened) {
            if (!file || attempted) return;
            attempted = true;
            ensurePrivate(directory);
            ensurePrivate(inbox);
            opened = privateStat(inbox);
          }
          const current = privateInbox();
          if (!current || (opened && (opened.ino !== current.ino || opened.birthtimeMs !== current.birthtimeMs))) return;
          if (pending) rmSync(pending, { force: true });
          if (!file || !active()) return;
          const token = randomUUID();
          pending = join(inbox, prefix + token + "." + process.pid);
          linkSync(file, pending);
          if (host === "claude") writeFileSync(signal, token, { flag: "r+" });
        } catch {}
      };
    },
    collect(minAge = 0) {
      const messages: string[] = [];
      if (!ready()) return messages;
      for (const name of readdirSync(inbox)) {
        if (!name.startsWith(prefix)) continue;
        const [token, pid, extra] = name.slice(prefix.length).split(".");
        if (!UUID.test(token) || !/^[1-9]\d{0,9}$/.test(pid) || extra !== undefined) continue;
        try {
          const message = claim(join(inbox, name), Number(pid), minAge);
          if (message) messages.push(message);
        } catch {}
      }
      return messages;
    }
  };
}
