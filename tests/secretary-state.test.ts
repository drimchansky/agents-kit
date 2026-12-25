import "./fixtures/compile-cache.ts";
import { deadPid, exec, mapLimit, runWorker, spawnLiveChild } from "./fixtures/process.ts";
import assert from "node:assert";

import { spawn } from "node:child_process";

import { createHash } from "node:crypto";

import fs from "node:fs";

import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  append,
  applyProposal,
  ATTEMPT_LEASE_MS,
  BODY_CHUNK_MAX_BYTES,
  BODY_MAX_BYTES,
  Exit,
  history,
  HISTORY_SCAN_MAX,
  holdProposal,
  openStore,
  OUTPUT_MAX_BYTES,
  publishFile,
  readBody,
  readEvent,
  RECOVER_BATCH,
  recover,
  rejections,
  REVIEW_INTERVAL_MS,
  status,
  wakeCron,
  type AppendType,
  type RecoveryReport,
  type SecretaryEvent,
  type Store,
} from "../scripts/secretary-state.ts";

const TESTS_DIR = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(resolve(TESTS_DIR, ".."), "scripts", "secretary-state.ts");
const TEST_ROOT = realpathSync(mkdtempSync(join(tmpdir(), "agents-kit-secretary-state-")));
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const HALF_HOUR_MS = 30 * MINUTE_MS;
const START = Date.parse("2026-03-01T00:00:00.000Z");
const EVIDENCE = [{ source: "sources/access.md", published: "2026-01-10", observed: null }];
const OWNER = "session-test";

after(() => rmSync(TEST_ROOT, { recursive: true, force: true }));

interface Fixture {
  readonly home: string;
  readonly runbook: string;
}

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error?: Error;
}

function configure(home: string, contents: string): void {
  mkdirSync(join(home, ".config", "agents-kit"), { recursive: true });
  writeFileSync(join(home, ".config", "agents-kit", "config.json"), contents);
}

function fixture(name: string): Fixture {
  const home = join(TEST_ROOT, name);
  rmSync(home, { recursive: true, force: true });
  const runbook = join(home, "Notes", "runbook");
  mkdirSync(runbook, { recursive: true });
  configure(home, JSON.stringify({ runbookRoot: "~/Notes/runbook" }));
  return { home, runbook };
}

const realPs = (await exec("/bin/sh", ["-c", "command -v ps"], { encoding: "utf8" })).stdout.trim();
const SCRIPT_URL = pathToFileURL(SCRIPT).href;

function buildLargeHistory(home: string): Promise<{ pending: string[]; decisions: number[]; step: number }> {
  const code = `
    import assert from "node:assert";
    import { createHash, randomUUID } from "node:crypto";
    import { mkdirSync, writeFileSync } from "node:fs";
    import { join } from "node:path";
    import { parentPort, workerData } from "node:worker_threads";
    const { openStore, append, recover } = await import(workerData.scriptUrl);
    const { home, startMs, halfHourMs, evidence, owner } = workerData;
    const store = openStore(home);
    const at = (s) => new Date(startMs + s * halfHourMs);
    const pending = new Set();
    const decisions = [];
    const filler = "Evidence from the platform guide names a different context; ".repeat(10);
    const firstVictim = () => {
      for (const id of pending) if (id !== "p2") return id;
      return undefined;
    };
    let step = 0;
    const appendCycle = (cycle) => {
      append(store, "attempt-started", { attempt: "review-" + cycle, owner, job: "review" }, at(step++));
      const summary = cycle % 200 === 7 ? "x".repeat(15000) : filler + cycle;
      const created = append(store, "proposal", {
        attempt: "review-" + cycle,
        target: "entries/" + cycle + ".md",
        summary,
        evidence,
        before: null,
        body: "# Entry " + cycle + "\\n",
      }, at(step++));
      pending.add("p" + created.seq);
      if (cycle % 2 === 1) {
        const victim = firstVictim();
        const decided = append(store, "decision", { proposal: victim, revision: 1, decision: "rejected", source: "user rejected it" }, at(step++));
        decisions.push(decided.seq);
        pending.delete(victim);
      } else {
        append(store, "correction", { attempt: "review-" + cycle, corrects: step - 1, note: "Clarifies the cited publication date." }, at(step++));
      }
      append(store, "review-completed", { attempt: "review-" + cycle, outcome: "complete", summary: "cycle " + cycle + ": " + filler, unavailable: [] }, at(step++));
    };
    appendCycle(0);
    const historyDir = join(store.dir, "history");
    const bodiesDir = join(store.dir, "bodies");
    let lastSeq = step;
    let lastDay = at(step - 1).toISOString().slice(0, 10);
    const writeEvent = (type, payload, when) => {
      const seq = ++lastSeq;
      const iso = when.toISOString();
      const day = iso.slice(0, 10);
      if (day !== lastDay) {
        mkdirSync(join(historyDir, day), { recursive: true, mode: 0o700 });
        lastDay = day;
      }
      const event = { seq, id: randomUUID(), at: iso, type, payload };
      writeFileSync(join(historyDir, day, String(seq).padStart(12, "0") + ".json"), JSON.stringify(event) + "\\n", { mode: 0o600 });
      return event;
    };
    for (let cycle = 1; cycle < 799; cycle++) {
      writeEvent("attempt-started", { attempt: "review-" + cycle, owner, job: "review" }, at(step++));
      const summary = cycle % 200 === 7 ? "x".repeat(15000) : filler + cycle;
      const body = "# Entry " + cycle + "\\n";
      const bodyHash = createHash("sha256").update(body).digest("hex");
      writeFileSync(join(bodiesDir, bodyHash), body, { mode: 0o600 });
      const proposalId = "p" + (lastSeq + 1);
      writeEvent("proposal", {
        proposal: proposalId,
        revision: 1,
        attempt: "review-" + cycle,
        target: "entries/" + cycle + ".md",
        summary,
        evidence,
        before: null,
        bodyHash,
        bodyBytes: Buffer.byteLength(body),
      }, at(step++));
      pending.add(proposalId);
      if (cycle % 2 === 1) {
        const victim = firstVictim();
        const decided = writeEvent("decision", { proposal: victim, revision: 1, decision: "rejected", source: "user rejected it" }, at(step++));
        decisions.push(decided.seq);
        pending.delete(victim);
      } else {
        writeEvent("correction", { corrects: step - 1, note: "Clarifies the cited publication date.", attempt: "review-" + cycle }, at(step++));
      }
      writeEvent("review-completed", { attempt: "review-" + cycle, outcome: "complete", summary: "cycle " + cycle + ": " + filler, unavailable: [] }, at(step++));
    }
    const recovered = recover(store, lastSeq);
    assert.strictEqual(recovered.complete, true);
    assert.strictEqual(recovered.ready, true);
    assert.strictEqual(recovered.processedSeq, lastSeq);
    appendCycle(799);
    parentPort.postMessage({ pending: [...pending], decisions, step });
  `;
  return runWorker(code, { scriptUrl: SCRIPT_URL, home, startMs: START, halfHourMs: HALF_HOUR_MS, evidence: EVIDENCE, owner: OWNER });
}

async function richHistoryAsync(name: string, fillers: number): Promise<Rich> {
  const fx = richHistory(name, 0);
  if (fillers === 0) return fx;
  const code = `
    import assert from "node:assert";
    import { randomUUID } from "node:crypto";
    import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
    import { join } from "node:path";
    import { parentPort, workerData } from "node:worker_threads";
    const { openStore, append, recover } = await import(workerData.scriptUrl);
    const { home, fillers, atMs } = workerData;
    const store = openStore(home);
    const when = new Date(atMs);
    const iso = when.toISOString();
    const day = iso.slice(0, 10);
    const dayDir = join(store.dir, "history", day);
    mkdirSync(dayDir, { recursive: true, mode: 0o700 });
    let lastSeq = JSON.parse(readFileSync(join(store.dir, "state.json"), "utf8")).processed.seq;
    const bulkCount = fillers - 1;
    for (let index = 0; index < bulkCount; index++) {
      const seq = ++lastSeq;
      const event = {
        seq,
        id: randomUUID(),
        at: iso,
        type: "correction",
        payload: { corrects: 1 + (index % 7), note: "filler " + index, attempt: "r2" },
      };
      writeFileSync(join(dayDir, String(seq).padStart(12, "0") + ".json"), JSON.stringify(event) + "\\n", { mode: 0o600 });
    }
    if (bulkCount > 0) {
      const recovered = recover(store, bulkCount);
      assert.strictEqual(recovered.complete, true);
      assert.strictEqual(recovered.ready, true);
      assert.strictEqual(recovered.processedSeq, lastSeq);
    }
    append(store, "correction", { attempt: "r2", corrects: 1 + ((fillers - 1) % 7), note: "filler " + (fillers - 1) }, when);
    parentPort.postMessage(true);
  `;
  await runWorker(code, { scriptUrl: SCRIPT_URL, home: fx.home, fillers, atMs: at(8).getTime() });
  return fx;
}

function run(home: string, args: readonly string[], input?: string, env?: NodeJS.ProcessEnv): Promise<Run> {
  return exec(process.execPath, [SCRIPT, ...args], {
    env: { ...process.env, HOME: home, ...env },
    input,
    encoding: "utf8",
  });
}

async function runExpect(code: number, home: string, args: readonly string[], input?: string, env?: NodeJS.ProcessEnv): Promise<Run> {
  const result = await run(home, args, input, env);
  assert.strictEqual(result.status, code, `expected exit ${code} for ${args.join(" ")}\n${result.stdout}${result.stderr}`);
  assert.ok(Buffer.byteLength(result.stdout) <= OUTPUT_MAX_BYTES, `stdout of ${args.join(" ")} exceeds ${OUTPUT_MAX_BYTES} bytes`);
  return result;
}

async function report(home: string, args: readonly string[], input?: string, env?: NodeJS.ProcessEnv): Promise<Record<string, unknown>> {
  const parsed: unknown = JSON.parse((await runExpect(0, home, args, input, env)).stdout);
  assert.ok(typeof parsed === "object" && parsed !== null);
  return parsed as Record<string, unknown>;
}

function at(step: number): Date {
  return new Date(START + step * HALF_HOUR_MS);
}

function proposal(attempt: string, summary = "Staging context names conflict between the access and platform guides.", body = "# Staging\n\nUse context example-staging.\n"): Record<string, unknown> {
  return { attempt, target: "access/staging.md", summary, evidence: EVIDENCE, before: null, body };
}

function start(store: Store, attempt: string, now: Date, owner = OWNER, job: "review" | "apply" = "review"): SecretaryEvent {
  return append(store, "attempt-started", { attempt, owner, job }, now);
}

function complete(store: Store, attempt: string, now: Date): SecretaryEvent {
  return append(store, "review-completed", { attempt, outcome: "complete", summary: "No findings.", unavailable: [] }, now);
}

function cronSlot(cron: string, from: Date): Date {
  const fields = cron.split(" ");
  assert.strictEqual(fields.length, 5, `five cron fields in ${cron}`);
  assert.strictEqual(fields[4], "*", `${cron} leaves the weekday open`);
  const [minute, hour, day, month] = fields.slice(0, 4).map(Number);
  const slot = new Date(from.getFullYear(), month - 1, day, hour, minute);
  return slot.getTime() < from.getTime() - REVIEW_INTERVAL_MS ? new Date(from.getFullYear() + 1, month - 1, day, hour, minute) : slot;
}

function files(root: string): string[] {
  if (!existsSync(root)) return [];
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else found.push(relative(root, path));
    }
  };
  walk(root);
  return found.sort();
}

function digests(store: Store): Map<string, string> {
  const map = new Map<string, string>();
  for (const name of files(store.dir).filter((path) => path.startsWith("history/") || path.startsWith("bodies/"))) {
    map.set(name, createHash("sha256").update(readFileSync(join(store.dir, name))).digest("hex"));
  }
  return map;
}

function assertExit(code: number, work: () => unknown, pattern?: RegExp): void {
  assert.throws(work, (err: unknown) => {
    assert.ok(err instanceof Exit, `expected an Exit, got ${String(err)}`);
    assert.strictEqual(err.code, code, err.message);
    if (pattern !== undefined) assert.match(err.message, pattern);
    return true;
  });
}

function pageBytes(value: unknown): number {
  return Buffer.byteLength(`${JSON.stringify(value)}\n`);
}

const STAGING_V1 = "# Staging\n\nUse context example-stage.\n";

const STAGING_V2 = "# Staging\n\nUse context example-staging.\nSource: platform guide, published 2026-09-01.\n";

function sha(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function manifest(root: string): Map<string, string> {
  const map = new Map<string, string>();
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const name = relative(root, path);
      if (entry.isSymbolicLink()) map.set(name, `link:${readlinkSync(path)}`);
      else if (entry.isDirectory()) {
        map.set(name, "dir");
        walk(path);
      } else map.set(name, sha(readFileSync(path)));
    }
  };
  walk(root);
  return map;
}

function changedPaths(before: Map<string, string>, after: Map<string, string>): string[] {
  const names = new Set([...before.keys(), ...after.keys()]);
  return [...names].filter((name) => before.get(name) !== after.get(name)).sort();
}

function assertKept(before: Map<string, string>, store: Store): void {
  const later = digests(store);
  for (const [name, digest] of before) assert.strictEqual(later.get(name), digest, `${name} changed`);
}

interface Seeded extends Fixture {
  readonly store: Store;
  readonly sibling: string;
}

function seeded(name: string, entries: Readonly<Record<string, string>>): Seeded {
  const base = fixture(name);
  for (const [path, contents] of Object.entries(entries)) {
    mkdirSync(dirname(join(base.runbook, path)), { recursive: true });
    writeFileSync(join(base.runbook, path), contents);
  }
  const sibling = join(base.home, "Notes", "sibling.md");
  writeFileSync(sibling, "# Outside the runbook\n");
  return { ...base, store: openStore(base.home), sibling };
}

function propose(fx: Seeded, attempt: string, path: string, body: string, now: Date, revise?: string): string {
  const file = join(fx.runbook, path);
  const before = existsSync(file) ? sha(readFileSync(file)) : null;
  const payload = { ...proposal(attempt, `Update ${path}`, body), target: path, before, ...(revise === undefined ? {} : { proposal: revise }) };
  const event = append(fx.store, "proposal", payload, now);
  assert.ok(event.type === "proposal");
  return event.type === "proposal" ? event.payload.proposal : "";
}

function accept(store: Store, id: string, revision: number, now: Date): SecretaryEvent {
  return append(store, "decision", { proposal: id, revision, decision: "accepted", source: `user message ${now.toISOString()}: "accept ${id}@${revision}"` }, now);
}

function reviewed(fx: Seeded, path: string, body: string, step: number): string {
  start(fx.store, `review-${step}`, at(step));
  const id = propose(fx, `review-${step}`, path, body, at(step));
  complete(fx.store, `review-${step}`, at(step));
  return id;
}

function pointer(store: Store, id: string, now: Date) {
  return status(store, null, now).pending.find((entry) => entry.proposal === id);
}

function pointerBody(store: Store, hash: string): string {
  let text = "";
  for (let offset: number | null = 0; offset !== null;) {
    const chunk = readBody(store, hash, offset, BODY_CHUNK_MAX_BYTES);
    text += chunk.text;
    offset = chunk.next;
  }
  return text;
}

interface Rich extends Seeded {
  readonly ids: Readonly<Record<string, string>>;
  readonly early: string;
}

function richHistory(name: string, fillers: number): Rich {
  const keys = ["a", "b", "c", "d", "e", "f", "g"];
  const fx = seeded(name, Object.fromEntries(keys.map((key) => [`${key}.md`, `# ${key.toUpperCase()}\n`])));
  const { runbook, store } = fx;
  start(store, "r1", at(0));
  const ids: Record<string, string> = {};
  for (const key of keys) ids[key] = propose(fx, "r1", `${key}.md`, `# ${key.toUpperCase()} revised\n`, at(0));
  complete(store, "r1", at(1));
  const early = join(TEST_ROOT, `${name}-early-state.json`);
  copyFileSync(join(store.dir, "state.json"), early);
  accept(store, ids.b, 1, at(2));
  append(store, "decision", { proposal: ids.c, revision: 1, decision: "deferred", source: "user message: \"later\"" }, at(2));
  accept(store, ids.d, 1, at(2));
  accept(store, ids.e, 1, at(2));
  append(store, "decision", { proposal: ids.f, revision: 1, decision: "rejected", source: "user message: \"no\"" }, at(2));
  accept(store, ids.g, 1, at(2));
  start(store, "x1", at(3), OWNER, "apply");
  applyProposal(store, { attempt: "x1", proposal: ids.g, revision: 1 }, at(3));
  start(store, "x2", at(4), OWNER, "apply");
  assert.throws(() => applyProposal(store, { attempt: "x2", proposal: ids.b, revision: 1 }, at(4), { afterReplace: () => { throw new Error("crash after replace"); } }));
  append(store, "attempt-stopped", { attempt: "x2", reason: "interrupted" }, at(5));
  writeFileSync(join(runbook, "d.md"), "# D edited by the user\n");
  start(store, "x3", at(5), OWNER, "apply");
  assertExit(1, () => applyProposal(store, { attempt: "x3", proposal: ids.d, revision: 1 }, at(5)), /conflict recorded/);
  start(store, "x4", at(6), OWNER, "apply");
  holdProposal(store, { attempt: "x4", proposal: ids.e, revision: 1 }, at(6));
  start(store, "r2", at(8));
  for (let index = 0; index < fillers; index++) append(store, "correction", { attempt: "r2", corrects: 1 + (index % 7), note: `filler ${index}` }, at(8));
  return { ...fx, ids, early };
}

function checkpointOf(store: Store): unknown {
  return JSON.parse(readFileSync(join(store.dir, "state.json"), "utf8"));
}

function recoverAll(store: Store, batch: number): RecoveryReport[] {
  const pages: RecoveryReport[] = [];
  for (;;) {
    const page = recover(store, batch);
    assert.ok(pageBytes(page) <= OUTPUT_MAX_BYTES);
    const previous = pages.at(-1)?.processedSeq ?? -1;
    assert.ok(page.processedSeq > previous || page.complete, "each recover call advances or completes");
    pages.push(page);
    if (page.complete) return pages;
    assert.strictEqual(page.ready, false, "an incomplete recovery is never ready");
  }
}

function assertBlocked(fx: Rich, reason: string): void {
  const { store, ids } = fx;
  const pattern = new RegExp(`not ready \\(${reason}\\)`);
  const current = status(store, null, at(9));
  assert.deepStrictEqual([current.ready, current.reason, current.review, current.pending], [false, reason, null, []]);
  assertExit(1, () => start(store, "r3", at(9)), pattern);
  assertExit(1, () => append(store, "attempt-stopped", { attempt: "r2", reason: "stopped" }, at(9)), pattern);
  assertExit(1, () => applyProposal(store, { attempt: "r2", proposal: ids.b, revision: 1 }, at(9)), pattern);
  assertExit(1, () => holdProposal(store, { attempt: "r2", proposal: ids.e, revision: 1 }, at(9)), pattern);
}

