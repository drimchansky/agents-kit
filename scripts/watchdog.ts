import { execFile, spawnSync } from "node:child_process";
import { fstatSync, statSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { silenceIntervals } from "./silence-watch.ts";
import type { SilenceEvent } from "./watchdog-events.ts";

type Time = { wall: number; mono: number };
type Source = string | number;
export type Identity = { pid: number; start: string; group: number };
type Process = Identity & { parent: number; cpu: number };
type Sample = { members: Map<number, Process>; isolated: boolean } | null;
const inspect = promisify(execFile);
export const MAX_LISTING_BYTES = 16 * 1024 * 1024;
export const PS_LIMIT_MS = 5000;

const LISTING_COLUMNS = ["-A", "-o", "pid=,ppid=,pgid=,stat=,time=,lstart="];
const listingOptions = () => ({
  env: { ...process.env, LC_ALL: "C", TZ: "UTC0" },
  encoding: "utf8" as const, maxBuffer: MAX_LISTING_BYTES, timeout: PS_LIMIT_MS, killSignal: "SIGKILL" as const
});

async function listing(signal?: AbortSignal) {
  const { stdout } = await inspect("/bin/ps", LISTING_COLUMNS, { ...listingOptions(), signal });
  return stdout;
}

export function listingSync() {
  const listed = spawnSync("/bin/ps", LISTING_COLUMNS, listingOptions());
  return listed.error || listed.status !== 0 ? null : listed.stdout;
}

export async function workerGone(pid: number, signal: AbortSignal) {
  try {
    const output = await listing(signal);
    return output.trim().split("\n").every(row => {
      const ids = /^(\d+)\s+(\d+)\s+(\d+)\s+/.exec(row.trim());
      return ids && !ids.slice(1).includes(String(pid));
    });
  } catch {
    return false;
  }
}

export function processes(output: string) {
  const live = new Map<number, Process>();
  const seen = new Set<number>();
  for (const row of output.trim().split("\n")) {
    const fields = /^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.+)$/.exec(row.trim());
    if (!fields) return null;
    const [, pidText, parentText, groupText, state, time, start] = fields;
    const pid = Number(pidText);
    if (seen.has(pid)) return null;
    seen.add(pid);
    if (state.startsWith("Z")) continue;
    const elapsed = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(time);
    if (!elapsed) return null;
    const [, days, hours, minutes, seconds] = elapsed;
    const cpu = ((Number(days ?? 0) * 24 + Number(hours ?? 0)) * 60 + Number(minutes)) * 60 + Number(seconds);
    if (!Number.isFinite(cpu)) return null;
    live.set(pid, { pid, parent: Number(parentText), group: Number(groupText), start, cpu });
  }
  return live;
}

function tree(live: Map<number, Process> | null, command: Identity, retained: Identity[] = []): Sample {
  if (!live) return null;
  const owned = new Map<number, Process>();
  const leader = live.get(command.pid);
  if (leader?.parent === process.pid && leader.start === command.start && leader.group === command.group) {
    owned.set(leader.pid, leader);
  }
  for (const { pid, start, group } of retained) {
    const row = live.get(pid);
    if (row?.start === start && row.group === group) owned.set(pid, row);
  }
  if (!owned.size) return null;
  const children = new Map<number, Process[]>();
  let isolated = command.pid === command.group;
  for (const current of live.values()) {
    if (current.group === command.group && current.pid !== command.pid) isolated = false;
    const siblings = children.get(current.parent) ?? [];
    siblings.push(current);
    children.set(current.parent, siblings);
  }
  for (const parent of owned.keys()) {
    for (const child of children.get(parent) ?? []) {
      if (child.pid === process.pid || child.pid === command.pid) return null;
      owned.set(child.pid, child);
    }
  }
  return { members: owned, isolated: isolated && owned.size === 1 };
}

export async function ownedDescendants(command: Identity | null, retained: Identity[], signal?: AbortSignal) {
  if (!command) throw new Error("cannot identify command");
  const live = processes(await listing(signal));
  if (!live?.has(process.pid)) throw new Error("cannot inspect descendant cleanup");
  const owned = tree(live, command, retained);
  if (!owned) return [];
  return [...owned.members.values()].filter(row => row.pid > 1 && row.pid !== command.pid && row.group === command.group);
}

function activity(before: Sample, after: Sample): SilenceEvent["activity"] {
  if (!before || !after) return "insufficient";
  let advanced = false;
  for (const [pid, old] of before.members) {
    const next = after.members.get(pid);
    if (!next || next.start !== old.start || next.parent !== old.parent || next.group !== old.group || next.cpu < old.cpu) {
      return "insufficient";
    }
    if (next.cpu > old.cpu) advanced = true;
  }
  if (after.members.size > before.members.size) return "working-child";
  return advanced ? "working-cpu" : "inactive";
}

