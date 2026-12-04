import { execFileSync, fork, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { constants, cpus, homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

type Identity = { pid: number; start: string; group: number };
type Result = { launch: "started" | "not-started" | "unknown"; code: number | null; signal: NodeJS.Signals | null; reason: string | null };
type Run = {
  id: string; label: string; cwd: string; arrivedAt: number; caller: Identity; runner: Identity | null;
  ordinal: number; waitingAt: number | null; reservedAt: number | null; admission: "floor" | Window[] | null; samplingReason: string | null;
  cancellation: NodeJS.Signals | null; startedAt: number | null; commandPid: number | null; result: Result | null;
};
type Time = { wall: number; mono: number };
type Cpu = Pick<ReturnType<typeof cpus>[number], "model" | "times">;
type Sample = { time: Time; cores: Cpu[] | null };
type Window = { from: Time; to: Time; utilization: number };
type State = {
  active: Run[]; terminal: Run[]; nextOrdinal: number; lastReservation: { id: string; at: number } | null; lastStart: Time | null;
};
export const policy = { intervalMs: 5000, threshold: 0.8, spacingMs: 30000 } as const;
const now = (): Time => ({ wall: Date.now(), mono: Number(process.hrtime.bigint() / 1_000_000n) });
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
  return current.mono - lastStart.mono >= policy.spacingMs
    && first.from.mono >= lastStart.mono && first.to.mono === last.from.mono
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

interface LockOwner {
  readonly pid: number;
  readonly at: string;
  readonly token: string;
}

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

function breakStaleLock(dir: string): boolean {
  const owner = readOwner(dir);
  if (owner === null || alive(owner.pid)) return false;
  const record = join(dir, "owner.json");
  const claim = join(dir, `claim-${process.pid}-${randomUUID()}.json`);
  try {
    renameSync(record, claim);
  } catch (err) {
    if (["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) return false;
    throw err;
  }
  if (readOwnerFile(claim)?.token !== owner.token) {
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

function removeLock(dir: string): void {
  const aside = `${dir}.stale-${process.pid}-${randomUUID()}`;
  try {
    renameSync(dir, aside);
  } catch {
    return;
  }
  rmSync(aside, { recursive: true, force: true });
}

function withLock<T>(dir: string, work: () => T): T {
  const owner: LockOwner = { pid: process.pid, at: new Date().toISOString(), token: randomUUID() };
  const staged = `${dir}.new-${process.pid}-${owner.token}`;
  try {
    mkdirSync(staged, { mode: 0o700 });
    writeFileSync(join(staged, "owner.json"), JSON.stringify(owner), { flag: "wx", mode: 0o600 });
  } catch (err) {
    rmSync(staged, { recursive: true, force: true });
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
    if (!held) rmSync(staged, { recursive: true, force: true });
  }
  if (!held) {
    const holder = readOwner(dir);
    const detail = holder === null ? "no readable owner record, which another process may be reclaiming" : `pid ${holder.pid} since ${holder.at}`;
    invalid(`heavy-run queue is busy: ${dir} is held by ${detail}. Retry shortly; remove the lock only if that process is gone.`);
  }
  try {
    return work();
  } finally {
    if (readOwner(dir)?.token === owner.token) removeLock(dir);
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

function readState(): State {
  const path = join(dir(), "state.json");
  try {
    const state = JSON.parse(readFileSync(path, "utf8"));
    if (!Array.isArray(state.active) || !Array.isArray(state.terminal)) invalid("invalid heavy-run state");
    return state;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { active: [], terminal: [], nextOrdinal: 1, lastReservation: null, lastStart: null };
    throw err;
  }
}

function mutate<T>(work: (state: State) => T): T {
  return withLock(join(dir(), "lock"), () => {
    const state = readState();
    const result = work(state);
    replaceJson(join(dir(), "state.json"), state);
    return result;
  });
}

function entry(state: State, id: string): Run {
  return state.active.find(run => run.id === id) ?? invalid("reservation is no longer active");
}

function identity(pid: number): Identity {
  const fields = execFileSync("ps", ["-p", String(pid), "-o", "pgid=,lstart="], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } }).trim();
  const match = /^(\d+)\s+(.+)$/.exec(fields);
  if (!match) invalid("cannot identify process " + pid);
  return { pid, group: Number(match[1]), start: match[2] };
}

function failure(reason: unknown, uncertain = false): Result {
  return { launch: uncertain ? "unknown" : "not-started", code: null, signal: null, reason: String(reason) };
}

function status(result: Result) {
  if (result.code !== null) return result.code;
  if (result.signal) return 128 + constants.signals[result.signal];
  return result.launch === "not-started" ? 125 : 1;
}

function warn(error: unknown) { process.stderr.write(String(error) + "\n"); }

const interrupts = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

function groupMembers(group: number): number[] {
  const snapshot = spawnSync("ps", ["-ax", "-o", "pid=,pgid=,stat="], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (snapshot.error) throw snapshot.error;
  if (snapshot.status !== 0) invalid("cannot inspect process groups: " + snapshot.stderr);
  const rows = snapshot.stdout;
  const members: number[] = [];
  for (const row of rows.trim().split("\n")) {
    const fields = /^(\d+)\s+(\d+)\s+(\S+)$/.exec(row.trim());
    if (!fields) invalid("unreadable process snapshot");
    if (Number(fields[1]) !== snapshot.pid && Number(fields[2]) === group && !fields[3].startsWith("Z")) members.push(Number(fields[1]));
  }
  return members;
}

async function runner(id: string) {
  if (!process.send || !process.connected) invalid("runner requires private IPC");
  const send = (value: object) => {
    if (process.connected) process.send!({ id, ...value }, () => {});
  };
  process.once("message", (message: { id: string; type: string; argv: string[] }) => {
    if (message.id !== id || message.type !== "start") invalid("invalid runner permission");
    const registered = entry(readState(), id).runner;
    const self = identity(process.pid);
    if (registered?.pid !== self.pid || registered.start !== self.start || registered.group !== self.pid) invalid("runner registration mismatch");
    const [executable, ...args] = message.argv;
    const child = spawn(executable, args, { stdio: "inherit" });
    let forwarded = false;
    let escalation: NodeJS.Timeout | undefined;
    const remaining = () => groupMembers(self.group).some(pid => pid !== self.pid);
    const stop = (signal: NodeJS.Signals) => {
      if (forwarded) return;
      forwarded = true;
      process.kill(-self.group, signal);
      escalation = setTimeout(() => {
        if (remaining()) process.kill(-self.group, "SIGKILL");
      }, 3000);
    };
    for (const signal of interrupts) process.on(signal, () => {});
    process.on("message", (control: { id: string; type: string; signal: NodeJS.Signals }) => {
      if (control.id !== id) return;
      if (control.type === "cancel" && interrupts.some(signal => signal === control.signal)) stop(control.signal);
      if (control.type === "settled" && process.connected) process.disconnect();
    });
    async function report(result: Result) {
      try { mutate(state => { entry(state, id).result = result; }); }
      catch (error) { warn(error); }
      send({ type: "result", result });
      if (remaining()) {
        stop("SIGTERM");
        while (remaining()) await delay(50);
      }
      clearTimeout(escalation);
      send({ type: "settle" });
    }
    child.once("spawn", () => {
      const confirmed = now();
      const startedAt = confirmed.wall;
      try {
        mutate(state => {
          Object.assign(entry(state, id), { commandPid: child.pid, startedAt });
          state.lastStart = confirmed;
        });
      } catch (error) { warn(error); }
      send({ type: "started", pid: child.pid, startedAt });
    });
    child.once("error", error => report(failure(error)));
    child.once("exit", (code, signal) => report({ launch: "started", code, signal, reason: null }));
  });
  send({ type: "ready", pid: process.pid });
}

async function launch(id: string, argv: string[], cancellation: AbortSignal, barrier?: Barrier): Promise<Result> {
  let permission = false;
  let observed: Result | undefined;
  let cause: unknown = "runner exited before reporting the command outcome";
  const child = fork(script, ["--runner", id], { detached: true, stdio: ["inherit", "inherit", "inherit", "ipc"], execArgv: [] });
  function disconnect(error: unknown) {
    cause = error;
    if (child.connected) child.disconnect();
  }
  function cancel() {
    if (permission && child.connected) {
      child.send({ id, type: "cancel", signal: cancellation.reason }, error => { if (error) disconnect(error); });
    } else disconnect(cancellation.reason);
  }
  cancellation.addEventListener("abort", cancel, { once: true });
  const collected = new Promise<void>(resolve => {
    child.once("error", error => {
      cause = error;
      if (child.pid === undefined) resolve();
    });
    child.once("exit", () => resolve());
  });
  child.on("message", async (message: { id: string; type: string; pid: number; result: Result }) => {
    try {
      if (message.id !== id) invalid("runner token mismatch");
      if (message.type === "ready" && !permission) {
        if (message.pid !== child.pid) invalid("runner PID mismatch");
        if (barrier) await barrier("ready", message.pid);
        cancellation.throwIfAborted();
        const who = identity(message.pid);
        if (who.group !== who.pid) invalid("runner did not create its group");
        mutate(state => { entry(state, id).runner = who; });
        if (barrier) await barrier("registered", message.pid);
        cancellation.throwIfAborted();
        permission = true;
        child.send({ id, type: "start", argv }, error => { if (error) disconnect(error); });
        if (barrier) await barrier("permitted", message.pid);
      } else if (message.type === "result") {
        observed = message.result;
      } else if (message.type === "settle") {
        child.send({ id, type: "settled" }, error => { if (error) disconnect(error); });
      }
    } catch (error) { disconnect(error); }
  });
  await collected;
  if (permission && child.signalCode === "SIGKILL" && child.pid) {
    try {
      for (let retry = 0; retry < 20 && groupMembers(child.pid).length; retry++) await delay(25);
    } catch (error) { warn(error); }
  }
  cancellation.removeEventListener("abort", cancel);
  if (observed) return observed;
  if (permission) {
    try { observed = entry(readState(), id).result ?? undefined; } catch (error) { warn(error); }
  }
  return observed ?? failure(cause, permission);
}

async function admit(id: string, label: string, caller: Identity, clock: Clock, signal: AbortSignal) {
  let previous: Sample | null = null;
  let windows: Window[] = [];
  let generation: string | null = null;
  let arrived = false;
  for (;;) {
    signal.throwIfAborted();
    const reading = previous ? sample(clock) : null;
    let samplingReason: string | null = null;
    if (reading && previous) {
      const window = measure(previous, reading);
      if (typeof window === "string") samplingReason = window;
      windows = typeof window === "string" || window.utilization >= policy.threshold ? [] : [...windows, window].slice(-2);
    }
    const decision = mutate(state => {
      const current = clock.now();
      if (!arrived) {
        state.active.push({ id, label, cwd: process.cwd(), arrivedAt: current.wall, caller, runner: null,
          ordinal: state.nextOrdinal++, reservedAt: null, waitingAt: null, admission: null, samplingReason: null,
          cancellation: null, startedAt: null, commandPid: null, result: null });
      }
      const run = entry(state, id);
      run.samplingReason = samplingReason;
      const active = state.active.filter(other => other.reservedAt !== null);
      const first = state.active.find(other => other.reservedAt === null);
      const sameGeneration = generation === (state.lastReservation?.id ?? null);
      if (!sameGeneration) windows = [];
      if (first === run && (!active.length || (active.every(other => other.startedAt !== null) && qualifies(windows, state.lastStart, current)))) {
        run.reservedAt = current.wall;
        run.admission = active.length ? windows : "floor";
        state.lastReservation = { id, at: current.wall };
        return { admitted: true, sameGeneration };
      }
      run.waitingAt ??= current.wall;
      generation = state.lastReservation?.id ?? null;
      return { admitted: false, sameGeneration };
    });
    if (decision.admitted) return;
    if (!arrived) process.stderr.write("heavy-run waiting: " + label + "\n");
    arrived = true;
    previous = decision.sameGeneration && reading ? reading : sample(clock);
    await clock.wait(signal);
  }
}

export async function run(label: string, receipt: string, argv: string[], barrier?: Barrier, timing: Clock = clock): Promise<number> {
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
  try {
    mkdirSync(dir(), { mode: 0o700, recursive: true });
    const caller = identity(process.pid);
    await admit(id, label, caller, timing, control.signal);
    control.signal.throwIfAborted();
    result = await launch(id, argv, control.signal, barrier);
  } catch (error) { result = failure(error); }
  try {
    mutate(state => {
      const index = state.active.findIndex(run => run.id === id);
      if (index < 0) return;
      const run = state.active[index];
      run.result = result;
      run.cancellation = control.signal.reason ?? null;
      if (run.runner && groupMembers(run.runner.group).length > 0) return;
      state.active.splice(index, 1);
      state.terminal.push(run);
    });
  } catch (error) { warn(error); }
  if (result.reason) warn(result.reason);
  try {
    const current = lstatSync(receipt);
    if (current.dev !== receiptIdentity.dev || current.ino !== receiptIdentity.ino || JSON.parse(readFileSync(receipt, "utf8")).id !== id) invalid("receipt ownership changed");
    replaceJson(receipt, { id, complete: true, ...result, cancellation: control.signal.reason ?? null });
  } catch (error) { warn(error); }
  for (const [signal, handler] of handlers) process.removeListener(signal, handler);
  if (control.signal.aborted && result.launch === "not-started") return 128 + constants.signals[control.signal.reason as NodeJS.Signals];
  return status(result);
}

async function main(args: string[]): Promise<void> {
  if (args[0] === "--runner" && args.length === 2) return runner(args[1]);
  const [command, labelFlag, label, receiptFlag, receipt, separator, ...argv] = args;
  if (command !== "run" || labelFlag !== "--label" || receiptFlag !== "--receipt" || separator !== "--") invalid("expected run --label <text> --receipt <absolute-path> -- <command> [args...]");
  process.exitCode = await run(label, receipt, argv);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => { warn(error); process.exitCode = 125; });
}
