import assert from "node:assert";
import { execFile, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, closeSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Exit, WAKE_MARKER, WAKE_SUBJECT, isOwnedRunning, parseArgs, runDir } from "../scripts/orca-status-timer.ts";

const TESTS_DIR = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(resolve(TESTS_DIR, ".."), "scripts", "orca-status-timer.ts");
const TEST_ROOT = mkdtempSync(join(tmpdir(), "agents-kit-orca-status-timer-"));
const RUN = "run_f039b096e068";
const NOW = new Date(Date.UTC(2026, 0, 1, 12, 0, 0));
const WAIT_LIMIT_MS = 15_000;
const decoys = new Set<ChildProcess>();
const TRACK_WORKERS = join(TEST_ROOT, "track-workers.cjs");

writeFileSync(TRACK_WORKERS, `const cp = require("node:child_process");
const { constants, openSync } = require("node:fs");
const { join } = require("node:path");
if (process.argv[1] === ${JSON.stringify(SCRIPT)} && ["arm", "status"].includes(process.argv[2])) {
  const reader = openSync(join(process.env.HOME, "workers.fifo"), constants.O_RDONLY | constants.O_NONBLOCK);
  const spawn = cp.spawn;
  cp.spawn = (file, args, options) => {
    if (!options?.detached) return spawn(file, args, options);
    const stdio = Array.isArray(options.stdio) ? options.stdio : ["ignore", "ignore", "ignore"];
    return spawn(file, args, { ...options, stdio: [...stdio, reader] });
  };
  require("node:module").syncBuiltinESMExports();
}
`);
const EPERM_PROBES = join(TEST_ROOT, "eperm-probes.cjs");

writeFileSync(EPERM_PROBES, `if (process.argv[1] === ${JSON.stringify(SCRIPT)}) {
  const probe = process.kill;
  const denied = (process.env.EPERM_PIDS ?? "").split(",");
  process.kill = (pid, signal) => {
    const result = probe(pid, signal);
    if (signal === 0 && (denied.includes("all") || denied.includes(String(pid)))) {
      throw Object.assign(new Error("kill EPERM"), { code: "EPERM", errno: -1, syscall: "kill" });
    }
    return result;
  };
}
`);

function unsignalable(...pids: readonly (number | "all")[]): NodeJS.ProcessEnv {
  return { EPERM_PIDS: pids.join(","), NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${JSON.stringify(EPERM_PROBES)}` };
}

function fixtureWorkersExited(home: string): boolean {
  try {
    closeSync(openSync(join(home, "workers.fifo"), constants.O_WRONLY | constants.O_NONBLOCK));
    return false;
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "ENXIO") return true;
    throw err;
  }
}

async function stopFixtureTimers(home: string): Promise<void> {
  rmSync(join(runDir(home, RUN), "current.json"), { force: true });
  await waitFor(() => fixtureWorkersExited(home), "the last fixture worker to exit");
}

after(() => {
  for (const child of decoys) child.kill("SIGKILL");
  rmSync(TRACK_WORKERS);
  rmSync(EPERM_PROBES);
  rmdirSync(TEST_ROOT);
});

interface Fixture {
  readonly home: string;
  readonly orca: string;
  readonly log: string;
}

let fixtureCount = 0;

function fixture(sendStatus = 0): Fixture {
  const root = join(TEST_ROOT, `case-${++fixtureCount}`);
  const home = join(root, "home");
  const orca = join(root, "fake-orca");
  const log = join(root, "orca-calls.jsonl");
  mkdirSync(home, { recursive: true });
  assert.strictEqual(spawnSync("mkfifo", ["-m", "600", join(home, "workers.fifo")]).status, 0);
  after(async () => {
    await stopFixtureTimers(home);
    rmSync(root, { recursive: true });
  });
  writeFileSync(orca, `#!${process.execPath}
const { appendFileSync } = require("node:fs");
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv: process.argv.slice(2), at: Date.now() }) + "\\n");
process.stdout.write('{"ok":true}\\n');
process.stderr.write(${JSON.stringify(sendStatus === 0 ? "" : "fake orca refused the send\n")});
process.exitCode = ${sendStatus};
`);
  chmodSync(orca, 0o755);
  return { home, orca, log };
}

function fixtureEnv(f: Fixture, overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env = { ...process.env, ...overrides, HOME: f.home };
  return { ...env, NODE_OPTIONS: `${env.NODE_OPTIONS ?? ""} --require ${JSON.stringify(TRACK_WORKERS)}` };
}

function cli(f: Fixture, args: readonly string[], env: NodeJS.ProcessEnv = {}) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: fixtureEnv(f, env) });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function json(f: Fixture, args: readonly string[], env: NodeJS.ProcessEnv = {}) {
  const result = cli(f, args, env);
  assert.strictEqual(result.status, 0, `${args[0]} failed: ${result.stderr}`);
  return JSON.parse(result.stdout);
}

function arm(f: Fixture, inMs: number, env: NodeJS.ProcessEnv = {}) {
  const at = new Date(Date.now() + inMs).toISOString();
  return json(f, ["arm", "--run", RUN, "--at", at, "--orca", f.orca], env);
}

function calls(f: Fixture): { readonly argv: readonly string[]; readonly at: number }[] {
  if (!existsSync(f.log)) return [];
  return readFileSync(f.log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + WAIT_LIMIT_MS;
  while (!condition()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
    await delay(100);
  }
}

async function runTwiceConcurrently<T>(run: () => Promise<T>): Promise<T[]> {
  const results = await Promise.allSettled([run(), run()]);
  return results.map((result) => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
}

function retarget(f: Fixture, token: string, pid: number): void {
  const path = join(runDir(f.home, RUN), `${token}.timer.json`);
  const record = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, `${JSON.stringify({ ...record, pid })}\n`);
}

function decoy(env = process.env): number {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore", env });
  child.unref();
  assert.ok(child.pid !== undefined);
  decoys.add(child);
  return child.pid;
}

function exitCode(run: () => unknown): number | undefined {
  try {
    run();
  } catch (err) {
    if (err instanceof Exit) return err.code;
    throw err;
  }
  return undefined;
}

test("arguments are validated before any timer starts", () => {
  const future = "2026-01-01T12:15:00Z";
  assert.deepStrictEqual(parseArgs(["arm", "--run", RUN, "--at", future, "--orca", "orca"], NOW), { kind: "arm", run: RUN, at: "2026-01-01T12:15:00.000Z", orca: "orca" });
  assert.deepStrictEqual(parseArgs(["cancel", "--run", RUN], NOW), { kind: "cancel", run: RUN });
  for (const argv of [
    ["arm", "--run", RUN, "--at", "2026-01-01T12:00:00Z", "--orca", "orca"],
    ["arm", "--run", RUN, "--at", "2026-01-01 12:15", "--orca", "orca"],
    ["arm", "--run", RUN, "--at", "2026-02-30T12:15:00Z", "--orca", "orca"],
    ["arm", "--run", "../other", "--at", future, "--orca", "orca"],
    ["arm", "--run", RUN, "--at", future],
    ["arm", "--run", RUN, "--at", future, "--orca", ""],
    ["status", "--run", RUN, "--extra", "x"],
    ["status", "--run", RUN, "--run", RUN],
    ["fire", "--run", RUN, "--token", "not-a-token", "--at", future, "--orca", "orca"],
    ["wake"],
    [],
  ]) {
    assert.strictEqual(exitCode(() => parseArgs(argv, NOW)), 2, `accepted ${JSON.stringify(argv)}`);
  }
});

test("a past deadline exits 2 on the CLI without creating state or calling Orca", () => {
  const f = fixture();
  const result = cli(f, ["arm", "--run", RUN, "--at", "2020-01-01T00:00:00Z", "--orca", f.orca]);
  assert.strictEqual(result.status, 2);
  assert.strictEqual(result.stdout, "");
  assert.match(result.stderr, /--at must be in the future/);
  assert.strictEqual(existsSync(join(f.home, ".local")), false);
  assert.deepStrictEqual(calls(f), []);
});

test("status and cancel report no timer for a Run that never armed one", () => {
  const f = fixture();
  assert.deepStrictEqual(json(f, ["status", "--run", RUN]), { run: RUN, timer: null });
  assert.strictEqual(existsSync(join(f.home, ".local")), false);
  assert.deepStrictEqual(json(f, ["cancel", "--run", RUN]), { run: RUN, timer: null, process: null });
});

function legacyTimer(f: Fixture, at: string, pid = decoy()) {
  const dir = runDir(f.home, RUN);
  const token = "00000000-0000-4000-8000-000000000001";
  const record = { run: RUN, token, at, armedAt: new Date().toISOString(), pid, orca: f.orca };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${token}.timer.json`), JSON.stringify(record));
  writeFileSync(join(dir, "current.json"), JSON.stringify({ token }));
  return record;
}

