import "./fixtures/compile-cache.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs, { appendFileSync, chmodSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, realpathSync, renameSync, symlinkSync, linkSync, existsSync, readdirSync, utimesSync } from "node:fs";
import { once } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { configure, status, start, finish, create, observe, archive, reconcile, remove, Exit, LEASE_MS } from "../scripts/meeting-sync-state.ts";
const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "meeting-sync-")));
const NOW = Date.parse("2026-11-02T10:00:00Z");
const MEETING_SCRIPT = join(import.meta.dirname, "../scripts/meeting-sync-state.ts");
const MEETING_SCRIPT_URL = pathToFileURL(MEETING_SCRIPT).href;
after(() => rmSync(ROOT, { recursive: true, force: true }));
type ExecResult = { status: number | null; stdout: string; stderr: string };
function exec(command: string, args: readonly string[], options: { env?: NodeJS.ProcessEnv; input?: string } = {}): Promise<ExecResult> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, {
      env: options.env,
      stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", status => resolveRun({ status, stdout, stderr }));
    if (options.input !== undefined) {
      child.stdin.on("error", () => {});
      child.stdin.end(options.input);
    }
  });
}
const realPs = (await exec("/bin/sh", ["-c", "command -v ps"])).stdout.trim();
async function deadPid() {
  const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  const pid = child.pid!;
  await once(child, "exit");
  return pid;
}
function meetingCli(home: string, command: string, request: unknown, env?: NodeJS.ProcessEnv) {
  return exec(process.execPath, [MEETING_SCRIPT, command, "-"], { env: { ...process.env, HOME: home, ...env }, input: JSON.stringify(request) });
}
function runWorker<T>(code: string, workerData: Record<string, unknown>): Promise<T> {
  return new Promise((resolveWorker, rejectWorker) => {
    const worker = new Worker(code, { eval: true, workerData });
    let result: T | undefined;
    let settled = false;
    worker.on("message", (value: T) => {
      result = value;
      settled = true;
    });
    worker.once("error", rejectWorker);
    worker.once("exit", exitCode => {
      if (exitCode !== 0) rejectWorker(new Error(`worker exited with code ${exitCode}`));
      else if (!settled) rejectWorker(new Error("worker exited without message"));
      else resolveWorker(result as T);
    });
  });
}
const caseInsensitive = (() => {
  writeFileSync(join(ROOT, "case-probe"), "");
  return existsSync(join(ROOT, "CASE-PROBE"));
})();
function fixture(settings: unknown = {}) {
  const home = mkdtempSync(join(ROOT, "home-"));
  const folder = join(home, "meetings");
  mkdirSync(folder);
  mkdirSync(join(home, ".config/agents-kit"), { recursive: true });
  const config = join(home, ".config/agents-kit/config.json");
  writeFileSync(config, JSON.stringify({ secretary: { duties: { "meeting-sync": { folder, ...settings } } }, unknown: true }));
  const retained = configure(home, "owner", NOW);
  assert.ok(retained);
  return { home, folder, retained, config };
}
function archiveFixture() {
  const f = fixture();
  mkdirSync(join(f.folder, "Archive"));
  writeFileSync(join(f.folder, "incoming.md"), "user prep");
  writeFileSync(join(f.folder, "template.md"), "template");
  const token = start(f.home, f.retained, { now: NOW });
  const incoming = observe(f.home, f.retained, { token, path: "incoming.md", now: NOW });
  const template = observe(f.home, f.retained, { token, path: "template.md", now: NOW });
  const request = { token, operation: { provider: "granola", id: "stable-provider-id" }, path: "Archive/meeting.md", body: "user prep\nsummary", incoming, template, now: NOW };
  return { ...f, request };
}