interface Observation {
  id: string;
  phase: SilenceEvent["phase"];
  started: Time;
  now(): Time;
  signal: AbortSignal;
  command: Identity | null;
  nestedQueue?(mode?: "fresh"): boolean;
  inspect?(signal: AbortSignal): Promise<string>;
  publish(event: SilenceEvent | null): void;
  onStall?(quiet: () => boolean): void;
  sources?: readonly Source[];
  sleep?(ms: number, signal: AbortSignal): Promise<void>;
}

const POLL_MS = 1000;
const INTERVAL_MS = 300_000;
const GATE_DEADLINE_MS = 900_000;
const MAX_CLOCK_DRIFT_MS = 100;
const pause = (ms: number, signal: AbortSignal) => delay(ms, undefined, { signal, ref: false });

function stamp(source: Source) {
  try {
    const stat = typeof source === "number" ? fstatSync(source, { bigint: true }) : statSync(source, { bigint: true });
    if (stat.isFile()) return [stat.dev, stat.ino, stat.mtimeNs, stat.size].join(":");
  } catch {}
  return null;
}

function opaque(source: Source) {
  try {
    const stat = typeof source === "number" ? fstatSync(source) : statSync(source, { throwIfNoEntry: false });
    return stat !== undefined && !stat.isFile();
  } catch {
    return true;
  }
}

async function sample({ command, signal, inspect = listing }: Observation): Promise<Sample> {
  if (!command || signal.aborted) return null;
  try {
    return tree(processes(await inspect(signal)), command);
  } catch {
    return null;
  }
}

export async function observe(options: Observation) {
  const { id, phase, started, signal, publish, sources = [1, 2], sleep = pause } = options;
  const check = silenceIntervals(INTERVAL_MS);
  let progress = started;
  const previous = sources.map(stamp);
  let pending = false;
  let last = started;
  let stamped = previous.length > 0 && !previous.includes(null);
  let baseline = stamped ? await sample(options) : null;
  last = options.now();
  let onStall = phase === "direct" && baseline?.isolated ? options.onStall : undefined;
  let queueUncertain = false;
  let { wait } = check(started.mono, started.mono);

  function queueActivity(mode?: "fresh") {
    try { return options.nestedQueue?.(mode) ?? false; }
    catch {
      if (!queueUncertain) {
        const before = sources.map(stamp);
        console.error("watchdog queue observation unavailable");
        for (const [i, source] of sources.entries()) if (before[i] === previous[i]) previous[i] = stamp(source);
      }
      queueUncertain = true;
      onStall = undefined;
    }
  }

  function refresh(allowed = POLL_MS) {
    let changed = queueActivity() ?? false;
    stamped = sources.length > 0;
    for (const [i, source] of sources.entries()) {
      const current = stamp(source);
      if (current === null) stamped = false;
      else if (current !== previous[i]) {
        previous[i] = current;
        changed = true;
      }
    }
    const time = options.now();
    const elapsed = time.mono - last.mono;
    const drift = time.wall - last.wall - elapsed;
    const gap = !stamped || elapsed < 0 || elapsed > POLL_MS + allowed || Math.abs(drift) > MAX_CLOCK_DRIFT_MS;
    if (gap) onStall = undefined;
    if (changed || gap) baseline = null;
    last = time;
    if (changed) {
      progress = time;
      if (pending) publish(null);
      pending = false;
    }
    return changed;
  }

  async function reserveConfirmedStall(current: Sample) {
    const confirmed = await sample(options);
    if (signal.aborted || refresh(PS_LIMIT_MS) || !onStall || !confirmed?.isolated || activity(current, confirmed) !== "inactive") {
      onStall = undefined;
      return;
    }
    const stamps = previous.slice();
    const lastProgress = progress;
    const reserve = onStall;
    onStall = undefined;
    reserve(() => !queueUncertain && progress === lastProgress && queueActivity("fresh") === false
      && sources.every((source, i) => stamp(source) === stamps[i]));
  }

  try {
    while (!signal.aborted) {
      await sleep(Math.min(wait, POLL_MS), signal);
      if (signal.aborted) break;
      refresh();
      const next = check(last.mono, progress.mono);
      wait = next.wait;
      if (next.due) {
        const current = stamped ? await sample(options) : null;
        if (!current?.isolated) onStall = undefined;
        if (signal.aborted || refresh(PS_LIMIT_MS)) continue;
        const status = activity(baseline, current);
        publish({ id, phase, at: last.wall, lastProgressAt: progress.wall, interval: next.multiple, activity: status,
          observable: sources.length > 0 && !sources.some(opaque) });
        baseline = stamped ? current : null;
        pending = true;
        const eligible = onStall && next.multiple >= 2 && last.mono - started.mono >= GATE_DEADLINE_MS && status === "inactive";
        if (eligible) await reserveConfirmedStall(current);
      }
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    if (pending) publish(null);
  }
}
