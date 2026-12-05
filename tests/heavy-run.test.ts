import { emptyState, formatStatus, measure, qualifies, reconcile, replaceJson, retainTerminal, validateState } from "../scripts/heavy-run.ts";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const helper = fileURLToPath(new URL("../scripts/heavy-run.ts", import.meta.url));
const barrier = fileURLToPath(new URL("./fixtures/heavy-run/barrier.ts", import.meta.url));
function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "heavy-run-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const receipt = join(home, "receipt.json");
  const marker = join(home, "marker");
  const options = { cwd: home, env: { ...process.env, HOME: home }, timeout: 8000 };
  const run = (...argv: string[]) => spawnSync(process.execPath, [helper, "run", "--label", "unit", "--receipt", receipt, "--", ...argv], options);
  return { home, receipt, marker, options, run };
}
const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const append = "require('node:fs').appendFileSync(process.argv[1], 'x');";

test("empty queue passes cwd, arguments, output bytes and status", t => {
  const f = fixture(t);
  const result = f.run(process.execPath, "-e", "require('node:fs').writeFileSync('marker', process.argv[1]); process.stdout.write(Buffer.from([0,255])); process.stderr.write(Buffer.from([254,0])); process.exitCode=3", "x y;$");
  assert.equal(result.status, 3, result.stderr.toString());
  assert.deepEqual(result.stdout, Buffer.from([0, 255]));
  assert.deepEqual(result.stderr, Buffer.from([254, 0]));
  assert.equal(readFileSync(f.marker, "utf8"), "x y;$");
  assert.equal(read(f.receipt).complete, true);
});
test("a command returning 125 executes once and records its result", t => {
  const f = fixture(t);
  assert.equal(f.run(process.execPath, "-e", append + "process.exitCode = 125", f.marker).status, 125);
  assert.equal(readFileSync(f.marker, "utf8"), "x");
  assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch, read(f.receipt).code], [true, "started", 125]);
});
test("unavailable queue produces independent no-launch proof", t => {
  const f = fixture(t);
  writeFileSync(join(f.home, ".local"), "");
  assert.equal(f.run(process.execPath, "-e", append, f.marker).status, 125);
  assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch], [true, "not-started"]);
  assert.equal(existsSync(f.marker), false);
});
for (const symlink of [false, true]) {
  test("refuses an occupied receipt: " + (symlink ? "symlink" : "file"), t => {
    const f = fixture(t);
    if (symlink) symlinkSync(join(f.home, "absent"), f.receipt);
    else writeFileSync(f.receipt, "previous");
    assert.equal(f.run(process.execPath, "-e", append, f.marker).status, 125);
    if (symlink) assert.equal(existsSync(join(f.home, "absent")), false);
    else assert.equal(readFileSync(f.receipt, "utf8"), "previous");
    assert.equal(existsSync(f.marker), false);
  });
}
test("missing executable returns definitive no-launch proof", t => {
  const f = fixture(t);
  assert.equal(f.run(join(f.home, "absent")).status, 125);
  assert.equal(read(f.receipt).launch, "not-started");
  assert.match(read(f.receipt).reason, /ENOENT/);
});
for (const stage of ["ready", "registered", "permitted"]) {
  test("caller killed at " + stage + " boundary", t => {
    const f = fixture(t);
    const runnerFile = join(f.home, "runner");
    const result = spawnSync(process.execPath, [barrier, stage, f.receipt, f.marker, runnerFile], f.options);
    assert.equal(result.signal, "SIGKILL", result.stderr.toString());
    const pid = Number(readFileSync(runnerFile, "utf8"));
    const state = read(join(f.home, ".local/state/agents-kit/heavy-runs/state.json"));
    const recorded = [...state.active, ...state.terminal][0].runner;
    if (stage === "ready") assert.equal(recorded, null);
    else assert.deepEqual([recorded.pid, recorded.group], [pid, pid]);
    if (stage === "permitted" && existsSync(f.marker)) {
      assert.equal(Number(readFileSync(f.marker, "utf8")), recorded.group);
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

test("additional admission requires two fresh low windows after the confirmed start and full guard", () => {
  const time = (mono: number) => ({ wall: mono, mono });
  const w = (start: number, utilization = 0.79) => ({ from: time(start), to: time(start + 5000), utilization });
  const both = [w(20000), w(25000)];
  assert.equal(qualifies(both, time(0), time(30000)), true);
  assert.equal(qualifies([w(19000), w(24000)], time(0), time(29999)), false);
  assert.equal(qualifies(both, time(20001), time(50001)), false);
  assert.equal(qualifies([w(20000, 0.8), w(25000)], time(0), time(30000)), false);
  assert.equal(qualifies([w(25000)], time(0), time(30000)), false);
  assert.equal(qualifies(both, time(0), time(35001)), false);
  assert.equal(qualifies(both, null, time(30000)), false);
  assert.equal(qualifies(both, time(0), { wall: 90000, mono: 30000 }), false);
});

test("failure before atomic replacement preserves the committed queue", t => {
  const f = fixture(t);
  const before = { active: [{ ordinal: 2 }, { ordinal: 3 }] };
  writeFileSync(f.marker, JSON.stringify(before));
  assert.throws(() => replaceJson(f.marker, { active: [] }, () => { throw new Error("interrupted"); }), /interrupted/);
  assert.deepEqual(read(f.marker), before);
});

function start(f: ReturnType<typeof fixture>, script: string, args: string[]) {
  const child = spawn(process.execPath, [script, ...args], { cwd: f.home, env: f.options.env, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = "";
  child.stdout.on("data", chunk => { stdout += chunk; });
  child.stderr.on("data", chunk => { stderr += chunk; });
  const done = new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", code => resolve({ code, stdout, stderr }));
  });
  return done;
}
async function until(predicate: () => boolean) {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (predicate()) return;
    await delay(25);
  }
  assert.fail("fixture did not reach expected state");
}
const queueFixture = fileURLToPath(new URL("./fixtures/heavy-run/queue.ts", import.meta.url));
for (const mode of ["overlap", "fifo"]) {
  test("real admission: " + mode, async t => {
    const f = fixture(t);
    const statePath = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
    const state = () => read(statePath);
    const release = join(f.home, "release");
    const command = "const fs=require('node:fs');console.log('first');const t=setInterval(()=>{if(fs.existsSync(process.argv[1]))clearInterval(t)},25);setTimeout(()=>clearInterval(t),12000).unref()";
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
        assert.equal(second.reservedAt - firstStart, 30000);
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

test("two simultaneous callers share one empty-queue floor", async t => {
  const f = fixture(t);
  const statePath = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
  const release = join(f.home, "release");
  const command = "const fs=require('node:fs');fs.appendFileSync(process.argv[1],'x');const t=setInterval(()=>{if(fs.existsSync(process.argv[2]))clearInterval(t)},25);setTimeout(()=>clearInterval(t),12000).unref()";
  const calls = ["one", "two"].map(label => start(f, queueFixture, ["race", label, join(f.home, label), process.execPath, "-e", command, f.marker, release]));
  try {
    await until(() => existsSync(f.marker) && read(statePath).active.length === 2);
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

const treeFixture = fileURLToPath(new URL("./fixtures/heavy-run/process-tree.ts", import.meta.url));
const cancelFixture = fileURLToPath(new URL("./fixtures/heavy-run/cancel-before.ts", import.meta.url));

function controlled(f: ReturnType<typeof fixture>, script: string, args: string[], env = f.options.env) {
  const child = spawn(process.execPath, [script, ...args], { cwd: f.home, env, stdio: "ignore" });
  const done = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  return { child, done };
}
function live(pid: number) {
  const result = spawnSync("ps", ["-p", String(pid), "-o", "stat="], { encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status === 1 && !result.stdout.trim()) return false;
  assert.equal(result.status, 0, result.stderr);
  return !result.stdout.trim().startsWith("Z");
}
for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"] as const) {
  test(signal + " cancels only the wrapped process tree and retains its signal", async t => {
    const f = fixture(t);
    const ready = join(f.home, "ready");
    const member = join(f.home, "member");
    const sentinel = controlled(f, "-e", ["setTimeout(()=>{},20000)"]);
    const handle = controlled(f, helper, ["run", "--label", "signal", "--receipt", f.receipt, "--", process.execPath, treeFixture, "active", ready, member]);
    try {
      await until(() => existsSync(ready));
      handle.child.kill(signal);
      assert.equal((await handle.done).code, 128 + constants.signals[signal]);
      assert.equal(live(Number(readFileSync(member, "utf8"))), false);
      assert.equal(live(Number(readFileSync(ready, "utf8"))), false);
      assert.equal(live(sentinel.child.pid!), true);
      const record = read(f.receipt);
      assert.deepEqual([record.cancellation, record.launch, record.signal, record.code], [signal, "started", signal, null]);
      const state = read(join(f.home, ".local/state/agents-kit/heavy-runs/state.json"));
      assert.equal(state.active.length, 0);
      assert.equal(state.terminal[0].cancellation, signal);
    } finally {
      handle.child.kill("SIGTERM");
      sentinel.child.kill("SIGTERM");
      await Promise.all([handle.done, sentinel.done]);
    }
  });
}

test("pre-permission cancellation collects the inert runner without launching", async t => {
  const f = fixture(t);
  const ready = join(f.home, "registered");
  const handle = controlled(f, cancelFixture, [f.receipt, ready, f.marker]);
  await until(() => existsSync(ready));
  handle.child.kill("SIGTERM");
  assert.equal((await handle.done).code, 143);
  assert.equal(existsSync(f.marker), false);
  assert.deepEqual([read(f.receipt).launch, read(f.receipt).signal, read(f.receipt).cancellation], ["not-started", null, "SIGTERM"]);
  assert.equal(read(join(f.home, ".local/state/agents-kit/heavy-runs/state.json")).active.length, 0);
});

test("canceling a waiter leaves a running invocation active", async t => {
  const f = fixture(t);
  const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
  const blocker = controlled(f, helper, ["run", "--label", "blocker", "--receipt", f.receipt, "--", process.execPath, "-e", "setTimeout(()=>{},20000)"]);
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
      assert.equal(live(read(stateFile).active[0].commandPid), true);
    }
  } finally {
    blocker.child.kill("SIGTERM");
    await blocker.done;
  }
});

test("queued waiters outlast a held state lock, then run once or honor cancellation", async t => {
  const f = fixture(t);
  const store = join(f.home, ".local/state/agents-kit/heavy-runs");
  const stateFile = join(store, "state.json");
  const lock = join(store, "lock");
  const staged = join(f.home, "held-lock");
  const release = join(f.home, "release");
  const receipts = { queued: join(f.home, "queued.json"), canceled: join(f.home, "canceled.json") };
  const waiting = (label: string) => read(stateFile).active.some(run => run.label === label && run.waitingAt !== null);
  const command = "const fs=require('node:fs');const t=setInterval(()=>{if(fs.existsSync(process.argv[1]))clearInterval(t)},25);setTimeout(()=>clearInterval(t),20000).unref()";
  const blocker = controlled(f, helper, ["run", "--label", "blocker", "--receipt", f.receipt, "--", process.execPath, "-e", command, release]);
  let queued, canceled, held = false;
  try {
    await until(() => existsSync(stateFile) && !!read(stateFile).lastStart);
    queued = start(f, queueFixture, ["fifo", "queued", receipts.queued, process.execPath, "-e", append, f.marker]);
    await until(() => waiting("queued"));
    canceled = controlled(f, queueFixture, ["fifo", "canceled", receipts.canceled, process.execPath, "-e", append, f.marker]);
    await until(() => waiting("canceled"));
    mkdirSync(staged);
    writeFileSync(join(staged, "owner.json"), JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: "held" }));
    await until(() => {
      try {
        renameSync(staged, lock);
        return true;
      } catch (error) {
        if (error.code !== "EEXIST" && error.code !== "ENOTEMPTY") throw error;
        return false;
      }
    });
    held = true;
    await delay(500);
    canceled.child.kill("SIGTERM");
    assert.deepEqual(await Promise.race([canceled.done, delay(10000, null)]), { code: 143, signal: null });
    assert.deepEqual([read(receipts.canceled).launch, read(receipts.canceled).cancellation], ["not-started", "SIGTERM"]);
    rmSync(lock, { recursive: true, force: true });
    held = false;
    assert.equal(existsSync(f.marker), false);
    writeFileSync(release, "");
    const result = await queued;
    assert.equal(result.code, 0, result.stderr);
    assert.equal(readFileSync(f.marker, "utf8"), "x");
    const receipt = read(receipts.queued);
    assert.deepEqual([receipt.complete, receipt.launch, receipt.code], [true, "started", 0]);
  } finally {
    if (held) rmSync(lock, { recursive: true, force: true });
    writeFileSync(release, "");
    canceled?.child.kill("SIGTERM");
    await Promise.all([blocker.done, queued, canceled?.done]);
  }
});

test("a state lock whose owner pid now names a later-started process is reclaimed, while an earlier-started owner keeps it busy however old its directory is", t => {
  const f = fixture(t);
  const lock = join(f.home, ".local/state/agents-kit/heavy-runs/lock");
  const holder = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
  t.after(() => holder.kill("SIGKILL"));
  const hourAgo = new Date(Date.now() - 3600000);
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: holder.pid, at: hourAgo.toISOString(), token: "reused" }));
  const reclaimed = f.run(process.execPath, "-e", append, f.marker);
  assert.equal(reclaimed.status, 0, reclaimed.stderr.toString());
  assert.equal(readFileSync(f.marker, "utf8"), "x");
  assert.equal(existsSync(lock), false);
  rmSync(f.receipt);
  mkdirSync(lock);
  const owner = JSON.stringify({ pid: holder.pid, at: new Date().toISOString(), token: "live" });
  writeFileSync(join(lock, "owner.json"), owner);
  utimesSync(lock, hourAgo, hourAgo);
  const busy = spawnSync(process.execPath, [helper, "run", "--label", "unit", "--receipt", f.receipt, "--", process.execPath, "-e", append, f.marker], { ...f.options, timeout: 15000 });
  assert.equal(busy.status, 125, busy.stderr.toString());
  assert.match(read(f.receipt).reason, new RegExp(`heavy-run queue is busy: .* held by pid ${holder.pid}`));
  assert.equal(readFileSync(f.marker, "utf8"), "x");
  assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), owner);
});

