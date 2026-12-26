#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { formatStatus, LOCK_BUSY, readSnapshot, reconciledSnapshot, replaceJson, withLockAsync } from "./heavy-run.ts";

const USAGE = "usage: node scripts/queue-report.ts check --new --interval-minutes <n> [--after <ID>] | check [--after <ID>] | watch [--after <ID>]";
const MINUTE_MS = 60_000;
const LONG_RUN_MS = 60 * MINUTE_MS;
const KEEP_MS = 60 * MINUTE_MS;
const MAX_TIME_MS = 8.64e15;
const PAGE_LENGTH = 8000;
const PIECE_LENGTH = 900;
const TIME_LENGTH = 40;
const RECORD_LOCK_ATTEMPTS = 10;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const LINE_ID = /^([0-9a-f]{8})-([1-9]\d*)$/;
const VARIABLE_TEXT = /["'].*["']|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\d+/gi;
const CLEAN_OUTCOME = "started|0|||false";

type Reading = ReturnType<typeof reconciledSnapshot>;
type State = Reading["state"];
type Snapshot = ReturnType<typeof formatStatus>;
type Run = Snapshot["active"][number];
type Text = readonly (string | number)[];

export type Command =
  | { readonly mode: "start"; readonly intervalMs: number; readonly after: string | null }
  | { readonly mode: "check" | "watch"; readonly after: string | null };

export interface Host {
  readonly record: string;
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly peek: () => State | null;
  readonly read: () => Reading;
}

interface Known {
  readonly seq: number;
  readonly isOpen: boolean;
  readonly outcome: string | null;
}

interface Line {
  readonly n: number;
  readonly text: Text;
  readonly isList?: true;
  readonly longRun?: string;
  readonly passedAt?: number;
}

interface Report {
  readonly tag: string;
  readonly startedAt: number;
  intervalMs: number;
  checkedAt: number | null;
  watch: string | null;
  store: { readonly id: string; readonly seq: number } | null;
  known: Record<string, Known> | null;
  list: string | null;
  longRuns: readonly string[];
  causes: readonly string[];
  lines: readonly Line[];
  last: number;
  shown: number;
  passed: number;
}

class LostRecord extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isKnown(value: unknown): value is Known {
  return isRecord(value) && isCount(value.seq) && typeof value.isOpen === "boolean" && (value.outcome === null || typeof value.outcome === "string");
}

function isLine(value: unknown): value is Line {
  return isRecord(value) && isCount(value.n) && Array.isArray(value.text) && value.text.every((part) => typeof part === "string" || isCount(part));
}

function isReport(value: unknown): value is Report {
  if (!isRecord(value) || !isCount(value.last) || !isCount(value.shown) || !isCount(value.passed)) return false;
  if (value.passed > value.shown || value.shown > value.last) return false;
  if (typeof value.tag !== "string" || !isCount(value.startedAt) || !isCount(value.intervalMs) || value.intervalMs === 0) return false;
  if (value.checkedAt !== null && !isCount(value.checkedAt)) return false;
  if (value.watch !== null && typeof value.watch !== "string") return false;
  if (value.store !== null && !(isRecord(value.store) && typeof value.store.id === "string" && isCount(value.store.seq))) return false;
  if (value.known !== null && !(isRecord(value.known) && Object.values(value.known).every(isKnown))) return false;
  if ((value.list !== null && typeof value.list !== "string") || !isStrings(value.longRuns) || !isStrings(value.causes)) return false;
  if (!Array.isArray(value.lines) || !value.lines.every(isLine)) return false;
  const numbers = [0, ...value.lines.map((line) => line.n)];
  return numbers.every((n, index) => index === 0 || n > numbers[index - 1]) && numbers[numbers.length - 1] <= value.last;
}

function load(file: string): Report | "missing" | "damaged" {
  try {
    const value: unknown = JSON.parse(readFileSync(file, "utf8"));
    return isReport(value) ? value : "damaged";
  } catch (err) {
    if (err instanceof SyntaxError) return "damaged";
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw err;
  }
}

function reopen(file: string): Report {
  const report = load(file);
  if (typeof report !== "string") return report;
  throw new LostRecord(`the queue record of this chat is ${report}, so earlier results may be missing. Stop the secretary and start it again to resume queue reports.`);
}

function dayOf(time: Date): string {
  return [time.getFullYear(), time.getMonth() + 1, time.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}

function timeText(at: number, now: number): string {
  const time = new Date(at);
  const clock = time.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
  return dayOf(time) === dayOf(new Date(now)) ? clock : `${dayOf(time)} ${clock}`;
}

function split(text: Text): Text[] {
  const pieces: (string | number)[][] = [[]];
  let length = 0;
  for (const part of text) {
    for (const unit of typeof part === "string" ? part : [part]) {
      const size = typeof unit === "string" ? unit.length : TIME_LENGTH;
      if (length + size > PIECE_LENGTH) {
        pieces.push([]);
        length = 0;
      }
      length += size;
      const piece = pieces[pieces.length - 1];
      const end = piece[piece.length - 1];
      if (typeof unit === "string" && typeof end === "string") piece[piece.length - 1] = end + unit;
      else piece.push(unit);
    }
  }
  return pieces;
}

function add(report: Report, text: Text, extra: Pick<Line, "isList" | "longRun"> = {}): void {
  const lines = split(text).map((piece, index) => ({ n: report.last + index + 1, text: piece, ...extra }));
  report.lines = [...report.lines, ...lines];
  report.last += lines.length;
}

function pending(report: Report): readonly Line[] {
  return report.lines.filter((line) => line.n > report.passed);
}

function skipThrough(report: Report, id: string | null, now: number): void {
  const match = LINE_ID.exec(id ?? "");
  const n = match !== null && match[1] === report.tag && Number(match[2]) <= report.shown ? Number(match[2]) : 0;
  const { passed } = report;
  if (n > passed) {
    report.lines = report.lines
      .filter((line) => line.n > passed || line.isList || now - (line.passedAt ?? 0) < KEEP_MS)
      .map((line) => (line.n > passed && line.n <= n ? { ...line, passedAt: now } : line));
  }
  report.passed = n;
}

function takePage(report: Report, now: number): string {
  let page = "";
  let output = "";
  for (const line of pending(report)) {
    page += `${line.text.map((part) => (typeof part === "string" ? part : timeText(part, now))).join("")}\n`;
    const next = `${page}ID ${report.tag}-${line.n}\n`;
    if (next.length > PAGE_LENGTH) break;
    output = next;
    report.shown = Math.max(report.shown, line.n);
  }
  return output;
}

function clean(value: string): string {
  return value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ");
}

function nameOf(run: Run): string {
  return `${clean(run.label)} in ${clean(run.cwd)}`;
}

function activeText(run: Run): Text {
  if (run.phase === "waiting") return [`⏳ Queued: ${nameOf(run)}, arrived `, run.arrivedAt];
  if (run.phase === "starting") return [`🔵 In progress: ${nameOf(run)}, starting, arrived `, run.arrivedAt];
  if (run.startedAt === null) return [`${nameOf(run)}, cleaning up, arrived `, run.arrivedAt];
  if (run.phase === "running") return [`🔵 In progress: ${nameOf(run)}, started `, run.startedAt];
  return [`${nameOf(run)}, command ended, cleaning up, started `, run.startedAt];
}

function finishText(run: Run): Text {
  const results: Text[] = [];
  if (run.clearedAt !== null) results.push(["cleared as stale at ", run.clearedAt]);
  if (run.cancellation !== null) results.push([`cancelled by ${run.cancellation}${run.launch === "not-started" ? " before launch" : ""}`]);
  if (run.code !== null) results.push([`exit code ${run.code}`]);
  if (run.signal !== null) results.push([`ended by ${run.signal}`]);
  if (run.launch !== "started" && run.reason !== null && run.reason !== run.cancellation) results.push([clean(run.reason)]);
  return [`${nameOf(run)}: `, ...results.flatMap((result, index) => (index === 0 ? result : [", ", ...result]))];
}

function endOf(run: Run): Run["transitions"][number] | undefined {
  return run.transitions.findLast((event) => event.kind === "finished" || event.kind === "cleared");
}

function outcomeOf(run: Run): string | null {
  return endOf(run) ? [run.launch, run.code, run.signal, run.cancellation, run.clearedAt !== null].join("|") : null;
}

function knownRuns(runs: readonly Run[]): Record<string, Known> {
  return Object.fromEntries(runs.map((run) => [
    run.id,
    { seq: Math.max(1, ...run.transitions.map((event) => event.seq)), isOpen: run.endedAt === null, outcome: outcomeOf(run) },
  ]));
}

function gapText(report: Report, snapshot: Snapshot, runs: readonly Run[]): string | null {
  const { store, known } = report;
  if (store === null) return "The queue could not be compared since the start, so some finishes may be missing.";
  const present = new Set(runs.map((run) => run.id));
  const gone = Object.entries(known ?? {}).filter(([id]) => !present.has(id)).map(([, run]) => run);
  const { discardedThroughSeq } = snapshot;
  if ((store.id !== "" && store.id !== snapshot.storeId) || snapshot.highestSeq < store.seq || gone.some((run) => run.seq > discardedThroughSeq)) {
    return "The queue history began again, so finishes since the last check may be missing.";
  }
  const seen = runs.flatMap((run) => run.transitions).filter(({ seq }) => seq > store.seq && seq <= discardedThroughSeq);
  if (seen.length >= discardedThroughSeq - store.seq && !gone.some((run) => run.isOpen)) return null;
  return `History through sequence ${discardedThroughSeq} was discarded, so some finishes since the last check may be missing.`;
}

function newFinishes(report: Report, runs: readonly Run[], clearedIds: readonly string[]): Run[] {
  const { known, startedAt } = report;
  const isNew = (run: Run) => {
    const outcome = outcomeOf(run);
    if (outcome === null || outcome === CLEAN_OUTCOME || outcome === known?.[run.id]?.outcome) return false;
    return known !== null || run.endedAt === null || clearedIds.includes(run.id) || endOf(run)!.at >= startedAt;
  };
  return runs.filter(isNew).sort((a, b) => endOf(a)!.seq - endOf(b)!.seq);
}

function compare(report: Report, reading: Reading): void {
  const { state, cleared } = reading;
  const pruned = cleared.filter((run) => !state.terminal.includes(run));
  const snapshot = formatStatus({ ...reading, state: { ...state, terminal: [...pruned, ...state.terminal] } }, "not sampled", null);
  const { active, terminal, clearedIds } = snapshot;
  const runs = [...active, ...terminal];
  const gap = gapText(report, snapshot, runs);
  const finishes = newFinishes(report, runs, clearedIds);
  const longRuns = active.filter((run) => run.phase === "running" && (run.durationMs ?? 0) >= LONG_RUN_MS);
  const newLongRuns = longRuns.filter((run) => !report.longRuns.includes(run.id));
  const list = active.filter((run) => run.phase !== "cleanup").map((run) => `${run.id}:${run.phase === "waiting" ? "waiting" : "running"}`).join(" ");
  const texts: Text[] = active.length > 0 ? active.map(activeText) : [["The heavy-run queue is empty."]];
  if (gap !== null || finishes.length > 0 || newLongRuns.length > 0 || list !== report.list) {
    report.lines = report.lines.filter((line) => !line.isList);
    for (const text of texts) add(report, text, { isList: true });
    if (gap !== null) add(report, [gap]);
    for (const run of finishes) add(report, finishText(run));
    for (const run of newLongRuns) add(report, [`${nameOf(run)}, started `, run.startedAt!, ", has been running for over an hour."], { longRun: run.id });
  } else if (report.passed === 0) {
    const pieces = texts.flatMap(split);
    report.lines = report.lines.flatMap((line) => (line.isList ? pieces.splice(0, 1).map((text) => ({ ...line, text })) : line));
  }
  const prunedIds = new Set(pruned.map((run) => run.id));
  report.known = knownRuns(runs.filter((run) => !prunedIds.has(run.id)));
  report.store = { id: snapshot.storeId, seq: snapshot.highestSeq };
  report.list = list;
  report.longRuns = longRuns.map((run) => run.id);
  report.causes = [];
}

function check(report: Report, host: Host): void {
  let reading: Reading | null = null;
  let reason = "";
  for (let attempt = 0; attempt < 2 && reading === null; attempt++) {
    try {
      reading = host.read();
    } catch (err) {
      reason = clean((err instanceof Error ? err.message : String(err)).split("\n")[0]);
      if (!reason.startsWith(LOCK_BUSY)) break;
    }
  }
  if (reading !== null) compare(report, reading);
  else {
    const cause = reason.startsWith(LOCK_BUSY) ? LOCK_BUSY : reason.replace(VARIABLE_TEXT, "#");
    if (!report.causes.includes(cause)) {
      report.causes = [...report.causes, cause];
      add(report, ["The heavy-run queue could not be read at ", host.now(), `: ${reason}`]);
    }
  }
  report.checkedAt = host.now();
}

function historyBefore(host: Host): Pick<Report, "store" | "known"> {
  try {
    const state = host.peek();
    if (state === null) return { store: { id: "", seq: 0 }, known: {} };
    const { storeId, highestSeq, active, terminal } = formatStatus({ state, cleared: [], snapshotTime: { wall: 0, mono: 0 } }, "not sampled", null);
    const known = knownRuns([...active, ...terminal]);
    for (const { id } of active) known[id] = { ...known[id], outcome: null };
    return { store: { id: storeId ?? "", seq: highestSeq }, known };
  } catch {
    return { store: null, known: null };
  }
}

function begin(host: Host, intervalMs: number, after: string | null): Report {
  const found = load(host.record);
  if (typeof found !== "string") {
    skipThrough(found, after, host.now());
    const longRuns = pending(found).flatMap((line) => line.longRun ?? []);
    return { ...found, intervalMs, watch: null, list: found.list === "" ? "" : null, longRuns };
  }
  const report: Report = {
    tag: randomUUID().slice(0, 8),
    startedAt: host.now(),
    intervalMs,
    checkedAt: null,
    watch: null,
    ...historyBefore(host),
    list: "",
    longRuns: [],
    causes: [],
    lines: [],
    last: 0,
    shown: 0,
    passed: 0,
  };
  add(report, [found === "missing" ? "Queue reports start here. Earlier results are not listed." : "The queue record of this chat was damaged, so earlier results may be missing."]);
  return report;
}

async function hold<T>(host: Host, work: () => T): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await withLockAsync(`${host.record}.lock`, work);
    } catch (err) {
      if (attempt === RECORD_LOCK_ATTEMPTS || !(err as Error).message.startsWith(LOCK_BUSY)) throw err;
    }
  }
}

