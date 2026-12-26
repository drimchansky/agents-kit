#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs as parseFlags } from "node:util";
import { parseTarget } from "./pr-comments.ts";

const USAGE = "usage: node scripts/pr-watch.ts <review|checks|push> <PR-URL> --head <sha> [--names] [--resume <continuation>]";
const NAMES_USAGE = `--names needs {"ignored":[<name>…],"failing":[<name>…]} on stdin, with string names`;
const MODES = ["review", "checks", "push"] as const;
const MINUTE_MS = 60_000;
const READ_TIMEOUT_MS = 30_000;
const CHECKS_DEADLINE_MS = 30 * MINUTE_MS;
const QUEUED_MS = 10 * MINUTE_MS;
const RENEWAL_MS = 55 * MINUTE_MS;
const STABLE_MS = 5 * MINUTE_MS;
const MAX_FAILED_READS = 5;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const CONTINUATION = /^([0-4])(?::([0-9a-f]+):([1-9][0-9]{0,14}))?$/;
const CHECKS_CONTINUATION = /^[1-9][0-9]{0,14}$/;

export type Mode = (typeof MODES)[number];

export interface Candidate {
  readonly sha: string;
  readonly since: number;
}

export interface Resume {
  readonly failures: number;
  readonly candidate: Candidate | null;
  readonly checksSince: number | null;
}

export interface Options {
  readonly mode: Mode;
  readonly host: string;
  readonly repository: string;
  readonly number: number;
  readonly head: string;
  readonly readsNames: boolean;
  readonly resume: Resume;
}

export interface Names {
  readonly ignored: ReadonlySet<string>;
  readonly failing: ReadonlySet<string>;
}

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export interface GhResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}

export type Gh = (args: readonly string[]) => GhResult;

interface Check {
  readonly name: string;
  readonly state: string;
  readonly bucket: string;
}

type HeadRead = { readonly state: string; readonly sha: string } | { readonly failure: string };

export const NO_NAMES: Names = { ignored: new Set(), failing: new Set() };
const FRESH: Resume = { failures: 0, candidate: null, checksSince: null };

class Exit extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function parseResume(text: string, mode: Mode, head: string): Resume {
  if (mode === "checks") {
    if (!CHECKS_CONTINUATION.test(text)) throw new Exit(2, `--resume takes the first value after "queued: ". ${USAGE}`);
    return { ...FRESH, checksSince: Number(text) };
  }
  const match = CONTINUATION.exec(text);
  if (!match) throw new Exit(2, `--resume takes the value after "waiting: ". ${USAGE}`);
  const failures = Number(match[1]);
  if (match[2] === undefined) return { ...FRESH, failures };
  if (!SHA.test(match[2]) || match[2] === head) throw new Exit(2, `--resume names no new head. ${USAGE}`);
  return { ...FRESH, failures, candidate: { sha: match[2], since: Number(match[3]) } };
}

export function parseArgs(args: readonly string[]): Options {
  let parsed;
  try {
    parsed = parseFlags({
      args: [...args],
      allowPositionals: true,
      options: { head: { type: "string" }, names: { type: "boolean" }, resume: { type: "string" } },
    });
  } catch (err) {
    throw new Exit(2, `${(err as Error).message} ${USAGE}`);
  }
  const [modeText, url, ...extra] = parsed.positionals;
  const mode = MODES.find((known) => known === modeText);
  const { head, names: readsNames = false, resume } = parsed.values;
  if (mode === undefined || url === undefined || extra.length > 0) throw new Exit(2, USAGE);
  const target = parseTarget(url);
  if (!target || target.host === null) throw new Exit(2, `${url} is not a pull request URL. ${USAGE}`);
  if (head === undefined || !SHA.test(head)) throw new Exit(2, `--head needs a full commit SHA. ${USAGE}`);
  if (mode === "review" && readsNames) throw new Exit(2, `review reads no check names. ${USAGE}`);
  return {
    mode,
    host: target.host,
    repository: `${target.host}/${target.owner}/${target.repo}`,
    number: target.number,
    head,
    readsNames,
    resume: resume === undefined ? FRESH : parseResume(resume, mode, head),
  };
}

function nameSet(value: unknown): ReadonlySet<string> {
  if (value === undefined) return new Set();
  if (!Array.isArray(value) || !value.every((name) => typeof name === "string")) throw new Exit(2, NAMES_USAGE);
  return new Set(value);
}

export function parseNames(text: string): Names {
  const value = parseJson(text);
  if (!isRecord(value) || Object.keys(value).some((key) => key !== "ignored" && key !== "failing")) {
    throw new Exit(2, NAMES_USAGE);
  }
  return { ignored: nameSet(value.ignored), failing: nameSet(value.failing) };
}

function failureOf(result: GhResult): string {
  if (result.timedOut) return "gh pr view timed out";
  const reason = result.stderr.replace(/\s+/g, " ").trim().slice(0, 200);
  return reason || "gh pr view returned no usable head";
}

function readHead(gh: Gh, number: number): HeadRead {
  const result = gh(["pr", "view", String(number), "--json", "state,headRefOid"]);
  const value = result.status === 0 && !result.timedOut ? parseJson(result.stdout) : undefined;
  if (!isRecord(value) || typeof value.state !== "string" || !/^[A-Z]+$/.test(value.state)) return { failure: failureOf(result) };
  if (typeof value.headRefOid !== "string" || !SHA.test(value.headRefOid)) return { failure: failureOf(result) };
  return { state: value.state, sha: value.headRefOid };
}

function isCheck(value: unknown): value is Check {
  return isRecord(value) && [value.name, value.state, value.bucket].every((field) => typeof field === "string");
}