test("a state lock stays busy while its live owner's start is unreadable, unparseable or near the lock time, and a dead owner's lock is reclaimed", async t => {
  const spawned = Date.now();
  const holder = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
  t.after(() => holder.kill("SIGKILL"));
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
  const unreadable = [plant(holder.pid!, hourAgo, "exit 1"), plant(holder.pid!, hourAgo, "echo unreadable")];
  const ambiguous = [plant(holder.pid!, "not-a-time"), plant(holder.pid!, new Date(spawned - 2000).toISOString())];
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
  const dead = plant(spawnSync(process.execPath, ["-e", ""]).pid!, hourAgo);
  const reclaimed = dead.f.run(process.execPath, "-e", append, dead.f.marker);
  assert.equal(reclaimed.status, 0, reclaimed.stderr.toString());
  assert.equal(readFileSync(dead.f.marker, "utf8"), "x");
  assert.equal(existsSync(dead.lock), false);
});

test("an ownerless state lock stays busy until it has been unchanged for ten seconds, then is reclaimed", t => {
  const f = fixture(t);
  const store = join(f.home, ".local/state/agents-kit/heavy-runs");
  const lock = join(store, "lock");
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  const minuteAgo = new Date(Date.now() - 60000);
  mkdirSync(lock, { recursive: true });
  const claim = join(lock, `claim-${dead}-interrupted.json`);
  writeFileSync(claim, JSON.stringify({ pid: dead, at: minuteAgo.toISOString(), token: "dead" }));
  const busy = f.run(process.execPath, "-e", append, f.marker);
  assert.equal(busy.status, 125, busy.stderr.toString());
  assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch], [true, "not-started"]);
  assert.match(read(f.receipt).reason, /heavy-run queue is busy: .* no readable owner record/);
  assert.equal(existsSync(f.marker), false);
  assert.equal(existsSync(claim), true);
  utimesSync(lock, minuteAgo, minuteAgo);
  rmSync(f.receipt);
  const reclaimed = f.run(process.execPath, "-e", append, f.marker);
  assert.equal(reclaimed.status, 0, reclaimed.stderr.toString());
  assert.equal(readFileSync(f.marker, "utf8"), "x");
  assert.equal(existsSync(lock), false);
  mkdirSync(lock);
  writeFileSync(join(lock, "owner.json"), "");
  utimesSync(lock, minuteAgo, minuteAgo);
  rmSync(f.receipt);
  const unreadable = f.run(process.execPath, "-e", append, f.marker);
  assert.equal(unreadable.status, 0, unreadable.stderr.toString());
  assert.equal(readFileSync(f.marker, "utf8"), "xx");
  assert.equal(existsSync(lock), false);
  mkdirSync(lock);
  writeFileSync(join(lock, "owner.json"), "{\"pid\":");
  rmSync(f.receipt);
  const fresh = f.run(process.execPath, "-e", append, f.marker);
  assert.equal(fresh.status, 125, fresh.stderr.toString());
  assert.match(read(f.receipt).reason, /heavy-run queue is busy: .* no readable owner record/);
  assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), "{\"pid\":");
  utimesSync(lock, minuteAgo, minuteAgo);
  rmSync(f.receipt);
  const malformed = f.run(process.execPath, "-e", append, f.marker);
  assert.equal(malformed.status, 0, malformed.stderr.toString());
  assert.equal(readFileSync(f.marker, "utf8"), "xxx");
  assert.equal(existsSync(lock), false);
  assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
});

