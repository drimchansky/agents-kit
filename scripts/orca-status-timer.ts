#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { chmodSync, closeSync, constants, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(import.meta.url);
const USAGE = [
  "usage: node scripts/orca-status-timer.ts arm --run <run-id> --at <iso-utc-instant> --orca <executable>",
  "       node scripts/orca-status-timer.ts status --run <run-id>",
  "       node scripts/orca-status-timer.ts cancel --run <run-id>",
].join("\n");
export const WAKE_MARKER = "agents-kit start-orca status-wake v1";
export const WAKE_SUBJECT = "agents-kit start-orca status wake";
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(?:timer\.json|claim|result\.json|migration|publishing|([1-9]\d*)\.(alive|migrating))$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const CLAIM_POLL_MS = 250;
const LEGACY_SLEEP_SLICE_MS = 60_000;
const SEND_TIMEOUT_MS = 60_000;
const STOP_WAIT_MS = 2_000;
const STOP_POLL_MS = 50;
const READY_WAIT_MS = 2_000;
const READY_POLL_MS = 15;
const OUTPUT_MAX_CHARS = 4096;

export class Exit extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

function fail(message: string): never {
  throw new Exit(2, message);
}

type Claim = "send" | "cancel";
type TimerState = "pending" | "lost" | "sending" | "sent" | "failed" | "cancelled";
type ProcessOutcome = "stopped" | "still-running" | "not-running" | "untouched";

interface TimerRecord {
  readonly run: string;
  readonly token: string;
  readonly at: string;
  readonly armedAt: string;
  readonly pid: number;
  readonly orca: string;
}

interface StoredTimer extends TimerRecord {
  readonly version?: 2;
  readonly legacyPid?: number;
}

interface SendResult {
  readonly outcome: "sent" | "failed";
  readonly at: string;
  readonly status: number | null;
  readonly signal: string | null;
  readonly error: string | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface TimerView extends TimerRecord {
  readonly state: TimerState;
  readonly result: SendResult | null;
}

export type Command =
  | { readonly kind: "arm"; readonly run: string; readonly at: string; readonly orca: string }
  | { readonly kind: "status"; readonly run: string }
  | { readonly kind: "cancel"; readonly run: string }
  | { readonly kind: "fire" | "migrate"; readonly run: string; readonly token: string; readonly at: string; readonly orca: string };

function parseOptions(args: readonly string[], flags: readonly string[]): Map<string, string> {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (!flags.includes(flag)) fail(flag.startsWith("-") ? `unknown option ${flag}.\n${USAGE}` : `unexpected argument ${flag}.\n${USAGE}`);
    if (values.has(flag)) fail(`${flag} given twice.\n${USAGE}`);
    if (value === undefined) fail(`${flag} needs a value.\n${USAGE}`);
    values.set(flag, value);
  }
  for (const flag of flags) if (!values.has(flag)) fail(`${flag} is required.\n${USAGE}`);
  return values;
}

function runOption(options: ReadonlyMap<string, string>): string {
  const run = options.get("--run") ?? "";
  if (!RUN_ID.test(run)) fail(`--run takes an Orca Run id of letters, digits, _, or -, at most 128 characters, not ${run}.`);
  return run;
}

function instantOption(options: ReadonlyMap<string, string>): string {
  const value = options.get("--at") ?? "";
  const at = new Date(value);
  if (!ISO_INSTANT.test(value) || !Number.isFinite(at.getTime()) || at.toISOString() !== value.replace(/(?<!\.\d{3})Z$/, ".000Z")) {
    fail(`--at takes an ISO UTC instant such as 2026-01-01T12:15:00Z, not ${value}.`);
  }
  return at.toISOString();
}

function orcaOption(options: ReadonlyMap<string, string>): string {
  const orca = options.get("--orca") ?? "";
  if (orca.length === 0) fail("--orca takes the Orca executable.");
  return orca;
}

