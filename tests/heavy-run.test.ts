import "./fixtures/compile-cache.ts";
import { nodeShim, refusedHelper } from "./fixtures/heavy-launch/node.ts";
import { deadPid, exec, runWorker, spawnLiveChild } from "./fixtures/process.ts";
import { releaseStateLock } from "./fixtures/heavy-run/lock.ts";
import { emptyState, formatStatus, measure, qualifies, reconcile, replaceJson, retainTerminal, statusFilter, validateState, withLock, withLockAsync } from "../scripts/heavy-run.ts";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs, { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { constants, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { describe, type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
const helper = fileURLToPath(new URL("../scripts/heavy-run.ts", import.meta.url));
const barrier = fileURLToPath(new URL("./fixtures/heavy-run/barrier.ts", import.meta.url));
const realPs = (await exec("/bin/sh", ["-c", "command -v ps"], { encoding: "utf8" })).stdout.trim();
const caseMs = 120000;
const bounded = { timeout: caseMs };
const caseSignal = new AsyncLocalStorage<AbortSignal>();
async function reap(home: string) {
  const stateFile = join(home, ".local/state/agents-kit/heavy-runs/state.json");
  const runs: { runner?: { pid: number; start: string } | null; commandPid?: number | null; command?: { start: string } | null }[] = hasJson(stateFile) ? read(stateFile).active ?? [] : [];
  const records = runs.flatMap(run => [
    ...run.runner ? [{ pid: run.runner.pid, start: run.runner.start }] : [],
    ...run.commandPid ? [{ pid: run.commandPid, start: run.command?.start ?? null }] : []
  ]);
  for (;;) {
    const result = await exec("ps", ["-axww", "-o", "pid=,ppid=,pgid=,stat=,lstart=,command="], { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC0" } });
    assert.equal(result.status, 0, result.stderr);
    const rows = result.stdout.trim().split("\n").map(row => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\w{3} \w{3} [ \d]\d \d\d:\d\d:\d\d \d{4})\s+(.*)$/.exec(row)).filter(row => row !== null)
      .map(([, pid, parent, group, stat, start, command]) => ({ pid: Number(pid), parent: Number(parent), group: Number(group), stat, start, command }))
      .filter(row => !row.stat.startsWith("Z"));
    const byPid = new Map(rows.map(row => [row.pid, row]));
    const own = byPid.get(process.pid)!.group;
    const verified = new Set(records.filter(record => byPid.get(record.pid)?.start === record.start).map(record => record.pid));
    const groups = new Set(records.filter(record => !byPid.has(record.pid) || verified.has(record.pid)).map(record => record.pid));
    const descendants = new Set([process.pid]);
    for (let size = -1; size !== descendants.size;) {
      size = descendants.size;
      for (const row of rows) if (descendants.has(row.parent)) descendants.add(row.pid);
    }
    const doomed = new Set(rows.filter(row => row.command.includes(home) || verified.has(row.pid) || groups.has(row.group)));
    for (let size = -1; size !== doomed.size;) {
      size = doomed.size;
      const pids = new Set([...doomed].map(row => row.pid));
      const expanded = new Set([...doomed].filter(row => verified.has(row.pid) || descendants.has(row.pid)).map(row => row.group).filter(group => group !== own));
      for (const row of rows) if (pids.has(row.parent) || expanded.has(row.group)) doomed.add(row);
    }
    if (!doomed.size) return;
    for (const { pid } of doomed) killIfAlive(pid);
    await delay(50);
  }
}
function fixture(t: TestContext) {
  caseSignal.enterWith(t.signal);
  const home = mkdtempSync(join(tmpdir(), "heavy-run-"));
  t.after(async () => {
    if (!t.passed) await reap(home);
    rmSync(home, { recursive: true, force: true });
  });
  const receipt = join(home, "receipt.json");
  const marker = join(home, "marker");
  const options = { cwd: home, env: { ...process.env, HOME: home }, signal: t.signal };
  const run = (...argv: string[]) => exec(process.execPath, [helper, "run", "--label", "unit", "--receipt", receipt, "--", ...argv], options);
  return { home, receipt, marker, options, run };
}
const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const hasJson = (path: string) => {
  try {
    read(path);
    return true;
  } catch {
    return false;
  }
};
const hasPid = (path: string) => existsSync(path) && Number(readFileSync(path, "utf8")) > 0;
const append = "require('node:fs').appendFileSync(process.argv[1], 'x');";
const lapse = ";setTimeout(()=>clearInterval(t),600000).unref()";
const idleShell = "i=0; while [ $i -lt 600 ]; do sleep 1; i=$((i+1)); done";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
async function start(f: ReturnType<typeof fixture>, script: string, args: string[]) {
  const { status: code, stdout, stderr, error } = await exec(process.execPath, [script, ...args], { cwd: f.home, env: f.options.env, encoding: "utf8", signal: f.options.signal });
  assert.ifError(error);
  return { code, stdout, stderr };
}
async function until(predicate: () => boolean | Promise<boolean>) {
  const signal = caseSignal.getStore();
  assert.ok(signal);
  while (!(await predicate())) await delay(25, undefined, { signal });
}
const queueFixture = fileURLToPath(new URL("./fixtures/heavy-run/queue.ts", import.meta.url));
const heldReservationFixture = fileURLToPath(new URL("./fixtures/heavy-run/held-reservation.ts", import.meta.url));
const reservationCapFixture = fileURLToPath(new URL("./fixtures/heavy-run/reservation-cap.ts", import.meta.url));
const treeFixture = fileURLToPath(new URL("./fixtures/heavy-run/process-tree.ts", import.meta.url));
const cancelFixture = fileURLToPath(new URL("./fixtures/heavy-run/cancel-before.ts", import.meta.url));
const escalationFixture = fileURLToPath(new URL("./fixtures/heavy-run/escalation.ts", import.meta.url));
const reusedPidFixture = fileURLToPath(new URL("./fixtures/heavy-run/reused-pid.ts", import.meta.url));
const preload = (module: string) => `${process.env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(module).href}`;
function gateEscalation(f: ReturnType<typeof fixture>) {
  const log = join(f.home, "escalation");
  const gate = join(f.home, "escalation-gate");
  Object.assign(f.options.env, { NODE_OPTIONS: preload(escalationFixture), HEAVY_RUN_ESCALATION_LOG: log, HEAVY_RUN_ESCALATION_GATE: gate });
  return { log, open: () => writeFileSync(gate, "") };
}
const reusePid = (f: ReturnType<typeof fixture>, file: string) => Object.assign(f.options.env, { NODE_OPTIONS: preload(reusedPidFixture), HEAVY_RUN_REUSED_PID: file });
function controlled(f: ReturnType<typeof fixture>, script: string, args: string[], env = f.options.env, stderr: "ignore" | number = "ignore") {
  const child = spawn(process.execPath, [script, ...args], { cwd: f.home, env, stdio: ["ignore", "ignore", stderr] });
  const done = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  return { child, done };
}
async function live(pid: number) {
  const result = await exec("ps", ["-p", String(pid), "-o", "stat="], { encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status === 1 && !result.stdout.trim()) return false;
  assert.equal(result.status, 0, result.stderr);
  return !result.stdout.trim().startsWith("Z");
}
async function identify(pid: number) {
  const { stdout, stderr } = await exec("ps", ["-p", String(pid), "-o", "pgid=,lstart="], { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC0" } });
  const fields = /^(\d+)\s+(.+)$/.exec(stdout.trim());
  assert.ok(fields, stderr);
  return { pid, group: Number(fields[1]), start: fields[2] };
}
async function groupSurvivors(group: number) {
  const result = await exec("ps", ["-ax", "-o", "pid=,pgid=,stat="], { encoding: "utf8" });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim().split("\n").map(row => row.trim().split(/\s+/))
    .filter(([, pgid, stat]) => Number(pgid) === group && !stat.startsWith("Z")).map(([pid]) => Number(pid));
}
function killIfAlive(target: number | null | undefined) {
  if (!target || target === -1) return;
  try {
    process.kill(target, "SIGKILL");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ESRCH" && !(code === "EPERM" && target < 0)) throw error;
  }
}
async function holdStateLock(f: ReturnType<typeof fixture>) {
  const staged = join(f.home, "held-lock");
  mkdirSync(staged);
  writeFileSync(join(staged, "owner.json"), JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: "held" }));
  await until(() => {
    try {
      renameSync(staged, join(f.home, ".local/state/agents-kit/heavy-runs/lock"));
      return true;
    } catch (error) {
      if (error.code !== "EEXIST" && error.code !== "ENOTEMPTY") throw error;
      return false;
    }
  });
}
const assertNoStagedLock = (store: string) => assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
const heldStartFixture = fileURLToPath(new URL("./fixtures/heavy-run/held-start.ts", import.meta.url));
const ignoringLeader = `
  const { spawn } = require("node:child_process");
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => {});
  spawn(process.execPath, [process.argv[1], "resistant", "", process.argv[2]], { stdio: "ignore" });
  setTimeout(() => {}, 600000);
`;
const releasedPeer = "const fs=require('node:fs');const t=setInterval(()=>{if(fs.existsSync(process.argv[1])){fs.appendFileSync(process.argv[2],'finished');clearInterval(t)}},20)" + lapse;
function psShim(f: ReturnType<typeof fixture>, body: string) {
  const bin = join(f.home, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "ps"), `#!/bin/sh\nreal='${realPs}'\n${body}\nexec "$real" "$@"\n`, { mode: 0o755 });
  f.options.env.PATH = bin + ":" + process.env.PATH;
}
const holdShell = (release: string) => `i=0; while [ ! -e '${release}' ] && [ $i -lt 12000 ]; do sleep 0.05; i=$((i+1)); done`;
function fakePs(f: ReturnType<typeof fixture>, action: string, before = "") {
  const trigger = join(f.home, "trigger");
  const calls = join(f.home, "calls");
  psShim(f, `${before}if [ "$1" = -ax ] && [ -e '${trigger}' ] && [ "$(cat '${calls}' 2>/dev/null)" != xxx ]; then printf x >> '${calls}'; ${action}; fi`);
  return { trigger, calls };
}
const failingListing = "echo 'injected failure' >&2; exit 1";
const timedRecording = `
  const fs = require("node:fs");
  const [pid, signals] = process.argv.slice(1);
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => fs.appendFileSync(signals, signal + " " + Date.now() + "\\n"));
  fs.writeFileSync(pid, String(process.pid));
  setTimeout(() => {}, 600000);
`;
const commandRecorded = `(state => { try { return !!JSON.parse(require("node:fs").readFileSync(state, "utf8")).active[0]?.command; } catch { return false; } })`;
const receivedSignals = (signals: string) => readFileSync(signals, "utf8").trim().split("\n").map(line => line.split(" "));
async function runnerLostDuringCleanup(t: TestContext, death: "KILL" | "ALRM", cancel?: (handle: ReturnType<typeof controlled>, resume: () => void) => Promise<void>) {
  const f = fixture(t);
  const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
  const lost = join(f.home, "lost");
  const takeover = join(f.home, "takeover");
  const resumed = join(f.home, "resumed");
  const { trigger } = fakePs(f, `grep -q '"code":17' '${stateFile}' && "$real" -o args= -p "$PPID" | grep -q -- --runner && echo "$PPID" > '${lost}' && kill -${death} "$PPID"`,
    cancel ? `if [ "$1" = -ax ] && [ -e '${lost}' ]; then : > '${takeover}'; ${holdShell(resumed)}; fi; ` : "");
  const member = join(f.home, "member");
  const signals = join(f.home, "signals");
  const leader = `
    const { spawn } = require("node:child_process");
    const fs = require("node:fs");
    const [code, member, signals, trigger, state] = process.argv.slice(1);
    spawn(process.execPath, ["-e", code, member, signals], { stdio: "ignore" }).unref();
    const wait = setInterval(() => {
      if (!fs.existsSync(member) || !${commandRecorded}(state)) return;
      clearInterval(wait);
      fs.writeFileSync(trigger, "");
      process.exitCode = 17;
    }, 10);
    setTimeout(() => clearInterval(wait), 600000).unref();
  `;
  const handle = controlled(f, helper, ["run", "--label", "takeover", "--receipt", f.receipt, "--", process.execPath, "-e", leader, timedRecording, member, signals, trigger, stateFile]);
  let group = 0;
  try {
    await until(() => hasPid(member) && !!read(stateFile).active[0]?.command);
    const { runner, command } = read(stateFile).active[0];
    group = command.group;
    const memberPid = Number(readFileSync(member, "utf8"));
    if (cancel) {
      await until(() => existsSync(takeover));
      await cancel(handle, () => writeFileSync(resumed, ""));
    }
    const killed = until(async () => !(await live(memberPid))).then(() => Date.now());
    assert.deepEqual(await handle.done, { code: 17, signal: null });
    assert.equal(Number(readFileSync(lost, "utf8")), runner.pid);
    assert.equal(await live(runner.pid), false);
    assert.deepEqual(await groupSurvivors(group), []);
    assert.equal(await live(memberPid), false);
    const received = receivedSignals(signals);
    assert.deepEqual(received.map(([signal]) => signal), ["SIGTERM", "SIGTERM"]);
    const grace = await killed - Number(received.at(-1)![1]);
    assert.ok(grace >= 2900, "KILL " + grace + " ms after the caller's TERM");
    const state = read(stateFile);
    assert.deepEqual([state.active.length, state.terminal[0].result.code, state.terminal[0].commandPid], [0, 17, group]);
    return { received: received.map(([signal]) => signal), receipt: read(f.receipt), terminal: state.terminal[0] };
  } finally {
    handle.child.kill("SIGKILL");
    await handle.done;
    if (group) killIfAlive(-group);
  }
}
const receiptFields = (receipt: Record<string, unknown>) => [receipt.complete, receipt.launch, receipt.code, receipt.signal, receipt.cancellation];
async function unlistedGroup(t: TestContext, installShim: (f: ReturnType<typeof fixture>, member: string) => string, { survivor = false, cancellation = null }: { survivor?: boolean; cancellation?: string | null } = {}) {
  const f = fixture(t);
  if (survivor) gateEscalation(f);
  const store = join(f.home, ".local/state/agents-kit/heavy-runs");
  const stateFile = join(store, "state.json");
  const lock = join(store, "lock");
  const aside = join(f.home, "state.aside");
  const release = join(f.home, "release");
  const disconnected = join(f.home, "disconnected.mjs");
  const member = join(f.home, "member");
  const trigger = installShim(f, member);
  writeFileSync(disconnected, `import { run } from ${JSON.stringify(pathToFileURL(helper).href)};
const [receipt, ...argv] = process.argv.slice(2);
process.exitCode = await run({ label: "unlisted group", receipt, argv }, { barrier: async stage => {
  if (stage === "permitted") throw new Error("injected IPC loss");
} });
`);
  const leader = "const fs=require('node:fs');const [release,...member]=process.argv.slice(1);if(member.length)require('node:child_process').spawn(process.execPath,['-e',...member],{stdio:'ignore'}).unref();const t=setInterval(()=>{if(fs.existsSync(release)){clearInterval(t);process.exitCode=7}},10)" + lapse;
  const wrapper = start(f, disconnected, [f.receipt, process.execPath, "-e", leader, release, ...survivor ? [timedRecording, member, join(f.home, "signals")] : []]);
  const attempting = (pid: number) => readdirSync(store).some(name => name.startsWith(`lock.new-${pid}-`));
  let held = false;
  let runnerPid = 0;
  try {
    await until(() => existsSync(stateFile) && !!read(stateFile).active[0]?.command && (!survivor || hasPid(member)));
    const { id, caller, runner, command } = read(stateFile).active[0];
    runnerPid = runner.pid;
    await holdStateLock(f);
    held = true;
    writeFileSync(release, "");
    await until(() => attempting(runner.pid));
    renameSync(stateFile, aside);
    process.kill(runner.pid, "SIGKILL");
    await until(() => attempting(caller.pid));
    renameSync(aside, stateFile);
    writeFileSync(trigger, String(command.pid));
    releaseStateLock(lock);
    held = false;
    const result = await wrapper;
    assert.equal(result.code, 1, result.stderr);
    assert.deepEqual(receiptFields(read(f.receipt)), [true, "unknown", null, null, cancellation]);
    const state = read(stateFile);
    const ended = state.terminal.find((run: { id: string }) => run.id === id);
    assert.deepEqual([state.active.length, ended?.result.launch, ended?.commandPid, ended?.clearedAt, ended?.cancellation], [0, "unknown", command.pid, null, cancellation]);
    return result;
  } finally {
    if (held) releaseStateLock(lock);
    writeFileSync(release, "");
    killIfAlive(runnerPid);
    if (hasPid(member)) killIfAlive(Number(readFileSync(member, "utf8")));
    await wrapper.catch(() => {});
  }
}
const recoveryFixture = fileURLToPath(new URL("./fixtures/heavy-run/recover.ts", import.meta.url));
async function snapshot(f: ReturnType<typeof fixture>) {
  const report = await exec(process.execPath, [recoveryFixture, "read"], f.options);
  assert.equal(report.status, 0, report.stderr.toString());
  return JSON.parse(report.stdout.toString());
}
const claimedReleaseFixture = fileURLToPath(new URL("./fixtures/heavy-run/claimed-release.ts", import.meta.url));
function claimedRelease(f: ReturnType<typeof fixture>, trigger: string, leader: string) {
  const files = { pids: join(f.home, "pids"), restored: join(f.home, "restored"), started: join(f.home, "started"), stderr: join(f.home, "stderr") };
  const output = openSync(files.stderr, "w");
  const handle = controlled(f, claimedReleaseFixture, ["run", f.receipt, files.pids, trigger, files.restored, process.execPath, "-e", leader, files.started], f.options.env, output);
  closeSync(output);
  const commandGroup = () => existsSync(files.started) ? Number(readFileSync(files.started, "utf8")) : 0;
  const stop = async () => {
    handle.child.kill("SIGKILL");
    await handle.done;
    const { runner = 0, contender = 0 } = hasJson(files.pids) ? read(files.pids) : {};
    for (const pid of [runner, contender]) killIfAlive(pid);
    const group = commandGroup();
    if (group) killIfAlive(-group);
  };
  return { ...files, handle, commandGroup, stop };
}
function assertRestoredCallerRecord(claimed: ReturnType<typeof claimedRelease>) {
  const { contender } = read(claimed.pids);
  assert.deepEqual(read(claimed.restored), { entries: [`aside-${contender}-held.json`], pid: claimed.handle.child.pid });
}
function retainedRun(number: number, time: number) {
  return { id: "run-" + number, label: "suite", cwd: "/tmp", ordinal: number, arrivedAt: time, caller: { pid: 4, group: 4, start: "identity" },
    runner: null, command: null, commandPid: null, waitingAt: null, reservedAt: time, admission: "floor", applied: { intervalMs: 5000, threshold: 0.8, spacingMs: 30000 },
    startedAt: time, startMono: 2000, finishedAt: time, clearedAt: null, endedAt: null, durationMs: 37, cancellation: null,
    ownership: null, samplingReason: null, result: { launch: "started", code: 3, signal: null, reason: null }, transitions: [] };
}
function retainedHistory(count: number) {
  const state = emptyState();
  for (let n = 1; n <= count; n++) {
    const run = retainedRun(n, n);
    state.nextOrdinal++;
    run.waitingAt = n;
    run.transitions.push({ kind: "waiting", seq: ++state.highestSeq, at: n }, { kind: "started", seq: ++state.highestSeq, at: n });
    retainTerminal(state, run, "finished", n);
  }
  return state;
}
function waitingRun(state: ReturnType<typeof emptyState>, number: number, time: number) {
  return { ...retainedRun(number, time), reservedAt: null, admission: null, applied: null, startedAt: null, startMono: null,
    finishedAt: null, durationMs: null, result: null, waitingAt: time, transitions: [{ seq: ++state.highestSeq, kind: "waiting", at: time }] };
}
function namedState() {
  const state = emptyState();
  state.active.push(waitingRun(state, 1, 100), waitingRun(state, 2, 200));
  const finished = retainedRun(3, 300);
  finished.transitions.push({ kind: "started", seq: ++state.highestSeq, at: 300 });
  retainTerminal(state, finished, "finished", 300);
  state.nextOrdinal = 4;
  return state;
}
const namedRefusals: [string, (state: ReturnType<typeof namedState>) => void, string][] = [
  ["header field", s => { s.nextOrdinal = 0; }, "invalid heavy-run state header: nextOrdinal"],
  ["empty storeId", s => { s.storeId = ""; }, "invalid heavy-run state header: storeId"],
  ["non-string storeId", s => { Object.assign(s, { storeId: null }); }, "invalid heavy-run state header: storeId"],
  ["storeId array", s => { Object.assign(s, { storeId: ["id"] }); }, "invalid heavy-run state header: storeId"],
  ["header rule", s => { s.discardedThroughSeq = 9; }, "invalid heavy-run state header: discardedThroughSeq above highestSeq"],
  ["record id and field", s => { s.terminal[0].cwd = "relative"; }, 'invalid heavy-run record "run-3": cwd'],
  ["record id and result field", s => { s.terminal[0].result.launch = "maybe"; }, 'invalid heavy-run record "run-3": result'],
  ["result rule for a started code with a signal", s => { Object.assign(s.terminal[0].result, { code: 0, signal: "SIGTERM" }); },
    'invalid heavy-run record "run-3": result started needs exactly one of code and signal'],
  ["result rule for a started result without code or signal", s => { s.terminal[0].result.code = null; },
    'invalid heavy-run record "run-3": result started needs exactly one of code and signal'],
  ["result rule for a started result with a reason", s => { s.terminal[0].result.reason = "lost"; },
    'invalid heavy-run record "run-3": result started needs no reason'],
  ["result rule for a not-started code", s => { s.terminal[0].result = { launch: "not-started", code: 125, signal: null, reason: "refused" }; },
    'invalid heavy-run record "run-3": result not-started needs neither code nor signal'],
  ["result rule for an unknown signal", s => { s.terminal[0].result = { launch: "unknown", code: null, signal: "SIGKILL", reason: "lost" }; },
    'invalid heavy-run record "run-3": result unknown needs neither code nor signal'],
  ["result rule for a not-started result without a reason", s => { s.terminal[0].result = { launch: "not-started", code: null, signal: null, reason: null }; },
    'invalid heavy-run record "run-3": result not-started needs a reason'],
  ["record command rule", s => { Object.assign(s.terminal[0], { commandPid: 7, command: { pid: 7, group: 6, start: "x" } }); },
    'invalid heavy-run record "run-3": command group or commandPid differs from its pid'],
  ["record position when its id is missing", s => { delete s.active[1].id; }, "invalid heavy-run record active[1]: id"],
  ["record position and repeated id", s => { s.terminal[0].id = "run-1"; }, 'invalid heavy-run record terminal[0]: id "run-1" repeats an earlier record'],
  ["transition record, index and seq rule", s => { s.terminal[0].transitions[0].seq = 2; },
    'invalid heavy-run transition in record "run-3" at transitions[0]: seq repeats another transition'],
  ["record and inconsistent transition field", s => { s.active[0].waitingAt = null; },
    'inconsistent heavy-run transitions in record "run-1": waitingAt must be set exactly when a waiting transition exists'],
  ["misordered active records", s => { s.active.reverse(); }, 'invalid heavy-run queue order: active record "run-1" (ordinal 1) follows "run-2" (ordinal 2)'],
  ["terminal record without a result", s => { s.terminal[0].result = null; }, 'invalid terminal outcome in record "run-3": result is null'],
  ["active record with an outcome time", s => { s.active[0].endedAt = 100; }, 'invalid terminal outcome in record "run-1": endedAt is set on an active record'],
  ["first missing sequence", s => { s.terminal.splice(0, 1); }, "missing heavy-run transitions: 2 absent above discardedThroughSeq 0 up to highestSeq 4, first seq 3"],
  ...[0, -1, 1.5, "30000", null].map((spacingMs): typeof namedRefusals[number] =>
    [`stored spacingMs ${JSON.stringify(spacingMs)}`, s => { Object.assign(s.terminal[0].applied, { spacingMs }); }, 'invalid heavy-run record "run-3": applied']),
  ["applied without spacingMs or intervalMs", s => { delete s.terminal[0].applied.spacingMs; delete s.terminal[0].applied.intervalMs; }, 'invalid heavy-run record "run-3": applied'],
  ["applied without spacingMs or threshold", s => { delete s.terminal[0].applied.spacingMs; delete s.terminal[0].applied.threshold; }, 'invalid heavy-run record "run-3": applied'],
  ["applied without spacingMs and a threshold above one", s => { delete s.terminal[0].applied.spacingMs; s.terminal[0].applied.threshold = 1.5; }, 'invalid heavy-run record "run-3": applied']
];
function storeFixture(t: TestContext) {
  const f = fixture(t);
  const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
  let receipts = 0;
  const runs = async (count: number) => {
    for (let n = 0; n < count; n++) {
      const ran = await exec(process.execPath, [helper, "run", "--label", "unit", "--receipt", join(f.home, `receipt-${++receipts}.json`), "--", process.execPath, "-e", "process.exitCode=3"], f.options);
      assert.equal(ran.status, 3, ran.stderr.toString());
    }
  };
  const status = async (...args: string[]) => {
    const output = await exec(process.execPath, [helper, "status", ...args], f.options);
    assert.equal(output.status, 0, output.stderr.toString());
    return JSON.parse(output.stdout.toString());
  };
  return { stateFile, runs, status };
}

describe("concurrent", { concurrency: 18 }, () => {
  test("status CLI prints an empty snapshot whose storeId it saves, and rejects malformed persisted state without rewriting it", bounded, async t => {
    const runStatus = (f: ReturnType<typeof fixture>, ...args: string[]) =>
      exec(process.execPath, [helper, "status", ...args], f.options);
    const plant = (content: string) => {
      const f = fixture(t);
      const file = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
      return { f, file, content };
    };
    const empty = fixture(t);
    const emptyFile = join(empty.home, ".local/state/agents-kit/heavy-runs/state.json");
    const named = emptyState();
    named.active.push({ ...waitingRun(named, 1, 100), cwd: "relative" });
    named.nextOrdinal = 2;
    const corrupt = plant(JSON.stringify(named));
    const gapped = plant(JSON.stringify({ ...emptyState(), highestSeq: 10 }));
    const nullId = plant(JSON.stringify({ ...emptyState(), storeId: null }));
    const [result, invalid, refused, incomplete, unidentified] = await Promise.all([
      runStatus(empty, "--since", "2026-12-02T00:00:00Z"),
      runStatus(empty, "--since", "2026-02-30T00:00:00Z"),
      runStatus(corrupt.f),
      runStatus(gapped.f),
      runStatus(nullId.f),
    ]);
    assert.equal(result.status, 0, result.stderr.toString());
    const report = JSON.parse(result.stdout.toString());
    assert.deepEqual([report.active, report.terminal, report.highestSeq, report.historyComplete], [[], [], 0, true]);
    assert.match(report.storeId, UUID);
    assert.equal(read(emptyFile).storeId, report.storeId);
    assert.equal(invalid.status, 2);
    assert.equal(refused.status, 2);
    assert.match(refused.stderr.toString(), /^Error: invalid heavy-run record "run-1": cwd$/m);
    assert.equal(readFileSync(corrupt.file, "utf8"), corrupt.content);
    assert.equal(incomplete.status, 2, incomplete.stdout.toString());
    assert.match(incomplete.stderr.toString(), /missing heavy-run transitions/);
    assert.equal(readFileSync(gapped.file, "utf8"), gapped.content);
    assert.equal(unidentified.status, 2, unidentified.stdout.toString());
    assert.match(unidentified.stderr.toString(), /^Error: invalid heavy-run state header: storeId$/m);
    assert.equal(readFileSync(nullId.file, "utf8"), nullId.content);
  });

  test("status CLI exits 0 when its stdout reader closes before the snapshot", bounded, async t => {
    const f = fixture(t);
    const child = spawn(process.execPath, [helper, "status"], { cwd: f.home, env: f.options.env, stdio: ["ignore", "pipe", "pipe"] });
    try {
      let stderr = "";
      child.stderr.on("data", chunk => { stderr += chunk; });
      child.stdout.destroy();
      const [code, signal] = await once(child, "close");
      assert.deepEqual([code, signal], [0, null], stderr);
      assert.doesNotMatch(stderr, /EPIPE|ENOTCONN/);
    } finally {
      child.kill("SIGKILL");
    }
  });

  test("status CLI after a boundary prints only later changes from a full retained history and refuses a malformed boundary", bounded, async t => {
    const f = fixture(t);
    const state = retainedHistory(510);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    mkdirSync(store, { recursive: true });
    writeFileSync(join(store, "state.json"), JSON.stringify(state));
    const status = (...args: string[]) => exec(process.execPath, [helper, "status", ...args], f.options);
    const result = await status("--after", String(state.highestSeq - 3));
    assert.equal(result.status, 0, result.stderr.toString());
    assert.ok(result.stdout.length < 4 * 1024, String(result.stdout.length));
    const report = JSON.parse(result.stdout.toString());
    assert.deepEqual(report.terminal.map(r => r.id), ["run-510"]);
    assert.deepEqual([report.highestSeq, report.discardedThroughSeq, report.historyComplete, report.active], [1530, 30, true, []]);
    const refused = await status("--after", "x");
    assert.equal(refused.status, 2);
    assert.match(refused.stderr.toString(), /^Error: expected a non-negative integer sequence for --after$/m);
  });

  test("a state file written without storeId stays readable and gains one at its next run or status", bounded, async t => {
    const { stateFile, runs, status } = storeFixture(t);
    await runs(1);
    const { storeId: _, ...legacy } = read(stateFile);
    writeFileSync(stateFile, JSON.stringify(legacy));
    await runs(1);
    const { storeId: ranId, ...ran } = read(stateFile);
    assert.match(ranId, UUID);
    assert.equal(ran.highestSeq, legacy.highestSeq + 2);
    writeFileSync(stateFile, JSON.stringify(ran));
    const report = await status();
    assert.match(report.storeId, UUID);
    const { storeId: savedId, ...saved } = read(stateFile);
    assert.equal(savedId, report.storeId);
    assert.deepEqual(saved, ran);
  });

  test("a state whose records carry spacingMs keeps loading and showing it while the new run and the policy carry none", bounded, async t => {
    const f = fixture(t);
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    mkdirSync(dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify(retainedHistory(2)));
    const status = async () => {
      const output = await exec(process.execPath, [helper, "status"], f.options);
      assert.equal(output.status, 0, output.stderr.toString());
      assert.doesNotMatch(output.stderr.toString(), /invalid heavy-run/);
      return JSON.parse(output.stdout.toString());
    };
    const before = await status();
    assert.deepEqual(before.settings, { intervalMs: 5000, threshold: 0.8 });
    assert.deepEqual(before.terminal.map(r => [r.id, r.settings]), [1, 2].map(n => [`run-${n}`, { intervalMs: 5000, threshold: 0.8, spacingMs: 30000 }]));
    const ran = await f.run(process.execPath, "-e", "");
    assert.equal(ran.status, 0, ran.stderr.toString());
    assert.doesNotMatch(ran.stderr.toString(), /invalid heavy-run/);
    assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch, read(f.receipt).code], [true, "started", 0]);
    const after = await status();
    assert.deepEqual(after.settings, { intervalMs: 5000, threshold: 0.8 });
    assert.deepEqual(after.terminal.map(r => [r.label, r.settings]), [
      ["suite", { intervalMs: 5000, threshold: 0.8, spacingMs: 30000 }],
      ["suite", { intervalMs: 5000, threshold: 0.8, spacingMs: 30000 }],
      ["unit", { intervalMs: 5000, threshold: 0.8 }]
    ]);
    assert.deepEqual(read(stateFile).terminal.map(r => r.applied), [
      { intervalMs: 5000, threshold: 0.8, spacingMs: 30000 }, { intervalMs: 5000, threshold: 0.8, spacingMs: 30000 }, { intervalMs: 5000, threshold: 0.8 }
    ]);
  });

  test("run and status refuse a stored spacingMs of zero without launching or rewriting the state", bounded, async t => {
    const f = fixture(t);
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    mkdirSync(dirname(stateFile), { recursive: true });
    const state = retainedHistory(2);
    state.terminal[1].applied.spacingMs = 0;
    const content = JSON.stringify(state);
    writeFileSync(stateFile, content);
    const status = await exec(process.execPath, [helper, "status"], f.options);
    assert.equal(status.status, 2, status.stdout.toString());
    assert.match(status.stderr.toString(), /^Error: invalid heavy-run record "run-2": applied$/m);
    const ran = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(ran.status, 125, ran.stderr.toString());
    assert.match(ran.stderr.toString(), /invalid heavy-run record "run-2": applied/);
    assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch], [true, "not-started"]);
    assert.equal(existsSync(f.marker), false);
    assert.equal(readFileSync(stateFile, "utf8"), content);
  });

  test("run and status act when the script path passes through a symlinked directory", bounded, async t => {
    const f = fixture(t);
    const entry = join(f.home, "linked", "heavy-run.ts");
    symlinkSync(dirname(helper), dirname(entry));
    const ran = await exec(process.execPath, [entry, "run", "--label", "linked", "--receipt", f.receipt, "--", process.execPath, "-e", append + "process.exitCode = 3", f.marker], f.options);
    assert.equal(ran.status, 3, ran.stderr.toString());
    assert.equal(readFileSync(f.marker, "utf8"), "x");
    assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch, read(f.receipt).code], [true, "started", 3]);
    const status = await exec(process.execPath, [entry, "status"], f.options);
    assert.equal(status.status, 0, status.stderr.toString());
    assert.deepEqual(JSON.parse(status.stdout.toString()).terminal.map(r => [r.label, r.code]), [["linked", 3]]);
  });

  test("a state lock abandoned during release stays busy for other processes, other live pids, and unabandoned own-pid tokens, and still reclaims after an unseen claim", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const contender = spawnLiveChild(t);
    const code = `
      import assert from "node:assert/strict";
      import { spawnSync } from "node:child_process";
      import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      import { parentPort, workerData } from "node:worker_threads";
      const { withLock } = await import(workerData.helperUrl);
      const { store, lock, contenderPid, helper, receipt, marker, home, appendCode } = workerData;
      const aside = join(lock, "aside.json");
      mkdirSync(store, { recursive: true });
      withLock(lock, () => {
        renameSync(join(lock, "owner.json"), aside);
      });
      const saved = JSON.parse(readFileSync(aside, "utf8"));
      assert.equal(saved.pid, process.pid);
      rmSync(aside);
      const otherPid = JSON.stringify({ pid: contenderPid, at: saved.at, token: saved.token });
      writeFileSync(join(lock, "owner.json"), otherPid);
      assert.throws(() => withLock(lock, () => "other-pid"), /heavy-run queue is busy:/);
      assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), otherPid);
      const ownHeld = JSON.stringify({ pid: process.pid, at: saved.at, token: "held" });
      writeFileSync(join(lock, "owner.json"), ownHeld);
      assert.throws(() => withLock(lock, () => "own-held"), /heavy-run queue is busy:/);
      assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), ownHeld);
      const returned = JSON.stringify(saved);
      writeFileSync(join(lock, "owner.json"), returned);
      const otherProcess = spawnSync(process.execPath, [helper, "run", "--label", "unit", "--receipt", receipt, "--", process.execPath, "-e", appendCode, marker], { cwd: home, env: { ...process.env, HOME: home } });
      assert.equal(otherProcess.status, 125, otherProcess.stderr.toString());
      assert.match(JSON.parse(readFileSync(receipt, "utf8")).reason, new RegExp("heavy-run queue is busy: .* held by pid " + process.pid));
      assert.equal(existsSync(marker), false);
      assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), returned);
      assert.equal(withLock(lock, () => "reclaimed"), "reclaimed");
      assert.equal(existsSync(lock), false);
      assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
      parentPort.postMessage(true);
    `;
    await runWorker(code, { helperUrl: pathToFileURL(helper).href, store, lock, contenderPid: contender.pid, helper, receipt: f.receipt, marker: f.marker, home: f.home, appendCode: append });
  });

  test("a state lock released while a dead claimer's claim holds its owner record is removed in one call and records no abandoned token", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const dead = await deadPid();
    const claim = join(lock, `claim-${dead}-stalled.json`);
    const code = `
      import assert from "node:assert/strict";
      import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      import { parentPort, workerData } from "node:worker_threads";
      const { withLock } = await import(workerData.helperUrl);
      const { store, lock, claim } = workerData;
      mkdirSync(store, { recursive: true });
      let record = "";
      let claimedAt = 0;
      withLock(lock, () => {
        renameSync(join(lock, "owner.json"), claim);
        record = readFileSync(claim, "utf8");
        claimedAt = performance.now();
      });
      const elapsed = performance.now() - claimedAt;
      assert.ok(elapsed < 1000, "release took " + elapsed + " ms");
      assert.equal(existsSync(lock), false);
      assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
      mkdirSync(lock);
      writeFileSync(join(lock, "owner.json"), record);
      assert.throws(() => withLock(lock, () => "again"), new RegExp("heavy-run queue is busy: .* held by pid " + process.pid));
      assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), record);
      rmSync(lock, { recursive: true, force: true });
      parentPort.postMessage(true);
    `;
    await runWorker(code, { helperUrl: pathToFileURL(helper).href, store, lock, claim });
  });

  test("a state lock held through the command's exit delays the outcome write until it frees, and the final status matches the receipt and times the finish at the command's exit", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const ready = join(f.home, "ready");
    const handle = controlled(f, heldStartFixture, [f.receipt, process.execPath, "-e", "require('node:fs').writeFileSync(process.argv[1],'ready')", ready]);
    let held = true;
    try {
      await until(() => existsSync(ready));
      const attempts = () => readdirSync(store).filter(name => name.startsWith(`lock.new-${read(stateFile).active[0].runner.pid}-`));
      await until(() => attempts().length > 0);
      const [first] = attempts();
      await until(() => attempts().some(name => name !== first));
      const holding = Date.now();
      await delay(5000);
      assert.equal(read(join(lock, "owner.json")).token, "held");
      assert.equal(read(f.receipt).complete, false);
      const freed = Date.now();
      releaseStateLock(lock);
      held = false;
      assert.deepEqual(await handle.done, { code: 0, signal: null });
      const receipt = read(f.receipt);
      assert.deepEqual([receipt.complete, receipt.launch, receipt.code], [true, "started", 0]);
      const status = await start(f, helper, ["status"]);
      assert.equal(status.code, 0, status.stderr);
      const report = JSON.parse(status.stdout);
      const run = report.terminal.find(entry => entry.id === receipt.id);
      assert.deepEqual([report.clearedIds, run?.phase, run?.launch, run?.code, run?.signal, run?.clearedAt], [[], "finished", receipt.launch, receipt.code, receipt.signal, null]);
      assert.notEqual(run.finishedAt, null);
      assert.ok(run.finishedAt < freed, `finishedAt ${run.finishedAt} is not before the lock release at ${freed}`);
      assert.ok(run.startedAt + run.durationMs < holding, `durationMs ${run.durationMs} from ${run.startedAt} includes the hold from ${holding}`);
      assert.deepEqual(run.transitions.map(event => event.kind), ["started", "finished"]);
    } finally {
      if (held) releaseStateLock(lock);
      await handle.done;
    }
  });

  test("runner loss during a held-lock outcome write still preserves the command's exit status, uncommitted start, finish time and duration", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const ready = join(f.home, "ready");
    const command = "require('node:fs').writeFileSync(process.argv[1], String(process.pid)); process.exitCode = 19;";
    const handle = controlled(f, heldStartFixture, [f.receipt, process.execPath, "-e", command, ready]);
    let held = true;
    let runnerPid = 0;
    try {
      await until(() => hasPid(ready));
      const leader = Number(readFileSync(ready, "utf8"));
      const { id, runner } = read(stateFile).active[0];
      runnerPid = runner.pid;
      const attempts = (pid: number) => readdirSync(store).filter(name => name.startsWith(`lock.new-${pid}-`));
      await until(() => attempts(runner.pid).length > 0);
      const [first] = attempts(runner.pid);
      await until(async () => !(await live(leader)));
      await until(() => attempts(runner.pid).some(name => name !== first));
      await delay(200);
      const beforeKill = read(stateFile).active[0];
      assert.deepEqual([beforeKill.startedAt, beforeKill.finishedAt, beforeKill.result], [null, null, null]);
      process.kill(runner.pid, "SIGKILL");
      await until(async () => !(await live(runner.pid)));
      runnerPid = 0;
      await until(() => attempts(handle.child.pid!).length > 0);
      const holding = Date.now();
      await delay(5000);
      assert.equal(read(f.receipt).complete, false);
      const freed = Date.now();
      releaseStateLock(lock);
      held = false;
      assert.deepEqual(await handle.done, { code: 19, signal: null });
      const receipt = read(f.receipt);
      assert.deepEqual([receipt.complete, receipt.launch, receipt.code, receipt.signal, receipt.cancellation], [true, "started", 19, null, null]);
      const status = await start(f, helper, ["status"]);
      assert.equal(status.code, 0, status.stderr);
      const report = JSON.parse(status.stdout);
      const run = report.terminal.find((entry: { id: string }) => entry.id === id);
      assert.deepEqual([report.clearedIds, report.active, run?.phase, run?.launch, run?.code, run?.signal, run?.clearedAt], [[], [], "finished", "started", 19, null, null]);
      assert.notEqual(run.startedAt, null);
      assert.notEqual(run.finishedAt, null);
      assert.ok(run.finishedAt < freed, `finishedAt ${run.finishedAt} is not before the lock release at ${freed}`);
      assert.notEqual(run.durationMs, null);
      assert.ok(run.durationMs >= 0 && run.startedAt + run.durationMs < holding, `durationMs ${run.durationMs} from ${run.startedAt} includes the hold from ${holding}`);
      assert.deepEqual(run.transitions.map((event: { kind: string }) => event.kind), ["started", "finished"]);
      const state = read(stateFile);
      const ended = state.terminal.find((entry: { id: string }) => entry.id === id);
      assert.deepEqual(state.lastStart, { wall: ended.startedAt, mono: ended.startMono });
      assert.equal(ended.endedAt, ended.finishedAt);
      assert.equal(ended.commandPid, leader);
    } finally {
      if (held) releaseStateLock(lock);
      killIfAlive(runnerPid);
      handle.child.kill("SIGKILL");
      await handle.done;
    }
  });

  test("runner loss during a held-lock outcome write after start commits preserves signal exit, finish time, duration and transitions", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const ready = join(f.home, "ready");
    const release = join(f.home, "release");
    const command = `
      const fs = require("node:fs");
      fs.writeFileSync(process.argv[1], String(process.pid));
      const wait = setInterval(() => {
        if (!fs.existsSync(process.argv[2])) return;
        clearInterval(wait);
        process.kill(process.pid, "SIGUSR2");
      }, 10);
      setTimeout(() => clearInterval(wait), 600000).unref();
    `;
    const handle = controlled(f, helper, ["run", "--label", "held signal", "--receipt", f.receipt, "--", process.execPath, "-e", command, ready, release]);
    let held = false;
    let runnerPid = 0;
    try {
      await until(() => existsSync(ready) && !!read(stateFile).active[0]?.startedAt);
      const { id, runner, startedAt, startMono, commandPid } = read(stateFile).active[0];
      runnerPid = runner.pid;
      const attempts = (pid: number) => readdirSync(store).filter(name => name.startsWith(`lock.new-${pid}-`));
      await holdStateLock(f);
      held = true;
      writeFileSync(release, "");
      await until(async () => !(await live(commandPid)));
      await until(() => attempts(runner.pid).length > 0);
      await delay(200);
      const beforeKill = read(stateFile).active[0];
      assert.deepEqual([beforeKill.startedAt, beforeKill.finishedAt, beforeKill.result], [startedAt, null, null]);
      process.kill(runner.pid, "SIGKILL");
      await until(async () => !(await live(runner.pid)));
      runnerPid = 0;
      await until(() => attempts(handle.child.pid!).length > 0);
      const holding = Date.now();
      await delay(4000);
      assert.equal(read(f.receipt).complete, false);
      const freed = Date.now();
      releaseStateLock(lock);
      held = false;
      assert.deepEqual(await handle.done, { code: 128 + constants.signals.SIGUSR2, signal: null });
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "started", null, "SIGUSR2", null]);
      const status = await start(f, helper, ["status"]);
      assert.equal(status.code, 0, status.stderr);
      const report = JSON.parse(status.stdout);
      const run = report.terminal.find((entry: { id: string }) => entry.id === id);
      assert.deepEqual([report.clearedIds, report.active, run?.phase, run?.launch, run?.code, run?.signal, run?.clearedAt], [[], [], "finished", "started", null, "SIGUSR2", null]);
      assert.equal(run.startedAt, startedAt);
      assert.notEqual(run.finishedAt, null);
      assert.ok(run.finishedAt < freed, `finishedAt ${run.finishedAt} is not before the lock release at ${freed}`);
      assert.notEqual(run.durationMs, null);
      assert.ok(run.durationMs >= 0 && run.startedAt + run.durationMs < holding, `durationMs ${run.durationMs} from ${run.startedAt} includes the hold from ${holding}`);
      assert.deepEqual(run.transitions.map((event: { kind: string }) => event.kind), ["started", "finished"]);
      const state = read(stateFile);
      const ended = state.terminal.find((entry: { id: string }) => entry.id === id);
      assert.equal(ended.startMono, startMono);
      assert.equal(ended.endedAt, ended.finishedAt);
    } finally {
      if (held) releaseStateLock(lock);
      writeFileSync(release, "");
      killIfAlive(runnerPid);
      handle.child.kill("SIGKILL");
      await handle.done;
    }
  });

  test("a state lock held after the runner exits delays the caller's final write until it frees, and the run ends finished rather than cleared", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const member = join(f.home, "member");
    psShim(f, `if [ "$1" = -ax ] && grep -q '"code":7' '${stateFile}' && "$real" -o args= -p "$PPID" | grep -q -- --runner; then ${holdShell(join(store, "lock"))}; fi`);
    const leader = `
      const { spawn } = require("node:child_process");
      const fs = require("node:fs");
      const member = process.argv[1];
      spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); require('node:fs').writeFileSync(process.argv[1], ''); setTimeout(() => {}, 600000);", member], { stdio: "ignore" }).unref();
      const wait = setInterval(() => {
        if (!fs.existsSync(member)) return;
        clearInterval(wait);
        process.exitCode = 7;
      }, 10);
      setTimeout(() => clearInterval(wait), 600000).unref();
    `;
    const handle = controlled(f, helper, ["run", "--label", "held final", "--receipt", f.receipt, "--", process.execPath, "-e", leader, member]);
    let held = false;
    let group = 0;
    try {
      await until(() => existsSync(stateFile) && read(stateFile).active[0]?.result?.code === 7);
      const { id, commandPid } = read(stateFile).active[0];
      group = commandPid;
      await holdStateLock(f);
      held = true;
      await until(() => readdirSync(store).some(name => name.startsWith(`lock.new-${handle.child.pid}-`)));
      await delay(5000);
      assert.equal(read(f.receipt).complete, false);
      assert.deepEqual(read(stateFile).active.map(run => run.id), [id]);
      releaseStateLock(join(store, "lock"));
      held = false;
      assert.deepEqual(await handle.done, { code: 7, signal: null });
      const receipt = read(f.receipt);
      assert.deepEqual([receipt.complete, receipt.launch, receipt.code, receipt.signal], [true, "started", 7, null]);
      const state = read(stateFile);
      const ended = state.terminal.find(run => run.id === id);
      assert.deepEqual([state.active.length, ended?.clearedAt, ended?.result], [0, null, { launch: "started", code: 7, signal: null, reason: null }]);
      assert.notEqual(ended.finishedAt, null);
      assert.deepEqual(await groupSurvivors(group), []);
    } finally {
      if (held) releaseStateLock(join(store, "lock"));
      handle.child.kill("SIGKILL");
      await handle.done;
      if (group) killIfAlive(-group);
    }
  });

  test("a state lock stays busy while its live owner's start is unreadable, unparseable or near the lock time, and a dead owner's lock is reclaimed", bounded, async t => {
    const spawned = Date.now();
    const holder = spawnLiveChild(t);
    const plant = (pid: number, at: string, fakePs?: string) => {
      const f = fixture(t);
      const lock = join(f.home, ".local/state/agents-kit/heavy-runs/lock");
      mkdirSync(lock, { recursive: true });
      const owner = JSON.stringify({ pid, at, token: "planted" });
      writeFileSync(join(lock, "owner.json"), owner);
      if (fakePs !== undefined) {
        mkdirSync(join(f.home, "bin"));
        writeFileSync(join(f.home, "bin/ps"), `#!/bin/sh\n${fakePs}\n`, { mode: 0o755 });
        f.options.env.PATH = `${join(f.home, "bin")}:${process.env.PATH}`;
      }
      return { f, lock, owner };
    };
    const hourAgo = new Date(Date.now() - 3600000).toISOString();
    const hungPs = "[ -e hung ] && exit 1; : >hung; exec sleep 300";
    const unreadable = [plant(holder.pid!, hourAgo, "exit 1"), plant(holder.pid!, hourAgo, "echo unreadable"), plant(holder.pid!, hourAgo, hungPs)];
    const ambiguous = [plant(holder.pid!, "not-a-time"), plant(holder.pid!, new Date(spawned - 2000).toISOString()), plant(holder.pid!, hourAgo, hungPs)];
    const [statuses, runs] = await Promise.all([
      Promise.all(unreadable.map(({ f }) => start(f, helper, ["status"]))),
      Promise.all(ambiguous.map(({ f }) => start(f, helper, ["run", "--label", "unit", "--receipt", f.receipt, "--", process.execPath, "-e", append, f.marker]))),
    ]);
    const busy = new RegExp(`heavy-run queue is busy: .* held by pid ${holder.pid}`);
    for (const [index, result] of statuses.entries()) {
      assert.equal(result.code, 2, result.stderr);
      assert.match(result.stderr, busy);
      assert.equal(readFileSync(join(unreadable[index].lock, "owner.json"), "utf8"), unreadable[index].owner);
    }
    for (const [index, result] of runs.entries()) {
      const { f, lock, owner } = ambiguous[index];
      assert.equal(result.code, 125, result.stderr);
      assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch], [true, "not-started"]);
      assert.match(read(f.receipt).reason, busy);
      assert.equal(existsSync(f.marker), false);
      assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), owner);
    }
    const dead = plant((await deadPid()), hourAgo);
    const reclaimed = await dead.f.run(process.execPath, "-e", append, dead.f.marker);
    assert.equal(reclaimed.status, 0, reclaimed.stderr.toString());
    assert.equal(readFileSync(dead.f.marker, "utf8"), "x");
    assert.equal(existsSync(dead.lock), false);
  });

  test("an ownerless state lock stays busy until it has been unchanged for ten seconds, then is reclaimed", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const dead = await deadPid();
    const minuteAgo = new Date(Date.now() - 60000);
    mkdirSync(lock, { recursive: true });
    const claim = join(lock, `claim-${dead}-interrupted.json`);
    writeFileSync(claim, JSON.stringify({ pid: dead, at: minuteAgo.toISOString(), token: "dead" }));
    const busy = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(busy.status, 125, busy.stderr.toString());
    assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch], [true, "not-started"]);
    assert.match(read(f.receipt).reason, /heavy-run queue is busy: .* no readable owner record/);
    assert.equal(existsSync(f.marker), false);
    assert.equal(existsSync(claim), true);
    utimesSync(lock, minuteAgo, minuteAgo);
    rmSync(f.receipt);
    const reclaimed = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(reclaimed.status, 0, reclaimed.stderr.toString());
    assert.equal(readFileSync(f.marker, "utf8"), "x");
    assert.equal(existsSync(lock), false);
    mkdirSync(lock);
    writeFileSync(join(lock, "owner.json"), "");
    utimesSync(lock, minuteAgo, minuteAgo);
    rmSync(f.receipt);
    const unreadable = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(unreadable.status, 0, unreadable.stderr.toString());
    assert.equal(readFileSync(f.marker, "utf8"), "xx");
    assert.equal(existsSync(lock), false);
    mkdirSync(lock);
    writeFileSync(join(lock, "owner.json"), "{\"pid\":");
    rmSync(f.receipt);
    const fresh = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(fresh.status, 125, fresh.stderr.toString());
    assert.match(read(f.receipt).reason, /heavy-run queue is busy: .* no readable owner record/);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), "{\"pid\":");
    utimesSync(lock, minuteAgo, minuteAgo);
    rmSync(f.receipt);
    const malformed = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(malformed.status, 0, malformed.stderr.toString());
    assert.equal(readFileSync(f.marker, "utf8"), "xxx");
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);
  });

  test("an ownerless state lock whose claimer pid now names a later-started process is reclaimed, while an unreadable or near-lock-time claimer keeps it busy", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const reused = spawnLiveChild(t);
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - 3600000);
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, `claim-${reused.pid}-reused.json`), JSON.stringify({ pid: dead, at: hourAgo.toISOString(), token: "dead" }));
    utimesSync(lock, hourAgo, hourAgo);
    const reclaimed = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(reclaimed.status, 0, reclaimed.stderr.toString());
    assert.equal(readFileSync(f.marker, "utf8"), "x");
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);
    assert.equal(await live(reused.pid!), true);

    const withinSlackStart = Math.floor((hourAgo.getTime() + 2000) / 1000);
    const variants = [
      { name: "ps-failed", fakePs: "exit 1" },
      { name: "ps-unreadable", fakePs: "echo unreadable" },
      { name: "near-lock-time", fakePs: `e=$(( $(date +%s) - ${withinSlackStart} )); printf '%02d:%02d:%02d\\n' $((e/3600)) $((e%3600/60)) $((e%60))` },
    ];
    const planted = variants.map(({ fakePs }) => {
      const v = fixture(t);
      const vLock = join(v.home, ".local/state/agents-kit/heavy-runs/lock");
      mkdirSync(vLock, { recursive: true });
      const claim = join(vLock, `claim-${reused.pid}-ambiguous.json`);
      writeFileSync(claim, JSON.stringify({ pid: dead, at: hourAgo.toISOString(), token: "dead" }));
      utimesSync(vLock, hourAgo, hourAgo);
      mkdirSync(join(v.home, "bin"));
      writeFileSync(join(v.home, "bin/ps"), `#!/bin/sh\n${fakePs}\n`, { mode: 0o755 });
      v.options.env.PATH = `${join(v.home, "bin")}:${process.env.PATH}`;
      return { f: v, claim };
    });
    const results = await Promise.all(planted.map(({ f: v }) => start(v, helper, ["status"])));
    for (const [index, result] of results.entries()) {
      assert.equal(result.code, 2, `${variants[index].name}: ${result.stderr}`);
      assert.match(result.stderr, /heavy-run queue is busy: .* no readable owner record/);
      assert.equal(existsSync(planted[index].claim), true);
    }
  });

  test("an ownerless state lock whose dead claimer's claim holds a live owner's record keeps it while recently changed, and never puts it back over an unreadable owner.json", bounded, async t => {
    const f = fixture(t);
    const lock = join(f.home, ".local/state/agents-kit/heavy-runs/lock");
    const holder = spawnLiveChild(t);
    const dead = await deadPid();
    const name = `claim-${dead}-interrupted.json`;
    const owner = JSON.stringify({ pid: holder.pid, at: new Date().toISOString(), token: "live" });
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, name), owner);
    const fresh = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(fresh.status, 125, fresh.stderr.toString());
    assert.match(read(f.receipt).reason, /heavy-run queue is busy: .* no readable owner record/);
    assert.deepEqual(readdirSync(lock), [name]);
    assert.equal(readFileSync(join(lock, name), "utf8"), owner);
    writeFileSync(join(lock, "owner.json"), "");
    const hourAgo = new Date(Date.now() - 3600000);
    utimesSync(lock, hourAgo, hourAgo);
    rmSync(f.receipt);
    const occupied = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(occupied.status, 125, occupied.stderr.toString());
    assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch], [true, "not-started"]);
    assert.match(read(f.receipt).reason, /heavy-run queue is busy: .* no readable owner record/);
    assert.equal(existsSync(f.marker), false);
    assert.deepEqual(readdirSync(lock), [name, "owner.json"]);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), "");
    assert.equal(readFileSync(join(lock, name), "utf8"), owner);
  });

  test("escalation after each cancellation signal empties only the command's group", { ...bounded, concurrency: true }, async t => {
    const escalate = async (handle: ReturnType<typeof controlled>, signal: NodeJS.Signals) => {
      const sent = performance.now();
      handle.child.kill(signal);
      assert.deepEqual(await handle.done, { code: 137, signal: null });
      const elapsed = performance.now() - sent;
      assert.ok(elapsed >= 2900, "escalated after " + elapsed + " ms");
    };
    const killed = (receipt: string, signal: NodeJS.Signals) => {
      const record = read(receipt);
      assert.deepEqual([record.complete, record.launch, record.code, record.signal, record.cancellation], [true, "started", null, "SIGKILL", signal]);
      return record;
    };
    await Promise.all([
      t.test("SIGINT escalation leaves a concurrently wrapped command running", async t => {
        const f = fixture(t);
        const statePath = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
        const release = join(f.home, "release");
        const member = join(f.home, "member");
        const treeReceipt = join(f.home, "tree.json");
        const peer = controlled(f, helper, ["run", "--label", "peer", "--receipt", f.receipt, "--", process.execPath, "-e", releasedPeer, release, f.marker]);
        try {
          await until(() => existsSync(statePath) && !!read(statePath).lastStart);
          const tree = controlled(f, queueFixture, ["overlap", "tree", treeReceipt, process.execPath, "-e", ignoringLeader, treeFixture, member]);
          try {
            await until(() => existsSync(member) && !!read(statePath).active.find(run => run.label === "tree")?.startedAt);
            const group = read(statePath).active.find(run => run.label === "tree").command.group;
            await escalate(tree, "SIGINT");
            assert.deepEqual(await groupSurvivors(group), []);
            killed(treeReceipt, "SIGINT");
            const remaining = read(statePath).active;
            assert.deepEqual(remaining.map(run => run.label), ["peer"]);
            assert.equal(await live(remaining[0].commandPid), true);
          } finally {
            tree.child.kill("SIGTERM");
            await tree.done;
          }
        } finally {
          writeFileSync(release, "");
          assert.deepEqual(await peer.done, { code: 0, signal: null });
        }
        assert.equal(readFileSync(f.marker, "utf8"), "finished");
      }),
      t.test("SIGHUP escalation repeats until a group that keeps forking is empty and status reports the kill", async t => {
        const f = fixture(t);
        const statePath = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
        const ready = join(f.home, "ready");
        const forking = "trap '' INT TERM HUP; echo ready > \"$0\"; i=0; while [ $i -lt 500 ]; do sleep 20 & sleep 0.02; i=$((i+1)); done; " + idleShell;
        const handle = controlled(f, helper, ["run", "--label", "forking", "--receipt", f.receipt, "--", "/bin/sh", "-c", forking, ready]);
        let group = 0;
        try {
          await until(() => existsSync(ready) && !!read(statePath).active[0]?.startedAt);
          group = read(statePath).active[0].command.group;
          await until(async () => (await groupSurvivors(group)).length > 20);
          await escalate(handle, "SIGHUP");
          assert.deepEqual(await groupSurvivors(group), []);
          const { id } = killed(f.receipt, "SIGHUP");
          const status = await start(f, helper, ["status"]);
          assert.equal(status.code, 0, status.stderr);
          const report = JSON.parse(status.stdout);
          assert.deepEqual(report.active, []);
          const run = report.terminal.find(entry => entry.id === id);
          assert.deepEqual([run.phase, run.launch, run.code, run.signal, run.cancellation], ["finished", "started", null, "SIGKILL", "SIGHUP"]);
          assert.ok(run.startedAt <= run.finishedAt);
        } finally {
          handle.child.kill("SIGTERM");
          await handle.done;
          if (group) killIfAlive(-group);
        }
      }),
      t.test("SIGTERM escalation leaves a descendant in its own session running", async t => {
        const f = fixture(t);
        const statePath = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
        const detached = join(f.home, "detached");
        const leader = `
          const { spawn } = require("node:child_process");
          for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => {});
          spawn(process.execPath, ["-e", "require('node:fs').writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => {}, 600000)", process.argv[1]], { detached: true, stdio: "ignore" }).unref();
          setTimeout(() => {}, 600000);
        `;
        const handle = controlled(f, helper, ["run", "--label", "session", "--receipt", f.receipt, "--", process.execPath, "-e", leader, detached]);
        let outside = 0;
        try {
          await until(() => hasPid(detached) && !!read(statePath).active[0]?.startedAt);
          outside = Number(readFileSync(detached, "utf8"));
          const group = read(statePath).active[0].command.group;
          await escalate(handle, "SIGTERM");
          assert.deepEqual(await groupSurvivors(group), []);
          killed(f.receipt, "SIGTERM");
          assert.equal(await live(outside), true);
        } finally {
          handle.child.kill("SIGTERM");
          await handle.done;
          killIfAlive(outside);
        }
      })
    ]);
  });

  test("a forwarded cancellation stays recorded when the caller dies before its final write", bounded, async t => {
    const f = fixture(t);
    const ready = join(f.home, "ready");
    const forwarded = join(f.home, "forwarded");
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const leader = `
      const fs = require("node:fs");
      const [forwarded, ready] = process.argv.slice(1);
      for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => fs.appendFileSync(forwarded, signal));
      fs.writeFileSync(ready, "ready");
      setTimeout(() => {}, 600000);
    `;
    const escalation = gateEscalation(f);
    const handle = controlled(f, helper, ["run", "--label", "orphaned cancel", "--receipt", f.receipt, "--", process.execPath, "-e", leader, forwarded, ready]);
    let group = 0;
    try {
      await until(() => existsSync(ready) && !!read(stateFile).active[0]?.startedAt);
      const { id, runner, command } = read(stateFile).active[0];
      group = command.group;
      handle.child.kill("SIGINT");
      await until(() => existsSync(forwarded));
      handle.child.kill("SIGKILL");
      assert.deepEqual(await handle.done, { code: null, signal: "SIGKILL" });
      assert.equal(read(f.receipt).complete, false);
      escalation.open();
      await until(async () => !(await live(runner.pid)));
      assert.deepEqual(await groupSurvivors(group), []);
      const status = await start(f, helper, ["status"]);
      assert.equal(status.code, 0, status.stderr);
      const report = JSON.parse(status.stdout);
      assert.deepEqual([report.active, report.clearedIds], [[], [id]]);
      const run = report.terminal.find(entry => entry.id === id);
      assert.deepEqual([run.phase, run.launch, run.signal, run.cancellation], ["cleared", "started", "SIGKILL", "SIGINT"]);
    } finally {
      handle.child.kill("SIGKILL");
      await handle.done;
      if (group) killIfAlive(-group);
    }
  });

  test("a caller whose registration's owner record stays under another name keeps waiting without busy warnings, warns once for a failure streak, and finishes once the record returns", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const go = join(f.home, "go");
    const finish = join(f.home, "finish");
    const claimed = claimedRelease(f, go, `const fs = require('node:fs'); fs.writeFileSync(process.argv[1], String(process.pid)); const t = setInterval(() => { if (fs.existsSync(${JSON.stringify(finish)})) { clearInterval(t); process.exitCode = 9; } }, 25);` + lapse);
    const waiting = async (ms: number) => assert.equal(await Promise.race([claimed.handle.done.then(() => "ended"), delay(ms, "waiting")]), "waiting");
    try {
      await until(() => claimed.commandGroup() > 0 && hasJson(claimed.pids));
      const group = claimed.commandGroup();
      const caller = claimed.handle.child.pid;
      const held = `aside-${read(claimed.pids).contender}-held.json`;
      assert.equal(read(f.receipt).complete, false);
      assert.deepEqual(readdirSync(lock), [held]);
      assert.equal(read(join(lock, held)).pid, caller);
      const status = spawn(process.execPath, [helper, "status"], { cwd: f.home, env: f.options.env, stdio: ["ignore", "ignore", "pipe"] });
      let statusStderr = "";
      status.stderr.on("data", chunk => { statusStderr += chunk; });
      const statusExit = once(status, "close");
      chmodSync(store, 0o500);
      try {
        await waiting(2000);
      } finally {
        chmodSync(store, 0o700);
      }
      writeFileSync(finish, "");
      await until(async () => (await groupSurvivors(group)).length === 0);
      assert.equal(await Promise.race([claimed.handle.done.then(() => "ended"), statusExit.then(() => "waiting")]), "waiting");
      assert.deepEqual(await statusExit, [2, null], statusStderr);
      assert.match(statusStderr, /heavy-run queue is busy: .* no readable owner record/);
      assert.equal(read(f.receipt).complete, false);
      assert.deepEqual(readdirSync(lock), [held]);
      writeFileSync(go, "");
      assert.deepEqual(await claimed.handle.done, { code: 9, signal: null });
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "started", 9, null, null]);
      const { state, cleared } = await snapshot(f);
      assert.deepEqual([cleared, state.active], [[], []]);
      assert.deepEqual(state.terminal.map(run => [run.label, run.clearedAt, run.startedAt !== null, run.result]),
        [["claimed release", null, true, { launch: "started", code: 9, signal: null, reason: null }]]);
      assert.equal(existsSync(lock), false);
      const stderr = readFileSync(claimed.stderr, "utf8");
      assert.doesNotMatch(stderr, /heavy-run queue is busy/);
      assert.equal(stderr.split("\n").filter(line => line.includes(`lock.new-${caller}-`)).length, 1, stderr);
    } finally {
      if (existsSync(store)) chmodSync(store, 0o700);
      await claimed.stop();
    }
  });

  test("a caller's group record that meets a busy lock keeps retrying after SIGINT and commits before the takeover's first listing", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const arm = join(f.home, "arm");
    const fired = join(f.home, "fired");
    psShim(f, `if [ "$1" = -ax ] && [ -e '${arm}' ] && [ "$PPID" = "$(cat '${arm}')" ]; then mv '${arm}' '${fired}'; kill -KILL "$PPID"; exit 1; fi`);
    const leader = join(f.home, "leader");
    const signals = join(f.home, "signals");
    const handle = controlled(f, heldStartFixture, [f.receipt, process.execPath, "-e", timedRecording, leader, signals]);
    const caller = handle.child.pid!;
    const staged = () => readdirSync(store).filter(name => name.startsWith(`lock.new-${caller}-`));
    let held = true;
    let runnerPid = 0;
    let leaderPid = 0;
    try {
      await until(() => hasPid(leader) && existsSync(stateFile) && !!read(stateFile).active[0]?.runner);
      leaderPid = Number(readFileSync(leader, "utf8"));
      const { id, runner } = read(stateFile).active[0];
      runnerPid = runner.pid;
      await until(() => readdirSync(store).some(name => name.startsWith(`lock.new-${runnerPid}-`)));
      process.kill(runnerPid, "SIGKILL");
      writeFileSync(arm, String(caller));
      await until(() => staged().length > 0);
      const seen = new Set(staged());
      process.kill(caller, "SIGINT");
      for (let retry = 0; retry < 2; retry++) {
        await until(() => existsSync(fired) || staged().some(name => !seen.has(name)));
        assert.equal(existsSync(fired), false);
        for (const name of staged()) seen.add(name);
      }
      releaseStateLock(lock);
      held = false;
      assert.deepEqual(await handle.done, { code: null, signal: "SIGKILL" });
      assert.equal(existsSync(fired), true);
      assert.deepEqual(read(stateFile).active.map(run => [run.id, run.commandPid, run.startedAt]), [[id, leaderPid, null]]);
    } finally {
      if (held) releaseStateLock(lock);
      handle.child.kill("SIGKILL");
      await handle.done;
      killIfAlive(runnerPid);
      if (leaderPid) killIfAlive(-leaderPid);
    }
  });

  test("status CLI filters real terminal outcomes and retains events between reads", bounded, async t => {
    const f = fixture(t);
    assert.equal((await f.run(process.execPath, "-e", "process.exitCode=3")).status, 3);
    const args = [helper, "status"];
    const snap = async (since: string) => {
      const output = await exec(process.execPath, [...args, "--since", since], f.options);
      assert.equal(output.status, 0, output.stderr.toString());
      return JSON.parse(output.stdout.toString());
    };
    const initial = await snap("2000-01-01T00:00:00Z");
    const run = initial.terminal[0];
    assert.deepEqual([run.label, run.phase, run.launch, run.code], ["unit", "finished", "started", 3]);
    assert.equal(run.cwd, realpathSync(f.home));
    assert.deepEqual(run.transitions.map(e => e.kind), ["started", "finished"]);
    assert.deepEqual(run.settings, { intervalMs: 5000, threshold: 0.8 });
    assert.ok(run.durationMs >= 0);
    assert.deepEqual((await snap(new Date(run.endedAt + 1).toISOString())).terminal, []);
  });

  test("status keeps one storeId across a queue's writes and runs, and recovery or a deleted state file starts another even when the new highestSeq reaches the old boundary", bounded, async t => {
    const { stateFile, runs, status } = storeFixture(t);
    await runs(1);
    const first = await status();
    assert.match(first.storeId, UUID);
    await runs(1);
    const kept = read(stateFile);
    assert.equal(kept.storeId, first.storeId);
    const boundary = kept.highestSeq;
    renameSync(stateFile, stateFile + ".refused");
    await runs(2);
    const recovered = await status("--after", String(boundary));
    assert.match(recovered.storeId, UUID);
    assert.notEqual(recovered.storeId, first.storeId);
    assert.deepEqual([recovered.highestSeq, recovered.historyComplete, recovered.terminal], [boundary, true, []]);
    rmSync(stateFile);
    await runs(3);
    const deleted = await status("--after", String(boundary));
    assert.match(deleted.storeId, UUID);
    assert.ok(deleted.highestSeq > boundary, String(deleted.highestSeq));
    assert.equal(new Set([first.storeId, recovered.storeId, deleted.storeId]).size, 3);
    assert.equal(read(stateFile).storeId, deleted.storeId);
  });

  test("empty queue passes cwd, arguments, output bytes and status", bounded, async t => {
    const f = fixture(t);
    f.options.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ""} --disable-warning=ExperimentalWarning`;
    const result = await f.run(process.execPath, "-e", "require('node:fs').writeFileSync('marker', process.argv[1]); process.stdout.write(Buffer.from([0,255])); process.stderr.write(Buffer.from([254,0])); process.exitCode=3", "x y;$");
    assert.equal(result.status, 3, result.stderr.toString());
    assert.deepEqual(result.stdout, Buffer.from([0, 255]));
    assert.deepEqual(result.stderr, Buffer.from([254, 0]));
    assert.equal(readFileSync(f.marker, "utf8"), "x y;$");
    assert.equal(read(f.receipt).complete, true);
  });

  test("a command returning 125 executes once and records its result", bounded, async t => {
    const f = fixture(t);
    assert.equal((await f.run(process.execPath, "-e", append + "process.exitCode = 125", f.marker)).status, 125);
    assert.equal(readFileSync(f.marker, "utf8"), "x");
    assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch, read(f.receipt).code], [true, "started", 125]);
  });

  test("unavailable queue produces independent no-launch proof", bounded, async t => {
    const f = fixture(t);
    writeFileSync(join(f.home, ".local"), "");
    assert.equal((await f.run(process.execPath, "-e", append, f.marker)).status, 125);
    assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch], [true, "not-started"]);
    assert.equal(existsSync(f.marker), false);
  });

  for (const symlink of [false, true]) {
    test("refuses an occupied receipt: " + (symlink ? "symlink" : "file"), bounded, async t => {
      const f = fixture(t);
      if (symlink) symlinkSync(join(f.home, "absent"), f.receipt);
      else writeFileSync(f.receipt, "previous");
      assert.equal((await f.run(process.execPath, "-e", append, f.marker)).status, 125);
      if (symlink) assert.equal(existsSync(join(f.home, "absent")), false);
      else assert.equal(readFileSync(f.receipt, "utf8"), "previous");
      assert.equal(existsSync(f.marker), false);
    });
  }

  const malformedLogs = {
    "a relative --log": ["--log", "step.log"],
    "a --log with no value": ["--log"],
    "a relative --log after an absolute one": ["--log", "/step.log", "--log", "step.log"]
  };
  for (const [reason, logs] of Object.entries(malformedLogs)) {
    test(`refuses ${reason} without a receipt or a launch`, bounded, async t => {
      const f = fixture(t);
      const refused = await start(f, helper, ["run", "--label", "unit", "--receipt", f.receipt, ...logs, "--", process.execPath, "-e", append, f.marker]);
      assert.deepEqual([refused.code, existsSync(f.receipt), existsSync(f.marker), existsSync(join(f.home, ".local"))], [125, false, false, false]);
      assert.match(refused.stderr, /expected run .* --receipt <absolute-path> \[--log <absolute-path>\]\.\.\. -- <command>/);
    });
  }

  for (const { target, folder, reason } of [
    { target: "missing executable", folder: dirname(helper), reason: /ENOENT/ },
    { target: "path below a regular file, on which spawn throws,", folder: helper, reason: /ENOTDIR/ }
  ]) {
    test(target + " returns definitive no-launch proof", bounded, async t => {
      const f = fixture(t);
      assert.equal((await f.run(join(folder, "absent"))).status, 125);
      assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch], [true, "not-started"]);
      assert.match(read(f.receipt).reason, reason);
      const state = read(join(f.home, ".local/state/agents-kit/heavy-runs/state.json"));
      assert.deepEqual([state.active.length, state.terminal[0]?.commandPid, state.terminal[0]?.startedAt], [0, null, null]);
    });
  }

  test("non-executable target returns definitive no-launch proof without started state", bounded, async t => {
    const f = fixture(t);
    const target = join(f.home, "non-exec");
    writeFileSync(target, "#!/bin/sh\nexit 0\n", { mode: 0o600 });
    assert.equal((await f.run(target)).status, 125);
    assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch], [true, "not-started"]);
    assert.match(read(f.receipt).reason, /EACCES/);
    const state = read(join(f.home, ".local/state/agents-kit/heavy-runs/state.json"));
    assert.deepEqual([state.active.length, state.terminal[0]?.commandPid, state.terminal[0]?.startedAt, state.terminal[0]?.command], [0, null, null, null]);
  });

  for (const stage of ["ready", "registered", "permitted"]) {
    test("caller killed at " + stage + " boundary", bounded, async t => {
      const f = fixture(t);
      const runnerFile = join(f.home, "runner");
      const result = await exec(process.execPath, [barrier, stage, f.receipt, f.marker, runnerFile], f.options);
      assert.equal(result.signal, "SIGKILL", result.stderr.toString());
      const pid = Number(readFileSync(runnerFile, "utf8"));
      const state = read(join(f.home, ".local/state/agents-kit/heavy-runs/state.json"));
      const recorded = [...state.active, ...state.terminal][0].runner;
      if (stage === "ready") assert.equal(recorded, null);
      else assert.deepEqual([recorded.pid, recorded.group], [pid, pid]);
      if (stage === "permitted" && existsSync(f.marker)) {
        const [command, group] = readFileSync(f.marker, "utf8").split(" ").map(Number);
        assert.deepEqual([group, group === recorded.group], [command, false]);
      } else assert.equal(existsSync(f.marker), false);
      assert.equal(read(f.receipt).complete, false);
    });
  }

  test("CPU windows reject invalid readings, counter resets and discontinuities", () => {
    const sample = (mono: number, idle: number, user: number) => ({
      time: { mono, wall: mono + 100 }, cores: [{ model: "cpu", times: { idle, user, nice: 0, sys: 0, irq: 0 } }]
    });
    const first = sample(0, 100, 100);
    const after = sample(5000, 120, 180);
    assert.equal(measure(first, after).utilization, 0.8);
    for (const invalid of [sample(4999, 110, 110), sample(10001, 110, 110), sample(5000, 100, 100),
      sample(5000, 90, 180), sample(5000, NaN, 180), { ...after, cores: null },
      { ...after, cores: [] }, { ...after, cores: [{ ...after.cores[0], model: "other" }] },
      { ...after, time: { mono: 5000, wall: 1 } }]) {
      assert.equal(typeof measure(first, invalid), "string");
    }
  });

  test("additional admission requires two fresh low windows that began at or after the confirmed start", () => {
    const time = (mono: number) => ({ wall: mono, mono });
    const w = (start: number, utilization = 0.79) => ({ from: time(start), to: time(start + 5000), utilization });
    const both = [w(0), w(5000)];
    assert.equal(qualifies(both, time(0), time(10000)), true);
    assert.equal(qualifies(both, time(0), time(9999)), false);
    assert.equal(qualifies(both, time(1), time(10001)), false);
    assert.equal(qualifies([w(0, 0.8), w(5000)], time(0), time(10000)), false);
    assert.equal(qualifies([w(5000)], time(0), time(10000)), false);
    assert.equal(qualifies(both, time(0), time(15001)), false);
    assert.equal(qualifies(both, null, time(10000)), false);
    assert.equal(qualifies(both, time(0), { wall: 70000, mono: 10000 }), false);
  });

  test("failure before atomic replacement preserves the committed queue", bounded, t => {
    const f = fixture(t);
    const before = { active: [{ ordinal: 2 }, { ordinal: 3 }] };
    writeFileSync(f.marker, JSON.stringify(before));
    assert.throws(() => replaceJson(f.marker, { active: [] }, () => { throw new Error("interrupted"); }), /interrupted/);
    assert.deepEqual(read(f.marker), before);
  });

  for (const mode of ["overlap", "fifo"]) {
    test("real admission: " + mode, bounded, async t => {
      const f = fixture(t);
      const statePath = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
      const state = () => read(statePath);
      const release = join(f.home, "release");
      const command = "const fs=require('node:fs');console.log('first');const t=setInterval(()=>{if(fs.existsSync(process.argv[1]))clearInterval(t)},25)" + lapse;
      const first = start(f, helper, ["run", "--label", "first", "--receipt", f.receipt, "--", process.execPath, "-e", command, release]);
      const waiting = [];
      try {
        await until(() => existsSync(statePath) && !!state().lastStart);
        for (const label of mode === "fifo" ? ["a", "b", "c"] : ["a"]) {
          waiting.push(start(f, queueFixture, [mode, label, join(f.home, label + ".json"), process.execPath, "-e",
            "require('node:fs').appendFileSync(process.argv[1],process.argv[2]);console.log(process.argv[2])", f.marker, label]));
          if (mode === "fifo") await until(() => state().active.some(run => run.label === label && run.waitingAt !== null));
        }
        if (mode === "fifo") {
          assert.equal(existsSync(f.marker), false);
          const queued = state().active.slice(1);
          assert.deepEqual(queued.map(run => run.ordinal), [2, 3, 4]);
          assert.equal(new Set(queued.map(run => run.arrivedAt)).size, 1);
          writeFileSync(release, "");
        }
        const completions = await Promise.all(waiting);
        for (const result of completions) {
          assert.equal(result.code, 0, result.stderr);
          assert.match(result.stderr, /heavy-run waiting/);
        }
        assert.equal(readFileSync(f.marker, "utf8"), mode === "fifo" ? "abc" : "a");
        if (mode === "overlap") {
          const snapshot = state();
          assert.equal(snapshot.active[0].label, "first");
          const second = snapshot.terminal.find(r => r.label === "a");
          const firstStart = snapshot.active[0].startedAt;
          assert.equal(second.reservedAt - firstStart, 20000);
          assert.deepEqual(second.admission.map(w => w.utilization), [0, 0]);
        }
      } finally {
        writeFileSync(release, "");
        await Promise.all(waiting);
        const result = await first;
        assert.equal(result.code, 0, result.stderr);
        assert.equal(result.stdout, "first\n");
      }
    });
  }

  test("two simultaneous callers share one empty-queue floor", bounded, async t => {
    const f = fixture(t);
    const statePath = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const release = join(f.home, "release");
    const command = "const fs=require('node:fs');fs.appendFileSync(process.argv[1],'x');const t=setInterval(()=>{if(fs.existsSync(process.argv[2]))clearInterval(t)},25)" + lapse;
    const calls = ["one", "two"].map(label => start(f, queueFixture, ["race", label, join(f.home, label), process.execPath, "-e", command, f.marker, release]));
    try {
      await until(() => existsSync(f.marker) && readFileSync(f.marker, "utf8").length > 0 && read(statePath).active.length === 2);
      const reservations = read(statePath).active;
      assert.equal(reservations.filter(run => run.admission === "floor").length, 1);
      assert.equal(reservations.filter(run => run.waitingAt !== null).length, 1);
      assert.equal(readFileSync(f.marker, "utf8"), "x");
    } finally {
      writeFileSync(release, "");
      for (const result of await Promise.all(calls)) assert.equal(result.code, 0, result.stderr);
    }
    assert.equal(readFileSync(f.marker, "utf8"), "xx");
  });

  test("a waiter discards windows measured before another reservation", bounded, async t => {
    const f = fixture(t);
    const statePath = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const release = join(f.home, "release");
    const held = join(f.home, "held.json");
    const command = "const fs=require('node:fs');const t=setInterval(()=>{if(fs.existsSync(process.argv[1]))clearInterval(t)},25)" + lapse;
    const blocker = controlled(f, helper, ["run", "--label", "blocker", "--receipt", f.receipt, "--", process.execPath, "-e", command, release]);
    try {
      await until(() => existsSync(statePath) && !!read(statePath).lastStart);
      const result = await start(f, heldReservationFixture, [held]);
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(JSON.parse(result.stdout), [125, 0, 0]);
    } finally {
      writeFileSync(release, "");
      assert.deepEqual(await blocker.done, { code: 0, signal: null });
    }
    const state = read(statePath);
    const runs = Object.fromEntries([...state.active, ...state.terminal].map(run => [run.label, run]));
    const since = (wall: number) => wall - runs.blocker.startedAt;
    assert.deepEqual([runs.withdrawn.result.launch, runs.withdrawn.startedAt, since(runs.withdrawn.reservedAt)], ["not-started", null, 10000]);
    assert.deepEqual(runs.held.admission.map(window => since(window.from.wall)), [10000, 15000]);
    const holding = Object.fromEntries(read(held).active.map(run => [run.label, run]));
    assert.deepEqual([holding.held.reservedAt !== null, holding.held.startedAt], [true, null]);
    assert.deepEqual([holding.waiter.waitingAt !== null, holding.waiter.reservedAt], [true, null]);
    const started = (run: { transitions: { kind: string; seq: number }[] }) => run.transitions.find(event => event.kind === "started")!.seq;
    assert.ok(started(runs.waiter) > started(runs.held));
    assert.deepEqual(runs.waiter.admission.map(window => window.utilization), [0, 0]);
  });

  test("four simultaneous arrivals never hold more than two reservations, and each waiter takes a freed place at its next check", bounded, async t => {
    const f = fixture(t);
    const command = "const fs=require('node:fs');const t=setInterval(()=>{if(fs.existsSync(process.argv[1]))clearInterval(t)},25)" + lapse;
    const result = await start(f, reservationCapFixture, ["simultaneous", process.execPath, "-e", command]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      peak: 2,
      full: [[1, "running"], [2, "running"], [3, "waiting"], [4, "waiting"]],
      third: "admitted",
      refilled: [[2, "running"], [3, "running"], [4, "waiting"]],
      fourth: "admitted",
      codes: [0, 0, 0, 0]
    });
    const { active, terminal } = read(join(f.home, ".local/state/agents-kit/heavy-runs/state.json"));
    assert.deepEqual(active, []);
    const admissions = Object.fromEntries(terminal.map(run => [run.ordinal, Array.isArray(run.admission) ? run.admission.map(window => window.utilization) : run.admission]));
    assert.deepEqual(admissions, { 1: "floor", 2: [0, 0], 3: [0, 0], 4: "floor" });
  });

  test("a waiter behind three stored reservations stays queued until only one is left, counting a surviving command group, and a later one until that waiter's start is confirmed", bounded, async t => {
    const f = fixture(t);
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const wall = Date.now();
    const state = { ...emptyState(), nextOrdinal: 4, highestSeq: 3, lastStart: { wall, mono: 2000 }, lastReservation: { id: "run-3", at: wall } };
    const survivor = spawn(process.execPath, ["-e", "process.stdin.resume()"], { detached: true, stdio: ["pipe", "ignore", "ignore"] });
    t.after(() => survivor.kill("SIGKILL"));
    for (const ordinal of [1, 2, 3]) {
      const reserved = { ...retainedRun(ordinal, wall), transitions: [{ kind: "started", seq: ordinal, at: wall }] };
      state.active.push(ordinal === 3 ? { ...reserved, runner: reserved.caller, commandPid: survivor.pid, command: await identify(survivor.pid!) }
        : { ...reserved, finishedAt: null, durationMs: null, result: null });
    }
    mkdirSync(dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify(state));
    const result = await start(f, reservationCapFixture, ["stored", process.execPath, "-e", ""]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      three: [[1, "running"], [2, "running"], [3, "cleanup"], [4, "waiting"]],
      two: [[2, "running"], [3, "cleanup"], [4, "waiting"]],
      waiter: "admitted",
      unstarted: [[4, "starting"], [5, "waiting"]],
      codes: [0, 0]
    });
  });

  test("a waiter checks window freshness after its process listing: a stepped clock jumps six seconds during the listing", bounded, async t => {
    const f = fixture(t);
    const statePath = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const release = join(f.home, "release");
    const armed = join(f.home, "armed");
    const stalled = join(f.home, "stalled");
    const waiter = join(f.home, "waiter.mjs");
    psShim(f, `if [ "$1" = -ax ] && [ -e '${armed}' ]; then mv '${armed}' '${stalled}'; fi`);
    writeFileSync(waiter, `import { existsSync, readFileSync, writeFileSync } from "node:fs";
  import { setTimeout as delay } from "node:timers/promises";
  import { run } from ${JSON.stringify(pathToFileURL(helper).href)};
  const [state, armed, stalled, receipt] = process.argv.slice(2);
  const base = JSON.parse(readFileSync(state, "utf8")).lastStart;
  let tick = 0;
  const at = origin => origin + 5000 * tick + (existsSync(stalled) ? 6000 : 0);
  process.exitCode = await run({ label: "waiter", receipt, argv: [process.execPath, "-e", ""] }, { timing: {
    now: () => ({ wall: at(base.wall), mono: at(base.mono) }),
    counters: () => [{ model: "fixture", times: { user: 0, idle: 100 * tick, nice: 0, sys: 0, irq: 0 } }],
    wait: async () => {
      await delay(25);
      if (++tick === 2) writeFileSync(armed, "");
      if (tick > 5) throw new Error("missed the first reservation after the stalled listing");
    }
  } });
  `);
    const command = "const fs=require('node:fs');const t=setInterval(()=>{if(fs.existsSync(process.argv[1]))clearInterval(t)},25)" + lapse;
    const blocker = controlled(f, helper, ["run", "--label", "blocker", "--receipt", f.receipt, "--", process.execPath, "-e", command, release]);
    try {
      await until(() => existsSync(statePath) && !!read(statePath).lastStart);
      const result = await start(f, waiter, [statePath, armed, stalled, join(f.home, "waiter.json")]);
      assert.equal(result.code, 0, result.stderr);
    } finally {
      writeFileSync(release, "");
      assert.deepEqual(await blocker.done, { code: 0, signal: null });
    }
    const state = read(statePath);
    const runs = Object.fromEntries([...state.active, ...state.terminal].map(run => [run.label, run]));
    const since = (wall: number) => wall - runs.blocker.startedAt;
    assert.deepEqual([since(runs.waiter.reservedAt), ...runs.waiter.admission.map(window => since(window.from.wall))], [31000, 21000, 26000]);
  });

  test("pre-permission cancellation collects the inert runner without launching", bounded, async t => {
    const f = fixture(t);
    const ready = join(f.home, "registered");
    const handle = controlled(f, cancelFixture, [f.receipt, ready, f.marker]);
    try {
      await until(() => existsSync(ready));
    } catch (error) {
      handle.child.kill("SIGKILL");
      throw error;
    }
    handle.child.kill("SIGTERM");
    assert.equal((await handle.done).code, 143);
    assert.equal(existsSync(f.marker), false);
    assert.deepEqual([read(f.receipt).launch, read(f.receipt).signal, read(f.receipt).cancellation], ["not-started", null, "SIGTERM"]);
    assert.equal(read(join(f.home, ".local/state/agents-kit/heavy-runs/state.json")).active.length, 0);
  });

  test("canceling a waiter leaves a running invocation active", bounded, async t => {
    const f = fixture(t);
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const blocker = controlled(f, helper, ["run", "--label", "blocker", "--receipt", f.receipt, "--", process.execPath, "-e", "setTimeout(()=>{},600000)"]);
    try {
      await until(() => existsSync(stateFile) && !!read(stateFile).lastStart);
      for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"] as const) {
        const receipt = join(f.home, signal + ".json");
        const waiter = controlled(f, helper, ["run", "--label", "waiter", "--receipt", receipt, "--", process.execPath, "-e", append, f.marker]);
        await until(() => read(stateFile).active.some(r => r.waitingAt !== null));
        waiter.child.kill(signal);
        assert.equal((await waiter.done).code, 128 + constants.signals[signal]);
        assert.deepEqual([read(receipt).launch, read(receipt).cancellation], ["not-started", signal]);
        assert.equal(existsSync(f.marker), false);
        assert.deepEqual(read(stateFile).active.map(r => r.label), ["blocker"]);
        assert.equal(await live(read(stateFile).active[0].commandPid), true);
      }
    } finally {
      blocker.child.kill("SIGTERM");
      await blocker.done;
    }
  });

  const spawned = (detached: boolean) => [process.execPath, "-e", `require('node:child_process').spawn(process.argv[1],process.argv.slice(2),{stdio:'inherit',detached:${detached}}).once('exit',code=>{process.exitCode=code})`];
  const orphaned = ["/bin/sh", "-c", '( ("$@"; echo $? >status) & ); i=0; until [ -s status ]; do [ $i -lt 6000 ] || exit 1; sleep 0.1; i=$((i+1)); done; exit "$(cat status)"', "sh"];
  const unlisted = "--import=data:text/javascript," + encodeURIComponent(`
    import children from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    const { spawnSync } = children;
    children.spawnSync = (file, ...rest) => file === "/bin/ps" ? { status: 1, stdout: "" } : spawnSync(file, ...rest);
    syncBuiltinESMExports();
  `);
  for (const { way, nest, nodeOptions, stalled } of [
    { way: "in its process group", nest: spawned(false) },
    { way: "in a session of its own", nest: spawned(true) },
    { way: "from a subshell that has exited in a session of its own", nest: [...spawned(true), ...orphaned] },
    { way: "before that command is recorded", nest: ["/bin/sh", "-c", '"$@"; code=$?; : >refused; exit $code', "sh"], stalled: true },
    { way: "while its caller listing fails", nest: spawned(false), nodeOptions: unlisted }
  ]) {
    test("a run started inside a queued command is refused before it joins the queue: " + way, bounded, async t => {
      const f = fixture(t);
      if (nodeOptions) f.options.env.NODE_OPTIONS = nodeOptions;
      if (stalled) psShim(f, `if [ "$4" = pgid=,lstart= ] && "$real" -o args= -p "$PPID" | grep -q -- --runner; then ${holdShell(join(f.home, "refused"))}; fi`);
      const receipt = join(f.home, "inner.json");
      const result = await f.run(...nest, process.execPath, helper, "run", "--label", "inner", "--receipt", receipt, "--", process.execPath, "-e", append, f.marker);
      const { active, terminal } = read(join(f.home, ".local/state/agents-kit/heavy-runs/state.json"));
      assert.deepEqual([active, terminal.map(run => [run.label, run.result.code])], [[], [["unit", 125]]]);
      const { id, ...proof } = read(receipt);
      const reason = `Error: started inside queued run "unit" (${terminal[0].id}), which keeps its place until its command exits`;
      assert.deepEqual(proof, { complete: true, launch: "not-started", code: null, signal: null, reason, cancellation: null });
      assert.deepEqual([result.status, existsSync(f.marker)], [125, false]);
      assert.ok(result.stderr.toString().endsWith(reason + "\n"), result.stderr.toString());
      assert.doesNotMatch(result.stderr.toString(), /heavy-run waiting/);
    });
  }

  test("a run started inside a queued command whose caller and runner died is refused before it joins the queue", bounded, async t => {
    const f = fixture(t);
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const receipt = join(f.home, "inner.json");
    const go = join(f.home, "go");
    const code = join(f.home, "code");
    const outer = controlled(f, helper, ["run", "--label", "unit", "--receipt", f.receipt, "--", "/bin/sh", "-c", `${holdShell(go)}; "$@"; echo $? >code`, "sh",
      process.execPath, helper, "run", "--label", "inner", "--receipt", receipt, "--", process.execPath, "-e", append, f.marker]);
    let run: ReturnType<typeof read>;
    try {
      await until(() => {
        run = hasJson(stateFile) && read(stateFile).active[0];
        return !!run?.command;
      });
      outer.child.kill("SIGKILL");
      await outer.done;
      killIfAlive(run.runner.pid);
      await until(async () => !await live(run.runner.pid));
      writeFileSync(go, "");
      await until(() => hasPid(code));
      const { active, terminal } = read(stateFile);
      assert.deepEqual([read(code), active.map(run => run.id), terminal, existsSync(f.marker)], [125, [run.id], [], false]);
      const { id, ...proof } = read(receipt);
      const reason = `Error: started inside queued run "unit" (${run.id}), which keeps its place until its command exits`;
      assert.deepEqual(proof, { complete: true, launch: "not-started", code: null, signal: null, reason, cancellation: null });
    } finally {
      outer.child.kill("SIGKILL");
      if (run?.commandPid) killIfAlive(-run.commandPid);
    }
  });

  test("a run that cannot list processes beside an active run is refused with that reason before it joins the queue", bounded, async t => {
    const f = fixture(t);
    const receipt = join(f.home, "inner.json");
    psShim(f, `if [ "$1" = -ax ] && [ -e "$HOME/failing" ]; then ${failingListing}; fi`);
    const result = await f.run("/bin/sh", "-c", ': >failing; "$@"; code=$?; rm failing; exit $code', "sh", process.execPath, helper, "run", "--label", "inner", "--receipt", receipt, "--", process.execPath, "-e", append, f.marker);
    const { active, terminal } = read(join(f.home, ".local/state/agents-kit/heavy-runs/state.json"));
    assert.deepEqual([result.status, active, terminal.map(run => run.label), existsSync(f.marker)], [125, [], ["unit"], false], result.stderr.toString());
    assert.deepEqual([read(receipt).launch, read(receipt).reason], ["not-started", "Error: cannot inspect process groups: injected failure\n"]);
  });

  test("a run whose ancestor reuses the PID of a stored runner, and whose group reuses that of its command, joins the queue", bounded, async t => {
    const f = fixture(t);
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const wall = Date.now();
    const go = join(f.home, "go");
    const waiter = spawn("/bin/sh", ["-c", `${holdShell(go)}; exec "$@"`, "sh", process.execPath, helper, "run", "--label", "unit", "--receipt", f.receipt, "--", process.execPath, "-e", append, f.marker],
      { cwd: f.home, env: f.options.env, stdio: "ignore", detached: true });
    const closed = once(waiter, "close");
    const reused = (pid: number) => ({ pid, group: pid, start: "Thu Jan  1 00:00:00 1970" });
    const holder = { ...retainedRun(1, wall), transitions: [{ kind: "started", seq: 1, at: wall }], finishedAt: null, durationMs: null, result: null,
      caller: await identify(process.pid), runner: reused(process.pid), commandPid: waiter.pid, command: reused(waiter.pid!) };
    mkdirSync(dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify({ ...emptyState(), nextOrdinal: 2, highestSeq: 1, lastStart: { wall, mono: 2000 }, lastReservation: { id: holder.id, at: wall }, active: [holder] }));
    writeFileSync(go, "");
    try {
      await until(() => (hasJson(f.receipt) && read(f.receipt).complete) || read(stateFile).active.some(run => run.label === "unit" && run.waitingAt !== null));
      assert.equal(read(f.receipt).complete, false);
    } finally {
      waiter.kill("SIGTERM");
      await closed;
    }
  });

  test("a run cancelled while a held state lock keeps it out of the queue reports the signal, not a busy lock", bounded, async t => {
    const f = fixture(t);
    const sent = join(f.home, "sent");
    mkdirSync(join(f.home, ".local/state/agents-kit/heavy-runs"), { recursive: true });
    await holdStateLock(f);
    psShim(f, `if [ "$4" = etime= ] && [ ! -e '${sent}' ]; then : > '${sent}'; kill -TERM "$PPID"; fi`);
    const canceled = await start(f, helper, ["run", "--label", "early", "--receipt", f.receipt, "--", process.execPath, "-e", append, f.marker]);
    assert.equal(canceled.code, 143, canceled.stderr);
    assert.doesNotMatch(canceled.stderr, /queue is busy/);
    const { id, ...receipt } = read(f.receipt);
    assert.deepEqual(receipt, { complete: true, launch: "not-started", code: null, signal: null, reason: "SIGTERM", cancellation: "SIGTERM" });
    assert.equal(existsSync(f.marker), false);
  });

  test("queued waiters outlast a held state lock, then run once or honor cancellation", bounded, async t => {
    const f = fixture(t);
    const stalled = { ...f, options: { ...f.options, env: { ...f.options.env } } };
    const armed = join(f.home, "armed");
    const inspecting = join(f.home, "inspecting");
    const answer = join(f.home, "answer");
    const listed = join(f.home, "listed");
    psShim(stalled, `if [ "$1" = -ax ]; then printf x >> '${listed}'; fi; if [ "$4" = etime= ] && [ -e '${armed}' ]; then : > '${inspecting}'; ${holdShell(answer)}; fi`);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const release = join(f.home, "release");
    const receipts = { queued: join(f.home, "queued.json"), canceled: join(f.home, "canceled.json") };
    const waiting = (label: string) => read(stateFile).active.some(run => run.label === label && run.waitingAt !== null);
    const command = "const fs=require('node:fs');const t=setInterval(()=>{if(fs.existsSync(process.argv[1]))clearInterval(t)},25)" + lapse;
    const blocker = controlled(f, helper, ["run", "--label", "blocker", "--receipt", f.receipt, "--", process.execPath, "-e", command, release]);
    let queued, canceled, held = false;
    try {
      await until(() => existsSync(stateFile) && !!read(stateFile).lastStart);
      queued = start(f, queueFixture, ["fifo", "queued", receipts.queued, process.execPath, "-e", append, f.marker]);
      await until(() => waiting("queued"));
      canceled = controlled(stalled, queueFixture, ["fifo", "canceled", receipts.canceled, process.execPath, "-e", append, f.marker]);
      await until(() => waiting("canceled"));
      const written = fs.statSync(stateFile);
      const seen = readFileSync(listed, "utf8").length;
      await until(() => readFileSync(listed, "utf8").length >= seen + 3);
      assert.deepEqual([fs.statSync(stateFile).ino, fs.statSync(stateFile).mtimeMs], [written.ino, written.mtimeMs]);
      await holdStateLock(f);
      held = true;
      writeFileSync(armed, "");
      await until(() => existsSync(inspecting));
      canceled.child.kill("SIGTERM");
      assert.deepEqual(await canceled.done, { code: 143, signal: null });
      assert.deepEqual([read(receipts.canceled).launch, read(receipts.canceled).cancellation], ["not-started", "SIGTERM"]);
      releaseStateLock(lock);
      held = false;
      assert.equal(existsSync(f.marker), false);
      writeFileSync(release, "");
      const result = await queued;
      assert.equal(result.code, 0, result.stderr);
      assert.equal(readFileSync(f.marker, "utf8"), "x");
      const receipt = read(receipts.queued);
      assert.deepEqual([receipt.complete, receipt.launch, receipt.code], [true, "started", 0]);
    } finally {
      if (held) releaseStateLock(lock);
      writeFileSync(release, "");
      writeFileSync(answer, "");
      canceled?.child.kill("SIGTERM");
      await Promise.all([blocker.done, queued, canceled?.done]);
    }
  });

  test("a start write that outlasts a held state lock commits its spawn-time start once the lock frees, before the finish", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const ready = join(f.home, "ready");
    const release = join(f.home, "release");
    const command = "const fs=require('node:fs');fs.writeFileSync(process.argv[1],'ready');const t=setInterval(()=>{if(fs.existsSync(process.argv[2]))clearInterval(t)},25)" + lapse;
    const phase = () => formatStatus({ state: read(stateFile), cleared: [], snapshotTime: { wall: Date.now(), mono: 0 } }, "unsampled", null).active[0].phase;
    const handle = controlled(f, heldStartFixture, [f.receipt, process.execPath, "-e", command, ready, release]);
    let held = true;
    try {
      await until(() => existsSync(ready));
      await delay(4500);
      assert.equal(read(join(lock, "owner.json")).token, "held");
      assert.deepEqual([read(stateFile).active[0].startedAt, phase()], [null, "starting"]);
      const freed = Date.now();
      releaseStateLock(lock);
      held = false;
      await until(() => read(stateFile).active[0].startedAt !== null);
      const state = read(stateFile);
      const [started] = state.active;
      assert.equal(phase(), "running");
      assert.ok(started.startedAt < freed);
      assert.deepEqual(state.lastStart, { wall: started.startedAt, mono: started.startMono });
      assert.deepEqual(started.transitions.map(event => event.kind), ["started"]);
      writeFileSync(release, "");
      assert.deepEqual(await handle.done, { code: 0, signal: null });
      assert.deepEqual([read(f.receipt).launch, read(f.receipt).code], ["started", 0]);
      const [ended] = read(stateFile).terminal;
      assert.equal(ended.startedAt, started.startedAt);
      assert.ok(ended.durationMs >= 4500);
      assert.deepEqual(ended.transitions.map(event => event.kind), ["started", "finished"]);
    } finally {
      if (held) releaseStateLock(lock);
      writeFileSync(release, "");
      await handle.done;
    }
  });

  test("a leader exit during a held start write commits the start before the finish in the runner's next write", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const ready = join(f.home, "ready");
    const handle = controlled(f, heldStartFixture, [f.receipt, process.execPath, "-e", "require('node:fs').writeFileSync(process.argv[1],'ready')", ready]);
    let held = true;
    try {
      await until(() => existsSync(ready));
      const attempts = () => readdirSync(store).filter(name => name.startsWith(`lock.new-${read(stateFile).active[0].runner.pid}-`));
      await until(() => attempts().length > 0);
      const [first] = attempts();
      await until(() => attempts().some(name => name !== first));
      assert.equal(read(stateFile).active[0].startedAt, null);
      releaseStateLock(lock);
      held = false;
      assert.deepEqual(await handle.done, { code: 0, signal: null });
      const state = read(stateFile);
      const [ended] = state.terminal;
      assert.notEqual(ended.startedAt, null);
      assert.deepEqual(state.lastStart, { wall: ended.startedAt, mono: ended.startMono });
      assert.notEqual(ended.durationMs, null);
      assert.deepEqual(ended.transitions.map(event => event.kind), ["started", "finished"]);
    } finally {
      if (held) releaseStateLock(lock);
      await handle.done;
    }
  });

  test("a state lock held through a forwarded cancellation delays its record until it frees, so the cancellation outlives the caller", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const ready = join(f.home, "ready");
    const forwarded = join(f.home, "forwarded");
    const leader = `
      const fs = require("node:fs");
      const [forwarded, ready] = process.argv.slice(1);
      for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => fs.appendFileSync(forwarded, signal));
      fs.writeFileSync(ready, "ready");
      setTimeout(() => {}, 600000);
    `;
    const handle = controlled(f, helper, ["run", "--label", "held cancel", "--receipt", f.receipt, "--", process.execPath, "-e", leader, forwarded, ready]);
    let held = false;
    let group = 0;
    try {
      await until(() => existsSync(ready) && !!read(stateFile).active[0]?.startedAt);
      const { runner, commandPid } = read(stateFile).active[0];
      group = commandPid;
      await holdStateLock(f);
      held = true;
      handle.child.kill("SIGINT");
      await until(() => existsSync(forwarded));
      handle.child.kill("SIGKILL");
      await handle.done;
      await delay(5000);
      releaseStateLock(join(store, "lock"));
      held = false;
      await until(async () => !(await live(runner.pid)));
      const [run] = read(stateFile).active;
      assert.deepEqual([run.cancellation, run.result], ["SIGINT", { launch: "started", code: null, signal: "SIGKILL", reason: null }]);
      assert.notEqual(run.finishedAt, null);
      assert.deepEqual(await groupSurvivors(group), []);
    } finally {
      if (held) releaseStateLock(join(store, "lock"));
      handle.child.kill("SIGKILL");
      await handle.done;
      if (group) killIfAlive(-group);
    }
  });

  test("a state lock whose owner pid now names a later-started process is reclaimed, while an earlier-started owner keeps it busy however old its directory is", bounded, async t => {
    const f = fixture(t);
    const lock = join(f.home, ".local/state/agents-kit/heavy-runs/lock");
    const holder = spawnLiveChild(t);
    const hourAgo = new Date(Date.now() - 3600000);
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: holder.pid, at: hourAgo.toISOString(), token: "reused" }));
    const reclaimed = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(reclaimed.status, 0, reclaimed.stderr.toString());
    assert.equal(readFileSync(f.marker, "utf8"), "x");
    assert.equal(existsSync(lock), false);
    rmSync(f.receipt);
    mkdirSync(lock);
    const owner = JSON.stringify({ pid: holder.pid, at: new Date().toISOString(), token: "live" });
    writeFileSync(join(lock, "owner.json"), owner);
    utimesSync(lock, hourAgo, hourAgo);
    const busy = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(busy.status, 125, busy.stderr.toString());
    assert.match(read(f.receipt).reason, new RegExp(`heavy-run queue is busy: .* held by pid ${holder.pid}`));
    assert.equal(readFileSync(f.marker, "utf8"), "x");
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), owner);
  });

  test("an ownerless state lock stays busy while its claimer is alive, however old its directory is, and is reclaimed once the claimer dies", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const claimer = spawnLiveChild(t);
    psShim(f, `if [ "$1" = -p ] && [ "$2" = '${claimer.pid}' ] && [ "$4" = etime= ]; then echo 02:00:00; exit 0; fi`);
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - 3600000);
    mkdirSync(lock, { recursive: true });
    const claim = join(lock, `claim-${claimer.pid}-stalled.json`);
    writeFileSync(claim, JSON.stringify({ pid: dead, at: hourAgo.toISOString(), token: "dead" }));
    utimesSync(lock, hourAgo, hourAgo);
    const busy = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(busy.status, 125, busy.stderr.toString());
    assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch], [true, "not-started"]);
    assert.match(read(f.receipt).reason, /heavy-run queue is busy: .* no readable owner record/);
    assert.equal(existsSync(f.marker), false);
    assert.equal(existsSync(claim), true);
    claimer.kill("SIGKILL");
    await once(claimer, "exit");
    utimesSync(lock, hourAgo, hourAgo);
    rmSync(f.receipt);
    const reclaimed = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(reclaimed.status, 0, reclaimed.stderr.toString());
    assert.equal(readFileSync(f.marker, "utf8"), "x");
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);
  });

  test("an ownerless state lock with multiple claims stays busy while its claimer is alive and not reused, and is reclaimed once all claimers are dead or reused", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const reused = spawnLiveChild(t);
    const stalled = spawnLiveChild(t);
    psShim(f, `if [ "$1" = -p ] && [ "$2" = '${stalled.pid}' ] && [ "$4" = etime= ]; then echo 02:00:00; exit 0; fi`);
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - 3600000);
    const body = JSON.stringify({ pid: dead, at: hourAgo.toISOString(), token: "dead" });
    mkdirSync(lock, { recursive: true });
    const claims = [
      join(lock, `claim-${dead}-dead.json`),
      join(lock, `claim-${reused.pid}-reused.json`),
      join(lock, `claim-${stalled.pid}-stalled.json`),
    ];
    for (const claim of claims) writeFileSync(claim, body);
    utimesSync(lock, hourAgo, hourAgo);
    const busy = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(busy.status, 125, busy.stderr.toString());
    assert.match(read(f.receipt).reason, /heavy-run queue is busy: .* no readable owner record/);
    assert.equal(existsSync(f.marker), false);
    for (const claim of claims) assert.equal(existsSync(claim), true);
    stalled.kill("SIGKILL");
    await once(stalled, "exit");
    utimesSync(lock, hourAgo, hourAgo);
    rmSync(f.receipt);
    const reclaimed = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(reclaimed.status, 0, reclaimed.stderr.toString());
    assert.equal(readFileSync(f.marker, "utf8"), "x");
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);
    assert.equal(await live(reused.pid!), true);
  });

  test("an ownerless state lock whose dead claimer's claim holds a live owner's record returns that record to owner.json, and is reclaimed once that owner is reused or dead", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const holder = spawnLiveChild(t);
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - 3600000);
    const claim = join(lock, `claim-${dead}-interrupted.json`);
    mkdirSync(lock, { recursive: true });
    writeFileSync(claim, JSON.stringify({ pid: holder.pid, at: hourAgo.toISOString(), token: "reused" }));
    utimesSync(lock, hourAgo, hourAgo);
    const reused = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(reused.status, 0, reused.stderr.toString());
    assert.equal(readFileSync(f.marker, "utf8"), "x");
    assert.equal(existsSync(lock), false);
    mkdirSync(lock);
    const owner = JSON.stringify({ pid: holder.pid, at: new Date().toISOString(), token: "live" });
    writeFileSync(claim, owner);
    utimesSync(lock, hourAgo, hourAgo);
    rmSync(f.receipt);
    const busy = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(busy.status, 125, busy.stderr.toString());
    assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch], [true, "not-started"]);
    assert.match(read(f.receipt).reason, new RegExp(`heavy-run queue is busy: .* held by pid ${holder.pid}`));
    assert.equal(readFileSync(f.marker, "utf8"), "x");
    assert.deepEqual(readdirSync(lock), ["owner.json"]);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), owner);
    holder.kill("SIGKILL");
    await once(holder, "exit");
    rmSync(f.receipt);
    const reclaimed = await f.run(process.execPath, "-e", append, f.marker);
    assert.equal(reclaimed.status, 0, reclaimed.stderr.toString());
    assert.equal(readFileSync(f.marker, "utf8"), "xx");
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);
  });

  test("an ownerless state lock whose dead claimer's claim holds an empty or malformed record is reclaimed once unchanged for ten seconds", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - 3600000);
    for (const [index, body] of ["", "{\"pid\":", JSON.stringify({ pid: process.pid, at: new Date().toISOString() })].entries()) {
      mkdirSync(lock, { recursive: true });
      writeFileSync(join(lock, `claim-${dead}-interrupted.json`), body);
      utimesSync(lock, hourAgo, hourAgo);
      rmSync(f.receipt, { force: true });
      const reclaimed = await f.run(process.execPath, "-e", append, f.marker);
      assert.equal(reclaimed.status, 0, `${JSON.stringify(body)}: ${reclaimed.stderr.toString()}`);
      assert.equal(readFileSync(f.marker, "utf8"), "x".repeat(index + 1));
      assert.equal(existsSync(lock), false);
    }
    assertNoStagedLock(store);
  });

  test("a state lock acquisition whose store turns read-only between staging and rename reports the lock error, not the staged directory's removal", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: "held" }));
    psShim(f, `case "$*" in *etime=*) chmod 500 '${store}';; esac`);
    try {
      const result = await f.run(process.execPath, "-e", append, f.marker);
      assert.equal(result.status, 125, result.stderr.toString());
      assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch], [true, "not-started"]);
      assert.match(read(f.receipt).reason, /^Error: cannot create lock .*\/heavy-runs\/lock: Error: EACCES/);
      assert.equal(existsSync(f.marker), false);
    } finally {
      chmodSync(store, 0o700);
    }
  });

  test("withLockAsync reclaims a dead owner's lock and a reused-PID owner's lock while keeping a live owner's lock busy", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const holder = spawnLiveChild(t);
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - 3600000);
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: dead, at: hourAgo.toISOString(), token: "dead" }));
    let insidePid = 0;
    assert.equal(await withLockAsync(lock, () => {
      insidePid = read(join(lock, "owner.json")).pid;
      return "dead-reclaimed";
    }), "dead-reclaimed");
    assert.equal(insidePid, process.pid);
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);

    mkdirSync(lock);
    writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: holder.pid, at: hourAgo.toISOString(), token: "reused" }));
    assert.equal(await withLockAsync(lock, () => "reused-reclaimed"), "reused-reclaimed");
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);
    assert.equal(await live(holder.pid!), true);

    mkdirSync(lock);
    const owner = JSON.stringify({ pid: holder.pid, at: new Date().toISOString(), token: "live" });
    writeFileSync(join(lock, "owner.json"), owner);
    utimesSync(lock, hourAgo, hourAgo);
    let ran = false;
    await assert.rejects(
      () => withLockAsync(lock, () => { ran = true; return "unexpected"; }, AbortSignal.timeout(250)),
      new RegExp(`heavy-run queue is busy: .* held by pid ${holder.pid}`)
    );
    assert.equal(ran, false);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), owner);
    assertNoStagedLock(store);
  });

  test("withLockAsync reclaims an abandoned ownerless lock after ten unchanged seconds for dead claims, empty owner records, and reused claimers", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const reused = spawnLiveChild(t);
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - 3600000);
    mkdirSync(lock, { recursive: true });
    const deadClaim = join(lock, `claim-${dead}-interrupted.json`);
    writeFileSync(deadClaim, JSON.stringify({ pid: dead, at: hourAgo.toISOString(), token: "dead" }));
    let ran = false;
    await assert.rejects(
      () => withLockAsync(lock, () => { ran = true; return "unexpected"; }, AbortSignal.timeout(150)),
      /heavy-run queue is busy: .* no readable owner record/
    );
    assert.equal(ran, false);
    assert.equal(existsSync(deadClaim), true);
    assertNoStagedLock(store);

    utimesSync(lock, hourAgo, hourAgo);
    assert.equal(await withLockAsync(lock, () => "claim-reclaimed"), "claim-reclaimed");
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);

    mkdirSync(lock);
    writeFileSync(join(lock, "owner.json"), "");
    utimesSync(lock, hourAgo, hourAgo);
    assert.equal(await withLockAsync(lock, () => "empty-reclaimed"), "empty-reclaimed");
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);

    mkdirSync(lock);
    writeFileSync(join(lock, `claim-${reused.pid}-reused.json`), JSON.stringify({ pid: dead, at: hourAgo.toISOString(), token: "dead" }));
    utimesSync(lock, hourAgo, hourAgo);
    assert.equal(await withLockAsync(lock, () => "reused-claimer-reclaimed"), "reused-claimer-reclaimed");
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);
    assert.equal(await live(reused.pid!), true);
  });

  test("withLockAsync restores a live owner's record from a dead claimer's claim in an abandoned lock and refuses as busy until that owner exits", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const holder = spawnLiveChild(t);
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - 3600000);
    const owner = JSON.stringify({ pid: holder.pid, at: new Date().toISOString(), token: "live" });
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, `claim-${dead}-interrupted.json`), owner);
    utimesSync(lock, hourAgo, hourAgo);
    let ran = false;
    let settled = false;
    const controller = new AbortController();
    const attempt = withLockAsync(lock, () => {
      ran = true;
      return "unexpected";
    }, controller.signal).finally(() => { settled = true; });
    attempt.catch(() => {});
    await until(() => settled || existsSync(join(lock, "owner.json")));
    controller.abort();
    await assert.rejects(attempt, new RegExp(`heavy-run queue is busy: .* held by pid ${holder.pid}`));
    assert.equal(ran, false);
    assert.deepEqual(readdirSync(lock), ["owner.json"]);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), owner);
    assertNoStagedLock(store);

    holder.kill("SIGKILL");
    await once(holder, "exit");
    assert.equal(await withLockAsync(lock, () => "after-exit"), "after-exit");
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);
  });

  test("withLockAsync reports non-EEXIST rename failures as cannot create lock and cleans up the staged lock directory", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    mkdirSync(store, { recursive: true });
    writeFileSync(lock, "blocking-file");
    let ran = false;
    await assert.rejects(
      () => withLockAsync(lock, () => { ran = true; return "unexpected"; }),
      /cannot create lock .*\/heavy-runs\/lock:.*ENOTDIR/
    );
    assert.equal(ran, false);
    assert.equal(readFileSync(lock, "utf8"), "blocking-file");
    assertNoStagedLock(store);
  });

  test("withLockAsync stops promptly on pre-aborted and mid-wait AbortSignals without acquiring the lock or leaving a staged directory", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    mkdirSync(store, { recursive: true });
    const preAborted = new AbortController();
    preAborted.abort();
    let ran = false;
    await assert.rejects(
      () => withLockAsync(lock, () => { ran = true; return "unexpected"; }, preAborted.signal),
      /heavy-run queue is busy: .* no readable owner record/
    );
    assert.equal(ran, false);
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);

    mkdirSync(lock);
    const owner = JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: "held" });
    writeFileSync(join(lock, "owner.json"), owner);
    await assert.rejects(
      () => withLockAsync(lock, () => { ran = true; return "unexpected"; }, preAborted.signal),
      new RegExp(`heavy-run queue is busy: .* held by pid ${process.pid}`)
    );
    assert.equal(ran, false);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), owner);
    assertNoStagedLock(store);

    const controller = new AbortController();
    let settled = false;
    const attempt = withLockAsync(lock, () => {
      ran = true;
      return "unexpected";
    }, controller.signal).finally(() => { settled = true; });
    attempt.catch(() => {});
    let staged = "";
    await until(() => {
      if (settled) return true;
      staged = readdirSync(store).find(name => name.startsWith(`lock.new-${process.pid}-`)) ?? "";
      return staged.length > 0;
    });
    assert.notEqual(staged, "");
    await delay(75);
    assert.equal(settled, false);
    const abortedAt = performance.now();
    controller.abort();
    await assert.rejects(attempt, new RegExp(`heavy-run queue is busy: .* held by pid ${process.pid}`));
    assert.ok(performance.now() - abortedAt < 1500);
    assert.equal(ran, false);
    assert.equal(existsSync(join(store, staged)), false);
    assertNoStagedLock(store);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), owner);
  });

  test("withLockAsync replaces an empty lock, releases on thrown work, and stays busy for live owners with failing ps, unreadable ps, unparseable lock time, or start within clock slack", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    mkdirSync(lock, { recursive: true });
    assert.equal(await withLockAsync(lock, () => "empty-dir-replaced"), "empty-dir-replaced");
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);

    await assert.rejects(
      () => withLockAsync(lock, () => { throw new Error("work-failed"); }),
      /work-failed/
    );
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);
    assert.equal(await withLockAsync(lock, () => "after-throw"), "after-throw");

    const spawned = Date.now();
    const holder = spawnLiveChild(t);
    const busy = new RegExp(`heavy-run queue is busy: .* held by pid ${holder.pid}`);
    for (const at of ["not-a-time", new Date(spawned - 2000).toISOString()]) {
      const owner = JSON.stringify({ pid: holder.pid, at, token: "ambiguous" });
      mkdirSync(lock);
      writeFileSync(join(lock, "owner.json"), owner);
      let ran = false;
      await assert.rejects(
        () => withLockAsync(lock, () => { ran = true; return "unexpected"; }, AbortSignal.timeout(200)),
        busy
      );
      assert.equal(ran, false);
      assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), owner);
      assertNoStagedLock(store);
      rmSync(lock, { recursive: true, force: true });
    }

    const hourAgo = new Date(Date.now() - 3600000).toISOString();
    const probeScript = join(f.home, "async-lock-probe.mjs");
    writeFileSync(probeScript, `import { withLockAsync } from ${JSON.stringify(pathToFileURL(helper).href)};
