#!/usr/bin/env node
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { connect, type AgentProgram, type Terminal, type TerminalSession } from "./agterm.ts";
import { markdownLines } from "./goal-structure.ts";
import { taskState, type StepState } from "./task-state.ts";

const STAGES = ["plan", "review", "implement"] as const;
const AGENTS = ["claude", "claude-codex", "codex"] as const;
type Stage = (typeof STAGES)[number];
type Agent = (typeof AGENTS)[number];

const SKILLS: Readonly<Record<Stage, string>> = { plan: "plan-task", review: "review-task", implement: "implement-task" };
const NAME_SUFFIXES: Readonly<Record<Stage, string>> = { plan: " · plan", review: " · review", implement: "" };
const USAGE = [
  "usage: node scripts/task-batch.ts start --task <folder> --stage plan|review|implement --cwd <repository>",
  "         [--agent claude|claude-codex|codex] [--model <model>] [--effort <effort>] [--brief-stdin] [--dry-run]",
  "       node scripts/task-batch.ts status (--task <folder> [--stage plan|review|implement | --waits <reason>])...",
  "       node scripts/task-batch.ts watch (--task <folder> [--stage plan|review|implement | --waits <reason>])... [--seen <states>]",
].join("\n");
const START_DEADLINE_MS = 60_000;
const START_POLL_MS = 1_000;
const QUIET_MS = 30 * 60_000;
const WATCH_POLL_MS = 5_000;
const WATCH_FAILED_READINGS = 3;
const WATCH_ENDED = "watch ended: every task is finished\n";
const CAUSE_MAX_CHARS = 200;
const FINISHED: ReadonlyMap<string | null, string> = new Map([["done", "done"], ["in-review", "in review"], ["skipped", "skipped"]]);
const SEEN_STATES = /^[0-9a-f]{8}(,[0-9a-f]{8})*$/;
const CAUSE_FIELD = /^[ \t]*(?:[-*+][ \t]+)?\*\*Cause:?\*\*:?[ \t]*(\S.*)$/i;

export interface Host {
  readonly env: NodeJS.ProcessEnv;
  now(): number;
  sleep(ms: number): Promise<void>;
  stdin(): Promise<string>;
  write(text: string): void;
}

export interface Launch {
  readonly agent: Agent;
  readonly stage: Stage;
  readonly task: string;
  readonly brief: string;
  readonly model?: string;
  readonly effort?: string;
}

type TaskFiles =
  | { readonly kind: "gone" | "unplanned" }
  | { readonly kind: "unreadable"; readonly reason: string }
  | { readonly kind: "planned"; readonly status: string; readonly steps: readonly StepState[]; readonly cause: string | null };

interface BatchTask {
  readonly task: string;
  readonly stage: Stage | null;
  readonly waits: string | null;
}

type StateKind = "working" | "quiet" | "waiting" | "planned" | "ready" | "blocked" | "finished" | "next" | "closed" | "unreadable" | "gone";

const ROUTINE: ReadonlySet<StateKind> = new Set(["working", "next"]);
const ENDED: ReadonlySet<StateKind> = new Set(["finished", "gone"]);

interface TaskLine {
  readonly kind: StateKind;
  readonly line: string;
  readonly fingerprint: string;
}

export class Exit extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

function oneOf<T extends string>(allowed: readonly T[], value: string | undefined): T {
  const found = allowed.find((candidate) => candidate === value);
  if (found === undefined) throw new Exit(2, USAGE);
  return found;
}

function folder(path: string | undefined): string {
  if (path === undefined) throw new Exit(2, USAGE);
  const absolute = resolve(path);
  if (!statSync(absolute, { throwIfNoEntry: false })?.isDirectory()) throw new Exit(2, `no folder at ${absolute}`);
  return absolute;
}

function shellQuote(value: string): string {
  return /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
}