function dueIn(report: Report, now: number): number {
  if (report.checkedAt === null || now < report.checkedAt) return 0;
  return report.checkedAt + report.intervalMs - now;
}

async function watch(after: string | null, host: Host): Promise<string> {
  const token = randomUUID();
  let retries = 0;
  for (let isFirst = true; ; isFirst = false) {
    let wait = MINUTE_MS;
    try {
      const step = await hold(host, () => {
        const report = reopen(host.record);
        if (!isFirst && report.watch !== token) return null;
        if (isFirst) {
          skipThrough(report, after, host.now());
          report.watch = token;
        }
        const isDue = (isFirst && report.passed === 0) || dueIn(report, host.now()) <= 0;
        if (isDue) check(report, host);
        const output = takePage(report, host.now());
        if (isFirst || isDue || output !== "") replaceJson(host.record, report);
        return { output, wait: dueIn(report, host.now()), retries: Math.ceil(report.intervalMs / MINUTE_MS) };
      });
      if (step === null) return "replaced\n";
      if (step.output !== "") return step.output;
      ({ wait, retries } = step);
    } catch (err) {
      if (err instanceof LostRecord || retries === 0) throw err;
      retries--;
    }
    await host.sleep(Math.min(wait, MINUTE_MS));
  }
}

export async function run(command: Command, host: Host): Promise<string> {
  mkdirSync(dirname(host.record), { recursive: true, mode: 0o700 });
  if (command.mode === "watch") return watch(command.after, host);
  return hold(host, () => {
    const report = command.mode === "start" ? begin(host, command.intervalMs, command.after) : reopen(host.record);
    if (command.mode === "check") skipThrough(report, command.after, host.now());
    else replaceJson(host.record, report);
    check(report, host);
    const output = takePage(report, host.now());
    replaceJson(host.record, report);
    return output;
  });
}