describe("concurrent", { concurrency: 6 }, () => {
  test("a mutation lock abandoned during release stays busy for other processes, other live pids, and unabandoned own-pid tokens, and still reclaims after an unseen claim", async (t) => {
    const fx = seeded("abandoned-release-lock-boundaries", { "access/staging.md": "# Staging\n" });
    const { home, store } = fx;
    const id = reviewed(fx, "access/staging.md", "# Staging\n\nUse context example-staging.\n", 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    const contender = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
    t.after(() => contender.kill("SIGKILL"));
    const code = `
      import assert from "node:assert";
      import { spawnSync } from "node:child_process";
      import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      import { parentPort, workerData } from "node:worker_threads";
      const { openStore, applyProposal, status } = await import(workerData.scriptUrl);
      const { script, home, id, at2Ms, contenderPid, outputMaxBytes } = workerData;
      const store = openStore(home);
      const lock = join(store.dir, "lock");
      const aside = join(lock, "aside.json");
      const applied = applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, new Date(at2Ms), {
        afterReplace: () => {
          renameSync(join(lock, "owner.json"), aside);
        },
      });
      assert.strictEqual(applied.type, "apply-result");
      const saved = JSON.parse(readFileSync(aside, "utf8"));
      assert.strictEqual(saved.pid, process.pid);
      rmSync(aside);
      const otherPid = JSON.stringify({ pid: contenderPid, at: saved.at, token: saved.token });
      writeFileSync(join(lock, "owner.json"), otherPid);
      assert.throws(() => status(store, null, new Date(at2Ms)), /secretary records are busy:/);
      assert.strictEqual(readFileSync(join(lock, "owner.json"), "utf8"), otherPid);
      const ownHeld = JSON.stringify({ pid: process.pid, at: saved.at, token: "held" });
      writeFileSync(join(lock, "owner.json"), ownHeld);
      assert.throws(() => status(store, null, new Date(at2Ms)), /secretary records are busy:/);
      assert.strictEqual(readFileSync(join(lock, "owner.json"), "utf8"), ownHeld);
      const returned = JSON.stringify(saved);
      writeFileSync(join(lock, "owner.json"), returned);
      const otherProcess = spawnSync(process.execPath, [script, "status"], { encoding: "utf8", env: { ...process.env, HOME: home } });
      assert.strictEqual(otherProcess.status, 2, otherProcess.stdout + otherProcess.stderr);
      assert.ok(Buffer.byteLength(otherProcess.stdout) <= outputMaxBytes);
      assert.match(otherProcess.stderr, new RegExp("busy: .* held by pid " + process.pid));
      assert.strictEqual(readFileSync(join(lock, "owner.json"), "utf8"), returned);
      assert.strictEqual(status(store, null, new Date(at2Ms)).lastSeq, applied.seq);
      assert.ok(!existsSync(lock));
      assert.ok(readdirSync(store.dir).every((name) => !name.startsWith("lock.")), "no set-aside lock survives");
      parentPort.postMessage(true);
    `;
    await runWorker(code, { scriptUrl: SCRIPT_URL, script: SCRIPT, home, id, at2Ms: at(2).getTime(), contenderPid: contender.pid, outputMaxBytes: OUTPUT_MAX_BYTES });
  });

  test("a mutation lock released while a dead claimer's claim holds its owner record is removed in one call and records no abandoned token", async () => {
    const fx = seeded("claimed-release-lock", { "access/staging.md": "# Staging\n" });
    const { home, store } = fx;
    const id = reviewed(fx, "access/staging.md", "# Staging\n\nUse context example-staging.\n", 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    const lock = join(store.dir, "lock");
    const dead = await deadPid();
    const claim = join(lock, `claim-${dead}-stalled.json`);
    const code = `
      import assert from "node:assert";
      import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      import { parentPort, workerData } from "node:worker_threads";
      const { openStore, applyProposal, status } = await import(workerData.scriptUrl);
      const { home, id, at2Ms, claim } = workerData;
      const store = openStore(home);
      const lock = join(store.dir, "lock");
      let record = "";
      let claimedAt = 0;
      const applied = applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, new Date(at2Ms), {
        afterReplace: () => {
          renameSync(join(lock, "owner.json"), claim);
          record = readFileSync(claim, "utf8");
          claimedAt = performance.now();
        },
      });
      const elapsed = performance.now() - claimedAt;
      assert.strictEqual(applied.type, "apply-result");
      assert.ok(elapsed < 1000, "release took " + elapsed + " ms");
      assert.ok(!existsSync(lock), "release removes the lock while the claim holds its record");
      assert.ok(readdirSync(store.dir).every((name) => !name.startsWith("lock.")), "no set-aside lock survives");
      mkdirSync(lock);
      writeFileSync(join(lock, "owner.json"), record);
      assert.throws(() => status(store, null, new Date(at2Ms)), new RegExp("secretary records are busy: .* held by pid " + process.pid), "release recorded no abandoned token");
      assert.strictEqual(readFileSync(join(lock, "owner.json"), "utf8"), record);
      rmSync(lock, { recursive: true, force: true });
      parentPort.postMessage(true);
    `;
    await runWorker(code, { scriptUrl: SCRIPT_URL, home, id, at2Ms: at(2).getTime(), claim });
  });
  test("status and history pages stay under the ceiling and continue through a large history", async (t) => {
    const { home } = fixture("large");
    t.after(() => rm(home, { recursive: true, force: true }));
    const store = openStore(home);
    const built = await buildLargeHistory(home);
    const pending = new Set<string>(built.pending);
    const decisions: number[] = built.decisions;
    const step = built.step;
    const total = step;
    assert.ok(total >= 3000 && pending.size >= 300, `history ${total}, pending ${pending.size}`);

    const listed: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = status(store, cursor, at(step));
      assert.ok(pageBytes(page) <= OUTPUT_MAX_BYTES, `status page ${pages} is ${pageBytes(page)} bytes`);
      assert.strictEqual(page.pendingTotal, pending.size);
      assert.ok(page.pending.length > 0);
      listed.push(...page.pending.map((entry) => entry.proposal));
      cursor = page.next;
      pages++;
    } while (cursor !== null);
    assert.ok(pages > 1, "hundreds of pending pointers need more than one page");
    assert.deepStrictEqual(listed, [...pending].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))));
    assert.ok(listed.includes("p2"), "the oldest proposal stays pending through thousands of events");

    const seen: number[] = [];
    let afterSeq: number | null = 0;
    while (afterSeq !== null) {
      const page = history(store, { after: afterSeq, type: null, proposal: null });
      assert.ok(pageBytes(page) <= OUTPUT_MAX_BYTES, `history page after ${afterSeq} is ${pageBytes(page)} bytes`);
      assert.ok(page.events.length > 0);
      seen.push(...page.events.map((event) => event.seq));
      afterSeq = page.next;
    }
    assert.deepStrictEqual(seen, Array.from({ length: total }, (_, index) => index + 1));

    const filtered: number[] = [];
    afterSeq = 0;
    while (afterSeq !== null) {
      const page = history(store, { after: afterSeq, type: "decision", proposal: null });
      assert.ok(pageBytes(page) <= OUTPUT_MAX_BYTES);
      if (page.next !== null) assert.ok(page.next - afterSeq <= HISTORY_SCAN_MAX, "one call reads a bounded span of history");
      filtered.push(...page.events.map((event) => event.seq));
      afterSeq = page.next;
    }
    assert.deepStrictEqual(filtered, decisions);

    const first = await report(home, ["status"]);
    assert.deepStrictEqual(first, status(store, null, new Date()));
    const second = await report(home, ["status", "--cursor", String(first.next)]);
    assert.deepStrictEqual(second, status(store, String(first.next), new Date()));
    const head = await report(home, ["history"]);
    assert.ok(typeof head.next === "number");
    const continued = await report(home, ["history", "--after", String(head.next)]);
    assert.strictEqual((continued.events as SecretaryEvent[])[0].seq, head.next + 1);
    const oldest = await report(home, ["history", "--proposal", "p2"]);
    assert.strictEqual((oldest.events as SecretaryEvent[])[0].seq, 2);
  });

  test("the recover CLI pages a long history at the fixed batch across restarts and stays under the ceiling", async (t) => {
    const fx = await richHistoryAsync("recover-cli", 2050);
    const { home, store, ids } = fx;
    t.after(() => rm(home, { recursive: true, force: true }));
    const expected = checkpointOf(store);
    const recorded = digests(store);
    const lastSeq = status(store, null, at(9)).lastSeq;
    assert.ok(lastSeq > 2 * RECOVER_BATCH);
    unlinkSync(join(store.dir, "state.json"));

    const seen: number[] = [];
    for (;;) {
      const page = await report(home, ["recover"]);
      seen.push(page.processedSeq as number);
      if (page.complete === true) {
        assert.deepStrictEqual(page, { ready: true, reason: null, processedSeq: lastSeq, lastSeq, complete: true });
        break;
      }
      assert.deepStrictEqual([page.ready, page.reason, page.lastSeq], [false, "missing-checkpoint", lastSeq]);
      const waiting = await report(home, ["status"]);
      assert.deepStrictEqual([waiting.ready, waiting.pending], [false, []]);
      await runExpect(1, home, ["apply", "--attempt", "r2", "--proposal", ids.b, "--revision", "1"]);
      assert.ok(seen.length <= 3);
    }
    assert.deepStrictEqual(seen, [RECOVER_BATCH, 2 * RECOVER_BATCH, lastSeq]);
    assert.deepStrictEqual(checkpointOf(store), expected);
    assert.deepStrictEqual(digests(store), recorded);
    let cursor: string | null = null;
    do {
      const page = await runExpect(0, home, cursor === null ? ["status"] : ["status", "--cursor", cursor]);
      cursor = (JSON.parse(page.stdout) as { next: string | null }).next;
    } while (cursor !== null);
  });

  test("an ownerless mutation lock stays busy until it has been unchanged for ten seconds, then is reclaimed", async () => {
    const { home } = fixture("ownerless-lock");
    const store = openStore(home);
    start(store, "a1", at(0));
    const lock = join(store.dir, "lock");
    const dead = await deadPid();
    const minuteAgo = new Date(Date.now() - MINUTE_MS);

    mkdirSync(lock);
    const claim = join(lock, `claim-${dead}-interrupted.json`);
    writeFileSync(claim, JSON.stringify({ pid: dead, at: minuteAgo.toISOString(), token: "dead" }));
    assert.match((await runExpect(2, home, ["status"])).stderr, /busy: .* no readable owner record/);
    assert.ok(existsSync(claim), "a recently changed ownerless lock may still be mid-claim, so it is left in place");
    utimesSync(lock, minuteAgo, minuteAgo);
    assert.strictEqual((await report(home, ["status"])).lastSeq, 1, "an interrupted claim's lock is reclaimed once unchanged past the limit");
    assert.ok(!existsSync(lock));

    mkdirSync(lock);
    writeFileSync(join(lock, "owner.json"), "");
    utimesSync(lock, minuteAgo, minuteAgo);
    assert.strictEqual((await report(home, ["status"])).lastSeq, 1, "an unreadable owner record unchanged past the limit is reclaimed");
    assert.ok(!existsSync(lock));

    mkdirSync(lock);
    writeFileSync(join(lock, "owner.json"), "{\"pid\":");
    assert.match((await runExpect(2, home, ["status"])).stderr, /busy: .* no readable owner record/);
    assert.strictEqual(readFileSync(join(lock, "owner.json"), "utf8"), "{\"pid\":", "a recently changed malformed owner record is left in place");
    utimesSync(lock, minuteAgo, minuteAgo);
    assert.strictEqual((await report(home, ["status"])).lastSeq, 1, "a malformed owner record unchanged past the limit is reclaimed");
    assert.ok(!existsSync(lock));
    assert.ok(readdirSync(store.dir).every((name) => !name.startsWith("lock.")), "no set-aside lock survives");
  });

  test("an ownerless mutation lock whose dead claimer's claim holds a live owner's record keeps it while recently changed, and never puts it back over an unreadable owner.json", async (t) => {
    const { home } = fixture("claimed-live-owner-occupied-lock");
    const store = openStore(home);
    start(store, "a1", at(0));
    const lock = join(store.dir, "lock");
    const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
    t.after(() => holder.kill("SIGKILL"));
    const dead = await deadPid();
    const name = `claim-${dead}-interrupted.json`;
    const owner = JSON.stringify({ pid: holder.pid, at: new Date().toISOString(), token: "live" });

    mkdirSync(lock);
    writeFileSync(join(lock, name), owner);
    assert.match((await runExpect(2, home, ["status"])).stderr, /busy: .* no readable owner record/);
    assert.deepStrictEqual(readdirSync(lock), [name], "a recently changed claim is not put back yet");
    assert.strictEqual(readFileSync(join(lock, name), "utf8"), owner);

    writeFileSync(join(lock, "owner.json"), "");
    const hourAgo = new Date(Date.now() - HOUR_MS);
    utimesSync(lock, hourAgo, hourAgo);
    const busy = await runExpect(2, home, ["append", "--type", "attempt-started", "--json", "-"], JSON.stringify({ attempt: "a2", owner: OWNER, job: "review" }));
    assert.match(busy.stderr, /busy: .* no readable owner record/);
    assert.deepStrictEqual(readdirSync(lock), [name, "owner.json"], "the claim goes back under its old name");
    assert.strictEqual(readFileSync(join(lock, "owner.json"), "utf8"), "", "an existing owner.json is never overwritten");
    assert.strictEqual(readFileSync(join(lock, name), "utf8"), owner);
    rmSync(lock, { recursive: true });
    assert.strictEqual((await report(home, ["status"])).lastSeq, 1, "the busy append wrote nothing");
  });

  test("an ownerless mutation lock stays busy while its claimer is alive, however old its directory is, and is reclaimed once the claimer dies", async (t) => {
    const { home } = fixture("live-claimer-lock");
    const store = openStore(home);
    start(store, "a1", at(0));
    const lock = join(store.dir, "lock");
    const claimer = spawnLiveChild(t);
    mkdirSync(join(home, "bin"));
    writeFileSync(join(home, "bin", "ps"), "#!/bin/sh\necho 02:00:00\n", { mode: 0o755 });
    const env = { PATH: `${join(home, "bin")}:${process.env.PATH}` };
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - HOUR_MS);

    mkdirSync(lock);
    const claim = join(lock, `claim-${claimer.pid}-stalled.json`);
    writeFileSync(claim, JSON.stringify({ pid: dead, at: hourAgo.toISOString(), token: "dead" }));
    utimesSync(lock, hourAgo, hourAgo);
    assert.match((await runExpect(2, home, ["status"], undefined, env)).stderr, /busy: .* no readable owner record/);
    assert.ok(existsSync(claim), "a live claimer's claim is left in place however old the lock is");

    claimer.kill("SIGKILL");
    await new Promise((resolve) => claimer.once("exit", resolve));
    utimesSync(lock, hourAgo, hourAgo);
    assert.strictEqual((await report(home, ["status"], undefined, env)).lastSeq, 1, "a dead claimer's lock is reclaimed once unchanged past the limit");
    assert.ok(!existsSync(lock));
    assert.ok(readdirSync(store.dir).every((name) => !name.startsWith("lock.")), "no set-aside lock survives");
  });

  test("an ownerless mutation lock with multiple claims stays busy while its claimer is alive and not reused, and is reclaimed once all claimers are dead or reused", async (t) => {
    const { home } = fixture("multi-claimer-lock");
    const store = openStore(home);
    start(store, "a1", at(0));
    const lock = join(store.dir, "lock");
    const reused = spawnLiveChild(t);
    const stalled = spawnLiveChild(t);
    mkdirSync(join(home, "bin"));
    writeFileSync(join(home, "bin", "ps"), `#!/bin/sh\nif [ "$1" = -p ] && [ "$2" = '${stalled.pid}' ] && [ "$4" = etime= ]; then echo 02:00:00; exit 0; fi\nexec '${realPs}' "$@"\n`, { mode: 0o755 });
    const env = { PATH: `${join(home, "bin")}:${process.env.PATH}` };
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - HOUR_MS);
    const body = JSON.stringify({ pid: dead, at: hourAgo.toISOString(), token: "dead" });
    mkdirSync(lock);
    const claims = [
      join(lock, `claim-${dead}-dead.json`),
      join(lock, `claim-${reused.pid}-reused.json`),
      join(lock, `claim-${stalled.pid}-stalled.json`),
    ];
    for (const claim of claims) writeFileSync(claim, body);
    utimesSync(lock, hourAgo, hourAgo);
    assert.match((await runExpect(2, home, ["status"], undefined, env)).stderr, /busy: .* no readable owner record/);
    for (const claim of claims) assert.ok(existsSync(claim));
    stalled.kill("SIGKILL");
    await new Promise((resolve) => stalled.once("exit", resolve));
    utimesSync(lock, hourAgo, hourAgo);
    assert.strictEqual((await report(home, ["status"], undefined, env)).lastSeq, 1);
    assert.ok(!existsSync(lock));
    assert.ok(readdirSync(store.dir).every((name) => !name.startsWith("lock.")), "no set-aside lock survives");
    assert.doesNotThrow(() => process.kill(reused.pid!, 0), "the later-started process at that pid is left running");
  });

  test("an ownerless mutation lock whose claimer pid now names a later-started process is reclaimed, while an unreadable or near-lock-time claimer keeps it busy", async (t) => {
    const { home } = fixture("reused-claimer-lock");
    const store = openStore(home);
    start(store, "a1", at(0));
    const lock = join(store.dir, "lock");
    const reused = spawnLiveChild(t);
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - HOUR_MS);

    mkdirSync(lock);
    writeFileSync(join(lock, `claim-${reused.pid}-reused.json`), JSON.stringify({ pid: dead, at: hourAgo.toISOString(), token: "dead" }));
    utimesSync(lock, hourAgo, hourAgo);
    assert.strictEqual((await report(home, ["status"])).lastSeq, 1, "status proceeds after reclaiming a reused claimer's lock");
    assert.ok(!existsSync(lock));
    assert.ok(readdirSync(store.dir).every((name) => !name.startsWith("lock.")), "no set-aside lock survives");
    assert.doesNotThrow(() => process.kill(reused.pid!, 0), "the later-started process at that pid is left running");

    const withinSlackStart = Math.floor((hourAgo.getTime() + 2000) / 1000);
    const variants = [
      { name: "ps-failed", fakePs: "exit 1" },
      { name: "ps-unreadable", fakePs: "echo unreadable" },
      { name: "near-lock-time", fakePs: `e=$(( $(date +%s) - ${withinSlackStart} )); printf '%02d:%02d:%02d\\n' $((e/3600)) $((e%3600/60)) $((e%60))` },
    ];
    const planted = variants.map(({ name, fakePs }) => {
      const { home: vHome } = fixture(`ambiguous-claimer-${name}`);
      const vStore = openStore(vHome);
      start(vStore, "a1", at(0));
      const vLock = join(vStore.dir, "lock");
      mkdirSync(vLock);
      const claim = join(vLock, `claim-${reused.pid}-ambiguous.json`);
      writeFileSync(claim, JSON.stringify({ pid: dead, at: hourAgo.toISOString(), token: "dead" }));
      utimesSync(vLock, hourAgo, hourAgo);
      mkdirSync(join(vHome, "bin"));
      writeFileSync(join(vHome, "bin", "ps"), `#!/bin/sh\n${fakePs}\n`, { mode: 0o755 });
      const env = { ...process.env, HOME: vHome, PATH: `${join(vHome, "bin")}:${process.env.PATH}` };
      return { claim, env };
    });
    const results = await Promise.all(planted.map(({ env }) => exec(process.execPath, [SCRIPT, "status"], { env, encoding: "utf8" })));
    for (const [index, result] of results.entries()) {
      assert.ifError(result.error);
      assert.strictEqual(result.status, 2, `${variants[index].name}: ${result.stderr}`);
      assert.match(result.stderr, /busy: .* no readable owner record/);
      assert.ok(existsSync(planted[index].claim));
    }
  });

  test("an ownerless mutation lock whose dead claimer's claim holds a live owner's record returns that record to owner.json, and is reclaimed once that owner is reused or dead", async (t) => {
    const { home } = fixture("claimed-live-owner-lock");
    const store = openStore(home);
    start(store, "a1", at(0));
    const lock = join(store.dir, "lock");
    const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
    t.after(() => holder.kill("SIGKILL"));
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - HOUR_MS);
    const claim = join(lock, `claim-${dead}-interrupted.json`);

    mkdirSync(lock);
    writeFileSync(claim, JSON.stringify({ pid: holder.pid, at: hourAgo.toISOString(), token: "reused" }));
    utimesSync(lock, hourAgo, hourAgo);
    assert.strictEqual((await report(home, ["status"])).lastSeq, 1, "a claim whose record names a later-started process is reclaimed");
    assert.ok(!existsSync(lock));

    mkdirSync(lock);
    const owner = JSON.stringify({ pid: holder.pid, at: new Date().toISOString(), token: "live" });
    writeFileSync(claim, owner);
    utimesSync(lock, hourAgo, hourAgo);
    const busy = await runExpect(2, home, ["append", "--type", "attempt-started", "--json", "-"], JSON.stringify({ attempt: "a2", owner: OWNER, job: "review" }));
    assert.match(busy.stderr, new RegExp(`busy: .* held by pid ${holder.pid}`));
    assert.deepStrictEqual(readdirSync(lock), ["owner.json"], "the claim's live owner record goes back to owner.json");
    assert.strictEqual(readFileSync(join(lock, "owner.json"), "utf8"), owner);

    holder.kill("SIGKILL");
    await new Promise((resolve) => holder.once("exit", resolve));
    assert.strictEqual((await report(home, ["status"])).lastSeq, 1, "the returned lock is reclaimed once its owner dies, and the busy append wrote nothing");
    assert.ok(!existsSync(lock));
    assert.ok(readdirSync(store.dir).every((name) => !name.startsWith("lock.")), "no set-aside lock survives");
  });

  test("the mutation lock reclaims a dead owner's lock and reports a live owner busy however old its directory is", async (t) => {
    const { home } = fixture("lock");
    const store = openStore(home);
    start(store, "a1", at(0));
    const lock = join(store.dir, "lock");

    const dead = await deadPid();
    mkdirSync(lock);
    writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: dead, at: "2026-03-01T00:00:00.000Z", token: "dead" }));
    complete(store, "a1", at(1));
    assert.ok(!existsSync(lock), "the reclaimed lock is released after the append");
    assert.ok(readdirSync(store.dir).every((name) => !name.startsWith("lock.")), "no set-aside lock survives");

    const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
    t.after(() => holder.kill("SIGKILL"));
    mkdirSync(lock);
    const owner = JSON.stringify({ pid: holder.pid, at: new Date().toISOString(), token: "live" });
    writeFileSync(join(lock, "owner.json"), owner);
    const hourAgo = new Date(Date.now() - HOUR_MS);
    utimesSync(lock, hourAgo, hourAgo);
    const busy = await runExpect(2, home, ["append", "--type", "attempt-started", "--json", "-"], JSON.stringify({ attempt: "a2", owner: OWNER, job: "review" }));
    assert.match(busy.stderr, new RegExp(`busy: .* held by pid ${holder.pid}`));
    assert.strictEqual(readFileSync(join(lock, "owner.json"), "utf8"), owner, "a live owner's lock is left in place");
    assert.strictEqual(((await report(home, ["history"])).events as SecretaryEvent[]).length, 2, "history reads take no lock");
    rmSync(lock, { recursive: true });
    assert.strictEqual((await report(home, ["status"])).lastSeq, 2);

    mkdirSync(lock);
    assert.strictEqual((await report(home, ["status"])).lastSeq, 2, "an empty leftover lock is replaced at once");
    assert.ok(!existsSync(lock));
    assert.ok(readdirSync(store.dir).every((name) => !name.startsWith("lock.")), "no prepared or set-aside lock survives");
  });

  test("the mutation lock stays busy while its live owner's start is unreadable, unparseable or near the lock time", async (t) => {
    const spawned = Date.now();
    const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
    t.after(() => holder.kill("SIGKILL"));
    const hourAgo = new Date(Date.now() - HOUR_MS).toISOString();
    const variants = [
      { name: "ps-failed", taken: hourAgo, fakePs: "exit 1" },
      { name: "ps-unreadable", taken: hourAgo, fakePs: "echo unreadable" },
      { name: "ps-hung", taken: hourAgo, fakePs: '[ -e "$HOME/hung" ] && exit 1; : >"$HOME/hung"; exec sleep 300' },
      { name: "time-unparseable", taken: "not-a-time" },
      { name: "near-lock-time", taken: new Date(spawned - 2000).toISOString() },
    ];
    const planted = variants.map(({ name, taken, fakePs }) => {
      const { home } = fixture(`ambiguous-lock-${name}`);
      const store = openStore(home);
      start(store, "a1", at(0));
      const lock = join(store.dir, "lock");
      mkdirSync(lock);
      const owner = JSON.stringify({ pid: holder.pid, at: taken, token: "planted" });
      writeFileSync(join(lock, "owner.json"), owner);
      const env = { ...process.env, HOME: home };
      if (fakePs !== undefined) {
        mkdirSync(join(home, "bin"));
        writeFileSync(join(home, "bin", "ps"), `#!/bin/sh\n${fakePs}\n`, { mode: 0o755 });
        env.PATH = `${join(home, "bin")}:${process.env.PATH}`;
      }
      return { lock, owner, env };
    });
    const results = await Promise.all(planted.map(({ env }) => exec(process.execPath, [SCRIPT, "status"], { env, encoding: "utf8" })));
    for (const [index, result] of results.entries()) {
      assert.ifError(result.error);
      assert.strictEqual(result.status, 2, `${variants[index].name}: ${result.stderr}`);
      assert.match(result.stderr, new RegExp(`busy: .* held by pid ${holder.pid}`));
      assert.strictEqual(readFileSync(join(planted[index].lock, "owner.json"), "utf8"), planted[index].owner);
    }
  });

  test("credential shapes are refused by class without echoing the value", async () => {
    const { home } = fixture("credentials");
    const store = openStore(home);
    start(store, "a1", at(0));
    append(store, "proposal", proposal("a1"), at(0));
    const shapes: readonly (readonly [string, string])[] = [
      ["private-key", `-----BEGIN ${"OPENSSH PRIVATE"} KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----`],
      ["aws-access-key-id", `AK${"IA"}ABCDEFGHIJKLMNOP`],
      ["github-token", `gh${"p_"}${"a1B2".repeat(9)}`],
      ["github-token", `github${"_pat_"}${"x".repeat(30)}`],
      ["slack-token", `xo${"xb-"}1234567890-abcdefghij`],
      ["jwt", `ey${"JhbGciOiJIUzI1NiJ9"}.ey${"JzdWIiOiIxMjM0NTY3ODkwIn0"}.${"abcdefghijklmnop"}`],
      ["url-password", `postgres://app_user:${"hunter"}2pass@db.internal:5432/app`],
      ["url-password", `postgres://reader:Pa${"$$"}word123@db.example/app`],
      ["url-password", `postgres://re${"$"}der:${"hunter"}2pass@db/app`],
      ["url-password", `postgres://reader:${"$"}ecret123@db.internal/app`],
      ["url-password", `redis://:${"s3cret"}P4ss@cache.internal:6379/0`],
      ["api-key", `sk-${"proj-"}${"A1b2".repeat(6)}`],
      ["api-key", `AI${"za"}${"B".repeat(35)}`],
    ];
    const placements = [
      (value: string) => proposal("a1", undefined, `# Staging\n\n${value}\n`),
      (value: string) => proposal("a1", `The guide pastes ${value} inline.`),
      (value: string) => ({ ...proposal("a1"), evidence: [{ ...EVIDENCE[0], detail: value }] }),
      (value: string) => ({ ...proposal("a1"), [value]: "field name" }),
    ];
    const baseline = files(store.dir);
    const checks: { shape: string; value: string; input: string; checkEcho: boolean; message?: string }[] = [];
    for (const [shape, value] of shapes) {
      for (const place of placements) {
        checks.push({ shape, value, input: JSON.stringify(place(value)), checkEcho: true });
      }
      const plain = JSON.stringify(proposal("a1", undefined, value));
      const encoded = JSON.stringify(value).slice(1, -1);
      const hidden = `${[...encoded.slice(0, 2)].map((char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`).join("")}${encoded.slice(2)}`;
      const escaped = plain.replace(encoded, hidden);
      assert.notStrictEqual(escaped, plain);
      checks.push({ shape, value, input: escaped, checkEcho: false, message: "JSON escapes cannot hide a credential shape" });
    }
    await mapLimit(checks, 4, async ({ shape, value, input, checkEcho, message }) => {
      const refused = await runExpect(1, home, ["append", "--type", "proposal", "--json", "-"], input);
      assert.match(refused.stderr, new RegExp(`${shape} credential shape`), message);
      if (checkEcho) assert.ok(!refused.stderr.includes(value) && !refused.stdout.includes(value), `the ${shape} value was echoed`);
    });
    assertExit(1, () => append(store, "correction", { attempt: "a1", corrects: 1, note: shapes[1][1] }, at(1)), /aws-access-key-id/);
    assert.deepStrictEqual(files(store.dir), baseline, "a refused payload leaves no event, body, or checkpoint change");

    const reference = { ...proposal("a1", "Read access uses Vault key ACCOUNTING_DB_READONLY_PASSWORD under secret/accounting; password=see credential manager."), target: "reference.md" };
    await report(home, ["append", "--type", "proposal", "--json", "-"], JSON.stringify(reference));
    const placeholders = "Connect as postgres://app_user:<from-vault>@db.internal/app, https://ro:${DB_PASSWORD}@reports.internal/, mysql://ro:{vault:db/ro}@db.internal/, postgres://reader:$PGPASSWORD@db.internal/app, postgres://reader:${PGPASSWORD:-postgres}@db.internal/app, postgres://reader:${{secrets.DB_PASSWORD}}@db.internal/app, redis://:<from-vault>@cache.internal:6379/0, or postgres://reader:{{db_password}}@db.internal/app.";
    await report(home, ["append", "--type", "proposal", "--json", "-"], JSON.stringify({ ...proposal("a1", placeholders), target: "placeholders.md" }));
    const namespaces = "Deploys use namespaces sk-payments-service-staging-eu and sk-payments-v2-staging-eu-west.";
    await report(home, ["append", "--type", "proposal", "--json", "-"], JSON.stringify({ ...proposal("a1", namespaces), target: "namespaces.md" }));
  });

  test("usage errors exit 2 and invalid payloads exit 1", async () => {
    const { home } = fixture("usage");
    const hash = "0".repeat(64);
    await mapLimit([
      [],
      ["bogus"],
      ["status", "--bogus"],
      ["status", "extra"],
      ["status", "--cursor", "12"],
      ["append", "--type", "apply-intent", "--json", "-"],
      ["append", "--type", "apply-result", "--json", "-"],
      ["append", "--type", "nope", "--json", "-"],
      ["append", "--json", "-"],
      ["append", "--type", "correction", "--type", "correction", "--json", "-"],
      ["append", "--type", "correction", "--json", join(home, "absent.json")],
      ["history", "--after", "-1"],
      ["history", "--proposal", "12"],
      ["event"],
      ["event", "--seq", "0"],
      ["event", "--seq", "x"],
      ["body", "--hash", "xyz"],
      ["body", "--hash", hash, "--limit", String(BODY_CHUNK_MAX_BYTES + 1)],
      ["body", "--hash", hash, "--limit", "3"],
      ["apply"],
      ["apply", "--attempt", "a1", "--proposal", "p2"],
      ["apply", "--attempt", "has space", "--proposal", "p2", "--revision", "1"],
      ["apply", "--attempt", "a1", "--proposal", "2", "--revision", "1"],
      ["hold", "--attempt", "a1", "--proposal", "p2", "--revision", "0"],
      ["hold", "--attempt", "a1", "--proposal", "p2", "--revision", "1", "--json", "-"],
      ["history", "--type", "review-started"],
    ], 4, async (args) => {
      await runExpect(2, home, args, "{}");
    });

    await Promise.all([
      runExpect(1, home, ["append", "--type", "proposal", "--json", "-"], "{not json"),
      runExpect(1, home, ["event", "--seq", "1"]),
      runExpect(1, home, ["body", "--hash", hash]),
      runExpect(1, home, ["apply", "--attempt", "a1", "--proposal", "p2", "--revision", "1"]),
      runExpect(1, home, ["hold", "--attempt", "a1", "--proposal", "p2", "--revision", "1"]),
    ]);
    assert.deepStrictEqual((await report(home, ["history", "--type", "apply-result"])).events, []);

    const store = openStore(home);
    const invalid: readonly (readonly [AppendType, unknown, RegExp])[] = [
      ["attempt-started", { attempt: "a1", owner: OWNER, job: "review", extra: true }, /unexpected field/],
      ["attempt-started", {}, /missing attempt/],
      ["attempt-started", { attempt: "a1", job: "review" }, /missing owner/],
      ["attempt-started", { attempt: "a1", owner: OWNER }, /missing job/],
      ["attempt-started", { attempt: "a1", owner: OWNER, job: "recover" }, /job must be one of review, apply/],
      ["attempt-started", { attempt: "has space", owner: OWNER, job: "review" }, /token/],
      ["attempt-started", { attempt: "a1", owner: " ", job: "review" }, /owner must be a nonempty string/],
      ["attempt-started", { attempt: "a1", owner: "o".repeat(129), job: "review" }, /owner must be a nonempty string of at most 128 characters/],
      ["attempt-started", [], /JSON object/],
      ["attempt-stopped", { attempt: "a1" }, /missing reason/],
      ["attempt-stopped", { attempt: "a1", reason: "paused" }, /reason must be one of stopped, interrupted/],
      ["attempt-stopped", { attempt: "a1", reason: "stopped" }, /no attempt is active/],
      ["review-completed", { attempt: "a1", outcome: "complete", summary: "s", unavailable: [] }, /no attempt is active/],
      ["review-completed", { attempt: "a1", outcome: "partial", summary: "s", unavailable: [] }, /partial review must list/],
      ["review-completed", { attempt: "a1", outcome: "complete", summary: "s", unavailable: ["x"] }, /is partial, not complete/],
      ["review-completed", { attempt: "a1", outcome: "done", summary: "s", unavailable: [] }, /outcome must be one of/],
      ["proposal", { ...proposal("a1"), target: "../escape.md" }, /runbook-relative/],
      ["proposal", { ...proposal("a1"), target: "/abs.md" }, /runbook-relative/],
      ["proposal", { ...proposal("a1"), target: "a/./b.md" }, /runbook-relative/],
      ["proposal", { ...proposal("a1"), target: "a/" }, /runbook-relative/],
      ["proposal", { ...proposal("a1"), target: "a//b.md" }, /runbook-relative/],
      ["proposal", { ...proposal("a1"), evidence: [] }, /nonempty array/],
      ["proposal", { ...proposal("a1"), evidence: [{ source: "s" }] }, /missing published/],
      ["proposal", { ...proposal("a1"), evidence: [{ source: "s", published: "yesterday", observed: null }] }, /ISO date/],
      ["proposal", { ...proposal("a1"), before: "abc" }, /sha256/],
      ["proposal", { ...proposal("a1"), revision: 2 }, /unexpected field/],
      ["proposal", Object.fromEntries(Object.entries(proposal("a1")).filter(([key]) => key !== "attempt")), /missing attempt/],
      ["proposal", { ...proposal("a1"), body: "x".repeat(BODY_MAX_BYTES + 1) }, /body exceeds/],
      ["proposal", proposal("a1"), /no attempt is active/],
      ["decision", { proposal: "p1", revision: 1, decision: "accepted", source: "s" }, /not pending/],
      ["decision", { proposal: "p1", revision: 0, decision: "accepted", source: "s" }, /positive integer/],
      ["decision", { proposal: "p1", revision: 1, decision: "maybe", source: "s" }, /decision must be one of/],
      ["correction", { corrects: 1, note: "n" }, /missing attempt/],
      ["correction", { attempt: "a1", corrects: 1, note: "n" }, /no attempt is active/],
      ["correction", { attempt: "a1", corrects: 1, note: " " }, /nonempty string/],
    ];
    for (const [type, payload, pattern] of invalid) assertExit(1, () => append(store, type, payload, at(0)), pattern);
    assert.ok(!existsSync(join(store.dir, "history")), "no refused payload publishes an event");
    const longestOwner = "o".repeat(128);
    assert.deepStrictEqual(start(store, "a1", at(0), longestOwner).payload, { attempt: "a1", owner: longestOwner, job: "review" }, "an owner of 128 characters is accepted");
    const admission: readonly (readonly [AppendType, unknown, RegExp])[] = [
      ["attempt-started", { attempt: "a1", owner: OWNER, job: "apply" }, /already recorded/],
      ["review-completed", { attempt: "a0", outcome: "complete", summary: "s", unavailable: [] }, /not the active attempt a1/],
      ["attempt-stopped", { attempt: "a0", reason: "stopped" }, /not the active attempt a1/],
      ["proposal", proposal("a0"), /not the active attempt a1/],
      ["proposal", { ...proposal("a1"), proposal: "p9" }, /not pending/],
      ["proposal", proposal("a1", "x".repeat(17000)), /exceed 16384 bytes/],
    ];
    for (const [type, payload, pattern] of admission) assertExit(1, () => append(store, type, payload, at(1)), pattern);
    assert.strictEqual(status(store, null, at(1)).lastSeq, 1, "no refused admission publishes an event");
  });

  for (const changedConfig of ["retargeted", "deleted", "malformed"] as const) {
    test(`every explicit command family retains A after configuration is ${changedConfig}`, async () => {
      const { home, runbook } = fixture(`explicit-families-${changedConfig}`);
      const original = openStore(home);
      const otherRoot = join(home, "other-runbook");
      mkdirSync(otherRoot);
      configure(home, JSON.stringify({ runbookRoot: otherRoot, secretary: { duties: { "runbook-maintenance": { intervalMinutes: 43 } } } }));
      const other = openStore(home);
      const proposals = [original, other].map((store) => {
        start(store, "seed", at(0));
        const event = append(store, "proposal", proposal("seed"), at(0));
        const rejected = append(store, "proposal", { ...proposal("seed"), target: "rejected.md" }, at(0));
        assert.strictEqual(rejected.type, "proposal");
        append(store, "decision", { proposal: rejected.payload.proposal, revision: 1, decision: "rejected", source: "user rejected" }, at(0));
        complete(store, "seed", at(0));
        assert.strictEqual(event.type, "proposal");
        return event;
      });
      const [a, b] = proposals;
      assert.strictEqual(a.payload.proposal, b.payload.proposal);
      const otherBefore = digests(other);
      const checkpointBefore = readFileSync(join(other.dir, "state.json"));
      if (changedConfig === "deleted") rmSync(join(home, ".config", "agents-kit", "config.json"));
      if (changedConfig === "malformed") configure(home, "{");
      if (changedConfig === "retargeted") {
        assert.strictEqual((await report(home, ["status"])).id, other.id);
        assert.strictEqual(openStore(home).intervalMinutes, 43);
      } else await runExpect(changedConfig === "deleted" ? 1 : 2, home, ["status"]);
      const options = ["--runbook", runbook, "--interval-minutes", "17"];
      const call = (args: readonly string[], payload?: unknown) => report(home, [...args, ...options], payload === undefined ? undefined : JSON.stringify(payload));
      assert.strictEqual((await call(["status"])).id, original.id);
      assert.strictEqual(((await call(["rejected"])).rejected as unknown[]).length, 1);
      assert.strictEqual(((await call(["history"])).events as SecretaryEvent[]).length, 5);
      assert.deepStrictEqual((await call(["event", "--seq", String(a.seq)])).event, a);
      assert.strictEqual((await call(["body", "--hash", a.payload.bodyHash])).text, proposal("seed").body);
      assert.strictEqual((await call(["recover"])).complete, true);
      await call(["append", "--type", "decision", "--json", "-"], { proposal: a.payload.proposal, revision: 1, decision: "accepted", source: "user accepted A" });
      await call(["append", "--type", "attempt-started", "--json", "-"], { attempt: "hold-a", owner: OWNER, job: "apply" });
      const request = ["--proposal", a.payload.proposal, "--revision", "1"];
      const held = (await call(["hold", "--attempt", "hold-a", ...request])).event as SecretaryEvent;
      assert.strictEqual(held.type, "apply-result");
      assert.strictEqual(held.payload.outcome, "held");
      await call(["append", "--type", "attempt-started", "--json", "-"], { attempt: "apply-a", owner: OWNER, job: "apply" });
      const applied = (await call(["apply", "--attempt", "apply-a", ...request])).event as SecretaryEvent;
      assert.strictEqual(applied.type, "apply-result");
      assert.strictEqual(applied.payload.outcome, "applied");
      await call(["append", "--type", "attempt-started", "--json", "-"], { attempt: "stop-a", owner: OWNER, job: "review" });
      await call(["append", "--type", "attempt-stopped", "--json", "-"], { attempt: "stop-a", reason: "stopped" });
      rmSync(join(original.dir, "state.json"));
      assert.strictEqual((await call(["status"])).ready, false);
      assert.strictEqual((await call(["recover"])).complete, true);
      assert.strictEqual((await call(["status"])).activeAttempt, null);
      assert.strictEqual(readFileSync(join(runbook, "access", "staging.md"), "utf8"), proposal("seed").body);
      assert.ok(!existsSync(join(otherRoot, "access", "staging.md")));
      assert.deepStrictEqual(digests(other), otherBefore);
      assert.deepStrictEqual(readFileSync(join(other.dir, "state.json")), checkpointBefore);
    });
  }

  test("credential scanning appends and applies long noncredential tokens within a bounded time", { timeout: 120_000 }, async t => {
    const tokens = ["sk-", "sk-_", "sk-_1", "-eyJ"];
    for (const [index, token] of tokens.entries()) {
      const { home, runbook } = fixture(`credential-scan-${index}`);
      const store = openStore(home);
      const body = `# Namespaces\n\n${token.repeat(40000)}\n`;
      assert.ok(Buffer.byteLength(body) < BODY_MAX_BYTES);
      const now = new Date();
      start(store, "review", now);
      const cli = async (args: readonly string[], input?: string): Promise<Record<string, unknown>> => {
        const result = await exec(process.execPath, [SCRIPT, ...args], {
          env: { ...process.env, HOME: home },
          input,
          encoding: "utf8",
          signal: t.signal,
        });
        assert.ifError(result.error);
        assert.strictEqual(result.status, 0, result.stderr);
        return JSON.parse(result.stdout) as Record<string, unknown>;
      };
      const recorded = (await cli(["append", "--type", "proposal", "--json", "-"], JSON.stringify(proposal("review", undefined, body)))).event as SecretaryEvent;
      assert.ok(recorded.type === "proposal");
      if (recorded.type !== "proposal") return;
      assert.strictEqual(readFileSync(join(store.dir, "bodies", recorded.payload.bodyHash), "utf8"), body);
      complete(store, "review", now);
      accept(store, recorded.payload.proposal, 1, now);
      start(store, "apply", now, OWNER, "apply");
      const applied = (await cli(["apply", "--attempt", "apply", "--proposal", recorded.payload.proposal, "--revision", "1"])).event as SecretaryEvent;
      assert.ok(applied.type === "apply-result" && applied.payload.outcome === "applied");
      assert.strictEqual(readFileSync(join(runbook, "access", "staging.md"), "utf8"), body);
    }
    const homes = tokens.map((token, index) => ({ token, home: fixture(`credential-cpu-${index}`).home }));
    const probe = join(TEST_ROOT, "credential-cpu.mjs");
    writeFileSync(probe, `
      import assert from "node:assert";
      import { readFileSync } from "node:fs";
      import { join } from "node:path";
      import { append, applyProposal, openStore } from ${JSON.stringify(SCRIPT_URL)};
      const cpu = [];
      for (const { home, token } of JSON.parse(process.argv[2])) {
        const store = openStore(home);
        const now = new Date();
        const body = "# Namespaces\\n\\n" + token.repeat(40000) + "\\n";
        const used = () => { const { user, system } = process.cpuUsage(); return user + system; };
        append(store, "attempt-started", { attempt: "review", owner: ${JSON.stringify(OWNER)}, job: "review" }, now);
        let spent = used();
        const recorded = append(store, "proposal", { attempt: "review", target: "access/staging.md", summary: "Long tokens.", evidence: ${JSON.stringify(EVIDENCE)}, before: null, body }, now);
        spent = used() - spent;
        const id = recorded.payload.proposal;
        append(store, "review-completed", { attempt: "review", outcome: "complete", summary: "No findings.", unavailable: [] }, now);
        append(store, "decision", { proposal: id, revision: 1, decision: "accepted", source: "user message " + now.toISOString() + ": \\"accept " + id + "@1\\"" }, now);
        append(store, "attempt-started", { attempt: "apply", owner: ${JSON.stringify(OWNER)}, job: "apply" }, now);
        const applying = used();
        const applied = applyProposal(store, { attempt: "apply", proposal: id, revision: 1 }, now);
        spent += used() - applying;
        assert.strictEqual(applied.payload.outcome, "applied");
        assert.strictEqual(readFileSync(join(home, "Notes", "runbook", "access", "staging.md"), "utf8"), body);
        cpu.push(Math.round(spent / 1000));
      }
      process.stdout.write(JSON.stringify(cpu));
    `);
    const measured = await exec(process.execPath, [probe, JSON.stringify(homes)], { encoding: "utf8", signal: t.signal });
    assert.strictEqual(measured.status, 0, measured.stderr);
    const cpu = JSON.parse(measured.stdout) as number[];
    assert.strictEqual(cpu.length, tokens.length);
    for (const [index, ms] of cpu.entries()) assert.ok(ms < 1000, `scanning ${tokens[index]} used ${ms} ms of CPU`);
  });

  test("secretary record access exits 2 when the store path or an ancestor is not a directory", async () => {
    const { home } = fixture("non-directory-records");
    const store = openStore(home);
    const records = [
      ["status"],
      ["recover"],
      ["rejected"],
      ["history"],
      ["event", "--seq", "1"],
      ["body", "--hash", "0".repeat(64)],
      ["apply", "--attempt", "a1", "--proposal", "p2", "--revision", "1"],
      ["hold", "--attempt", "a1", "--proposal", "p2", "--revision", "1"],
    ];
    const blockers = [
      { path: store.dir, reason: `${store.dir} is not a directory` },
      { path: dirname(store.dir), reason: `cannot protect ${store.dir}: ENOTDIR` },
    ];
    for (const blocker of blockers) {
      rmSync(join(home, ".local"), { recursive: true, force: true });
      mkdirSync(dirname(blocker.path), { recursive: true });
      writeFileSync(blocker.path, "not a store\n");
      const mode = statSync(blocker.path).mode;
      await mapLimit(records, 4, async (args) => {
        const refused = await runExpect(2, home, args);
        assert.strictEqual(refused.stdout, "", `${args.join(" ")} reports no records`);
        assert.ok(refused.stderr.includes(blocker.reason), `${args.join(" ")} names the non-directory store\n${refused.stderr}`);
      });
      const appended = await runExpect(2, home, ["append", "--type", "attempt-started", "--json", "-"], JSON.stringify({ attempt: "a1", owner: OWNER, job: "review" }));
      assert.strictEqual(appended.stdout, "");
      assert.ok(appended.stderr.includes(store.dir), appended.stderr);
      assert.strictEqual(statSync(blocker.path).mode, mode, "the blocking file keeps its mode");
      assert.strictEqual(readFileSync(blocker.path, "utf8"), "not a store\n", "the blocking file keeps its content");
    }
  });

  test("expected runbook refuses configuration drift before decisions and every store command", async () => {
    const { home, runbook } = fixture("expected-runbook-drift");
    const original = openStore(home);
    start(original, "review-original", at(0));
    append(original, "proposal", proposal("review-original", "Original proposal", "Original replacement\n"), at(0));
    complete(original, "review-original", at(0));
    const shown = await report(home, ["status"]);
    const originalRecords = digests(original);

    const otherRoot = join(home, "other-runbook");
    mkdirSync(otherRoot);
    configure(home, JSON.stringify({ runbookRoot: otherRoot }));
    const other = openStore(home);
    start(other, "review-other", at(0));
    append(other, "proposal", proposal("review-other", "Other proposal", "Other replacement\n"), at(0));
    complete(other, "review-other", at(0));
    assert.strictEqual(status(other, null, at(1)).pending[0].proposal, "p2");
    assert.strictEqual((shown.pending as { proposal: string }[])[0].proposal, "p2");
    const otherRecords = digests(other);
    const decision = JSON.stringify({ proposal: "p2", revision: 1, decision: "accepted", source: "user message: accept p2@1" });
    const commands = [
      ["append", "--type", "decision", "--json", "-"],
      ["apply", "--attempt", "apply-test", "--proposal", "p2", "--revision", "1"],
      ["hold", "--attempt", "apply-test", "--proposal", "p2", "--revision", "1"],
      ["recover"], ["status"], ["rejected"], ["history"], ["event", "--seq", "2"],
      ["body", "--hash", status(other, null, at(1)).pending[0].bodyHash],
    ];
    await mapLimit(commands, 4, async (command) => {
      const refused = await runExpect(1, home, [...command, "--expect-runbook", runbook], decision);
      assert.strictEqual(refused.stdout, "");
      assert.match(refused.stderr, /differs from expected runbook/);
    });
    assert.deepStrictEqual(digests(original), originalRecords);
    assert.deepStrictEqual(digests(other), otherRecords);
    assert.strictEqual(status(other, null, at(1)).pending[0].decision, null);
    assert.strictEqual(status(original, null, at(1)).pending[0].decision, null);
    assert.ok(!existsSync(join(otherRoot, "access", "staging.md")));

    accept(other, "p2", 1, at(1));
    start(other, "apply-test", at(2), OWNER, "apply");
    const acceptedRecords = digests(other);
    await runExpect(1, home, ["apply", "--attempt", "apply-test", "--proposal", "p2", "--revision", "1", "--expect-runbook", runbook]);
    assert.deepStrictEqual(digests(other), acceptedRecords);
    assert.ok(!existsSync(join(otherRoot, "access", "staging.md")));
  });

  test("invalid known cadence settings fail before records are accessed", async () => {
    const { home, runbook } = fixture("cadence-invalid");
    const store = openStore(home);
    const invalid = [null, [], "secretary", { duties: null }, { duties: [] }, { duties: { "runbook-maintenance": null } }, { duties: { "runbook-maintenance": [] } }];
    for (const value of [null, "30", true, 0, -1, 1.5, Number.MAX_SAFE_INTEGER, Math.floor(8.64e15 / MINUTE_MS)]) {
      invalid.push({ duties: { "runbook-maintenance": { intervalMinutes: value } } });
    }
    for (const secretary of invalid) {
      configure(home, JSON.stringify({ runbookRoot: runbook, secretary }));
      assert.match((await runExpect(2, home, ["status"])).stderr, /secretary|intervalMinutes/);
      assert.ok(!existsSync(store.dir));
    }
  });

  test("explicit settings reject incomplete, mixed, invalid, and redirected roots before record writes", async () => {
    const { home, runbook } = fixture("explicit-refusals");
    const store = openStore(home);
    const settings = ["--runbook", runbook, "--interval-minutes", "17"];
    await mapLimit([
      ["--runbook", runbook], ["--interval-minutes", "17"], [...settings, "--expect-runbook", runbook],
      ["--runbook", "relative", "--interval-minutes", "17"],
      ...["0", "-1", "1.5", "NaN", "Infinity", "1e3", String(Number.MAX_SAFE_INTEGER), String(Math.floor(8.64e15 / MINUTE_MS))].map((value) => ["--runbook", runbook, "--interval-minutes", value]),
    ], 4, async (args) => {
      await runExpect(2, home, ["append", "--type", "attempt-started", "--json", "-", ...args], JSON.stringify({ attempt: "never", owner: OWNER, job: "review" }));
      assert.ok(!existsSync(store.dir));
    });
    const missing = join(home, "missing-runbook");
    const unavailable = (await runExpect(2, home, ["status", "--runbook", missing, "--interval-minutes", "17"])).stderr;
    assert.ok(unavailable.includes(`retained runbook ${missing} is unavailable`), unavailable);
    assert.ok(!existsSync(join(home, ".local", "state", "agents-kit", "secretary")));
    const alias = join(home, "alias");
    symlinkSync(runbook, alias);
    assert.match((await runExpect(1, home, ["status", "--runbook", alias, "--interval-minutes", "17"])).stderr, /differs from retained physical/);
    const original = `${runbook}-original`;
    renameSync(runbook, original);
    const other = join(home, "other");
    mkdirSync(other);
    symlinkSync(other, runbook);
    assert.match((await runExpect(1, home, ["recover", ...settings])).stderr, /differs from retained physical/);
    assert.ok(!existsSync(store.dir));
    assert.ok(!existsSync(openStore(home, { runbook: other, intervalMinutes: 17 }).dir));
  });

  for (const [field, reported] of [["published", "2026-99-99"], ["observed", "2026-02-30"]] as const) {
    test(`new proposal evidence dates reject impossible ${field} calendar and timestamp components`, () => {
      const store = openStore(fixture(`evidence-invalid-${field}`).home);
      start(store, "review", at(0));
      const recorded = digests(store);
      for (const value of [
        reported,
        "2026-99-99", "2026-02-30", "2026-00-01", "2026-13-01", "2026-01-00", "2026-01-32", "2026-04-31",
        "2025-02-29", "1900-02-29", "2100-02-29", "0001-02-29", "2026-02-30T12:30:00Z",
        "2026-03-01T24:01Z", "2026-03-01T24:00:01Z", `2026-03-01T24:00:00.${"0".repeat(400)}1Z`,
        "2026-03-01T25:00:00Z", "2026-03-01T00:60Z", "2026-03-01T00:00:60Z",
        "2026-03-01T00:00:60.1Z", "2026-03-01T00:00+24:00", "2026-03-01T00:00-24:00",
        "2026-03-01T00:00+00:60", "2026-03-01T00:00-00:60", "2026-03-01T00:00+99:99",
      ]) {
        const evidence = [{ source: "sources/access.md", published: null, observed: null, [field]: value }];
        assertExit(1, () => append(store, "proposal", { ...proposal("review"), evidence }, at(0)), new RegExp(`evidence\\[0\\]\\.${field} .*ISO date`));
      }
      assert.deepStrictEqual(digests(store), recorded, "invalid evidence publishes no history or body file");
      assert.strictEqual(status(store, null, at(0)).lastSeq, 1);
    });
  }

  test("new proposal evidence dates preserve null and supported valid date and timestamp formats", () => {
    const store = openStore(fixture("evidence-valid").home);
    start(store, "review", at(0));
    const evidence = [
      null, "2026-01-31", "2026-02-28", "2024-02-29", "2000-02-29", "0000-02-29", "0096-02-29", "2026-04-30",
      "2026-03-01T00:00Z", "2026-12-31T23:59Z", "2026-03-01T00:00:00Z", "2026-03-01T23:59:59.1Z",
      "2026-03-01T23:59:59.999999999999999999Z", "2026-03-01T00:00+04:00", "2026-03-01T00:00-05:30",
      "2026-03-01T23:59:59.123+23:59", "2026-03-01T00:00:00-23:59", "2026-03-01T00:00-00:00",
      "2026-03-01T24:00Z", "2026-03-01T24:00:00Z", "2026-03-01T24:00:00.000Z",
      `2026-03-01T24:00:00.${"0".repeat(400)}+04:00`, "2026-12-31T24:00-05:30",
    ].map((value) => ({ source: "sources/access.md", published: value, observed: value }));
    const event = append(store, "proposal", { ...proposal("review"), evidence }, at(0));
    assert.ok(event.type === "proposal");
    assert.deepStrictEqual(event.payload.evidence, evidence);
    assert.deepStrictEqual(readEvent(store, event.seq), event);
  });

  test("the CLI records review, proposal, and decision events and reports them through status", async () => {
    const { home } = fixture("records");
    const started = join(home, "started.json");
    writeFileSync(started, JSON.stringify({ attempt: "a1", owner: OWNER, job: "review" }));
    const first = await report(home, ["append", "--type", "attempt-started", "--json", started]);
    const body = "# Staging\n\nUse context example-staging é.\n";
    const proposed = await report(home, ["append", "--type", "proposal", "--json", "-"], JSON.stringify(proposal("a1", undefined, body)));
    const decided = await report(home, ["append", "--type=decision", "--json=-"], JSON.stringify({ proposal: "p2", revision: 1, decision: "accepted", source: "coordinator relayed the user's acceptance of p2 revision 1" }));
    await report(home, ["append", "--type", "review-completed", "--json", "-"], JSON.stringify({ attempt: "a1", outcome: "partial", summary: "One conflict; one source unreachable.", unavailable: ["sources/platform.md"] }));

    const store = openStore(home);
    const day = (first.event as SecretaryEvent).at.slice(0, 10);
    assert.deepStrictEqual(
      files(join(store.dir, "history")),
      [1, 2, 3, 4].map((seq) => `${day}/${String(seq).padStart(12, "0")}.json`),
    );
    const onDisk: unknown = JSON.parse(readFileSync(join(store.dir, "history", day, "000000000002.json"), "utf8"));
    assert.deepStrictEqual(onDisk, proposed.event);
    const proposalEvent = proposed.event as SecretaryEvent;
    assert.strictEqual(proposalEvent.type, "proposal");
    if (proposalEvent.type !== "proposal") return;
    assert.strictEqual(proposalEvent.payload.proposal, "p2");
    assert.strictEqual(proposalEvent.payload.revision, 1);
    assert.strictEqual(proposalEvent.payload.attempt, "a1");
    assert.ok(!("body" in proposalEvent.payload), "the event holds the body's hash, not its text");
    assert.strictEqual((decided.event as SecretaryEvent).seq, 3);

    const current = await report(home, ["status"]);
    assert.strictEqual(current.id, basename(store.dir));
    assert.strictEqual(current.ready, true);
    assert.strictEqual(current.lastSeq, 4);
    assert.deepStrictEqual(current.activeAttempt, null);
    assert.deepStrictEqual(current.lastReview, { attempt: "a1", outcome: "partial", at: (current.lastReview as { at: string }).at, seq: 4 });
    assert.deepStrictEqual(current.pending, [{
      proposal: "p2",
      revision: 1,
      target: "access/staging.md",
      seq: 2,
      bodyHash: proposalEvent.payload.bodyHash,
      bodyBytes: Buffer.byteLength(body),
      decision: "accepted",
      decisionSeq: 3,
      apply: null,
    }]);
    assert.strictEqual(current.next, null);

    assert.deepStrictEqual((await report(home, ["event", "--seq", "2"])).event, proposalEvent);
    const chunk = await report(home, ["body", "--hash", proposalEvent.payload.bodyHash]);
    assert.strictEqual(chunk.text, body);
    assert.strictEqual(chunk.next, null);
    const decisions = await report(home, ["history", "--type", "decision"]);
    assert.deepStrictEqual((decisions.events as SecretaryEvent[]).map((event) => event.seq), [3]);
  });

  test("earlier history and body bytes stay unchanged after later appends and corrections", () => {
    const { home } = fixture("immutable");
    const store = openStore(home);
    let step = 0;
    for (let index = 0; index < 10; index++) {
      start(store, `r${index}`, at(step));
      append(store, "proposal", { ...proposal(`r${index}`, `claim ${index}`, `# Entry ${index}\n`), target: `entries/${index}.md` }, at(step + 1));
      step += 3;
    }
    const before = digests(store);
    assert.strictEqual([...before.keys()].filter((name) => name.startsWith("history/")).length, 20);

    const corrected = readEvent(store, 3);
    const correction = append(store, "correction", { attempt: "r9", corrects: 3, note: "The cited guide was the platform guide, not the access guide." }, at(step++));
    append(store, "proposal", { ...proposal("r9", "claim 1 revised", "# Entry 1, revised\n"), target: "entries/1.md", proposal: "p4" }, at(step++));
    append(store, "decision", { proposal: "p6", revision: 1, decision: "rejected", source: "user rejected p6 in conversation" }, at(step++));
    for (let index = 0; index < 30; index++) append(store, "correction", { attempt: "r9", corrects: index + 1, note: `note ${index}` }, at(step++));

    const later = digests(store);
    for (const [name, digest] of before) assert.strictEqual(later.get(name), digest, `${name} changed after later appends`);
    assert.strictEqual(later.size - before.size, 34);
    assert.deepStrictEqual(readEvent(store, 3), corrected, "a correction never rewrites the event it corrects");
    assert.strictEqual(correction.type, "correction");
    if (correction.type === "correction") assert.strictEqual(correction.payload.corrects, 3);
  });

  test("a pending proposal survives many unrelated events", async () => {
    const { home } = fixture("survives");
    const store = openStore(home);
    start(store, "first", at(0));
    const kept = append(store, "proposal", proposal("first"), at(0));
    complete(store, "first", at(1));
    assert.strictEqual(kept.type, "proposal");
    if (kept.type !== "proposal") return;
    let step = 2;
    for (let index = 0; index < 150; index++) {
      start(store, `day-${index}`, at(step++));
      const other = append(store, "proposal", { ...proposal(`day-${index}`, `other ${index}`), target: `other/${index}.md` }, at(step++));
      complete(store, `day-${index}`, at(step++));
      append(store, "decision", { proposal: `p${other.seq}`, revision: 1, decision: "rejected", source: "user rejected it" }, at(step++));
    }
    const expected = {
      proposal: "p2",
      revision: 1,
      target: "access/staging.md",
      seq: 2,
      bodyHash: kept.payload.bodyHash,
      bodyBytes: kept.payload.bodyBytes,
      decision: null,
      decisionSeq: null,
      apply: null,
    };
    assert.deepStrictEqual(status(store, null, at(step)).pending, [expected]);
    const cli = await report(home, ["status"]);
    assert.deepStrictEqual(cli.pending, [expected]);
    assert.strictEqual(cli.lastSeq, 603);
  });

  test("a newer revision supersedes the older one, and only rejection removes a proposal", async () => {
    const { home } = fixture("revisions");
    const store = openStore(home);
    start(store, "a1", at(0));
    append(store, "proposal", proposal("a1", "first revision"), at(0));
    const revised = append(store, "proposal", { ...proposal("a1", "second revision", "# Staging v2\n"), proposal: "p2" }, at(1));
    assert.strictEqual(revised.type, "proposal");
    if (revised.type !== "proposal") return;
    assert.strictEqual(revised.payload.proposal, "p2");
    assert.strictEqual(revised.payload.revision, 2);
    assert.deepStrictEqual(
      status(store, null, at(1)).pending.map((entry) => [entry.proposal, entry.revision, entry.seq, entry.bodyHash, entry.decision]),
      [["p2", 2, 3, revised.payload.bodyHash, null]],
    );

    const stale = await runExpect(1, home, ["append", "--type", "decision", "--json", "-"], JSON.stringify({ proposal: "p2", revision: 1, decision: "accepted", source: "user accepted revision 1" }));
    assert.match(stale.stderr, /revision 2/);
    append(store, "decision", { proposal: "p2", revision: 2, decision: "accepted", source: "user accepted p2 revision 2" }, at(2));
    assert.deepStrictEqual(status(store, null, at(2)).pending.map((entry) => [entry.decision, entry.decisionSeq]), [["accepted", 4]]);

    append(store, "proposal", { ...proposal("a1", "third revision"), proposal: "p2" }, at(3));
    assert.deepStrictEqual(
      status(store, null, at(3)).pending.map((entry) => [entry.revision, entry.decision]),
      [[3, null]],
      "acceptance of an older revision never carries to a newer one",
    );
    append(store, "decision", { proposal: "p2", revision: 3, decision: "deferred", source: "user deferred it" }, at(4));
    assert.deepStrictEqual(status(store, null, at(4)).pending.map((entry) => entry.decision), ["deferred"]);
    append(store, "decision", { proposal: "p2", revision: 3, decision: "rejected", source: "user rejected it" }, at(5));
    assert.deepStrictEqual(status(store, null, at(5)).pending, []);

    assertExit(1, () => append(store, "proposal", { ...proposal("a1"), proposal: "p2" }, at(6)), /not pending/);
    assertExit(1, () => append(store, "decision", { proposal: "p2", revision: 3, decision: "accepted", source: "late" }, at(6)), /not pending/);
    assert.deepStrictEqual(history(store, { after: 0, type: null, proposal: "p2" }).events.map((event) => event.seq), [2, 3, 4, 5, 6, 7]);
  });

  test("the checkpoint retains only each target's latest rejected revision", async () => {
    const { home } = fixture("latest-rejections");
    const store = openStore(home);
    start(store, "a1", at(0));
    const expected = new Map<string, Record<string, unknown>>();
    for (const [target, body] of [["z.md", "# First\n"], ["a.md", "# Other\n"], ["z.md", "# Later\n"]]) {
      const created = append(store, "proposal", { ...proposal("a1", "review", body), target }, at(0));
      const id = `p${created.seq}`;
      const revised = append(store, "proposal", { ...proposal("a1", "revised", body), target, proposal: id }, at(0));
      assert.ok(revised.type === "proposal");
      const decision = append(store, "decision", { proposal: id, revision: 2, decision: "rejected", source: "user" }, at(0));
      expected.set(target, { target, proposal: id, revision: 2, bodyHash: revised.payload.bodyHash, seq: decision.seq });
    }
    const entries = [expected.get("a.md"), expected.get("z.md")];
    const checkpoint = JSON.parse(readFileSync(join(store.dir, "state.json"), "utf8"));
    assert.deepStrictEqual(checkpoint.rejected, entries);
    assert.deepStrictEqual(await report(home, ["rejected"]), { rejected: entries, next: null });
    assert.deepStrictEqual(await report(home, ["rejected", "--cursor", "a.md"]), { rejected: [entries[1]], next: null });
    assert.deepStrictEqual(status(store, null, at(0)).pending, []);
    const recorded = digests(store);
    delete checkpoint.rejected;
    writeFileSync(join(store.dir, "state.json"), JSON.stringify(checkpoint));
    assert.strictEqual(status(store, null, at(0)).reason, "checkpoint-malformed");
    assert.match((await runExpect(1, home, ["rejected"])).stderr, /not ready.*recover/);
    assert.strictEqual(recover(store).complete, true);
    assert.deepStrictEqual(await report(home, ["rejected"]), { rejected: entries, next: null });
    assert.deepStrictEqual(digests(store), recorded);
  });

  test("rejected pages stay bounded and recover every target without reading lifetime decisions", async () => {
    const { home } = fixture("rejected-pages");
    const store = openStore(home);
    assert.deepStrictEqual(await report(home, ["rejected"]), { rejected: [], next: null });
    assert.ok(!existsSync(store.dir), "an empty rejection read creates no store");
    start(store, "a1", at(0));
    const expected: string[] = [];
    for (let index = 239; index >= 0; index--) {
      const target = `entries/${String(index).padStart(3, "0")}-${"é".repeat(180)}.md`;
      expected.unshift(target);
      const created = append(store, "proposal", { ...proposal("a1"), target }, at(0));
      append(store, "decision", { proposal: `p${created.seq}`, revision: 1, decision: "rejected", source: "user" }, at(0));
    }
    const readPages = async (): Promise<string[]> => {
      const found: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const page = await report(home, cursor === null ? ["rejected"] : ["rejected", "--cursor", cursor]);
        const entries = page.rejected as { target: string }[];
        assert.ok(entries.length > 0);
        found.push(...entries.map((entry) => entry.target));
        cursor = page.next as string | null;
        pages++;
      } while (cursor !== null);
      assert.ok(pages > 1);
      return found;
    };
    assert.deepStrictEqual(await readPages(), expected);
    const recorded = digests(store);
    unlinkSync(join(store.dir, "state.json"));
    assert.match((await runExpect(1, home, ["rejected"])).stderr, /missing-checkpoint/);
    assert.strictEqual(recover(store).complete, true);
    assert.deepStrictEqual(await readPages(), expected);
    assert.deepStrictEqual(digests(store), recorded);
    await runExpect(2, home, ["rejected", "--cursor", ""]);
  });

  test("a new proposal for a target that already has a pending one is refused", () => {
    const { home } = fixture("one-pending-per-target");
    const store = openStore(home);
    start(store, "a1", at(0));
    append(store, "proposal", proposal("a1", "first finding"), at(0));
    assertExit(1, () => append(store, "proposal", proposal("a1", "same target again"), at(1)), /p2@1 already proposes access\/staging\.md; record its next revision instead/);
    append(store, "proposal", { ...proposal("a1", "other target"), target: "access/prod.md" }, at(1));
    append(store, "decision", { proposal: "p2", revision: 1, decision: "rejected", source: "user rejected it" }, at(2));
    append(store, "proposal", proposal("a1", "proposed again after rejection"), at(3));
    assert.deepStrictEqual(status(store, null, at(3)).pending.map((entry) => entry.target), ["access/prod.md", "access/staging.md"]);
  });

  test("a first run is due now and arms no wake", () => {
    const { home } = fixture("first-run");
    const store = openStore(home);
    assert.deepStrictEqual(status(store, null, at(0)).review, { due: true, dueAt: null, blockedBy: null, wake: null });
    start(store, "first", at(0));
    append(store, "proposal", proposal("first"), at(0));
    assert.strictEqual(status(store, null, at(0)).review?.due, true, "a review in flight completes nothing");
  });

  test("a restart before the interval ends is not due and wakes at the due instant", () => {
    const { home } = fixture("not-due");
    const store = openStore(home);
    const reviewed = new Date("2026-07-14T09:17:42.000Z");
    start(store, "r1", new Date(reviewed.getTime() - 5 * MINUTE_MS));
    complete(store, "r1", reviewed);
    const restart = new Date(reviewed.getTime() + 2 * HOUR_MS);
    const dueAt = new Date(reviewed.getTime() + REVIEW_INTERVAL_MS);
    assert.strictEqual(dueAt.getTime() - restart.getTime(), 22 * HOUR_MS);
    const slot = new Date(Math.ceil(dueAt.getTime() / MINUTE_MS) * MINUTE_MS);
    const fired = slot.getMinutes() % 30 === 0 ? new Date(slot.getTime() + 2 * MINUTE_MS) : slot;
    const review = status(store, null, restart).review;
    assert.deepStrictEqual(review, {
      due: false,
      dueAt: dueAt.toISOString(),
      blockedBy: null,
      wake: { at: dueAt.toISOString(), cron: `${fired.getMinutes()} ${fired.getHours()} ${fired.getDate()} ${fired.getMonth() + 1} *` },
    });
    assert.strictEqual(status(store, null, new Date(dueAt.getTime() - 1)).review?.due, false);
  });

  test("a review falls due 24 hours after the last completed or partial review", () => {
    const { home } = fixture("due");
    const store = openStore(home);
    const reviewed = new Date("2026-07-14T09:00:00.000Z");
    start(store, "r1", reviewed);
    append(store, "review-completed", { attempt: "r1", outcome: "partial", summary: "One source unreadable.", unavailable: ["sources/locked.md"] }, reviewed);
    const dueAt = new Date(reviewed.getTime() + REVIEW_INTERVAL_MS);
    assert.deepStrictEqual(status(store, null, dueAt).review, { due: true, dueAt: dueAt.toISOString(), blockedBy: null, wake: null });
    start(store, "r2", dueAt);
    complete(store, "r2", new Date(dueAt.getTime() + 10 * MINUTE_MS));
    assert.strictEqual(status(store, null, new Date(dueAt.getTime() + HOUR_MS)).review?.due, false);
  });

  test("an interrupted explicit review before the daily deadline has no matching completion", () => {
    const store = openStore(fixture("explicit-interrupted").home);
    start(store, "prior", at(0));
    complete(store, "prior", at(0));
    const lastSeq = status(store, null, at(1)).lastSeq;
    start(store, "explicit", at(1));
    append(store, "attempt-stopped", { attempt: "explicit", reason: "interrupted" }, at(2));

    const current = status(store, null, at(2));
    assert.deepStrictEqual([current.lastReview?.attempt, current.activeAttempt, current.review?.due, current.review?.blockedBy], ["prior", null, false, null]);
    assert.ok(current.review?.wake, "the daily wake still exists without this attempt's completion");
    const audit = history(store, { after: lastSeq, type: null, proposal: null });
    assert.deepStrictEqual(audit.events.map((event) => event.type), ["attempt-started", "attempt-stopped"]);
    assert.strictEqual(audit.next, null);
  });

  for (const failure of ["unavailable", "refused"] as const) {
    test(`an explicit review ${failure} before attempt-started cannot borrow prior completion`, () => {
      const store = openStore(fixture(`explicit-${failure}`).home);
      start(store, "prior", at(0));
      complete(store, "prior", at(0));
      if (failure === "refused") start(store, "elsewhere", at(1), "session-other");
      const lastSeq = status(store, null, at(1)).lastSeq;
      const before = digests(store);
      if (failure === "refused") assertExit(1, () => start(store, "explicit", at(1)), /holds its lease/);

      const current = status(store, null, at(1));
      assert.deepStrictEqual([current.lastReview?.attempt, current.review?.due], ["prior", false]);
      assert.deepStrictEqual(history(store, { after: lastSeq, type: null, proposal: null }), { events: [], next: null });
      assert.deepStrictEqual(digests(store), before);
    });
  }

  for (const outcome of ["complete", "partial"] as const) {
    test(`the unfiltered audit finds a ${outcome} completion across pages after lastReview changes`, () => {
      const store = openStore(fixture(`explicit-completed-${outcome}`).home);
      start(store, "prior", at(0));
      complete(store, "prior", at(0));
      const lastSeq = status(store, null, at(1)).lastSeq;
      start(store, "explicit", at(1));
      for (let index = 0; index < 6; index++) {
        append(store, "correction", { attempt: "explicit", corrects: 2, note: `Source clarification ${index}: ${"x".repeat(12000)}` }, at(1));
      }
      const completed = append(store, "review-completed", { attempt: "explicit", outcome, summary: "Review finished.", unavailable: outcome === "partial" ? ["sources/locked.md"] : [] }, at(2));
      start(store, "later", at(3), "session-other");
      for (let index = 0; index < 6; index++) {
        append(store, "correction", { attempt: "later", corrects: 2, note: `Later source clarification ${index}: ${"x".repeat(12000)}` }, at(3));
      }
      complete(store, "later", at(3));
      assert.strictEqual(status(store, null, at(3)).lastReview?.attempt, "later");

      let afterSeq: number | null = lastSeq;
      const completions: SecretaryEvent[] = [];
      let pages = 0;
      while (afterSeq !== null) {
        const page = history(store, { after: afterSeq, type: null, proposal: null });
        assert.ok(pageBytes(page) <= OUTPUT_MAX_BYTES);
        if (pages === 0) assert.ok(!page.events.some((event) => event.type === "review-completed"), "the first page cannot establish completion");
        completions.push(...page.events.filter((event) => event.type === "review-completed" && event.payload.attempt === "explicit"));
        afterSeq = page.next;
        pages++;
      }
      assert.ok(pages > 1);
      assert.deepStrictEqual(completions, [completed], "the audit retains this attempt's completion despite a later review");
    });
  }

  test("after missed days exactly one review is due, and completing it moves the next one 24 hours on", () => {
    const { home } = fixture("missed-days");
    const store = openStore(home);
    const reviewed = new Date("2026-07-01T08:00:00.000Z");
    start(store, "old", reviewed);
    complete(store, "old", reviewed);
    const back = new Date(reviewed.getTime() + 5 * REVIEW_INTERVAL_MS + 3 * HOUR_MS);
    const missed = status(store, null, back).review;
    assert.deepStrictEqual(missed, {
      due: true,
      dueAt: new Date(reviewed.getTime() + REVIEW_INTERVAL_MS).toISOString(),
      blockedBy: null,
      wake: null,
    });
    start(store, "catch-up", back);
    const done = new Date(back.getTime() + 20 * MINUTE_MS);
    complete(store, "catch-up", done);
    const after = status(store, null, new Date(done.getTime() + MINUTE_MS)).review;
    assert.strictEqual(after?.due, false, "one review clears every missed day");
    assert.strictEqual(after?.dueAt, new Date(done.getTime() + REVIEW_INTERVAL_MS).toISOString());
    assert.strictEqual(after?.wake?.at, after?.dueAt);
    assert.strictEqual(history(store, { after: 0, type: "attempt-started", proposal: null }).events.length, 2, "no missed day is replayed");
  });

  test("a live lease refuses a competing start and expires into supersession", async () => {
    const { home } = fixture("lease");
    const store = openStore(home);
    const begun = new Date("2026-07-14T10:00:00.000Z");
    start(store, "elsewhere", begun, "session-other");
    const leaseUntil = new Date(begun.getTime() + ATTEMPT_LEASE_MS);
    const during = new Date(begun.getTime() + 20 * MINUTE_MS);
    const review = status(store, null, during).review;
    assert.deepStrictEqual(review?.blockedBy, { attempt: "elsewhere", owner: "session-other", job: "review", at: begun.toISOString(), seq: 1, leaseUntil: leaseUntil.toISOString() });
    assert.deepStrictEqual([review?.due, review?.wake?.at], [true, leaseUntil.toISOString()]);
    assertExit(1, () => start(store, "here", during), /elsewhere by session-other.*holds its lease until 2026-07-14T11:00:00\.000Z and may still be live elsewhere/);

    assert.strictEqual(status(store, null, leaseUntil).review?.blockedBy, null, "the lease ends at leaseUntil");
    const superseding = start(store, "here", leaseUntil);
    assert.strictEqual(superseding.seq, 2);
    assert.deepStrictEqual(status(store, null, leaseUntil).activeAttempt, { attempt: "here", owner: OWNER, job: "review", at: leaseUntil.toISOString(), seq: 2 });

    const live = fixture("lease-cli");
    start(openStore(live.home), "elsewhere", new Date(Date.now() - 10 * MINUTE_MS), "session-other");
    const refused = await runExpect(1, live.home, ["append", "--type", "attempt-started", "--json", "-"], JSON.stringify({ attempt: "here", owner: OWNER, job: "review" }));
    assert.match(refused.stderr, /elsewhere by session-other.*may still be live elsewhere/);
    const blocked = (await report(live.home, ["status"])).review as { readonly blockedBy: { readonly owner: string } | null };
    assert.strictEqual(blocked.blockedBy?.owner, "session-other");
  });

  test("a blocked review that is not yet due wakes at the later of its lease and due instant", () => {
    const { home } = fixture("blocked-not-due");
    const store = openStore(home);
    const reviewed = new Date("2026-07-14T10:00:00.000Z");
    start(store, "r1", reviewed);
    complete(store, "r1", reviewed);
    const early = new Date(reviewed.getTime() + REVIEW_INTERVAL_MS - 30 * MINUTE_MS);
    start(store, "early", early, "session-other");
    const now = new Date(early.getTime() + 5 * MINUTE_MS);
    const review = status(store, null, now).review;
    assert.strictEqual(review?.due, false);
    assert.strictEqual(review?.blockedBy?.attempt, "early");
    assert.strictEqual(review?.wake?.at, new Date(early.getTime() + ATTEMPT_LEASE_MS).toISOString());
    const leaseless = status(store, null, new Date(early.getTime() + 2 * ATTEMPT_LEASE_MS)).review;
    assert.deepStrictEqual([leaseless?.due, leaseless?.blockedBy, leaseless?.wake], [true, null, null]);
  });

  test("a stopped or superseded attempt's late results never land", async () => {
    const { home } = fixture("late");
    const store = openStore(home);
    const begun = new Date("2026-07-14T10:00:00.000Z");
    start(store, "stopped", begun);
    append(store, "proposal", proposal("stopped", "before stop"), begun);
    const stoppedAt = new Date(begun.getTime() + 5 * MINUTE_MS);
    const stop = append(store, "attempt-stopped", { attempt: "stopped", reason: "stopped" }, stoppedAt);
    assert.strictEqual(stop.type, "attempt-stopped");
    assert.deepStrictEqual(status(store, null, stoppedAt).activeAttempt, null);
    assert.strictEqual(status(store, null, stoppedAt).review?.blockedBy, null, "a stopped attempt holds no lease");
    const recorded = digests(store);
    const late = new Date(stoppedAt.getTime() + MINUTE_MS);
    assertExit(1, () => complete(store, "stopped", late), /no attempt is active, so attempt stopped records nothing/);
    assertExit(1, () => append(store, "proposal", proposal("stopped", "after stop"), late), /no attempt is active/);
    assertExit(1, () => append(store, "attempt-stopped", { attempt: "stopped", reason: "interrupted" }, late), /no attempt is active/);
    assert.deepStrictEqual(digests(store), recorded, "a refused late result writes no event or body");
    assert.strictEqual(status(store, null, late).review?.due, true, "a stopped review completes nothing");

    start(store, "interrupted", late);
    append(store, "attempt-stopped", { attempt: "interrupted", reason: "interrupted" }, late);
    const old = new Date(late.getTime() + MINUTE_MS);
    start(store, "abandoned", old, "session-other");
    const newer = new Date(old.getTime() + ATTEMPT_LEASE_MS + MINUTE_MS);
    start(store, "current", newer);
    for (const [type, payload] of [
      ["review-completed", { attempt: "abandoned", outcome: "complete", summary: "late", unavailable: [] }],
      ["proposal", proposal("abandoned", "superseded")],
      ["attempt-stopped", { attempt: "abandoned", reason: "stopped" }],
    ] as const) {
      assertExit(1, () => append(store, type, payload, newer), /attempt abandoned is not the active attempt current; a stopped, superseded, or unknown attempt records nothing/);
    }
    const cli = await runExpect(1, home, ["append", "--type", "proposal", "--json", "-"], JSON.stringify(proposal("abandoned", "superseded via CLI")));
    assert.match(cli.stderr, /not the active attempt current/);
    complete(store, "current", newer);
    assert.deepStrictEqual(
      history(store, { after: 0, type: null, proposal: null }).events.map((event) => [event.type, "attempt" in event.payload ? event.payload.attempt : null]),
      [
        ["attempt-started", "stopped"],
        ["proposal", "stopped"],
        ["attempt-stopped", "stopped"],
        ["attempt-started", "interrupted"],
        ["attempt-stopped", "interrupted"],
        ["attempt-started", "abandoned"],
        ["attempt-started", "current"],
        ["review-completed", "current"],
      ],
    );
  });

  test("a wake slot is a local minute off :00 and :30, never before its instant", () => {
    const from = Date.parse("2026-07-15T00:00:00.000Z");
    for (let offset = 0; offset < REVIEW_INTERVAL_MS; offset += 7 * MINUTE_MS + 13 * 1000) {
      const instant = new Date(from + offset);
      const cron = wakeCron(instant, new Date(from - HOUR_MS));
      const slot = cronSlot(cron, instant);
      assert.notStrictEqual(slot.getMinutes() % 30, 0, `${instant.toISOString()} -> ${cron}`);
      assert.ok(slot.getTime() >= instant.getTime(), `${cron} fires before ${instant.toISOString()}`);
      assert.ok(slot.getTime() - instant.getTime() < 3 * MINUTE_MS, `${cron} fires too long after ${instant.toISOString()}`);
    }
    const now = new Date("2026-07-15T08:10:40.000Z");
    for (const instant of [new Date(now.getTime() - 5 * MINUTE_MS), new Date(now.getTime() + 10 * 1000)]) {
      const slot = cronSlot(wakeCron(instant, now), now);
      assert.ok(slot.getTime() >= now.getTime() + MINUTE_MS, "a wake is armed at least a minute ahead of the status call");
    }
    const yearEnd = new Date(2026, 11, 31, 23, 59, 30);
    assert.strictEqual(wakeCron(yearEnd, new Date(yearEnd.getTime() - HOUR_MS)), "2 0 1 1 *");
  });

  test("the CLI status reports the store id and a wake cron in the host's local time", async () => {
    const { home } = fixture("cli-wake");
    const store = openStore(home);
    const minimum = Date.now() + 3 * HOUR_MS;
    const dueAt = new Date(Math.ceil(minimum / HOUR_MS) * HOUR_MS - 30 * 1000);
    const reviewed = new Date(dueAt.getTime() - REVIEW_INTERVAL_MS);
    start(store, "r1", reviewed);
    complete(store, "r1", reviewed);
    const slotUtc = new Date(dueAt.getTime() + 30 * 1000 + 2 * MINUTE_MS);
    const expectations: readonly (readonly [string, number])[] = [["UTC", 0], ["Asia/Kolkata", 330]];
    for (const [zone, offsetMinutes] of expectations) {
      const local = new Date(slotUtc.getTime() + offsetMinutes * MINUTE_MS);
      const cron = `${local.getUTCMinutes()} ${local.getUTCHours()} ${local.getUTCDate()} ${local.getUTCMonth() + 1} *`;
      const result = await exec(process.execPath, [SCRIPT, "status"], { env: { ...process.env, HOME: home, TZ: zone }, encoding: "utf8" });
      assert.strictEqual(result.status, 0, result.stderr);
      const parsed = JSON.parse(result.stdout);
      assert.strictEqual(parsed.id, store.id);
      assert.deepStrictEqual(parsed.review, { due: false, dueAt: dueAt.toISOString(), blockedBy: null, wake: { at: dueAt.toISOString(), cron } }, zone);
    }
  });

  test("status refuses a checkpoint recorded for another runbook", async () => {
    const { home } = fixture("checkpoint-other-runbook");
    const store = openStore(home);
    start(store, "review", at(0));
    const path = join(store.dir, "state.json");
    const checkpoint = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    writeFileSync(path, `${JSON.stringify({ ...checkpoint, runbook: "/elsewhere" })}\n`);
    assert.match((await runExpect(2, home, ["status"])).stderr, /belongs to runbook \/elsewhere/);
  });

  test("apply refuses a pending pointer whose event does not hold its revision", () => {
    const { home } = fixture("checkpoint-pointer-mismatch");
    const store = openStore(home);
    start(store, "review", at(0));
    const event = append(store, "proposal", proposal("review"), at(0));
    assert.ok(event.type === "proposal");
    if (event.type !== "proposal") return;
    complete(store, "review", at(0));
    accept(store, event.payload.proposal, 1, at(0));
    start(store, "apply", at(1), OWNER, "apply");
    const path = join(store.dir, "state.json");
    const checkpoint = JSON.parse(readFileSync(path, "utf8")) as { pending: { seq: number }[] };
    checkpoint.pending[0].seq = 1;
    writeFileSync(path, `${JSON.stringify(checkpoint)}\n`);
    assertExit(2, () => applyProposal(store, { attempt: "apply", proposal: event.payload.proposal, revision: 1 }, at(1)), /checkpoint disagrees with history/);
  });

  test("publication never overwrites an existing file", async () => {
    const dir = join(TEST_ROOT, "publish");
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "000000000001.json"), "original\n");
    assert.strictEqual(publishFile(dir, "000000000001.json", "replacement\n"), "exists");
    assert.strictEqual(readFileSync(join(dir, "000000000001.json"), "utf8"), "original\n");
    assert.strictEqual(publishFile(dir, "000000000002.json", "second\n"), "created");
    assert.deepStrictEqual(readdirSync(dir).sort(), ["000000000001.json", "000000000002.json"], "no temporary file survives publication");
    assert.strictEqual(readFileSync(join(dir, "000000000002.json"), "utf8"), "second\n");

    const { home } = fixture("bodies");
    const store = openStore(home);
    start(store, "a1", at(0));
    const first = append(store, "proposal", proposal("a1", "one", "# Shared body\n"), at(0));
    const second = append(store, "proposal", { ...proposal("a1", "two", "# Shared body\n"), target: "other.md" }, at(1));
    assert.ok(first.type === "proposal" && second.type === "proposal");
    if (first.type !== "proposal" || second.type !== "proposal") return;
    assert.strictEqual(first.payload.bodyHash, second.payload.bodyHash);
    assert.deepStrictEqual(readdirSync(join(store.dir, "bodies")), [first.payload.bodyHash]);

    const tampered = "# Tampered\n";
    const victimBody = "# Victim\n";
    const victimHash = createHash("sha256").update(victimBody).digest("hex");
    writeFileSync(join(store.dir, "bodies", victimHash), tampered);
    const refused = await runExpect(2, home, ["append", "--type", "proposal", "--json", "-"], JSON.stringify({ ...proposal("a1", "three", victimBody), target: "victim.md" }));
    assert.match(refused.stderr, /does not match its hash/);
    assert.strictEqual(readFileSync(join(store.dir, "bodies", victimHash), "utf8"), tampered);
    assert.strictEqual(status(store, null, at(2)).lastSeq, 3, "a refused body publishes no event");
  });

  test("a missing, behind, or ahead checkpoint reports not ready and blocks appends", async () => {
    const fresh = fixture("fresh");
    const empty = await report(fresh.home, ["status"]);
    assert.strictEqual(empty.ready, true);
    assert.strictEqual(empty.lastSeq, 0);
    assert.deepStrictEqual(empty.pending, []);
    assert.ok(!existsSync(openStore(fresh.home).dir), "reading status creates no store");

    const { home } = fixture("readiness");
    const store = openStore(home);
    start(store, "a0", at(0));
    for (let index = 0; index < 3; index++) append(store, "proposal", { ...proposal("a0", `claim ${index}`), target: `entries/${index}.md` }, at(index));
    const checkpoint = join(store.dir, "state.json");
    const saved = join(TEST_ROOT, "readiness-state.json");
    copyFileSync(checkpoint, saved);
    complete(store, "a0", at(3));
    const recorded = digests(store);

    unlinkSync(checkpoint);
    const missingReport = await report(home, ["status"]);
    assert.deepStrictEqual(
      [missingReport.id, missingReport.ready, missingReport.reason, missingReport.lastSeq, missingReport.review, missingReport.pendingTotal, missingReport.pending],
      [basename(store.dir), false, "missing-checkpoint", 5, null, null, []],
    );
    assert.match((await runExpect(1, home, ["append", "--type", "attempt-started", "--json", "-"], JSON.stringify({ attempt: "a2", owner: OWNER, job: "review" }))).stderr, /not ready \(missing-checkpoint\)/);
    assert.ok(!existsSync(checkpoint), "a refused append writes no checkpoint");
    assert.strictEqual(((await report(home, ["history"])).events as SecretaryEvent[]).length, 5, "history stays readable while not ready");

    copyFileSync(saved, checkpoint);
    const behind = await report(home, ["status"]);
    assert.deepStrictEqual([behind.ready, behind.reason, behind.processedSeq], [false, "checkpoint-behind", 4]);
    assertExit(1, () => start(store, "a2", at(4)), /checkpoint-behind/);

    const ahead = JSON.parse(readFileSync(saved, "utf8"));
    writeFileSync(checkpoint, JSON.stringify({ ...ahead, processed: { seq: 99 } }));
    assert.strictEqual(status(store, null, at(4)).reason, "checkpoint-ahead");
    assertExit(1, () => start(store, "a2", at(4)), /checkpoint-ahead/);
    assert.deepStrictEqual(digests(store), recorded, "no readiness state rewrites history");

    writeFileSync(checkpoint, "{");
    const malformed = await report(home, ["status"]);
    assert.deepStrictEqual([malformed.ready, malformed.reason, malformed.processedSeq, malformed.pending], [false, "checkpoint-malformed", null, []]);
    assertExit(1, () => start(store, "a2", at(4)), /checkpoint-malformed/);
    assert.deepStrictEqual(digests(store), recorded, "a malformed checkpoint rewrites no history");
  });

  test("runbookRoot configuration selects one store per physical runbook", async () => {
    const home = join(TEST_ROOT, "config");
    rmSync(home, { recursive: true, force: true });
    mkdirSync(join(home, "Notes", "runbook"), { recursive: true });
    mkdirSync(join(home, "Notes", "other"), { recursive: true });
    writeFileSync(join(home, "Notes", "file.md"), "not a directory\n");

    assert.match((await runExpect(1, home, ["status"])).stderr, /no runbookRoot is configured/);
    configure(home, JSON.stringify({ taskRoots: [] }));
    assert.match((await runExpect(1, home, ["status"])).stderr, /no runbookRoot is configured/);
    for (const value of [5, "", "   ", "Notes/runbook", "~Notes/runbook", null]) {
      configure(home, JSON.stringify({ runbookRoot: value }));
      await runExpect(2, home, ["status"]);
    }
    configure(home, "{");
    assert.match((await runExpect(2, home, ["status"])).stderr, /not valid JSON/);
    configure(home, "[]");
    await runExpect(2, home, ["status"]);
    configure(home, JSON.stringify({ runbookRoot: "~/Notes/absent" }));
    assert.match((await runExpect(2, home, ["status"])).stderr, /unavailable/);
    configure(home, JSON.stringify({ runbookRoot: "~/Notes/file.md" }));
    assert.match((await runExpect(2, home, ["status"])).stderr, /not a directory/);

    configure(home, JSON.stringify({ runbookRoot: "~/Notes/runbook" }));
    const tilde = openStore(home);
    assert.strictEqual(tilde.runbook, realpathSync(join(home, "Notes", "runbook")));
    assert.ok(tilde.dir.startsWith(join(home, ".local", "state", "agents-kit", "secretary", "runbook", "runbook-")));
    configure(home, JSON.stringify({ runbookRoot: join(home, "Notes", "runbook") }));
    assert.strictEqual(openStore(home).dir, tilde.dir);
    symlinkSync(join(home, "Notes", "runbook"), join(home, "alias"));
    configure(home, JSON.stringify({ runbookRoot: "~/alias" }));
    assert.strictEqual(openStore(home).dir, tilde.dir, "an alias of the same directory shares its history");

    start(tilde, "a1", at(0));
    configure(home, JSON.stringify({ runbookRoot: "~/Notes/other" }));
    const other = openStore(home);
    assert.notStrictEqual(other.dir, tilde.dir);
    assert.strictEqual((await report(home, ["status"])).lastSeq, 0, "a different runbook path never sees another runbook's history");
    configure(home, JSON.stringify({ runbookRoot: "~/Notes/runbook" }));
    assert.strictEqual((await report(home, ["status"])).lastSeq, 1);
  });

  test("runbookRoot is used exactly as written, so surrounding whitespace is never trimmed", async () => {
    const home = join(TEST_ROOT, "config-whitespace");
    rmSync(home, { recursive: true, force: true });
    mkdirSync(join(home, "Notes", "runbook"), { recursive: true });

    for (const value of ["   ", " ~/Notes/runbook", ` ${join(home, "Notes", "runbook")}`]) {
      configure(home, JSON.stringify({ runbookRoot: value }));
      assert.match((await runExpect(2, home, ["status"])).stderr, /must be an absolute or ~\/ path/, `${JSON.stringify(value)} is a relative path`);
    }

    configure(home, JSON.stringify({ runbookRoot: "~/Notes/runbook " }));
    const absent = (await runExpect(2, home, ["status"])).stderr;
    assert.ok(absent.includes(`configured runbook ${join(home, "Notes", "runbook ")} is unavailable`), absent);

    mkdirSync(join(home, "Notes", "runbook "));
    assert.strictEqual(openStore(home).runbook, realpathSync(join(home, "Notes", "runbook ")));
    assert.notStrictEqual(openStore(home).runbook, realpathSync(join(home, "Notes", "runbook")));
  });

  test("long runbook names append and reopen distinct stores within the component limit", () => {
    const { home } = fixture("long-runbook-names");
    const prefix = "r".repeat(238);
    const names = [`${prefix}aa`, `${prefix}ab`, prefix, "runbook"];
    const ids = new Set<string>();

    for (const name of names) {
      const runbook = join(home, "Notes", name);
      mkdirSync(runbook, { recursive: true });
      configure(home, JSON.stringify({ runbookRoot: runbook }));
      const store = openStore(home);
      const event = start(store, "a1", at(0));
      assert.strictEqual(event.seq, 1);
      assert.ok(Buffer.byteLength(basename(store.dir)) <= 255);
      const hash = createHash("sha256").update(realpathSync(runbook)).digest("hex").slice(0, 16);
      assert.strictEqual(store.id, `${name.slice(0, 238)}-${hash}`);
      ids.add(store.id);

      const reopened = openStore(home);
      assert.strictEqual(reopened.dir, store.dir);
      assert.deepStrictEqual(readEvent(reopened, 1), event);
      assert.strictEqual(status(reopened, null, at(1)).lastSeq, 1);
    }

    assert.strictEqual(ids.size, names.length);
  });

  test("an earlier clock never writes into an older day directory", () => {
    const { home } = fixture("clock");
    const store = openStore(home);
    start(store, "a1", new Date("2026-05-10T12:00:00.000Z"));
    const late = complete(store, "a1", new Date("2026-05-09T12:00:00.000Z"));
    start(store, "a2", new Date("2026-05-11T00:00:00.000Z"));
    assert.strictEqual(late.at, "2026-05-09T12:00:00.000Z");
    assert.deepStrictEqual(files(join(store.dir, "history")), [
      "2026-05-10/000000000001.json",
      "2026-05-10/000000000002.json",
      "2026-05-11/000000000003.json",
    ]);
    assert.deepStrictEqual(history(store, { after: 0, type: null, proposal: null }).events.map((event) => event.seq), [1, 2, 3]);
    assert.strictEqual(readEvent(store, 2).seq, 2);
  });

  test("an ownerless mutation lock whose dead claimer's claim holds an empty or malformed record is reclaimed once unchanged for ten seconds", async () => {
    const { home } = fixture("claimed-unreadable-record-lock");
    const store = openStore(home);
    start(store, "a1", at(0));
    const lock = join(store.dir, "lock");
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - HOUR_MS);

    for (const body of ["", "{\"pid\":", JSON.stringify({ pid: process.pid, at: new Date().toISOString() })]) {
      mkdirSync(lock);
      writeFileSync(join(lock, `claim-${dead}-interrupted.json`), body);
      utimesSync(lock, hourAgo, hourAgo);
      assert.strictEqual((await report(home, ["status"])).lastSeq, 1, `a claim holding ${JSON.stringify(body)} is reclaimed`);
      assert.ok(!existsSync(lock));
    }
    assert.ok(readdirSync(store.dir).every((name) => !name.startsWith("lock.")), "no set-aside lock survives");
  });

  test("a mutation lock acquisition whose store turns read-only between staging and rename reports the lock error, not the staged directory's removal", async () => {
    const { home } = fixture("read-only-staged-lock");
    const store = openStore(home);
    start(store, "a1", at(0));
    const lock = join(store.dir, "lock");
    mkdirSync(lock);
    writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: "held" }));
    mkdirSync(join(home, "bin"));
    writeFileSync(join(home, "bin", "ps"), `#!/bin/sh\nchmod 500 '${store.dir}'\n`, { mode: 0o755 });
    try {
      const result = await runExpect(2, home, ["status"], undefined, { PATH: `${join(home, "bin")}:${process.env.PATH}` });
      assert.match(result.stderr, /^\[secretary-state\] cannot create lock .*\/lock: EACCES\n$/);
    } finally {
      chmodSync(store.dir, 0o700);
    }
  });

  test("the mutation lock reclaims a lock whose owner pid now names a later-started process", async (t) => {
    const { home } = fixture("reused-lock");
    const store = openStore(home);
    start(store, "a1", at(0));
    const lock = join(store.dir, "lock");
    const reused = spawnLiveChild(t);
    mkdirSync(lock);
    writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: reused.pid, at: new Date(Date.now() - 3600000).toISOString(), token: "reused" }));
    assert.strictEqual((await report(home, ["status"])).lastSeq, 1, "status proceeds after reclaiming the lock");
    assert.ok(!existsSync(lock), "the reclaimed lock is released after the status read");
    assert.ok(readdirSync(store.dir).every((name) => !name.startsWith("lock.")), "no set-aside lock survives");
  });

  test("a token any earlier attempt started is refused, including after recovery", () => {
    const store = openStore(fixture("token-reuse").home);
    start(store, "first", at(0));
    complete(store, "first", at(0));
    start(store, "second", at(1));
    append(store, "attempt-stopped", { attempt: "second", reason: "stopped" }, at(1));
    start(store, "third", at(2));
    complete(store, "third", at(2));
    const reuse = () => {
      for (const attempt of ["first", "second", "third"]) {
        assertExit(1, () => start(store, attempt, at(3)), /already recorded/);
      }
    };
    reuse();
    unlinkSync(join(store.dir, "state.json"));
    assert.strictEqual(recover(store).complete, true);
    reuse();
    assert.strictEqual(start(store, "fourth", at(3)).payload.attempt, "fourth");
  });

  test("a malformed or missing committed event stops reads with its location", async () => {
    const { home } = fixture("malformed");
    const store = openStore(home);
    for (let index = 0; index < 3; index++) start(store, `a${index}`, at(index * 3));
    const day = at(0).toISOString().slice(0, 10);
    const second = join(store.dir, "history", day, "000000000002.json");
    writeFileSync(second, "{not json");

    assert.ok((await runExpect(2, home, ["history"])).stderr.includes(second));
    assert.ok((await runExpect(2, home, ["event", "--seq", "2"])).stderr.includes(second));
    assert.strictEqual(((await report(home, ["event", "--seq", "1"])).event as SecretaryEvent).seq, 1);
    assert.deepStrictEqual(((await report(home, ["history", "--after", "2"])).events as SecretaryEvent[]).map((event) => event.seq), [3]);

    writeFileSync(second, JSON.stringify({ ...readEvent(store, 1), seq: 2 }).replace(/"seq":2/, "\"seq\":5"));
    assert.match((await runExpect(2, home, ["history"])).stderr, /seq does not match/);
    unlinkSync(second);
    assert.match((await runExpect(2, home, ["history"])).stderr, /missing or misorders seq 2/);
    assert.match((await runExpect(2, home, ["event", "--seq", "2"])).stderr, /missing or misorders seq 2/);
  });

  test("body reads stay bounded and reassemble the stored bytes", async () => {
    const { home } = fixture("body-reads");
    const store = openStore(home);
    start(store, "a1", at(0));
    const mixed = Array.from({ length: 2500 }, (_, index) => `line ${index}: é 日本 🙂\n`).join("");
    const controls = "\u0001".repeat(20000);
    for (const [index, body] of [mixed, controls].entries()) {
      const event = append(store, "proposal", { ...proposal("a1", `body ${index}`, body), target: `body-${index}.md` }, at(index));
      assert.ok(event.type === "proposal");
      if (event.type !== "proposal") return;
      let offset: number | null = 0;
      const pieces: string[] = [];
      let calls = 0;
      while (offset !== null) {
        const chunk = await report(home, ["body", "--hash", event.payload.bodyHash, "--offset", String(offset)]);
        assert.ok((chunk.length as number) <= BODY_CHUNK_MAX_BYTES);
        assert.strictEqual(chunk.bytes, Buffer.byteLength(body));
        pieces.push(chunk.text as string);
        offset = chunk.next as number | null;
        calls++;
      }
      assert.ok(calls > 1);
      assert.strictEqual(pieces.join(""), body);
    }
    const mixedHash = createHash("sha256").update(mixed).digest("hex");
    const inside = Buffer.from(mixed).indexOf(Buffer.from("é")) + 1;
    assert.match((await runExpect(2, home, ["body", "--hash", mixedHash, "--offset", String(inside)])).stderr, /inside a UTF-8 character/);
    await runExpect(2, home, ["body", "--hash", mixedHash, "--offset", String(Buffer.byteLength(mixed) + 1)]);
    const end = readBody(store, mixedHash, Buffer.byteLength(mixed), 16);
    assert.deepStrictEqual([end.text, end.length, end.next], ["", 0, null]);
    const small = readBody(store, mixedHash, 0, 8);
    assert.ok(small.length <= 8 && small.next === small.length);
  });

  test("an apply writes nothing before acceptance and then exactly the accepted body", async () => {
    const fx = seeded("apply-once", { "README.md": "# Runbook\n", "access/staging.md": STAGING_V1, "personal/library.md": "# Library\n" });
    const { home, runbook, store, sibling } = fx;
    const target = join(runbook, "access", "staging.md");
    chmodSync(target, 0o640);
    const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
    const untouched = manifest(runbook);
    const siblingBytes = readFileSync(sibling);
    const recorded = digests(store);

    start(store, "apply-early", at(1), OWNER, "apply");
    const early = { attempt: "apply-early", proposal: id, revision: 1 };
    assertExit(1, () => applyProposal(store, early, at(1)), /not accepted; only a recorded acceptance of that revision authorizes a write/);
    append(store, "decision", { proposal: id, revision: 1, decision: "deferred", source: "user message: \"later\"" }, at(1));
    assertExit(1, () => applyProposal(store, early, at(1)), /not accepted/);
    append(store, "attempt-stopped", { attempt: "apply-early", reason: "stopped" }, at(2));
    start(store, "review-job", at(2));
    assertExit(1, () => applyProposal(store, { ...early, attempt: "review-job" }, at(2)), /attempt review-job runs the review job, not apply/);
    append(store, "attempt-stopped", { attempt: "review-job", reason: "stopped" }, at(2));
    assert.deepStrictEqual(manifest(runbook), untouched, "no runbook byte changes before acceptance");
    assertKept(recorded, store);

    accept(store, id, 1, at(3));
    start(store, "apply-1", at(4), OWNER, "apply");
    const lastSeq = status(store, null, at(4)).lastSeq;
    const prior = digests(store);
    const applied = (await report(home, ["apply", "--attempt", "apply-1", "--proposal", id, "--revision", "1"])).event as SecretaryEvent;
    assert.strictEqual(applied.type, "apply-result");
    if (applied.type !== "apply-result") return;
    assert.deepStrictEqual(applied.payload, { attempt: "apply-1", proposal: id, revision: 1, target: "access/staging.md", outcome: "applied", observed: sha(STAGING_V2), recovered: false });

    const stored = pointerBody(store, sha(STAGING_V2));
    assert.ok(readFileSync(target).equals(Buffer.from(stored)), "the target holds the stored body's bytes");
    assert.strictEqual(statSync(target).mode & 0o777, 0o640, "the replacement keeps the target's mode");
    assert.deepStrictEqual(changedPaths(untouched, manifest(runbook)), ["access/staging.md"], "only the target changed");
    assert.ok(readFileSync(sibling).equals(siblingBytes), "a file beside the runbook is untouched");
    assertKept(prior, store);
    assert.deepStrictEqual(
      history(store, { after: lastSeq, type: null, proposal: null }).events.map((event) => event.type),
      ["apply-intent", "apply-result"],
    );
    const after = status(store, null, at(5));
    assert.deepStrictEqual([after.pending.some((entry) => entry.proposal === id), after.activeAttempt], [false, null]);

    const written = manifest(runbook);
    assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(5)), /no attempt is active/);
    start(store, "apply-2", at(5), OWNER, "apply");
    assertExit(1, () => applyProposal(store, { attempt: "apply-2", proposal: id, revision: 1 }, at(5)), /not pending/);
    assert.deepStrictEqual(manifest(runbook), written, "a repeated apply writes nothing");
    assert.deepStrictEqual(history(store, { after: 0, type: null, proposal: id }).events.map((event) => event.type), ["proposal", "decision", "decision", "apply-intent", "apply-result"]);
  });

  test("a changed target or an older revision's decision holds the write until a new revision is accepted", () => {
    const fx = seeded("apply-conflict", { "access/staging.md": STAGING_V1 });
    const { runbook, store } = fx;
    const target = join(runbook, "access", "staging.md");
    start(store, "r1", at(0));
    const id = propose(fx, "r1", "access/staging.md", "# Staging v1 proposal\n", at(0));
    propose(fx, "r1", "access/staging.md", STAGING_V2, at(0), id);
    complete(store, "r1", at(0));
    assertExit(1, () => accept(store, id, 1, at(1)), /at revision 2; a decision for revision 1 does not apply/);
    start(store, "stale", at(1), OWNER, "apply");
    assertExit(1, () => applyProposal(store, { attempt: "stale", proposal: id, revision: 1 }, at(1)), /at revision 2, not 1/);
    append(store, "attempt-stopped", { attempt: "stale", reason: "stopped" }, at(1));

    accept(store, id, 2, at(2));
    const edited = "# Staging\n\nThe user edited this after the proposal.\n";
    writeFileSync(target, edited);
    const untouched = manifest(runbook);
    start(store, "apply-1", at(3), OWNER, "apply");
    const prior = digests(store);
    assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 2 }, at(3)), new RegExp(`conflict recorded at seq \\d+: access/staging\\.md is sha256 ${sha(edited)}, not the accepted revision's before \\(sha256 ${sha(STAGING_V1)}\\); nothing was written`));
    assert.deepStrictEqual(manifest(runbook), untouched, "a conflict writes nothing");
    assertKept(prior, store);
    const conflicted = status(store, null, at(3));
    assert.strictEqual(conflicted.activeAttempt, null, "a conflict ends the apply job");
    const entry = conflicted.pending.find((candidate) => candidate.proposal === id);
    assert.deepStrictEqual([entry?.revision, entry?.decision, entry?.apply?.state, entry?.apply?.attempt], [2, "accepted", "conflict", "apply-1"]);
    const result = readEvent(store, conflicted.lastSeq);
    assert.ok(result.type === "apply-result" && result.payload.outcome === "conflict" && result.payload.observed === sha(edited));

    assertExit(1, () => accept(store, id, 2, at(4)), /conflicted when applied at seq \d+; only a new revision can be accepted/);
    start(store, "apply-2", at(4), OWNER, "apply");
    assertExit(1, () => applyProposal(store, { attempt: "apply-2", proposal: id, revision: 2 }, at(4)), /conflicted when applied/);
    assertExit(1, () => holdProposal(store, { attempt: "apply-2", proposal: id, revision: 2 }, at(4)), /already conflicted/);
    assertExit(1, () => append(store, "proposal", { ...proposal("apply-2"), target: "access/staging.md" }, at(4)), /an apply attempt records only a new revision of a pending proposal/);
    assertExit(1, () => append(store, "proposal", { ...proposal("apply-2"), target: "access/other.md", proposal: id }, at(4)), /a revision keeps its target/);
    const merged = "# Staging\n\nThe user edited this after the proposal.\nUse context example-staging.\n";
    propose(fx, "apply-2", "access/staging.md", merged, at(4), id);
    const held = holdProposal(store, { attempt: "apply-2", proposal: id, revision: 2 }, at(4));
    assert.ok(held.type === "apply-result" && held.payload.outcome === "held" && held.payload.observed === null);
    assert.strictEqual(status(store, null, at(4)).activeAttempt, null, "a hold ends the apply job");
    const revised = pointer(store, id, at(4));
    assert.deepStrictEqual([revised?.revision, revised?.decision, revised?.apply], [3, null, null], "a new revision clears the old acceptance");
    assert.deepStrictEqual(manifest(runbook), untouched, "reassessment writes nothing");

    accept(store, id, 3, at(5));
    start(store, "apply-3", at(5), OWNER, "apply");
    applyProposal(store, { attempt: "apply-3", proposal: id, revision: 3 }, at(5));
    assert.strictEqual(readFileSync(target, "utf8"), merged);

    const created = reviewed(fx, "fresh/new-entry.md", "# New entry\n", 6);
    mkdirSync(join(runbook, "fresh"));
    writeFileSync(join(runbook, "fresh", "new-entry.md"), "# Written by the user first\n");
    accept(store, created, 1, at(7));
    start(store, "apply-4", at(7), OWNER, "apply");
    assertExit(1, () => applyProposal(store, { attempt: "apply-4", proposal: created, revision: 1 }, at(7)), /is sha256 [0-9a-f]{64}, not the accepted revision's before \(absent\)/);
    assert.strictEqual(readFileSync(join(runbook, "fresh", "new-entry.md"), "utf8"), "# Written by the user first\n");
  });

  test("a held apply writes nothing and leaves the accepted revision for a later attempt", () => {
    const fx = seeded("apply-held", { "access/staging.md": STAGING_V1 });
    const { runbook, store } = fx;
    const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
    start(store, "apply-1", at(1), OWNER, "apply");
    assertExit(1, () => holdProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(1)), /is not accepted, so no write is held/);
    accept(store, id, 1, at(1));
    assertExit(1, () => holdProposal(store, { attempt: "apply-1", proposal: id, revision: 2 }, at(1)), /at revision 1, not 2/);
    const untouched = manifest(runbook);
    holdProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(1));
    const entry = pointer(store, id, at(1));
    assert.deepStrictEqual([entry?.decision, entry?.apply?.state, status(store, null, at(1)).activeAttempt], ["accepted", "held", null]);
    assert.deepStrictEqual(manifest(runbook), untouched);
    start(store, "apply-2", at(2), OWNER, "apply");
    applyProposal(store, { attempt: "apply-2", proposal: id, revision: 1 }, at(2));
    assert.strictEqual(readFileSync(join(runbook, "access", "staging.md"), "utf8"), STAGING_V2);
  });

  test("a stale apply holds its older revision and leaves the newer revision's pointer unchanged", () => {
    const fx = seeded("apply-stale-hold", { "access/staging.md": STAGING_V1 });
    const { runbook, store } = fx;
    const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
    accept(store, id, 1, at(1));
    start(store, "review-2", at(2));
    propose(fx, "review-2", "access/staging.md", "# Staging\n\nUse context example-staging-2.\n", at(2), id);
    complete(store, "review-2", at(2));
    const newer = pointer(store, id, at(3));
    assert.deepStrictEqual([newer?.revision, newer?.decision, newer?.apply], [2, null, null]);
    const untouched = manifest(runbook);

    start(store, "apply-1", at(3), OWNER, "apply");
    const request = { attempt: "apply-1", proposal: id, revision: 1 };
    const lastSeq = status(store, null, at(3)).lastSeq;
    assertExit(1, () => applyProposal(store, request, at(3)), /at revision 2, not 1/);
    const refused = status(store, null, at(3));
    assert.deepStrictEqual([refused.lastSeq, refused.activeAttempt?.attempt], [lastSeq, "apply-1"], "a stale apply records nothing and leaves the attempt active");

    const held = holdProposal(store, request, at(3));
    assert.strictEqual(held.type, "apply-result");
    assert.deepStrictEqual(held.payload, { attempt: "apply-1", proposal: id, revision: 1, target: "access/staging.md", outcome: "held", observed: null, recovered: false });
    const settled = status(store, null, at(3));
    assert.strictEqual(settled.activeAttempt, null, "the hold ends the apply job");
    assert.deepStrictEqual(settled.pending.find((entry) => entry.proposal === id), newer, "the newer revision keeps its pointer, decision, and apply state");
    assert.deepStrictEqual(history(store, { after: lastSeq, type: null, proposal: null }).events.map((event) => event.type), ["apply-result"]);
    assert.deepStrictEqual(manifest(runbook), untouched, "a hold writes nothing");
  });

  test("a stopped or superseded apply attempt cannot apply, and apply attempts share the review lease", async () => {
    const fx = seeded("apply-authority", { "access/staging.md": STAGING_V1 });
    const { home, runbook, store } = fx;
    const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
    accept(store, id, 1, at(1));
    const untouched = manifest(runbook);
    const begun = at(2);
    start(store, "apply-a", begun, "session-other", "apply");
    assertExit(1, () => start(store, "review-b", new Date(begun.getTime() + 10 * MINUTE_MS)), /apply attempt apply-a by session-other, started .* holds its lease until .* and may still be live elsewhere/);
    assert.deepStrictEqual(status(store, null, begun).review?.blockedBy?.job, "apply");
    assertExit(1, () => complete(store, "apply-a", begun), /attempt apply-a runs the apply job, not review/);
    append(store, "attempt-stopped", { attempt: "apply-a", reason: "stopped" }, begun);
    assertExit(1, () => applyProposal(store, { attempt: "apply-a", proposal: id, revision: 1 }, begun), /no attempt is active, so attempt apply-a records nothing/);
    assert.strictEqual((await runExpect(1, home, ["apply", "--attempt", "apply-a", "--proposal", id, "--revision", "1"])).stdout, "");

    const old = at(3);
    start(store, "apply-b", old, "session-other", "apply");
    const later = new Date(old.getTime() + ATTEMPT_LEASE_MS + MINUTE_MS);
    start(store, "apply-c", later, OWNER, "apply");
    assertExit(1, () => applyProposal(store, { attempt: "apply-b", proposal: id, revision: 1 }, later), /attempt apply-b is not the active attempt apply-c/);
    assertExit(1, () => holdProposal(store, { attempt: "apply-b", proposal: id, revision: 1 }, later), /not the active attempt apply-c/);
    assert.deepStrictEqual(manifest(runbook), untouched, "no stale authority reaches the runbook");
    const token = `gh${"p_"}${"a1B2".repeat(9)}`;
    assertExit(1, () => start(store, token, later, OWNER, "apply"), /github-token credential shape/);

    applyProposal(store, { attempt: "apply-c", proposal: id, revision: 1 }, later);
    assert.strictEqual(readFileSync(join(runbook, "access", "staging.md"), "utf8"), STAGING_V2);
    assert.strictEqual(status(store, null, later).lastReview?.attempt, "review-0", "an apply completes no review");
  });

  test("apply refuses symlinked targets and parents, non-regular targets, and escaping paths", () => {
    const fx = seeded("apply-escape", { "plain.md": "# Plain\n" });
    const { home, runbook, store } = fx;
    const outside = join(home, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "secret.md"), "# Outside\n");
    symlinkSync(join(outside, "secret.md"), join(runbook, "link.md"));
    symlinkSync(outside, join(runbook, "linked"));
    mkdirSync(join(runbook, "folder.md"));
    const outsideBefore = manifest(outside);

    start(store, "r1", at(0));
    const cases: readonly (readonly [string, string | null, RegExp])[] = [
      ["link.md", sha("# Outside\n"), /target link\.md is a symlink/],
      ["linked/entry.md", null, /passes through the symlink .*linked/],
      ["linked/secret.md", sha("# Outside\n"), /passes through the symlink .*linked/],
      ["folder.md", null, /target folder\.md is not a regular file/],
      ["plain.md/child.md", null, /needs .*plain\.md to be a directory/],
    ];
    const ids = cases.map(([path, before]) => {
      const event = append(store, "proposal", { ...proposal("r1", `Update ${path}`, "# Replacement\n"), target: path, before }, at(0));
      return event.type === "proposal" ? event.payload.proposal : "";
    });
    complete(store, "r1", at(0));
    for (const id of ids) accept(store, id, 1, at(1));
    const untouched = manifest(runbook);
    start(store, "apply-1", at(2), OWNER, "apply");
    const recorded = digests(store);
    for (const [index, [, , pattern]] of cases.entries()) {
      assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: ids[index], revision: 1 }, at(2)), pattern);
    }
    assertKept(recorded, store);
    assert.strictEqual(status(store, null, at(2)).lastSeq, Math.max(...[...recorded.keys()].filter((name) => name.startsWith("history/")).map((name) => Number(basename(name, ".json")))), "a refused target records no event");
    assert.strictEqual(status(store, null, at(2)).activeAttempt?.attempt, "apply-1", "a refusal leaves the attempt to be held or stopped");
    holdProposal(store, { attempt: "apply-1", proposal: ids[0], revision: 1 }, at(2));
    assert.deepStrictEqual(manifest(runbook), untouched);
    assert.deepStrictEqual(manifest(outside), outsideBefore, "nothing outside the runbook changed");

    const escape = reviewed(fx, "escape.md", "# Escaped\n", 3);
    accept(store, escape, 1, at(4));
    const proposalEvent = readEvent(store, Number(escape.slice(1)));
    const file = join(store.dir, "history", proposalEvent.at.slice(0, 10), `${String(proposalEvent.seq).padStart(12, "0")}.json`);
    writeFileSync(file, readFileSync(file, "utf8").replace("\"target\":\"escape.md\"", "\"target\":\"../escape.md\""));
    start(store, "apply-2", at(4), OWNER, "apply");
    assertExit(2, () => applyProposal(store, { attempt: "apply-2", proposal: escape, revision: 1 }, at(4)), /malformed committed event .*target must be a normalized runbook-relative path/);
    assert.ok(!existsSync(join(home, "Notes", "escape.md")) && !existsSync(join(runbook, "escape.md")), "an escaping target is never written");
  });

  test("an apply interrupted before replacement settles held before a fresh apply writes once", () => {
    const fx = seeded("apply-before", { "access/staging.md": STAGING_V1, "other.md": "# Other\n" });
    const { runbook, store } = fx;
    const target = join(runbook, "access", "staging.md");
    const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    const untouched = manifest(runbook);
    const inode = statSync(target).ino;
    const prior = digests(store);
    assert.throws(() => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), { beforeReplace: () => { throw new Error("crash before replace"); } }), /crash before replace/);
    assert.deepStrictEqual(manifest(runbook), untouched, "the target and its directory are untouched, with no temporary file left");
    assert.strictEqual(statSync(target).ino, inode);
    assertKept(prior, store);
    const interrupted = status(store, null, at(2));
    const intent = readEvent(store, interrupted.lastSeq);
    assert.ok(intent.type === "apply-intent");
    if (intent.type !== "apply-intent") return;
    assert.deepStrictEqual(intent.payload, { attempt: "apply-1", proposal: id, revision: 1, target: "access/staging.md", before: sha(STAGING_V1), after: sha(STAGING_V2) });
    assert.deepStrictEqual(pointer(store, id, at(2))?.apply, { state: "intent", attempt: "apply-1", seq: intent.seq });
    assert.strictEqual(interrupted.activeAttempt?.attempt, "apply-1");

    assertExit(1, () => append(store, "proposal", { ...proposal("apply-1", "revise"), target: "access/staging.md", proposal: id }, at(2)), /unsettled apply intent at seq \d+; settle it with apply first/);
    assertExit(1, () => append(store, "decision", { proposal: id, revision: 1, decision: "rejected", source: "user" }, at(2)), /unsettled apply intent/);
    assertExit(1, () => holdProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2)), /unsettled apply intent/);

    const lastSeq = interrupted.lastSeq;
    assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(3)), /recorded held at seq/);
    const settled = history(store, { after: lastSeq, type: null, proposal: id }).events;
    assert.strictEqual(settled.length, 1, "settlement records no new intent");
    assert.ok(settled[0].type === "apply-result");
    if (settled[0].type !== "apply-result") return;
    assert.deepStrictEqual(settled[0].payload, { attempt: "apply-1", proposal: id, revision: 1, target: "access/staging.md", outcome: "held", observed: sha(STAGING_V1), recovered: true });
    assert.deepStrictEqual(manifest(runbook), untouched, "settlement leaves every runbook byte untouched");
    assert.strictEqual(statSync(target).ino, inode);
    assert.deepStrictEqual([pointer(store, id, at(3))?.decision, pointer(store, id, at(3))?.apply?.state, status(store, null, at(3)).activeAttempt], ["accepted", "held", null]);
    start(store, "apply-2", at(4), OWNER, "apply");
    const applied = applyProposal(store, { attempt: "apply-2", proposal: id, revision: 1 }, at(4));
    assert.ok(applied.type === "apply-result" && applied.payload.outcome === "applied" && !applied.payload.recovered);
    assert.strictEqual(readFileSync(target, "utf8"), STAGING_V2);
    assert.deepStrictEqual(changedPaths(untouched, manifest(runbook)), ["access/staging.md"]);
    const rewritten = statSync(target).ino;
    assertExit(1, () => applyProposal(store, { attempt: "apply-2", proposal: id, revision: 1 }, at(4)), /no attempt is active/);
    assert.strictEqual(statSync(target).ino, rewritten, "the update was written once");
    assert.deepStrictEqual(history(store, { after: 0, type: null, proposal: id }).events.map((event) => event.type), ["proposal", "decision", "apply-intent", "apply-result", "apply-intent", "apply-result"]);
  });

  for (const existing of [false, true]) {
    test(`an interrupted apply settles held without writing a ${existing ? "present" : "missing"} target, and a revision written after a fixture source edit awaits fresh acceptance`, async () => {
      const sourceBefore = "# Access guide\n\nUse context example-staging.\n";
      const sourceAfter = "# Access guide\n\nUse context example-preview.\n";
      const fx = seeded(`apply-changed-evidence-${existing}`, { "sources/access.md": sourceBefore, ...(existing ? { "access/staging.md": STAGING_V1 } : {}) });
      const { home, runbook, store } = fx;
      const target = join(runbook, "access", "staging.md");
      const source = join(runbook, "sources", "access.md");
      const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
      accept(store, id, 1, at(1));
      start(store, "apply-1", at(2), OWNER, "apply");
      assert.throws(() => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), {
        beforeReplace: () => { throw new Error("crash before replace"); },
      }), /crash before replace/);
      writeFileSync(source, sourceAfter);
      append(store, "attempt-stopped", { attempt: "apply-1", reason: "interrupted" }, at(3));
      start(store, "settlement", at(4), OWNER, "apply");
      const untouched = manifest(runbook);
      const prior = digests(store);
      const lastSeq = status(store, null, at(4)).lastSeq;

      const result = await runExpect(1, home, ["apply", "--attempt", "settlement", "--proposal", id, "--revision", "1"]);

      assert.strictEqual(result.stdout, "");
      assert.match(result.stderr, /recorded held at seq/);
      assert.deepStrictEqual(manifest(runbook), untouched, "settlement cannot write the outdated accepted body");
      assertKept(prior, store);
      const events = history(store, { after: lastSeq, type: null, proposal: id }).events;
      assert.strictEqual(events.length, 1);
      assert.ok(events[0].type === "apply-result");
      if (events[0].type !== "apply-result") return;
      assert.deepStrictEqual(events[0].payload, { attempt: "settlement", proposal: id, revision: 1, target: "access/staging.md", outcome: "held", observed: existing ? sha(STAGING_V1) : null, recovered: true });
      assert.strictEqual(status(store, null, at(4)).activeAttempt, null);

      start(store, "recheck", at(5), OWNER, "apply");
      const revisedBody = "# Staging\n\nUse context example-preview.\n";
      const revision = append(store, "proposal", { ...proposal("recheck", "The access guide changed.", revisedBody), proposal: id, target: "access/staging.md", before: existing ? sha(readFileSync(target)) : null }, at(5));
      assert.ok(revision.type === "proposal" && revision.payload.revision === 2);
      holdProposal(store, { attempt: "recheck", proposal: id, revision: 1 }, at(5));
      assert.deepStrictEqual([pointer(store, id, at(5))?.revision, pointer(store, id, at(5))?.decision, pointer(store, id, at(5))?.apply], [2, null, null]);
      assert.deepStrictEqual(manifest(runbook), untouched, "the revised body awaits its own acceptance");
      assertKept(prior, store);
    });
  }

  test("an apply interrupted after replacement settles as applied without rewriting", () => {
    const fx = seeded("apply-after", { "access/staging.md": STAGING_V1, "personal/library.md": "# Library\n" });
    const { runbook, store, sibling } = fx;
    const target = join(runbook, "access", "staging.md");
    const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    const untouched = manifest(runbook);
    assert.throws(() => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), { afterReplace: () => { throw new Error("crash after replace"); } }), /crash after replace/);
    assert.strictEqual(readFileSync(target, "utf8"), STAGING_V2);
    const replaced = lstatSync(target);
    const written = manifest(runbook);
    assert.deepStrictEqual(changedPaths(untouched, written), ["access/staging.md"]);
    assert.strictEqual(pointer(store, id, at(2))?.apply?.state, "intent");
    append(store, "attempt-stopped", { attempt: "apply-1", reason: "interrupted" }, at(3));
    assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(3)), /no attempt is active/);

    start(store, "apply-2", at(4), OWNER, "apply");
    const prior = digests(store);
    const settled = applyProposal(store, { attempt: "apply-2", proposal: id, revision: 1 }, at(4));
    assert.ok(settled.type === "apply-result");
    if (settled.type !== "apply-result") return;
    assert.deepStrictEqual(settled.payload, { attempt: "apply-2", proposal: id, revision: 1, target: "access/staging.md", outcome: "applied", observed: sha(STAGING_V2), recovered: true });
    const kept = lstatSync(target);
    assert.deepStrictEqual([kept.ino, kept.mtimeMs, kept.size], [replaced.ino, replaced.mtimeMs, replaced.size], "settlement rewrites nothing");
    assert.deepStrictEqual(manifest(runbook), written);
    assert.ok(readFileSync(sibling, "utf8").startsWith("# Outside"));
    assertKept(prior, store);
    assert.strictEqual(pointer(store, id, at(4)), undefined, "the settled proposal leaves the pending list");

    const second = reviewed(fx, "personal/library.md", "# Library\n\nRenew every 24 months.\n", 5);
    accept(store, second, 1, at(6));
    start(store, "apply-3", at(6), OWNER, "apply");
    assert.throws(() => applyProposal(store, { attempt: "apply-3", proposal: second, revision: 1 }, at(6), { afterReplace: () => { throw new Error("crash after replace"); } }));
    append(store, "attempt-stopped", { attempt: "apply-3", reason: "interrupted" }, at(7));
    writeFileSync(join(runbook, "personal", "library.md"), "# Library\n\nThe user edited it again.\n");
    start(store, "apply-4", at(7), OWNER, "apply");
    assertExit(1, () => applyProposal(store, { attempt: "apply-4", proposal: second, revision: 1 }, at(7)), /conflict recorded/);
    assert.strictEqual(readFileSync(join(runbook, "personal", "library.md"), "utf8"), "# Library\n\nThe user edited it again.\n", "a third state is a conflict, never rolled back or overwritten");
    assert.strictEqual(pointer(store, second, at(7))?.apply?.state, "conflict");
  });

  test("a target changed after its replacement records a conflict that says the accepted body was written", () => {
    const fx = seeded("apply-overwritten", { "access/staging.md": STAGING_V1 });
    const { runbook, store } = fx;
    const target = join(runbook, "access", "staging.md");
    const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    const other = "# Staging\n\nThe user saved over the replacement.\n";
    const overwrite = { afterReplace: () => writeFileSync(target, other) };
    assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), overwrite), new RegExp(`^(?!.*nothing was written)apply conflict recorded at seq \\d+: access/staging\\.md was replaced with the accepted body \\(sha256 ${sha(STAGING_V2)}\\) and then read as sha256 ${sha(other)}; only a new revision can proceed\\.$`));
    assert.strictEqual(pointer(store, id, at(2))?.apply?.state, "conflict");
    assert.strictEqual(readFileSync(target, "utf8"), other, "the other bytes stay in place");
  });

  for (const changedBody of [false, true]) {
    test(`a conflict that restores the original bytes permits a ${changedBody ? "changed" : "matching"} revision only after fresh acceptance`, () => {
      const fx = seeded(`apply-restored-original-${changedBody}`, { "access/staging.md": STAGING_V1 });
      const { runbook, store } = fx;
      const target = join(runbook, "access", "staging.md");
      const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
      const initial = pointer(store, id, at(0));
      assert.ok(initial);
      const original = readEvent(store, initial.seq);
      assert.ok(original.type === "proposal");
      accept(store, id, 1, at(1));
      start(store, "apply-1", at(2), OWNER, "apply");
      const untouched = manifest(runbook);
      const restore = { afterReplace: () => writeFileSync(target, STAGING_V1) };
      assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), restore), /was replaced with the accepted body.*only a new revision can proceed/);
      assert.deepStrictEqual(manifest(runbook), untouched);
      const conflicted = status(store, null, at(2));
      assert.strictEqual(conflicted.activeAttempt, null);
      assert.strictEqual(pointer(store, id, at(2))?.apply?.state, "conflict");
      const result = readEvent(store, conflicted.lastSeq);
      assert.ok(result.type === "apply-result");
      assert.deepStrictEqual([result.payload.outcome, result.payload.observed], ["conflict", sha(STAGING_V1)]);

      assertExit(1, () => accept(store, id, 1, at(3)), /conflicted when applied/);
      start(store, "apply-old", at(3), OWNER, "apply");
      assertExit(1, () => applyProposal(store, { attempt: "apply-old", proposal: id, revision: 1 }, at(3)), /conflicted when applied/);
      append(store, "attempt-stopped", { attempt: "apply-old", reason: "stopped" }, at(3));

      const body = changedBody ? "# Staging\n\nUse context example-staging after confirming access.\n" : STAGING_V2;
      start(store, "review-retry", at(4));
      propose(fx, "review-retry", "access/staging.md", body, at(4), id);
      const revised = pointer(store, id, at(4));
      assert.ok(revised);
      assert.deepStrictEqual([revised.revision, revised.decision, revised.decisionSeq, revised.apply], [2, null, null, null]);
      const revision = readEvent(store, revised.seq);
      assert.ok(revision.type === "proposal");
      assert.deepStrictEqual([revision.payload.before, revision.payload.evidence], [original.payload.before, original.payload.evidence]);
      assert.strictEqual(revision.payload.bodyHash, changedBody ? sha(body) : original.payload.bodyHash);
      complete(store, "review-retry", at(4));

      start(store, "apply-new", at(5), OWNER, "apply");
      const request = { attempt: "apply-new", proposal: id, revision: 2 };
      assertExit(1, () => applyProposal(store, request, at(5)), /not accepted; only a recorded acceptance of that revision authorizes a write/);
      assert.deepStrictEqual(manifest(runbook), untouched);
      accept(store, id, 2, at(6));
      const applied = applyProposal(store, request, at(6));
      assert.ok(applied.type === "apply-result");
      assert.strictEqual(applied.payload.outcome, "applied");
      assert.strictEqual(readFileSync(target, "utf8"), body);
      assert.deepStrictEqual(changedPaths(untouched, manifest(runbook)), ["access/staging.md"]);
      assert.strictEqual(pointer(store, id, at(6)), undefined);
    });
  }

  test("an apply creates a new entry and its missing directories and leaves no temporary file", () => {
    const fx = seeded("apply-new-file", { "README.md": "# Runbook\n" });
    const { runbook, store } = fx;
    const body = "# Deep entry\n\nRenew the access token every 90 days.\n";
    const id = reviewed(fx, "new/deep/entry.md", body, 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    const untouched = manifest(runbook);
    assert.ok(!untouched.has("new"), "the target's directories start absent");
    const applied = applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2));
    assert.ok(applied.type === "apply-result");
    if (applied.type !== "apply-result") return;
    assert.deepStrictEqual(applied.payload, { attempt: "apply-1", proposal: id, revision: 1, target: "new/deep/entry.md", outcome: "applied", observed: sha(body), recovered: false });
    const written = manifest(runbook);
    assert.deepStrictEqual(changedPaths(untouched, written), ["new", "new/deep", "new/deep/entry.md"]);
    assert.strictEqual(readFileSync(join(runbook, "new", "deep", "entry.md"), "utf8"), body);
    assert.ok([...written.keys()].every((name) => !basename(name).startsWith(".secretary-apply-")), "no temporary file remains");
    assert.strictEqual(pointer(store, id, at(3)), undefined, "the applied proposal leaves the pending list");
  });

  test("a new entry that appears just before the link records a conflict and keeps the other bytes", () => {
    const fx = seeded("apply-link-race", { "access/staging.md": STAGING_V1 });
    const { runbook, store } = fx;
    const target = join(runbook, "access", "new-entry.md");
    const id = reviewed(fx, "access/new-entry.md", "# New entry\n", 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    const untouched = manifest(runbook);
    const lastSeq = status(store, null, at(2)).lastSeq;
    const racing = "# New entry\n\nThe user saved this first.\n";
    const race = { beforeReplace: () => writeFileSync(target, racing, { flag: "wx" }) };
    assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), race), /conflict recorded/);
    const recorded = history(store, { after: lastSeq, type: null, proposal: null }).events;
    assert.deepStrictEqual(recorded.map((event) => event.type), ["apply-intent", "apply-result"], "the conflict comes from the link, after the intent");
    const result = recorded[1];
    assert.ok(result.type === "apply-result");
    if (result.type !== "apply-result") return;
    assert.deepStrictEqual([result.payload.outcome, result.payload.observed], ["conflict", sha(racing)]);
    assert.strictEqual(pointer(store, id, at(2))?.apply?.state, "conflict");
    assert.strictEqual(readFileSync(target, "utf8"), racing, "the link never replaces the other bytes");
    assert.deepStrictEqual(changedPaths(untouched, manifest(runbook)), ["access/new-entry.md"], "only the racing file appears, with no temporary file left");
  });

  test("a write error after the accepted body landed records applied and returns that result", () => {
    const fx = seeded("apply-error-after", { "access/staging.md": STAGING_V1 });
    const { runbook, store } = fx;
    const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    const failing = { afterReplace: () => { throw Object.assign(new Error("EIO: i/o error, read"), { code: "EIO" }); } };
    const result = applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), failing);
    assert.ok(result.type === "apply-result");
    if (result.type !== "apply-result") return;
    assert.deepStrictEqual([result.payload.outcome, result.payload.observed, result.payload.recovered], ["applied", sha(STAGING_V2), false]);
    assert.strictEqual(readFileSync(join(runbook, "access", "staging.md"), "utf8"), STAGING_V2);
    assert.strictEqual(pointer(store, id, at(2)), undefined);
  });

  test("an apply whose temporary write fails leaves no partial file in the runbook", async () => {
    const fx = seeded("apply-partial", { "access/staging.md": STAGING_V1 });
    const { home, runbook, store } = fx;
    const id = reviewed(fx, "access/staging.md", `${STAGING_V2}${"x".repeat(4096)}\n`, 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    const untouched = manifest(runbook);
    const limited = await exec("/bin/sh", ["-c", 'ulimit -f 2; exec "$0" "$@"', process.execPath, SCRIPT, "apply", "--attempt", "apply-1", "--proposal", id, "--revision", "1"], {
      env: { ...process.env, HOME: home },
      encoding: "utf8",
    });
    assert.strictEqual(limited.status, 1, limited.stderr);
    assert.match(limited.stderr, /EFBIG[^\n]*recorded held/);
    assert.deepStrictEqual(manifest(runbook), untouched, "the failed write leaves no temporary file");
    assert.strictEqual(pointer(store, id, at(2))?.apply?.state, "held");
  });

  for (const applied of [false, true]) {
    test(`an apply preserves a ${applied ? "previously applied" : "pending unaccepted"} sibling with a temporary filename`, () => {
      const name = "access/.secretary-apply-4242-0f8fad5b-d9cb-469f-a165-70867728950e.tmp";
      const fx = seeded(`apply-preserve-sibling-${applied}`, { [name]: STAGING_V1, "access/staging.md": STAGING_V1 });
      const { runbook, store } = fx;
      const siblingId = reviewed(fx, name, STAGING_V2, 0);
      if (applied) {
        accept(store, siblingId, 1, at(1));
        start(store, "apply-sibling", at(2), OWNER, "apply");
        const result = applyProposal(store, { attempt: "apply-sibling", proposal: siblingId, revision: 1 }, at(2));
        assert.ok(result.type === "apply-result" && result.payload.outcome === "applied");
      }
      const id = reviewed(fx, "access/staging.md", STAGING_V2, 3);
      accept(store, id, 1, at(4));
      start(store, "apply-staging", at(5), OWNER, "apply");
      const pending = pointer(store, siblingId, at(5));
      if (applied) assert.strictEqual(pending, undefined);
      else assert.strictEqual(pending?.decision, null);
      const before = manifest(runbook);

      const result = applyProposal(store, { attempt: "apply-staging", proposal: id, revision: 1 }, at(5));

      assert.ok(result.type === "apply-result" && result.payload.outcome === "applied");
      assert.strictEqual(readFileSync(join(runbook, name), "utf8"), applied ? STAGING_V2 : STAGING_V1);
      assert.deepStrictEqual(changedPaths(before, manifest(runbook)), ["access/staging.md"]);
      assert.deepStrictEqual(pointer(store, siblingId, at(5)), pending);
    });
  }

  test("an apply preserves pre-existing files with temporary filenames", () => {
    const fx = seeded("apply-sweep", { "access/staging.md": STAGING_V1 });
    const { runbook, store } = fx;
    const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    const matching = join(runbook, "access", ".secretary-apply-4242-0f8fad5b-d9cb-469f-a165-70867728950e.tmp");
    const unrelated = join(runbook, "access", ".secretary-apply-notes.tmp");
    writeFileSync(matching, STAGING_V2);
    writeFileSync(unrelated, "# Kept\n");
    const before = manifest(runbook);
    const result = applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2));
    assert.ok(result.type === "apply-result" && result.payload.outcome === "applied");
    assert.strictEqual(readFileSync(join(runbook, "access", "staging.md"), "utf8"), STAGING_V2);
    assert.strictEqual(readFileSync(matching, "utf8"), STAGING_V2, "a matching filename establishes no ownership");
    assert.strictEqual(readFileSync(unrelated, "utf8"), "# Kept\n", "a name outside the helper's temporary pattern stays");
    assert.deepStrictEqual(changedPaths(before, manifest(runbook)), ["access/staging.md"]);
  });

  for (const alias of [false, true]) {
    for (const held of [false, true]) {
      test(`temporary cleanup preserves the selected target when apply is ${held ? "held" : "successful"}${alias ? " through a case alias" : ""}`, async (t) => {
        const name = ".secretary-apply-4242-0f8fad5b-d9cb-469f-a165-70867728950e.tmp";
        const fx = seeded(`apply-sweep-target-${alias}-${held}`, { [`access/${name}`]: STAGING_V1 });
        const { home, runbook, store, sibling } = fx;
        const label = `access/${alias ? name.toUpperCase() : name}`;
        const target = join(runbook, label);
        if (alias && !existsSync(target)) {
          t.skip("the fixture filesystem distinguishes filename case");
          return;
        }
        const original = readFileSync(target);
        const siblingBytes = readFileSync(sibling);
        const id = reviewed(fx, label, STAGING_V2, 0);
        accept(store, id, 1, at(1));
        start(store, "apply-1", at(2), OWNER, "apply");
        if (held) {
          const untouched = manifest(runbook);
          const denied = Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
          assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), {
            beforeReplace: () => { throw denied; },
          }), /EACCES: permission denied; recorded held/);
          assert.ok(readFileSync(target).equals(original), "the failed apply preserves the original target bytes");
          assert.deepStrictEqual(manifest(runbook), untouched, "no target or temporary file changes remain");
          assert.deepStrictEqual([pointer(store, id, at(2))?.decision, pointer(store, id, at(2))?.apply?.state], ["accepted", "held"]);
        } else {
          const result = (await report(home, ["apply", "--attempt", "apply-1", "--proposal", id, "--revision", "1"])).event as SecretaryEvent;
          assert.ok(result.type === "apply-result" && result.payload.outcome === "applied");
          assert.strictEqual(readFileSync(target, "utf8"), STAGING_V2);
          assert.strictEqual(pointer(store, id, at(2)), undefined);
        }
        assert.ok(readFileSync(sibling).equals(siblingBytes), "a file beside the runbook is untouched");
      });
    }
  }

  test("a held apply removes the directories it created for a new entry and keeps every other one", () => {
    const fx = seeded("apply-held-dirs", { "README.md": "# Runbook\n" });
    const { runbook, store } = fx;
    mkdirSync(join(runbook, "kept"));
    const noSpace = Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    for (const [step, target] of [[0, "new/deep/entry.md"], [3, "kept/fresh/entry.md"]] as const) {
      const id = reviewed(fx, target, "# Entry\n\nRenew yearly.\n", step);
      accept(store, id, 1, at(step + 1));
      start(store, `apply-${step}`, at(step + 2), OWNER, "apply");
      const untouched = manifest(runbook);
      assertExit(1, () => applyProposal(store, { attempt: `apply-${step}`, proposal: id, revision: 1 }, at(step + 2), { beforeReplace: () => { throw noSpace; } }), /ENOSPC: no space left on device; recorded held/);
      assert.deepStrictEqual(manifest(runbook), untouched, `${target}: no created directory or temporary file remains, and the existing empty directory stays`);
      assert.strictEqual(pointer(store, id, at(step + 2))?.apply?.state, "held");
    }
  });

  test("a held or conflicting apply keeps a created directory that another writer filled or replaced", () => {
    const fx = seeded("apply-kept-dirs", { "README.md": "# Runbook\n" });
    const { home, runbook, store } = fx;
    const racing = "# Entry\n\nThe user saved this first.\n";
    const id = reviewed(fx, "new/deep/entry.md", "# Entry\n", 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    const untouched = manifest(runbook);
    const race = { beforeReplace: () => writeFileSync(join(runbook, "new", "deep", "entry.md"), racing, { flag: "wx" }) };
    assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), race), /conflict recorded/);
    assert.deepStrictEqual(changedPaths(untouched, manifest(runbook)), ["new", "new/deep", "new/deep/entry.md"], "the directories holding the racing file stay");

    const second = reviewed(fx, "swapped/deep/entry.md", "# Entry\n", 3);
    accept(store, second, 1, at(4));
    start(store, "apply-2", at(5), OWNER, "apply");
    const outside = join(home, "outside");
    const swap = {
      beforeReplace: () => {
        renameSync(join(runbook, "swapped"), join(home, "moved"));
        mkdirSync(join(outside, "deep"), { recursive: true });
        symlinkSync(outside, join(runbook, "swapped"));
        throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
      },
    };
    assertExit(1, () => applyProposal(store, { attempt: "apply-2", proposal: second, revision: 1 }, at(5), swap), /recorded conflict/);
    assert.ok(statSync(join(outside, "deep")).isDirectory(), "an empty directory reached through a swapped link stays");
    assert.ok(lstatSync(join(runbook, "swapped")).isSymbolicLink(), "the link that replaced a created directory stays");
  });

  for (const existing of [true, false]) {
    for (const symlink of [true, false]) {
      test(`a successful write records conflict for a swapped ${existing ? "existing" : "newly created"} parent replaced by a ${symlink ? "symlink" : "directory"} holding the accepted body`, () => {
        const fx = seeded(`apply-after-swapped-${existing}-${symlink}`, existing ? { "access/staging.md": STAGING_V1 } : { "README.md": "# Runbook\n" });
        const { home, runbook, store } = fx;
        const parent = join(runbook, "access");
        const moved = join(home, "moved");
        const outside = join(home, "outside");
        mkdirSync(outside);
        writeFileSync(join(outside, "staging.md"), STAGING_V2);
        const outsideBefore = manifest(outside);
        const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
        accept(store, id, 1, at(1));
        start(store, "apply-1", at(2), OWNER, "apply");
        const lastSeq = status(store, null, at(2)).lastSeq;
        const swap = {
          afterReplace: () => {
            assert.strictEqual(readFileSync(join(parent, "staging.md"), "utf8"), STAGING_V2);
            renameSync(parent, moved);
            if (symlink) symlinkSync(outside, parent);
            else renameSync(outside, parent);
          },
        };
        assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), swap), /^(?!.*the target was not replaced).*directory .* changed during apply.*recorded conflict/);
        const events = history(store, { after: lastSeq, type: null, proposal: null }).events;
        assert.deepStrictEqual(events.map((event) => event.type), ["apply-intent", "apply-result"]);
        const result = events[1];
        assert.ok(result.type === "apply-result");
        if (result.type !== "apply-result") return;
        assert.deepStrictEqual([result.payload.outcome, result.payload.observed, result.payload.recovered], ["conflict", null, false]);
        const settled = status(store, null, at(2));
        const pending = settled.pending.find((entry) => entry.proposal === id);
        assert.deepStrictEqual([pending?.decision, pending?.apply?.state, settled.activeAttempt], ["accepted", "conflict", null]);
        assert.deepStrictEqual(manifest(symlink ? outside : parent), outsideBefore, "the replacement parent's accepted body is untouched");
        assert.strictEqual(readFileSync(join(moved, "staging.md"), "utf8"), STAGING_V2, "the completed replacement stays in its original directory");
      });

      test(`a failed apply records conflict for a swapped ${existing ? "existing" : "newly created"} parent replaced by a ${symlink ? "symlink" : "directory"} holding the accepted body`, () => {
        const fx = seeded(`apply-swapped-${existing}-${symlink}`, existing ? { "access/staging.md": STAGING_V1 } : { "README.md": "# Runbook\n" });
        const { home, runbook, store } = fx;
        const parent = join(runbook, "access");
        const moved = join(home, "moved");
        const outside = join(home, "outside");
        mkdirSync(outside);
        writeFileSync(join(outside, "staging.md"), STAGING_V2);
        const outsideBefore = manifest(outside);
        const original = existing ? statSync(join(parent, "staging.md")) : null;
        const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
        accept(store, id, 1, at(1));
        start(store, "apply-1", at(2), OWNER, "apply");
        const lastSeq = status(store, null, at(2)).lastSeq;
        const swap = {
          beforeReplace: () => {
            renameSync(parent, moved);
            if (symlink) symlinkSync(outside, parent);
            else renameSync(outside, parent);
          },
        };
        assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), swap), /directory .* changed during apply.*recorded conflict/);
        const events = history(store, { after: lastSeq, type: null, proposal: null }).events;
        assert.deepStrictEqual(events.map((event) => event.type), ["apply-intent", "apply-result"]);
        const result = events[1];
        assert.ok(result.type === "apply-result");
        if (result.type !== "apply-result") return;
        assert.deepStrictEqual([result.payload.outcome, result.payload.observed], ["conflict", null]);
        const settled = status(store, null, at(2));
        const pending = settled.pending.find((entry) => entry.proposal === id);
        assert.deepStrictEqual([pending?.decision, pending?.apply?.state, settled.activeAttempt], ["accepted", "conflict", null]);
        assert.deepStrictEqual(manifest(symlink ? outside : parent), outsideBefore, "the replacement parent's accepted body is untouched");
        if (original !== null) {
          const kept = statSync(join(moved, "staging.md"));
          assert.deepStrictEqual([kept.ino, kept.mtimeMs, kept.size], [original.ino, original.mtimeMs, original.size]);
          assert.strictEqual(readFileSync(join(moved, "staging.md"), "utf8"), STAGING_V1, "the original target is untouched");
        } else assert.ok(!existsSync(join(moved, "staging.md")), "the new target was never created");
      });
    }
  }

  test("apply never writes into the kit's records or configuration inside the runbook", () => {
    const home = join(TEST_ROOT, "apply-home");
    rmSync(home, { recursive: true, force: true });
    mkdirSync(home, { recursive: true });
    configure(home, JSON.stringify({ runbookRoot: "~/" }));
    const store = openStore(home);
    assert.strictEqual(store.runbook, realpathSync(home));
    start(store, "r1", at(0));
    const first = relative(home, join(store.dir, "history", at(0).toISOString().slice(0, 10), "000000000001.json"));
    const config = join(".config", "agents-kit", "config.json");
    const ids = [first, config].map((path) => {
      const event = append(store, "proposal", { ...proposal("r1", `Update ${path}`, "# Replaced\n"), target: path, before: sha(readFileSync(join(home, path))) }, at(0));
      return event.type === "proposal" ? event.payload.proposal : "";
    });
    complete(store, "r1", at(0));
    for (const id of ids) accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    const recorded = digests(store);
    const settings = readFileSync(join(home, config), "utf8");
    for (const id of ids) {
      assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2)), /lies inside .*agents-kit, which holds agents-kit records or configuration/);
    }
    assertKept(recorded, store);
    assert.strictEqual(readFileSync(join(home, config), "utf8"), settings);
  });

  test("apply never writes into a runbook that lies inside the kit's records or configuration", () => {
    const firstEvent = (store: Store): string => relative(store.runbook, join(store.dir, "history", at(0).toISOString().slice(0, 10), "000000000001.json"));
    const cases = [
      { name: "apply-in-state", runbookRoot: "~/.local/state/agents-kit/secretary", targets: (store: Store) => ["entry.md", firstEvent(store)], inside: /lies inside .*\/\.local\/state\/agents-kit, which holds agents-kit records or configuration; apply never writes there\./ },
      { name: "apply-in-config", runbookRoot: "~/.config/agents-kit/runbook", targets: () => ["entry.md"], inside: /lies inside .*\/\.config\/agents-kit, which holds agents-kit records or configuration; apply never writes there\./ },
    ];
    for (const { name, runbookRoot, targets, inside } of cases) {
      const home = join(TEST_ROOT, name);
      rmSync(home, { recursive: true, force: true });
      mkdirSync(join(home, runbookRoot.slice(2)), { recursive: true });
      writeFileSync(join(home, runbookRoot.slice(2), "entry.md"), "# Entry\n");
      configure(home, JSON.stringify({ runbookRoot }));
      const store = openStore(home);
      start(store, "r1", at(0));
      const ids = targets(store).map((path) => {
        const event = append(store, "proposal", { ...proposal("r1", `Update ${path}`, "# Replaced\n"), target: path, before: sha(readFileSync(join(store.runbook, path))) }, at(0));
        return event.type === "proposal" ? event.payload.proposal : "";
      });
      complete(store, "r1", at(0));
      for (const id of ids) accept(store, id, 1, at(1));
      start(store, "apply-1", at(2), OWNER, "apply");
      const recorded = digests(store);
      const untouched = manifest(store.runbook);
      for (const id of ids) {
        assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2)), inside);
      }
      assertKept(recorded, store);
      assert.deepStrictEqual(manifest(store.runbook), untouched, `${name}: a refused apply changes nothing inside the runbook`);
      const lastSeq = status(store, null, at(2)).lastSeq;
      assert.strictEqual(history(store, { after: 0, type: null, proposal: null }).events.length, lastSeq, `${name}: every committed event still reads`);
    }
  });

  test("a write that fails after its intent settles at once and leaves the proposal decidable", () => {
    const fx = seeded("apply-fails", { "access/staging.md": STAGING_V1, "locked/entry.md": "# Entry\n" });
    const { runbook, store } = fx;
    const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    const untouched = manifest(runbook);
    const denied = Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
    assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), { beforeReplace: () => { throw denied; } }), /failed after its intent at seq \d+: EACCES: permission denied; recorded held at seq \d+, and p\d+@1 stays accepted/);
    assert.deepStrictEqual(manifest(runbook), untouched, "the failed write leaves the runbook and no temporary file");
    assert.deepStrictEqual([pointer(store, id, at(2))?.decision, pointer(store, id, at(2))?.apply?.state], ["accepted", "held"]);
    assert.strictEqual(status(store, null, at(2)).activeAttempt, null, "the recorded result ends the apply job");
    start(store, "apply-2", at(3), OWNER, "apply");
    const applied = applyProposal(store, { attempt: "apply-2", proposal: id, revision: 1 }, at(3));
    assert.ok(applied.type === "apply-result" && applied.payload.outcome === "applied" && !applied.payload.recovered);
    assert.strictEqual(readFileSync(join(runbook, "access", "staging.md"), "utf8"), STAGING_V2);

    if (process.getuid?.() === 0) return;
    const second = reviewed(fx, "locked/entry.md", "# Entry\n\nRenew yearly.\n", 4);
    accept(store, second, 1, at(5));
    start(store, "apply-3", at(5), OWNER, "apply");
    const locked = join(runbook, "locked");
    chmodSync(locked, 0o555);
    try {
      assertExit(1, () => applyProposal(store, { attempt: "apply-3", proposal: second, revision: 1 }, at(5)), /failed after its intent at seq \d+: EACCES.*; recorded held/);
    } finally {
      chmodSync(locked, 0o755);
    }
    assert.strictEqual(readFileSync(join(locked, "entry.md"), "utf8"), "# Entry\n");
    assert.ok(readdirSync(locked).every((name) => !name.startsWith(".secretary-apply-")));
    append(store, "decision", { proposal: second, revision: 1, decision: "rejected", source: "user" }, at(6));
    assert.strictEqual(pointer(store, second, at(6)), undefined, "a settled failure admits the user's next decision");
  });

  test("settling an interrupted write against a target that is no longer a regular file records a conflict", () => {
    const fx = seeded("apply-settle-unsafe", { "access/staging.md": STAGING_V1 });
    const { runbook, store } = fx;
    const target = join(runbook, "access", "staging.md");
    const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    assert.throws(() => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), { beforeReplace: () => { throw new Error("crash before replace"); } }), /crash before replace/);
    append(store, "attempt-stopped", { attempt: "apply-1", reason: "interrupted" }, at(3));
    rmSync(target);
    mkdirSync(target);
    start(store, "apply-2", at(4), OWNER, "apply");
    assertExit(1, () => applyProposal(store, { attempt: "apply-2", proposal: id, revision: 1 }, at(4)), /conflict recorded at seq \d+ while settling the interrupted write: target access\/staging\.md is not a regular file\. Only a new revision can proceed\./);
    assert.strictEqual(pointer(store, id, at(4))?.apply?.state, "conflict");
    assert.ok(statSync(target).isDirectory(), "settlement writes nothing");
    append(store, "decision", { proposal: id, revision: 1, decision: "rejected", source: "user" }, at(5));
    assert.strictEqual(pointer(store, id, at(5)), undefined);
  });

  test("a deleted checkpoint recovers in bounded pages to the uninterrupted reduction", () => {
    const fx = richHistory("recover-missing", 230);
    const { runbook, store, ids } = fx;
    const expected = checkpointOf(store);
    const recorded = digests(store);
    const untouched = manifest(runbook);
    const lastSeq = status(store, null, at(9)).lastSeq;
    const progress = join(store.dir, "recovery.json");

    unlinkSync(join(store.dir, "state.json"));
    assertBlocked(fx, "missing-checkpoint");
    const first = recover(store, 100);
    assert.deepStrictEqual(first, { ready: false, reason: "missing-checkpoint", processedSeq: 100, lastSeq, complete: false });
    assert.ok(existsSync(progress) && !existsSync(join(store.dir, "state.json")), "progress is saved apart from the checkpoint");
    assertBlocked(fx, "missing-checkpoint");

    const reopened = openStore(fx.home);
    const rest = recoverAll(reopened, 100);
    assert.deepStrictEqual(rest.map((page) => page.processedSeq), [200, lastSeq]);
    assert.deepStrictEqual(rest.at(-1), { ready: true, reason: null, processedSeq: lastSeq, lastSeq, complete: true });
    assert.deepStrictEqual(checkpointOf(store), expected, "the resumed reduction equals the uninterrupted one");
    assert.ok(!existsSync(progress), "a completed recovery leaves no progress file");
    assert.deepStrictEqual(digests(store), recorded, "recovery modifies, adds, and deletes no history or body file");
    assert.deepStrictEqual(manifest(runbook), untouched, "recovery writes no runbook byte");

    const ready = status(store, null, at(9));
    assert.strictEqual(ready.ready, true);
    assert.deepStrictEqual(ready.activeAttempt?.attempt, "r2");
    assert.deepStrictEqual(ready.lastReview?.attempt, "r1");
    assert.deepStrictEqual(
      ready.pending.map((entry) => [entry.proposal, entry.decision, entry.apply?.state ?? null]),
      [[ids.a, null, null], [ids.b, "accepted", "intent"], [ids.c, "deferred", null], [ids.d, "accepted", "conflict"], [ids.e, "accepted", "held"]],
    );
    assert.deepStrictEqual(recover(store, 100), { ready: true, reason: null, processedSeq: lastSeq, lastSeq, complete: true }, "a ready store recovers nothing");
  });

  test("a rewound checkpoint resumes from its position, and an ahead or malformed one rebuilds from the start", async () => {
    const fx = richHistory("recover-stale", 150);
    const { store } = fx;
    const expected = checkpointOf(store);
    const recorded = digests(store);
    const lastSeq = status(store, null, at(9)).lastSeq;
    const checkpoint = join(store.dir, "state.json");
    const rewoundSeq = JSON.parse(readFileSync(fx.early, "utf8")).processed.seq;

    copyFileSync(fx.early, checkpoint);
    assertBlocked(fx, "checkpoint-behind");
    const resumed = recoverAll(store, 64);
    assert.strictEqual(resumed[0].processedSeq, rewoundSeq + 64, "a behind checkpoint resumes from its processed position");
    assert.deepStrictEqual(checkpointOf(store), expected);

    writeFileSync(checkpoint, JSON.stringify({ ...(expected as Record<string, unknown>), processed: { seq: lastSeq + 50 } }));
    writeFileSync(join(store.dir, "recovery.json"), JSON.stringify({ ...(expected as Record<string, unknown>), processed: { seq: lastSeq + 9 } }));
    assertBlocked(fx, "checkpoint-ahead");
    const rebuilt = recoverAll(store, 64);
    assert.strictEqual(rebuilt[0].processedSeq, 64, "an ahead checkpoint and an ahead progress file are untrusted; replay starts at seq 1");
    assert.deepStrictEqual(checkpointOf(store), expected);

    writeFileSync(checkpoint, "{\"runbook\":");
    assert.strictEqual((await report(fx.home, ["status"])).reason, "checkpoint-malformed");
    assertBlocked(fx, "checkpoint-malformed");
    assert.strictEqual(recoverAll(store, 64)[0].processedSeq, 64);
    assert.deepStrictEqual(checkpointOf(store), expected);
    assert.deepStrictEqual(digests(store), recorded);
  });

  test("a checkpoint holding an impossible instant reads as malformed and rebuilds from history", async () => {
    const fx = richHistory("recover-instant", 10);
    const { home, store } = fx;
    const expected = checkpointOf(store) as { lastReview: Record<string, unknown>; activeAttempt: Record<string, unknown> };
    const recorded = digests(store);
    const lastSeq = status(store, null, at(9)).lastSeq;
    const checkpoint = join(store.dir, "state.json");

    for (const corrupted of [
      { ...expected, lastReview: { ...expected.lastReview, at: "2026-99-99T00:00:00.000Z" } },
      { ...expected, activeAttempt: { ...expected.activeAttempt, at: "2026-02-30T00:00:00.000Z" } },
    ]) {
      writeFileSync(checkpoint, JSON.stringify(corrupted));
      const malformed = await report(home, ["status"]);
      assert.deepStrictEqual([malformed.ready, malformed.reason, malformed.review], [false, "checkpoint-malformed", null]);
      assertBlocked(fx, "checkpoint-malformed");
      assert.deepStrictEqual(await report(home, ["recover"]), { ready: true, reason: null, processedSeq: lastSeq, lastSeq, complete: true });
      assert.deepStrictEqual(checkpointOf(store), expected, "recovery replaces the impossible instant with the recorded one");
      const ready = await report(home, ["status"]);
      assert.deepStrictEqual([ready.ready, ready.lastReview, ready.activeAttempt], [true, expected.lastReview, expected.activeAttempt]);
    }
    assert.deepStrictEqual(digests(store), recorded);
  });

  test("an impossible committed event timestamp stops recovery with its location", async () => {
    const { home } = fixture("recover-event-timestamp");
    const store = openStore(home);
    start(store, "r1", at(0));
    const completed = complete(store, "r1", at(1));
    const located = files(store.dir).find((name) => name.endsWith(`/${String(completed.seq).padStart(12, "0")}.json`));
    assert.ok(located !== undefined);
    const file = join(store.dir, located);
    writeFileSync(file, JSON.stringify({ ...completed, at: "2026-99-99T12:00:00.000Z" }));
    const recorded = digests(store);
    const checkpoint = join(store.dir, "state.json");
    unlinkSync(checkpoint);

    const refused = await runExpect(2, home, ["recover"]);
    assert.ok(refused.stderr.includes(file), refused.stderr);
    assert.match(refused.stderr, /malformed committed event .*at must be an ISO UTC instant/);
    assert.strictEqual(refused.stdout, "");
    assert.ok(!existsSync(checkpoint), "recovery publishes no checkpoint from an impossible event timestamp");
    assert.deepStrictEqual(digests(store), recorded);
  });

  test("a malformed or missing event stops recovery with its location and keeps its progress", async () => {
    const fx = richHistory("recover-malformed", 120);
    const { home, store } = fx;
    const expected = checkpointOf(store);
    const recorded = digests(store);
    const progress = join(store.dir, "recovery.json");
    unlinkSync(join(store.dir, "state.json"));
    assert.strictEqual(recover(store, 50).processedSeq, 50);
    const saved = readFileSync(progress);

    const seq = 73;
    const located = [...recorded.keys()].find((name) => name.endsWith(`/${String(seq).padStart(12, "0")}.json`));
    assert.ok(located !== undefined);
    const file = join(store.dir, located);
    const original = readFileSync(file);
    writeFileSync(file, "{not json");
    const refused = await runExpect(2, home, ["recover"]);
    assert.ok(refused.stderr.includes(file) && /malformed committed event/.test(refused.stderr), refused.stderr);
    assert.strictEqual(refused.stdout, "");
    assert.ok(readFileSync(progress).equals(saved), "a failed recover keeps the saved progress");
    assert.strictEqual((await report(home, ["status"])).ready, false);
    await runExpect(1, home, ["append", "--type", "attempt-started", "--json", "-"], JSON.stringify({ attempt: "r3", owner: OWNER, job: "review" }));

    unlinkSync(file);
    assert.match((await runExpect(2, home, ["recover"])).stderr, new RegExp(`missing or misorders seq ${seq}`));
    assert.ok(readFileSync(progress).equals(saved));

    writeFileSync(file, original);
    const pages = recoverAll(store, 50);
    assert.strictEqual(pages[0].processedSeq, 100, "recovery resumes from the saved progress");
    assert.deepStrictEqual(checkpointOf(store), expected);
    assert.deepStrictEqual(digests(store), recorded);
  });

  test("expected runbook accepts physical aliases and preserves unguarded standalone access", async () => {
    const { home, runbook } = fixture("expected-runbook-alias");
    const original = openStore(home);
    const alias = join(home, "alias");
    symlinkSync(runbook, alias);
    configure(home, JSON.stringify({ runbookRoot: alias }));
    assert.strictEqual((await report(home, ["status", "--expect-runbook", runbook])).id, original.id);
    const started = await report(home, ["append", "--expect-runbook", runbook, "--type", "attempt-started", "--json", "-"], JSON.stringify({ attempt: "bound-review", owner: OWNER, job: "review" }));
    assert.strictEqual((started.event as SecretaryEvent).type, "attempt-started");
    assert.strictEqual((await report(home, ["status"])).id, original.id);
    for (const value of ["", "relative", "~/runbook"]) {
      assert.match((await runExpect(2, home, ["status", "--expect-runbook", value])).stderr, /absolute physical runbook path/);
    }
    await runExpect(2, home, ["status", "--expect-runbook"]);
    await runExpect(2, home, ["status", "--expect-runbook", runbook, "--expect-runbook", runbook]);
  });

  test("failed apply cleanup keeps an outside file with the temporary basename after a parent swap", () => {
    const fx = seeded("cleanup-outside-temp", { "access/staging.md": STAGING_V1 });
    const { home, runbook, store } = fx;
    const parent = join(runbook, "access");
    const outside = join(home, "outside");
    const moved = join(home, "moved");
    mkdirSync(outside);
    const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    let name = "";
    assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), {
      beforeReplace: () => {
        name = readdirSync(parent).find((entry) => entry.startsWith(".secretary-apply-")) ?? "";
        assert.notStrictEqual(name, "");
        renameSync(parent, moved);
        writeFileSync(join(outside, name), "unrelated file\n");
        symlinkSync(outside, parent);
      },
    }), /recorded conflict/);
    assert.strictEqual(readFileSync(join(outside, name), "utf8"), "unrelated file\n");
    assert.strictEqual(readFileSync(join(moved, "staging.md"), "utf8"), STAGING_V1);
    assert.strictEqual(pointer(store, id, at(2))?.apply?.state, "conflict");
  });

  test("failed apply cleanup keeps a replacement temporary file in the original parent", () => {
    const fx = seeded("cleanup-replaced-temp", { "access/staging.md": STAGING_V1 });
    const { home, runbook, store } = fx;
    const parent = join(runbook, "access");
    const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    let name = "";
    assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), {
      beforeReplace: () => {
        name = readdirSync(parent).find((entry) => entry.startsWith(".secretary-apply-")) ?? "";
        assert.notStrictEqual(name, "");
        renameSync(join(parent, name), join(home, "original-temp"));
        writeFileSync(join(parent, name), "another writer\n");
        throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
      },
    }), /recorded held/);
    assert.strictEqual(readFileSync(join(parent, name), "utf8"), "another writer\n");
    assert.strictEqual(readFileSync(join(parent, "staging.md"), "utf8"), STAGING_V1);
  });

  for (const existing of [true, false]) {
    for (const change of ["regular file", "symlink", "contents"]) {
      test(`apply refuses a changed staged file for an ${existing ? "existing" : "absent"} target after ${change} substitution`, () => {
        const sibling = "another entry\n";
        const changed = "unaccepted body\n";
        const fx = seeded(`apply-changed-temp-${existing}-${change}`, existing
          ? { "access/staging.md": STAGING_V1, "access/sibling.md": sibling }
          : { "access/sibling.md": sibling });
        const { home, runbook, store } = fx;
        const parent = join(runbook, "access");
        const target = join(parent, "staging.md");
        const siblingPath = join(parent, "sibling.md");
        const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
        accept(store, id, 1, at(1));
        start(store, "apply-1", at(2), OWNER, "apply");
        const lastSeq = status(store, null, at(2)).lastSeq;
        let temp = "";
        assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), {
          beforeReplace: () => {
            const name = readdirSync(parent).find((entry) => entry.startsWith(".secretary-apply-"));
            assert.ok(name !== undefined);
            temp = join(parent, name);
            if (change !== "contents") renameSync(temp, join(home, "original-temp"));
            if (change === "symlink") symlinkSync(siblingPath, temp);
            else writeFileSync(temp, changed);
          },
        }));
        if (existing) {
          assert.ok(lstatSync(target).isFile(), "the original target remains a regular file");
          assert.strictEqual(readFileSync(target, "utf8"), STAGING_V1, "the original target bytes are preserved");
        } else assert.ok(!existsSync(target), "the absent target is not created");
        assert.strictEqual(readFileSync(siblingPath, "utf8"), sibling);
        const events = history(store, { after: lastSeq, type: null, proposal: null }).events;
        assert.deepStrictEqual(events.map((event) => event.type), ["apply-intent", "apply-result"]);
        const result = events[1];
        assert.ok(result.type === "apply-result");
        if (result.type !== "apply-result") return;
        assert.deepStrictEqual([result.payload.outcome, result.payload.observed, result.payload.recovered], ["held", existing ? sha(STAGING_V1) : null, false]);
        const settled = status(store, null, at(2));
        const pending = settled.pending.find((entry) => entry.proposal === id);
        assert.deepStrictEqual([pending?.decision, pending?.apply?.state, settled.activeAttempt], ["accepted", "held", null]);
        if (change === "symlink") assert.strictEqual(readlinkSync(temp), siblingPath);
        else if (change === "regular file") assert.strictEqual(readFileSync(temp, "utf8"), changed);
        else assert.ok(!existsSync(temp), "the owned temporary file is cleaned up");
      });
    }
  }

  test("failed apply cleanup keeps a created directory moved behind a symlinked ancestor", () => {
    const fx = seeded("cleanup-moved-created-dir", { "README.md": "# Runbook\n" });
    const { home, runbook, store } = fx;
    const parent = join(runbook, "new");
    const moved = join(home, "moved");
    const id = reviewed(fx, "new/deep/entry.md", "# Entry\n", 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), {
      beforeReplace: () => {
        const name = readdirSync(join(parent, "deep")).find((entry) => entry.startsWith(".secretary-apply-"));
        assert.ok(name !== undefined);
        renameSync(parent, moved);
        unlinkSync(join(moved, "deep", name));
        symlinkSync(moved, parent);
      },
    }), /recorded conflict/);
    assert.ok(lstatSync(join(moved, "deep")).isDirectory());
    assert.deepStrictEqual(readdirSync(join(moved, "deep")), []);
    assert.ok(lstatSync(parent).isSymbolicLink());
    assert.strictEqual(pointer(store, id, at(2))?.apply?.state, "conflict");
  });

  test("corrections require the active review attempt and refuse late results", () => {
    const store = openStore(fixture("correction-attempts").home);
    const correct = (attempt: string, now: Date) => append(store, "correction", { attempt, corrects: 1, note: "Corrected source name." }, now);
    const refused = (attempt: string, now: Date, pattern: RegExp) => {
      const before = digests(store);
      const seq = status(store, null, now).lastSeq;
      assertExit(1, () => correct(attempt, now), pattern);
      assert.deepStrictEqual(digests(store), before);
      assert.strictEqual(status(store, null, now).lastSeq, seq);
    };
    start(store, "old", at(0));
    const first = correct("old", at(0));
    assert.ok(first.type === "correction" && first.payload.attempt === "old");
    refused("unknown", at(0), /not the active attempt old/);
    assertExit(1, () => append(store, "correction", { attempt: "old", corrects: 999, note: "Missing event." }, at(0)), /no event 999 exists/);
    append(store, "attempt-stopped", { attempt: "old", reason: "stopped" }, at(1));
    refused("old", at(1), /no attempt is active/);
    start(store, "next", at(1));
    start(store, "newest", at(3));
    refused("next", at(3), /not the active attempt newest/);
    correct("newest", at(3));
    complete(store, "newest", at(3));
    refused("newest", at(3), /no attempt is active/);
    start(store, "apply", at(4), OWNER, "apply");
    refused("apply", at(4), /runs the apply job, not review/);
  });

  test("configured cadence defaults, accepts a custom interval, and preserves unrelated settings", async () => {
    const { home, runbook } = fixture("cadence-config");
    const config = (secretary?: unknown) => JSON.stringify({ runbookRoot: runbook, taskRoots: [], future: { enabled: true }, ...(secretary === undefined ? {} : { secretary }) });
    for (const secretary of [undefined, {}, { duties: {} }, { duties: { "runbook-maintenance": {} } }, { future: true, duties: { future: null } }]) {
      configure(home, config(secretary));
      assert.strictEqual(openStore(home).intervalMinutes, REVIEW_INTERVAL_MS / MINUTE_MS);
    }
    configure(home, config({ duties: { "runbook-maintenance": { intervalMinutes: 17, future: "kept" }, future: [] } }));
    assert.strictEqual(openStore(home).intervalMinutes, 17);
    assert.strictEqual((await report(home, ["status"])).lastSeq, 0);
    configure(home, JSON.stringify({ secretary: { duties: { "runbook-maintenance": { intervalMinutes: 17 } } } }));
    assert.match((await runExpect(1, home, ["status"])).stderr, /no runbookRoot/);
  });

  test("custom complete and partial cadence uses one due review without changing history or proposal IDs", () => {
    for (const outcome of ["complete", "partial"] as const) {
      const { home, runbook } = fixture(`cadence-${outcome}`);
      configure(home, JSON.stringify({ runbookRoot: runbook, secretary: { duties: { "runbook-maintenance": { intervalMinutes: 17 } } } }));
      const store = openStore(home);
      const reviewed = at(1);
      assert.deepStrictEqual(status(store, null, at(0)).review, { due: true, dueAt: null, blockedBy: null, wake: null });
      start(store, "review", at(0));
      const proposed = append(store, "proposal", proposal("review"), at(0));
      append(store, "review-completed", { attempt: "review", outcome, summary: "Checked.", unavailable: outcome === "partial" ? ["sources/locked.md"] : [] }, reviewed);
      const before = digests(store);
      const pending = status(store, null, reviewed).pending;
      const dueAt = new Date(reviewed.getTime() + 17 * MINUTE_MS);
      assert.strictEqual(status(store, null, reviewed).review?.wake?.at, dueAt.toISOString());
      assert.strictEqual(status(store, null, new Date(dueAt.getTime() - 1)).review?.due, false);
      const overdue = new Date(dueAt.getTime() + 100 * 17 * MINUTE_MS);
      assert.deepStrictEqual(status(store, null, overdue).review, { due: true, dueAt: dueAt.toISOString(), blockedBy: null, wake: null });
      configure(home, JSON.stringify({ runbookRoot: runbook, secretary: { duties: { "runbook-maintenance": { intervalMinutes: 31 } } } }));
      const changed = openStore(home);
      assert.strictEqual(changed.id, store.id);
      assert.strictEqual(status(changed, null, reviewed).review?.dueAt, new Date(reviewed.getTime() + 31 * MINUTE_MS).toISOString());
      assert.deepStrictEqual(status(changed, null, reviewed).pending, pending);
      assert.deepStrictEqual(readEvent(changed, proposed.seq), proposed);
      assert.deepStrictEqual(digests(changed), before);
      start(changed, "one-overdue-review", overdue);
      complete(changed, "one-overdue-review", overdue);
      assert.strictEqual(status(changed, null, overdue).review?.due, false);
      assert.strictEqual(status(changed, null, overdue).lastSeq, 5);
      assertKept(before, changed);
    }
  });

  test("explicit settings recover an accepted interrupted apply after configuration disappears", async () => {
    const fx = seeded("explicit-interrupted-apply", { "access/staging.md": STAGING_V1 });
    const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
    accept(fx.store, id, 1, at(1));
    start(fx.store, "apply-interrupted", at(2), OWNER, "apply");
    const request = { attempt: "apply-interrupted", proposal: id, revision: 1 };
    assert.throws(() => applyProposal(fx.store, request, at(2), { beforeReplace: () => { throw new Error("interrupted"); } }), /interrupted/);
    rmSync(join(fx.home, ".config", "agents-kit", "config.json"));
    const settings = { runbook: fx.runbook, intervalMinutes: 17 };
    const retained = openStore(fx.home, settings);
    const before = digests(retained);
    const options = ["--runbook", fx.runbook, "--interval-minutes", "17"];
    assert.match((await runExpect(1, fx.home, ["apply", "--attempt", request.attempt, "--proposal", id, "--revision", "1", ...options])).stderr, /recorded held at seq/);
    assert.strictEqual(pointer(retained, id, at(3))?.decision, "accepted");
    assert.strictEqual(readFileSync(join(fx.runbook, "access", "staging.md"), "utf8"), STAGING_V1);
    start(retained, "apply-fresh", at(4), OWNER, "apply");
    await runExpect(0, fx.home, ["apply", "--attempt", "apply-fresh", "--proposal", id, "--revision", "1", ...options]);
    assert.strictEqual(readFileSync(join(fx.runbook, "access", "staging.md"), "utf8"), STAGING_V2);
    assertKept(before, retained);
  });

  test("wake prints the status cron for any instant without configuration or records", async () => {
    const home = mkdtempSync(join(TEST_ROOT, "wake-"));
    const at = new Date(Date.now() + 3 * HOUR_MS);
    const result = await runExpect(0, home, ["wake", "--at", at.toISOString()]);
    const printed = JSON.parse(result.stdout);
    assert.strictEqual(printed.wake.at, at.toISOString());
    assert.strictEqual(printed.wake.cron, wakeCron(at, new Date()));
    assert.strictEqual(existsSync(join(home, ".local")), false);
    assert.strictEqual(existsSync(join(home, ".config")), false);
    for (const args of [["wake"], ["wake", "--at", "2026-13-01T00:00:00Z"], ["wake", "--at", "2026-02-30T00:00:00Z"], ["wake", "--at", "2026-01-01T24:00:00Z"], ["wake", "--at", "tomorrow"], ["wake", "--at", at.toISOString(), "--runbook", home]]) await runExpect(2, home, args);
    assert.strictEqual(JSON.parse((await runExpect(0, home, ["wake", "--at", "+010000-01-01T00:00:00.000Z"])).stdout).wake.at, "+010000-01-01T00:00:00.000Z");
  });

  test("wake cron refuses minimum-lead overflow", () => {
    const upper = 8640000000000000;
    assertExit(2, () => wakeCron(new Date(upper - HOUR_MS), new Date(upper - 1)), /unrepresentable wake/);
  });
});