export function launchCommand({ agent, stage, task, brief, model, effort }: Launch): string[] {
  const isCodex = agent === "codex";
  const prompt = [
    `${isCodex ? "$" : "/"}${SKILLS[stage]}`,
    /[\s"'`]/.test(task) ? JSON.stringify(task) : task,
    brief.trim().replace(/\s*\n\s*/g, " "),
    agent === "claude-codex" && stage === "implement" ? "-e codex" : "",
  ].filter((part) => part !== "").join(" ");
  if (isCodex) {
    const effortArgs = effort === undefined ? [] : ["-c", `model_reasoning_effort=${JSON.stringify(effort)}`];
    return ["codex", ...(model === undefined ? [] : ["--model", model]), ...effortArgs, prompt];
  }
  return ["claude", ...(model === undefined ? [] : ["--model", model]), ...(effort === undefined ? [] : ["--effort", effort]), prompt];
}

function writeLaunchFile(command: readonly string[], env: NodeJS.ProcessEnv): string {
  const dir = mkdtempSync(join(env.TMPDIR || tmpdir(), "agents-kit-batch-"));
  const file = join(dir, "launch.sh");
  const lines = [`rm -f ${shellQuote(file)}`, `rmdir ${shellQuote(dir)}`, `exec ${command.map(shellQuote).join(" ")}`];
  writeFileSync(file, `${lines.join("\n")}\n`, { mode: 0o600 });
  return file;
}

function sessionName(task: string, stage: Stage): string {
  return `${basename(task)}${NAME_SUFFIXES[stage]}`;
}

function taskSession(task: string, sessions: readonly TerminalSession[], from: Stage = STAGES[0]): { session: TerminalSession; stage: Stage } | null {
  for (const stage of STAGES.slice(STAGES.indexOf(from)).toReversed()) {
    const session = sessions.find((candidate) => candidate.name === sessionName(task, stage));
    if (session !== undefined) return { session, stage };
  }
  return null;
}

function isAgentBusy({ activity }: TerminalSession): boolean {
  return activity === "working" || activity === "asking";
}

function readFile(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

function blockedCause(resultText: string): string | null {
  let isInside = false;
  for (const { visible, live } of markdownLines(resultText)) {
    if (!live) continue;
    if (/^#{1,2}[ \t]/.test(visible)) isInside = /^##[ \t]+Blocked[ \t]*$/.test(visible);
    const cause = isInside ? visible.match(CAUSE_FIELD)?.[1].trim() : undefined;
    if (cause) return cause.length > CAUSE_MAX_CHARS ? `${cause.slice(0, CAUSE_MAX_CHARS)}…` : cause;
  }
  return null;
}

function readTask(task: string): TaskFiles {
  if (!statSync(task, { throwIfNoEntry: false })?.isDirectory()) return { kind: "gone" };
  try {
    const planText = readFile(join(task, "plan.md"));
    if (planText === null) return { kind: "unplanned" };
    const resultText = readFile(join(task, "result.md"));
    const { plan, steps } = taskState({ taskDir: task, planText, resultText, goalsText: null });
    if (plan.status === null || plan.status === "unknown") return { kind: "unreadable", reason: "its status isn't recognized" };
    return { kind: "planned", status: plan.status, steps, cause: resultText === null ? null : blockedCause(resultText) };
  } catch (err) {
    return { kind: "unreadable", reason: (err as NodeJS.ErrnoException).code ?? (err as Error).message };
  }
}

function clockTime(at: number, now: number): string {
  const [then, today] = [new Date(at), new Date(now)];
  const pad = (value: number) => String(value).padStart(2, "0");
  const time = `${pad(then.getHours())}:${pad(then.getMinutes())}`;
  if (then.toDateString() === today.toDateString()) return time;
  return `${then.getFullYear()}-${pad(then.getMonth() + 1)}-${pad(then.getDate())} ${time}`;
}

function progress(files: TaskFiles, stage: Stage, withTitle: boolean): string {
  const isUnderWay = files.kind === "planned" && files.status !== "to-do";
  if (!isUnderWay && stage !== "implement") return stage === "plan" ? "planning" : "plan review";
  if (files.kind !== "planned") return "implementation";
  const pending = files.steps.findIndex((step) => !step.checked);
  if (pending === -1) return "final checks";
  const position = `step ${pending + 1} of ${files.steps.length}`;
  return withTitle ? `${position}: ${files.steps[pending].title}` : position;
}

function describe({ task, stage: started, waits }: BatchTask, sessions: readonly TerminalSession[], now: number): TaskLine {
  const files = readTask(task);
  const open = taskSession(task, sessions, started ?? undefined);
  const stage = open?.stage ?? started ?? "implement";
  const state = (kind: StateKind, text: string, detail = ""): TaskLine => ({
    kind,
    line: `${basename(task)} — ${text}`,
    fingerprint: createHash("sha256").update([task, kind, detail].join("\0")).digest("hex").slice(0, 8),
  });
  const checked = files.kind === "planned" ? files.steps.filter((step) => step.checked).length : 0;
  const waiting = () => state("waiting", `waiting for you in its session · ${progress(files, stage, false)}`, `${stage} ${checked}`);
  const blocked = () => {
    const cause = (files.kind === "planned" ? files.cause : null) ?? "its result.md names no cause";
    return state("blocked", `blocked: ${cause}`, `${checked} ${cause}`);
  };

  if (files.kind === "gone") return state("gone", "its folder was moved or removed");
  if (files.kind === "unreadable") return state("unreadable", `plan unreadable: ${files.reason}`, files.reason);
  const finished = files.kind === "planned" ? FINISHED.get(files.status) : undefined;
  if (finished !== undefined) return state("finished", `finished · ${finished}`, finished);

  const isBlocked = files.kind === "planned" && files.status === "blocked";
  const isBusy = open !== null && isAgentBusy(open.session);
  if (waits !== null && !isBusy) return state("next", `next · waits on ${waits}`);
  if (open === null) {
    if (isBlocked) return blocked();
    return state("closed", `session closed · ${progress(files, stage, false)}`, `${stage} ${checked}`);
  }

  const { activity, changedAt } = open.session;
  if (activity === "working") {
    const text = `working · ${progress(files, stage, true)}`;
    if (changedAt === null || now - changedAt < QUIET_MS) return state("working", text);
    return state("quiet", `${text} · quiet since ${clockTime(changedAt, now)}`, String(changedAt));
  }
  if (activity === "asking" || changedAt === null) return waiting();
  if (isBlocked) return blocked();
  if (files.kind === "planned" && files.status === "to-do") {
    if (stage === "plan") return state("planned", "next · plan written, its review starts next");
    if (stage === "review") return state("ready", "plan ready, waiting for your review");
  }
  return waiting();
}

function fingerprints(lines: readonly TaskLine[]): string {
  return lines.map(({ fingerprint }) => fingerprint).join(",");
}

function printed(lines: readonly TaskLine[]): string {
  return [...lines.map(({ line }) => line), `seen: ${fingerprints(lines)}`, ""].join("\n");
}

function refuseSecondSession(task: string, stage: Stage, sessions: readonly TerminalSession[]): void {
  const open = taskSession(task, sessions);
  if (open === null) return;
  const isEarlier = STAGES.indexOf(open.stage) < STAGES.indexOf(stage);
  if (!isEarlier || isAgentBusy(open.session)) throw new Exit(1, `"${open.session.name}" is already open for this task; opened nothing`);
  const files = readTask(task);
  if (files.kind === "planned" && files.status !== "to-do") {
    throw new Exit(1, `"${open.session.name}" is still open and the plan is already ${files.status}; opened nothing. Its work may belong to that session; close it if it doesn't`);
  }
}

async function waitForWork(terminal: Terminal, id: string, name: string, host: Host): Promise<void> {
  const deadline = host.now() + START_DEADLINE_MS;
  for (;;) {
    const session = (await terminal.sessions()).find((candidate) => candidate.id === id);
    if (session === undefined) throw new Exit(1, `"${name}" closed before its agent began working`);
    if (session.activity !== "idle") return;
    if (host.now() >= deadline) {
      throw new Exit(1, `"${name}" is open, but its agent didn't begin working within ${START_DEADLINE_MS / 1_000} seconds; look at that session`);
    }
    await host.sleep(START_POLL_MS);
  }
}

function connected(host: Host, programs: Iterable<AgentProgram>): Terminal {
  try {
    const terminal = connect(host.env);
    for (const program of programs) {
      const missing = terminal.missingHooks(program);
      if (missing !== null) throw new Error(missing);
    }
    return terminal;
  } catch (err) {
    throw new Exit(2, (err as Error).message);
  }
}

async function start(args: readonly string[], host: Host): Promise<void> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      task: { type: "string" },
      stage: { type: "string" },
      cwd: { type: "string" },
      agent: { type: "string", default: "claude" },
      model: { type: "string" },
      effort: { type: "string" },
      "brief-stdin": { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
    },
  });
  const stage = oneOf(STAGES, values.stage);
  const agent = oneOf(AGENTS, values.agent);
  const task = folder(values.task);
  const cwd = folder(values.cwd);
  const terminal = connected(host, [agent === "codex" ? "codex" : "claude"]);
  refuseSecondSession(task, stage, await terminal.sessions());

  const name = sessionName(task, stage);
  const command = launchCommand({
    agent, stage, task, brief: values["brief-stdin"] ? await host.stdin() : "",
    model: values.model, effort: values.effort,
  });
  if (values["dry-run"]) {
    host.write(`session: ${name}\nfolder: ${cwd}\ncommand: ${command.map(shellQuote).join(" ")}\n`);
    return;
  }
  const id = await terminal.open({ name, cwd });
  await terminal.type(id, `sh ${shellQuote(writeLaunchFile(command, host.env))}`);
  await waitForWork(terminal, id, name, host);
  host.write(`working: ${name}\n`);
}