function readChecks(gh: Gh, number: number, ignored: ReadonlySet<string>): readonly Check[] | "timeout" | "none" {
  const result = gh(["pr", "checks", String(number), "--json", "name,state,bucket"]);
  if (result.timedOut) return "timeout";
  const value = parseJson(result.stdout);
  if (!Array.isArray(value) || !value.every(isCheck)) return "none";
  return value.filter((check) => !ignored.has(check.name));
}

function isPending(check: Check): boolean {
  return check.bucket === "pending";
}

function isFailing(check: Check): boolean {
  return (check.bucket === "fail" || check.bucket === "cancel") && check.state !== "ACTION_REQUIRED";
}

async function watchReview(options: Options, clock: Clock, gh: Gh): Promise<string> {
  const started = clock.now();
  for (;;) {
    const read = readHead(gh, options.number);
    if (!("failure" in read)) {
      if (read.state !== "OPEN") return `closed: ${read.state}`;
      if (read.sha !== options.head) return `moved: ${read.sha}`;
    }
    if (clock.now() - started >= RENEWAL_MS) return "waiting: 0";
    await clock.sleep(MINUTE_MS);
  }
}

async function watchChecks(options: Options, names: Names, clock: Clock, gh: Gh): Promise<string> {
  const { checksSince } = options.resume;
  const started = checksSince ?? clock.now();
  let queuedSince = new Map<string, number>();
  for (;;) {
    const read = readHead(gh, options.number);
    if (!("failure" in read) && read.sha !== options.head) return `moved: ${read.sha}`;
    const checks = readChecks(gh, options.number, names.ignored);
    if (checks === "none") return "settled";
    const now = clock.now();
    let isQueueStuck = false;
    if (checks !== "timeout") {
      const pending = checks.filter(isPending);
      if (pending.length === 0) return "settled";
      const queued = pending.filter((check) => check.state === "QUEUED");
      queuedSince = new Map(queued.map(({ name }) => [name, queuedSince.get(name) ?? now]));
      isQueueStuck = queued.length === pending.length && [...queuedSince.values()].every((since) => now - since >= QUEUED_MS);
    }
    if (now - started >= CHECKS_DEADLINE_MS) return "pending";
    if (isQueueStuck && checksSince === null) return `queued: ${started} ${JSON.stringify([...queuedSince.keys()])}`;
    await clock.sleep(MINUTE_MS);
  }
}

async function watchPush(options: Options, names: Names, clock: Clock, gh: Gh): Promise<string> {
  const started = clock.now();
  let { failures, candidate } = options.resume;
  for (;;) {
    await clock.sleep(MINUTE_MS);
    const now = clock.now();
    const read = readHead(gh, options.number);
    if ("failure" in read) {
      failures += 1;
      if (failures >= MAX_FAILED_READS) return `error: ${MAX_FAILED_READS} head reads in a row failed: ${read.failure}`;
    } else {
      failures = 0;
      if (read.state !== "OPEN") return `closed: ${read.state}`;
      if (read.sha === options.head) {
        candidate = null;
        if (names.failing.size > 0) {
          const checks = readChecks(gh, options.number, names.ignored);
          const holds = (check: Check) => isPending(check) || (isFailing(check) && names.failing.has(check.name));
          if (typeof checks !== "string" && !checks.some(holds)) return `cleared: ${read.sha}`;
        }
      } else if (candidate?.sha !== read.sha) {
        candidate = { sha: read.sha, since: now };
      } else if (now - candidate.since >= STABLE_MS) {
        return `updated: ${read.sha}`;
      }
    }
    if (clock.now() - started >= RENEWAL_MS) {
      return `waiting: ${failures}${candidate ? `:${candidate.sha}:${candidate.since}` : ""}`;
    }
  }
}

export function watch(options: Options, names: Names, clock: Clock, gh: Gh): Promise<string> {
  if (options.mode === "review") return watchReview(options, clock, gh);
  if (options.mode === "checks") return watchChecks(options, names, clock, gh);
  return watchPush(options, names, clock, gh);
}

function ghFor(options: Options, readTimeoutMs: number): Gh {
  const env = { ...process.env, GH_HOST: options.host, GH_REPO: options.repository, CLICOLOR_FORCE: "0", GH_FORCE_TTY: "" };
  return (args) => {
    const result = spawnSync("gh", [...args], {
      env,
      encoding: "utf8",
      maxBuffer: MAX_OUTPUT_BYTES,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: readTimeoutMs,
      killSignal: "SIGKILL",
    });
    const code = (result.error as NodeJS.ErrnoException | undefined)?.code;
    return {
      status: result.status,
      stdout: result.stdout ?? "",
      stderr: result.stderr || (result.error?.message ?? ""),
      timedOut: code === "ETIMEDOUT",
    };
  };
}

async function readStdin(timeoutMs: number): Promise<string> {
  const timer = setTimeout(() => process.stdin.destroy(new Exit(2, NAMES_USAGE)), timeoutMs);
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  clearTimeout(timer);
  return Buffer.concat(chunks).toString("utf8");
}

export async function main(args: readonly string[], readTimeoutMs = READ_TIMEOUT_MS): Promise<void> {
  process.stdout.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code !== "EPIPE" && err.code !== "ENOTCONN") throw err;
  });

  const options = parseArgs(args);
  const names = options.readsNames ? parseNames(await readStdin(readTimeoutMs)) : NO_NAMES;
  const clock: Clock = {
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
  process.stdout.write(`${await watch(options, names, clock, ghFor(options, readTimeoutMs))}\n`);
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
    const exit = err instanceof Exit ? err : new Exit(2, `pr-watch failed: ${(err as Error).message}`);
    console.error(`[pr-watch] ${exit.message}`);
    process.exitCode = exit.code;
  });
}