test("a status read under another time zone leaves a live run active", async t => {
  const f = fixture(t);
  const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
  const zoned = controlled(f, helper, ["run", "--label", "zoned", "--receipt", f.receipt, "--", process.execPath, "-e", "setTimeout(()=>{},20000)"], { ...f.options.env, TZ: "EST5" });
  try {
    await until(() => existsSync(stateFile) && !!read(stateFile).lastStart);
    const result = spawnSync(process.execPath, [helper, "status"], { ...f.options, env: { ...f.options.env, TZ: "JST-9" }, timeout: 15000 });
    assert.equal(result.status, 0, result.stderr.toString());
    const report = JSON.parse(result.stdout.toString());
    assert.deepEqual(report.clearedIds, []);
    assert.deepEqual(report.active.map(run => [run.label, run.phase]), [["zoned", "running"]]);
    assert.equal(live(read(stateFile).active[0].commandPid), true);
  } finally {
    zoned.child.kill("SIGTERM");
    await zoned.done;
  }
});
for (const mode of ["stray", "orphan"]) {
  test("leader result survives resistant descendant cleanup: " + mode, async t => {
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
    await until(() => read(stateFile).active.some(r => r.result?.code === 17));
    const observed = Date.now();
    assert.equal(live(Number(readFileSync(member, "utf8"))), true);
    await until(() => !live(Number(readFileSync(member, "utf8"))));
    assert.ok(Date.now() - observed >= 2500);
    if (mode === "stray") {
      assert.equal((await handle.done).code, 17);
      assert.equal(read(f.receipt).code, 17);
      assert.equal(read(stateFile).active.length, 0);
    } else {
      const run = read(stateFile).active[0];
      assert.equal(run.result.code, 17);
      await until(() => !live(run.runner.pid));
      const recovered = snapshot(f);
      assert.deepEqual(recovered.cleared.map(r => r.id), [run.id]);
      const ended = recovered.state.terminal.find(r => r.id === run.id);
      assert.equal(ended.result.code, 17);
      assert.equal(ended.finishedAt, run.finishedAt);
      assert.ok(ended.clearedAt > ended.finishedAt);
      assert.deepEqual(snapshot(f).cleared, []);
    }
  });
}