function parseBatch(args: readonly string[]) {
  return parseArgs({
    args: [...args],
    options: {
      task: { type: "string", multiple: true },
      stage: { type: "string", multiple: true },
      waits: { type: "string", multiple: true },
      seen: { type: "string" },
    },
    tokens: true,
  });
}

function batchTasks(tokens: ReturnType<typeof parseBatch>["tokens"]): BatchTask[] {
  const batch: BatchTask[] = [];
  for (const token of tokens) {
    if (token.kind !== "option" || token.value === undefined) throw new Exit(2, USAGE);
    if (token.name === "seen") continue;
    if (token.name === "task") {
      batch.push({ task: resolve(token.value), stage: null, waits: null });
      continue;
    }
    const current = batch.pop();
    if (current === undefined || current.stage !== null || current.waits !== null) throw new Exit(2, USAGE);
    batch.push(token.name === "stage" ? { ...current, stage: oneOf(STAGES, token.value) } : { ...current, waits: token.value });
  }
  if (batch.length === 0) throw new Exit(2, USAGE);
  return batch;
}

async function status(args: readonly string[], host: Host): Promise<void> {
  const { tokens, values } = parseBatch(args);
  const batch = batchTasks(tokens);
  if (values.seen !== undefined) throw new Exit(2, USAGE);
  const sessions = await connected(host, []).sessions();
  host.write(printed(batch.map((entry) => describe(entry, sessions, host.now()))));
}