const [lock, marker] = process.argv.slice(2);
try {
  await withLockAsync(lock, () => { throw new Error("ran:" + marker); }, AbortSignal.timeout(200));
  process.exitCode = 0;
} catch (error) {
  process.stderr.write(String(error) + "\\n");
  process.exitCode = 2;
}
`);
    const results = await Promise.all(["exit 1", "echo unreadable"].map(async (fakePs, index) => {
      const v = fixture(t);
      const vStore = join(v.home, ".local/state/agents-kit/heavy-runs");
      const vLock = join(vStore, "lock");
      mkdirSync(vLock, { recursive: true });
      const owner = JSON.stringify({ pid: holder.pid, at: hourAgo, token: "ps-" + index });
      writeFileSync(join(vLock, "owner.json"), owner);
      mkdirSync(join(v.home, "bin"));
      writeFileSync(join(v.home, "bin/ps"), `#!/bin/sh\n${fakePs}\n`, { mode: 0o755 });
      const env = { ...v.options.env, PATH: `${join(v.home, "bin")}:${process.env.PATH}` };
      const outcome = await exec(process.execPath, [probeScript, vLock, String(index)], { cwd: v.home, env, encoding: "utf8" });
      return { outcome, vStore, vLock, owner };
    }));
    for (const { outcome, vStore, vLock, owner } of results) {
      assert.equal(outcome.status, 2, outcome.stderr);
      assert.match(outcome.stderr, busy);
      assert.equal(readFileSync(join(vLock, "owner.json"), "utf8"), owner);
      assertNoStagedLock(vStore);
    }
  });

  test("withLockAsync holds the lock until async work settles", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    mkdirSync(store, { recursive: true });
    let started!: () => void;
    let finish!: () => void;
    const running = new Promise<void>(resolve => { started = resolve; });
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const first = withLockAsync(lock, async () => {
      started();
      await gate;
      return "async-done";
    });
    await running;
    await delay(20);
    assert.equal(existsSync(lock), true);
    await assert.rejects(
      () => withLockAsync(lock, () => "unexpected", AbortSignal.timeout(150)),
      new RegExp(`heavy-run queue is busy: .* held by pid ${process.pid}`)
    );
    finish();
    assert.equal(await first, "async-done");
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);
  });

  test("withLockAsync keeps aged ownerless locks busy for live or ambiguous claimers, reclaims after live claimer exit or reused-PID owner claims, and never overwrites empty owner.json on restore", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const liveClaimer = spawnLiveChild(t);
    const reused = spawnLiveChild(t);
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - 3600000);

    mkdirSync(lock, { recursive: true });
    const deadClaim = `claim-${dead}-dead.json`;
    const reusedClaim = `claim-${reused.pid}-reused.json`;
    const activeClaim = `claim-${liveClaimer.pid}-live.json`;
    for (const name of [deadClaim, reusedClaim, activeClaim]) {
      writeFileSync(join(lock, name), JSON.stringify({ pid: dead, at: hourAgo.toISOString(), token: "dead" }));
    }
    utimesSync(lock, hourAgo, hourAgo);

    const probeScript = join(f.home, "claimer-probe.mjs");
    writeFileSync(probeScript, `import { withLockAsync } from ${JSON.stringify(pathToFileURL(helper).href)};
const [lock, timeoutMs] = process.argv.slice(2);
try {
  const value = await withLockAsync(lock, () => "acquired", Number(timeoutMs) > 0 ? AbortSignal.timeout(Number(timeoutMs)) : undefined);
  process.stdout.write(value);
} catch (error) {
  process.stderr.write(String(error) + "\\n");
  process.exitCode = 2;
}
`);
    psShim(f, `if [ "$1" = "-p" ] && [ "$2" = "${liveClaimer.pid}" ]; then echo "02:00:00"; exit 0; fi`);
    const whileLive = await exec(process.execPath, [probeScript, lock, "250"], { cwd: f.home, env: f.options.env, encoding: "utf8" });
    assert.equal(whileLive.status, 2, whileLive.stderr);
    assert.match(whileLive.stderr, /heavy-run queue is busy: .* no readable owner record/);
    assert.deepEqual(readdirSync(lock).sort(), [activeClaim, deadClaim, reusedClaim].sort());
    assertNoStagedLock(store);

    liveClaimer.kill("SIGKILL");
    await once(liveClaimer, "exit");
    const afterDeath = await exec(process.execPath, [probeScript, lock, "0"], { cwd: f.home, env: f.options.env, encoding: "utf8" });
    assert.equal(afterDeath.status, 0, afterDeath.stderr);
    assert.equal(afterDeath.stdout, "acquired");
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);
    assert.equal(await live(reused.pid!), true);

    const withinSlackStart = Math.floor((hourAgo.getTime() + 2000) / 1000);
    const ambiguousResults = await Promise.all([
      "exit 1",
      "echo unreadable",
      `e=$(( $(date +%s) - ${withinSlackStart} )); printf '%02d:%02d:%02d\\n' $((e/3600)) $((e%3600/60)) $((e%60))`,
    ].map(async fakePs => {
      const v = fixture(t);
      const vStore = join(v.home, ".local/state/agents-kit/heavy-runs");
      const vLock = join(vStore, "lock");
      mkdirSync(vLock, { recursive: true });
      const claim = join(vLock, `claim-${reused.pid}-ambiguous.json`);
      writeFileSync(claim, JSON.stringify({ pid: dead, at: hourAgo.toISOString(), token: "dead" }));
      utimesSync(vLock, hourAgo, hourAgo);
      mkdirSync(join(v.home, "bin"));
      writeFileSync(join(v.home, "bin/ps"), `#!/bin/sh\n${fakePs}\n`, { mode: 0o755 });
      const env = { ...v.options.env, PATH: `${join(v.home, "bin")}:${process.env.PATH}` };
      const outcome = await exec(process.execPath, [probeScript, vLock, "200"], { cwd: v.home, env, encoding: "utf8" });
      return { outcome, vStore, claim };
    }));
    for (const { outcome, vStore, claim } of ambiguousResults) {
      assert.equal(outcome.status, 2, outcome.stderr);
      assert.match(outcome.stderr, /heavy-run queue is busy: .* no readable owner record/);
      assert.equal(existsSync(claim), true);
      assertNoStagedLock(vStore);
    }

    mkdirSync(lock);
    writeFileSync(join(lock, `claim-${dead}-reused-owner.json`), JSON.stringify({ pid: reused.pid, at: hourAgo.toISOString(), token: "old" }));
    utimesSync(lock, hourAgo, hourAgo);
    assert.equal(await withLockAsync(lock, () => "reused-owner-claim-reclaimed"), "reused-owner-claim-reclaimed");
    assert.equal(existsSync(lock), false);
    assert.equal(await live(reused.pid!), true);

    const liveOwnerName = `claim-${dead}-live-owner.json`;
    const liveOwnerRecord = JSON.stringify({ pid: reused.pid, at: new Date().toISOString(), token: "live" });
    mkdirSync(lock);
    writeFileSync(join(lock, liveOwnerName), liveOwnerRecord);
    let ran = false;
    await assert.rejects(
      () => withLockAsync(lock, () => { ran = true; return "unexpected"; }, AbortSignal.timeout(150)),
      /heavy-run queue is busy: .* no readable owner record/
    );
    assert.equal(ran, false);
    assert.deepEqual(readdirSync(lock), [liveOwnerName]);
    assert.equal(readFileSync(join(lock, liveOwnerName), "utf8"), liveOwnerRecord);

    writeFileSync(join(lock, "owner.json"), "");
    utimesSync(lock, hourAgo, hourAgo);
    await assert.rejects(
      () => withLockAsync(lock, () => { ran = true; return "unexpected"; }, AbortSignal.timeout(200)),
      /heavy-run queue is busy: .* no readable owner record/
    );
    assert.equal(ran, false);
    assert.deepEqual(readdirSync(lock).sort(), [liveOwnerName, "owner.json"]);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), "");
    assert.equal(readFileSync(join(lock, liveOwnerName), "utf8"), liveOwnerRecord);
    assertNoStagedLock(store);
  });

  test("withLockAsync keeps the event loop responsive while waiting and aborts promptly during a slow ps check without losing a claimed live owner", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: "held" }));
    let timerFired = false;
    const timer = setTimeout(() => {
      timerFired = true;
      releaseStateLock(lock);
    }, 100);
    try {
      const value = await withLockAsync(lock, () => "freed-by-timer");
      assert.equal(value, "freed-by-timer");
      assert.equal(timerFired, true);
      assert.equal(existsSync(lock), false);
      assertNoStagedLock(store);
    } finally {
      clearTimeout(timer);
    }

    const holder = spawnLiveChild(t);
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - 3600000);
    const owner = JSON.stringify({ pid: holder.pid, at: new Date().toISOString(), token: "slow-ps" });
    const slowScript = join(f.home, "slow-ps-abort.mjs");
    writeFileSync(slowScript, `import { withLockAsync } from ${JSON.stringify(pathToFileURL(helper).href)};
const [lock] = process.argv.slice(2);
const started = performance.now();
try {
  await withLockAsync(lock, () => "unexpected", AbortSignal.timeout(150));
  process.exitCode = 0;
} catch (error) {
  process.stdout.write(String(Math.round(performance.now() - started)));
  process.stderr.write(String(error) + "\\n");
  process.exitCode = 2;
}
`);
    mkdirSync(join(f.home, "bin"));
    writeFileSync(join(f.home, "bin/ps"), "#!/bin/sh\nexec sleep 10\n", { mode: 0o755 });
    const env = { ...f.options.env, PATH: `${join(f.home, "bin")}:${process.env.PATH}` };

    mkdirSync(lock);
    writeFileSync(join(lock, "owner.json"), owner);
    const ownerAbort = await exec(process.execPath, [slowScript, lock], { cwd: f.home, env, encoding: "utf8" });
    assert.equal(ownerAbort.status, 2, ownerAbort.stderr);
    assert.match(ownerAbort.stderr, new RegExp(`heavy-run queue is busy: .* held by pid ${holder.pid}`));
    assert.ok(Number(ownerAbort.stdout) < 3000, `slow ps abort took ${ownerAbort.stdout} ms`);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), owner);
    assertNoStagedLock(store);

    rmSync(lock, { recursive: true, force: true });
    mkdirSync(lock);
    writeFileSync(join(lock, `claim-${dead}-interrupted.json`), owner);
    utimesSync(lock, hourAgo, hourAgo);
    const claimAbort = await exec(process.execPath, [slowScript, lock], { cwd: f.home, env, encoding: "utf8" });
    assert.equal(claimAbort.status, 2, claimAbort.stderr);
    assert.match(claimAbort.stderr, new RegExp(`heavy-run queue is busy: .* held by pid ${holder.pid}`));
    assert.ok(Number(claimAbort.stdout) < 3000, `slow ps claim abort took ${claimAbort.stdout} ms`);
    assert.deepEqual(readdirSync(lock), ["owner.json"]);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), owner);
    assertNoStagedLock(store);
  });

  test("withLockAsync reclaims only its own abandoned lock token and reports cannot create lock when the store turns read-only after staging", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const contender = spawnLiveChild(t);
    const code = `
      import assert from "node:assert/strict";
      import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      import { parentPort, workerData } from "node:worker_threads";
      const { withLockAsync } = await import(workerData.helperUrl);
      const { store, lock, contenderPid } = workerData;
      const aside = join(lock, "aside.json");
      mkdirSync(store, { recursive: true });
      await withLockAsync(lock, () => {
        renameSync(join(lock, "owner.json"), aside);
      });
      const saved = JSON.parse(readFileSync(aside, "utf8"));
      rmSync(aside);
      const otherPid = JSON.stringify({ pid: contenderPid, at: saved.at, token: saved.token });
      writeFileSync(join(lock, "owner.json"), otherPid);
      await assert.rejects(() => withLockAsync(lock, () => "other-pid", AbortSignal.timeout(150)), /heavy-run queue is busy:/);
      assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), otherPid);
      const ownHeld = JSON.stringify({ pid: process.pid, at: saved.at, token: "held" });
      writeFileSync(join(lock, "owner.json"), ownHeld);
      await assert.rejects(() => withLockAsync(lock, () => "own-held", AbortSignal.timeout(150)), /heavy-run queue is busy:/);
      assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), ownHeld);
      writeFileSync(join(lock, "owner.json"), JSON.stringify(saved));
      assert.equal(await withLockAsync(lock, () => "reclaimed-async"), "reclaimed-async");
      assert.equal(existsSync(lock), false);
      assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
      parentPort.postMessage(true);
    `;
    await runWorker(code, { helperUrl: pathToFileURL(helper).href, store, lock, contenderPid: contender.pid });

    const ro = fixture(t);
    const roStore = join(ro.home, ".local/state/agents-kit/heavy-runs");
    const roLock = join(roStore, "lock");
    mkdirSync(roLock, { recursive: true });
    writeFileSync(join(roLock, "owner.json"), JSON.stringify({ pid: contender.pid, at: new Date(Date.now() - 3600000).toISOString(), token: "held" }));
    const roScript = join(ro.home, "ro-async-lock.mjs");
    writeFileSync(roScript, `import { withLockAsync } from ${JSON.stringify(pathToFileURL(helper).href)};
const [lock] = process.argv.slice(2);
try {
  await withLockAsync(lock, () => "unexpected");
  process.exitCode = 0;
} catch (error) {
  process.stderr.write(String(error) + "\\n");
  process.exitCode = 2;
}
`);
    mkdirSync(join(ro.home, "bin"));
    writeFileSync(join(ro.home, "bin/ps"), `#!/bin/sh\nchmod 555 '${roStore}'\nexit 1\n`, { mode: 0o755 });
    const env = { ...ro.options.env, PATH: `${join(ro.home, "bin")}:${process.env.PATH}` };
    try {
      const outcome = await exec(process.execPath, [roScript, roLock], { cwd: ro.home, env, encoding: "utf8" });
      assert.equal(outcome.status, 2, outcome.stderr);
      assert.match(outcome.stderr, /cannot create lock .*\/heavy-runs\/lock:/);
      assert.doesNotMatch(outcome.stderr, /heavy-run queue is busy:/);
    } finally {
      chmodSync(roStore, 0o700);
    }
  });

  test("a status read under another time zone leaves a live run active", bounded, async t => {
    const f = fixture(t);
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const zoned = controlled(f, helper, ["run", "--label", "zoned", "--receipt", f.receipt, "--", process.execPath, "-e", "setTimeout(()=>{},600000)"], { ...f.options.env, TZ: "EST5" });
    try {
      await until(() => existsSync(stateFile) && !!read(stateFile).lastStart);
      const result = await exec(process.execPath, [helper, "status"], { ...f.options, env: { ...f.options.env, TZ: "JST-9" } });
      assert.equal(result.status, 0, result.stderr.toString());
      const report = JSON.parse(result.stdout.toString());
      assert.deepEqual(report.clearedIds, []);
      assert.deepEqual(report.active.map(run => [run.label, run.phase]), [["zoned", "running"]]);
      assert.equal(await live(read(stateFile).active[0].commandPid), true);
    } finally {
      zoned.child.kill("SIGTERM");
      await zoned.done;
    }
  });

  for (const mode of ["stray", "orphan"]) {
    test("leader result survives resistant descendant cleanup: " + mode, bounded, async t => {
      const f = fixture(t);
      const ready = join(f.home, "ready");
      const member = join(f.home, "member");
      const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
      const handle = controlled(f, helper, ["run", "--label", mode, "--receipt", f.receipt, "--", process.execPath, treeFixture, mode, ready, member]);
      await until(() => existsSync(ready));
      if (mode === "orphan") {
        handle.child.kill("SIGKILL");
        await handle.done;
        writeFileSync(ready + ".release", "");
      }
      const recorded = () => {
        const { active, terminal } = read(stateFile);
        return [...active, ...terminal].find(r => r.result?.code === 17);
      };
      await until(() => !!recorded());
      const finished = recorded().finishedAt;
      await until(async () => !(await live(Number(readFileSync(member, "utf8")))));
      const grace = Date.now() - finished;
      assert.ok(grace >= 2900, "KILL " + grace + " ms after the leader finished");
      if (mode === "stray") {
        assert.equal((await handle.done).code, 17);
        assert.equal(read(f.receipt).code, 17);
        assert.equal(read(stateFile).active.length, 0);
      } else {
        const run = read(stateFile).active[0];
        assert.equal(run.result.code, 17);
        await until(async () => !(await live(run.runner.pid)));
        const recovered = await snapshot(f);
        assert.deepEqual(recovered.cleared.map(r => r.id), [run.id]);
        const ended = recovered.state.terminal.find(r => r.id === run.id);
        assert.equal(ended.result.code, 17);
        assert.equal(ended.finishedAt, run.finishedAt);
        assert.ok(ended.clearedAt > ended.finishedAt);
        assert.deepEqual((await snapshot(f)).cleared, []);
      }
    });
  }

  test("handled cancellation preserves exit 125 during resistant descendant cleanup", bounded, async t => {
    const f = fixture(t);
    const member = join(f.home, "member");
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const leader = `
      const { spawn } = require("node:child_process");
      const fs = require("node:fs");
      const [tree, member, marker] = process.argv.slice(1);
      fs.appendFileSync(marker, "started\\n");
      process.on("SIGTERM", () => {
        fs.appendFileSync(marker, "TERM\\n");
        process.exit(125);
      });
      spawn(process.execPath, [tree, "resistant", "", member], { stdio: "ignore" });
    `;
    const handle = controlled(f, helper, ["run", "--label", "handled", "--receipt", f.receipt, "--", process.execPath, "-e", leader, treeFixture, member, f.marker]);
    await until(() => hasPid(member));
    const memberPid = Number(readFileSync(member, "utf8"));
    const sent = performance.now();
    handle.child.kill("SIGTERM");
    assert.deepEqual(await handle.done, { code: 125, signal: null });
    assert.ok(performance.now() - sent >= 2900);
    assert.equal(await live(memberPid), false);
    assert.equal(readFileSync(f.marker, "utf8"), "started\nTERM\n");
    const receipt = read(f.receipt);
    assert.deepEqual([receipt.complete, receipt.launch, receipt.code, receipt.signal, receipt.cancellation], [true, "started", 125, null, "SIGTERM"]);
    const state = read(stateFile);
    assert.equal(state.active.length, 0);
    assert.deepEqual([state.terminal[0].cancellation, state.terminal[0].result.code, state.terminal[0].result.signal], ["SIGTERM", 125, null]);
  });

  test("cleanup after a forwarded SIGINT still sends TERM and allows three seconds before KILL", bounded, async t => {
    const f = fixture(t);
    const member = join(f.home, "member");
    const honoring = join(f.home, "honoring");
    const signals = join(f.home, "signals");
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const termHonoring = `
      const fs = require("node:fs");
      const [pid, signals] = process.argv.slice(1);
      process.on("SIGINT", () => fs.appendFileSync(signals, "SIGINT\\n"));
      process.on("SIGTERM", () => {
        fs.appendFileSync(signals, "SIGTERM\\n");
        process.exit(0);
      });
      fs.writeFileSync(pid, String(process.pid));
      setTimeout(() => {}, 600000);
    `;
    const leader = `
      const { spawn } = require("node:child_process");
      const [tree, member, code, ...args] = process.argv.slice(1);
      spawn(process.execPath, [tree, "resistant", "", member], { stdio: "ignore" });
      spawn(process.execPath, ["-e", code, ...args], { stdio: "ignore" });
      process.once("SIGINT", () => setTimeout(() => process.exit(3), 1000));
      setTimeout(() => {}, 600000);
    `;
    const escalation = gateEscalation(f);
    const handle = controlled(f, helper, ["run", "--label", "interrupted", "--receipt", f.receipt, "--", process.execPath, "-e", leader, treeFixture, member, termHonoring, honoring, signals]);
    let group = 0;
    try {
      await until(() => hasPid(member) && hasPid(honoring) && !!read(stateFile).active[0]?.startedAt);
      group = read(stateFile).active[0].command.group;
      const pids = [member, honoring].map(path => Number(readFileSync(path, "utf8")));
      handle.child.kill("SIGINT");
      await until(() => existsSync(signals) && readFileSync(signals, "utf8").includes("SIGTERM"));
      escalation.open();
      assert.deepEqual(await handle.done, { code: 3, signal: null });
      const ended = Date.now();
      assert.equal(readFileSync(signals, "utf8"), "SIGINT\nSIGTERM\n");
      const grace = ended - read(stateFile).terminal[0].finishedAt;
      assert.ok(grace >= 2900, "KILL " + grace + " ms after the leader finished");
      assert.deepEqual(await groupSurvivors(group), []);
      assert.deepEqual(await Promise.all(pids.map(live)), [false, false]);
      const receipt = read(f.receipt);
      assert.deepEqual([receipt.complete, receipt.launch, receipt.code, receipt.signal, receipt.cancellation], [true, "started", 3, null, "SIGINT"]);
    } finally {
      handle.child.kill("SIGTERM");
      await handle.done;
      if (group) killIfAlive(-group);
    }
  });

  test("empty group at report clears pending escalation and ignores late cancellation signaling during a held lock", { ...bounded, concurrency: true }, async t => {
    await Promise.all([
      t.test("clears a pending escalation timer when the group is already empty at report", async t => {
        const f = fixture(t);
        const store = join(f.home, ".local/state/agents-kit/heavy-runs");
        const stateFile = join(store, "state.json");
        const lock = join(store, "lock");
        const ready = join(f.home, "ready");
        const signaled = join(f.home, "signaled");
        const release = join(f.home, "release");
        const leader = `
          const fs = require("node:fs");
          const [ready, signaled, release] = process.argv.slice(1);
          process.once("SIGINT", () => {
            fs.writeFileSync(signaled, "SIGINT");
            const wait = setInterval(() => {
              if (!fs.existsSync(release)) return;
              clearInterval(wait);
              process.exit(6);
            }, 10);
            setTimeout(() => clearInterval(wait), 600000).unref();
          });
          fs.writeFileSync(ready, String(process.pid));
          setTimeout(() => {}, 600000);
        `;
        const escalation = gateEscalation(f);
        const handle = controlled(f, helper, ["run", "--label", "clear timer", "--receipt", f.receipt, "--", process.execPath, "-e", leader, ready, signaled, release]);
        let held = false;
        try {
          await until(() => existsSync(ready) && !!read(stateFile).active[0]?.startedAt);
          const { runner } = read(stateFile).active[0];
          handle.child.kill("SIGINT");
          await until(() => existsSync(signaled) && read(stateFile).active[0]?.cancellation === "SIGINT");
          await holdStateLock(f);
          held = true;
          writeFileSync(release, "");
          await until(() => readdirSync(store).some(name => name.startsWith(`lock.new-${runner.pid}-`)));
          escalation.open();
          await delay(4000);
          releaseStateLock(lock);
          held = false;
          assert.deepEqual(await handle.done, { code: 6, signal: null });
          assert.deepEqual(receiptFields(read(f.receipt)), [true, "started", 6, null, "SIGINT"]);
          const state = read(stateFile);
          assert.deepEqual([state.active.length, state.terminal[0]?.result.code, state.terminal[0]?.cancellation], [0, 6, "SIGINT"]);
          assert.doesNotMatch(readFileSync(escalation.log, "utf8"), /"(fire|kill)"/);
        } finally {
          if (held) releaseStateLock(lock);
          writeFileSync(release, "");
          handle.child.kill("SIGKILL");
          await handle.done;
        }
      }),
      t.test("a late cancellation after cleanup neither signals the group nor arms a stray escalation timer", async t => {
        const f = fixture(t);
        const store = join(f.home, ".local/state/agents-kit/heavy-runs");
        const stateFile = join(store, "state.json");
        const lock = join(store, "lock");
        const ready = join(f.home, "ready");
        const release = join(f.home, "release");
        const escalation = gateEscalation(f);
        const leader = `
          const fs = require("node:fs");
          fs.writeFileSync(process.argv[1], String(process.pid));
          const wait = setInterval(() => {
            if (!fs.existsSync(process.argv[2])) return;
            clearInterval(wait);
            process.exitCode = 8;
          }, 10);
          setTimeout(() => clearInterval(wait), 600000).unref();
        `;
        const handle = controlled(f, helper, ["run", "--label", "late cancel", "--receipt", f.receipt, "--", process.execPath, "-e", leader, ready, release]);
        let held = false;
        try {
          await until(() => existsSync(ready) && !!read(stateFile).active[0]?.startedAt);
          const { runner, commandPid } = read(stateFile).active[0];
          await holdStateLock(f);
          held = true;
          writeFileSync(release, "");
          await until(async () => !(await live(commandPid)));
          await until(() => readdirSync(store).some(name => name.startsWith(`lock.new-${runner.pid}-`)));
          handle.child.kill("SIGINT");
          await delay(4500);
          releaseStateLock(lock);
          held = false;
          assert.deepEqual(await handle.done, { code: 8, signal: null });
          assert.deepEqual(receiptFields(read(f.receipt)), [true, "started", 8, null, "SIGINT"]);
          const state = read(stateFile);
          assert.deepEqual([state.active.length, state.terminal[0]?.result.code, state.terminal[0]?.cancellation], [0, 8, "SIGINT"]);
          assert.equal(existsSync(escalation.log), false);
        } finally {
          if (held) releaseStateLock(lock);
          writeFileSync(release, "");
          handle.child.kill("SIGKILL");
          await handle.done;
        }
      })
    ]);
  });

  test("escalation kills a leader that ignores the forwarded cancellation while the runner reports SIGKILL", bounded, async t => {
    const f = fixture(t);
    const member = join(f.home, "member");
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const handle = controlled(f, helper, ["run", "--label", "ignored", "--receipt", f.receipt, "--", process.execPath, "-e", ignoringLeader, treeFixture, member]);
    try {
      await until(() => hasPid(member) && !!read(stateFile).active[0]?.startedAt);
      const memberPid = Number(readFileSync(member, "utf8"));
      const leaderPid = read(stateFile).active[0].commandPid;
      const sent = performance.now();
      handle.child.kill("SIGTERM");
      assert.deepEqual(await handle.done, { code: 137, signal: null });
      assert.ok(performance.now() - sent >= 2900);
      assert.equal(await live(leaderPid), false);
      assert.equal(await live(memberPid), false);
      const receipt = read(f.receipt);
      assert.deepEqual([receipt.complete, receipt.launch, receipt.code, receipt.signal, receipt.cancellation], [true, "started", null, "SIGKILL", "SIGTERM"]);
      const state = read(stateFile);
      assert.equal(state.active.length, 0);
      const run = state.terminal[0];
      assert.deepEqual([run.result.signal, run.cancellation, run.startedAt !== null, run.finishedAt !== null], ["SIGKILL", "SIGTERM", true, true]);
      assert.equal(await live(run.runner.pid), false);
    } finally {
      handle.child.kill("SIGTERM");
      await handle.done;
    }
  });

  test("escalation outlasts failed process listings and empties the group", bounded, async t => {
    const f = fixture(t);
    const { trigger, calls } = fakePs(f, failingListing);
    const member = join(f.home, "member");
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const handle = controlled(f, helper, ["run", "--label", "escalation", "--receipt", f.receipt, "--", process.execPath, "-e", ignoringLeader, treeFixture, member]);
    let group = 0;
    try {
      await until(() => hasPid(member) && !!read(stateFile).active[0]?.startedAt);
      const { commandPid, command } = read(stateFile).active[0];
      group = command.group;
      const memberPid = Number(readFileSync(member, "utf8"));
      writeFileSync(trigger, "");
      const sent = performance.now();
      handle.child.kill("SIGTERM");
      assert.deepEqual(await handle.done, { code: 137, signal: null });
      assert.ok(performance.now() - sent >= 2900);
      assert.match(readFileSync(calls, "utf8"), /^x/);
      assert.deepEqual(await groupSurvivors(group), []);
      assert.equal(await live(commandPid), false);
      assert.equal(await live(memberPid), false);
      const receipt = read(f.receipt);
      assert.deepEqual([receipt.complete, receipt.launch, receipt.code, receipt.signal, receipt.cancellation], [true, "started", null, "SIGKILL", "SIGTERM"]);
      const state = read(stateFile);
      assert.deepEqual([state.active.length, state.terminal[0].result.signal], [0, "SIGKILL"]);
    } finally {
      handle.child.kill("SIGTERM");
      await handle.done;
      if (group) killIfAlive(-group);
    }
  });

  test("escalation KILLs the command's own group as a unit and spares a listed process that has left it", bounded, async t => {
    const f = fixture(t);
    const row = join(f.home, "row");
    const { trigger, calls } = fakePs(f, `"$real" "$@" && echo "$(cat '${row}') S 1 Thu Jan  1 00:00:00 1970"; exit`);
    const member = join(f.home, "member");
    const detached = join(f.home, "detached");
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const leader = `
      const { spawn } = require("node:child_process");
      const [tree, member, detached] = process.argv.slice(1);
      for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => {});
      spawn(process.execPath, [tree, "resistant", "", member], { stdio: "ignore" });
      spawn(process.execPath, ["-e", "require('node:fs').writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => {}, 600000)", detached], { detached: true, stdio: "ignore" }).unref();
      setTimeout(() => {}, 600000);
    `;
    const wrapper = start(f, helper, ["run", "--label", "stale listing", "--receipt", f.receipt, "--", process.execPath, "-e", leader, treeFixture, member, detached]);
    let group = 0;
    let outside = 0;
    try {
      await until(() => existsSync(member) && hasPid(detached) && !!read(stateFile).active[0]?.command);
      const { caller, command, runner } = read(stateFile).active[0];
      group = command.group;
      outside = Number(readFileSync(detached, "utf8"));
      const memberPid = Number(readFileSync(member, "utf8"));
      writeFileSync(row, `${outside} ${group}`);
      writeFileSync(trigger, "");
      process.kill(caller.pid, "SIGTERM");
      const result = await wrapper;
      assert.equal(result.code, 137, result.stderr);
      assert.match(readFileSync(calls, "utf8"), /^x/);
      assert.equal(await live(outside), true);
      assert.doesNotMatch(result.stderr, /kill E[A-Z]+/);
      assert.deepEqual(await groupSurvivors(group), []);
      assert.deepEqual([await live(command.pid), await live(memberPid)], [false, false]);
      assert.deepEqual([command.group, runner.group === command.group], [command.pid, false]);
      const receipt = read(f.receipt);
      assert.deepEqual([receipt.complete, receipt.launch, receipt.code, receipt.signal, receipt.cancellation], [true, "started", null, "SIGKILL", "SIGTERM"]);
      assert.equal(read(stateFile).active.length, 0);
    } finally {
      if (group) killIfAlive(-group);
      killIfAlive(outside);
      await wrapper;
    }
  });

  test("a queued waiter whose process listings all fail keeps its place, warns once and runs once after the blocker", bounded, async t => {
    const f = fixture(t);
    const trigger = join(f.home, "trigger");
    const calls = join(f.home, "calls");
    psShim(f, `if [ "$1" = -ax ] && [ -e '${trigger}' ] && "$real" -o args= -p "$PPID" | grep -q 'queue[.]ts'; then printf x >> '${calls}'; ${failingListing}; fi`);
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const release = join(f.home, "release");
    const receipt = join(f.home, "queued.json");
    const command = "const fs=require('node:fs');const t=setInterval(()=>{if(fs.existsSync(process.argv[1]))clearInterval(t)},25)" + lapse;
    const blocker = controlled(f, helper, ["run", "--label", "blocker", "--receipt", f.receipt, "--", process.execPath, "-e", command, release]);
    let queued;
    try {
      await until(() => existsSync(stateFile) && !!read(stateFile).lastStart);
      queued = start(f, queueFixture, ["fifo", "queued", receipt, process.execPath, "-e", append, f.marker]);
      await until(() => read(stateFile).active.some(run => run.label === "queued" && run.waitingAt !== null));
      writeFileSync(trigger, "");
      await until(() => read(receipt).complete || (existsSync(calls) && readFileSync(calls, "utf8").length >= 3));
      await delay(500);
      assert.equal(read(receipt).complete, false);
      assert.equal(existsSync(f.marker), false);
      assert.deepEqual(read(stateFile).active.map(run => [run.label, run.reservedAt !== null]), [["blocker", true], ["queued", false]]);
      writeFileSync(release, "");
      const result = await queued;
      assert.equal(result.code, 0, result.stderr);
      assert.equal(readFileSync(f.marker, "utf8"), "x");
      assert.equal(result.stderr.match(/cannot inspect process groups/g)?.length, 1, result.stderr);
      assert.doesNotMatch(result.stderr, /^\s+at /m);
      assert.deepEqual([read(receipt).complete, read(receipt).launch, read(receipt).code], [true, "started", 0]);
    } finally {
      writeFileSync(release, "");
      await Promise.all([blocker.done, queued]);
    }
    assert.deepEqual(await blocker.done, { code: 0, signal: null });
  });

  test("cleanup ends once the group is empty although every process listing hangs", bounded, async t => {
    const f = fixture(t);
    const hang = join(f.home, "hang");
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    psShim(f, `if [ "$1" = -ax ] && [ -e '${hang}' ]; then exec sleep 300; fi`);
    const command = `const t=setInterval(()=>{if(!${commandRecorded}(process.argv[2]))return;clearInterval(t);require("node:child_process").spawn("sleep",["600"],{stdio:"ignore"}).unref();require("node:fs").writeFileSync(process.argv[1],"")},10)` + lapse;
    const result = await f.run(process.execPath, "-e", command, hang, stateFile);
    const { active, terminal } = read(stateFile);
    assert.deepEqual([result.status, read(f.receipt).code, active, terminal.length], [0, 0, [], 1], result.stderr.toString());
    assert.equal(result.stderr.toString().match(/ETIMEDOUT/g)?.length, 1, result.stderr.toString());
  });

  test("a run ends on cancellation when the check of its runner's identity hangs", bounded, async t => {
    const f = fixture(t);
    const checking = join(f.home, "checking");
    psShim(f, `if [ "$4" = pgid=,lstart= ]; then : > '${checking}'; exec sleep 300; fi`);
    const handle = controlled(f, helper, ["run", "--label", "unit", "--receipt", f.receipt, "--", process.execPath, "-e", append, f.marker]);
    try {
      await until(() => existsSync(checking));
      handle.child.kill("SIGTERM");
      assert.deepEqual(await handle.done, { code: 143, signal: null });
      assert.deepEqual([receiptFields(read(f.receipt)), existsSync(f.marker)], [[true, "not-started", null, null, "SIGTERM"], false]);
    } finally {
      handle.child.kill("SIGKILL");
    }
  });

  test("a SIGTERM during the check of the runner's identity starts nothing", bounded, async t => {
    const f = fixture(t);
    psShim(f, `if [ "$4" = pgid=,lstart= ]; then kill -TERM "$PPID"; fi`);
    const result = await f.run(process.execPath, "-e", append, f.marker);
    assert.deepEqual([result.status, receiptFields(read(f.receipt)), existsSync(f.marker)], [143, [true, "not-started", null, null, "SIGTERM"], false], result.stderr.toString());
  });

  test("canceling the wrapper leaves a descendant in its own session running", bounded, async t => {
    const f = fixture(t);
    const ready = join(f.home, "detached");
    const release = join(f.home, "release");
    const descendant = `
      const fs = require("node:fs");
      const [ready, release, marker] = process.argv.slice(1);
      fs.writeFileSync(ready, "ready");
      const wait = setInterval(() => {
        if (fs.existsSync(release)) {
          fs.writeFileSync(marker, "continued");
          clearInterval(wait);
        }
      }, 25);
      setTimeout(() => clearInterval(wait), 600000).unref();
    `;
    const leader = `
      const { spawn } = require("node:child_process");
      spawn(process.execPath, ["-e", ...process.argv.slice(1)], { detached: true, stdio: "ignore" }).unref();
      setTimeout(() => {}, 600000);
    `;
    const handle = controlled(f, helper, ["run", "--label", "detached", "--receipt", f.receipt, "--", process.execPath, "-e", leader, descendant, ready, release, f.marker]);
    try {
      await until(() => existsSync(ready));
      handle.child.kill("SIGTERM");
      assert.equal((await handle.done).code, 143);
      writeFileSync(release, "");
      await until(() => existsSync(f.marker) && readFileSync(f.marker, "utf8").length > 0);
      assert.equal(readFileSync(f.marker, "utf8"), "continued");
    } finally {
      writeFileSync(release, "");
      handle.child.kill("SIGTERM");
      await handle.done;
    }
  });

  test("runner loss during cancellation returns 1 when the started command result is unknown", bounded, async t => {
    const f = fixture(t);
    const ready = join(f.home, "ready");
    const leader = `
      const fs = require("node:fs");
      const [ready, marker] = process.argv.slice(1);
      process.once("SIGTERM", () => {
        process.kill(process.ppid, "SIGKILL");
        fs.appendFileSync(marker, "handled");
        process.exit(7);
      });
      fs.writeFileSync(ready, "ready");
      setTimeout(() => {}, 600000);
    `;
    const handle = controlled(f, helper, ["run", "--label", "lost runner", "--receipt", f.receipt, "--", process.execPath, "-e", leader, ready, f.marker]);
    await until(() => existsSync(ready));
    handle.child.kill("SIGTERM");
    const result = await handle.done;
    await until(() => existsSync(f.marker) && readFileSync(f.marker, "utf8").length > 0);
    assert.equal(readFileSync(f.marker, "utf8"), "handled");
    const receipt = read(f.receipt);
    assert.deepEqual([receipt.complete, receipt.launch, receipt.code, receipt.signal, receipt.cancellation], [true, "unknown", null, null, "SIGTERM"]);
    assert.deepEqual(result, { code: 1, signal: null });
  });

  test("runner loss during descendant cleanup leaves the caller to TERM the group, KILL it three seconds later and return the leader's result once it is empty", bounded, async t => {
    const outcome = await runnerLostDuringCleanup(t, "KILL");
    assert.deepEqual(outcome.received, ["SIGTERM", "SIGTERM"]);
    assert.deepEqual(receiptFields(outcome.receipt), [true, "started", 17, null, null]);
  });

  test("a runner that dies by SIGALRM during descendant cleanup still leaves the caller to TERM the group, KILL it three seconds later and return the leader's result once it is empty", bounded, async t => {
    const outcome = await runnerLostDuringCleanup(t, "ALRM");
    assert.deepEqual(outcome.received, ["SIGTERM", "SIGTERM"]);
    assert.deepEqual(receiptFields(outcome.receipt), [true, "started", 17, null, null]);
  });

  test("cancellation during the caller's cleanup takeover keeps the grace period and the wait for an empty group, and the leader's result still wins", bounded, async t => {
    const outcome = await runnerLostDuringCleanup(t, "KILL", async (handle, resume) => {
      handle.child.kill("SIGINT");
      resume();
      await delay(500);
      handle.child.kill("SIGTERM");
    });
    assert.deepEqual(receiptFields(outcome.receipt), [true, "started", 17, null, "SIGINT"]);
    assert.deepEqual([outcome.terminal.cancellation, outcome.terminal.result.launch], ["SIGINT", "started"]);
  });

  test("after runner loss the caller TERMs a running leader only once it can check that leader, KILLs the group three seconds later and returns unknown although every process listing fails", bounded, async t => {
    const f = fixture(t);
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const trigger = join(f.home, "trigger");
    const checks = join(f.home, "checks");
    const release = join(f.home, "release");
    psShim(f, `if [ -e '${trigger}' ]; then case "$1 $4" in
      -ax*) ${failingListing};;
      '-p pgid=,lstart=') [ -e '${release}' ] || { printf x >> '${checks}'; ${failingListing}; };;
    esac; fi`);
    const leader = join(f.home, "leader");
    const signals = join(f.home, "signals");
    const handle = controlled(f, helper, ["run", "--label", "lost leader", "--receipt", f.receipt, "--", process.execPath, "-e", timedRecording, leader, signals]);
    let group = 0;
    try {
      await until(() => existsSync(leader) && !!read(stateFile).active[0]?.startedAt);
      const { id, runner, command } = read(stateFile).active[0];
      group = command.group;
      writeFileSync(trigger, "");
      process.kill(runner.pid, "SIGKILL");
      await until(() => existsSync(checks) && readFileSync(checks, "utf8").length >= 2);
      assert.equal(existsSync(signals), false);
      writeFileSync(release, "");
      await until(() => existsSync(signals) && Number(receivedSignals(signals)[0]?.[1]) > 0);
      const termed = Number(receivedSignals(signals)[0][1]);
      await until(async () => !(await live(command.pid)));
      const killed = Date.now();
      assert.ok(killed - termed >= 2900, "KILL " + (killed - termed) + " ms after the caller's TERM");
      assert.deepEqual(await handle.done, { code: 1, signal: null });
      assert.deepEqual(await groupSurvivors(group), []);
      assert.deepEqual(receivedSignals(signals).map(([signal]) => signal), ["SIGTERM"]);
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "unknown", null, null, null]);
      const state = read(stateFile);
      const outcome = state.terminal.find(run => run.id === id);
      assert.deepEqual([state.active.length, outcome?.result.launch, outcome?.commandPid, outcome?.clearedAt], [0, "unknown", group, null]);
    } finally {
      writeFileSync(release, "");
      handle.child.kill("SIGKILL");
      await handle.done;
      if (group) killIfAlive(-group);
    }
  });

  test("after runner loss the caller TERMs and then KILLs a running leader without a warning while only the check of that leader fails", bounded, async t => {
    const f = fixture(t);
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const trigger = join(f.home, "trigger");
    psShim(f, `if [ -e '${trigger}' ] && [ "$4" = pgid=,lstart= ]; then ${failingListing}; fi`);
    const leader = join(f.home, "leader");
    const signals = join(f.home, "signals");
    const errors = join(f.home, "errors");
    const output = openSync(errors, "w");
    const handle = controlled(f, helper, ["run", "--label", "listed leader", "--receipt", f.receipt, "--", process.execPath, "-e", timedRecording, leader, signals], f.options.env, output);
    closeSync(output);
    let group = 0;
    try {
      await until(() => existsSync(leader) && !!read(stateFile).active[0]?.startedAt);
      const { runner, command } = read(stateFile).active[0];
      group = command.group;
      writeFileSync(trigger, "");
      process.kill(runner.pid, "SIGKILL");
      assert.deepEqual(await handle.done, { code: 1, signal: null });
      assert.deepEqual(await groupSurvivors(group), []);
      assert.deepEqual(receivedSignals(signals).map(([signal]) => signal), ["SIGTERM"]);
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "unknown", null, null, null]);
      assert.doesNotMatch(readFileSync(errors, "utf8"), /injected failure/);
    } finally {
      handle.child.kill("SIGKILL");
      await handle.done;
      if (group) killIfAlive(-group);
    }
  });

  test("a final write after the runner confirms an empty group needs no process listing, so a failing caller listing leaves the run finished rather than cleared", bounded, async t => {
    const f = fixture(t);
    psShim(f, `if [ "$1" = -ax ] && "$real" -o args= -p "$PPID" | grep -q -- ' run --label '; then echo 'injected failure' >&2; exit 1; fi`);
    const result = await exec(process.execPath, [helper, "run", "--label", "confirmed", "--receipt", f.receipt, "--", process.execPath, "-e", "process.exitCode = 7"], { ...f.options, encoding: "utf8" });
    assert.equal(result.status, 7, result.stderr);
    const receipt = read(f.receipt);
    assert.deepEqual(receiptFields(receipt), [true, "started", 7, null, null]);
    const status = await start(f, helper, ["status", "--after", "0"]);
    assert.equal(status.code, 0, status.stderr);
    const report = JSON.parse(status.stdout);
    const run = report.terminal.find((entry: { id: string }) => entry.id === receipt.id);
    assert.deepEqual([report.clearedIds, report.active, run?.phase, run?.launch, run?.code, run?.clearedAt], [[], [], "finished", "started", 7, null]);
    assert.deepEqual(run.transitions.map((event: { kind: string }) => event.kind), ["started", "finished"]);
    assert.doesNotMatch(result.stderr, /cannot inspect process groups/);
  });

  test("a final write that must list an unconfirmed group retries failed listings, warns once and ends the run finished rather than cleared", bounded, async t => {
    let calls = "";
    const result = await unlistedGroup(t, (f, member) => {
      const shim = fakePs(f, `[ "$(cat '${join(f.home, "calls")}')" = xxx ] && kill -KILL "$(cat '${member}')"; ${failingListing}`);
      calls = shim.calls;
      return shim.trigger;
    }, { survivor: true });
    assert.equal(readFileSync(calls, "utf8"), "xxx");
    assert.equal(result.stderr.match(/cannot inspect process groups/g)?.length, 1, result.stderr);
  });

  test("a cancellation during a final write's failing listings cuts none of its retries short, and the run ends finished with that cancellation", bounded, async t => {
    let calls = "";
    const result = await unlistedGroup(t, (f, member) => {
      const trigger = join(f.home, "trigger");
      calls = join(f.home, "calls");
      psShim(f, `if [ "$1" = -ax ] && [ -e '${trigger}' ] && "$real" -o args= -p "$PPID" | grep -q 'disconnected[.]mjs' && [ "$(cat '${calls}' 2>/dev/null)" != xxxxx ]; then
        printf x >> '${calls}'
        case "$(cat '${calls}')" in x) kill -TERM "$PPID";; xxxxx) kill -KILL "$(cat '${member}')";; esac
        ${failingListing}
      fi`);
      return trigger;
    }, { survivor: true, cancellation: "SIGTERM" });
    assert.equal(readFileSync(calls, "utf8"), "xxxxx");
    assert.equal(result.stderr.match(/cannot inspect process groups/g)?.length, 1, result.stderr);
  });

  test("after runner loss the caller's own cleanup empties the group and keeps the leader's result although every caller listing fails", bounded, async t => {
    const f = fixture(t);
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const group = join(f.home, "group");
    const lost = join(f.home, "lost");
    psShim(f, `if [ "$1" = -ax ] && [ -e '${group}' ]; then
    parent=$("$real" -o args= -p "$PPID")
    if [ ! -e '${lost}' ] && printf '%s' "$parent" | grep -q -- --runner && grep -q '"code":17' '${stateFile}'; then echo "$PPID" > '${lost}'; kill -KILL "$PPID"; fi
    if printf '%s' "$parent" | grep -q -- ' run --label '; then ${failingListing}; fi
  fi`);
    const member = join(f.home, "member");
    const signals = join(f.home, "signals");
    const leader = `
      const { spawn } = require("node:child_process");
      const fs = require("node:fs");
      const [code, member, signals, group] = process.argv.slice(1);
      spawn(process.execPath, ["-e", code, member, signals], { stdio: "ignore" }).unref();
      const wait = setInterval(() => {
        if (!fs.existsSync(member)) return;
        clearInterval(wait);
        fs.writeFileSync(group, String(process.pid));
        process.exitCode = 17;
      }, 10);
      setTimeout(() => clearInterval(wait), 600000).unref();
    `;
    const handle = controlled(f, helper, ["run", "--label", "takeover listing", "--receipt", f.receipt, "--", process.execPath, "-e", leader, timedRecording, member, signals, group]);
    let pgid = 0;
    try {
      const outcome = await handle.done;
      pgid = existsSync(group) ? Number(readFileSync(group, "utf8")) : 0;
      assert.deepEqual(outcome, { code: 17, signal: null });
      assert.equal(existsSync(lost), true);
      assert.deepEqual(await groupSurvivors(pgid), []);
      const receipt = read(f.receipt);
      assert.deepEqual(receiptFields(receipt), [true, "started", 17, null, null]);
      const state = read(stateFile);
      const ended = state.terminal.find((run: { id: string }) => run.id === receipt.id);
      assert.deepEqual([state.active.length, ended?.result.code, ended?.commandPid, ended?.clearedAt], [0, 17, pgid, null]);
    } finally {
      handle.child.kill("SIGKILL");
      await handle.done;
      const runner = existsSync(stateFile) ? read(stateFile).active[0]?.runner : undefined;
      killIfAlive(runner?.pid);
      if (pgid) killIfAlive(-pgid);
    }
  });

  test("a runner lost after reporting an empty group but before settling leaves a final write that needs no listing, so failing caller listings keep the run finished", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const release = join(f.home, "release");
    const failed = join(f.home, "failed");
    psShim(f, `if [ "$1" = -ax ] && "$real" -o args= -p "$PPID" | grep -q -- ' run --label '; then printf x >> '${failed}'; echo 'injected failure' >&2; exit 1; fi`);
    const leader = "const fs=require('node:fs');const t=setInterval(()=>{if(fs.existsSync(process.argv[1])){clearInterval(t);process.exitCode=7}},10)" + lapse;
    const handle = controlled(f, helper, ["run", "--label", "cleaned then lost", "--receipt", f.receipt, "--", process.execPath, "-e", leader, release]);
    const attempting = (pid: number) => readdirSync(store).some(name => name.startsWith(`lock.new-${pid}-`));
    let held = false;
    let runnerPid = 0;
    let group = 0;
    try {
      await until(() => existsSync(stateFile) && !!read(stateFile).active[0]?.startedAt);
      const { id, runner, commandPid } = read(stateFile).active[0];
      runnerPid = runner.pid;
      group = commandPid;
      await holdStateLock(f);
      held = true;
      writeFileSync(release, "");
      await until(() => attempting(runner.pid));
      process.kill(runner.pid, "SIGKILL");
      await until(async () => !(await live(runner.pid)));
      runnerPid = 0;
      releaseStateLock(lock);
      held = false;
      const outcome = await handle.done;
      assert.deepEqual(outcome, { code: 7, signal: null });
      assert.equal(existsSync(failed), false);
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "started", 7, null, null]);
      const state = read(stateFile);
      const ended = state.terminal.find((run: { id: string }) => run.id === id);
      assert.deepEqual([state.active.length, ended?.result.code, ended?.clearedAt], [0, 7, null]);
    } finally {
      if (held) releaseStateLock(lock);
      writeFileSync(release, "");
      handle.child.kill("SIGKILL");
      await handle.done;
      killIfAlive(runnerPid);
      if (group) killIfAlive(-group);
    }
  });

  test("a final write that must list an unconfirmed group moves the run to terminal when a reused process group has a different leader start identity", bounded, async t => {
    await unlistedGroup(t, f => {
      const trigger = join(f.home, "trigger");
      reusePid(f, trigger);
      psShim(f, `if [ "$1" = -ax ] && [ -e '${trigger}' ]; then p=$(cat '${trigger}'); "$real" "$@" | awk -v p="$p" '$1 != p'; echo "$p $p S 1 Thu Jan  1 00:00:00 1970"; echo "999999 $p S 1 Thu Jan  1 00:00:00 1970"; exit; fi`);
      return trigger;
    });
  });

  test("the queue launcher reruns the command only after status 125 with a complete not-started receipt", { ...bounded, concurrency: true }, async t => {
    const queueLauncher = fileURLToPath(new URL("../scripts/heavy-launch.sh", import.meta.url));
    const gated = "const fs=require('node:fs');fs.appendFileSync(process.argv[1],'x');const t=setInterval(()=>{if(fs.existsSync(process.argv[2]))clearInterval(t)},25)" + lapse;
    const prepare = (t: TestContext) => {
      const f = fixture(t);
      const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
      const launch = (argv: string[]) => ["run", "--label", "unit", "--receipt", f.receipt, "--", ...argv];
      const decide = async (status: number, argv: string[]) => {
        const directory = mkdtempSync(join(f.home, "decide-"));
        const decided = join(directory, "receipt.json");
        const env = { ...f.options.env, PATH: nodeShim(directory, refusedHelper(status, `cp "$HOME/receipt.json" "$2"`)) };
        const result = await exec("/bin/sh", [queueLauncher, "--label", "unit", "--receipt", decided, "--", ...argv], { ...f.options, env, encoding: "utf8" });
        return [result.status, result.stderr];
      };
      const receipt = () => [read(f.receipt).complete, read(f.receipt).launch, read(f.receipt).cancellation];
      return { f, stateFile, launch, decide, receipt };
    };
    const lose = async (t: TestContext, killed: "caller" | "runner") => {
      const { f, stateFile, launch, decide, receipt } = prepare(t);
      const release = join(f.home, "release");
      const argv = [process.execPath, "-e", gated, f.marker, release];
      const caller = controlled(f, helper, launch(argv));
      let group = 0;
      try {
        await until(() => existsSync(f.marker) && !!read(stateFile).active[0]?.command);
        const { runner, command } = read(stateFile).active[0];
        group = command.group;
        process.kill(killed === "caller" ? caller.child.pid! : runner.pid, "SIGKILL");
        writeFileSync(release, "");
        const exit = await caller.done;
        await until(async () => !(await live(runner.pid)));
        return { exit, receipt, decide: (status: number) => decide(status, argv), runs: () => readFileSync(f.marker, "utf8") };
      } finally {
        writeFileSync(release, "");
        caller.child.kill("SIGKILL");
        await caller.done;
        if (group) killIfAlive(-group);
      }
    };
    await Promise.all([
      t.test("a definite pre-start failure reruns the command once, reports the reason and returns the rerun's status", async t => {
        const { f, launch, decide, receipt } = prepare(t);
        writeFileSync(join(f.home, ".local"), "");
        const argv = [process.execPath, "-e", append + "process.exitCode = 3", f.marker];
        assert.equal((await start(f, helper, launch(argv))).code, 125);
        assert.deepEqual([receipt(), existsSync(f.marker)], [[true, "not-started", null], false]);
        assert.deepEqual(await decide(125, argv), [3, "heavy-run queue unavailable: " + read(f.receipt).reason + "\n"]);
        assert.equal(readFileSync(f.marker, "utf8"), "x");
      }),
      t.test("a child exit of 125 is not rerun", async t => {
        const { f, launch, decide, receipt } = prepare(t);
        const argv = [process.execPath, "-e", append + "process.exitCode = 125", f.marker];
        assert.equal((await start(f, helper, launch(argv))).code, 125);
        assert.deepEqual(receipt(), [true, "started", null]);
        assert.deepEqual(await decide(125, argv), [125, ""]);
        assert.equal(readFileSync(f.marker, "utf8"), "x");
      }),
      t.test("an incomplete receipt left by a killed caller is not rerun", async t => {
        const outcome = await lose(t, "caller");
        assert.deepEqual([outcome.exit, outcome.receipt()], [{ code: null, signal: "SIGKILL" }, [false, undefined, undefined]]);
        assert.deepEqual(await outcome.decide(125), [125, ""]);
        assert.equal(outcome.runs(), "x");
      }),
      t.test("a cancellation before launch is not rerun at its signal status or at 125", async t => {
        const { f, stateFile, launch, decide, receipt } = prepare(t);
        const blocker = controlled(f, helper, ["run", "--label", "blocker", "--receipt", join(f.home, "blocker.json"), "--", process.execPath, "-e", "setTimeout(()=>{},600000)"]);
        let waiter: ReturnType<typeof controlled> | undefined;
        try {
          await until(() => existsSync(stateFile) && !!read(stateFile).lastStart);
          const argv = [process.execPath, "-e", append, f.marker];
          waiter = controlled(f, helper, launch(argv));
          await until(() => read(stateFile).active.some(run => run.label === "unit" && run.waitingAt !== null));
          waiter.child.kill("SIGTERM");
          assert.deepEqual(await waiter.done, { code: 143, signal: null });
          assert.deepEqual(receipt(), [true, "not-started", "SIGTERM"]);
          assert.deepEqual([await decide(143, argv), await decide(125, argv)], [[143, ""], [125, ""]]);
          assert.equal(existsSync(f.marker), false);
        } finally {
          waiter?.child.kill("SIGTERM");
          blocker.child.kill("SIGTERM");
          await Promise.all([blocker.done, waiter?.done]);
        }
      }),
      t.test("an unknown launch after runner loss is not rerun at status 1 or at 125", async t => {
        const outcome = await lose(t, "runner");
        assert.deepEqual([outcome.exit, outcome.receipt()], [{ code: 1, signal: null }, [true, "unknown", null]]);
        assert.deepEqual([await outcome.decide(1), await outcome.decide(125)], [[1, ""], [125, ""]]);
        assert.equal(outcome.runs(), "x");
      })
    ]);
  });

  test("interrupting a running process tree leaves a concurrently wrapped command running", bounded, async t => {
    const f = fixture(t);
    const statePath = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const release = join(f.home, "release");
    const ready = join(f.home, "ready");
    const member = join(f.home, "member");
    const treeReceipt = join(f.home, "tree.json");
    const peer = controlled(f, helper, ["run", "--label", "peer", "--receipt", f.receipt, "--", process.execPath, "-e", releasedPeer, release, f.marker]);
    try {
      await until(() => existsSync(statePath) && !!read(statePath).lastStart);
      const tree = controlled(f, queueFixture, ["overlap", "tree", treeReceipt, process.execPath, treeFixture, "active", ready, member]);
      try {
        await until(() => existsSync(ready));
        tree.child.kill("SIGTERM");
        assert.deepEqual(await tree.done, { code: 143, signal: null });
        assert.equal(await live(Number(readFileSync(member, "utf8"))), false);
        const remaining = read(statePath).active;
        assert.deepEqual(remaining.map(run => run.label), ["peer"]);
        assert.equal(await live(remaining[0].commandPid), true);
        assert.equal(read(treeReceipt).cancellation, "SIGTERM");
      } finally {
        tree.child.kill("SIGTERM");
        await tree.done;
      }
    } finally {
      writeFileSync(release, "");
      assert.deepEqual(await peer.done, { code: 0, signal: null });
    }
    assert.equal(readFileSync(f.marker, "utf8"), "finished");
    assert.equal(read(f.receipt).cancellation, null);
  });

  test("reconciliation distinguishes reused identities, orphan command groups, unrecorded groups, missing observations and lost results", () => {
    const make = (id: string, pid: number) => ({ id, transitions: [], caller: { pid, group: 3, start: "old" }, runner: { pid: pid + 1, group: pid + 1, start: "old" },
      commandPid: pid + 2, command: { pid: pid + 2, group: pid + 2, start: "old" }, result: null });
    const known = { code: 17, signal: null, launch: "started", reason: null };
    const state = { ...emptyState(), active: [make("reuse", 50), make("absent", 60), make("survivor", 70), make("runner", 80),
      make("unrecorded", 90), make("reused command", 100), make("unidentified", 110), make("leader", 120)], terminal: [] };
    state.active[1].result = known;
    Object.assign(state.active[4], { commandPid: null, command: null });
    state.active[6].command = null;
    const original = JSON.stringify(state);
    assert.throws(() => reconcile(state, () => { throw new Error("cannot inspect processes"); }), /cannot inspect/);
    assert.equal(JSON.stringify(state), original);
    let reads = 0;
    const observe = () => {
      reads++;
      return [
        { pid: 50, group: 20, start: "new" }, { pid: 51, group: 51, start: "new" },
        { pid: 99, group: 72, start: "x" }, { pid: 81, group: 81, start: "old" }, { pid: 95, group: 91, start: "x" },
        { pid: 102, group: 102, start: "new" }, { pid: 103, group: 102, start: "x" }, { pid: 113, group: 112, start: "x" },
        { pid: 122, group: 122, start: "old" }
      ];
    };
    assert.deepEqual(reconcile(state, observe, 1000).map(r => r.id), ["reuse", "absent", "unrecorded", "reused command"]);
    assert.equal(reads, 1);
    assert.deepEqual(state.active.map(r => [r.id, r.ownership]), [["survivor", "unconfirmed surviving group"], ["runner", null],
      ["unidentified", "unconfirmed surviving group"], ["leader", null]]);
    assert.equal(state.terminal[0].result.launch, "unknown");
    assert.equal(state.terminal[0].clearedAt, 1000);
    assert.equal(state.terminal[1].result, known);
    assert.deepEqual(reconcile(state, observe), []);
  });

  test("reconciliation keeps a run whose runner PID now names another process while the command's recorded group has members", () => {
    const make = (id: string, pid: number) => ({ id, transitions: [], caller: { pid, group: pid, start: "old" }, runner: { pid: pid + 1, group: pid + 1, start: "old" },
      commandPid: pid + 2, command: { pid: pid + 2, group: pid + 2, start: "old" }, result: null });
    const state = { ...emptyState(), active: [make("leader", 50), make("member", 60)], terminal: [] };
    const observe = () => [
      { pid: 51, group: 51, start: "new" }, { pid: 52, group: 52, start: "old" },
      { pid: 61, group: 61, start: "new" }, { pid: 63, group: 62, start: "x" }
    ];
    assert.deepEqual(reconcile(state, observe, 1000).map(r => r.id), []);
    assert.deepEqual(state.active.map(r => r.id), ["leader", "member"]);
  });

  for (const mode of ["identity", "store"]) {
    test("registration failure at the launch barrier prevents permission: " + mode, bounded, async t => {
      const f = fixture(t);
      const result = await exec(process.execPath, [recoveryFixture, mode, f.receipt, f.marker], f.options);
      assert.equal(result.status, 125, result.stderr.toString());
      assert.equal(existsSync(f.marker), false);
      assert.equal(read(f.receipt).launch, "not-started");
      assert.deepEqual((await snapshot(f)).state.active, []);
    });
  }

  test("registration that meets a held state lock keeps its reservation and starts the command once the lock frees", bounded, async t => {
    const f = fixture(t);
    const result = await exec(process.execPath, [recoveryFixture, "held", f.receipt, f.marker], f.options);
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(readFileSync(f.marker, "utf8"), "x");
    assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch, read(f.receipt).code], [true, "started", 0]);
    const { state } = await snapshot(f);
    assert.deepEqual(state.active, []);
    assert.deepEqual(state.terminal.map(run => [run.label, run.result.launch, run.runner !== null, run.finishedAt !== null]), [["registration", "started", true, true]]);
  });

  test("runner death while registration waits on a held state lock aborts registration, returns 125 not-started with runner null, and exits without lingering", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const runnerFile = join(f.home, "runner");
    const returnedFile = join(f.home, "returned");
    const wrapperScript = join(f.home, "disconnect-registration.mjs");
    writeFileSync(wrapperScript, `import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { run } from ${JSON.stringify(pathToFileURL(helper).href)};
const [receipt, marker, runnerFile, returnedFile, ownerPid] = process.argv.slice(2);
const lock = join(homedir(), ".local/state/agents-kit/heavy-runs/lock");
const code = await run({ label: "held registration disconnect", receipt, argv: [process.execPath, "-e", "require('node:fs').writeFileSync(process.argv[1],'started')", marker] }, { barrier: async (stage, pid) => {
  if (stage !== "ready") return;
  const staged = join(homedir(), "held-lock");
  mkdirSync(staged);
  writeFileSync(join(staged, "owner.json"), JSON.stringify({ pid: Number(ownerPid), at: new Date().toISOString(), token: "held" }));
  renameSync(staged, lock);
  writeFileSync(runnerFile, String(pid));
} });
process.exitCode = code;
writeFileSync(returnedFile, String(code));
`);
    const handle = controlled(f, wrapperScript, [f.receipt, f.marker, runnerFile, returnedFile, String(process.pid)]);
    let held = false;
    let runnerPid = 0;
    try {
      const attempts = () => readdirSync(store).filter(name => name.startsWith(`lock.new-${handle.child.pid}-`));
      await until(() => hasPid(runnerFile) && attempts().length > 0);
      held = true;
      runnerPid = Number(readFileSync(runnerFile, "utf8"));
      const [first] = attempts();
      process.kill(runnerPid, "SIGKILL");
      await until(async () => !(await live(runnerPid)));
      runnerPid = 0;
      await until(() => existsSync(returnedFile) && readFileSync(returnedFile, "utf8").length > 0);
      assert.equal(Number(readFileSync(returnedFile, "utf8")), 125);
      assert.equal(existsSync(join(store, first)), false);
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "not-started", null, null, null]);
      assert.equal(read(stateFile).active[0]?.runner, null);
      assert.deepEqual(await handle.done, { code: 125, signal: null });
      releaseStateLock(lock);
      held = false;
      await delay(200);
      assert.equal(existsSync(f.marker), false);
      const beforeReconcile = read(stateFile);
      assert.equal(beforeReconcile.active.length, 1);
      assert.equal(beforeReconcile.active[0].runner, null);
      const after = await snapshot(f);
      assert.equal(after.cleared.length, 1);
      assert.deepEqual(after.state.active, []);
      assert.deepEqual(after.state.terminal.map(run => [run.label, run.runner, run.result.launch]), [["held registration disconnect", null, "not-started"]]);
    } finally {
      if (held) releaseStateLock(lock);
      killIfAlive(runnerPid);
      handle.child.kill("SIGKILL");
      await handle.done;
    }
  });

  test("runner death while registration waits on a held state lock releases cleanly into a not-started terminal record when the lock frees during conclude", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const runnerFile = join(f.home, "runner");
    const wrapperScript = join(f.home, "disconnect-registration-conclude.mjs");
    writeFileSync(wrapperScript, `import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { run } from ${JSON.stringify(pathToFileURL(helper).href)};
const [receipt, marker, runnerFile, ownerPid] = process.argv.slice(2);
const lock = join(homedir(), ".local/state/agents-kit/heavy-runs/lock");
process.exitCode = await run({ label: "held registration conclude", receipt, argv: [process.execPath, "-e", "require('node:fs').writeFileSync(process.argv[1],'started')", marker] }, { barrier: async (stage, pid) => {
  if (stage !== "ready") return;
  const staged = join(homedir(), "held-lock");
  mkdirSync(staged);
  writeFileSync(join(staged, "owner.json"), JSON.stringify({ pid: Number(ownerPid), at: new Date().toISOString(), token: "held" }));
  renameSync(staged, lock);
  writeFileSync(runnerFile, String(pid));
} });
`);
    const handle = controlled(f, wrapperScript, [f.receipt, f.marker, runnerFile, String(process.pid)]);
    let held = false;
    let runnerPid = 0;
    try {
      const attempts = () => readdirSync(store).filter(name => name.startsWith(`lock.new-${handle.child.pid}-`));
      await until(() => hasPid(runnerFile) && attempts().length > 0);
      held = true;
      runnerPid = Number(readFileSync(runnerFile, "utf8"));
      const [first] = attempts();
      process.kill(runnerPid, "SIGKILL");
      await until(async () => !(await live(runnerPid)));
      runnerPid = 0;
      await until(() => attempts().some(name => name !== first));
      assert.equal(existsSync(join(store, first)), false);
      releaseStateLock(lock);
      held = false;
      assert.deepEqual(await handle.done, { code: 125, signal: null });
      assert.equal(existsSync(f.marker), false);
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "not-started", null, null, null]);
      const state = read(stateFile);
      assert.deepEqual(state.active, []);
      assert.deepEqual(state.terminal.map(run => [run.label, run.runner, run.result.launch]), [["held registration conclude", null, "not-started"]]);
    } finally {
      if (held) releaseStateLock(lock);
      killIfAlive(runnerPid);
      handle.child.kill("SIGKILL");
      await handle.done;
    }
  });

  test("a SIGINT that arrives with the runner's death before permission is recorded as a cancellation", bounded, async t => {
    const f = fixture(t);
    const script = join(f.home, "interrupted-registration.mjs");
    writeFileSync(script, `import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const { fork } = childProcess;
let exited;
childProcess.fork = (...args) => {
  const child = fork(...args);
  exited = new Promise(resolve => child.once("exit", resolve));
  let events = 0;
  for (const event of ["exit", "disconnect"]) child.once(event, () => { if (++events === 2) process.kill(process.pid, "SIGINT"); });
  return child;
};
syncBuiltinESMExports();
const { run } = await import(${JSON.stringify(pathToFileURL(helper).href)});
const [receipt, marker] = process.argv.slice(2);
process.exitCode = await run({ label: "interrupted", receipt, argv: [process.execPath, "-e", "require('node:fs').writeFileSync(process.argv[1],'started')", marker] }, { barrier: async (stage, pid) => {
  if (stage !== "ready") return;
  process.kill(pid, "SIGKILL");
  await exited;
} });
`);
    const result = await start(f, script, [f.receipt, f.marker]);
    assert.deepEqual([result.code, existsSync(f.marker)], [130, false], result.stderr);
    assert.deepEqual(receiptFields(read(f.receipt)), [true, "not-started", null, null, "SIGINT"]);
    assert.equal(read(join(f.home, ".local/state/agents-kit/heavy-runs/state.json")).terminal[0].cancellation, "SIGINT");
  });

  test("runner death at the registered barrier before start permission returns 125 not-started", bounded, async t => {
    const f = fixture(t);
    const wrapperScript = join(f.home, "disconnect-registered.mjs");
    writeFileSync(wrapperScript, `import { run } from ${JSON.stringify(pathToFileURL(helper).href)};
const [receipt, marker] = process.argv.slice(2);
process.exitCode = await run({ label: "registered disconnect", receipt, argv: [process.execPath, "-e", "require('node:fs').writeFileSync(process.argv[1],'started')", marker] }, { barrier: async (stage, pid) => {
  if (stage !== "registered") return;
  process.kill(pid, "SIGKILL");
  for (let attempt = 0; attempt < 200; attempt++) {
    try { process.kill(pid, 0); } catch { break; }
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  await new Promise(resolve => setTimeout(resolve, 50));
} });
`);
    const result = await exec(process.execPath, [wrapperScript, f.receipt, f.marker], f.options);
    assert.equal(result.status, 125, result.stderr.toString());
    assert.equal(existsSync(f.marker), false);
    assert.deepEqual(receiptFields(read(f.receipt)), [true, "not-started", null, null, null]);
    const { state } = await snapshot(f);
    assert.deepEqual(state.active, []);
    assert.deepEqual(state.terminal.map(run => [run.label, run.result.launch]), [["registered disconnect", "not-started"]]);
  });

  for (const { loss, lose } of [
    { loss: "vanishes", lose: "rmSync(state);" },
    { loss: "loses its runner", lose: "const stored = JSON.parse(readFileSync(state, 'utf8')); stored.active[0].runner = null; writeFileSync(state, JSON.stringify(stored));" }
  ]) {
    test(`a runner whose queue entry ${loss} after registration starts nothing, and the run returns 1 unknown without leaving signal handlers`, bounded, async t => {
      const f = fixture(t);
      const wrapperScript = join(f.home, "lost-registration.mjs");
      writeFileSync(wrapperScript, `import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { run } from ${JSON.stringify(pathToFileURL(helper).href)};
const [state, receipt, ...argv] = process.argv.slice(2);
process.exitCode = await run({ label: "lost registration", receipt, argv }, { barrier: async stage => {
  if (stage === "registered") { ${lose} }
} });
console.log(["SIGINT", "SIGTERM", "SIGHUP"].map(signal => process.listenerCount(signal)).join());
`);
      const result = await start(f, wrapperScript, [join(f.home, ".local/state/agents-kit/heavy-runs/state.json"), f.receipt, process.execPath, "-e", append, f.marker]);
      assert.deepEqual([result.code, result.stdout, existsSync(f.marker)], [1, "0,0,0\n", false], result.stderr);
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "unknown", null, null, null]);
    });
  }

  test("external SIGTERM while registration waits on a held state lock aborts registration, collects the inert runner, returns 143 with runner null, and leaves no orphaned write after lock release", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const runnerFile = join(f.home, "runner");
    const wrapperScript = join(f.home, "cancel-held-registration.mjs");
    writeFileSync(wrapperScript, `import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { run } from ${JSON.stringify(pathToFileURL(helper).href)};
const [receipt, marker, runnerFile, ownerPid] = process.argv.slice(2);
const lock = join(homedir(), ".local/state/agents-kit/heavy-runs/lock");
process.exitCode = await run({ label: "held registration sigterm", receipt, argv: [process.execPath, "-e", "require('node:fs').writeFileSync(process.argv[1],'started')", marker] }, { barrier: async (stage, pid) => {
  if (stage !== "ready") return;
  const staged = join(homedir(), "held-lock");
  mkdirSync(staged);
  writeFileSync(join(staged, "owner.json"), JSON.stringify({ pid: Number(ownerPid), at: new Date().toISOString(), token: "held" }));
  renameSync(staged, lock);
  writeFileSync(runnerFile, String(pid));
} });
`);
    const handle = controlled(f, wrapperScript, [f.receipt, f.marker, runnerFile, String(process.pid)]);
    let held = false;
    let runnerPid = 0;
    try {
      const attempts = () => readdirSync(store).filter(name => name.startsWith(`lock.new-${handle.child.pid}-`));
      await until(() => hasPid(runnerFile) && attempts().length > 0);
      held = true;
      runnerPid = Number(readFileSync(runnerFile, "utf8"));
      const [first] = attempts();
      handle.child.kill("SIGTERM");
      assert.deepEqual(await handle.done, { code: 128 + constants.signals.SIGTERM, signal: null });
      await until(async () => !(await live(runnerPid)));
      runnerPid = 0;
      assert.equal(existsSync(join(store, first)), false);
      assertNoStagedLock(store);
      assert.equal(existsSync(f.marker), false);
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "not-started", null, null, "SIGTERM"]);
      assert.equal(read(stateFile).active[0]?.runner, null);
      releaseStateLock(lock);
      held = false;
      await delay(200);
      const beforeReconcile = read(stateFile);
      assert.equal(beforeReconcile.active.length, 1);
      assert.equal(beforeReconcile.active[0].runner, null);
      const after = await snapshot(f);
      assert.equal(after.cleared.length, 1);
      assert.deepEqual(after.state.active, []);
      assert.deepEqual(after.state.terminal.map(run => [run.label, run.runner, run.result.launch]), [["held registration sigterm", null, "not-started"]]);
    } finally {
      if (held) releaseStateLock(lock);
      killIfAlive(runnerPid);
      handle.child.kill("SIGKILL");
      await handle.done;
    }
  });

  test("a cancelled not-started run returns when its final write meets a held lock and a stalled ps", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const runnerFile = join(f.home, "runner");
    const stall = join(f.home, "stall");
    const answer = join(f.home, "answer");
    psShim(f, `if [ "$4" = etime= ] && [ -e '${stall}' ]; then ${holdShell(answer)}; fi`);
    const wrapperScript = join(f.home, "stalled-final-write.mjs");
    writeFileSync(wrapperScript, `import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { run } from ${JSON.stringify(pathToFileURL(helper).href)};
const [receipt, marker, runnerFile, ownerPid] = process.argv.slice(2);
process.exitCode = await run({ label: "stalled final write", receipt, argv: [process.execPath, "-e", "require('node:fs').writeFileSync(process.argv[1],'started')", marker] }, { barrier: async (stage, pid) => {
  if (stage !== "ready") return;
  const staged = join(homedir(), "held-lock");
  mkdirSync(staged);
  writeFileSync(join(staged, "owner.json"), JSON.stringify({ pid: Number(ownerPid), at: new Date().toISOString(), token: "held" }));
  renameSync(staged, join(homedir(), ".local/state/agents-kit/heavy-runs/lock"));
  writeFileSync(runnerFile, String(pid));
} });
`);
    const handle = controlled(f, wrapperScript, [f.receipt, f.marker, runnerFile, String(process.pid)]);
    let held = false;
    let runnerPid = 0;
    try {
      await until(() => hasPid(runnerFile) && readdirSync(store).some(name => name.startsWith(`lock.new-${handle.child.pid}-`)));
      held = true;
      runnerPid = Number(readFileSync(runnerFile, "utf8"));
      writeFileSync(stall, "");
      handle.child.kill("SIGTERM");
      assert.deepEqual(await handle.done, { code: 128 + constants.signals.SIGTERM, signal: null });
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "not-started", null, null, "SIGTERM"]);
    } finally {
      writeFileSync(answer, "");
      if (held) releaseStateLock(lock);
      killIfAlive(runnerPid);
      handle.child.kill("SIGKILL");
      await handle.done;
    }
  });

  test("a registration release that finds the caller's owner record nowhere lets the run finish once another process returns that record", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const claimed = claimedRelease(f, join(f.home, "started"), "require('node:fs').writeFileSync(process.argv[1], String(process.pid)); process.exitCode = 23");
    try {
      await until(() => hasJson(claimed.restored) && hasJson(claimed.pids));
      assertRestoredCallerRecord(claimed);
      assert.deepEqual(await claimed.handle.done, { code: 23, signal: null });
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "started", 23, null, null]);
      const { state, cleared } = await snapshot(f);
      assert.deepEqual([cleared, state.active], [[], []]);
      assert.deepEqual(state.terminal.map(run => [run.label, run.clearedAt, run.finishedAt !== null, run.result]),
        [["claimed release", null, true, { launch: "started", code: 23, signal: null, reason: null }]]);
      assert.equal(existsSync(join(store, "lock")), false);
    } finally {
      await claimed.stop();
    }
  });

  for (const [signal, status] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]] as const) {
    test("a caller cancelled by " + signal + " while another process holds its registration's owner record ends with the signal status and records the cancellation once that record returns", bounded, async t => {
      const f = fixture(t);
      const go = join(f.home, "go");
      const claimed = claimedRelease(f, go, "require('node:fs').writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => {}, 600000)");
      try {
        await until(() => claimed.commandGroup() > 0);
        const group = claimed.commandGroup();
        claimed.handle.child.kill(signal);
        await until(async () => (await groupSurvivors(group)).length === 0);
        assert.equal(existsSync(claimed.restored), false);
        writeFileSync(go, "");
        await until(() => hasJson(claimed.restored) && hasJson(claimed.pids));
        assertRestoredCallerRecord(claimed);
        assert.deepEqual(await claimed.handle.done, { code: status, signal: null });
        assert.deepEqual(receiptFields(read(f.receipt)), [true, "started", null, signal, signal]);
        const { state, cleared } = await snapshot(f);
        assert.deepEqual([cleared, state.active], [[], []]);
        assert.deepEqual(state.terminal.map(run => [run.label, run.clearedAt, run.cancellation, run.result]),
          [["claimed release", null, signal, { launch: "started", code: null, signal, reason: null }]]);
      } finally {
        await claimed.stop();
      }
    });
  }

  test("a new run reports and clears an abandoned pre-permission registration exactly once", bounded, async t => {
    const f = fixture(t);
    const first = await exec(process.execPath, [barrier, "registered", join(f.home, "old"), f.marker, join(f.home, "runner")], f.options);
    assert.equal(first.signal, "SIGKILL");
    assert.equal(existsSync(f.marker), false);
    const next = await f.run(process.execPath, "-e", "process.exitCode=3");
    assert.equal(next.status, 3, next.stderr.toString());
    assert.match(next.stderr.toString(), /heavy-run cleared: barrier/);
    const after = await snapshot(f);
    assert.deepEqual(after.cleared, []);
    assert.equal(after.state.terminal.filter(r => r.label === "barrier" && r.clearedAt !== null).length, 1);
  });

  test("orphan runner and surviving command group hold the queue until the last member exits", bounded, async t => {
    const f = fixture(t);
    const ready = join(f.home, "ready");
    const release = join(f.home, "release");
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const code = "const fs=require('node:fs');fs.writeFileSync(process.argv[1], 'ready');const t=setInterval(()=>{if(fs.existsSync(process.argv[2]))clearInterval(t)},25)" + lapse;
    const first = controlled(f, helper, ["run", "--label", "first", "--receipt", f.receipt, "--", process.execPath, "-e", code, ready, release]);
    try {
      await until(() => existsSync(ready) && !!read(stateFile).lastStart);
      first.child.kill("SIGKILL");
      await first.done;
      const orphan = await snapshot(f);
      assert.deepEqual(orphan.cleared, []);
      assert.equal(orphan.state.active[0].label, "first");
      process.kill(orphan.state.active[0].runner.pid, "SIGKILL");
      const reader = await snapshot(f);
      assert.deepEqual(reader.cleared, []);
      assert.equal(reader.state.active[0].label, "first");
      const next = start(f, queueFixture, ["fifo", "second", join(f.home, "second.json"), process.execPath, "-e", append, f.marker]);
      await until(() => read(stateFile).active.some(r => r.label === "second" && r.waitingAt !== null));
      assert.equal(existsSync(f.marker), false);
      writeFileSync(release, "");
      const result = await next;
      assert.equal(result.code, 0, result.stderr);
      assert.match(result.stderr, /heavy-run cleared: first/);
      assert.equal(readFileSync(f.marker, "utf8"), "x");
      const ended = await snapshot(f);
      assert.deepEqual(ended.cleared, []);
      const cleared = ended.state.terminal.find(r => r.label === "first");
      assert.equal(cleared.result.launch, "unknown");
      assert.equal(cleared.finishedAt, null);
    } finally {
      writeFileSync(release, "");
      first.child.kill("SIGTERM");
      await first.done;
    }
  });

  test("runner loss before its start write leaves the caller to TERM the group named by the started message, return unknown once it is empty and record that group", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const ready = join(f.home, "ready");
    const signals = join(f.home, "signals");
    const command = "const fs=require('node:fs');process.on('SIGTERM',()=>{fs.writeFileSync(process.argv[2],'SIGTERM');process.exit(0)});fs.writeFileSync(process.argv[1],String(process.pid));setTimeout(()=>{},600000)";
    const handle = controlled(f, heldStartFixture, [f.receipt, process.execPath, "-e", command, ready, signals]);
    let held = true;
    let leader = 0;
    try {
      await until(() => hasPid(ready));
      leader = Number(readFileSync(ready, "utf8"));
      const { id, runner } = read(stateFile).active[0];
      await until(() => readdirSync(store).some(name => name.startsWith(`lock.new-${runner.pid}-`)));
      await delay(200);
      assert.deepEqual([read(stateFile).active[0].startedAt, read(stateFile).active[0].commandPid], [null, null]);
      process.kill(runner.pid, "SIGKILL");
      releaseStateLock(lock);
      held = false;
      assert.deepEqual(await handle.done, { code: 1, signal: null });
      assert.deepEqual([await groupSurvivors(leader), await live(leader)], [[], false]);
      assert.equal(readFileSync(signals, "utf8"), "SIGTERM");
      assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch], [true, "unknown"]);
      const state = read(stateFile);
      assert.deepEqual(state.active, []);
      const outcome = state.terminal.find(run => run.id === id);
      assert.deepEqual([outcome?.result.launch, outcome?.commandPid], ["unknown", leader]);
    } finally {
      if (held) releaseStateLock(lock);
      await handle.done;
      killIfAlive(leader);
    }
  });

  test("a caller killed at its first takeover listing after runner loss before the start write leaves the group recorded without a start, so status keeps the run until the group empties", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const arm = join(f.home, "arm");
    const fired = join(f.home, "fired");
    psShim(f, `if [ "$1" = -ax ] && [ -e '${arm}' ] && [ "$PPID" = "$(cat '${arm}')" ]; then mv '${arm}' '${fired}'; kill -KILL "$PPID"; exit 1; fi`);
    const leader = join(f.home, "leader");
    const signals = join(f.home, "signals");
    const handle = controlled(f, heldStartFixture, [f.receipt, process.execPath, "-e", timedRecording, leader, signals]);
    let held = true;
    let runnerPid = 0;
    let leaderPid = 0;
    try {
      await until(() => hasPid(leader) && existsSync(stateFile) && !!read(stateFile).active[0]?.runner);
      leaderPid = Number(readFileSync(leader, "utf8"));
      const { id, runner } = read(stateFile).active[0];
      runnerPid = runner.pid;
      await until(() => readdirSync(store).some(name => name.startsWith(`lock.new-${runnerPid}-`)));
      const before = read(stateFile);
      assert.deepEqual([before.active[0].commandPid, before.active[0].startedAt], [null, null]);
      process.kill(runnerPid, "SIGKILL");
      writeFileSync(arm, String(handle.child.pid));
      releaseStateLock(lock);
      held = false;
      assert.deepEqual(await handle.done, { code: null, signal: "SIGKILL" });
      assert.equal(existsSync(fired), true);
      assert.equal(existsSync(signals), false);
      assert.equal(read(f.receipt).complete, false);
      const state = read(stateFile);
      assert.deepEqual(state.active.map(run => [run.id, run.commandPid, run.command?.pid, run.startedAt]), [[id, leaderPid, leaderPid, null]]);
      assert.deepEqual(state.lastStart, before.lastStart);
      const surviving = await snapshot(f);
      assert.deepEqual([surviving.cleared, surviving.state.active.map(run => run.id)], [[], [id]]);
      process.kill(-leaderPid, "SIGKILL");
      await until(async () => (await groupSurvivors(leaderPid)).length === 0);
      const emptied = await snapshot(f);
      assert.deepEqual([emptied.cleared.map(run => run.id), emptied.state.active], [[id], []]);
      const cleared = emptied.state.terminal.find(run => run.id === id);
      assert.deepEqual([cleared?.result.launch, cleared?.startedAt, cleared?.clearedAt !== null], ["unknown", null, true]);
    } finally {
      if (held) releaseStateLock(lock);
      handle.child.kill("SIGKILL");
      await handle.done;
      killIfAlive(runnerPid);
      if (leaderPid) killIfAlive(-leaderPid);
    }
  });

  test("a group record that fails for a reason other than a busy lock warns, and the caller's takeover still empties the group", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const ready = join(f.home, "ready");
    const signals = join(f.home, "signals");
    const errors = join(f.home, "stderr");
    const command = "const fs=require('node:fs');process.on('SIGTERM',()=>{fs.writeFileSync(process.argv[2],'SIGTERM');process.exit(0)});fs.writeFileSync(process.argv[1],String(process.pid));setTimeout(()=>{},600000)";
    const output = openSync(errors, "w");
    const handle = controlled(f, heldStartFixture, [f.receipt, process.execPath, "-e", command, ready, signals], f.options.env, output);
    closeSync(output);
    let held = true;
    let leader = 0;
    try {
      await until(() => hasPid(ready));
      leader = Number(readFileSync(ready, "utf8"));
      const { runner } = read(stateFile).active[0];
      await until(() => readdirSync(store).some(name => name.startsWith(`lock.new-${runner.pid}-`)));
      process.kill(runner.pid, "SIGKILL");
      renameSync(stateFile, join(store, "aside.json"));
      releaseStateLock(lock);
      held = false;
      assert.deepEqual(await handle.done, { code: 1, signal: null });
      assert.equal(readFileSync(signals, "utf8"), "SIGTERM");
      assert.deepEqual([await groupSurvivors(leader), await live(leader)], [[], false]);
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "unknown", null, null, null]);
      assert.equal(readFileSync(errors, "utf8").match(/reservation is no longer active/g)?.length, 2);
    } finally {
      if (held) releaseStateLock(lock);
      handle.child.kill("SIGKILL");
      await handle.done;
      killIfAlive(leader);
    }
  });

  test("runner loss during its post-spawn identity check still delivers started over IPC so takeover empties the group and records commandPid and startedAt although every check of the caller then fails", bounded, async t => {
    const f = fixture(t);
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const killed = join(f.home, "killed");
    const spawned = join(f.home, "spawned");
    psShim(f, `if [ -e '${killed}' ]; then case "$1 $4" in -ax*|'-p pgid=,lstart=') ${failingListing};; esac; fi
    if [ "$4" = pgid=,lstart= ] && "$real" -o args= -p "$PPID" | grep -q -- --runner; then echo "$PPID" > '${killed}'; "$real" -ax -o pid=,ppid=,pgid= | awk -v r="$PPID" '$2 == r && $1 == $3 { print $1 }' > '${spawned}'; kill -KILL "$PPID"; exit 1; fi`);
    const handle = controlled(f, helper, ["run", "--label", "snapshot loss", "--receipt", f.receipt, "--", "/bin/sh", "-c", idleShell]);
    let group = 0;
    try {
      const outcome = await handle.done;
      assert.deepEqual(outcome, { code: 1, signal: null });
      assert.equal(existsSync(killed), true);
      assert.equal(existsSync(spawned), true);
      group = Number(readFileSync(spawned, "utf8").trim());
      assert.ok(group > 0);
      assert.deepEqual([await groupSurvivors(group), await live(group)], [[], false]);
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "unknown", null, null, null]);
      const state = read(stateFile);
      assert.equal(state.active.length, 0);
      const terminal = state.terminal[0];
      assert.deepEqual([terminal?.result.launch, terminal?.commandPid, terminal?.command, terminal?.clearedAt], ["unknown", group, null, null]);
      assert.equal(typeof terminal?.startedAt, "number");
      assert.deepEqual(terminal?.transitions.map((event: { kind: string }) => event.kind), ["started", "finished"]);
      assert.equal(state.lastStart?.wall, terminal.startedAt);
    } finally {
      handle.child.kill("SIGKILL");
      await handle.done;
      if (!group && existsSync(spawned)) group = Number(readFileSync(spawned, "utf8").trim()) || 0;
      if (group) killIfAlive(-group);
    }
  });

  test("launch drains runner exit without hanging on a detached descendant inheriting stdio", bounded, async t => {
    const f = fixture(t);
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const detached = join(f.home, "detached");
    const leader = `
      const { spawn } = require("node:child_process");
      const fs = require("node:fs");
      spawn(process.execPath, ["-e", "require('node:fs').writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => {}, 600000);", process.argv[1]], { detached: true, stdio: "inherit" }).unref();
      const wait = setInterval(() => {
        if (!fs.existsSync(process.argv[1])) return;
        clearInterval(wait);
        process.exit(13);
      }, 10);
      setTimeout(() => clearInterval(wait), 600000).unref();
    `;
    const child = spawn(process.execPath, [helper, "run", "--label", "detached stdio", "--receipt", f.receipt, "--", process.execPath, "-e", leader, detached], {
      cwd: f.home, env: f.options.env, stdio: ["ignore", "pipe", "pipe"]
    });
    let outside = 0;
    try {
      const exited = await once(child, "exit");
      assert.deepEqual(exited, [13, null]);
      outside = Number(readFileSync(detached, "utf8"));
      assert.equal(await live(outside), true);
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "started", 13, null, null]);
      const state = read(stateFile);
      assert.deepEqual([state.active.length, state.terminal[0]?.result.code, state.terminal[0]?.clearedAt], [0, 13, null]);
    } finally {
      if (!outside && existsSync(detached)) outside = Number(readFileSync(detached, "utf8")) || 0;
      killIfAlive(outside);
      child.kill("SIGKILL");
      child.stdout.destroy();
      child.stderr.destroy();
    }
  });

  test("510 outcomes retain 500 with ordered events across tied and backward timestamps", bounded, t => {
    const f = fixture(t);
    const state = emptyState();
    for (let n = 1; n <= 510; n++) {
      const at = n === 1 ? 5000 : n;
      const run = retainedRun(n, at);
      state.nextOrdinal++;
      run.waitingAt = at + 1;
      run.transitions.push({ kind: "waiting", seq: ++state.highestSeq, at: at + 1 }, { kind: "started", seq: ++state.highestSeq, at });
      if (n === 501) {
        const prior = structuredClone(state);
        prior.highestSeq -= 2;
        prior.nextOrdinal--;
        replaceJson(f.marker, prior);
        retainTerminal(state, run, "finished", at);
        assert.throws(() => replaceJson(f.marker, state, () => { throw new Error("interrupted prune"); }), /interrupted prune/);
        assert.deepEqual(validateState(read(f.marker)), prior);
        replaceJson(f.marker, state);
        assert.deepEqual(validateState(read(f.marker)), state);
      } else retainTerminal(state, run, "finished", at);
    }
    validateState(state);
    const report = formatStatus({ state, cleared: [], snapshotTime: { mono: 1000, wall: 5001 } }, "no usable counters", null);
    assert.equal(report.terminal.length, 500);
    assert.deepEqual([report.terminal[0].ordinal, report.terminal.at(-1).ordinal], [11, 510]);
    assert.deepEqual([report.discardedThroughSeq, report.discardedThroughTime, report.highestSeq, report.historyComplete], [30, 5000, 1530, false]);
    assert.deepEqual(report.terminal.at(-1).transitions, [
      { seq: 1528, kind: "waiting", at: 511 }, { seq: 1529, kind: "started", at: 510 }, { seq: 1530, kind: "finished", at: 510 }
    ]);
    const query = (time: number) => formatStatus({ state, cleared: [], snapshotTime: { mono: 1000, wall: 5001 } }, "no usable counters", { by: "since", time });
    assert.equal(query(510).terminal.length, 1);
    assert.equal(query(5000).historyComplete, false);
    assert.equal(query(5001).historyComplete, true);
    assert.deepEqual(report.utilization, { window: null, reason: "no usable counters" });
  });

  test("status after a boundary keeps the header and every active record but only terminal records changed past it", () => {
    const state = retainedHistory(510);
    state.active.push(waitingRun(state, 511, 600));
    state.nextOrdinal++;
    validateState(state);
    assert.deepEqual([state.highestSeq, state.discardedThroughSeq], [1531, 30]);
    const snapshot = (filter: Parameters<typeof formatStatus>[2]) => formatStatus({ state, cleared: [], snapshotTime: { mono: 1000, wall: 5001 } }, "no usable counters", filter);
    const header = ({ terminal, historyComplete, ...rest }: ReturnType<typeof snapshot>) => rest;
    const full = snapshot(null);
    const recent = snapshot({ by: "after", seq: state.highestSeq - 5 });
    assert.deepEqual(recent.terminal.map(r => r.id), ["run-509", "run-510"]);
    assert.deepEqual(recent.terminal, full.terminal.slice(-2));
    assert.deepEqual(recent.active.map(r => r.id), ["run-511"]);
    assert.deepEqual(header(recent), header(full));
    assert.ok(JSON.stringify(full).length > 32 * 1024);
    assert.ok(JSON.stringify(recent).length < 4 * 1024, String(JSON.stringify(recent).length));
    assert.equal(snapshot({ by: "after", seq: 0 }).terminal.length, 500);
    assert.deepEqual([29, 30, 1531].map(seq => snapshot({ by: "after", seq }).historyComplete), [false, true, true]);
    const ahead = snapshot({ by: "after", seq: 1532 });
    assert.deepEqual([ahead.terminal, ahead.active.length, ahead.highestSeq, ahead.historyComplete], [[], 1, 1531, true]);
  });

  test("validation requires retained transitions to cover every sequence above the discard watermark", () => {
    const state = emptyState();
    state.active.push(waitingRun(state, 1, 100));
    state.nextOrdinal = 2;
    for (let n = 2; n <= 502; n++) {
      const run = retainedRun(n, n);
      state.nextOrdinal++;
      run.transitions.push({ kind: "started", seq: ++state.highestSeq, at: n });
      retainTerminal(state, run, "finished", n);
    }
    assert.deepEqual([state.active[0].transitions[0].seq, state.discardedThroughSeq, state.highestSeq], [1, 3, 1003]);
    assert.doesNotThrow(() => validateState(structuredClone(state)));
    const lostRecord = structuredClone(state);
    lostRecord.terminal.splice(250, 1);
    for (const gapped of [{ ...emptyState(), highestSeq: 10 }, lostRecord]) {
      assert.throws(() => validateState(gapped), /missing heavy-run transitions/);
    }
  });

  test("the named refusal fixture is valid", () => {
    assert.doesNotThrow(() => validateState(namedState()));
  });

  test("validation accepts a stored applied policy with or without spacingMs", () => {
    const recorded = namedState();
    assert.equal(recorded.terminal[0].applied.spacingMs, 30000);
    assert.doesNotThrow(() => validateState(recorded));
    const current = namedState();
    delete current.terminal[0].applied.spacingMs;
    assert.deepEqual(current.terminal[0].applied, { intervalMs: 5000, threshold: 0.8 });
    assert.doesNotThrow(() => validateState(current));
  });

  test("each new queue state gets its own random storeId, and validation accepts a state written without one", () => {
    const [one, two] = [emptyState(), emptyState()];
    assert.match(one.storeId, UUID);
    assert.notEqual(one.storeId, two.storeId);
    const { storeId, ...legacy } = namedState();
    assert.doesNotThrow(() => validateState(legacy as ReturnType<typeof namedState>));
  });

  test("validation accepts each result combination the helper writes", () => {
    for (const result of [
      { launch: "started", code: 0, signal: null, reason: null },
      { launch: "started", code: null, signal: "SIGKILL", reason: null },
      { launch: "not-started", code: null, signal: null, reason: "SIGTERM" },
      { launch: "unknown", code: null, signal: null, reason: "cleared after process exit without an observed command result" }
    ]) {
      const state = namedState();
      state.terminal[0].result = result;
      assert.doesNotThrow(() => validateState(state), JSON.stringify(result));
    }
  });

  for (const [subject, change, message] of namedRefusals) {
    test("validation refusal names the " + subject, () => {
      const state = namedState();
      change(state);
      assert.throws(() => validateState(state), { message });
    });
  }

  test("status fields distinguish running, waiting, cleared and never-started outcomes", () => {
    const state = emptyState();
    const run = retainedRun(1, 123);
    const waiting = { ...retainedRun(2, 123), reservedAt: null, startedAt: null, result: null, durationMs: null, startMono: null, admission: null, applied: null, finishedAt: null, waitingAt: 124 };
    const canceled = { ...waiting, id: "canceled", ordinal: 3, result: { launch: "not-started", code: null, signal: null, reason: "interrupted" }, cancellation: "SIGTERM" };
    const cleared = { ...run, id: "cleared", ordinal: 4, clearedAt: 150, finishedAt: null, durationMs: null, result: { launch: "unknown", code: null, signal: null, reason: "result lost" } };
    const window = { from: { wall: 0, mono: 0 }, to: { wall: 5000, mono: 5000 }, utilization: 0.42 };
    state.active.push({ ...run, finishedAt: null, result: null, durationMs: null }, waiting);
    retainTerminal(state, canceled, "finished", 130);
    retainTerminal(state, cleared, "cleared", 150);
    const report = formatStatus({ state, cleared: [cleared], snapshotTime: { wall: 5100, mono: 5100 } }, window, null);
    assert.deepEqual(report.active.map(r => [r.phase, r.durationMs, r.launch]), [["running",3100,"started"],["waiting",null,"not-started"]]);
    assert.deepEqual(report.terminal.map(r => [r.phase,r.finishedAt,r.endedAt,r.clearedAt,r.durationMs,r.code]), [["finished",null,130,null,null,null],["cleared",null,150,150,null,null]]);
    assert.equal(report.terminal[0].admissionReason, "never started");
    assert.equal(report.active[0].admissionReason, "floor");
    assert.equal(report.active[0].settings.threshold, 0.8);
    assert.deepEqual(report.utilization.window, window);
    assert.deepEqual(report.clearedIds, ["cleared"]);
  });

  test("status filters refuse malformed --after values, a missing value and a combination with --since", () => {
    for (const value of ["-1", "1.5", "01", "1e3", "x", "", "9007199254740992"]) {
      assert.throws(() => statusFilter(["--after", value]), { message: "expected a non-negative integer sequence for --after" }, value);
    }
    for (const args of [["--after"], ["--after", "1", "--since", "2026-12-02T00:00:00Z"], ["--since", "2026-12-02T00:00:00Z", "--after", "1"]]) {
      assert.throws(() => statusFilter(args), { message: "expected status [--since <ISO time> | --after <seq>]" }, args.join(" "));
    }
  });

  test("cleanup TERM and a forwarded cancellation share one grace period", { ...bounded, concurrency: true }, async t => {
    const recording = `
      const fs = require("node:fs");
      const [pid, signals] = process.argv.slice(1);
      for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => fs.appendFileSync(signals, signal + "\\n"));
      fs.writeFileSync(pid, String(process.pid));
      setTimeout(() => {}, 600000);
    `;
    const supervise = async (t: TestContext, leader: string, code: number, act: (handle: ReturnType<typeof controlled>, signals: string) => Promise<void>) => {
      const f = fixture(t);
      const member = join(f.home, "member");
      const signals = join(f.home, "signals");
      const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
      const escalation = gateEscalation(f);
      const handle = controlled(f, helper, ["run", "--label", "grace", "--receipt", f.receipt, "--", process.execPath, "-e", leader, recording, member, signals, stateFile]);
      let group = 0;
      try {
        await until(() => hasPid(member) && !!read(stateFile).active[0]?.command?.group);
        group = read(stateFile).active[0].command.group;
        await act(handle, signals);
        await until(() => {
          const run = read(stateFile).active[0];
          return !run || !!run.result;
        });
        escalation.open();
        assert.deepEqual(await handle.done, { code, signal: null });
        const ended = Date.now();
        assert.deepEqual(await groupSurvivors(group), []);
        assert.equal(await live(Number(readFileSync(member, "utf8"))), false);
        const state = read(stateFile);
        assert.equal(state.active.length, 0);
        const events = readFileSync(escalation.log, "utf8").trim().split("\n").map(line => JSON.parse(line) as { event: string; wall: number; mono: number; ms?: number; group?: number });
        const arms = events.filter(event => event.event === "arm");
        const fire = events.find(event => event.event === "fire");
        const kill = events.find(event => event.event === "kill");
        assert.equal(arms.length, 1, "escalation timer armed " + arms.length + " times");
        assert.equal(arms[0].ms, 3000);
        assert.ok(fire && kill, "escalation timer fired and KILLed the group");
        assert.equal(kill.group, group);
        assert.ok(kill.mono >= fire.mono, "KILL before the escalation timer fired");
        assert.ok(kill.mono - arms[0].mono >= 2999, "KILL " + (kill.mono - arms[0].mono) + " ms after the timer was armed");
        return { ended, armed: arms[0].wall, finished: state.terminal[0].finishedAt as number, terminal: state.terminal[0], receipt: read(f.receipt), signals: readFileSync(signals, "utf8") };
      } finally {
        handle.child.kill("SIGKILL");
        await handle.done;
        if (group) killIfAlive(-group);
      }
    };
    await Promise.all([
      t.test("a forwarded SIGTERM gets no second cleanup TERM and KILL follows three seconds after the forward", async t => {
        const leader = `
          const { spawn } = require("node:child_process");
          const [code, ...args] = process.argv.slice(1);
          spawn(process.execPath, ["-e", code, ...args], { stdio: "ignore" });
          process.once("SIGTERM", () => setTimeout(() => process.exit(5), 1500));
          setTimeout(() => {}, 600000);
        `;
        let sent = 0;
        const outcome = await supervise(t, leader, 5, async handle => {
          sent = Date.now();
          handle.child.kill("SIGTERM");
          await delay(500);
          handle.child.kill("SIGINT");
        });
        assert.equal(outcome.signals, "SIGTERM\n");
        assert.ok(outcome.armed >= sent && outcome.armed <= outcome.finished, "timer armed at the forward, before the leader finished");
        assert.ok(outcome.ended - sent >= 2900, "KILL " + (outcome.ended - sent) + " ms after the forward");
        assert.deepEqual([outcome.receipt.complete, outcome.receipt.launch, outcome.receipt.code, outcome.receipt.signal, outcome.receipt.cancellation], [true, "started", 5, null, "SIGTERM"]);
        assert.deepEqual([outcome.terminal.cancellation, outcome.terminal.result.code], ["SIGTERM", 5]);
      }),
      t.test("a SIGINT after cleanup TERM is forwarded without extending or shortening the grace period", async t => {
        const leader = `
          const { spawn } = require("node:child_process");
          const fs = require("node:fs");
          const [code, member, signals, state] = process.argv.slice(1);
          spawn(process.execPath, ["-e", code, member, signals], { stdio: "ignore" });
          const wait = setInterval(() => { if (fs.existsSync(member) && ${commandRecorded}(state)) process.exit(4); }, 10);
          setTimeout(() => clearInterval(wait), 600000).unref();
        `;
        const outcome = await supervise(t, leader, 4, async (handle, signals) => {
          await until(() => existsSync(signals) && readFileSync(signals, "utf8").includes("SIGTERM"));
          handle.child.kill("SIGINT");
          await until(() => readFileSync(signals, "utf8").includes("SIGINT"));
        });
        assert.equal(outcome.signals, "SIGTERM\nSIGINT\n");
        assert.ok(outcome.armed >= outcome.finished, "timer armed at cleanup TERM, after the leader finished");
        assert.ok(outcome.ended - outcome.finished >= 2900, "KILL " + (outcome.ended - outcome.finished) + " ms after the leader finished");
        assert.deepEqual([outcome.receipt.complete, outcome.receipt.launch, outcome.receipt.code, outcome.receipt.signal, outcome.receipt.cancellation], [true, "started", 4, null, "SIGINT"]);
        assert.deepEqual([outcome.terminal.cancellation, outcome.terminal.result.code], ["SIGINT", 4]);
      })
    ]);
  });
});