describe("serial", { concurrency: false }, () => {
  test("secretary records keep private creation modes under umask 022", (t) => {
    const previousUmask = process.umask(0o022);
    const created: { path: string; mode: number; directory: boolean }[] = [];
    try {
      const { home, runbook } = fixture("private-record-modes");
      chmodSync(runbook, 0o700);
      const source = join(runbook, "entry.md");
      writeFileSync(source, "# Private entry\n", { mode: 0o600 });
      const store = openStore(home);
      const observe = (path: unknown): void => {
        if (typeof path !== "string" || !path.startsWith(`${store.dir}/`)) return;
        const stat = statSync(path);
        created.push({ path, mode: stat.mode & 0o777, directory: stat.isDirectory() });
      };
      const mkdir = fs.mkdirSync;
      const write = fs.writeFileSync;
      t.mock.method(fs, "mkdirSync", (...args: Parameters<typeof mkdirSync>) => {
        const result = mkdir(...args);
        observe(args[0]);
        return result;
      });
      t.mock.method(fs, "writeFileSync", (...args: Parameters<typeof writeFileSync>) => {
        write(...args);
        observe(args[0]);
      });
      syncBuiltinESMExports();

      start(store, "private", at(0));
      append(store, "proposal", { ...proposal("private", "Private entry update", readFileSync(source, "utf8")), target: "entry.md" }, at(1));
      assert.strictEqual(statSync(store.dir).mode & 0o777, 0o700, "a copied private entry stays behind a private store root");
      unlinkSync(join(store.dir, "state.json"));
      assert.strictEqual(recover(store, 1).complete, false);
      assert.strictEqual(statSync(join(store.dir, "recovery.json")).mode & 0o777, 0o600);
      assert.strictEqual(recover(store, 1).complete, true);

      for (const entry of created) assert.strictEqual(entry.mode, entry.directory ? 0o700 : 0o600, entry.path);
      for (const name of files(store.dir)) assert.strictEqual(statSync(join(store.dir, name)).mode & 0o777, 0o600, name);
      for (const dir of ["history", "history/2026-03-01", "bodies"]) assert.strictEqual(statSync(join(store.dir, dir)).mode & 0o777, 0o700, dir);
      assert.ok(created.some((entry) => entry.directory && basename(entry.path).startsWith("lock.new-")));
      assert.ok(created.some((entry) => basename(entry.path) === "owner.json"));
      assert.ok(created.some((entry) => basename(entry.path).startsWith(".tmp-")));
      assert.ok(created.some((entry) => basename(entry.path).startsWith(".state-")));
      assert.strictEqual(statSync(runbook).mode & 0o777, 0o700);
      assert.strictEqual(statSync(source).mode & 0o777, 0o600);
      assert.strictEqual(readFileSync(source, "utf8"), "# Private entry\n");
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      process.umask(previousUmask);
    }
  });

  test("secretary record access protects existing permissive stores without creating absent ones", () => {
    const previousUmask = process.umask(0o022);
    try {
      const { home } = fixture("private-existing-records");
      const store = openStore(home);
      start(store, "private", at(0));
      const event = append(store, "proposal", proposal("private"), at(1));
      assert.ok(event.type === "proposal");
      if (event.type !== "proposal") return;
      const body = join(store.dir, "bodies", event.payload.bodyHash);
      chmodSync(body, 0o644);
      const read = [
        () => status(store, null, at(1)),
        () => rejections(store, null),
        () => history(store, { after: 0, type: null, proposal: null }),
        () => readEvent(store, 2),
        () => readBody(store, event.payload.bodyHash, 0, BODY_CHUNK_MAX_BYTES),
        () => recover(store, 1),
        () => append(store, "correction", { attempt: "private", corrects: 2, note: "Private annotation" }, at(1)),
        () => assertExit(1, () => applyProposal(store, { attempt: "unknown", proposal: "p2", revision: 1 }, at(1))),
        () => assertExit(1, () => holdProposal(store, { attempt: "unknown", proposal: "p2", revision: 1 }, at(1))),
      ];
      for (const access of read) {
        chmodSync(store.dir, 0o755);
        access();
        assert.strictEqual(statSync(store.dir).mode & 0o777, 0o700, "access repairs a permissive root before using private records");
      }
      const absent = openStore(fixture("private-absent-records").home);
      status(absent, null, at(0));
      rejections(absent, null);
      history(absent, { after: 0, type: null, proposal: null });
      assertExit(1, () => readEvent(absent, 1));
      assertExit(1, () => readBody(absent, event.payload.bodyHash, 0, BODY_CHUNK_MAX_BYTES));
      recover(absent, 1);
      assert.ok(!existsSync(absent.dir), "record reads keep an absent store absent");
    } finally {
      process.umask(previousUmask);
    }
  });

  test("a mutation lock released while a live contender's claim holds its owner record beside another claim is removed in one call", (t) => {
    const fx = seeded("live-claimed-release-lock", { "access/staging.md": "# Staging\n" });
    const { store } = fx;
    const id = reviewed(fx, "access/staging.md", "# Staging\n\nUse context example-staging.\n", 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    const lock = join(store.dir, "lock");
    const contender = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
    t.after(() => contender.kill("SIGKILL"));
    let claimedAt = 0;
    const applied = applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), {
      afterReplace: () => {
        writeFileSync(join(lock, `claim-${contender.pid}-a.json`), JSON.stringify({ pid: contender.pid, at: new Date().toISOString(), token: "other" }));
        renameSync(join(lock, "owner.json"), join(lock, `claim-${contender.pid}-b.json`));
        claimedAt = performance.now();
      },
    });
    const elapsed = performance.now() - claimedAt;
    assert.strictEqual(applied.type, "apply-result");
    assert.ok(elapsed < 1000, `release took ${elapsed} ms`);
    assert.ok(!existsSync(lock), "release removes the lock while a live claimer's claim holds its record");
    assert.ok(readdirSync(store.dir).every((name) => !name.startsWith("lock.")), "no set-aside lock survives");
  });

  test("a mutation lock released while its owner record is gone and a claim holds another token stays in place with that claim", (t) => {
    const fx = seeded("foreign-claim-release-lock", { "access/staging.md": "# Staging\n" });
    const { store } = fx;
    const id = reviewed(fx, "access/staging.md", "# Staging\n\nUse context example-staging.\n", 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    const lock = join(store.dir, "lock");
    const contender = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
    t.after(() => contender.kill("SIGKILL"));
    const name = `claim-${contender.pid}-successor.json`;
    const other = JSON.stringify({ pid: contender.pid, at: new Date().toISOString(), token: "successor" });
    const applied = applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), {
      afterReplace: () => {
        renameSync(join(lock, "owner.json"), join(store.dir, "moved.json"));
        writeFileSync(join(lock, name), other);
      },
    });
    assert.strictEqual(applied.type, "apply-result");
    assert.deepStrictEqual(readdirSync(lock), [name], "release leaves a lock whose claim holds another token");
    assert.strictEqual(readFileSync(join(lock, name), "utf8"), other);
    rmSync(lock, { recursive: true, force: true });
  });

  test("a contender whose claim of an abandoned mutation lock vanishes before its read takes the lock once nothing replaced it", (t) => {
    const { home } = fixture("vanished-claim-free-lock");
    const store = openStore(home);
    start(store, "a1", at(0));
    const before = status(store, null, at(0)).lastSeq;
    const lock = join(store.dir, "lock");
    mkdirSync(lock);
    writeFileSync(join(lock, "owner.json"), "");
    const hourAgo = new Date(Date.now() - HOUR_MS);
    utimesSync(lock, hourAgo, hourAgo);
    const original = fs.readFileSync;
    let released = false;
    t.mock.method(fs, "readFileSync", (...args: Parameters<typeof readFileSync>) => {
      if (!released && String(args[0]).startsWith(join(lock, `claim-${process.pid}-`))) {
        released = true;
        renameSync(lock, join(store.dir, "released"));
        rmSync(join(store.dir, "released"), { recursive: true, force: true });
      }
      return original(...args);
    });
    syncBuiltinESMExports();
    let lastSeq: number;
    try {
      lastSeq = status(store, null, at(0)).lastSeq;
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.ok(released, "the claim vanished before the contender read it");
    assert.strictEqual(lastSeq, before);
    assert.ok(!existsSync(lock), "the contender's own lock is released after the status read");
    assert.ok(readdirSync(store.dir).every((name) => !name.startsWith("lock.")), "no set-aside lock survives");
  });

  test("a contender whose claim of an abandoned mutation lock vanishes before its read leaves the lock that replaced it", (t) => {
    const { home } = fixture("vanished-claim-lock");
    const store = openStore(home);
    start(store, "a1", at(0));
    const lock = join(store.dir, "lock");
    const successor = JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: "successor" });
    mkdirSync(lock);
    writeFileSync(join(lock, "owner.json"), "");
    const hourAgo = new Date(Date.now() - HOUR_MS);
    utimesSync(lock, hourAgo, hourAgo);
    const original = fs.readFileSync;
    let released = false;
    t.mock.method(fs, "readFileSync", (...args: Parameters<typeof readFileSync>) => {
      if (!released && String(args[0]).startsWith(join(lock, `claim-${process.pid}-`))) {
        released = true;
        renameSync(lock, join(store.dir, "released"));
        mkdirSync(lock);
        writeFileSync(join(lock, "owner.json"), successor);
      }
      return original(...args);
    });
    syncBuiltinESMExports();
    try {
      assert.throws(() => status(store, null, at(0)), new RegExp(`secretary records are busy: .* held by pid ${process.pid}`));
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.ok(released, "the claim vanished before the contender read it");
    assert.deepStrictEqual(readdirSync(lock), ["owner.json"], "the successor's lock stays in place");
    assert.strictEqual(readFileSync(join(lock, "owner.json"), "utf8"), successor);
    rmSync(lock, { recursive: true, force: true });
  });

  for (const { name, mode, umask, writeUmask, finalMode } of [
    { name: "keep private targets private during writing", mode: 0o600, umask: 0o022, writeUmask: 0o022, finalMode: 0o600 },
    { name: "preserve existing modes under a restrictive umask", mode: 0o640, umask: 0o077, writeUmask: 0o022, finalMode: 0o640 },
    { name: "stage new targets privately under umask 022", mode: null, umask: 0o022, writeUmask: 0o077, finalMode: 0o644 },
    { name: "retain a new target's restrictive creation umask", mode: null, umask: 0o077, writeUmask: 0o022, finalMode: 0o600 },
  ]) {
    test(`apply temporary files ${name}`, (t) => {
      const previousUmask = process.umask(umask);
      try {
        const fx = seeded(`apply-temp-${mode ?? "new"}-${umask}`, mode === null ? {} : { "entry.md": STAGING_V1 });
        const target = join(fx.runbook, "entry.md");
        if (mode !== null) chmodSync(target, mode);
        const id = reviewed(fx, "entry.md", STAGING_V2, 0);
        accept(fx.store, id, 1, at(1));
        start(fx.store, "apply-1", at(2), OWNER, "apply");
        const observe = () => readdirSync(fx.runbook)
          .filter((name) => name.startsWith(".secretary-apply-") && name.endsWith(".tmp"))
          .map((name) => {
            const path = join(fx.runbook, name);
            return { mode: statSync(path).mode & 0o7777, body: readFileSync(path, "utf8") };
          });
        const writes: { before: ReturnType<typeof observe>; after: ReturnType<typeof observe> }[] = [];
        const write = fs.writeFileSync;
        t.mock.method(fs, "writeFileSync", (...args: Parameters<typeof writeFileSync>) => {
          const before = observe();
          write(...args);
          const after = observe();
          if (before.length > 0 || after.length > 0) {
            writes.push({ before, after });
            process.umask(writeUmask);
          }
        });
        syncBuiltinESMExports();

        const result = applyProposal(fx.store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2));
        assert.ok(result.type === "apply-result" && result.payload.outcome === "applied");
        assert.deepStrictEqual(writes, [{ before: [{ mode: 0o600, body: "" }], after: [{ mode: 0o600, body: STAGING_V2 }] }]);
        assert.strictEqual(statSync(target).mode & 0o7777, finalMode);
        assert.strictEqual(readFileSync(target, "utf8"), STAGING_V2);
        assert.deepStrictEqual(readdirSync(fx.runbook), ["entry.md"]);
      } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
        process.umask(previousUmask);
      }
    });
  }

  test("apply restores permissions only on its owned temporary file", (t) => {
    const fx = seeded("apply-temp-permission-parent-swap", { "access/staging.md": STAGING_V1 });
    const { home, runbook, store, sibling } = fx;
    const parent = join(runbook, "access");
    const moved = join(home, "moved");
    chmodSync(join(parent, "staging.md"), 0o644);
    chmodSync(sibling, 0o600);
    const outsideBytes = readFileSync(sibling);
    const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
    accept(store, id, 1, at(1));
    start(store, "apply-1", at(2), OWNER, "apply");
    const write = fs.writeFileSync;
    let swapped = false;
    try {
      t.mock.method(fs, "writeFileSync", (...args: Parameters<typeof writeFileSync>) => {
        write(...args);
        if (typeof args[0] === "number" && !swapped) {
          const name = readdirSync(parent).find((entry) => entry.startsWith(".secretary-apply-") && entry.endsWith(".tmp"));
          assert.ok(name !== undefined);
          renameSync(parent, moved);
          mkdirSync(parent);
          symlinkSync(sibling, join(parent, name));
          swapped = true;
        }
      });
      syncBuiltinESMExports();
      assertExit(1, () => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2)), /recorded conflict/);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.ok(swapped);
    assert.strictEqual(pointer(store, id, at(2))?.apply?.state, "conflict");
    assert.strictEqual(status(store, null, at(2)).activeAttempt, null);
    assert.strictEqual(readFileSync(join(moved, "staging.md"), "utf8"), STAGING_V1);
    assert.deepStrictEqual(readFileSync(sibling), outsideBytes);
    assert.strictEqual(statSync(sibling).mode & 0o7777, 0o600);
  });

  for (const symlink of [false, true]) {
    test(`recovery records conflict when its target parent becomes a ${symlink ? "symlink" : "different directory"} during the read`, (t) => {
      const fx = seeded(`recovery-parent-${symlink}`, { "access/staging.md": STAGING_V1 });
      const { home, runbook, store } = fx;
      const parent = join(runbook, "access");
      const target = join(parent, "staging.md");
      const moved = join(home, "moved");
      const outside = join(home, "outside");
      const other = "# Concurrent update\n";
      mkdirSync(outside);
      writeFileSync(join(outside, "staging.md"), other);
      const id = reviewed(fx, "access/staging.md", STAGING_V2, 0);
      accept(store, id, 1, at(1));
      start(store, "apply-1", at(2), OWNER, "apply");
      assert.throws(() => applyProposal(store, { attempt: "apply-1", proposal: id, revision: 1 }, at(2), {
        afterReplace: () => { throw new Error("crash after replace"); },
      }), /crash after replace/);
      append(store, "attempt-stopped", { attempt: "apply-1", reason: "interrupted" }, at(3));
      start(store, "apply-2", at(4), OWNER, "apply");
      const expected = statSync(target);
      const read = fs.readFileSync;
      let swapped = false;
      try {
        t.mock.method(fs, "readFileSync", (...args: Parameters<typeof readFileSync>) => {
          const bytes = read(...args);
          if (typeof args[0] === "number" && !swapped) {
            const opened = fs.fstatSync(args[0]);
            if (opened.dev === expected.dev && opened.ino === expected.ino) {
              swapped = true;
              renameSync(parent, moved);
              if (symlink) symlinkSync(outside, parent);
              else renameSync(outside, parent);
            }
          }
          return bytes;
        });
        syncBuiltinESMExports();
        assertExit(1, () => applyProposal(store, { attempt: "apply-2", proposal: id, revision: 1 }, at(4)), /conflict recorded/);
      } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
      }
      assert.ok(swapped);
      assert.strictEqual(readFileSync(target, "utf8"), other);
      assert.strictEqual(readFileSync(join(moved, "staging.md"), "utf8"), STAGING_V2);
      assert.strictEqual(pointer(store, id, at(4))?.apply?.state, "conflict");
      assert.strictEqual(status(store, null, at(4)).activeAttempt, null);
    });
  }

  test("wake cron refuses upper-bound rounding and shift overflow while keeping its neighboring slot", () => {
    const priorTZ = process.env.TZ;
    process.env.TZ = "UTC";
    try {
      const upper = 8640000000000000;
      const now = new Date(upper - HOUR_MS);
      assert.strictEqual(wakeCron(new Date(upper - MINUTE_MS), now), "59 23 12 9 *");
      for (const due of [upper - 1, upper]) {
        assertExit(2, () => wakeCron(new Date(due), now), /unrepresentable wake/);
      }
    } finally {
      if (priorTZ === undefined) delete process.env.TZ;
      else process.env.TZ = priorTZ;
    }
  });

  test("configured and explicit intervals reject unrepresentable scheduled minutes before record access", (t) => {
    const priorTZ = process.env.TZ;
    process.env.TZ = "UTC";
    t.after(() => {
      if (priorTZ === undefined) delete process.env.TZ;
      else process.env.TZ = priorTZ;
    });
    const { home, runbook } = fixture("cadence-slot-config");
    const store = openStore(home);
    const clock = START + 1000;
    const interval = Math.floor((8640000000000000 - clock) / MINUTE_MS);
    t.mock.method(Date, "now", () => clock);
    configure(home, JSON.stringify({ runbookRoot: runbook, secretary: { duties: { "runbook-maintenance": { intervalMinutes: interval } } } }));
    assertExit(2, () => openStore(home), /unrepresentable wake/);
    assertExit(2, () => openStore(home, { runbook, intervalMinutes: interval }), /unrepresentable wake/);
    assert.ok(!existsSync(store.dir));
  });

  test("stored review deadlines refuse an unrepresentable final wake without changing history", (t) => {
    const priorTZ = process.env.TZ;
    process.env.TZ = "UTC";
    t.after(() => {
      if (priorTZ === undefined) delete process.env.TZ;
      else process.env.TZ = priorTZ;
    });
    const { home, runbook } = fixture("cadence-slot-stored");
    const reviewed = START + 1000;
    const interval = Math.floor((8640000000000000 - reviewed) / MINUTE_MS);
    t.mock.method(Date, "now", () => START - HOUR_MS);
    const store = openStore(home, { runbook, intervalMinutes: interval });
    start(store, "review", new Date(START));
    complete(store, "review", new Date(reviewed));
    const before = digests(store);
    assertExit(2, () => status(store, null, new Date(reviewed)), /unrepresentable wake/);
    assert.deepStrictEqual(digests(store), before);
  });
});