test("concurrent arms leave the published timer readable and cancellable, and only its token can send", async () => {
  for (let trial = 0; trial < 5; trial++) {
    const f = fixture();
    const dir = runDir(f.home, RUN);
    const cancelBeforeWake = trial < 4;
    const at = new Date(Date.now() + (cancelBeforeWake ? 60_000 : 6_000)).toISOString();
    async function armOnce() {
      const { stdout } = await promisify(execFile)(process.execPath, [SCRIPT, "arm", "--run", RUN, "--at", at, "--orca", f.orca],
        { env: fixtureEnv(f) });
      return JSON.parse(stdout).timer;
    }
    const timers = await runTwiceConcurrently(armOnce);
    const { token } = JSON.parse(readFileSync(join(dir, "current.json"), "utf8"));
    assert.ok(timers.some((armed) => armed.token === token));
    const { timer } = json(f, ["status", "--run", RUN]);
    assert.strictEqual(timer.token, token);
    const record = JSON.parse(readFileSync(join(dir, `${token}.timer.json`), "utf8"));
    assert.strictEqual(record.token, token);
    if (cancelBeforeWake) {
      const cancelled = json(f, ["cancel", "--run", RUN]);
      assert.strictEqual(cancelled.timer.token, token);
      assert.strictEqual(cancelled.timer.state, "cancelled");
    }
    await waitFor(() => timers.every((armed) => !isAlive(armed.pid)), "both racing timers to exit");
    const bodies = calls(f).map(({ argv }) => argv[argv.indexOf("--body") + 1]);
    assert.deepStrictEqual(bodies, cancelBeforeWake ? [] : [`${WAKE_MARKER}\nrun: ${RUN}\ntoken: ${token}`]);
  }
});