export function parseCommand(args: readonly string[], now: number): Command {
  const options = [...args];
  const mode = options.shift();
  const after = options.at(-2) === "--after" && options.at(-1) ? options.splice(-2)[1] : null;
  if (mode === "check" && options.length === 3 && options[0] === "--new" && options[1] === "--interval-minutes") {
    const intervalMs = Number(options[2]) * MINUTE_MS;
    if (!/^[1-9]\d*$/.test(options[2]) || !Number.isSafeInteger(intervalMs) || now + intervalMs > MAX_TIME_MS) {
      throw new Error("--interval-minutes takes a positive whole number whose next check has a valid date");
    }
    return { mode: "start", intervalMs, after };
  }
  if ((mode === "check" || mode === "watch") && options.length === 0) return { mode, after };
  throw new Error(USAGE);
}

export function recordFile(env: NodeJS.ProcessEnv, home: string): string {
  const { CLAUDE_CODE_SESSION_ID: session, CODEX_THREAD_ID: thread, CODEX_SESSION_ID: codexSession } = env;
  const isCodex = Boolean(thread || codexSession);
  const id = isCodex ? thread : session;
  if ((isCodex && session) || !UUID.test(id ?? "")) throw new Error("queue reports need exactly one Claude Code or Codex conversation ID");
  return join(home, ".local", "state", "agents-kit", "queue-report", `${isCodex ? "codex" : "claude"}-${id!.toLowerCase()}.json`);
}

export function hostFor(env: NodeJS.ProcessEnv): Host {
  return {
    record: recordFile(env, homedir()),
    now: Date.now,
    sleep: (ms) => delay(ms),
    peek: () => readSnapshot() ?? null,
    read: reconciledSnapshot,
  };
}

async function main(args: readonly string[]): Promise<void> {
  process.stdout.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code !== "EPIPE" && err.code !== "ENOTCONN") throw err;
  });
  process.stdout.write(await run(parseCommand(args, Date.now()), hostFor(process.env)));
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    console.error(`[queue-report] ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 2;
  });
}