describe("serial", { concurrency: false }, () => {
  for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"] as const) {
    test(signal + " cancels only the wrapped process tree and retains its signal", bounded, async t => {
      const f = fixture(t);
      const ready = join(f.home, "ready");
      const member = join(f.home, "member");
      const sentinel = spawnLiveChild(t);
      const handle = controlled(f, helper, ["run", "--label", "signal", "--receipt", f.receipt, "--", process.execPath, treeFixture, "active", ready, member]);
      try {
        await until(() => existsSync(ready));
        const sent = performance.now();
        handle.child.kill(signal);
        assert.equal((await handle.done).code, 128 + constants.signals[signal]);
        assert.ok(performance.now() - sent < 2500);
        assert.equal(await live(Number(readFileSync(member, "utf8"))), false);
        assert.equal(await live(Number(readFileSync(ready, "utf8"))), false);
        assert.equal(await live(sentinel.pid!), true);
        const record = read(f.receipt);
        assert.deepEqual([record.cancellation, record.launch, record.signal, record.code], [signal, "started", signal, null]);
        const state = read(join(f.home, ".local/state/agents-kit/heavy-runs/state.json"));
        assert.equal(state.active.length, 0);
        assert.equal(state.terminal[0].cancellation, signal);
      } finally {
        handle.child.kill("SIGTERM");
        await handle.done;
      }
    });
  }

  test("empty group at report sends cleaned before lock waits so runner loss skips takeover cleanup", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const leaderFile = join(f.home, "leader");
    const release = join(f.home, "release");
    const armed = join(f.home, "armed");
    const takeoverPs = join(f.home, "takeover-ps");
    reusePid(f, armed);
    psShim(f, `if [ "$1" = -ax ] && [ -e '${armed}' ] && ! "$real" -o args= -p "$PPID" | grep -q -- --runner; then : > '${takeoverPs}'; fi`);
    const command = `
      const fs = require("node:fs");
      fs.writeFileSync(process.argv[1], String(process.pid));
      const wait = setInterval(() => {
        if (!fs.existsSync(process.argv[2])) return;
        clearInterval(wait);
        process.exitCode = 19;
      }, 10);
      setTimeout(() => clearInterval(wait), 600000).unref();
    `;
    const handle = controlled(f, helper, ["run", "--label", "cleaned before lock", "--receipt", f.receipt, "--", process.execPath, "-e", command, leaderFile, release]);
    let held = false;
    let runnerPid = 0;
    try {
      await until(() => existsSync(leaderFile) && !!read(stateFile).active[0]?.startedAt);
      const { runner, commandPid } = read(stateFile).active[0];
      runnerPid = runner.pid;
      const attempts = (pid: number) => readdirSync(store).filter(name => name.startsWith(`lock.new-${pid}-`));
      await holdStateLock(f);
      held = true;
      writeFileSync(release, "");
      await until(async () => !(await live(commandPid)));
      await until(() => attempts(runner.pid).length > 0);
      writeFileSync(armed, String(commandPid));
      const killedAt = performance.now();
      process.kill(runner.pid, "SIGKILL");
      await until(() => attempts(handle.child.pid!).length > 0);
      assert.ok(performance.now() - killedAt < 2500);
      releaseStateLock(lock);
      held = false;
      assert.deepEqual(await handle.done, { code: 19, signal: null });
      assert.equal(existsSync(takeoverPs), false);
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "started", 19, null, null]);
      const state = read(stateFile);
      assert.deepEqual([state.active.length, state.terminal[0]?.result.code, state.terminal[0]?.clearedAt], [0, 19, null]);
    } finally {
      if (held) releaseStateLock(lock);
      writeFileSync(release, "");
      killIfAlive(runnerPid);
      handle.child.kill("SIGKILL");
      await handle.done;
    }
  });

  test("a state lock released while a live contender's claim holds its owner record beside another claim is removed in one call", bounded, t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const contender = spawnLiveChild(t);
    mkdirSync(store, { recursive: true });
    let claimedAt = 0;
    withLock(lock, () => {
      writeFileSync(join(lock, `claim-${contender.pid}-a.json`), JSON.stringify({ pid: contender.pid, at: new Date().toISOString(), token: "other" }));
      renameSync(join(lock, "owner.json"), join(lock, `claim-${contender.pid}-b.json`));
      claimedAt = performance.now();
    });
    const elapsed = performance.now() - claimedAt;
    assert.ok(elapsed < 1000, `release took ${elapsed} ms`);
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);
  });

  test("a state lock released while its owner record is gone and a claim holds another token stays in place with that claim", bounded, t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const contender = spawnLiveChild(t);
    const name = `claim-${contender.pid}-successor.json`;
    const other = JSON.stringify({ pid: contender.pid, at: new Date().toISOString(), token: "successor" });
    mkdirSync(store, { recursive: true });
    withLock(lock, () => {
      renameSync(join(lock, "owner.json"), join(store, "moved.json"));
      writeFileSync(join(lock, name), other);
    });
    assert.deepEqual(readdirSync(lock), [name]);
    assert.equal(readFileSync(join(lock, name), "utf8"), other);
    rmSync(lock, { recursive: true, force: true });
  });

  test("a contender whose claim of an abandoned state lock vanishes before its read takes the lock once nothing replaced it", bounded, t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, "owner.json"), "");
    const hourAgo = new Date(Date.now() - 3600000);
    utimesSync(lock, hourAgo, hourAgo);
    const original = fs.readFileSync;
    let released = false;
    t.mock.method(fs, "readFileSync", (...args: Parameters<typeof readFileSync>) => {
      if (!released && String(args[0]).startsWith(join(lock, `claim-${process.pid}-`))) {
        released = true;
        renameSync(lock, join(store, "released"));
        rmSync(join(store, "released"), { recursive: true, force: true });
      }
      return original(...args);
    });
    syncBuiltinESMExports();
    try {
      assert.equal(withLock(lock, () => "taken"), "taken");
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.equal(released, true);
    assert.equal(existsSync(lock), false);
    assertNoStagedLock(store);
  });

  test("a contender whose claim of an abandoned state lock vanishes before its read leaves the lock that replaced it", bounded, t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const lock = join(store, "lock");
    const successor = JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: "successor" });
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, "owner.json"), "");
    const hourAgo = new Date(Date.now() - 3600000);
    utimesSync(lock, hourAgo, hourAgo);
    const original = fs.readFileSync;
    let released = false;
    t.mock.method(fs, "readFileSync", (...args: Parameters<typeof readFileSync>) => {
      if (!released && String(args[0]).startsWith(join(lock, `claim-${process.pid}-`))) {
        released = true;
        renameSync(lock, join(store, "released"));
        mkdirSync(lock);
        writeFileSync(join(lock, "owner.json"), successor);
      }
      return original(...args);
    });
    syncBuiltinESMExports();
    try {
      assert.throws(() => withLock(lock, () => "taken"), new RegExp(`heavy-run queue is busy: .* held by pid ${process.pid}`));
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.equal(released, true);
    assert.deepEqual(readdirSync(lock), ["owner.json"]);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), successor);
    rmSync(lock, { recursive: true, force: true });
  });

  test("runner cleanup neither signals nor waits on a reused process group although every process listing fails", bounded, async t => {
    const f = fixture(t);
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const reused = join(f.home, "reused");
    const failed = join(f.home, "failed");
    reusePid(f, reused);
    psShim(f, `if [ "$1" = -ax ] && [ -e '${reused}' ]; then : > '${failed}'; ${failingListing}; fi`);
    const member = join(f.home, "member");
    const signals = join(f.home, "signals");
    const release = join(f.home, "release");
    const leader = `
      const { spawn } = require("node:child_process");
      const fs = require("node:fs");
      const [code, member, signals, release] = process.argv.slice(1);
      spawn(process.execPath, ["-e", code, member, signals], { stdio: "ignore" }).unref();
      const wait = setInterval(() => {
        if (!fs.existsSync(release)) return;
        clearInterval(wait);
        process.exitCode = 17;
      }, 10);
      setTimeout(() => clearInterval(wait), 600000).unref();
    `;
    const handle = controlled(f, helper, ["run", "--label", "reused runner", "--receipt", f.receipt, "--", process.execPath, "-e", leader, timedRecording, member, signals, release]);
    let runnerPid = 0;
    let memberPid = 0;
    let group = 0;
    try {
      await until(() => hasPid(member) && !!read(stateFile).active[0]?.command);
      const { runner, command } = read(stateFile).active[0];
      runnerPid = runner.pid;
      group = command.group;
      memberPid = Number(readFileSync(member, "utf8"));
      const started = performance.now();
      writeFileSync(reused, String(command.pid));
      writeFileSync(release, "");
      const outcome = await handle.done;
      assert.deepEqual(outcome, { code: 17, signal: null });
      assert.ok(performance.now() - started < 2500);
      assert.equal(existsSync(failed), true);
      assert.equal(existsSync(signals), false);
      assert.equal(await live(memberPid), true);
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "started", 17, null, null]);
      const state = read(stateFile);
      assert.deepEqual([state.active.length, state.terminal[0]?.result.code, state.terminal[0]?.clearedAt], [0, 17, null]);
    } finally {
      writeFileSync(release, "");
      handle.child.kill("SIGKILL");
      killIfAlive(runnerPid);
      killIfAlive(memberPid);
      await handle.done;
      if (group) killIfAlive(-group);
    }
  });

  test("caller takeover neither signals nor waits on a reused process group whose leader has a different start identity although every process listing fails", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const reused = join(f.home, "reused");
    psShim(f, `if [ -e '${reused}' ]; then case "$1 $4" in
      -ax*) ${failingListing};;
      '-p pgid=,lstart=') echo "$2 Thu Jan  1 00:00:00 1970"; exit;;
    esac; fi`);
    const leader = join(f.home, "leader");
    const signals = join(f.home, "signals");
    const handle = controlled(f, heldStartFixture, [f.receipt, process.execPath, "-e", timedRecording, leader, signals]);
    let held = true;
    let runnerPid = 0;
    let leaderPid = 0;
    try {
      await until(() => hasPid(leader) && existsSync(stateFile) && !!read(stateFile).active[0]?.runner);
      leaderPid = Number(readFileSync(leader, "utf8"));
      const { id, runner } = read(stateFile).active[0];
      runnerPid = runner.pid;
      await until(() => readdirSync(store).some(name => name.startsWith(`lock.new-${runnerPid}-`)));
      assert.deepEqual([read(stateFile).active[0].commandPid, read(stateFile).active[0].command], [null, null]);
      const started = performance.now();
      writeFileSync(reused, String(leaderPid));
      process.kill(runnerPid, "SIGKILL");
      releaseStateLock(lock);
      held = false;
      const outcome = await handle.done;
      assert.deepEqual(outcome, { code: 1, signal: null });
      assert.ok(performance.now() - started < 2500);
      assert.equal(existsSync(signals), false);
      assert.equal(await live(leaderPid), true);
      assert.deepEqual(receiptFields(read(f.receipt)), [true, "unknown", null, null, null]);
      const state = read(stateFile);
      const ended = state.terminal.find((run: { id: string }) => run.id === id);
      assert.deepEqual([state.active.length, ended?.result.launch, ended?.commandPid, ended?.command?.pid, ended?.clearedAt], [0, "unknown", leaderPid, leaderPid, null]);
    } finally {
      if (held) releaseStateLock(lock);
      handle.child.kill("SIGKILL");
      killIfAlive(runnerPid);
      killIfAlive(leaderPid);
      await handle.done;
      if (leaderPid) killIfAlive(-leaderPid);
    }
  });

  test("cleanup after leader exit still signals the group and waits for it to empty while process listings fail", bounded, async t => {
    const f = fixture(t);
    const member = join(f.home, "member");
    const termed = join(f.home, "termed");
    const release = join(f.home, "release");
    const failures = join(f.home, "failures");
    const { trigger } = fakePs(f, `
      if [ "$(cat '${failures}' 2>/dev/null)" = xx ]; then
        ${holdShell(termed)}
      fi
      printf x >> '${failures}'
      ${failingListing}`);
    const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const termedMember = `
      const fs = require("node:fs");
      const [member, termed, failures, release] = process.argv.slice(1);
      process.on("SIGTERM", () => {
        fs.writeFileSync(termed, fs.existsSync(failures) ? fs.readFileSync(failures, "utf8") : "");
        setInterval(() => { if (fs.existsSync(release)) process.exit(0); }, 10).unref();
      });
      fs.writeFileSync(member, String(process.pid));
      setTimeout(() => {}, 600000);
    `;
    const leader = `
      const { spawn } = require("node:child_process");
      const fs = require("node:fs");
      const [code, member, termed, failures, release, trigger] = process.argv.slice(1);
      spawn(process.execPath, ["-e", code, member, termed, failures, release], { stdio: "ignore" }).unref();
      const wait = setInterval(() => {
        if (!fs.existsSync(member)) return;
        clearInterval(wait);
        fs.writeFileSync(trigger, "");
        process.exitCode = 17;
      }, 10);
      setTimeout(() => clearInterval(wait), 600000).unref();
    `;
    const pending = start(f, helper, ["run", "--label", "listing", "--receipt", f.receipt, "--", process.execPath, "-e", leader, termedMember, member, termed, failures, release, trigger]);
    let memberPid = 0;
    try {
      await until(() => (existsSync(failures) && readFileSync(failures, "utf8").length >= 3) || (hasJson(f.receipt) && read(f.receipt).complete));
      memberPid = Number(readFileSync(member, "utf8"));
      assert.equal(readFileSync(failures, "utf8"), "xxx");
      assert.ok(readFileSync(termed, "utf8").length < 3);
      assert.equal(await live(memberPid), true);
      assert.equal(read(f.receipt).complete, false);
      writeFileSync(release, "");
      const result = await pending;
      assert.equal(result.code, 17, result.stderr);
      assert.equal(await live(memberPid), false);
      assert.equal(result.stderr.match(/cannot inspect process groups/g)?.length, 1, result.stderr);
      assert.doesNotMatch(result.stderr, /^\s+at /m);
      const receipt = read(f.receipt);
      assert.deepEqual([receipt.complete, receipt.launch, receipt.code, receipt.signal, receipt.cancellation], [true, "started", 17, null, null]);
      const state = read(stateFile);
      assert.deepEqual([state.active.length, state.terminal[0].result.code], [0, 17]);
    } finally {
      writeFileSync(release, "");
      if (memberPid > 0) killIfAlive(memberPid);
      await pending;
    }
  });

  test("cleanup after a forwarded SIGINT under a held state lock still sends TERM promptly and allows three seconds before KILL", bounded, async t => {
    const f = fixture(t);
    const store = join(f.home, ".local/state/agents-kit/heavy-runs");
    const stateFile = join(store, "state.json");
    const lock = join(store, "lock");
    const honoring = join(f.home, "honoring");
    const resistant = join(f.home, "resistant");
    const honoringSignals = join(f.home, "honoring-signals");
    const resistantSignals = join(f.home, "resistant-signals");
    const termHonoring = `
      const fs = require("node:fs");
      const [pid, signals] = process.argv.slice(1);
      process.on("SIGINT", () => fs.appendFileSync(signals, "SIGINT " + Date.now() + "\\n"));
      process.on("SIGTERM", () => {
        fs.appendFileSync(signals, "SIGTERM " + Date.now() + "\\n");
        process.exit(0);
      });
      fs.writeFileSync(pid, String(process.pid));
      setTimeout(() => {}, 600000);
    `;
    const termResistant = `
      const fs = require("node:fs");
      const [pid, signals] = process.argv.slice(1);
      for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => fs.appendFileSync(signals, signal + " " + Date.now() + "\\n"));
      fs.writeFileSync(pid, String(process.pid));
      setTimeout(() => {}, 600000);
    `;
    const leader = `
      const { spawn } = require("node:child_process");
      const [honoringCode, honoringPid, honoringSignals, resistantCode, resistantPid, resistantSignals] = process.argv.slice(1);
      spawn(process.execPath, ["-e", honoringCode, honoringPid, honoringSignals], { stdio: "ignore" });
      spawn(process.execPath, ["-e", resistantCode, resistantPid, resistantSignals], { stdio: "ignore" });
      process.once("SIGINT", () => setTimeout(() => process.exit(3), 200));
      setTimeout(() => {}, 600000);
    `;
    const escalation = gateEscalation(f);
    const handle = controlled(f, helper, ["run", "--label", "held-interrupted", "--receipt", f.receipt, "--", process.execPath, "-e", leader,
      termHonoring, honoring, honoringSignals, termResistant, resistant, resistantSignals]);
    let held = false;
    let group = 0;
    try {
      await until(() => hasPid(honoring) && hasPid(resistant) && !!read(stateFile).active[0]?.startedAt);
      group = read(stateFile).active[0].command.group;
      const honoringPid = Number(readFileSync(honoring, "utf8"));
      const resistantPid = Number(readFileSync(resistant, "utf8"));
      await holdStateLock(f);
      held = true;
      handle.child.kill("SIGINT");
      await until(async () => !(await live(honoringPid)));
      assert.equal(existsSync(lock), true);
      assert.deepEqual(receivedSignals(honoringSignals).map(([signal]) => signal), ["SIGINT", "SIGTERM"]);
      await until(() => existsSync(resistantSignals) && receivedSignals(resistantSignals).length >= 2);
      const resistantBeforeKill = receivedSignals(resistantSignals);
      assert.deepEqual(resistantBeforeKill.map(([signal]) => signal), ["SIGINT", "SIGTERM"]);
      escalation.open();
      const termedAt = Number(resistantBeforeKill[1][1]);
      await until(async () => !(await live(resistantPid)));
      const killedAt = Date.now();
      assert.equal(existsSync(lock), true);
      assert.equal(read(f.receipt).complete, false);
      const grace = killedAt - termedAt;
      assert.ok(grace >= 2900, "KILL " + grace + " ms after cleanup TERM");
      releaseStateLock(lock);
      held = false;
      assert.deepEqual(await handle.done, { code: 3, signal: null });
      assert.deepEqual(await groupSurvivors(group), []);
      const receipt = read(f.receipt);
      assert.deepEqual([receipt.complete, receipt.launch, receipt.code, receipt.signal, receipt.cancellation], [true, "started", 3, null, "SIGINT"]);
      const state = read(stateFile);
      assert.equal(state.active.length, 0);
      assert.deepEqual([state.terminal[0].cancellation, state.terminal[0].result.code], ["SIGINT", 3]);
      assert.notEqual(state.terminal[0].finishedAt, null);
    } finally {
      if (held) releaseStateLock(lock);
      handle.child.kill("SIGKILL");
      await handle.done;
      if (group) killIfAlive(-group);
    }
  });
});