describe("concurrent", { concurrency: 8 }, () => {
  test("a meeting lock abandoned during release stays busy for other processes, other live pids, and unabandoned own-pid tokens, and still reclaims after an unseen claim", async t => {
    const f = fixture();
    const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
    const lock = join(store, "lock");
    const contender = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
    t.after(() => contender.kill("SIGKILL"));
    const token = start(f.home, f.retained, { now: NOW });
    const code = `
      import assert from "node:assert/strict";
      import { spawnSync } from "node:child_process";
      import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      import { parentPort, workerData } from "node:worker_threads";
      const { create, status } = await import(workerData.scriptUrl);
      const { script, home, retained, store, lock, token, now, contenderPid } = workerData;
      const aside = join(lock, "aside.json");
      create(home, retained, { token, path: "prep.md", body: "prep", now, beforePublish: () => {
        renameSync(join(lock, "owner.json"), aside);
      } });
      const saved = JSON.parse(readFileSync(aside, "utf8"));
      assert.equal(saved.pid, process.pid);
      rmSync(aside);
      const otherPid = JSON.stringify({ pid: contenderPid, at: saved.at, token: saved.token });
      writeFileSync(join(lock, "owner.json"), otherPid);
      assert.throws(() => status(home, retained, now), /secretary records are busy:/);
      assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), otherPid);
      const ownHeld = JSON.stringify({ pid: process.pid, at: saved.at, token: "held" });
      writeFileSync(join(lock, "owner.json"), ownHeld);
      assert.throws(() => status(home, retained, now), /secretary records are busy:/);
      assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), ownHeld);
      const returned = JSON.stringify(saved);
      writeFileSync(join(lock, "owner.json"), returned);
      const otherProcess = spawnSync(process.execPath, [script, "status", "-"], { encoding: "utf8", env: { ...process.env, HOME: home }, input: JSON.stringify({ retained }) });
      assert.equal(otherProcess.status, 2, otherProcess.stderr);
      assert.match(otherProcess.stderr, new RegExp("busy: .* held by pid " + process.pid));
      assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), returned);
      assert.equal(status(home, retained, now).active?.token, token);
      assert.equal(existsSync(lock), false);
      assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
      parentPort.postMessage(true);
    `;
    await runWorker(code, { scriptUrl: MEETING_SCRIPT_URL, script: MEETING_SCRIPT, home: f.home, retained: f.retained, store, lock, token, now: NOW, contenderPid: contender.pid });
  });
  test("a meeting lock released while a dead claimer's claim holds its owner record is removed in one call and records no abandoned token", async () => {
    const f = fixture();
    const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
    const lock = join(store, "lock");
    const dead = await deadPid();
    const claim = join(lock, `claim-${dead}-stalled.json`);
    const token = start(f.home, f.retained, { now: NOW });
    const code = `
      import assert from "node:assert/strict";
      import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      import { parentPort, workerData } from "node:worker_threads";
      const { create, status } = await import(workerData.scriptUrl);
      const { home, folder, retained, store, lock, claim, token, now } = workerData;
      let record = "";
      let claimedAt = 0;
      create(home, retained, { token, path: "prep.md", body: "prep", now, beforePublish: () => {
        renameSync(join(lock, "owner.json"), claim);
        record = readFileSync(claim, "utf8");
        claimedAt = performance.now();
      } });
      const elapsed = performance.now() - claimedAt;
      assert.ok(elapsed < 1000, "release took " + elapsed + " ms");
      assert.equal(readFileSync(join(folder, "prep.md"), "utf8"), "prep");
      assert.equal(existsSync(lock), false);
      assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
      mkdirSync(lock);
      writeFileSync(join(lock, "owner.json"), record);
      assert.throws(() => status(home, retained, now), new RegExp("secretary records are busy: .* held by pid " + process.pid));
      assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), record);
      rmSync(lock, { recursive: true, force: true });
      parentPort.postMessage(true);
    `;
    await runWorker(code, { scriptUrl: MEETING_SCRIPT_URL, home: f.home, folder: f.folder, retained: f.retained, store, lock, claim, token, now: NOW });
  });
  for (const mutation of ["create", "archive", "remove"] as const) {
    test(`a stop sent while ${mutation} holds the lock reports busy and the later stop rejects mutations`, async () => {
      const f = archiveFixture();
      if (mutation === "remove") archive(f.home, f.retained, f.request);
      const code = `
        import assert from "node:assert/strict";
        import { spawnSync } from "node:child_process";
        import { existsSync, readFileSync } from "node:fs";
        import { join } from "node:path";
        import { parentPort, workerData } from "node:worker_threads";
        const { create, archive, remove, finish } = await import(workerData.scriptUrl);
        const { script, mutation, home, folder, retained, request, now } = workerData;
        let competing;
        const contend = () => {
          competing = spawnSync(process.execPath, [script, "finish", "-"], { encoding: "utf8", env: { ...process.env, HOME: home }, input: JSON.stringify({ retained, token: request.token, outcome: "stopped" }) });
        };
        if (mutation === "create") create(home, retained, { ...request, path: "prep.md", beforePublish: contend });
        else if (mutation === "archive") archive(home, retained, { ...request, beforePublish: contend });
        else remove(home, retained, { ...request, covered: true, beforeDelete: contend });
        assert.equal(competing?.status, 2);
        assert.match(competing?.stderr ?? "", /busy/);
        assert.equal(readFileSync(join(folder, mutation === "create" ? "prep.md" : request.path), "utf8"), request.body);
        assert.equal(existsSync(join(folder, "incoming.md")), mutation !== "remove");
        finish(home, retained, { token: request.token, outcome: "stopped", now });
        assert.throws(() => create(home, retained, { ...request, path: "late.md" }), /stopped or superseded/);
        assert.equal(existsSync(join(folder, "late.md")), false);
        parentPort.postMessage(true);
      `;
      await runWorker(code, { scriptUrl: MEETING_SCRIPT_URL, script: MEETING_SCRIPT, mutation, home: f.home, folder: f.folder, retained: f.retained, request: f.request, now: NOW });
    });
  }
  test("the meeting lock reclaims a dead owner's lock and reports a live owner busy however old its directory is", async t => {
    const f = fixture();
    const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
    const lock = join(store, "lock");
    const dead = await deadPid();
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: dead, at: "2026-03-01T00:00:00.000Z", token: "dead" }));
    const token = start(f.home, f.retained, { now: NOW });
    assert.equal(existsSync(lock), false);
    assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
    const holder = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
    t.after(() => holder.kill("SIGKILL"));
    mkdirSync(lock);
    const owner = JSON.stringify({ pid: holder.pid, at: new Date().toISOString(), token: "live" });
    writeFileSync(join(lock, "owner.json"), owner);
    const hourAgo = new Date(Date.now() - 3600000);
    utimesSync(lock, hourAgo, hourAgo);
    const [busy, busyCreate] = await Promise.all([
      meetingCli(f.home, "finish", { retained: f.retained, token, outcome: "stopped" }),
      meetingCli(f.home, "create", { retained: f.retained, token, path: "prep.md", body: "prep" }),
    ]);
    assert.equal(busy.status, 2);
    assert.match(busy.stderr, new RegExp(`busy: .* held by pid ${holder.pid}`));
    assert.equal(busyCreate.status, 2);
    assert.match(busyCreate.stderr, /busy/);
    assert.equal(existsSync(join(f.folder, "prep.md")), false);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), owner);
    rmSync(lock, { recursive: true });
    assert.equal(status(f.home, f.retained, NOW).active?.token, token);
  });
  test("an ownerless meeting lock stays busy until it has been unchanged for ten seconds, then is reclaimed", async () => {
    const f = fixture();
    const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
    const lock = join(store, "lock");
    const dead = await deadPid();
    const minuteAgo = new Date(Date.now() - 60000);
    mkdirSync(lock, { recursive: true });
    const claim = join(lock, `claim-${dead}-interrupted.json`);
    writeFileSync(claim, JSON.stringify({ pid: dead, at: minuteAgo.toISOString(), token: "dead" }));
    const busy = await meetingCli(f.home, "start", { retained: f.retained });
    assert.equal(busy.status, 2);
    assert.match(busy.stderr, /busy: .* no readable owner record/);
    assert.equal(existsSync(claim), true);
    utimesSync(lock, minuteAgo, minuteAgo);
    const reclaimed = await meetingCli(f.home, "start", { retained: f.retained });
    assert.equal(reclaimed.status, 0, reclaimed.stderr);
    assert.equal(existsSync(lock), false);
    mkdirSync(lock);
    writeFileSync(join(lock, "owner.json"), "");
    utimesSync(lock, minuteAgo, minuteAgo);
    assert.equal(status(f.home, f.retained).active?.token, JSON.parse(reclaimed.stdout).token);
    assert.equal(existsSync(lock), false);
    mkdirSync(lock);
    writeFileSync(join(lock, "owner.json"), "{\"pid\":");
    const truncated = await meetingCli(f.home, "status", { retained: f.retained });
    assert.equal(truncated.status, 2);
    assert.match(truncated.stderr, /busy: .* no readable owner record/);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), "{\"pid\":");
    utimesSync(lock, minuteAgo, minuteAgo);
    assert.equal(status(f.home, f.retained).active?.token, JSON.parse(reclaimed.stdout).token);
    assert.equal(existsSync(lock), false);
    assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
  });
  test("an ownerless meeting lock whose dead claimer's claim holds a live owner's record keeps it while recently changed, and never puts it back over an unreadable owner.json", async t => {
    const f = fixture();
    const lock = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store, "lock");
    const holder = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
    t.after(() => holder.kill("SIGKILL"));
    const dead = await deadPid();
    const name = `claim-${dead}-interrupted.json`;
    const owner = JSON.stringify({ pid: holder.pid, at: new Date().toISOString(), token: "live" });
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, name), owner);
    const fresh = await meetingCli(f.home, "start", { retained: f.retained });
    assert.equal(fresh.status, 2, fresh.stderr);
    assert.match(fresh.stderr, /busy: .* no readable owner record/);
    assert.deepEqual(readdirSync(lock), [name]);
    assert.equal(readFileSync(join(lock, name), "utf8"), owner);
    writeFileSync(join(lock, "owner.json"), "");
    const hourAgo = new Date(Date.now() - 3600000);
    utimesSync(lock, hourAgo, hourAgo);
    const occupied = await meetingCli(f.home, "start", { retained: f.retained });
    assert.equal(occupied.status, 2, occupied.stderr);
    assert.match(occupied.stderr, /busy: .* no readable owner record/);
    assert.deepEqual(readdirSync(lock), [name, "owner.json"]);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), "");
    assert.equal(readFileSync(join(lock, name), "utf8"), owner);
    rmSync(lock, { recursive: true });
    assert.equal(status(f.home, f.retained, NOW).active, null);
  });
  test("an ownerless meeting lock stays busy while its claimer is alive, however old its directory is, and is reclaimed once the claimer dies", async t => {
    const f = fixture();
    const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
    const lock = join(store, "lock");
    const claimer = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
    t.after(() => claimer.kill("SIGKILL"));
    mkdirSync(join(f.home, "bin"));
    writeFileSync(join(f.home, "bin/ps"), "#!/bin/sh\necho 02:00:00\n", { mode: 0o755 });
    const env = { PATH: `${join(f.home, "bin")}:${process.env.PATH}` };
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - 3600000);
    mkdirSync(lock, { recursive: true });
    const claim = join(lock, `claim-${claimer.pid}-stalled.json`);
    writeFileSync(claim, JSON.stringify({ pid: dead, at: hourAgo.toISOString(), token: "dead" }));
    utimesSync(lock, hourAgo, hourAgo);
    const busy = await meetingCli(f.home, "start", { retained: f.retained }, env);
    assert.equal(busy.status, 2, busy.stderr);
    assert.match(busy.stderr, /busy: .* no readable owner record/);
    assert.equal(existsSync(claim), true);
    claimer.kill("SIGKILL");
    await once(claimer, "exit");
    utimesSync(lock, hourAgo, hourAgo);
    const reclaimed = await meetingCli(f.home, "start", { retained: f.retained }, env);
    assert.equal(reclaimed.status, 0, reclaimed.stderr);
    assert.equal(existsSync(lock), false);
    assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
  });
  test("an ownerless meeting lock with multiple claims stays busy while its claimer is alive and not reused, and is reclaimed once all claimers are dead or reused", async t => {
    const f = fixture();
    const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
    const lock = join(store, "lock");
    const reused = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
    const stalled = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
    t.after(() => {
      reused.kill("SIGKILL");
      stalled.kill("SIGKILL");
    });
    mkdirSync(join(f.home, "bin"));
    writeFileSync(join(f.home, "bin/ps"), `#!/bin/sh\nif [ "$1" = -p ] && [ "$2" = '${stalled.pid}' ] && [ "$4" = etime= ]; then echo 02:00:00; exit 0; fi\nexec '${realPs}' "$@"\n`, { mode: 0o755 });
    const env = { PATH: `${join(f.home, "bin")}:${process.env.PATH}` };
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
    const busy = await meetingCli(f.home, "start", { retained: f.retained }, env);
    assert.equal(busy.status, 2, busy.stderr);
    assert.match(busy.stderr, /busy: .* no readable owner record/);
    for (const claim of claims) assert.equal(existsSync(claim), true);
    stalled.kill("SIGKILL");
    await once(stalled, "exit");
    utimesSync(lock, hourAgo, hourAgo);
    const reclaimed = await meetingCli(f.home, "start", { retained: f.retained }, env);
    assert.equal(reclaimed.status, 0, reclaimed.stderr);
    assert.equal(existsSync(lock), false);
    assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
    assert.doesNotThrow(() => process.kill(reused.pid!, 0));
  });
  test("an ownerless meeting lock whose claimer pid now names a later-started process is reclaimed, while an unreadable or near-lock-time claimer keeps it busy", async t => {
    const f = fixture();
    const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
    const lock = join(store, "lock");
    const reused = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
    t.after(() => reused.kill("SIGKILL"));
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - 3600000);
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, `claim-${reused.pid}-reused.json`), JSON.stringify({ pid: dead, at: hourAgo.toISOString(), token: "dead" }));
    utimesSync(lock, hourAgo, hourAgo);
    const token = start(f.home, f.retained, { now: NOW });
    assert.equal(existsSync(lock), false);
    assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
    assert.equal(status(f.home, f.retained, NOW).active?.token, token);
    assert.doesNotThrow(() => process.kill(reused.pid!, 0));

    const withinSlackStart = Math.floor((hourAgo.getTime() + 2000) / 1000);
    const variants = [
      { name: "ps-failed", fakePs: "exit 1" },
      { name: "ps-unreadable", fakePs: "echo unreadable" },
      { name: "near-lock-time", fakePs: `e=$(( $(date +%s) - ${withinSlackStart} )); printf '%02d:%02d:%02d\\n' $((e/3600)) $((e%3600/60)) $((e%60))` },
    ];
    const planted = variants.map(({ fakePs }) => {
      const v = fixture();
      const vLock = join(v.home, ".local/state/agents-kit/secretary/meeting-sync", v.retained.store, "lock");
      mkdirSync(vLock, { recursive: true });
      const claim = join(vLock, `claim-${reused.pid}-ambiguous.json`);
      writeFileSync(claim, JSON.stringify({ pid: dead, at: hourAgo.toISOString(), token: "dead" }));
      utimesSync(vLock, hourAgo, hourAgo);
      mkdirSync(join(v.home, "bin"));
      writeFileSync(join(v.home, "bin/ps"), `#!/bin/sh\n${fakePs}\n`, { mode: 0o755 });
      return { f: v, claim, env: { PATH: `${join(v.home, "bin")}:${process.env.PATH}` } };
    });
    const results = await Promise.all(planted.map(({ f: v, env }) => meetingCli(v.home, "start", { retained: v.retained }, env)));
    for (const [index, result] of results.entries()) {
      assert.equal(result.status, 2, `${variants[index].name}: ${result.stderr}`);
      assert.match(result.stderr, /busy: .* no readable owner record/);
      assert.equal(existsSync(planted[index].claim), true);
    }
  });
  test("an ownerless meeting lock whose dead claimer's claim holds a live owner's record returns that record to owner.json, and is reclaimed once that owner is reused or dead", async t => {
    const f = fixture();
    const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
    const lock = join(store, "lock");
    const holder = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
    t.after(() => holder.kill("SIGKILL"));
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - 3600000);
    const claim = join(lock, `claim-${dead}-interrupted.json`);
    mkdirSync(lock, { recursive: true });
    writeFileSync(claim, JSON.stringify({ pid: holder.pid, at: hourAgo.toISOString(), token: "reused" }));
    utimesSync(lock, hourAgo, hourAgo);
    const token = start(f.home, f.retained, { now: NOW });
    assert.equal(existsSync(lock), false);
    mkdirSync(lock);
    const owner = JSON.stringify({ pid: holder.pid, at: new Date().toISOString(), token: "live" });
    writeFileSync(claim, owner);
    utimesSync(lock, hourAgo, hourAgo);
    const busy = await meetingCli(f.home, "finish", { retained: f.retained, token, outcome: "stopped" });
    assert.equal(busy.status, 2, busy.stderr);
    assert.match(busy.stderr, new RegExp(`busy: .* held by pid ${holder.pid}`));
    assert.deepEqual(readdirSync(lock), ["owner.json"]);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), owner);
    holder.kill("SIGKILL");
    await once(holder, "exit");
    assert.equal(status(f.home, f.retained, NOW).active?.token, token);
    assert.equal(existsSync(lock), false);
    assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
  });
  test("the meeting lock stays busy while its live owner's start is unreadable, unparseable or near the lock time", async t => {
    const spawned = Date.now();
    const holder = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
    t.after(() => holder.kill("SIGKILL"));
    const hourAgo = new Date(Date.now() - 3600000).toISOString();
    const variants = [
      { name: "ps-failed", taken: hourAgo, fakePs: "exit 1" },
      { name: "ps-unreadable", taken: hourAgo, fakePs: "echo unreadable" },
      { name: "time-unparseable", taken: "not-a-time" },
      { name: "near-lock-time", taken: new Date(spawned - 2000).toISOString() },
    ];
    const planted = variants.map(({ taken, fakePs }) => {
      const f = fixture();
      const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
      const lock = join(store, "lock");
      mkdirSync(lock, { recursive: true });
      const owner = JSON.stringify({ pid: holder.pid, at: taken, token: "planted" });
      writeFileSync(join(lock, "owner.json"), owner);
      let env: NodeJS.ProcessEnv | undefined;
      if (fakePs !== undefined) {
        mkdirSync(join(f.home, "bin"));
        writeFileSync(join(f.home, "bin/ps"), `#!/bin/sh\n${fakePs}\n`, { mode: 0o755 });
        env = { PATH: `${join(f.home, "bin")}:${process.env.PATH}` };
      }
      return { f, lock, owner, env };
    });
    const results = await Promise.all(planted.map(({ f, env }) => meetingCli(f.home, "start", { retained: f.retained }, env)));
    for (const [index, result] of results.entries()) {
      const { lock, owner } = planted[index];
      assert.equal(result.status, 2, `${variants[index].name}: ${result.stderr}`);
      assert.match(result.stderr, new RegExp(`busy: .* held by pid ${holder.pid}`));
      assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), owner);
    }
  });
  test("an ownerless meeting lock whose dead claimer's claim holds an empty or malformed record is reclaimed once unchanged for ten seconds", async () => {
    const f = fixture();
    const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
    const lock = join(store, "lock");
    const dead = await deadPid();
    const hourAgo = new Date(Date.now() - 3600000);
    for (const body of ["", "{\"pid\":", JSON.stringify({ pid: process.pid, at: new Date().toISOString() })]) {
      mkdirSync(lock, { recursive: true });
      writeFileSync(join(lock, `claim-${dead}-interrupted.json`), body);
      utimesSync(lock, hourAgo, hourAgo);
      const reclaimed = await meetingCli(f.home, "status", { retained: f.retained });
      assert.equal(reclaimed.status, 0, `${JSON.stringify(body)}: ${reclaimed.stderr}`);
      assert.equal(existsSync(lock), false);
    }
    assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
  });
  test("a meeting lock acquisition whose store turns read-only between staging and rename reports the lock error, not the staged directory's removal", async () => {
    const f = fixture();
    const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
    const lock = join(store, "lock");
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: "held" }));
    mkdirSync(join(f.home, "bin"));
    writeFileSync(join(f.home, "bin/ps"), `#!/bin/sh\nchmod 500 '${store}'\n`, { mode: 0o755 });
    try {
      const result = await meetingCli(f.home, "status", { retained: f.retained }, { PATH: `${join(f.home, "bin")}:${process.env.PATH}` });
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /^cannot create lock .*\/lock: Error: EACCES: permission denied, rename /);
    } finally {
      chmodSync(store, 0o700);
    }
  });
  test("the meeting lock reclaims a lock whose owner pid now names a later-started process", t => {
    const f = fixture();
    const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
    const lock = join(store, "lock");
    const reused = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
    t.after(() => reused.kill("SIGKILL"));
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: reused.pid, at: new Date(Date.now() - 3600000).toISOString(), token: "reused" }));
    const token = start(f.home, f.retained, { now: NOW });
    assert.equal(existsSync(lock), false);
    assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
    assert.equal(status(f.home, f.retained, NOW).active?.token, token);
  });
  test("configuration is disabled without folder, defaults to 60 and retains custom intervals", () => {
    const f = fixture();
    assert.equal(f.retained.intervalMinutes, 60);
    assert.equal(fixture({ intervalMinutes: 17 }).retained.intervalMinutes, 17);
    writeFileSync(f.config, JSON.stringify({ secretary: { duties: { "meeting-sync": { intervalMinutes: "ignored" } } } }));
    assert.equal(configure(f.home, "owner", NOW), null);
    rmSync(f.config);
    assert.equal(configure(f.home, "owner", NOW), null);
    assert.equal(status(f.home, f.retained, NOW).due, true);
    assert.equal(status(f.home, f.retained, NOW).eligibleAt, "2026-11-02T10:00:00.000Z");
  });
  test("configuration rejects malformed enabled values and containers", () => {
    const f = fixture();
    for (const value of [null, [], 3, { secretary: [] }, { secretary: { duties: { "meeting-sync": null } } }]) {
      writeFileSync(f.config, JSON.stringify(value));
      assert.throws(() => configure(f.home, "owner", NOW));
    }
    for (const value of [0, -1, 0.5, "60", null, Number.MAX_SAFE_INTEGER]) {
      writeFileSync(f.config, JSON.stringify({ secretary: { duties: { "meeting-sync": { folder: f.folder, intervalMinutes: value } } } }));
      assert.throws(() => configure(f.home, "owner", NOW));
    }
    for (const folder of ["relative", "", 3]) {
      writeFileSync(f.config, JSON.stringify({ secretary: { duties: { "meeting-sync": { folder } } } }));
      assert.throws(() => configure(f.home, "owner", NOW));
    }
  });
  test("retained settings bypass deleted and retargeted configuration; meetings-only uses no runbook", () => {
    const f = fixture();
    const other = fixture({ intervalMinutes: 5 });
    writeFileSync(f.config, readFileSync(other.config));
    const token = start(f.home, f.retained, { now: NOW });
    rmSync(f.config);
    create(f.home, f.retained, { token, path: "prep.md", body: "original target", now: NOW });
    assert.equal(readFileSync(join(f.folder, "prep.md"), "utf8"), "original target");
    assert.equal(existsSync(join(other.folder, "prep.md")), false);
    assert.equal(existsSync(join(f.home, ".local/state/agents-kit/secretary/runbook")), false);
  });
  test("a symlinked home component still opens the meeting store", () => {
    const f = fixture();
    const real = mkdtempSync(join(ROOT, "local-"));
    symlinkSync(real, join(f.home, ".local"));
    assert.equal(status(f.home, f.retained, NOW).enabled, true);
    assert.ok(existsSync(join(real, "state/agents-kit/secretary/meeting-sync", f.retained.store)));
  });
  test("leases, owner validation, stop and supersession reject late writes and completion", () => {
    const f = fixture();
    const first = start(f.home, f.retained, { now: NOW });
    assert.throws(() => start(f.home, f.retained, { now: NOW + 1, explicit: true }), /leased/);
    assert.throws(() => create(f.home, { ...f.retained, owner: "other" }, { token: first, path: "bad.md", body: "bad", now: NOW }), /superseded/);
    const second = start(f.home, f.retained, { now: NOW + LEASE_MS });
    const before = status(f.home, f.retained, NOW + LEASE_MS);
    assert.throws(() => finish(f.home, f.retained, { token: first, outcome: "complete", now: NOW + LEASE_MS }), /superseded/);
    assert.deepEqual(status(f.home, f.retained, NOW + LEASE_MS), before);
    finish(f.home, f.retained, { token: second, outcome: "stopped", now: NOW + LEASE_MS });
    assert.throws(() => create(f.home, f.retained, { token: second, path: "bad.md", body: "bad", now: NOW + LEASE_MS }), /stopped/);
    assert.deepEqual(readdirSync(f.folder), []);
  });
  test("stop revokes an attempt after its meeting folder moves", () => {
    const f = fixture();
    const token = start(f.home, f.retained, { now: NOW });
    renameSync(f.folder, f.folder + "-moved");
    finish(f.home, f.retained, { token, outcome: "stopped", now: NOW + 1 });
    assert.throws(() => finish(f.home, f.retained, { token, outcome: "stopped", now: NOW + 2 }), /stopped or superseded/);
    renameSync(f.folder + "-moved", f.folder);
    assert.equal(status(f.home, f.retained, NOW + 2).active, null);
    assert.ok(start(f.home, f.retained, { now: NOW + 2 }));
  });
  test("stop permits a fresh start after folder replacement while other outcomes refuse", () => {
    const f = fixture();
    const token = start(f.home, f.retained, { now: NOW });
    const replacement = join(f.home, "replacement");
    mkdirSync(replacement);
    rmSync(f.folder, { recursive: true });
    renameSync(replacement, f.folder);
    for (const outcome of ["complete", "partial", "failed"] as const) {
      assert.throws(() => finish(f.home, f.retained, { token, outcome, now: NOW + 1 }), /meeting root identity changed/);
    }
    assert.throws(() => finish(f.home, { ...f.retained, owner: "other" }, { token, outcome: "stopped", now: NOW + 1 }), /stopped or superseded/);
    finish(f.home, f.retained, { token, outcome: "stopped", now: NOW + 1 });
    const retained = configure(f.home, "next-owner", NOW + 2);
    assert.ok(retained);
    assert.equal(retained.store, f.retained.store);
    assert.notEqual(retained.identity, f.retained.identity);
    assert.equal(status(f.home, retained, NOW + 2).active, null);
    assert.ok(start(f.home, retained, { now: NOW + 2 }));
  });
  test("successful cadence, failed retry and explicit early retry remain distinct", () => {
    const f = fixture({ intervalMinutes: 10 });
    const first = start(f.home, f.retained, { now: NOW });
    finish(f.home, f.retained, { token: first, outcome: "partial", now: NOW });
    assert.equal(status(f.home, f.retained, NOW + 1).due, false);
    assert.equal(status(f.home, f.retained, NOW + 600000).due, true);
    const second = start(f.home, f.retained, { now: NOW + 1, explicit: true });
    finish(f.home, f.retained, { token: second, outcome: "failed", now: NOW + 2 });
    assert.equal(status(f.home, f.retained, NOW + 3).completed, NOW);
    assert.throws(() => start(f.home, f.retained, { now: NOW + 3 }), /not due/);
    assert.ok(start(f.home, f.retained, { now: NOW + 3, explicit: true }));
  });
  test("create refuses existing or racing destinations and preserves their bytes", () => {
    const f = fixture();
    const token = start(f.home, f.retained, { now: NOW });
    create(f.home, f.retained, { token, path: "prep.md", body: "first", now: NOW });
    assert.throws(() => create(f.home, f.retained, { token, path: "prep.md", body: "second", now: NOW }), /exists/);
    assert.throws(() => create(f.home, f.retained, { token, path: "raced.md", body: "candidate", now: NOW, beforePublish: () => writeFileSync(join(f.folder, "raced.md"), "user") }), /raced/);
    assert.equal(readFileSync(join(f.folder, "prep.md"), "utf8"), "first");
    assert.equal(readFileSync(join(f.folder, "raced.md"), "utf8"), "user");
  });
  test("the create CLI reports unavailable filenames and removes its private stage", async () => {
    const f = fixture();
    const token = start(f.home, f.retained);
    const result = await meetingCli(f.home, "create", { retained: f.retained, token, path: `${"a".repeat(300)}.md`, body: "prep" });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /ENAMETOOLONG/);
    assert.deepEqual(readdirSync(f.folder).filter(name => name.startsWith(".meeting-sync-")), []);
  });
  test("root replacement, symlink parents and traversal refuse publication", () => {
    const f = fixture();
    const token = start(f.home, f.retained, { now: NOW });
    const outside = join(f.home, "outside"); mkdirSync(outside);
    symlinkSync(outside, join(f.folder, "alias"));
    for (const path of ["../bad.md", "/bad.md", "alias/bad.md"]) assert.throws(() => create(f.home, f.retained, { token, path, body: "bad", now: NOW }));
    renameSync(f.folder, f.folder + "-old"); mkdirSync(f.folder);
    assert.throws(() => create(f.home, f.retained, { token, path: "bad.md", body: "bad", now: NOW }), /identity/);
    assert.deepEqual(readdirSync(outside), []);
  });
  test("missing parents and notes are refusals naming the relative path", () => {
    const f = fixture();
    const token = start(f.home, f.retained, { now: NOW });
    const refusal = (path: string) => (error: unknown) => error instanceof Exit && error.code === 1 && error.message.includes(path);
    assert.throws(() => create(f.home, f.retained, { token, path: "absent/prep.md", body: "bad", now: NOW }), refusal("absent"));
    assert.throws(() => observe(f.home, f.retained, { token, path: "gone.md", now: NOW }), refusal("gone.md"));
    assert.equal(existsSync(join(f.folder, "absent")), false);
  });
  test("parent substitution during staging refuses publication", () => {
    const f = fixture(); mkdirSync(join(f.folder, "sub"));
    const token = start(f.home, f.retained, { now: NOW });
    assert.throws(() => create(f.home, f.retained, { token, path: "sub/prep.md", body: "bad", now: NOW, beforePublish: () => {
      renameSync(join(f.folder, "sub"), join(f.folder, "old")); mkdirSync(join(f.folder, "sub"));
    } }), /parent changed/);
    assert.equal(existsSync(join(f.folder, "sub/prep.md")), false);
  });
  for (const interruption of ["beforePublish", "afterPublish", "beforeDelete"] as const) {
    test(`archive retry after interruption at ${interruption} leaves one archive`, () => {
      const f = archiveFixture();
      const crash = () => { throw new Error("interrupted"); };
      if (interruption === "beforeDelete") {
        archive(f.home, f.retained, f.request);
        assert.throws(() => remove(f.home, f.retained, { ...f.request, covered: true, beforeDelete: crash }), /interrupted/);
      } else assert.throws(() => archive(f.home, f.retained, { ...f.request, [interruption]: crash }), /interrupted/);
      finish(f.home, f.retained, { token: f.request.token, outcome: "stopped", now: NOW });
      const token = start(f.home, f.retained, { now: NOW + 1 });
      const receipt = reconcile(f.home, f.retained, { ...f.request, token });
      assert.equal(receipt?.path, "Archive/meeting.md");
      archive(f.home, f.retained, { ...f.request, token, path: "Archive/duplicate.md" });
      remove(f.home, f.retained, { ...f.request, token, covered: true });
      remove(f.home, f.retained, { ...f.request, token, covered: true });
      assert.deepEqual(readdirSync(join(f.folder, "Archive")), ["meeting.md"]);
      assert.equal(readFileSync(join(f.folder, "Archive/meeting.md"), "utf8"), f.request.body);
      assert.equal(existsSync(join(f.folder, "incoming.md")), false);
    });
  }
  test("receipt recovery retains newer prep and stopped attempts cannot publish or delete", () => {
    const f = archiveFixture();
    assert.throws(() => archive(f.home, f.retained, { ...f.request, afterPublish: () => { throw new Error("interrupted"); } }), /interrupted/);
    writeFileSync(join(f.folder, "incoming.md"), "user prep\nnewer text");
    const receipt = reconcile(f.home, f.retained, f.request);
    assert.ok(receipt?.archive);
    assert.equal(receipt.path, f.request.path);
    assert.equal(readFileSync(join(f.folder, receipt.path), "utf8"), f.request.body);
    archive(f.home, f.retained, { ...f.request, path: "Archive/duplicate.md" });
    assert.throws(() => remove(f.home, f.retained, { ...f.request, covered: true }), /changed/);
    finish(f.home, f.retained, { token: f.request.token, outcome: "stopped", now: NOW });
    assert.throws(() => archive(f.home, f.retained, { ...f.request, operation: { provider: "granola", id: "another" }, path: "Archive/another.md" }), /stopped/);
    assert.throws(() => remove(f.home, f.retained, { ...f.request, covered: true }), /stopped/);
    assert.throws(() => reconcile(f.home, f.retained, f.request), /stopped/);
    assert.deepEqual(readdirSync(join(f.folder, "Archive")), ["meeting.md"]);
    assert.equal(readFileSync(join(f.folder, "incoming.md"), "utf8"), "user prep\nnewer text");
    const g = archiveFixture();
    assert.throws(() => archive(g.home, g.retained, { ...g.request, afterPublish: () => { throw new Error("interrupted"); } }), /interrupted/);
    finish(g.home, g.retained, { token: g.request.token, outcome: "stopped", now: NOW });
    writeFileSync(join(g.folder, "incoming.md"), "user prep\nnewer text");
    const next = start(g.home, g.retained, { now: NOW, explicit: true });
    const recovered = reconcile(g.home, g.retained, { ...g.request, token: next });
    assert.ok(recovered?.archive);
    assert.equal(recovered.path, g.request.path);
    assert.ok(!readFileSync(join(g.folder, recovered.path), "utf8").includes("newer text"));
    finish(g.home, g.retained, { token: next, outcome: "partial", now: NOW });
    assert.deepEqual(readdirSync(join(g.folder, "Archive")), ["meeting.md"]);
    assert.equal(readFileSync(join(g.folder, "incoming.md"), "utf8"), "user prep\nnewer text");
  });
  test("archiving and removing a meeting leaves unrelated sibling notes untouched", () => {
    const f = archiveFixture();
    const siblings = ["2026-11-01 – Planning.md", "2026-11-01 – Planning 1100.md"];
    for (const path of siblings) writeFileSync(join(f.folder, path), "My unresolved prep\n");
    assert.equal(reconcile(f.home, f.retained, f.request), null);
    archive(f.home, f.retained, f.request);
    assert.equal(readFileSync(join(f.folder, f.request.path), "utf8"), f.request.body);
    remove(f.home, f.retained, { ...f.request, covered: true });
    finish(f.home, f.retained, { token: f.request.token, outcome: "partial", now: NOW });
    for (const path of siblings) assert.equal(readFileSync(join(f.folder, path), "utf8"), "My unresolved prep\n");
    assert.equal(existsSync(join(f.folder, "incoming.md")), false);
    assert.deepEqual(readdirSync(join(f.folder, "Archive")), ["meeting.md"]);
  });
  test("unrelated collisions preserve bytes and allow the existing filename policy", () => {
    const f = archiveFixture();
    writeFileSync(join(f.folder, f.request.path), f.request.body);
    assert.throws(() => archive(f.home, f.retained, f.request), /collision/);
    assert.equal(reconcile(f.home, f.retained, f.request), null);
    archive(f.home, f.retained, { ...f.request, path: "Archive/meeting 1000.md" });
    assert.equal(readFileSync(join(f.folder, f.request.path), "utf8"), f.request.body);
    assert.deepEqual(readdirSync(join(f.folder, "Archive")), ["meeting 1000.md", "meeting.md"]);
  });
  for (const changed of ["incoming.md", "template.md", "Archive/meeting.md"]) {
    test(`changed ${changed} observations prevent deletion`, () => {
      const f = archiveFixture();
      archive(f.home, f.retained, f.request);
      writeFileSync(join(f.folder, changed), "changed bytes");
      assert.throws(() => remove(f.home, f.retained, { ...f.request, covered: true }), /changed/);
      assert.equal(existsSync(join(f.folder, "incoming.md")), true);
      assert.equal(readFileSync(join(f.folder, changed), "utf8"), "changed bytes");
    });
  }
  test("replaced archive with matching bytes and substituted stages are not recovered", () => {
    const f = archiveFixture();
    archive(f.home, f.retained, f.request);
    renameSync(join(f.folder, f.request.path), join(f.folder, "saved.md"));
    writeFileSync(join(f.folder, f.request.path), f.request.body);
    assert.ok(reconcile(f.home, f.retained, f.request)?.archive);
    assert.throws(() => remove(f.home, f.retained, { ...f.request, covered: true }), /changed/);
    assert.equal(existsSync(join(f.folder, "incoming.md")), true);
    const g = archiveFixture();
    assert.throws(() => archive(g.home, g.retained, { ...g.request, beforePublish: () => { throw new Error("interrupted"); } }), /interrupted/);
    const receipt = reconcile(g.home, g.retained, g.request);
    assert.ok(receipt);
    renameSync(join(g.folder, receipt.stage.path), join(g.folder, "saved.md"));
    writeFileSync(join(g.folder, receipt.stage.path), g.request.body);
    assert.throws(() => archive(g.home, g.retained, g.request), /changed/);
    assert.equal(readFileSync(join(g.folder, receipt.stage.path), "utf8"), g.request.body);
    assert.equal(existsSync(join(g.folder, g.request.path)), false);
  });
  test("settled receipts survive later edits, moves, and deletion of the archive", () => {
    const f = archiveFixture();
    archive(f.home, f.retained, f.request);
    remove(f.home, f.retained, { ...f.request, covered: true });
    appendFileSync(join(f.folder, f.request.path), "\n- [x] follow-up");
    assert.equal(reconcile(f.home, f.retained, f.request)?.removed, true);
    renameSync(join(f.folder, f.request.path), join(f.folder, "Archive/renamed.md"));
    assert.equal(reconcile(f.home, f.retained, f.request)?.removed, true);
    rmSync(join(f.folder, "Archive"), { recursive: true });
    assert.equal(reconcile(f.home, f.retained, f.request)?.removed, true);
    const g = archiveFixture();
    archive(g.home, g.retained, g.request);
    appendFileSync(join(g.folder, g.request.path), "\nuser note");
    assert.ok(reconcile(g.home, g.retained, g.request)?.archive);
    assert.throws(() => remove(g.home, g.retained, { ...g.request, covered: true }), /changed/);
    assert.equal(existsSync(join(g.folder, "incoming.md")), true);
  });
  test("published unremoved receipts survive a replaced or deleted archive folder", () => {
    const f = archiveFixture();
    archive(f.home, f.retained, { ...f.request, incoming: null });
    renameSync(join(f.folder, "Archive"), join(f.folder, "Old archive"));
    mkdirSync(join(f.folder, "Archive"));
    const replaced = reconcile(f.home, f.retained, f.request);
    assert.ok(replaced?.archive);
    assert.equal(replaced.removed, false);
    rmSync(join(f.folder, "Archive"), { recursive: true });
    const deleted = reconcile(f.home, f.retained, f.request);
    assert.ok(deleted?.archive);
    assert.equal(deleted.removed, false);
    assert.equal(existsSync(join(f.folder, "incoming.md")), true);
  });
  for (const replacement of ["renamed", "deleted"] as const) {
    test(`an unpublished receipt refuses after its archive folder is ${replacement} and recreated`, () => {
      const f = archiveFixture();
      assert.throws(() => archive(f.home, f.retained, { ...f.request, beforePublish: () => { throw new Error("interrupted"); } }), /interrupted/);
      const receipt = reconcile(f.home, f.retained, f.request);
      assert.ok(receipt);
      const archiveDir = join(f.folder, "Archive");
      const oldIno = lstatSync(archiveDir).ino;
      if (replacement === "renamed") {
        renameSync(archiveDir, join(f.folder, "Old archive"));
        mkdirSync(archiveDir);
      } else {
        rmSync(archiveDir, { recursive: true });
        for (let attempt = 0; attempt < 16; attempt += 1) {
          mkdirSync(archiveDir);
          if (lstatSync(archiveDir).ino !== oldIno) break;
          renameSync(archiveDir, join(f.home, `archive-inode-holder-${attempt}`));
        }
        assert.notEqual(lstatSync(archiveDir).ino, oldIno);
      }
      assert.throws(() => reconcile(f.home, f.retained, f.request), /archive parent changed/);
      assert.throws(() => archive(f.home, f.retained, f.request), /archive parent changed/);
      const refusal = (error: unknown) => error instanceof Exit && error.code === 1 && error.message.startsWith("archive parent changed") && error.message.includes(receipt.stage.path);
      assert.throws(() => reconcile(f.home, f.retained, f.request), refusal);
      assert.throws(() => archive(f.home, f.retained, f.request), refusal);
      assert.throws(() => remove(f.home, f.retained, { ...f.request, covered: true }), refusal);
      assert.deepEqual(readdirSync(join(f.folder, "Archive")), []);
      if (replacement === "renamed") assert.equal(readFileSync(join(f.folder, "Old archive", receipt.stage.path.slice("Archive/".length)), "utf8"), f.request.body);
    });
  }
  test("an interrupted publication refuses a renamed archive folder without publishing twice", () => {
    const f = archiveFixture();
    assert.throws(() => archive(f.home, f.retained, { ...f.request, afterPublish: () => { throw new Error("interrupted"); } }), /interrupted/);
    renameSync(join(f.folder, "Archive"), join(f.folder, "Old archive"));
    mkdirSync(join(f.folder, "Archive"));
    assert.throws(() => reconcile(f.home, f.retained, f.request), /archive parent changed/);
    assert.throws(() => archive(f.home, f.retained, f.request), /archive parent changed/);
    assert.deepEqual(readdirSync(join(f.folder, "Archive")), []);
    assert.equal(readFileSync(join(f.folder, "Old archive/meeting.md"), "utf8"), f.request.body);
  });
  test("an unpublished receipt restarts when its body or sources changed", () => {
    const f = archiveFixture();
    assert.throws(() => archive(f.home, f.retained, { ...f.request, beforePublish: () => { throw new Error("interrupted"); } }), /interrupted/);
    writeFileSync(join(f.folder, "incoming.md"), "user prep\nnewer text");
    const incoming = observe(f.home, f.retained, { token: f.request.token, path: "incoming.md", now: NOW });
    const body = "user prep\nnewer text\nsummary";
    assert.ok(archive(f.home, f.retained, { ...f.request, body, incoming }).archive);
    assert.equal(readFileSync(join(f.folder, f.request.path), "utf8"), body);
    assert.deepEqual(readdirSync(join(f.folder, "Archive")), ["meeting.md"]);
  });
  test("an unpublished receipt with an updated body restarts at the requested path without a collision", () => {
    const f = archiveFixture();
    assert.throws(() => archive(f.home, f.retained, { ...f.request, beforePublish: () => { throw new Error("interrupted"); } }), /interrupted/);
    const path = "Archive/renamed title.md";
    const body = "user prep\nupdated summary";
    assert.equal(existsSync(join(f.folder, f.request.path)), false);
    assert.equal(existsSync(join(f.folder, path)), false);
    const receipt = archive(f.home, f.retained, { ...f.request, path, body });
    assert.equal(receipt.path, path);
    assert.ok(receipt.archive);
    assert.equal(readFileSync(join(f.folder, path), "utf8"), body);
    assert.equal(existsSync(join(f.folder, f.request.path)), false);
  });
  test("an unpublished receipt restarts after its staging folder was deleted", () => {
    const f = archiveFixture();
    assert.throws(() => archive(f.home, f.retained, { ...f.request, beforePublish: () => { throw new Error("interrupted"); } }), /interrupted/);
    const receipt = reconcile(f.home, f.retained, f.request);
    assert.ok(receipt);
    rmSync(join(f.folder, receipt.stage.path, ".."), { recursive: true });
    assert.ok(archive(f.home, f.retained, f.request).archive);
    assert.equal(readFileSync(join(f.folder, f.request.path), "utf8"), f.request.body);
    assert.deepEqual(readdirSync(join(f.folder, "Archive")), ["meeting.md"]);
  });
  test("incomplete coverage and source authorization preserve incoming and template", () => {
    const f = archiveFixture();
    writeFileSync(join(f.folder, "Archive/existing.md"), "previous archive");
    const existing = { provider: "granola", id: "existing" };
    assert.equal(reconcile(f.home, f.retained, { token: f.request.token, operation: existing, now: NOW }), null);
    assert.throws(() => archive(f.home, f.retained, { ...f.request, operation: existing, path: "Archive/existing.md", template: null }), /collision/);
    assert.throws(() => remove(f.home, f.retained, { token: f.request.token, operation: existing, covered: true, now: NOW }), /proof/);
    archive(f.home, f.retained, f.request);
    for (const covered of [undefined, false]) assert.throws(() => remove(f.home, f.retained, { ...f.request, covered }), /proof/);
    writeFileSync(join(f.folder, "copy.md"), "template");
    const incoming = observe(f.home, f.retained, { token: f.request.token, path: "copy.md", now: NOW });
    const options = { token: f.request.token, incoming, template: f.request.template, now: NOW };
    for (const completeSource of [undefined, false]) assert.throws(() => remove(f.home, f.retained, { ...options, completeSource }), /complete source/);
    assert.throws(() => remove(f.home, f.retained, { ...options, incoming: f.request.incoming, completeSource: true }), /template-copy/);
    create(f.home, f.retained, { token: f.request.token, path: "independent.md", body: "prep", now: NOW });
    remove(f.home, f.retained, { ...options, completeSource: true });
    assert.equal(existsSync(join(f.folder, "copy.md")), false);
    assert.equal(readFileSync(join(f.folder, "Archive/existing.md"), "utf8"), "previous archive");
    assert.equal(readFileSync(join(f.folder, "independent.md"), "utf8"), "prep");
    assert.equal(readFileSync(join(f.folder, "template.md"), "utf8"), "template");
    assert.equal(readFileSync(join(f.folder, "incoming.md"), "utf8"), "user prep");
  });
  test("a hard link to the template is not a distinct incoming note", () => {
    const f = archiveFixture();
    linkSync(join(f.folder, "template.md"), join(f.folder, "alias.md"));
    const incoming = observe(f.home, f.retained, { token: f.request.token, path: "alias.md", now: NOW });
    assert.throws(() => remove(f.home, f.retained, { token: f.request.token, incoming, template: f.request.template, completeSource: true, now: NOW }), /distinct/);
    assert.equal(readFileSync(join(f.folder, "alias.md"), "utf8"), "template");
    assert.equal(readFileSync(join(f.folder, "template.md"), "utf8"), "template");
  });
  test("folder case aliases share a store and a live attempt lease", { skip: !caseInsensitive }, () => {
    const f = fixture();
    writeFileSync(f.config, JSON.stringify({ secretary: { duties: { "meeting-sync": { folder: join(f.home, "Meetings") } } } }));
    const alias = configure(f.home, "other-owner", NOW);
    assert.ok(alias);
    assert.equal(alias.store, f.retained.store);
    assert.equal(alias.folder, f.retained.folder);
    start(f.home, f.retained, { now: NOW });
    assert.throws(() => start(f.home, alias, { now: NOW + 1, explicit: true }), /attempt leased/);
  });
  test("a case alias of the template is not a distinct incoming note", { skip: !caseInsensitive }, () => {
    const f = fixture();
    writeFileSync(join(f.folder, "Meeting – Template.md"), "template");
    const token = start(f.home, f.retained, { now: NOW });
    const incoming = observe(f.home, f.retained, { token, path: "meeting – template.md", now: NOW });
    const template = observe(f.home, f.retained, { token, path: "Meeting – Template.md", now: NOW });
    assert.throws(() => remove(f.home, f.retained, { token, incoming, template, completeSource: true, now: NOW }), /distinct/);
    assert.deepEqual(readdirSync(f.folder), ["Meeting – Template.md"]);
    assert.equal(readFileSync(join(f.folder, "Meeting – Template.md"), "utf8"), "template");
  });
  test("last-moment incoming and template changes refuse publication and deletion", () => {
    const f = archiveFixture();
    assert.throws(() => archive(f.home, f.retained, { ...f.request, beforePublish: () => writeFileSync(join(f.folder, "incoming.md"), "new") }), /changed/);
    assert.equal(existsSync(join(f.folder, f.request.path)), false);
    const g = archiveFixture();
    archive(g.home, g.retained, g.request);
    assert.throws(() => remove(g.home, g.retained, { ...g.request, covered: true, beforeDelete: () => writeFileSync(join(g.folder, "template.md"), "new") }), /changed/);
    assert.equal(existsSync(join(g.folder, "incoming.md")), true);
  });
  test("racing unrelated destination can use a new filename without adopting its bytes", () => {
    const f = archiveFixture();
    assert.throws(() => archive(f.home, f.retained, { ...f.request, beforePublish: () => writeFileSync(join(f.folder, f.request.path), f.request.body) }), /collision/);
    assert.throws(() => reconcile(f.home, f.retained, f.request), /collision/);
    archive(f.home, f.retained, { ...f.request, path: "Archive/meeting 1000.md" });
    assert.equal(reconcile(f.home, f.retained, f.request)?.path, "Archive/meeting 1000.md");
    assert.equal(readFileSync(join(f.folder, f.request.path), "utf8"), f.request.body);
  });
  test("an archive edited in place after an interrupted publication is adopted by stage identity", () => {
    const f = archiveFixture();
    assert.throws(() => archive(f.home, f.retained, { ...f.request, afterPublish: () => { throw new Error("interrupted"); } }), /interrupted/);
    appendFileSync(join(f.folder, f.request.path), "\nuser edit");
    const receipt = reconcile(f.home, f.retained, f.request);
    assert.ok(receipt?.archive);
    assert.deepEqual(readdirSync(join(f.folder, "Archive")).filter(name => name.startsWith(".meeting-sync-")), []);
    assert.match(readFileSync(join(f.folder, f.request.path), "utf8"), /user edit$/);
  });
  test("recorded archive receipts clean edited stages by identity through every recovery entry", () => {
    for (const entry of ["reconcile", "archive", "remove"] as const) {
      const f = archiveFixture();
      assert.throws(() => archive(f.home, f.retained, { ...f.request, afterPublish: () => { throw new Error("interrupted"); } }), /interrupted/);
      const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
      const receiptName = readdirSync(store).find(name => name.startsWith("archive-") && name.endsWith(".json"));
      assert.ok(receiptName);
      const file = join(store, receiptName);
      const receipt = JSON.parse(readFileSync(file, "utf8"));
      receipt.archive = observe(f.home, f.retained, f.request);
      writeFileSync(file, JSON.stringify(receipt));
      appendFileSync(join(f.folder, f.request.path), "\nuser edit");
      if (entry === "reconcile") assert.deepEqual(reconcile(f.home, f.retained, f.request)?.archive, receipt.archive);
      else if (entry === "archive") assert.deepEqual(archive(f.home, f.retained, f.request).archive, receipt.archive);
      else {
        let reachedDeletionChecks = false;
        assert.throws(() => remove(f.home, f.retained, { ...f.request, covered: true, beforeDelete: () => { reachedDeletionChecks = true; } }), /observed note changed/);
        assert.equal(reachedDeletionChecks, true);
      }
      assert.deepEqual(readdirSync(join(f.folder, "Archive")), ["meeting.md"]);
      assert.equal(readFileSync(join(f.folder, f.request.path), "utf8"), `${f.request.body}\nuser edit`);
      assert.equal(readFileSync(join(f.folder, "incoming.md"), "utf8"), "user prep");
    }
  });
  test("a publication renamed before its receipt recorded it settles without a second archive", () => {
    const f = archiveFixture();
    assert.throws(() => archive(f.home, f.retained, { ...f.request, afterPublish: () => { throw new Error("interrupted"); } }), /interrupted/);
    renameSync(join(f.folder, f.request.path), join(f.folder, "Archive/renamed.md"));
    assert.ok(reconcile(f.home, f.retained, f.request)?.archive);
    assert.ok(archive(f.home, f.retained, f.request).archive);
    assert.deepEqual(readdirSync(join(f.folder, "Archive")), ["renamed.md"]);
    assert.throws(() => remove(f.home, f.retained, { ...f.request, covered: true }), /missing note/);
    assert.equal(readFileSync(join(f.folder, "incoming.md"), "utf8"), "user prep");
  });
  test("a collided receipt restarts at a new filename after its source changes", () => {
    const f = archiveFixture();
    assert.throws(() => archive(f.home, f.retained, { ...f.request, beforePublish: () => { throw new Error("interrupted"); } }), /interrupted/);
    writeFileSync(join(f.folder, f.request.path), "foreign");
    appendFileSync(join(f.folder, "incoming.md"), "\nnewer text");
    const incoming = observe(f.home, f.retained, { token: f.request.token, path: "incoming.md", now: NOW });
    const receipt = archive(f.home, f.retained, { ...f.request, path: "Archive/meeting 1000.md", body: `${f.request.body}\nnewer text`, incoming });
    assert.ok(receipt.archive);
    assert.equal(readFileSync(join(f.folder, f.request.path), "utf8"), "foreign");
    assert.deepEqual(readdirSync(join(f.folder, "Archive")).filter(name => name.startsWith(".meeting-sync-")), []);
  });
  test("the CLI treats only boolean true as an explicit start", async () => {
    const f = fixture();
    finish(f.home, f.retained, { token: start(f.home, f.retained), outcome: "complete" });
    const result = await meetingCli(f.home, "start", { retained: f.retained, explicit: "false" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /not due/);
  });
  test("superseded attempt cannot recover a stage or remove an incoming note", () => {
    const f = archiveFixture();
    assert.throws(() => archive(f.home, f.retained, { ...f.request, beforePublish: () => { throw new Error("interrupted"); } }), /interrupted/);
    const token = start(f.home, f.retained, { now: NOW + LEASE_MS });
    assert.throws(() => archive(f.home, f.retained, f.request), /superseded/);
    archive(f.home, f.retained, { ...f.request, token });
    assert.throws(() => remove(f.home, f.retained, { ...f.request, covered: true }), /superseded/);
    assert.equal(readFileSync(join(f.folder, "incoming.md"), "utf8"), "user prep");
  });
  test("a removal interrupted after deletion settles on the next reconcile", () => {
    const f = archiveFixture();
    archive(f.home, f.retained, f.request);
    assert.throws(() => remove(f.home, f.retained, { ...f.request, covered: true, afterDelete: () => { throw new Error("interrupted"); } }), /interrupted/);
    assert.equal(existsSync(join(f.folder, "incoming.md")), false);
    assert.equal(reconcile(f.home, f.retained, f.request)?.removed, true);
    remove(f.home, f.retained, { ...f.request, covered: true });
    const g = archiveFixture();
    archive(g.home, g.retained, g.request);
    assert.throws(() => remove(g.home, g.retained, { ...g.request, covered: true, afterDelete: () => { throw new Error("interrupted"); } }), /interrupted/);
    writeFileSync(join(g.folder, "incoming.md"), "new prep");
    assert.equal(reconcile(g.home, g.retained, g.request)?.removed, false);
    assert.equal(readFileSync(join(g.folder, "incoming.md"), "utf8"), "new prep");
  });
  test("a completed removal preserves a new incoming file and missing observations refuse deletion", () => {
    const f = archiveFixture();
    archive(f.home, f.retained, f.request);
    remove(f.home, f.retained, { ...f.request, covered: true });
    writeFileSync(join(f.folder, "incoming.md"), "new user note");
    remove(f.home, f.retained, { ...f.request, covered: true });
    assert.equal(readFileSync(join(f.folder, "incoming.md"), "utf8"), "new user note");
    const g = archiveFixture();
    archive(g.home, g.retained, { ...g.request, template: null });
    assert.throws(() => remove(g.home, g.retained, { ...g.request, covered: true }), /incomplete/);
    assert.equal(readFileSync(join(g.folder, "incoming.md"), "utf8"), "user prep");
  });
  for (const revocation of ["stopped", "superseded"] as const) {
    for (const mutation of ["create", "archive", "remove"] as const) {
      test(`${revocation} wins the lock before ${mutation} and rejects all later mutations`, () => {
        const f = archiveFixture();
        if (mutation === "remove") archive(f.home, f.retained, f.request);
        const beforeLock = () => {
          if (revocation === "stopped") finish(f.home, f.retained, { token: f.request.token, outcome: "stopped", now: NOW });
          else start(f.home, f.retained, { now: NOW + LEASE_MS });
        };
        const options = { ...f.request, beforeLock };
        const act = () => mutation === "create" ? create(f.home, f.retained, { ...options, path: "prep.md" }) : mutation === "archive" ? archive(f.home, f.retained, options) : remove(f.home, f.retained, { ...options, covered: true });
        assert.throws(act, /stopped or superseded/);
        assert.equal(existsSync(join(f.folder, "prep.md")), false);
        assert.equal(existsSync(join(f.folder, f.request.path)), mutation === "remove");
        assert.equal(readFileSync(join(f.folder, "incoming.md"), "utf8"), "user prep");
        const before = status(f.home, f.retained, NOW + LEASE_MS);
        assert.throws(() => finish(f.home, f.retained, { token: f.request.token, outcome: "complete", now: NOW + LEASE_MS }), /stopped or superseded/);
        assert.deepEqual(status(f.home, f.retained, NOW + LEASE_MS), before);
        assert.throws(() => reconcile(f.home, f.retained, f.request), /stopped or superseded/);
      });
    }
  }
  test("publication winning before stop survives while late deletion and completion refuse after config deletion", () => {
    const f = archiveFixture();
    assert.throws(() => archive(f.home, f.retained, { ...f.request, afterPublish: () => { throw new Error("pause after publication"); } }), /pause after publication/);
    rmSync(f.config);
    finish(f.home, f.retained, { token: f.request.token, outcome: "stopped", now: NOW });
    const before = readFileSync(join(f.folder, f.request.path));
    assert.throws(() => remove(f.home, f.retained, { ...f.request, covered: true }), /stopped/);
    assert.throws(() => archive(f.home, f.retained, f.request), /stopped/);
    assert.throws(() => finish(f.home, f.retained, { token: f.request.token, outcome: "partial", now: NOW }), /stopped/);
    assert.deepEqual(readFileSync(join(f.folder, f.request.path)), before);
    assert.equal(readFileSync(join(f.folder, "incoming.md"), "utf8"), "user prep");
    assert.equal(status(f.home, f.retained, NOW).active, null);
  });
});