export function parseArgs(argv: readonly string[], now: Date): Command {
  const [command, ...rest] = argv;
  switch (command) {
    case "arm": {
      const options = parseOptions(rest, ["--run", "--at", "--orca"]);
      const at = instantOption(options);
      if (Date.parse(at) <= now.getTime()) fail(`--at must be in the future; ${at} is not after ${now.toISOString()}.`);
      return { kind: "arm", run: runOption(options), at, orca: orcaOption(options) };
    }
    case "status":
      return { kind: "status", run: runOption(parseOptions(rest, ["--run"])) };
    case "cancel":
      return { kind: "cancel", run: runOption(parseOptions(rest, ["--run"])) };
    case "fire":
    case "migrate": {
      const options = parseOptions(rest, ["--run", "--token", "--at", "--orca"]);
      const token = options.get("--token") ?? "";
      if (!TOKEN.test(token)) fail(`--token takes a timer token, not ${token}.`);
      return { kind: command, run: runOption(options), token, at: instantOption(options), orca: orcaOption(options) };
    }
    default:
      fail(USAGE);
  }
}

export function runDir(home: string, run: string): string {
  return join(home, ".local", "state", "agents-kit", "orca-status-timer", run);
}

function errorCode(err: unknown): string | undefined {
  return err instanceof Error && "code" in err && typeof err.code === "string" ? err.code : undefined;
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function ensureDir(dir: string): void {
  try {
    mkdirSync(dir, { recursive: true, mode: DIR_MODE });
    chmodSync(dir, DIR_MODE);
  } catch (err) {
    fail(`cannot prepare timer state ${dir}: ${describe(err)}`);
  }
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    if (errorCode(err) === "ENOENT") return null;
    fail(`cannot read timer state ${path}: ${describe(err)}`);
  }
}