test("handled cancellation preserves exit 125 during resistant descendant cleanup", async t => {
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
  await until(() => existsSync(member));
  const memberPid = Number(readFileSync(member, "utf8"));
  const sent = performance.now();
  handle.child.kill("SIGTERM");
  await until(() => read(stateFile).active.some(run => run.result?.code === 125));
  assert.ok(live(memberPid));
  assert.deepEqual(await handle.done, { code: 125, signal: null });
  assert.ok(performance.now() - sent >= 2900);
  assert.equal(live(memberPid), false);
  assert.equal(readFileSync(f.marker, "utf8"), "started\nTERM\n");
  const receipt = read(f.receipt);
  assert.deepEqual([receipt.complete, receipt.launch, receipt.code, receipt.signal, receipt.cancellation], [true, "started", 125, null, "SIGTERM"]);
  const state = read(stateFile);
  assert.equal(state.active.length, 0);
  assert.deepEqual([state.terminal[0].cancellation, state.terminal[0].result.code, state.terminal[0].result.signal], ["SIGTERM", 125, null]);
});

test("canceling the wrapper leaves a descendant in its own session running", async t => {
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
    setTimeout(() => clearInterval(wait), 12000).unref();
  `;
  const leader = `
    const { spawn } = require("node:child_process");
    spawn(process.execPath, ["-e", ...process.argv.slice(1)], { detached: true, stdio: "ignore" }).unref();
    setTimeout(() => {}, 15000);
  `;
  const handle = controlled(f, helper, ["run", "--label", "detached", "--receipt", f.receipt, "--", process.execPath, "-e", leader, descendant, ready, release, f.marker]);
  try {
    await until(() => existsSync(ready));
    handle.child.kill("SIGTERM");
    assert.equal((await handle.done).code, 143);
    writeFileSync(release, "");
    await until(() => existsSync(f.marker));
    assert.equal(readFileSync(f.marker, "utf8"), "continued");
  } finally {
    writeFileSync(release, "");
    handle.child.kill("SIGTERM");
    await handle.done;
  }
});

test("runner loss during cancellation returns 1 when the started command result is unknown", async t => {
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
    setTimeout(() => {}, 12000);
  `;
  const handle = controlled(f, helper, ["run", "--label", "lost runner", "--receipt", f.receipt, "--", process.execPath, "-e", leader, ready, f.marker]);
  await until(() => existsSync(ready));
  handle.child.kill("SIGTERM");
  const result = await handle.done;
  await until(() => existsSync(f.marker));
  assert.equal(readFileSync(f.marker, "utf8"), "handled");
  const receipt = read(f.receipt);
  assert.deepEqual([receipt.complete, receipt.launch, receipt.code, receipt.signal, receipt.cancellation], [true, "unknown", null, null, "SIGTERM"]);
  assert.deepEqual(result, { code: 1, signal: null });
});