describe("serial", { concurrency: false }, () => {
  test("a meeting lock released while a live contender's claim holds its owner record beside another claim is removed in one call", t => {
    const f = fixture();
    const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
    const lock = join(store, "lock");
    const contender = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
    t.after(() => contender.kill("SIGKILL"));
    const token = start(f.home, f.retained, { now: NOW });
    let claimedAt = 0;
    create(f.home, f.retained, { token, path: "prep.md", body: "prep", now: NOW, beforePublish: () => {
      writeFileSync(join(lock, `claim-${contender.pid}-a.json`), JSON.stringify({ pid: contender.pid, at: new Date().toISOString(), token: "other" }));
      renameSync(join(lock, "owner.json"), join(lock, `claim-${contender.pid}-b.json`));
      claimedAt = performance.now();
    } });
    const elapsed = performance.now() - claimedAt;
    assert.ok(elapsed < 1000, `release took ${elapsed} ms`);
    assert.equal(readFileSync(join(f.folder, "prep.md"), "utf8"), "prep");
    assert.equal(existsSync(lock), false);
    assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
  });
  test("a meeting lock released while its owner record is gone and a claim holds another token stays in place with that claim", t => {
    const f = fixture();
    const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
    const lock = join(store, "lock");
    const contender = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
    t.after(() => contender.kill("SIGKILL"));
    const name = `claim-${contender.pid}-successor.json`;
    const other = JSON.stringify({ pid: contender.pid, at: new Date().toISOString(), token: "successor" });
    const token = start(f.home, f.retained, { now: NOW });
    create(f.home, f.retained, { token, path: "prep.md", body: "prep", now: NOW, beforePublish: () => {
      renameSync(join(lock, "owner.json"), join(store, "moved.json"));
      writeFileSync(join(lock, name), other);
    } });
    assert.equal(readFileSync(join(f.folder, "prep.md"), "utf8"), "prep");
    assert.deepEqual(readdirSync(lock), [name]);
    assert.equal(readFileSync(join(lock, name), "utf8"), other);
    rmSync(lock, { recursive: true, force: true });
  });
  test("a contender whose claim of an abandoned meeting lock vanishes before its read takes the lock once nothing replaced it", t => {
    const f = fixture();
    const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
    const lock = join(store, "lock");
    const token = start(f.home, f.retained, { now: NOW });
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
    let active: string | undefined;
    try {
      active = status(f.home, f.retained, NOW).active?.token;
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.equal(released, true);
    assert.equal(active, token);
    assert.equal(existsSync(lock), false);
    assert.ok(readdirSync(store).every(name => !name.startsWith("lock.")));
  });
  test("a contender whose claim of an abandoned meeting lock vanishes before its read leaves the lock that replaced it", t => {
    const f = fixture();
    const store = join(f.home, ".local/state/agents-kit/secretary/meeting-sync", f.retained.store);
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
      assert.throws(() => status(f.home, f.retained, NOW), new RegExp(`secretary records are busy: .* held by pid ${process.pid}`));
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.equal(released, true);
    assert.deepEqual(readdirSync(lock), ["owner.json"]);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), successor);
    rmSync(lock, { recursive: true, force: true });
  });
});