test("a delayed arm preserves a newer current timer after its worker exits", async () => {
  const f = fixture();
  const dir = runDir(f.home, RUN);
  const guard = join(f.home, "pause-arm.cjs");
  const paused = join(f.home, "paused");
  const release = join(f.home, "release");
  writeFileSync(guard, `const fs = require("node:fs");
const list = fs.readdirSync;
fs.readdirSync = function (path, ...args) {
  if (process.argv[2] === "arm" && path === ${JSON.stringify(dir)}) {
    fs.writeFileSync(${JSON.stringify(paused)}, "");
    const until = Date.now() + ${WAIT_LIMIT_MS};
    while (!fs.existsSync(${JSON.stringify(release)})) {
      if (Date.now() >= until) throw new Error("timed out waiting to resume pruning");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  return list.call(this, path, ...args);
};
require("node:module").syncBuiltinESMExports();
`);
  const at = new Date(Date.now() + 60_000).toISOString();
  const earlier = promisify(execFile)(process.execPath, [SCRIPT, "arm", "--run", RUN, "--at", at, "--orca", f.orca], {
    env: fixtureEnv(f, { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${JSON.stringify(guard)}` }),
  });
  let later: { pid: number; token: string };
  try {
    await waitFor(() => existsSync(paused), "the earlier arm to start pruning");
    later = arm(f, 60_000).timer;
    json(f, ["cancel", "--run", RUN]);
    await waitFor(() => !isAlive(later.pid), "the current worker to exit");
  } finally {
    writeFileSync(release, "");
    await earlier;
  }
  assert.strictEqual(json(f, ["status", "--run", RUN]).timer.token, later.token);
  assert.strictEqual(json(f, ["cancel", "--run", RUN]).timer.state, "cancelled");
  arm(f, 60_000);
  assert.strictEqual(existsSync(join(dir, `${later.token}.timer.json`)), false);
  assert.strictEqual(existsSync(join(dir, `${later.token}.claim`)), false);
});

for (const probe of ["a signalable", "an unsignalable"]) {
  test(`pruning keeps an unpublished dead worker's record until ${probe} publisher exits`, async () => {
    const f = fixture();
    const dir = runDir(f.home, RUN);
    const worker = spawnSync(process.execPath, ["-e", ""], { env: { ...process.env, HOME: f.home } });
    assert.strictEqual(worker.status, 0);
    const publisher = decoy();
    const env = probe === "an unsignalable" ? unsignalable(publisher) : {};
    const token = "00000000-0000-4000-8000-000000000001";
    const at = new Date().toISOString();
    const record = { version: 2, run: RUN, token, at, armedAt: at, pid: worker.pid, orca: f.orca };
    const pending = join(dir, `${token}.publishing`);
    const stored = join(dir, `${token}.timer.json`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(pending, JSON.stringify({ token, publisherPid: publisher }));
    writeFileSync(stored, JSON.stringify(record));

    arm(f, 60_000, env);
    assert.ok(existsSync(pending));
    assert.ok(existsSync(stored));
    process.kill(publisher, "SIGKILL");
    await waitFor(() => !isAlive(publisher), "the interrupted publisher to exit");
    arm(f, 60_000, env);
    assert.strictEqual(existsSync(pending), false);
    assert.strictEqual(existsSync(stored), false);
  });
}

for (const [recordAlive, probe] of [[true, "signalable"], [false, "signalable"], [true, "unsignalable"], [false, "unsignalable"]] as const) {
  const state = recordAlive ? "live" : "dead";
  test(`pruning a ${state} version-2 record checks a readerless FIFO's own PID when the live PID is ${probe}`, async () => {
    const f = fixture();
    const dir = runDir(f.home, RUN);
    const exited = spawnSync(process.execPath, ["-e", ""], { env: { ...process.env, HOME: f.home } });
    assert.strictEqual(exited.status, 0);
    const pid = recordAlive ? process.pid : exited.pid;
    const fifoPid = recordAlive ? exited.pid : process.pid;
    const token = "00000000-0000-4000-8000-000000000001";
    const prefix = join(dir, token);
    const at = new Date().toISOString();
    const record = { version: 2, run: RUN, token, pid, at, armedAt: at, orca: f.orca };
    const result = { outcome: "sent", at, status: 0, signal: null, error: null, stdout: "", stderr: "" };
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${prefix}.timer.json`, JSON.stringify(record));
    writeFileSync(`${prefix}.claim`, "send");
    writeFileSync(`${prefix}.result.json`, JSON.stringify(result));
    const endpoint = `${prefix}.${fifoPid}.alive`;
    assert.strictEqual(spawnSync("mkfifo", ["-m", "600", endpoint]).status, 0);

    const replacement = arm(f, 60_000, probe === "unsignalable" ? unsignalable(process.pid) : {}).timer;
    try {
      for (const suffix of ["timer.json", "claim", "result.json"]) {
        assert.strictEqual(existsSync(`${prefix}.${suffix}`), recordAlive, suffix);
      }
      assert.strictEqual(existsSync(endpoint), !recordAlive, endpoint);
    } finally {
      json(f, ["cancel", "--run", RUN]);
      await waitFor(() => !isAlive(replacement.pid), "the replacement timer to exit");
    }
  });
}

test("concurrent status checks recover an unclaimed legacy timer with an exited process at its original deadline", async () => {
  const f = fixture();
  const exited = spawnSync(process.execPath, ["-e", ""], { env: { ...process.env, HOME: f.home } });
  assert.strictEqual(exited.status, 0);
  const original = legacyTimer(f, new Date(Date.now() + 2_000).toISOString(), exited.pid);
  async function inspect() {
    const { stdout } = await promisify(execFile)(process.execPath, [SCRIPT, "status", "--run", RUN], { env: fixtureEnv(f) });
    return JSON.parse(stdout).timer;
  }
  const timers = await runTwiceConcurrently(inspect);
  for (const timer of timers) {
    assert.strictEqual(timer.token, original.token);
    assert.strictEqual(timer.at, original.at);
    assert.notStrictEqual(timer.pid, original.pid);
    assert.notStrictEqual(timer.state, "lost");
  }
  assert.strictEqual(timers[0].pid, timers[1].pid);
  await waitFor(() => json(f, ["status", "--run", RUN]).timer.state === "sent", "the legacy wake at its original deadline");
  assert.strictEqual(calls(f).length, 1);
  assert.ok(calls(f)[0].at >= Date.parse(original.at));
});

test("status leaves a legacy timer lost two minutes after its deadline", async () => {
  const f = fixture();
  const exited = spawnSync(process.execPath, ["-e", ""], { env: { ...process.env, HOME: f.home } });
  assert.strictEqual(exited.status, 0);
  const original = legacyTimer(f, new Date(Date.now() - 120_000).toISOString(), exited.pid);
  const migration = join(runDir(f.home, RUN), `${original.token}.migration`);

  const { timer } = json(f, ["status", "--run", RUN]);
  await delay(250);
  assert.deepStrictEqual(
    { state: timer.state, migrated: existsSync(migration), wakes: calls(f).length },
    { state: "lost", migrated: false, wakes: 0 },
  );
});

for (const orca of ["./bin/orca", "fake-orca"]) {
  test(`legacy status follows the original process lifetime with --orca ${orca}`, async () => {
    const f = fixture();
    const pid = decoy({ ...process.env, PATH: `${dirname(f.orca)}:/usr/bin:/bin` });
    const original = legacyTimer({ ...f, orca }, new Date(Date.now() + 60_000).toISOString(), pid);
    const dir = runDir(f.home, RUN);
    const { timer } = json(f, ["status", "--run", RUN], { PATH: "/usr/bin:/bin" });

    assert.strictEqual(existsSync(join(dir, `${original.token}.migration`)), false, "migration PID file");
    assert.strictEqual(timer.pid, original.pid);
    assert.strictEqual(timer.state, "pending");
    assert.deepStrictEqual(JSON.parse(readFileSync(join(dir, `${original.token}.timer.json`), "utf8")), original);

    process.kill(pid, "SIGTERM");
    await waitFor(() => !isAlive(pid), "the original legacy process to exit");
    const afterExit = json(f, ["status", "--run", RUN], { PATH: "/usr/bin:/bin" }).timer;
    assert.strictEqual(afterExit.state, "lost");
    assert.strictEqual(afterExit.pid, original.pid);
    assert.strictEqual(existsSync(join(dir, `${original.token}.migration`)), false);

    const replacement = arm(f, 60_000).timer;
    assert.notStrictEqual(replacement.token, original.token);
    assert.strictEqual(replacement.state, "pending");
    assert.strictEqual(json(f, ["status", "--run", RUN]).timer.token, replacement.token);
    json(f, ["cancel", "--run", RUN]);
    assert.deepStrictEqual(calls(f), []);
  });
}

test("status migrates a legacy timer with an absolute --orca path only after its original process exits", async () => {
  const f = fixture();
  const pid = decoy();
  const original = legacyTimer(f, new Date(Date.now() + 5_000).toISOString(), pid);
  const dir = runDir(f.home, RUN);
  const files = readdirSync(dir).sort();

  const { timer } = json(f, ["status", "--run", RUN]);

  assert.deepStrictEqual(readdirSync(dir).sort(), files, "status started a migration worker beside a live original process");
  assert.strictEqual(timer.pid, original.pid);
  assert.strictEqual(timer.state, "pending");
  assert.deepStrictEqual(JSON.parse(readFileSync(join(dir, `${original.token}.timer.json`), "utf8")), original);

  process.kill(pid, "SIGTERM");
  await waitFor(() => !isAlive(pid), "the original legacy process to exit");
  const migrated = json(f, ["status", "--run", RUN]).timer;
  assert.ok(existsSync(join(dir, `${original.token}.migration`)), "migration PID file");
  assert.notStrictEqual(migrated.pid, original.pid);
  assert.strictEqual(migrated.state, "pending");
  await waitFor(() => json(f, ["status", "--run", RUN]).timer.state === "sent", "the migrated wake at the original deadline");
  assert.strictEqual(calls(f).length, 1);
  assert.ok(calls(f)[0].at >= Date.parse(original.at));
});

test("status starts no migration worker beside an absolute --orca legacy timer whose live original PID it cannot signal", () => {
  const f = fixture();
  const pid = decoy();
  const original = legacyTimer(f, new Date(Date.now() + 60_000).toISOString(), pid);
  const dir = runDir(f.home, RUN);
  const files = readdirSync(dir).sort();

  const { timer } = json(f, ["status", "--run", RUN], unsignalable(pid));

  assert.deepStrictEqual(readdirSync(dir).sort(), files, "status started a migration worker beside a live original process");
  assert.deepStrictEqual({ pid: timer.pid, state: timer.state }, { pid: original.pid, state: "pending" });
});

test("status migrates a legacy timer whose original process exited less than one minute after its deadline and sends one wake", async () => {
  const f = fixture();
  const exited = spawnSync(process.execPath, ["-e", ""], { env: { ...process.env, HOME: f.home } });
  assert.strictEqual(exited.status, 0);
  const original = legacyTimer(f, new Date(Date.now() - 30_000).toISOString(), exited.pid);

  json(f, ["status", "--run", RUN]);

  await waitFor(() => json(f, ["status", "--run", RUN]).timer.state === "sent", "the overdue legacy wake");
  assert.ok(existsSync(join(runDir(f.home, RUN), `${original.token}.migration`)), "migration PID file");
  await delay(500);
  assert.strictEqual(calls(f).length, 1);
  assert.ok(calls(f)[0].argv.some((arg) => arg.endsWith(`token: ${original.token}`)));
});

test("status leaves a legacy timer with a live original PID lost after its deadline without migrating it", async () => {
  const f = fixture();
  const pid = decoy();
  const original = legacyTimer(f, new Date(Date.now() - 5_000).toISOString(), pid);
  const dir = runDir(f.home, RUN);
  const files = readdirSync(dir).sort();

  const { timer } = json(f, ["status", "--run", RUN]);

  assert.strictEqual(timer.state, "lost");
  assert.strictEqual(timer.pid, original.pid);
  assert.deepStrictEqual(readdirSync(dir).sort(), files, "status started a migration worker beside a live original process");
  assert.deepStrictEqual(JSON.parse(readFileSync(join(dir, `${original.token}.timer.json`), "utf8")), original);
  await delay(500);
  assert.deepStrictEqual(calls(f), []);
  assert.ok(isAlive(pid));
});

test("a starting legacy migration keeps the timer pending after the original process exits", async () => {
  const f = fixture();
  const exited = spawnSync(process.execPath, ["-e", ""], { env: { ...process.env, HOME: f.home } });
  assert.strictEqual(exited.status, 0);
  const original = legacyTimer(f, new Date(Date.now() + 60_000).toISOString(), exited.pid);
  const dir = runDir(f.home, RUN);
  const migration = join(dir, `${original.token}.migration`);
  const release = gateFifo(f);
  try {
    const { timer } = json(f, ["status", "--run", RUN], { PATH: f.home });
    assert.strictEqual(timer.state, "pending");
    assert.strictEqual(existsSync(migration), false);
  } finally {
    release();
    await waitFor(() => existsSync(migration), "the migration worker to publish its PID");
    json(f, ["cancel", "--run", RUN]);
  }
});

test("another caller's starting migration worker keeps a legacy timer pending when a status call's own worker fails", async () => {
  const f = fixture();
  const exited = spawnSync(process.execPath, ["-e", ""], { env: { ...process.env, HOME: f.home } });
  assert.strictEqual(exited.status, 0);
  const original = legacyTimer(f, new Date(Date.now() + 8_000).toISOString(), exited.pid);
  const dir = runDir(f.home, RUN);
  const registrations = () => readdirSync(dir).filter((name) => name.startsWith(`${original.token}.`) && name.endsWith(".migrating"));
  const release = gateFifo(f);
  const held = promisify(execFile)(process.execPath, [SCRIPT, "status", "--run", RUN], { env: fixtureEnv(f, { PATH: f.home }) });
  try {
    await waitFor(() => existsSync(join(f.home, "gated")), "the first migration worker to wait before creating its FIFO");
    const { timer } = json(f, ["status", "--run", RUN], { PATH: join(f.home, "no-mkfifo") });
    assert.strictEqual(timer.state, "pending");
    assert.strictEqual(JSON.parse((await held).stdout).timer.state, "pending");
    await waitFor(() => registrations().length === 1, "the failed migration worker to remove its registration");
  } finally {
    release();
  }
  await waitFor(() => existsSync(join(dir, `${original.token}.migration`)), "the released migration worker to publish its PID");
  await waitFor(() => json(f, ["status", "--run", RUN]).timer.state === "sent", "the migrated wake at the original deadline");
  await waitFor(() => registrations().length === 0, "the migration worker to remove its registration");
  await delay(500);
  assert.strictEqual(calls(f).length, 1);
  assert.ok(calls(f)[0].at >= Date.parse(original.at));
});

test("failed legacy migration reports lost with a dead original PID and an exited worker's registration", () => {
  const f = fixture();
  const [original, worker] = [0, 1].map(() => spawnSync(process.execPath, ["-e", ""], { env: { ...process.env, HOME: f.home } }));
  assert.strictEqual(original.status, 0);
  assert.strictEqual(worker.status, 0);
  const { token } = legacyTimer(f, new Date(Date.now() + 10_000).toISOString(), original.pid);
  writeFileSync(join(runDir(f.home, RUN), `${token}.${worker.pid}.migrating`), "");
  const { timer } = json(f, ["status", "--run", RUN], { PATH: f.home });
  assert.strictEqual(timer.state, "lost");
});

function exitedPid(f: Fixture): number {
  const exited = spawnSync(process.execPath, ["-e", ""], { env: { ...process.env, HOME: f.home } });
  assert.strictEqual(exited.status, 0);
  return exited.pid;
}

test("failed legacy migration reports lost beside a live registration for another token", () => {
  const f = fixture();
  legacyTimer(f, new Date(Date.now() + 10_000).toISOString(), exitedPid(f));
  writeFileSync(join(runDir(f.home, RUN), `00000000-0000-4000-8000-000000000002.${decoy()}.migrating`), "");
  const { timer } = json(f, ["status", "--run", RUN], { PATH: f.home });
  assert.strictEqual(timer.state, "lost");
});

test("a registered migration worker that status cannot signal keeps a failed legacy migration pending", () => {
  const f = fixture();
  const { token } = legacyTimer(f, new Date(Date.now() + 10_000).toISOString(), exitedPid(f));
  const worker = decoy();
  writeFileSync(join(runDir(f.home, RUN), `${token}.${worker}.migrating`), "");
  const { timer } = json(f, ["status", "--run", RUN], { PATH: f.home, ...unsignalable(worker) });
  assert.strictEqual(timer.state, "pending");
});

for (const variant of ["a version-2 record", "a dead legacy send claim", "an exited published worker", "an exited published worker and a reused original PID"]) {
  test(`a live migration registration leaves ${variant} without a FIFO reader lost`, () => {
    const f = fixture();
    const original = legacyTimer(f, new Date(Date.now() + 10_000).toISOString(), variant.endsWith("reused original PID") ? decoy() : exitedPid(f));
    const prefix = join(runDir(f.home, RUN), original.token);
    if (variant === "a version-2 record") writeFileSync(`${prefix}.timer.json`, JSON.stringify({ ...original, version: 2 }));
    if (variant === "a dead legacy send claim") writeFileSync(`${prefix}.claim`, "send");
    if (variant.startsWith("an exited published worker")) writeFileSync(`${prefix}.migration`, String(exitedPid(f)));
    writeFileSync(`${prefix}.${decoy()}.migrating`, "");
    const files = readdirSync(runDir(f.home, RUN)).sort();

    const { timer } = json(f, ["status", "--run", RUN]);

    assert.strictEqual(timer.state, "lost");
    assert.deepStrictEqual(readdirSync(runDir(f.home, RUN)).sort(), files, "status started a migration worker");
  });
}

test("a migration worker removes its registration when its timer is cancelled", async () => {
  const f = fixture();
  const original = legacyTimer(f, new Date(Date.now() + 60_000).toISOString(), exitedPid(f));
  const dir = runDir(f.home, RUN);
  const registrations = () => readdirSync(dir).filter((name) => name.endsWith(".migrating"));
  const migrated = json(f, ["status", "--run", RUN]).timer;
  assert.strictEqual(migrated.state, "pending");
  assert.deepStrictEqual(registrations(), [`${original.token}.${migrated.pid}.migrating`]);

  const cancelled = json(f, ["cancel", "--run", RUN]);

  assert.deepStrictEqual({ state: cancelled.timer.state, process: cancelled.process }, { state: "cancelled", process: "stopped" });
  await waitFor(() => registrations().length === 0, "the cancelled migration worker to remove its registration");
  assert.deepStrictEqual(calls(f), []);
});

test("re-arming removes the migration registrations of an earlier legacy token", () => {
  const f = fixture();
  const original = legacyTimer(f, new Date(Date.now() + 60_000).toISOString());
  const dir = runDir(f.home, RUN);
  const exited = spawnSync(process.execPath, ["-e", ""], { env: { ...process.env, HOME: f.home } });
  assert.strictEqual(exited.status, 0);
  const registrations = [exited.pid, decoy()].map((pid) => join(dir, `${original.token}.${pid}.migrating`));
  for (const path of registrations) writeFileSync(path, "");

  arm(f, 60_000);

  for (const path of registrations) assert.strictEqual(existsSync(path), false, path);
  assert.ok(existsSync(join(dir, `${original.token}.timer.json`)));
});

for (const phase of ["before migration", "after the migration worker exits"]) {
  test(`status and cancel preserve an in-flight legacy send ${phase}`, () => {
    const f = fixture();
    const original = legacyTimer(f, new Date().toISOString());
    const dir = runDir(f.home, RUN);
    if (phase === "after the migration worker exits") {
      const exited = spawnSync(process.execPath, ["-e", ""], { env: { ...process.env, HOME: f.home } });
      assert.strictEqual(exited.status, 0);
      writeFileSync(join(dir, `${original.token}.migration`), String(exited.pid));
    }
    writeFileSync(join(dir, `${original.token}.claim`), "send");
    const { timer } = json(f, ["status", "--run", RUN]);
    assert.strictEqual(timer.state, "sending");
    if (phase === "before migration") assert.strictEqual(timer.pid, original.pid);
    assert.strictEqual(json(f, ["cancel", "--run", RUN]).process, "untouched");
    assert.ok(isAlive(original.pid));
    assert.deepStrictEqual(calls(f), []);
  });
}

test("an expired legacy send claim reports lost with a live original PID", () => {
  const f = fixture();
  const original = legacyTimer(f, new Date().toISOString());
  const claim = join(runDir(f.home, RUN), `${original.token}.claim`);
  const claimedAt = new Date(Date.now() - 61_000);
  writeFileSync(claim, "send");
  utimesSync(claim, claimedAt, claimedAt);
  const mtime = lstatSync(claim).mtimeMs;

  assert.strictEqual(json(f, ["status", "--run", RUN]).timer.state, "lost");
  assert.strictEqual(json(f, ["cancel", "--run", RUN]).process, "untouched");
  assert.strictEqual(readFileSync(claim, "utf8"), "send");
  assert.strictEqual(lstatSync(claim).mtimeMs, mtime);
  assert.ok(isAlive(original.pid));
  assert.deepStrictEqual(calls(f), []);
});

function pidOneSkip(): string | false {
  if (process.getuid?.() === 0) return "root can signal every process";
  try {
    process.kill(1, 0);
    return "this user can signal PID 1";
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "EPERM") return false;
    return `probing PID 1 failed: ${String(err)}`;
  }
}

test("a legacy send whose PID belongs to another user reports lost and can be replaced", { skip: pidOneSkip() }, () => {
  const f = fixture();
  const original = legacyTimer(f, new Date().toISOString(), 1);
  writeFileSync(join(runDir(f.home, RUN), `${original.token}.claim`), "send");

  assert.strictEqual(json(f, ["status", "--run", RUN]).timer.state, "lost");
  assert.strictEqual(json(f, ["cancel", "--run", RUN]).process, "untouched");
  const replacement = arm(f, 60_000).timer;
  assert.notStrictEqual(replacement.token, original.token);
  assert.strictEqual(replacement.state, "pending");
});

test("a fresh legacy send claim reports lost when status cannot signal the live original PID", () => {
  const f = fixture();
  const original = legacyTimer(f, new Date().toISOString());
  writeFileSync(join(runDir(f.home, RUN), `${original.token}.claim`), "send");

  assert.strictEqual(json(f, ["status", "--run", RUN], unsignalable(original.pid)).timer.state, "lost");
});

for (const claim of ["cancel", "send"]) {
  test(`re-arming preserves the legacy ${claim} claim and its timer files`, () => {
    const f = fixture();
    const original = legacyTimer(f, new Date().toISOString());
    const prefix = join(runDir(f.home, RUN), original.token);
    writeFileSync(`${prefix}.claim`, claim);
    if (claim === "send") {
      const exited = spawnSync(process.execPath, ["-e", ""], { env: { ...process.env, HOME: f.home } });
      assert.strictEqual(exited.status, 0);
      writeFileSync(`${prefix}.migration`, String(exited.pid));
      const result = { outcome: "sent", at: original.at, status: 0, signal: null, error: null, stdout: "", stderr: "" };
      writeFileSync(`${prefix}.result.json`, JSON.stringify(result));
    }

    arm(f, 60_000);

    assert.strictEqual(readFileSync(`${prefix}.claim`, "utf8"), claim);
    assert.ok(existsSync(`${prefix}.timer.json`));
    if (claim === "send") {
      assert.ok(existsSync(`${prefix}.migration`));
      assert.ok(existsSync(`${prefix}.result.json`));
    }
    assert.ok(isAlive(original.pid));
  });
}

test("cancel refuses a timer record with an invalid PID", () => {
  const f = fixture();
  const { token, pid } = arm(f, 60_000).timer;
  retarget(f, token, 0);

  const result = cli(f, ["cancel", "--run", RUN]);

  assert.strictEqual(result.status, 2);
  assert.strictEqual(result.stdout, "");
  assert.match(result.stderr, /malformed/);
  retarget(f, token, pid);
  assert.strictEqual(json(f, ["cancel", "--run", RUN]).process, "stopped");
});

describe("timer lifecycle", { concurrency: true }, () => {
  test("an armed timer sends one literal wake mail to the Run mailbox at its deadline, then exits", async () => {
    const f = fixture();
    const armed = arm(f, 4_000);
    assert.strictEqual(armed.timer.state, "pending");
    assert.strictEqual(armed.superseded, null);
    const { token, at, pid } = armed.timer;
    const path = join(runDir(f.home, RUN), `${token}.${pid}.alive`);
    const endpoint = lstatSync(path);
    assert.ok(endpoint.isFIFO());
    assert.strictEqual(endpoint.mode & 0o777, 0o600);

    await waitFor(() => json(f, ["status", "--run", RUN]).timer.state === "sent", "the wake to be sent");
    await waitFor(() => !isAlive(pid), "the timer process to exit");
    assert.strictEqual(existsSync(path), false);
    await delay(500);

    const sent = calls(f);
    assert.strictEqual(sent.length, 1, "the timer sent more or fewer than one wake");
    assert.deepStrictEqual(sent[0].argv, [
      "orchestration", "send",
      "--to", `run:${RUN}`,
      "--subject", WAKE_SUBJECT,
      "--body", `${WAKE_MARKER}\nrun: ${RUN}\ntoken: ${token}`,
      "--json",
    ]);
    assert.ok(sent[0].at >= Date.parse(at), "the wake was sent before its deadline");
    const reported = json(f, ["status", "--run", RUN]).timer;
    assert.strictEqual(reported.token, token);
    assert.strictEqual(reported.result.outcome, "sent");
    assert.strictEqual(reported.result.status, 0);
  });

  test("cancel stops the owned timer process and no wake is sent", async () => {
    const f = fixture();
    const { token, pid } = arm(f, 60_000).timer;

    const cancelled = json(f, ["cancel", "--run", RUN]);

    assert.strictEqual(cancelled.timer.token, token);
    assert.strictEqual(cancelled.timer.state, "cancelled");
    assert.strictEqual(cancelled.process, "stopped");
    await waitFor(() => !isAlive(pid), "the cancelled timer process to be gone");
    assert.strictEqual(existsSync(join(runDir(f.home, RUN), `${token}.${pid}.alive`)), false);
    assert.strictEqual(json(f, ["status", "--run", RUN]).timer.state, "cancelled");
    assert.strictEqual(json(f, ["cancel", "--run", RUN]).process, "untouched");
    assert.deepStrictEqual(calls(f), []);
  });

  test("a sleeping timer sees its cancellation claim even when its record names another PID", async () => {
    const f = fixture();
    const { token, pid } = arm(f, 60_000).timer;
    const unrelated = decoy();
    retarget(f, token, unrelated);
    assert.strictEqual(json(f, ["status", "--run", RUN]).timer.state, "lost");

    const cancelled = json(f, ["cancel", "--run", RUN]);

    assert.strictEqual(cancelled.timer.state, "cancelled");
    assert.strictEqual(cancelled.process, "not-running");
    assert.strictEqual(isAlive(unrelated), true, "cancel signalled a process the timer does not own");
    await waitFor(() => !isAlive(pid), "the cancelled timer to exit before its deadline");
    assert.deepStrictEqual(calls(f), []);
  });

  test("an unclaimed timer exits before its deadline when its token is no longer current", async () => {
    const f = fixture();
    const { token, pid } = arm(f, 60_000).timer;
    const dir = runDir(f.home, RUN);
    const replacement = "00000000-0000-4000-8000-000000000000";
    const record = JSON.parse(readFileSync(join(dir, `${token}.timer.json`), "utf8"));
    writeFileSync(join(dir, `${replacement}.timer.json`), `${JSON.stringify({ ...record, token: replacement, pid: decoy() })}\n`);
    writeFileSync(join(dir, "next.json"), `${JSON.stringify({ token: replacement })}\n`);
    renameSync(join(dir, "next.json"), join(dir, "current.json"));

    await waitFor(() => !isAlive(pid), "the replaced timer to exit before its deadline");

    assert.strictEqual(existsSync(join(dir, `${token}.${pid}.alive`)), false);
    assert.strictEqual(existsSync(join(dir, `${token}.claim`)), false, "the replaced timer claimed its token");
    assert.deepStrictEqual(calls(f), []);
  });

  test("a timer whose token is replaced as it claims the send keeps the claim and sends no wake", async () => {
    const f = fixture();
    const dir = runDir(f.home, RUN);
    const replacement = "00000000-0000-4000-8000-000000000000";
    const next = join(dir, "next.json");
    const swap = join(f.home, "swap-current.cjs");
    writeFileSync(swap, `const fs = require("node:fs");
if (process.argv[1] === ${JSON.stringify(SCRIPT)} && process.argv[2] === "fire") {
  const link = fs.linkSync;
  fs.linkSync = function (existing, target) {
    if (String(target).endsWith(".claim")) fs.renameSync(${JSON.stringify(next)}, ${JSON.stringify(join(dir, "current.json"))});
    return link.call(this, existing, target);
  };
  require("node:module").syncBuiltinESMExports();
}
`);
    const at = new Date(Date.now() + 60_000).toISOString();
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${replacement}.timer.json`), JSON.stringify({ version: 2, run: RUN, token: replacement, at, armedAt: at, pid: decoy(), orca: f.orca }));
    writeFileSync(next, JSON.stringify({ token: replacement }));

    const { token, pid } = arm(f, 2_000, { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${JSON.stringify(swap)}` }).timer;
    await waitFor(() => !isAlive(pid), "the replaced timer to exit after claiming its token");

    assert.deepStrictEqual(calls(f), [], "the replaced timer sent a wake");
    assert.strictEqual(readFileSync(join(dir, `${token}.claim`), "utf8"), "send");
    assert.strictEqual(existsSync(join(dir, `${token}.result.json`)), false);
    assert.strictEqual(existsSync(next), false);
    assert.strictEqual(json(f, ["status", "--run", RUN]).timer.token, replacement);
  });

  test("re-arming supersedes the earlier timer, so only the current token is sent", async () => {
    const f = fixture();
    const unrelated = decoy();
    const first = arm(f, 60_000).timer;
    retarget(f, first.token, unrelated);
    const second = arm(f, 3500);

    assert.deepStrictEqual(second.superseded, { token: first.token, state: "cancelled", process: "not-running" });
    assert.strictEqual(isAlive(unrelated), true, "arm signalled a process the timer does not own");
    await waitFor(() => !isAlive(first.pid), "the superseded timer to exit before its deadline");
    const firstBody = `${WAKE_MARKER}\nrun: ${RUN}\ntoken: ${first.token}`;
    assert.strictEqual(calls(f).some((call) => call.argv.includes(firstBody)), false, "the superseded timer sent a wake");
    await waitFor(() => json(f, ["status", "--run", RUN]).timer.state === "sent", "the current wake to be sent");

    const sent = calls(f);
    assert.strictEqual(sent.length, 1);
    assert.ok(sent[0].argv.includes(`${WAKE_MARKER}\nrun: ${RUN}\ntoken: ${second.timer.token}`));
  });

  test("re-arming stops a pending owned timer process", async () => {
    const f = fixture();
    const first = arm(f, 60_000).timer;
    const second = arm(f, 60_000);

    assert.deepStrictEqual(second.superseded, { token: first.token, state: "cancelled", process: "stopped" });
    await waitFor(() => !isAlive(first.pid), "the superseded timer process to be gone");
    assert.strictEqual(existsSync(join(runDir(f.home, RUN), `${first.token}.${first.pid}.alive`)), false);
    assert.strictEqual(json(f, ["status", "--run", RUN]).timer.token, second.timer.token);
    assert.strictEqual(json(f, ["cancel", "--run", RUN]).process, "stopped");
  });

  test("a failed send is recorded for status, exits 1, and is not retried", async () => {
    const f = fixture(3);
    const { token, at, pid } = arm(f, 3000).timer;

    const fired = cli(f, ["fire", "--run", RUN, "--token", token, "--at", new Date().toISOString(), "--orca", f.orca]);

    assert.strictEqual(fired.status, 1);
    assert.match(fired.stderr, new RegExp(`wake for run ${RUN} token ${token} was not sent: status 3`));
    const reported = json(f, ["status", "--run", RUN]).timer;
    assert.strictEqual(reported.state, "failed");
    assert.strictEqual(reported.result.status, 3);
    assert.match(reported.result.stderr, /fake orca refused the send/);
    await waitFor(() => !isAlive(pid) && Date.now() > Date.parse(at), "the armed timer process to pass its deadline and exit");
    assert.strictEqual(calls(f).length, 1, "the armed timer sent a second wake after the failure");
  });

  test("a timer whose process ended without sending reports lost and is pruned on re-arm", async () => {
    const f = fixture();
    const { pid, token } = arm(f, 60_000).timer;
    process.kill(pid, "SIGKILL");
    await waitFor(() => !isAlive(pid), "the killed timer process to end");

    assert.strictEqual(json(f, ["status", "--run", RUN]).timer.state, "lost");
    arm(f, 60_000);
    const prefix = join(runDir(f.home, RUN), token);
    assert.strictEqual(existsSync(`${prefix}.timer.json`), false);
    assert.strictEqual(existsSync(`${prefix}.claim`), false);
    assert.strictEqual(existsSync(`${prefix}.${pid}.alive`), false);
    assert.deepStrictEqual(calls(f), []);
  });
});

for (const operation of ["cancel", "re-arm"]) {
  test(`${operation} leaves a decoy alive while another process holds the recorded FIFO open`, async () => {
    const f = fixture();
    const dir = runDir(f.home, RUN);
    const timer = arm(f, 60_000).timer;
    const unrelated = decoy();
    const guard = join(f.home, "signal-guard.cjs");
    writeFileSync(guard, `const probe = process.kill;
process.kill = (pid, signal) => {
  if (signal !== 0) throw new Error("timer attempted to signal a process");
  return probe(pid, 0);
};
`);
    const env = { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${JSON.stringify(guard)}` };
    const path = join(dir, `${timer.token}.${unrelated}.alive`);
    assert.strictEqual(spawnSync("mkfifo", ["-m", "600", path]).status, 0);
    const reader = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      retarget(f, timer.token, unrelated);
      const started = performance.now();
      const outcome = operation === "cancel"
        ? json(f, ["cancel", "--run", RUN], env).process
        : arm(f, 60_000, env).superseded.process;
      const elapsed = performance.now() - started;
      assert.ok(isAlive(unrelated));
      assert.strictEqual(outcome, "still-running");
      assert.ok(elapsed >= 2_000, `${operation} returned after ${elapsed} ms with a live reader`);
      await waitFor(() => !isAlive(timer.pid), "the original timer to exit before its deadline");
      assert.deepStrictEqual(calls(f), []);
    } finally {
      closeSync(reader);
    }
  });

  test(`${operation} leaves a reused PID with a readerless FIFO running`, async () => {
    const f = fixture();
    const dir = runDir(f.home, RUN);
    const timer = arm(f, 60_000).timer;
    const path = join(dir, `${timer.token}.${timer.pid}.alive`);
    process.kill(timer.pid, "SIGKILL");
    await waitFor(() => !isAlive(timer.pid), "the original timer process to exit");
    assert.ok(lstatSync(path).isFIFO());
    const unrelated = decoy();
    const stalePath = join(dir, `${timer.token}.${unrelated}.alive`);
    renameSync(path, stalePath);
    retarget(f, timer.token, unrelated);
    assert.strictEqual(json(f, ["status", "--run", RUN]).timer.state, "lost");

    if (operation === "cancel") {
      assert.strictEqual(json(f, ["cancel", "--run", RUN]).process, "not-running");
    } else {
      assert.strictEqual(spawnSync("mkfifo", ["-m", "600", path]).status, 0);
      const reader = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
      try {
        assert.deepStrictEqual(arm(f, 60_000).superseded, { token: timer.token, state: "cancelled", process: "not-running" });
        assert.ok(lstatSync(stalePath).isFIFO());
        assert.ok(isOwnedRunning(dir, timer));
      } finally {
        closeSync(reader);
      }
    }
    assert.ok(isAlive(unrelated));
    assert.deepStrictEqual(calls(f), []);
  });
}

test("fixture teardown stops a late worker and leaves a decoy with a live FIFO reader alone", async (t) => {
  const f = fixture();
  const dir = runDir(f.home, RUN);
  const unrelated = decoy();
  const first = arm(f, 60_000).timer;
  retarget(f, first.token, unrelated);
  gateFifo(f);
  const late = arm(f, 60_000, { PATH: f.home }).timer;
  assert.strictEqual(late.state, "lost");
  retarget(f, late.token, unrelated);
  const path = join(dir, `${late.token}.${unrelated}.alive`);
  assert.strictEqual(spawnSync("mkfifo", ["-m", "600", path]).status, 0);
  const reader = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  const guard = t.mock.method(process, "kill", () => assert.fail("fixture cleanup used a numeric PID"));
  try {
    assert.strictEqual(fixtureWorkersExited(f.home), false);
    await stopFixtureTimers(f.home);
    assert.strictEqual(fixtureWorkersExited(f.home), true);
  } finally {
    guard.mock.restore();
    closeSync(reader);
  }
  assert.ok(isAlive(unrelated));
  assert.deepStrictEqual(calls(f), []);
});

test("a failed FIFO launch returns lost and the fire command reports the cause", async () => {
  const f = fixture();
  const env = { PATH: f.home };
  const timer = arm(f, 10_000, env).timer;
  assert.strictEqual(timer.state, "lost");
  await waitFor(() => !isAlive(timer.pid), "the failed timer process to exit");
  const failed = cli(f, ["fire", "--run", RUN, "--token", timer.token, "--at", timer.at, "--orca", f.orca], env);
  assert.strictEqual(failed.status, 2);
  assert.match(failed.stderr, /cannot create timer endpoint/);
  assert.deepStrictEqual(calls(f), []);
});

function gateFifo(f: Fixture): () => void {
  const gate = join(f.home, "release");
  const shim = join(f.home, "mkfifo");
  writeFileSync(shim, `#!${process.execPath}
const { existsSync, writeFileSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
writeFileSync(${JSON.stringify(join(f.home, "gated"))}, "");
const until = Date.now() + 10_000;
while (!existsSync(${JSON.stringify(gate)}) && existsSync(${JSON.stringify(join(runDir(f.home, RUN), "current.json"))})) {
  if (Date.now() >= until) process.exit(1);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
}
process.exitCode = spawnSync("mkfifo", process.argv.slice(2), { env: { ...process.env, PATH: ${JSON.stringify(process.env.PATH)} } }).status ?? 1;
`, { mode: 0o755 });
  return () => writeFileSync(gate, "");
}

test("arm waits up to two seconds for a FIFO and a late reader can still become pending", async () => {
  const f = fixture();
  const release = gateFifo(f);
  const start = performance.now();
  const timer = arm(f, 15_000, { PATH: f.home }).timer;
  const elapsed = performance.now() - start;
  release();
  await waitFor(() => isOwnedRunning(runDir(f.home, RUN), timer), "the delayed FIFO reader to open");

  assert.ok(elapsed >= 2_000 && elapsed < 6_000, `arm returned after ${elapsed} ms`);
  assert.strictEqual(timer.state, "lost");
  assert.strictEqual(json(f, ["status", "--run", RUN]).timer.state, "pending");
  assert.strictEqual(json(f, ["cancel", "--run", RUN]).process, "stopped");
  assert.deepStrictEqual(calls(f), []);
});

test("arm waits for its child's FIFO when it cannot signal the child", () => {
  const f = fixture();
  assert.strictEqual(arm(f, 60_000, unsignalable("all")).timer.state, "pending");
});

for (const operation of ["cancel", "re-arm"]) {
  test(`${operation} before FIFO readiness lets the released child exit immediately`, async () => {
    const f = fixture();
    const release = gateFifo(f);
    const dir = runDir(f.home, RUN);
    const original = arm(f, 60_000, { PATH: f.home }).timer;
    assert.strictEqual(original.state, "lost");
    let current = original;
    try {
      if (operation === "cancel") {
        assert.strictEqual(json(f, ["cancel", "--run", RUN]).process, "not-running");
      } else {
        const replacement = arm(f, 60_000);
        assert.strictEqual(replacement.superseded.process, "not-running");
        assert.ok(existsSync(join(dir, `${original.token}.timer.json`)));
        current = replacement.timer;
      }
    } finally {
      release();
    }
    await waitFor(() => !isAlive(original.pid), "the released child to exit before its deadline");
    assert.strictEqual(existsSync(join(dir, `${original.token}.${original.pid}.alive`)), false);
    const { timer } = json(f, ["status", "--run", RUN]);
    assert.strictEqual(timer.token, current.token);
    assert.strictEqual(timer.state, operation === "cancel" ? "cancelled" : "pending");
    assert.deepStrictEqual(calls(f), []);
  });
}