test("interrupting a running process tree leaves a concurrently wrapped command running", async t => {
  const f = fixture(t);
  const statePath = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
  const release = join(f.home, "release");
  const ready = join(f.home, "ready");
  const member = join(f.home, "member");
  const treeReceipt = join(f.home, "tree.json");
  const peerCode = "const fs=require('node:fs');const timer=setInterval(()=>{if(fs.existsSync(process.argv[1])){fs.appendFileSync(process.argv[2],'finished');clearInterval(timer)}},20);setTimeout(()=>clearInterval(timer),12000).unref()";
  const peer = controlled(f, helper, ["run", "--label", "peer", "--receipt", f.receipt, "--", process.execPath, "-e", peerCode, release, f.marker]);
  try {
    await until(() => existsSync(statePath) && !!read(statePath).lastStart);
    const tree = controlled(f, queueFixture, ["overlap", "tree", treeReceipt, process.execPath, treeFixture, "active", ready, member]);
    try {
      await until(() => existsSync(ready));
      tree.child.kill("SIGTERM");
      assert.deepEqual(await tree.done, { code: 143, signal: null });
      assert.equal(live(Number(readFileSync(member, "utf8"))), false);
      const remaining = read(statePath).active;
      assert.deepEqual(remaining.map(run => run.label), ["peer"]);
      assert.equal(live(remaining[0].commandPid), true);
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

test("reconciliation distinguishes reused identities, orphan groups, missing observations and lost results", () => {
  const make = (id: string, pid: number) => ({ id, transitions: [], caller: { pid, group: 3, start: "old" }, runner: { pid: pid + 1, group: pid + 1, start: "old" }, command: null, result: null });
  const known = { code: 17, signal: null, launch: "started", reason: null };
  const state = { ...emptyState(), active: [make("reuse", 50), make("absent", 60), make("survivor", 70), make("runner", 80)], terminal: [] };
  state.active[1].result = known;
  const original = JSON.stringify(state);
  assert.throws(() => reconcile(state, () => { throw new Error("cannot inspect processes"); }), /cannot inspect/);
  assert.equal(JSON.stringify(state), original);
  let reads = 0;
  const observe = () => {
    reads++;
    return [
      { pid: 50, group: 20, start: "new" }, { pid: 51, group: 51, start: "new" },
      { pid: 99, group: 71, start: "x" }, { pid: 81, group: 81, start: "old" }
    ];
  };
  assert.deepEqual(reconcile(state, observe, 1000).map(r => r.id), ["reuse", "absent"]);
  assert.equal(reads, 1);
  assert.deepEqual(state.active.map(r => r.id), ["survivor", "runner"]);
  assert.equal(state.active[0].ownership, "unconfirmed surviving group");
  assert.equal(state.terminal[0].result.launch, "unknown");
  assert.equal(state.terminal[0].clearedAt, 1000);
  assert.equal(state.terminal[1].result, known);
  assert.deepEqual(reconcile(state, observe), []);
});

const recoveryFixture = fileURLToPath(new URL("./fixtures/heavy-run/recover.ts", import.meta.url));
function snapshot(f: ReturnType<typeof fixture>) {
  const report = spawnSync(process.execPath, [recoveryFixture, "read"], f.options);
  assert.equal(report.status, 0, report.stderr.toString());
  return JSON.parse(report.stdout.toString());
}

for (const mode of ["identity", "store"]) {
  test("registration failure at the launch barrier prevents permission: " + mode, t => {
    const f = fixture(t);
    const result = spawnSync(process.execPath, [recoveryFixture, mode, f.receipt, f.marker], f.options);
    assert.equal(result.status, 125, result.stderr.toString());
    assert.equal(existsSync(f.marker), false);
    assert.equal(read(f.receipt).launch, "not-started");
    assert.deepEqual(snapshot(f).state.active, []);
  });
}

test("a new run reports and clears an abandoned pre-permission registration exactly once", t => {
  const f = fixture(t);
  const first = spawnSync(process.execPath, [barrier, "registered", join(f.home, "old"), f.marker, join(f.home, "runner")], f.options);
  assert.equal(first.signal, "SIGKILL");
  assert.equal(existsSync(f.marker), false);
  const next = f.run(process.execPath, "-e", "process.exitCode=3");
  assert.equal(next.status, 3, next.stderr.toString());
  assert.match(next.stderr.toString(), /heavy-run cleared: barrier/);
  const after = snapshot(f);
  assert.deepEqual(after.cleared, []);
  assert.equal(after.state.terminal.filter(r => r.label === "barrier" && r.clearedAt !== null).length, 1);
});

test("orphan runner and surviving command group hold the queue until the last member exits", async t => {
  const f = fixture(t);
  const ready = join(f.home, "ready");
  const release = join(f.home, "release");
  const stateFile = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
  const code = "const fs=require('node:fs');fs.writeFileSync(process.argv[1], 'ready');const t=setInterval(()=>{if(fs.existsSync(process.argv[2]))clearInterval(t)},25);setTimeout(()=>clearInterval(t),15000).unref()";
  const first = controlled(f, helper, ["run", "--label", "first", "--receipt", f.receipt, "--", process.execPath, "-e", code, ready, release]);
  try {
    await until(() => existsSync(ready) && !!read(stateFile).lastStart);
    first.child.kill("SIGKILL");
    await first.done;
    const orphan = snapshot(f);
    assert.deepEqual(orphan.cleared, []);
    assert.equal(orphan.state.active[0].label, "first");
    process.kill(orphan.state.active[0].runner.pid, "SIGKILL");
    const reader = snapshot(f);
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
    const ended = snapshot(f);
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

function retainedRun(number: number, time: number) {
  return { id: "run-" + number, label: "suite", cwd: "/tmp", ordinal: number, arrivedAt: time, caller: { pid: 4, group: 4, start: "identity" },
    runner: null, command: null, commandPid: null, waitingAt: null, reservedAt: time, admission: "floor", applied: { intervalMs: 5000, threshold: 0.8, spacingMs: 30000 },
    startedAt: time, startMono: 2000, finishedAt: time, clearedAt: null, endedAt: null, durationMs: 37, cancellation: null,
    ownership: null, samplingReason: null, result: { launch: "started", code: 3, signal: null, reason: null }, transitions: [] };
}

test("510 outcomes retain 500 with ordered events across tied and backward timestamps", t => {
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
  const report = formatStatus(state, { mono: 1000, wall: 5001 }, "no usable counters", [], null);
  assert.equal(report.terminal.length, 500);
  assert.deepEqual([report.terminal[0].ordinal, report.terminal.at(-1).ordinal], [11, 510]);
  assert.deepEqual([report.discardedThroughSeq, report.discardedThroughTime, report.highestSeq, report.historyComplete], [30, 5000, 1530, false]);
  assert.deepEqual(report.terminal.at(-1).transitions, [
    { seq: 1528, kind: "waiting", at: 511 }, { seq: 1529, kind: "started", at: 510 }, { seq: 1530, kind: "finished", at: 510 }
  ]);
  const query = time => formatStatus(state, { mono: 1000, wall: 5001 }, "no usable counters", [], time);
  assert.equal(query(510).terminal.length, 1);
  assert.equal(query(5000).historyComplete, false);
  assert.equal(query(5001).historyComplete, true);
  assert.deepEqual(report.utilization, { window: null, reason: "no usable counters" });
});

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
  const report = formatStatus(state, { wall: 5100, mono: 5100 }, window, [cleared], null);
  assert.deepEqual(report.active.map(r => [r.phase, r.durationMs, r.launch]), [["running",3100,"started"],["waiting",null,"not-started"]]);
  assert.deepEqual(report.terminal.map(r => [r.phase,r.finishedAt,r.endedAt,r.clearedAt,r.durationMs,r.code]), [["finished",null,130,null,null,null],["cleared",null,150,150,null,null]]);
  assert.equal(report.terminal[0].admissionReason, "never started");
  assert.equal(report.active[0].admissionReason, "floor");
  assert.equal(report.active[0].settings.threshold, 0.8);
  assert.deepEqual(report.utilization.window, window);
  assert.deepEqual(report.clearedIds, ["cleared"]);
});

test("status CLI prints an empty snapshot and rejects malformed persisted state without rewriting it", t => {
  const f = fixture(t);
  const status = (...args: string[]) => spawnSync(process.execPath, [helper, "status", ...args], { ...f.options, timeout: 15000 });
  const result = status("--since", "2026-12-02T00:00:00Z");
  assert.equal(result.status, 0, result.stderr.toString());
  const report = JSON.parse(result.stdout.toString());
  assert.deepEqual([report.active, report.terminal, report.highestSeq, report.historyComplete], [[], [], 0, true]);
  const invalid = status("--since", "2026-02-30T00:00:00Z");
  assert.equal(invalid.status, 2);
  const corrupt = JSON.stringify({ ...emptyState(), active: [{ id: "partial record" }] });
  const file = join(f.home, ".local/state/agents-kit/heavy-runs/state.json");
  writeFileSync(file, corrupt);
  const refused = status();
  assert.equal(refused.status, 2);
  assert.match(refused.stderr.toString(), /invalid heavy-run record/);
  assert.equal(readFileSync(file, "utf8"), corrupt);
});

test("status CLI filters real terminal outcomes and retains events between reads", t => {
  const f = fixture(t);
  assert.equal(f.run(process.execPath, "-e", "process.exitCode=3").status, 3);
  const args = [helper, "status"];
  const snap = (since: string) => {
    const output = spawnSync(process.execPath, [...args, "--since", since], { ...f.options, timeout: 15000 });
    assert.equal(output.status, 0, output.stderr.toString());
    return JSON.parse(output.stdout.toString());
  };
  const initial = snap("2000-01-01T00:00:00Z");
  const run = initial.terminal[0];
  assert.deepEqual([run.label, run.phase, run.launch, run.code], ["unit", "finished", "started", 3]);
  assert.equal(run.cwd, realpathSync(f.home));
  assert.deepEqual(run.transitions.map(e => e.kind), ["started", "finished"]);
  assert.equal(run.settings.spacingMs, 30000);
  assert.ok(run.durationMs >= 0);
  assert.deepEqual(snap(new Date(run.endedAt + 1).toISOString()).terminal, []);
});

test("run and status act when the script path passes through a symlinked directory", t => {
  const f = fixture(t);
  const entry = join(f.home, "linked", "heavy-run.ts");
  symlinkSync(dirname(helper), dirname(entry));
  const ran = spawnSync(process.execPath, [entry, "run", "--label", "linked", "--receipt", f.receipt, "--", process.execPath, "-e", append + "process.exitCode = 3", f.marker], f.options);
  assert.equal(ran.status, 3, ran.stderr.toString());
  assert.equal(readFileSync(f.marker, "utf8"), "x");
  assert.deepEqual([read(f.receipt).complete, read(f.receipt).launch, read(f.receipt).code], [true, "started", 3]);
  const status = spawnSync(process.execPath, [entry, "status"], { ...f.options, timeout: 15000 });
  assert.equal(status.status, 0, status.stderr.toString());
  assert.deepEqual(JSON.parse(status.stdout.toString()).terminal.map(r => [r.label, r.code]), [["linked", 3]]);
});