function readJson(path: string): unknown {
  const text = readText(path);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    fail(`timer state ${path} is not valid JSON.`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readTimer(dir: string, token: string): StoredTimer | null {
  const value = readJson(join(dir, `${token}.timer.json`));
  if (value === null) return null;
  if (!isRecord(value) || typeof value.run !== "string" || value.token !== token || typeof value.at !== "string"
    || typeof value.armedAt !== "string" || typeof value.pid !== "number" || !Number.isSafeInteger(value.pid) || value.pid <= 0 || typeof value.orca !== "string"
    || (value.version !== undefined && value.version !== 2)) {
    fail(`timer state ${join(dir, `${token}.timer.json`)} is malformed.`);
  }
  const record = { run: value.run, token, at: value.at, armedAt: value.armedAt, pid: value.pid, orca: value.orca };
  if (value.version === 2) return { ...record, version: 2 };
  const migrated = readJson(join(dir, `${token}.migration`));
  if (migrated === null) return { ...record, legacyPid: value.pid };
  if (typeof migrated !== "number" || !Number.isSafeInteger(migrated) || migrated <= 0) fail(`invalid migrated PID for timer ${token}.`);
  return { ...record, version: 2, pid: migrated, legacyPid: value.pid };
}

function readCurrentToken(dir: string): string | null {
  const value = readJson(join(dir, "current.json"));
  if (value === null) return null;
  if (!isRecord(value) || typeof value.token !== "string" || !TOKEN.test(value.token)) fail(`timer state ${join(dir, "current.json")} is malformed.`);
  return value.token;
}

function readCurrent(dir: string): StoredTimer | null {
  let token = readCurrentToken(dir);
  while (token !== null) {
    const record = readTimer(dir, token);
    if (record !== null) return record;
    const next = readCurrentToken(dir);
    if (next === token) fail(`timer state ${dir} names current token ${token} without its record.`);
    token = next;
  }
  return null;
}

function readClaim(dir: string, token: string): Claim | null {
  const text = readText(join(dir, `${token}.claim`));
  if (text === null) return null;
  if (text === "send" || text === "cancel") return text;
  fail(`timer claim ${join(dir, `${token}.claim`)} is malformed.`);
}

function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function readResult(dir: string, token: string): SendResult | null {
  const path = join(dir, `${token}.result.json`);
  const value = readJson(path);
  if (value === null) return null;
  if (!isRecord(value)) fail(`timer result ${path} is malformed.`);
  const { outcome, at, status, signal, error, stdout, stderr } = value;
  if ((outcome !== "sent" && outcome !== "failed") || typeof at !== "string" || (status !== null && typeof status !== "number")
    || !nullableString(signal) || !nullableString(error) || typeof stdout !== "string" || typeof stderr !== "string") {
    fail(`timer result ${path} is malformed.`);
  }
  return { outcome, at, status, signal, error, stdout, stderr };
}

function writeAtomic(dir: string, name: string, text: string): void {
  const temporary = join(dir, `.tmp-${randomUUID()}`);
  try {
    writeFileSync(temporary, text, { mode: FILE_MODE, flag: "wx" });
    renameSync(temporary, join(dir, name));
  } catch (err) {
    rmSync(temporary, { force: true });
    fail(`cannot write timer state ${join(dir, name)}: ${describe(err)}`);
  }
}

function writeOnce(dir: string, name: string, text: string): boolean {
  const temporary = join(dir, `.tmp-${randomUUID()}`);
  try {
    writeFileSync(temporary, text, { mode: FILE_MODE, flag: "wx" });
    linkSync(temporary, join(dir, name));
    return true;
  } catch (err) {
    if (errorCode(err) === "EEXIST") return false;
    fail(`cannot create timer state ${join(dir, name)}: ${describe(err)}`);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function alivePath(dir: string, token: string, pid: number): string {
  return join(dir, `${token}.${pid}.alive`);
}

function registrationName(token: string, pid: number): string {
  return `${token}.${pid}.migrating`;
}

export function isOwnedRunning(dir: string, record: Pick<TimerRecord, "token" | "pid">): boolean {
  const path = alivePath(dir, record.token, record.pid);
  try {
    if (!lstatSync(path).isFIFO()) return false;
    closeSync(openSync(path, constants.O_WRONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW));
    return true;
  } catch (err) {
    const code = errorCode(err);
    if (code === "ENOENT" || code === "ENXIO") return false;
    fail(`cannot probe timer endpoint ${path}: ${describe(err)}`);
  }
}

function probePid(pid: number): "signalable" | "unsignalable" | "gone" {
  try {
    process.kill(pid, 0);
    return "signalable";
  } catch (err) {
    const code = errorCode(err);
    if (code === "ESRCH") return "gone";
    if (code === "EPERM") return "unsignalable";
    fail(`cannot check timer process ${pid}: ${describe(err)}`);
  }
}

function isPidAlive(pid: number): boolean {
  return probePid(pid) !== "gone";
}

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function stopProcess(dir: string, record: TimerRecord): ProcessOutcome {
  if (!isOwnedRunning(dir, record)) return "not-running";
  for (let waited = 0; waited < STOP_WAIT_MS; waited += STOP_POLL_MS) {
    pause(STOP_POLL_MS);
    if (!isOwnedRunning(dir, record)) return "stopped";
  }
  return "still-running";
}

function isLegacySendActive(dir: string, token: string, pid: number): boolean {
  const claimedAt = lstatSync(join(dir, `${token}.claim`)).mtimeMs;
  return Date.now() < claimedAt + SEND_TIMEOUT_MS && probePid(pid) === "signalable";
}

function listState(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch (err) {
    fail(`cannot list timer state ${dir}: ${describe(err)}`);
  }
}

function isMigrationStarting(dir: string, token: string): boolean {
  return listState(dir).some((name) => {
    const match = TOKEN_FILE.exec(name);
    return match?.[1] === token && match[3] === "migrating" && isPidAlive(Number(match[2]));
  });
}

function view(dir: string, { version, legacyPid, ...record }: StoredTimer): TimerView {
  const claim = readClaim(dir, record.token);
  const result = readResult(dir, record.token);
  const state: TimerState = claim === "cancel" ? "cancelled"
    : result !== null ? result.outcome
    : claim === "send" && legacyPid !== undefined && isLegacySendActive(dir, record.token, legacyPid) ? "sending"
    : isOwnedRunning(dir, record) ? (claim === "send" ? "sending" : "pending")
    : !version && claim === null && Date.now() < Date.parse(record.at) && (isPidAlive(record.pid) || isMigrationStarting(dir, record.token)) ? "pending"
    : "lost";
  return { ...record, state, result };
}

function cancelTimer(dir: string, record: StoredTimer): { readonly timer: TimerView; readonly process: ProcessOutcome } {
  const outcome: ProcessOutcome = writeOnce(dir, `${record.token}.claim`, "cancel") ? stopProcess(dir, record) : "untouched";
  return { timer: view(dir, record), process: outcome };
}

function prune(dir: string, current: string): void {
  const tokens = new Map<string, { readonly endpoints: number[]; readonly registrations: number[] }>();
  for (const name of listState(dir)) {
    const match = TOKEN_FILE.exec(name);
    if (match === null || match[1] === current) continue;
    const [, token, pid, kind] = match;
    const files = tokens.get(token) ?? { endpoints: [], registrations: [] };
    if (kind === "alive") files.endpoints.push(Number(pid));
    if (kind === "migrating") files.registrations.push(Number(pid));
    tokens.set(token, files);
  }
  for (const [token, { endpoints, registrations }] of tokens) {
    const pending = readJson(join(dir, `${token}.publishing`));
    if (pending !== null) {
      if (!isRecord(pending) || pending.token !== token || typeof pending.publisherPid !== "number"
        || !Number.isSafeInteger(pending.publisherPid) || pending.publisherPid <= 0) {
        fail(`invalid pending publication for timer ${token}.`);
      }
      if (isPidAlive(pending.publisherPid)) continue;
    }
    if (readCurrentToken(dir) === token) continue;
    for (const pid of registrations) rmSync(join(dir, registrationName(token, pid)), { force: true });
    for (const pid of endpoints) {
      if (!isOwnedRunning(dir, { token, pid }) && !isPidAlive(pid)) rmSync(alivePath(dir, token, pid), { force: true });
    }
    const record = readTimer(dir, token);
    if (record !== null && (record.legacyPid !== undefined || isOwnedRunning(dir, record) || isPidAlive(record.pid))) continue;
    for (const suffix of ["claim", "result.json", "timer.json", "migration", "publishing"]) rmSync(join(dir, `${token}.${suffix}`), { force: true });
  }
}

function launchDetached(args: readonly string[], publish?: (pid: number) => void): number {
  const child = spawn(process.execPath, [SCRIPT, ...args], { detached: true, stdio: publish ? ["ignore", "ignore", "ignore", "ipc"] : "ignore" });
  if (child.pid === undefined) fail("cannot launch the timer process.");
  child.unref();
  if (publish) {
    try {
      publish(child.pid);
    } finally {
      child.disconnect();
    }
  }
  return child.pid;
}

async function arm(home: string, command: Extract<Command, { kind: "arm" }>, now: Date) {
  const dir = runDir(home, command.run);
  ensureDir(dir);
  const previous = readCurrent(dir);
  let superseded: { readonly token: string; readonly state: TimerState; readonly process: ProcessOutcome } | null = null;
  if (previous !== null) {
    const before = view(dir, previous);
    if (before.state === "pending" || before.state === "sending" || before.state === "lost") {
      const cancelled = cancelTimer(dir, previous);
      superseded = { token: previous.token, state: cancelled.timer.state, process: cancelled.process };
    }
  }
  const token = randomUUID();
  const timer = { version: 2, run: command.run, token, at: command.at, armedAt: now.toISOString(), orca: command.orca } as const;
  const pid = launchDetached(["fire", "--run", command.run, "--token", token, "--at", command.at, "--orca", command.orca], (childPid) => {
    const name = `${token}.publishing`;
    const pending = join(dir, name);
    writeAtomic(dir, name, `${JSON.stringify({ token, publisherPid: process.pid })}\n`);
    try {
      writeAtomic(dir, `${token}.timer.json`, `${JSON.stringify({ ...timer, pid: childPid })}\n`);
      renameSync(pending, join(dir, "current.json"));
    } catch (err) {
      rmSync(pending, { force: true });
      fail(`cannot publish timer ${token}: ${describe(err)}`);
    }
  });
  const record = { ...timer, pid };
  prune(dir, token);
  const deadline = performance.now() + READY_WAIT_MS;
  while (performance.now() < deadline && !isOwnedRunning(dir, record) && isPidAlive(pid) && readResult(dir, token) === null) {
    await delay(Math.min(READY_POLL_MS, deadline - performance.now()));
  }
  return { timer: view(dir, record), superseded };
}

async function status(home: string, run: string) {
  const dir = runDir(home, run);
  let record = readCurrent(dir);
  if (record && !record.version && isAbsolute(record.orca)
    && readClaim(dir, record.token) === null && !readResult(dir, record.token) && !isOwnedRunning(dir, record)
    && !isPidAlive(record.pid) && Date.now() < Date.parse(record.at) + LEGACY_SLEEP_SLICE_MS) {
    const { token, at, orca } = record;
    launchDetached(["migrate", "--run", run, "--token", token, "--at", at, "--orca", orca], (pid) => writeAtomic(dir, registrationName(token, pid), ""));
    const deadline = performance.now() + READY_WAIT_MS;
    while (record?.token === token && !record.version && readClaim(dir, token) === null && isMigrationStarting(dir, token) && performance.now() < deadline) {
      await delay(READY_POLL_MS);
      record = readCurrent(dir);
    }
    record = readCurrent(dir);
  }
  return { run, timer: record === null ? null : view(dir, record) };
}

function cancel(home: string, run: string) {
  const dir = runDir(home, run);
  const record = readCurrent(dir);
  if (record === null) return { run, timer: null, process: null };
  return { run, ...cancelTimer(dir, record) };
}

export function wakeBody(run: string, token: string): string {
  return `${WAKE_MARKER}\nrun: ${run}\ntoken: ${token}`;
}

function clip(text: string | null | undefined): string {
  if (typeof text !== "string") return "";
  return text.length > OUTPUT_MAX_CHARS ? text.slice(text.length - OUTPUT_MAX_CHARS) : text;
}

async function fire(home: string, command: Extract<Command, { token: string }>): Promise<SendResult | null> {
  if (process.connected) await once(process, "disconnect");
  const dir = runDir(home, command.run);
  try {
    return await holdEndpoint(dir, command);
  } finally {
    if (command.kind === "migrate") rmSync(join(dir, registrationName(command.token, process.pid)), { force: true });
  }
}

async function holdEndpoint(dir: string, command: Extract<Command, { token: string }>): Promise<SendResult | null> {
  ensureDir(dir);
  const path = alivePath(dir, command.token, process.pid);
  const fifo = spawnSync("mkfifo", ["-m", "600", path], { encoding: "utf8" });
  if (fifo.status !== 0) fail(`cannot create timer endpoint ${path}: ${fifo.error?.message ?? (fifo.stderr?.trim() || fifo.signal || fifo.status)}`);
  let reader: number | undefined;
  try {
    reader = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    if (command.kind === "migrate") {
      if (readCurrentToken(dir) !== command.token || readClaim(dir, command.token) !== null) return null;
      if (!writeOnce(dir, `${command.token}.migration`, String(process.pid))) return null;
    }
    const deadline = Date.parse(command.at);
    while (readCurrentToken(dir) === command.token && readClaim(dir, command.token) === null) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return sendWake(dir, command);
      await delay(Math.min(remaining, CLAIM_POLL_MS));
    }
    return null;
  } finally {
    if (reader !== undefined) closeSync(reader);
    rmSync(path, { force: true });
  }
}

function sendWake(dir: string, command: Extract<Command, { token: string }>): SendResult | null {
  if (readCurrentToken(dir) !== command.token) return null;
  if (!writeOnce(dir, `${command.token}.claim`, "send")) return null;
  if (readCurrentToken(dir) !== command.token) return null;
  const sent = spawnSync(command.orca, [
    "orchestration", "send",
    "--to", `run:${command.run}`,
    "--subject", WAKE_SUBJECT,
    "--body", wakeBody(command.run, command.token),
    "--json",
  ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: SEND_TIMEOUT_MS });
  const result: SendResult = {
    outcome: sent.error === undefined && sent.status === 0 ? "sent" : "failed",
    at: new Date().toISOString(),
    status: sent.status,
    signal: sent.signal,
    error: sent.error === undefined ? null : describe(sent.error),
    stdout: clip(sent.stdout),
    stderr: clip(sent.stderr),
  };
  writeAtomic(dir, `${command.token}.result.json`, `${JSON.stringify(result)}\n`);
  return result;
}

function report(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

async function main(argv: readonly string[]): Promise<void> {
  process.stdout.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code !== "EPIPE" && err.code !== "ENOTCONN") throw err;
  });
  const command = parseArgs(argv, new Date());
  switch (command.kind) {
    case "arm":
      report(await arm(homedir(), command, new Date()));
      return;
    case "status":
      report(await status(homedir(), command.run));
      return;
    case "cancel":
      report(cancel(homedir(), command.run));
      return;
    case "fire":
    case "migrate": {
      const result = await fire(homedir(), command);
      if (result?.outcome === "failed") {
        throw new Exit(1, `wake for run ${command.run} token ${command.token} was not sent: ${result.error ?? `status ${result.status ?? result.signal}`}`);
      }
      return;
    }
    default:
      command satisfies never;
  }
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === SCRIPT;
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    const exit = err instanceof Exit ? err : new Exit(2, `orca-status-timer failed: ${describe(err)}`);
    console.error(`[orca-status-timer] ${exit.message}`);
    process.exitCode = exit.code;
  });
}