async function watch(args: readonly string[], host: Host): Promise<void> {
  const { tokens, values } = parseBatch(args);
  const batch = batchTasks(tokens);
  if (values.seen !== undefined && !SEEN_STATES.test(values.seen)) throw new Exit(2, USAGE);
  const terminal = connected(host, []);
  let seen = new Set(values.seen?.split(","));
  let previous = "";
  let failedReadings = 0;
  for (;;) {
    let sessions: TerminalSession[];
    try {
      sessions = await terminal.sessions();
      failedReadings = 0;
    } catch (err) {
      failedReadings += 1;
      if (failedReadings < WATCH_FAILED_READINGS) {
        await host.sleep(WATCH_POLL_MS);
        continue;
      }
      host.write(`watch stopped: ${(err as Error).message}\n`);
      throw new Exit(2, (err as Error).message);
    }
    const lines = batch.map((entry) => describe(entry, sessions, host.now()));
    const current = fingerprints(lines);
    if (current === previous) {
      const hasNews = lines.some(({ kind, fingerprint }) => !ROUTINE.has(kind) && !seen.has(fingerprint));
      const isOver = lines.every(({ kind }) => ENDED.has(kind));
      if (hasNews) seen = new Set(lines.map(({ fingerprint }) => fingerprint));
      if (hasNews || isOver) host.write(`${hasNews ? printed(lines) : ""}${isOver ? WATCH_ENDED : ""}`);
      if (isOver) return;
    }
    previous = current;
    await host.sleep(WATCH_POLL_MS);
  }
}

export async function run(argv: readonly string[], host: Host): Promise<void> {
  const [command, ...args] = argv;
  if (command === "start") return start(args, host);
  if (command === "status") return status(args, host);
  if (command === "watch") return watch(args, host);
  throw new Exit(2, USAGE);
}

async function main(): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  let isReaderGone = false;
  process.stdout.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code !== "EPIPE" && err.code !== "ENOTCONN") throw err;
    isReaderGone = true;
    clearTimeout(timer);
  });
  await run(process.argv.slice(2), {
    env: process.env,
    now: Date.now,
    sleep: (ms) => new Promise((wake) => {
      if (!isReaderGone) timer = setTimeout(wake, ms);
    }),
    stdin: () => text(process.stdin),
    write: (output) => process.stdout.write(output),
  });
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
  main().catch((err: unknown) => {
    const { code } = err as NodeJS.ErrnoException;
    const isUsage = typeof code === "string" && code.startsWith("ERR_PARSE_ARGS");
    const exit = err instanceof Exit ? err : new Exit(2, isUsage ? `${(err as Error).message}\n${USAGE}` : (err as Error).message);
    console.error(`[task-batch] ${exit.message}`);
    process.exitCode = exit.code;
  });
}
