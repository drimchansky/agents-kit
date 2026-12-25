import { execFile, execFileSync, fork, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { constants, cpus, homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { INSPECT_MS, listingSync, MAX_LISTING_BYTES, observe, processes, type Identity } from "./watchdog.ts";
import { localEvents } from "./watchdog-events.ts";

type Result = { launch: "started" | "not-started" | "unknown"; code: number | null; signal: NodeJS.Signals | null; reason: string | null };
type Kind = "waiting" | "started" | "finished" | "cleared";
type Transition = { seq: number; kind: Kind; at: number };
type Settings = { intervalMs: number; threshold: number; spacingMs?: number };
type Run = {
  transitions: Transition[]; applied: Settings | null; startMono: number | null; durationMs: number | null; endedAt: number | null;
  id: string; label: string; cwd: string; arrivedAt: number; caller: Identity & { ancestors?: number[] }; runner: Identity | null;
  ordinal: number; waitingAt: number | null; reservedAt: number | null; admission: "floor" | Window[] | null; samplingReason: string | null;
  finishedAt: number | null; clearedAt: number | null; cancellation: NodeJS.Signals | null; startedAt: number | null; commandPid: number | null; command: Identity | null; ownership: string | null; result: Result | null;
};
type Time = { wall: number; mono: number };
type Cpu = Pick<ReturnType<typeof cpus>[number], "model" | "times">;
type Sample = { time: Time; cores: Cpu[] | null };
type Window = { from: Time; to: Time; utilization: number };
type State = {
  storeId: string; highestSeq: number; discardedThroughSeq: number; discardedThroughTime: number | null;
  active: Run[]; terminal: Run[]; nextOrdinal: number; lastReservation: { id: string; at: number } | null; lastStart: Time | null;
};
export const policy = { intervalMs: 5000, threshold: 0.8 } as const;
export const now = (): Time => ({ wall: Date.now(), mono: Number(process.hrtime.bigint() / 1_000_000n) });
const clock = { now, counters: cpus as () => Cpu[], wait: (signal?: AbortSignal) => delay(policy.intervalMs, undefined, { signal }) };
type Clock = typeof clock;
const counters = ["user", "nice", "sys", "idle", "irq"] as const;

export function measure(first: Sample, next: Sample): Window | string {
  const elapsed = next.time.mono - first.time.mono;
  if (!Number.isFinite(elapsed) || elapsed < policy.intervalMs || elapsed > policy.intervalMs * 2) return "invalid sampling interval";
  if (Math.abs(next.time.wall - first.time.wall - elapsed) > 100) return "clock discontinuity";
  if (!first.cores?.length || !next.cores || first.cores.length !== next.cores.length) return "CPU membership unavailable";
  let total = 0;
  let busy = 0;
  for (const [index, cpu] of first.cores.entries()) {
    const after = next.cores[index];
    if (cpu.model !== after.model) return "CPU membership changed";
    for (const field of counters) {
      const before = cpu.times?.[field];
      const current = after.times?.[field];
      const delta = current - before;
      if (!Number.isFinite(before) || before < 0 || !Number.isFinite(delta) || delta < 0) return "invalid CPU counter";
      total += delta;
      if (field !== "idle") busy += delta;
    }
  }
  if (!total) return "CPU counters made no progress";
  return { from: first.time, to: next.time, utilization: busy / total };
}

function sample(clock: Clock): Sample {
  let cores = null;
  try { cores = clock.counters(); } catch {}
  return { time: clock.now(), cores };
}

export function qualifies(windows: Window[], lastStart: Time | null, current: Time): boolean {
  if (windows.length !== 2 || !lastStart) return false;
  const [first, last] = windows;
  const age = current.mono - last.to.mono;
  return first.from.mono >= lastStart.mono && first.to.mono === last.from.mono
    && age >= 0 && age <= policy.intervalMs
    && Math.abs(current.wall - last.to.wall - age) <= 100
    && windows.every(window => window.utilization < policy.threshold);
}

type Barrier = (stage: "ready" | "registered" | "permitted", runner: number) => Promise<void>;
const script = fileURLToPath(import.meta.url);
const dir = () => join(homedir(), ".local", "state", "agents-kit", "heavy-runs");
function invalid(message: string): never { throw new Error(message); }
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object"; }
function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const LOCK_CLOCK_SLACK_MS = 5000;
const LOCK_ABANDONED_MS = 10000;
const LOCK_BUSY = "heavy-run queue is busy:";

interface LockOwner {
  readonly pid: number;
  readonly at: string;
  readonly token: string;
}

const abandonedLockTokens = new Set<string>();

function readOwner(dir: string): LockOwner | null {
  return readOwnerFile(join(dir, "owner.json"));
}

function readOwnerFile(file: string): LockOwner | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (object(parsed) && typeof parsed.pid === "number" && typeof parsed.at === "string" && typeof parsed.token === "string") {
      return { pid: parsed.pid, at: parsed.at, token: parsed.token };
    }
    return null;
  } catch {
    return null;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

function claimerAlive(entry: string, changedAt: number): boolean {
  const claimer = /^claim-(\d+)-/.exec(entry);
  if (claimer === null) return false;
  const pid = Number(claimer[1]);
  return alive(pid) && !pidReused(pid, changedAt);
}

function ownerAlive(owner: LockOwner): boolean {
  return alive(owner.pid) && !pidReused(owner.pid, Date.parse(owner.at));
}

function pidReused(pid: number, atMs: number): boolean {
  if (!Number.isFinite(atMs)) return false;
  const checked = Date.now();
  const listed = spawnSync("ps", ["-p", String(pid), "-o", "etime="], { encoding: "utf8" });
  return listed.status === 0 && startedAfter(listed.stdout ?? "", checked, atMs);
}

function startedAfter(etime: string, checked: number, atMs: number): boolean {
  const elapsed = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(etime.trim());
  if (elapsed === null) return false;
  const [days, hours, minutes, seconds] = elapsed.slice(1).map(field => Number(field ?? 0));
  const earliestStart = checked - (((days * 24 + hours) * 60 + minutes) * 60 + seconds + 1) * 1000;
  return earliestStart > atMs + LOCK_CLOCK_SLACK_MS;
}

function breakStaleLock(dir: string): boolean {
  const owner = readOwner(dir);
  if (owner === null) return breakAbandonedLock(dir);
  const abandonedOwn = owner.pid === process.pid && abandonedLockTokens.has(owner.token);
  if (!abandonedOwn && ownerAlive(owner)) return false;
  const reclaimed = claimLock(dir, "owner.json", found => found?.token === owner.token);
  if (reclaimed && abandonedOwn) abandonedLockTokens.delete(owner.token);
  return reclaimed;
}

function breakAbandonedLock(dir: string): boolean {
  let entries: string[];
  let changedAt: number;
  try {
    entries = readdirSync(dir);
    changedAt = lstatSync(dir).mtimeMs;
    if (Date.now() - changedAt < LOCK_ABANDONED_MS) return false;
  } catch (err) {
    if (["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) return false;
    throw err;
  }
  if (entries.some(entry => claimerAlive(entry, changedAt))) return false;
  const [entry] = entries;
  if (entry === undefined) return false;
  if (entry === "owner.json") return claimLock(dir, entry, found => found === null);
  return claimLock(dir, entry, found => found === null || !entry.startsWith("claim-") || !ownerAlive(found));
}

function claimLock(dir: string, entry: string, abandoned: (found: LockOwner | null) => boolean): boolean {
  const record = join(dir, entry);
  const claim = join(dir, `claim-${process.pid}-${randomUUID()}.json`);
  try {
    renameSync(record, claim);
  } catch (err) {
    if (["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) return false;
    throw err;
  }
  const found = readOwnerFile(claim);
  if (found === null && !existsSync(claim)) return false;
  if (!abandoned(found)) {
    if (entry !== "owner.json" && restoreOwner(dir, claim)) return false;
    try {
      renameSync(claim, record);
    } catch {
      return false;
    }
    return false;
  }
  removeLock(dir);
  return true;
}

function restoreOwner(dir: string, claim: string): boolean {
  try {
    linkSync(claim, join(dir, "owner.json"));
  } catch {
    return false;
  }
  rmSync(claim, { force: true });
  return true;
}

function removeLock(dir: string): void {
  const aside = `${dir}.stale-${process.pid}-${randomUUID()}`;
  try {
    renameSync(dir, aside);
  } catch {
    return;
  }
  rmSync(aside, { recursive: true, force: true });
}

function claimHolds(dir: string, token: string): boolean {
  try {
    return readdirSync(dir).some(entry => entry.startsWith("claim-") && readOwnerFile(join(dir, entry))?.token === token);
  } catch {
    return false;
  }
}

function releaseLock(dir: string, token: string): void {
  if (readOwner(dir)?.token === token || claimHolds(dir, token)) return removeLock(dir);
  if (readOwner(dir)?.token === token) return removeLock(dir);
  abandonedLockTokens.add(token);
}

function lockBusy(dir: string): never {
  const holder = readOwner(dir);
  const detail = holder === null ? "no readable owner record, which another process may be reclaiming" : `pid ${holder.pid} since ${holder.at}`;
  invalid(`${LOCK_BUSY} ${dir} is held by ${detail}. Retry shortly; remove the lock only if that process is gone.`);
}

export function withLock<T>(dir: string, work: () => T): T {
  const owner: LockOwner = { pid: process.pid, at: new Date().toISOString(), token: randomUUID() };
  const staged = `${dir}.new-${process.pid}-${owner.token}`;
  try {
    mkdirSync(staged, { mode: 0o700 });
    writeFileSync(join(staged, "owner.json"), JSON.stringify(owner), { flag: "wx", mode: 0o600 });
  } catch (err) {
    try {
      rmSync(staged, { recursive: true, force: true });
    } catch {}
    invalid(`cannot prepare lock ${staged}: ${String(err)}`);
  }
  let held = false;
  try {
    for (let attempt = 0; attempt < 40 && !held; attempt++) {
      try {
        renameSync(staged, dir);
        held = true;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "EEXIST" && code !== "ENOTEMPTY") invalid(`cannot create lock ${dir}: ${String(err)}`);
        if (!breakStaleLock(dir)) sleep(50);
      }
    }
  } finally {
    if (!held) {
      try {
        rmSync(staged, { recursive: true, force: true });
      } catch {}
    }
  }
  if (!held) lockBusy(dir);
  try {
    return work();
  } finally {
    releaseLock(dir, owner.token);
  }
}

const execFileAsync = promisify(execFile);
const PS_LIMIT_MS = 5 * INSPECT_MS;

async function pidReusedAsync(pid: number, atMs: number, signal?: AbortSignal): Promise<boolean> {
  if (!Number.isFinite(atMs) || signal?.aborted) return false;
  const checked = Date.now();
  const listed = await execFileAsync("ps", ["-p", String(pid), "-o", "etime="], { encoding: "utf8", signal, timeout: PS_LIMIT_MS, killSignal: "SIGKILL" }).catch(() => null);
  return startedAfter(listed?.stdout ?? "", checked, atMs);
}

async function claimerAliveAsync(entry: string, changedAt: number, signal?: AbortSignal): Promise<boolean> {
  const claimer = /^claim-(\d+)-/.exec(entry);
  if (claimer === null) return false;
  const pid = Number(claimer[1]);
  return alive(pid) && !(await pidReusedAsync(pid, changedAt, signal));
}

async function ownerAliveAsync(owner: LockOwner, signal?: AbortSignal): Promise<boolean> {
  return alive(owner.pid) && !(await pidReusedAsync(owner.pid, Date.parse(owner.at), signal));
}

async function claimLockAsync(dir: string, entry: string, abandoned: (found: LockOwner | null) => Promise<boolean>): Promise<boolean> {
  const record = join(dir, entry);
  const claim = join(dir, `claim-${process.pid}-${randomUUID()}.json`);
  try {
    renameSync(record, claim);
  } catch (err) {
    if (["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) return false;
    throw err;
  }
  const found = readOwnerFile(claim);
  if (found === null && !existsSync(claim)) return false;
  if (!(await abandoned(found))) {
    if (entry !== "owner.json" && restoreOwner(dir, claim)) return false;
    try {
      renameSync(claim, record);
    } catch {
      return false;
    }
    return false;
  }
  removeLock(dir);
  return true;
}

async function breakAbandonedLockAsync(dir: string, signal?: AbortSignal): Promise<boolean> {
  let entries: string[];
  let changedAt: number;
  try {
    entries = readdirSync(dir);
    changedAt = lstatSync(dir).mtimeMs;
    if (Date.now() - changedAt < LOCK_ABANDONED_MS) return false;
  } catch (err) {
    if (["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) return false;
    throw err;
  }
  for (const entry of entries) {
    if (signal?.aborted || await claimerAliveAsync(entry, changedAt, signal)) return false;
  }
  if (signal?.aborted) return false;
  const [entry] = entries;
  if (entry === undefined) return false;
  if (entry === "owner.json") return claimLock(dir, entry, found => found === null);
  return claimLockAsync(dir, entry, async found => found === null || !entry.startsWith("claim-") || !(await ownerAliveAsync(found, signal)));
}

async function breakStaleLockAsync(dir: string, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false;
  const owner = readOwner(dir);
  if (owner === null) return breakAbandonedLockAsync(dir, signal);
  const abandonedOwn = owner.pid === process.pid && abandonedLockTokens.has(owner.token);
  if (!abandonedOwn && await ownerAliveAsync(owner, signal)) return false;
  if (signal?.aborted) return false;
  const reclaimed = claimLock(dir, "owner.json", found => found?.token === owner.token);
  if (reclaimed && abandonedOwn) abandonedLockTokens.delete(owner.token);
  return reclaimed;
}

export async function withLockAsync<T>(dir: string, work: () => T, signal?: AbortSignal): Promise<T> {
  const owner: LockOwner = { pid: process.pid, at: new Date().toISOString(), token: randomUUID() };
  const staged = `${dir}.new-${process.pid}-${owner.token}`;
  let held = false;
  if (!signal?.aborted) {
    try {
      mkdirSync(staged, { mode: 0o700 });
      writeFileSync(join(staged, "owner.json"), JSON.stringify(owner), { flag: "wx", mode: 0o600 });
    } catch (err) {
      try {
        rmSync(staged, { recursive: true, force: true });
      } catch {}
      invalid(`cannot prepare lock ${staged}: ${String(err)}`);
    }
    try {
      for (let attempt = 0; attempt < 40 && !held && !signal?.aborted; attempt++) {
        try {
          renameSync(staged, dir);
          held = true;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code;
          if (code !== "EEXIST" && code !== "ENOTEMPTY") invalid(`cannot create lock ${dir}: ${String(err)}`);
          if (!(await breakStaleLockAsync(dir, signal))) await delay(50, undefined, { signal }).catch(() => {});
        }
      }
    } finally {
      if (!held) {
        try {
          rmSync(staged, { recursive: true, force: true });
        } catch {}
      }
    }
  }
  if (!held) lockBusy(dir);
  try {
    return await work();
  } finally {
    releaseLock(dir, owner.token);
  }
}

export function replaceJson(path: string, value: unknown, beforeRename?: () => void) {
  const temporary = path + "." + randomUUID();
  try {
    writeFileSync(temporary, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    beforeRename?.();
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function emptyState(): State {
  return { storeId: randomUUID(), active: [], terminal: [], nextOrdinal: 1, lastReservation: null, lastStart: null,
    highestSeq: 0, discardedThroughSeq: 0, discardedThroughTime: null };
}

function integer(value: unknown): value is number { return Number.isSafeInteger(value) && Number(value) >= 0; }
function positive(value: unknown): value is number { return integer(value) && value > 0; }
function textOrNull(value: unknown) { return value === null || typeof value === "string"; }
function timeOrNull(value: unknown) { return value === null || integer(value); }
function validTime(value: unknown) { return object(value) && integer(value.wall) && integer(value.mono); }
function validIdentity(value: unknown) {
  return object(value) && positive(value.pid) && positive(value.group) && typeof value.start === "string" && value.start.length > 0;
}
function validSettings(value: unknown) {
  return object(value) && positive(value.intervalMs) && (!Object.hasOwn(value, "spacingMs") || positive(value.spacingMs)) && Number.isFinite(value.threshold)
    && Number(value.threshold) > 0 && Number(value.threshold) <= 1;
}
function validWindow(value: unknown) {
  return object(value) && validTime(value.from) && validTime(value.to) && Number.isFinite(value.utilization)
    && Number(value.utilization) >= 0 && Number(value.utilization) <= 1;
}

function checker(subject: () => string) {
  return (ok: unknown, problem: string) => { if (!ok) invalid(`${subject()}: ${problem}`); };
}

function checkResult(result: Result, check: ReturnType<typeof checker>) {
  check(object(result) && ["started", "not-started", "unknown"].includes(result.launch)
    && timeOrNull(result.code) && (result.signal === null || Object.hasOwn(constants.signals, result.signal))
    && textOrNull(result.reason), "result");
  if (result.launch === "started") {
    check((result.code === null) !== (result.signal === null), "result started needs exactly one of code and signal");
    check(result.reason === null, "result started needs no reason");
  } else {
    check(result.code === null && result.signal === null, `result ${result.launch} needs neither code nor signal`);
    check(result.reason !== null, `result ${result.launch} needs a reason`);
  }
}

export function validateState(state: State) {
  const header = checker(() => "invalid heavy-run state header");
  header(object(state), "not an object");
  header(state.storeId === undefined || (typeof state.storeId === "string" && state.storeId.length > 0), "storeId");
  header(Array.isArray(state.active), "active");
  header(Array.isArray(state.terminal), "terminal");
  header(state.terminal.length <= 500, "terminal holds more than 500 records");
  header(positive(state.nextOrdinal), "nextOrdinal");
  header(integer(state.highestSeq), "highestSeq");
  header(integer(state.discardedThroughSeq), "discardedThroughSeq");
  header(state.discardedThroughSeq <= state.highestSeq, "discardedThroughSeq above highestSeq");
  header(timeOrNull(state.discardedThroughTime), "discardedThroughTime");
  header((state.discardedThroughSeq === 0) === (state.discardedThroughTime === null), "discardedThroughTime must be null exactly when discardedThroughSeq is 0");
  header(state.lastStart === null || validTime(state.lastStart), "lastStart");
  header(state.lastReservation === null || (object(state.lastReservation) && typeof state.lastReservation.id === "string" && integer(state.lastReservation.at)), "lastReservation");
  const ids = new Set<string>(), ordinals = new Set<number>(), sequences = new Set<number>();
  const listed = [...state.active.map((run, index) => ["active", index, run] as const), ...state.terminal.map((run, index) => ["terminal", index, run] as const)];
  for (const [list, index, run] of listed) {
    let name = `${list}[${index}]`;
    const record = checker(() => `invalid heavy-run record ${name}`);
    record(object(run), "not an object");
    record(typeof run.id === "string" && run.id, "id");
    record(!ids.has(run.id), `id ${JSON.stringify(run.id)} repeats an earlier record`);
    name = JSON.stringify(run.id);
    record(positive(run.ordinal), "ordinal");
    record(run.ordinal < state.nextOrdinal, "ordinal not below nextOrdinal");
    record(!ordinals.has(run.ordinal), "ordinal repeats an earlier record");
    record(typeof run.label === "string" && run.label.trim(), "label");
    record(typeof run.cwd === "string" && isAbsolute(run.cwd), "cwd");
    record(integer(run.arrivedAt), "arrivedAt");
    record(validIdentity(run.caller), "caller");
    const { ancestors } = run.caller;
    record(ancestors === undefined || (Array.isArray(ancestors) && ancestors.every(positive)), "caller ancestors");
    record(run.runner === null || validIdentity(run.runner), "runner");
    record(run.runner === null || run.runner.group === run.runner.pid, "runner group differs from its pid");
    record(run.command === null || validIdentity(run.command), "command");
    record(timeOrNull(run.commandPid), "commandPid");
    record(run.command === null || (run.command.group === run.command.pid && run.command.pid === run.commandPid), "command group or commandPid differs from its pid");
    for (const field of ["startMono", "durationMs", "endedAt", "clearedAt", "startedAt", "finishedAt", "waitingAt", "reservedAt"] as const) record(timeOrNull(run[field]), field);
    record(textOrNull(run.samplingReason), "samplingReason");
    record(textOrNull(run.ownership), "ownership");
    record(run.cancellation === null || interrupts.some(signal => signal === run.cancellation), "cancellation");
    if (run.result !== null) checkResult(run.result, record);
    record(run.applied === null || validSettings(run.applied), "applied");
    record(run.admission === null || run.admission === "floor" || (Array.isArray(run.admission) && run.admission.length === 2 && run.admission.every(validWindow)), "admission");
    record(Array.isArray(run.transitions), "transitions");
    ids.add(run.id);
    ordinals.add(run.ordinal);
    let previous = 0;
    const kinds = new Set<Kind>();
    for (const [position, event] of run.transitions.entries()) {
      const step = checker(() => `invalid heavy-run transition in record ${name} at transitions[${position}]`);
      step(object(event), "not an object");
      step(positive(event.seq), "seq");
      step(event.seq > previous, "seq not above the previous transition");
      step(event.seq <= state.highestSeq, "seq above highestSeq");
      step(!sequences.has(event.seq), "seq repeats another transition");
      step(integer(event.at), "at");
      step(["waiting", "started", "finished", "cleared"].includes(event.kind), "kind");
      step(!kinds.has(event.kind), "kind repeats an earlier transition");
      sequences.add(event.seq);
      kinds.add(event.kind);
      previous = event.seq;
    }
    for (const [field, kind] of [["startedAt", "started"], ["waitingAt", "waiting"], ["clearedAt", "cleared"]] as const) {
      if ((run[field] !== null) !== kinds.has(kind)) invalid(`inconsistent heavy-run transitions in record ${name}: ${field} must be set exactly when a ${kind} transition exists`);
    }
  }
  const retained = [...sequences].filter(seq => seq > state.discardedThroughSeq).length;
  const expected = state.highestSeq - state.discardedThroughSeq;
  if (retained !== expected) {
    let first = state.discardedThroughSeq + 1;
    while (sequences.has(first)) first++;
    invalid(`missing heavy-run transitions: ${expected - retained} absent above discardedThroughSeq ${state.discardedThroughSeq} up to highestSeq ${state.highestSeq}, first seq ${first}`);
  }
  const misordered = state.active.findIndex((run, index) => index > 0 && state.active[index - 1].ordinal >= run.ordinal);
  if (misordered > 0) {
    const [before, after] = state.active.slice(misordered - 1, misordered + 1);
    invalid(`invalid heavy-run queue order: active record ${JSON.stringify(after.id)} (ordinal ${after.ordinal}) follows ${JSON.stringify(before.id)} (ordinal ${before.ordinal})`);
  }
  for (const run of state.terminal) {
    const outcome = checker(() => `invalid terminal outcome in record ${JSON.stringify(run.id)}`);
    outcome(run.endedAt !== null, "endedAt is null");
    outcome(run.result, "result is null");
    outcome(run.transitions.some(event => event.kind === "finished" || event.kind === "cleared"), "no finished or cleared transition");
  }
  const ended = state.active.find(run => run.endedAt !== null);
  if (ended) invalid(`invalid terminal outcome in record ${JSON.stringify(ended.id)}: endedAt is set on an active record`);
  return state;
}

function transition(state: State, run: Run, kind: Kind, at: number) {
  run.transitions.push({ seq: ++state.highestSeq, kind, at });
}

function recordStart(state: State, run: Run, started: Time, commandPid: number | null, command: Identity | null = null) {
  if (run.startedAt !== null) return;
  run.commandPid ??= commandPid;
  if (command) run.command = command;
  run.startedAt = started.wall;
  run.startMono = started.mono;
  transition(state, run, "started", started.wall);
  state.lastStart = started;
}

function recordGroup(run: Run, commandPid: number, command: Identity | null) {
  run.commandPid ??= commandPid;
  if (command?.pid === run.commandPid) run.command ??= command;
}

function recordFinish(state: State, run: Run, finish: Time) {
  if (run.finishedAt !== null) return;
  run.finishedAt = finish.wall;
  run.durationMs = run.startMono !== null && finish.mono >= run.startMono ? finish.mono - run.startMono : null;
  if (!run.transitions.some(event => event.kind === "finished")) transition(state, run, "finished", finish.wall);
}

export function retainTerminal(state: State, run: Run, kind: "finished" | "cleared", at: number) {
  const event = run.transitions.find(event => event.kind === kind);
  if (!event) transition(state, run, kind, at);
  run.endedAt = event?.at ?? at;
  state.terminal.push(run);
  if (state.terminal.length > 500) {
    const oldest = state.terminal.shift()!;
    state.discardedThroughTime = Math.max(state.discardedThroughTime ?? 0, oldest.endedAt!);
    state.discardedThroughSeq = Math.max(state.discardedThroughSeq, ...oldest.transitions.map(event => event.seq));
  }
}

function readSnapshot(): State | undefined {
  const path = join(dir(), "state.json");
  try {
    const file = lstatSync(path);
    if (!file.isFile()) invalid("heavy-run state must be a regular file");
    return validateState(JSON.parse(readFileSync(path, "utf8")));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
}

function loadState(): { state: State; unsaved: boolean } {
  const state = readSnapshot();
  if (!state) return { state: emptyState(), unsaved: true };
  const unsaved = state.storeId === undefined;
  state.storeId ??= randomUUID();
  return { state, unsaved };
}

function readState(): State {
  return loadState().state;
}

export function queueCallers(since: number): Identity[] {
  const { active, terminal } = readState();
  return [...active, ...terminal].filter(run => run.arrivedAt >= since).map(run => run.caller);
}

const IDENTITY_RECHECK_MS = 5000;

export function nestedQueue(pid: number, launchedAt: number) {
  const file = join(dir(), "state.json");
  const belongs = (run: Run) => run.arrivedAt >= launchedAt && (run.caller.pid === pid || run.caller.ancestors?.includes(pid));
  let version = "";
  let storeId: string | undefined;
  let active: Run[] = [];
  let finished = 0;
  const confirmed = new WeakMap<Identity, number>();
  const owned = (owner: Identity) => {
    if (!alive(owner.pid)) return false;
    const at = performance.now();
    if (at - (confirmed.get(owner) ?? -Infinity) < IDENTITY_RECHECK_MS) return true;
    const verdict = matches(owner);
    if (verdict) confirmed.set(owner, at);
    return verdict !== false;
  };
  return (mode?: "fresh") => {
    const stat = lstatSync(file, { bigint: true, throwIfNoEntry: false });
    const current = stat ? `${stat.ino}:${stat.mtimeNs}` : "";
    let changed = false;
    if (mode === "fresh" || version !== current) {
      const state = readSnapshot();
      if (!state) {
        if (version || stat) invalid("heavy-run queue disappeared");
        return false;
      }
      if (storeId !== undefined && state.storeId !== storeId) invalid("heavy-run queue replaced");
      storeId = state.storeId;
      active = state.active.filter(belongs);
      for (const run of state.terminal) {
        if (belongs(run) && run.ordinal > finished) {
          finished = run.ordinal;
          changed = true;
        }
      }
      version = current || "observed";
    }
    if (!active.length) return changed;
    active = active.filter(run => owned(run.caller) || (run.runner !== null && owned(run.runner)));
    return changed || active.length > 0;
  };
}

function matches(owner: Identity): boolean | null {
  try {
    const live = identity(owner.pid, "/bin/ps", INSPECT_MS);
    return live.group === owner.group && live.start === owner.start;
  } catch {
    return null;
  }
}

function applyMutation<T>(work: (state: State) => T, skipUnchanged: boolean): T {
  const { state, unsaved } = loadState();
  const before = skipUnchanged ? JSON.stringify(state.active) : null;
  const result = work(state);
  if (skipUnchanged && !unsaved && before === JSON.stringify(state.active)) return result;
  replaceJson(join(dir(), "state.json"), state);
  return result;
}

function mutate<T>(work: (state: State) => T, { skipUnchanged = false }: { skipUnchanged?: boolean } = {}): T {
  return withLock(join(dir(), "lock"), () => applyMutation(work, skipUnchanged));
}

function mutateAsync<T>(work: (state: State) => T, signal?: AbortSignal, { skipUnchanged = false }: { skipUnchanged?: boolean } = {}): Promise<T> {
  return withLockAsync(join(dir(), "lock"), () => applyMutation(work, skipUnchanged), signal);
}

function entry(state: State, id: string): Run {
  return state.active.find(run => run.id === id) ?? invalid("reservation is no longer active");
}

const psEnvironment = () => ({ ...process.env, LC_ALL: "C", TZ: "UTC0" });

export function identity(pid: number, ps = "ps", timeout = PS_LIMIT_MS): Identity {
  const fields = execFileSync(ps, ["-p", String(pid), "-o", "pgid=,lstart="], { encoding: "utf8", env: psEnvironment(), timeout, killSignal: "SIGKILL" }).trim();
  const match = /^(\d+)\s+(.+)$/.exec(fields);
  if (!match) invalid("cannot identify process " + pid);
  return { pid, group: Number(match[1]), start: match[2] };
}

function callerWithAncestors(): Run["caller"] | null {
  const output = listingSync();
  const live = output === null ? null : processes(output);
  const caller = live?.get(process.pid);
  if (!live || !caller) return null;
  const ancestors = new Set<number>();
  let parent = caller.parent;
  while (parent && !ancestors.has(parent)) {
    const row = live.get(parent);
    if (row?.group !== caller.group) break;
    ancestors.add(parent);
    parent = row.parent;
  }
  return { pid: process.pid, group: caller.group, start: caller.start, ancestors: [...ancestors] };
}

function failure(reason: unknown, { uncertain = false }: { uncertain?: boolean } = {}): Result {
  return { launch: uncertain ? "unknown" : "not-started", code: null, signal: null, reason: String(reason) };
}

function status(result: Result) {
  if (result.code !== null) return result.code;
  if (result.signal) return 128 + constants.signals[result.signal];
  return result.launch === "not-started" ? 125 : 1;
}

function warn(error: unknown) { process.stderr.write(String(error) + "\n"); }

export const interrupts = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

type Listed = Identity & { parent: number };

function processSnapshot(timeout = PS_LIMIT_MS): Listed[] {
  const snapshot = spawnSync("ps", ["-ax", "-o", "pid=,pgid=,stat=,ppid=,lstart="], {
    encoding: "utf8", env: psEnvironment(), maxBuffer: MAX_LISTING_BYTES, timeout, killSignal: "SIGKILL"
  });
  if (snapshot.error) throw snapshot.error;
  if (snapshot.status !== 0) invalid("cannot inspect process groups: " + snapshot.stderr);
  const processes: Listed[] = [];
  for (const row of snapshot.stdout.trim().split("\n")) {
    const fields = /^(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.+)$/.exec(row.trim());
    if (!fields) invalid("unreadable process snapshot");
    if (Number(fields[1]) !== snapshot.pid && !fields[3].startsWith("Z")) {
      processes.push({ pid: Number(fields[1]), group: Number(fields[2]), parent: Number(fields[4]), start: fields[5] });
    }
  }
  if (!processes.some(row => row.pid === process.pid)) invalid("process snapshot does not contain caller");
  return processes;
}

function groupReused(processes: Identity[], group: number, command: Identity | null): boolean {
  const leader = command ? processes.find(row => row.pid === group) : undefined;
  return leader !== undefined && leader.start !== command!.start;
}

function groupMembers(group: number, command: Identity | null = null): number[] {
  const processes = processSnapshot();
  if (groupReused(processes, group, command)) return [];
  return processes.filter(row => row.group === group).map(row => row.pid);
}

export const TERM_GRACE_MS = 3000;

function commandGroup(pid: number | undefined, readCommand: () => Identity | null = () => null) {
  let failures = 0;
  let refusing = false;
  let reused = false;
  const deliver = (signal: NodeJS.Signals) => {
    if (pid === undefined || reused) return;
    try {
      const processes = processSnapshot();
      if (groupReused(processes, pid, readCommand())) {
        reused = true;
        failures = 0;
        return;
      }
      if (!processes.some(row => row.group === pid)) return;
    } catch {}
    let refused = false;
    try { process.kill(-pid, signal); }
    catch (error) {
      refused = (error as NodeJS.ErrnoException).code !== "ESRCH";
      if (refused && !refusing) warn(error);
    }
    refusing = refused;
  };
  const remaining = () => {
    if (pid === undefined || reused) return false;
    try {
      const processes = processSnapshot(PS_LIMIT_MS * Math.min(failures + 1, 6));
      failures = 0;
      if (groupReused(processes, pid, readCommand())) {
        reused = true;
        return false;
      }
      return processes.some(row => row.group === pid);
    } catch (error) {
      if (failures === 0) warn(error);
      failures++;
      return true;
    }
  };
  const pause = () => backoff(failures);
  const escalate = async () => {
    for (;;) {
      deliver("SIGKILL");
      if (!remaining()) return;
      await pause();
    }
  };
  return { deliver, remaining, pause, escalate };
}

async function finishCleanup(group: number, command: Identity | null = null) {
  const target = commandGroup(group, () => command);
  if (!target.remaining()) return;
  target.deliver("SIGTERM");
  const deadline = performance.now() + TERM_GRACE_MS;
  while (performance.now() < deadline) {
    await target.pause();
    if (!target.remaining()) return;
  }
  await target.escalate();
}

export function reconcile(state: State, observe: () => Identity[] = processSnapshot, at = Date.now()): Run[] {
  if (!state.active.length) return [];
  const processes = observe();
  const byPid = new Map(processes.map(row => [row.pid, row]));
  const groups = new Set(processes.map(row => row.group));
  const cleared = state.active.filter(run => {
    run.ownership = null;
    if (byPid.get(run.caller.pid)?.start === run.caller.start) return false;
    if (!run.runner) return true;
    if (byPid.get(run.runner.pid)?.start === run.runner.start) return false;
    if (run.commandPid === null || !groups.has(run.commandPid)) return true;
    const leader = byPid.get(run.commandPid);
    if (leader && run.command && leader.start !== run.command.start) return true;
    if (!leader || !run.command) run.ownership = "unconfirmed surviving group";
    return false;
  });
  if (!cleared.length) return [];
  const removed = new Set(cleared);
  state.active = state.active.filter(run => !removed.has(run));
  for (const run of cleared) {
    run.clearedAt = at;
    run.result ??= failure("cleared after process exit without an observed command result", { uncertain: !!run.runner });
    retainTerminal(state, run, "cleared", at);
  }
  return cleared;
}

export function reconciledSnapshot() {
  mkdirSync(dir(), { recursive: true, mode: 0o700 });
  return mutate(state => ({ state, cleared: reconcile(state), snapshotTime: now() }), { skipUnchanged: true });
}

type Supervision = {
  observation: AbortController;
  id: string; child: ReturnType<typeof spawn>; group: ReturnType<typeof commandGroup>; confirmed: Time | undefined; command: Identity | null;
  forwarded: boolean; terminated: boolean; cleaned: boolean; escalating: boolean; escalation: NodeJS.Timeout | undefined;
  finishing: AbortController; start: ((state: State) => void) | undefined; starting: Promise<unknown> | undefined;
};

function notify(id: string, value: object) {
  if (process.connected) process.send!({ id, ...value }, () => {});
}

function checkRegistration(id: string) {
  const registered = entry(readState(), id).runner;
  const self = identity(process.pid);
  if (registered?.pid !== self.pid || registered.start !== self.start || registered.group !== self.pid) invalid("runner registration mismatch");
}

type WorkerNodeEnv = { NODE_OPTIONS?: string; NODE_V8_COVERAGE?: string };

function readVariable(fd: number) {
  let value: string;
  try {
    value = readFileSync(fd, "utf8");
    closeSync(fd);
  } catch {
    invalid("worker options unavailable");
  }
  if (value === "\n") return;
  if (!value.startsWith("=") || !value.endsWith("\n") || value.includes("\0")) invalid("worker options unavailable");
  return value.slice(1, -1);
}

export function workerNodeOptions(args: string[]): WorkerNodeEnv | undefined {
  if (args[0] !== "--worker-node-env") return;
  args.shift();
  return { NODE_OPTIONS: readVariable(3), NODE_V8_COVERAGE: readVariable(4) };
}

export function workerEnvironment(nodeOptions?: WorkerNodeEnv) {
  return nodeOptions ? { ...process.env, ...nodeOptions } : process.env;
}

function spawnCommand(id: string, argv: string[], nodeOptions?: WorkerNodeEnv): Supervision {
  const [executable, ...args] = argv;
  const child = spawn(executable, args, { detached: true, stdio: "inherit", env: workerEnvironment(nodeOptions) });
  let confirmed: Time | undefined;
  if (child.pid !== undefined) {
    confirmed = now();
    notify(id, { type: "started", pid: child.pid, started: confirmed });
  }
  const supervision: Supervision = {
    observation: new AbortController(),
    id, child, group: commandGroup(child.pid, () => supervision.command), confirmed, command: null,
    forwarded: false, terminated: false, cleaned: false, escalating: false, escalation: undefined,
    finishing: new AbortController(), start: undefined, starting: undefined
  };
  return supervision;
}

function escalateLater(supervision: Supervision) {
  clearTimeout(supervision.escalation);
  supervision.escalation = setTimeout(() => {
    supervision.escalating = true;
    supervision.group.escalate().catch(warn);
  }, TERM_GRACE_MS);
}

function forward(supervision: Supervision, signal: NodeJS.Signals) {
  if (supervision.forwarded) return;
  supervision.observation.abort();
  supervision.forwarded = true;
  supervision.terminated ||= signal === "SIGTERM";
  if (!supervision.cleaned) supervision.group.deliver(signal);
  if (!supervision.cleaned && !supervision.escalation) escalateLater(supervision);
}

function terminate(supervision: Supervision) {
  if (supervision.terminated) return;
  supervision.terminated = true;
  supervision.group.deliver("SIGTERM");
  if (!supervision.escalating) escalateLater(supervision);
}

function markCleaned(supervision: Supervision) {
  supervision.cleaned = true;
  clearTimeout(supervision.escalation);
  notify(supervision.id, { type: "cleaned" });
}

function handleControl(supervision: Supervision, control: { id: string; type: string; signal: NodeJS.Signals }) {
  if (control.id !== supervision.id) return;
  if (control.type === "cancel" && interrupts.some(signal => signal === control.signal)) {
    forward(supervision, control.signal);
    writeWhenFree(state => { entry(state, supervision.id).cancellation ??= control.signal; }).catch(warn);
  }
  if (control.type === "settled" && process.connected) process.disconnect();
}

function recordSpawn(supervision: Supervision, logs: string[] = []) {
  const { id, child } = supervision;
  const at = supervision.confirmed ?? now();
  if (supervision.confirmed === undefined) notify(id, { type: "started", pid: child.pid, started: at });
  try {
    const listed = processSnapshot().find(row => row.pid === child.pid);
    supervision.command = listed ? { pid: listed.pid, group: listed.group, start: listed.start } : null;
  } catch (error) { warn(error); }
  if (supervision.command) notify(id, { type: "command", command: supervision.command });
  observe({
    id, phase: "queued", started: at, now, signal: supervision.observation.signal, command: supervision.command,
    sources: [1, 2, ...logs], publish: localEvents(id, replaceJson)
  }).catch(() => warn("watchdog observation unavailable"));
  supervision.start = state => recordStart(state, entry(state, id), at, child.pid ?? null, supervision.command);
  supervision.starting = writeWhenFree(supervision.start, supervision.finishing.signal).catch(warn);
}

function recordOutcome(supervision: Supervision, result: Result, finish?: Time) {
  return writeWhenFree(state => {
    supervision.start?.(state);
    const run = entry(state, supervision.id);
    run.result = result;
    if (finish) recordFinish(state, run, finish);
  }).catch(warn);
}

async function report(supervision: Supervision, result: Result, finish?: Time) {
  supervision.observation.abort();
  supervision.finishing.abort();
  notify(supervision.id, { type: "result", result, finish });
  const cleanup = supervision.group.remaining();
  if (cleanup) terminate(supervision);
  else markCleaned(supervision);
  await supervision.starting;
  const writing = recordOutcome(supervision, result, finish);
  if (cleanup) {
    while (supervision.group.remaining()) await supervision.group.pause();
    markCleaned(supervision);
  }
  await writing;
  notify(supervision.id, { type: "settle" });
}

async function runner(id: string) {
  if (!process.send || !process.connected) invalid("runner requires private IPC");
  process.once("message", (message: { id: string; type: string; argv: string[]; nodeOptions?: WorkerNodeEnv; logs?: string[] }) => {
    if (message.id !== id || message.type !== "start") invalid("invalid runner permission");
    checkRegistration(id);
    const supervision = spawnCommand(id, message.argv, message.nodeOptions);
    for (const signal of interrupts) process.on(signal, () => {});
    process.on("message", control => handleControl(supervision, control));
    supervision.child.once("spawn", () => recordSpawn(supervision, message.logs));
    supervision.child.once("error", error => report(supervision, failure(error)).catch(warn));
    supervision.child.once("exit", (code, signal) => report(supervision, { launch: "started", code, signal, reason: null }, now()).catch(warn));
  });
  notify(id, { type: "ready", pid: process.pid });
}

async function launch(id: string, argv: string[], { cancellation, barrier, nodeOptions, logs }: { cancellation: AbortSignal; barrier?: Barrier; nodeOptions?: WorkerNodeEnv; logs?: string[] }): Promise<{ result: Result; cleaned: boolean; group: number | null; command: Identity | null; started: Time | null; finish: Time | null }> {
  let permission = false;
  let cleaned = false;
  let settled = false;
  let observed: Result | undefined;
  let started: Time | null = null;
  let finish: Time | null = null;
  let group: number | null = null;
  let command: Identity | null = null;
  let cause: unknown = "runner exited before reporting the command outcome";
  const child = fork(script, ["--runner", id], { detached: true, stdio: ["inherit", "inherit", "inherit", "ipc"], execArgv: [] });
  const disconnected = new AbortController();
  if (!child.connected) disconnected.abort();
  const registrationSignal = AbortSignal.any([cancellation, disconnected.signal]);
  let registering: Promise<void> | undefined;
  function disconnect(error: unknown) {
    cause = error;
    disconnected.abort();
    if (child.connected) child.disconnect();
  }
  function cancel() {
    if (permission && child.connected) {
      child.send({ id, type: "cancel", signal: cancellation.reason }, error => { if (error) disconnect(error); });
    } else disconnect(cancellation.reason);
  }
  async function register(pid: number) {
    try {
      if (pid !== child.pid) invalid("runner PID mismatch");
      if (barrier) await barrier("ready", pid);
      cancellation.throwIfAborted();
      if (!child.connected || disconnected.signal.aborted) return;
      const who = identity(pid);
      if (who.group !== who.pid) invalid("runner did not create its group");
      if (!await writeWhenFree(state => { entry(state, id).runner = who; }, registrationSignal)) return;
      if (barrier) await barrier("registered", pid);
      cancellation.throwIfAborted();
      if (!child.connected || disconnected.signal.aborted) return;
      permission = true;
      child.send({ id, type: "start", argv, nodeOptions, logs }, error => { if (error) disconnect(error); });
      if (barrier) await barrier("permitted", pid);
    } catch (error) { disconnect(error); }
  }
  cancellation.addEventListener("abort", cancel, { once: true });
  const collected = new Promise<void>(resolve => {
    let exited = false;
    let ipcDisconnected = !child.connected;
    const done = () => { if (exited && ipcDisconnected) resolve(); };
    child.once("error", error => {
      cause = error;
      if (child.pid === undefined) {
        disconnected.abort();
        resolve();
      }
    });
    child.once("exit", () => { exited = true; disconnected.abort(); done(); });
    child.once("disconnect", () => { ipcDisconnected = true; disconnected.abort(); done(); });
  });
  child.on("message", (message: { id: string; type: string; pid: number; result: Result; command?: Identity; started?: Time; finish?: Time }) => {
    try {
      if (message.id !== id) invalid("runner token mismatch");
      if (message.type === "ready" && !registering) {
        registering = register(message.pid);
      } else if (message.type === "started") {
        group = message.pid;
        started = message.started ?? null;
      } else if (message.type === "command") {
        command = message.command ?? null;
      } else if (message.type === "result") {
        observed = message.result;
        finish = message.finish ?? null;
      } else if (message.type === "cleaned") {
        cleaned = true;
      } else if (message.type === "settle") {
        cleaned = true;
        settled = true;
        child.send({ id, type: "settled" }, error => { if (error) disconnect(error); });
      }
    } catch (error) { disconnect(error); }
  });
  const waiting = new AbortController();
  const reclaiming = reclaimAbandonedLock(waiting.signal);
  await collected;
  waiting.abort();
  await Promise.all([registering, reclaiming]);
  cancellation.removeEventListener("abort", cancel);
  if (permission && !cleaned && !settled) {
    if (group === null || command === null) {
      try {
        const current = entry(readState(), id);
        group ??= current.commandPid;
        command ??= current.command;
      } catch (error) { warn(error); }
    }
    if (group !== null) {
      const commandPid = group;
      await writeWhenFree(state => recordGroup(entry(state, id), commandPid, command)).catch(warn);
      await finishCleanup(group, command);
      cleaned = true;
    }
  }
  if (observed) return { result: observed, cleaned, group, command, started, finish };
  if (permission) {
    try { observed = entry(readState(), id).result ?? undefined; } catch (error) { warn(error); }
  }
  return { result: observed ?? failure(cause, { uncertain: permission }), cleaned, group, command, started, finish };
}

const isBusy = (error: unknown) => error instanceof Error && error.message.startsWith(LOCK_BUSY);

async function unlessBusyAsync<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    if (isBusy(error)) return null;
    throw error;
  }
}

const NOT_STARTED_WRITE_MS = 3000;
const MAX_RESERVATIONS = 2;

export const backoff = (count: number, signal?: AbortSignal) => delay(Math.min(1000, 50 * 2 ** count), undefined, { signal });

async function writeWhenFree(record: (state: State) => void, signal?: AbortSignal) {
  for (let attempt = 0; !signal?.aborted; attempt++) {
    if (await unlessBusyAsync(() => mutateAsync(state => { record(state); return true; }, signal))) return true;
    await backoff(attempt, signal).catch(() => {});
  }
  return false;
}

async function reclaimAbandonedLock(stop: AbortSignal) {
  let failing = false;
  for (let attempt = 0; !stop.aborted; attempt++) {
    await backoff(attempt, stop).catch(() => {});
    if (stop.aborted || abandonedLockTokens.size === 0) continue;
    try {
      if (await unlessBusyAsync(() => withLockAsync(join(dir(), "lock"), () => true, stop))) failing = false;
    } catch (error) {
      if (!failing) warn(error);
      failing = true;
    }
  }
}

function outerRun(active: Run[], listed: Listed[]) {
  const live = new Map(listed.map(row => [row.pid, row]));
  const self = live.get(process.pid);
  const above = new Set<Listed>();
  for (const origin of self ? [self.parent, self.group] : []) {
    for (let row = live.get(origin); row && !above.has(row); row = live.get(row.parent)) above.add(row);
  }
  return active.find(({ runner }) => runner && [...above].some(row => row.pid === runner.pid && row.start === runner.start));
}

async function admit({ id, label, caller }: { id: string; label: string; caller: Identity }, clock: Clock, signal: AbortSignal, joining: () => void) {
  let previous: Sample | null = null;
  let windows: Window[] = [];
  let generation: string | null = null;
  let arrived = false;
  let uninspected = false;
  for (;;) {
    signal.throwIfAborted();
    const reading = previous ? sample(clock) : null;
    let samplingReason: string | null = null;
    if (reading && previous) {
      const window = measure(previous, reading);
      if (typeof window === "string") samplingReason = window;
      windows = typeof window === "string" || window.utilization >= policy.threshold ? [] : [...windows, window].slice(-2);
    }
    let inspection: unknown;
    const decide = () => mutateAsync(state => {
      let cleared: Run[];
      let listed: Listed[] = [];
      try {
        cleared = reconcile(state, () => listed = processSnapshot());
      } catch (error) {
        if (!arrived) throw error;
        inspection = error;
        return null;
      }
      const current = clock.now();
      if (!arrived) {
        const outer = outerRun(state.active, listed);
        if (outer) invalid(`started inside queued run "${outer.label}" (${outer.id}), which keeps its place until its command exits`);
        joining();
        state.active.push({ id, label, cwd: process.cwd(), arrivedAt: current.wall, caller, runner: null,
          ordinal: state.nextOrdinal++, reservedAt: null, waitingAt: null, admission: null, samplingReason: null,
          transitions: [], applied: null, startMono: null, durationMs: null, endedAt: null, finishedAt: null, clearedAt: null, cancellation: null, startedAt: null, commandPid: null, command: null, ownership: null, result: null });
      }
      const run = entry(state, id);
      run.samplingReason = samplingReason;
      const active = state.active.filter(other => other.reservedAt !== null);
      const first = state.active.find(other => other.reservedAt === null);
      const sameGeneration = generation === (state.lastReservation?.id ?? null);
      if (!sameGeneration) windows = [];
      if (first === run && (!active.length || (active.length < MAX_RESERVATIONS && active.every(other => other.startedAt !== null) && qualifies(windows, state.lastStart, current)))) {
        run.reservedAt = current.wall;
        run.applied = { ...policy };
        run.admission = active.length ? windows : "floor";
        state.lastReservation = { id, at: current.wall };
        return { admitted: true, sameGeneration, cleared };
      }
      if (run.waitingAt === null) {
        run.waitingAt = current.wall;
        transition(state, run, "waiting", current.wall);
      }
      generation = state.lastReservation?.id ?? null;
      return { admitted: false, sameGeneration, cleared };
    }, signal, { skipUnchanged: true });
    const decision = await (arrived ? unlessBusyAsync(decide) : decide().catch(error => {
      if (isBusy(error)) signal.throwIfAborted();
      throw error;
    }));
    if (decision) uninspected = false;
    else if (inspection !== undefined && !uninspected) {
      uninspected = true;
      warn(inspection);
    }
    if (!decision) {
      previous = reading;
      await clock.wait(signal);
      continue;
    }
    for (const run of decision.cleared) process.stderr.write("heavy-run cleared: " + run.label + " (" + run.id + ")\n");
    if (decision.admitted) return;
    if (!arrived) process.stderr.write("heavy-run waiting: " + label + "\n");
    arrived = true;
    previous = decision.sameGeneration && reading ? reading : sample(clock);
    await clock.wait(signal);
  }
}

export async function run({ label, receipt, argv, nodeOptions, logs }: { label: string; receipt: string; argv: string[]; nodeOptions?: WorkerNodeEnv; logs?: string[] }, { barrier, timing = clock }: { barrier?: Barrier; timing?: Clock } = {}): Promise<number> {
  const id = randomUUID();
  if (!label.trim() || !isAbsolute(receipt) || !argv[0]) invalid("expected a label, absolute receipt path and command");
  writeFileSync(receipt, JSON.stringify({ id, complete: false }), { flag: "wx", mode: 0o600 });
  const receiptIdentity = lstatSync(receipt);
  const control = new AbortController();
  const handlers = interrupts.map(signal => {
    const handler = () => control.abort(signal);
    process.on(signal, handler);
    return [signal, handler] as const;
  });
  let result: Result;
  let joined = false;
  let cleaned = false;
  let group: number | null = null;
  let command: Identity | null = null;
  let started: Time | null = null;
  let finish: Time | null = null;
  try {
    mkdirSync(dir(), { mode: 0o700, recursive: true });
    const caller = callerWithAncestors() ?? identity(process.pid);
    await admit({ id, label, caller }, timing, control.signal, () => { joined = true; });
    control.signal.throwIfAborted();
    ({ result, cleaned, group, command, started, finish } = await launch(id, argv, { cancellation: control.signal, barrier, nodeOptions, logs }));
  } catch (error) { result = failure(error); }
  for (let turn = 0; turn < 2 && result.launch === "not-started"; turn++) await new Promise(resolve => setImmediate(resolve));
  let unlisted: unknown = null;
  const conclude = (state: State) => {
    unlisted = null;
    const index = state.active.findIndex(run => run.id === id);
    if (index < 0) return;
    const run = state.active[index];
    run.result = result;
    run.cancellation ??= control.signal.reason ?? null;
    run.commandPid ??= group;
    run.command ??= command;
    if (started) recordStart(state, run, started, group, command);
    if (finish) recordFinish(state, run, finish);
    if (!cleaned && run.commandPid !== null) {
      try {
        if (groupMembers(run.commandPid, run.command).length > 0) return;
      } catch (error) {
        unlisted = error;
        return;
      }
    }
    state.active.splice(index, 1);
    retainTerminal(state, run, "finished", finish?.wall ?? Date.now());
  };
  try {
    if (result.launch !== "not-started") await writeWhenFree(conclude);
    else if (joined) await mutateAsync(conclude, AbortSignal.timeout(NOT_STARTED_WRITE_MS));
    for (let failures = 0; unlisted !== null; failures++) {
      if (failures === 0) warn(unlisted);
      if (result.launch === "not-started") break;
      await backoff(failures);
      await writeWhenFree(conclude);
    }
  } catch (error) { warn(error); }
  if (result.reason) warn(result.reason);
  let recorded = false;
  try {
    const current = lstatSync(receipt);
    if (current.dev !== receiptIdentity.dev || current.ino !== receiptIdentity.ino || JSON.parse(readFileSync(receipt, "utf8")).id !== id) invalid("receipt ownership changed");
    replaceJson(receipt, { id, complete: true, ...result, cancellation: control.signal.reason ?? null });
    recorded = true;
  } catch (error) { warn(error); }
  for (const [signal, handler] of handlers) process.removeListener(signal, handler);
  if (control.signal.aborted && result.launch === "not-started") return 128 + constants.signals[control.signal.reason as NodeJS.Signals];
  return result.code === 125 && !recorded ? 1 : status(result);
}

type Filter = { by: "since"; time: number } | { by: "after"; seq: number } | null;

function sinceTime(value: string) {
  const match = /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.exec(value);
  const time = Date.parse(value);
  if (!match || !Number.isFinite(time) || new Date(match[1]).toISOString().slice(0, 10) !== match[1]) invalid("expected an ISO timestamp with time zone for --since");
  return time;
}

function afterSeq(value: string) {
  const seq = Number(value);
  if (!/^(?:0|[1-9]\d*)$/.test(value) || !integer(seq)) invalid("expected a non-negative integer sequence for --after");
  return seq;
}

export function statusFilter(args: string[]): Filter {
  if (args.length === 0) return null;
  const [flag, value] = args;
  if (args.length === 2 && flag === "--since") return { by: "since", time: sinceTime(value) };
  if (args.length === 2 && flag === "--after") return { by: "after", seq: afterSeq(value) };
  invalid("expected status [--since <ISO time> | --after <seq>]");
}

function selected(run: Run, filter: Filter) {
  if (filter === null) return true;
  if (filter.by === "since") return run.endedAt! >= filter.time;
  return run.transitions.some(event => event.seq > filter.seq);
}

function historyComplete(state: State, filter: Filter) {
  if (filter?.by === "after") return state.discardedThroughSeq <= filter.seq;
  return state.discardedThroughTime === null || (filter !== null && state.discardedThroughTime < filter.time);
}

export function formatStatus({ state, cleared, snapshotTime }: { state: State; cleared: Run[]; snapshotTime: Time }, measurement: Window | string, filter: Filter) {
  const describe = (run: Run) => {
    const terminal = run.endedAt !== null;
    const phase = terminal ? (run.clearedAt !== null ? "cleared" : "finished")
      : run.reservedAt === null ? "waiting" : run.result ? "cleanup" : run.startedAt !== null ? "running" : "starting";
    const launch = run.result?.launch ?? (run.startedAt !== null ? "started" : run.runner ? "unknown" : "not-started");
    const elapsed = phase === "running" && run.startMono !== null && snapshotTime.mono >= run.startMono ? snapshotTime.mono - run.startMono : null;
    const measured = Array.isArray(run.admission) && !(terminal && launch === "not-started");
    return { id: run.id, label: run.label, cwd: run.cwd, ordinal: run.ordinal, phase, launch, arrivedAt: run.arrivedAt,
      waitingAt: run.waitingAt, reservedAt: run.reservedAt, startedAt: run.startedAt, finishedAt: run.finishedAt,
      endedAt: run.endedAt, clearedAt: run.clearedAt, durationMs: run.durationMs ?? elapsed, code: run.result?.code ?? null,
      signal: run.result?.signal ?? null, cancellation: run.cancellation, reason: run.result?.reason ?? run.ownership ?? run.samplingReason,
      settings: run.applied, admissionWindows: measured ? run.admission : null,
      admissionReason: measured ? "two low windows" : terminal && launch === "not-started" ? "never started"
        : run.admission === "floor" ? "floor" : "unavailable", transitions: run.transitions };
  };
  return { snapshotAt: snapshotTime.wall, storeId: state.storeId, highestSeq: state.highestSeq, discardedThroughSeq: state.discardedThroughSeq,
    discardedThroughTime: state.discardedThroughTime, historyComplete: historyComplete(state, filter),
    settings: policy, lastReservation: state.lastReservation, lastStart: state.lastStart, clearedIds: cleared.map(run => run.id),
    utilization: typeof measurement === "string" ? { window: null, reason: measurement } : { window: measurement, reason: null },
    active: state.active.map(describe), terminal: state.terminal.filter(run => selected(run, filter)).map(describe) };
}

async function statusReport(filter: Filter) {
  const before = sample(clock);
  await clock.wait();
  const window = measure(before, sample(clock));
  return formatStatus(reconciledSnapshot(), window, filter);
}

function readLogs(args: string[]) {
  const logs: string[] = [];
  while (args[0] === "--log" && isAbsolute(args[1] ?? "")) logs.push(args.splice(0, 2)[1]);
  return logs;
}

async function main(args: string[]): Promise<void> {
  if (args[0] === "status") {
    const filter = statusFilter(args.slice(1));
    process.stdout.on("error", (error: NodeJS.ErrnoException) => { if (error.code !== "EPIPE" && error.code !== "ENOTCONN") throw error; });
    process.stdout.write(JSON.stringify(await statusReport(filter)) + "\n");
    return;
  }
  if (args[0] === "--runner" && args.length === 2) return runner(args[1]);
  const command = args.shift();
  const nodeOptions = command === "run" ? workerNodeOptions(args) : undefined;
  const [labelFlag, label, receiptFlag, receipt, ...rest] = args;
  const logs = readLogs(rest);
  const [separator, ...argv] = rest;
  if (command !== "run" || labelFlag !== "--label" || receiptFlag !== "--receipt" || separator !== "--") invalid("expected run [--worker-node-env] --label <text> --receipt <absolute-path> [--log <absolute-path>]... -- <command> [args...]");
  process.exitCode = await run({ label, receipt, argv, nodeOptions, logs });
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try { return realpathSync(entry) === script; } catch { return false; }
}

if (isDirectRun()) {
  main(process.argv.slice(2)).catch(error => { warn(error); process.exitCode = process.argv[2] === "status" ? 2 : 125; });
}
