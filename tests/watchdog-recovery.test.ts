import "./fixtures/compile-cache.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { emptyState } from "../scripts/heavy-run.ts";
import { nodeShim, refusedHelper } from "./fixtures/heavy-launch/node.ts";
import { deadPid, exec } from "./fixtures/process.ts";
import { fixture, installedWatchdog } from "./fixtures/watchdog/direct.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const spec = "tests/invocation-gate.test.ts";
const approved = ["--test", "--test-isolation=none", spec];
const clock = fileURLToPath(new URL("./fixtures/watchdog/recovery-clock.ts", import.meta.url));
const direct = fileURLToPath(new URL("../scripts/direct-run.ts", import.meta.url));
const launcher = ["--import", clock, direct];
const cleanup = /^\x60{3}sh\n(while read -r pid group start;[\s\S]*?)^\x60{3}$/m.exec(
  readFileSync(new URL("../references/scripts/direct-run.md", import.meta.url), "utf8"));

async function alive(pid: number) {
  const result = await exec("/bin/ps", ["-p", String(pid), "-o", "pgid=,lstart="], { env: { ...process.env, LC_ALL: "C", TZ: "UTC0" }, encoding: "utf8" });
  const match = result.status === 0 ? /^(\d+)\s+(.+)$/.exec(result.stdout.trim()) : null;
  return match ? { pid, group: Number(match[1]), start: match[2] } : null;
}

function copyInputs(directory: string) {
  for (const input of ["skills", "references/workflow/skill-conventions.md", spec]) {
    cpSync(join(root, input), join(directory, input), { recursive: true });
  }
  mkdirSync(join(directory, "skills/implement/agents"));
  writeFileSync(join(directory, "skills/implement/agents/openai.yaml"), "");
}

function checkout(t: TestContext, mode: string) {
  const home = fixture(t);
  const { file, options } = home;
  copyInputs(options.cwd);
  writeFileSync(file("mode"), mode);
  const env = { ...options.env, PATH: [dirname(process.execPath), process.env.PATH].join(delimiter) };
  function launch(identity = env, ids = mode === "double") {
    const args = mode === "default" ? ["--test", spec] : approved;
    const record = ids ? ["--run-id-file", file("ids")] : [];
    return exec("/bin/sh", ["-c", 'exec "$@" >out 2>err', "sh", process.execPath, ...launcher, ...record, "--", "node", ...args],
      { ...options, env: identity });
  }
  const read = (name: string) => readFileSync(file(name), "utf8");
  const trace = () => read("trace").trim().split("\n").map(line => JSON.parse(line));
  return { ...home, launch, trace, output: () => read("out"), errors: () => read("err") };
}

function checkRecovery(home: ReturnType<typeof checkout>, { elapsed = 900_000, status = 0 } = {}) {
  const [first, stop, exit, retry, end, ...extra] = home.trace();
  assert.equal(first.command, process.execPath);
  assert.deepEqual(first.args, approved);
  assert.equal(first.cwd, home.options.cwd);
  assert.deepEqual(stop, { stop: first.pid, signal: "SIGKILL", elapsed });
  assert.deepEqual(exit, { exit: first.pid, code: null, signal: "SIGKILL" });
  assert.notEqual(retry.pid, first.pid);
  assert.deepEqual(retry, { ...first, pid: retry.pid });
  const outcome = status === 143 ? { code: null, signal: "SIGTERM" } : { code: status, signal: null };
  assert.deepEqual(end, { exit: retry.pid, ...outcome });
  assert.deepEqual(extra, []);
  if (status === 0) assert.match(home.output(), /pass 4/);
  const report = /interrupted by SIGKILL \(137\).*\ndirect-run: retry status (\d+)/.exec(home.errors());
  assert.equal(report?.[1], String(status), home.errors());
}

describe("invocation gate recovery", { concurrency: 5 }, () => {
  for (const value of [undefined, "unexported", "", "--no-warnings", "coverage"]) {
    test(`managed invocation gate permits recovery only without Node options or V8 coverage (${JSON.stringify(value)})`, async t => {
      const home = checkout(t, "pass");
      const guide = readFileSync(new URL("../references/scripts/direct-run.md", import.meta.url), "utf8");
      const block = /^\x60{3}sh\n([\s\S]*?)^\x60{3}$/m.exec(guide);
      assert.ok(block);
      const setup = value === "unexported" ? "NODE_OPTIONS=--no-warnings\n" : "";
      const coverage = value === "coverage" ? home.file("coverage") : undefined;
      const options = setup || coverage ? undefined : value;
      const program = setup + block[1].replace('"$kit_root/', '--import "$clock" "$kit_root/');
      const env = {
        ...home.options.env, PATH: dirname(process.execPath) + delimiter + process.env.PATH,
        NODE_OPTIONS: options, NODE_V8_COVERAGE: coverage, kit_root: dirname(dirname(direct)), clock, scratch: home.options.cwd
      };
      const result = await exec("/bin/sh", ["-c", program], { ...home.options, env });
      const eligible = options === undefined && coverage === undefined;
      assert.equal(result.status, eligible ? 137 : 0, result.stderr + home.errors());
      if (eligible) checkRecovery(home);
      else {
        const [launch, ...events] = home.trace();
        if (coverage) {
          const reports = readdirSync(coverage);
          assert.equal(reports.length, 1);
          assert.equal(Number(reports[0].split("-")[1]), launch.pid);
        }
        assert.deepEqual(events, [{ exit: launch.pid, code: 0, signal: null }]);
      }
    });
  }

  test("queue status 125 with no receipt cannot launch a direct fallback", async t => {
    const { file, options } = fixture(t);
    const env = { ...options.env, PATH: nodeShim(options.cwd, refusedHelper(125)) };
    const launch = ["--label", "unit", "--receipt", file("missing"), "--managed-fallback", "--", "touch", "started"];
    const result = await exec("/bin/sh", [join(root, "scripts/heavy-launch.sh"), ...launch], { ...options, env });
    assert.deepEqual([result.status, result.stdout, result.stderr], [125, "", ""]);
    assert.equal(existsSync(file("started")), false);
  });

  for (const mode of ["default", "quiet", "changed", "cancel"]) {
    test(mode + " keeps the supplied Node arguments without watchdog intervention", async t => {
      const home = checkout(t, mode);
      const result = await home.launch(undefined, true);
      assert.equal(result.status, mode === "cancel" ? 143 : 0, home.errors());
      const [launch, ...events] = home.trace();
      assert.deepEqual(launch.args, mode === "default" ? ["--test", spec] : approved);
      assert.match(readFileSync(home.file("ids"), "utf8"), /^[a-f0-9-]{36}\n$/);
      if (mode === "default") assert.equal(existsSync(home.file("ids.groups")), false);
      else assert.match(readFileSync(home.file("ids.groups"), "utf8"), new RegExp(`^${launch.pid} ${launch.pid} \\S.*\\n$`));
      const outcome = mode === "cancel" ? { code: null, signal: "SIGTERM" } : { code: 0, signal: null };
      assert.deepEqual(events, [{ exit: launch.pid, ...outcome }]);
    });
  }

  const cancellations = {
    "cancel-stuck": ["cancellation SIGKILLs a worker group that survives SIGTERM only after the grace period", "SIGKILL"],
    "cancel-prompt": ["cancellation of a worker that dies on SIGTERM returns before the grace period ends", "SIGTERM"]
  } as const;
  for (const [mode, [name, signal]] of Object.entries(cancellations)) {
    test(name, { timeout: 30_000 }, async t => {
      let home: ReturnType<typeof checkout> | undefined;
      t.after(async () => {
        const [launch] = home && existsSync(home.file("trace")) ? home.trace() : [];
        if (launch && (await alive(launch.pid))?.group === launch.pid) process.kill(-launch.pid, "SIGKILL");
      });
      home = checkout(t, mode);
      const result = await home.launch();
      assert.equal(result.error, undefined);
      assert.equal(result.status, signal === "SIGKILL" ? 137 : 143, home.errors());
      const [launch, ...events] = home.trace();
      assert.deepEqual(launch.args, approved);
      assert.deepEqual(events, [{ exit: launch.pid, code: null, signal }]);
      assert.equal(await alive(launch.pid), null);
      const waited = statSync(home.file("ended")).mtimeMs - statSync(home.file("stuck")).mtimeMs;
      if (signal === "SIGKILL") assert.ok(waited >= 2_900, String(waited));
      else assert.ok(waited < 3_000, String(waited));
    });
  }

  test("rejects other recipes, ambient options and changes to package scope or spec inputs", async t => {
    const { file, options } = fixture(t);
    copyInputs(file("parent/kit"));
    writeFileSync(file("package.json"), '{"type":"module"}');
    const result = await exec(process.execPath, [join(dirname(clock), "inputs.ts")], options);
    assert.equal(result.status, 0, result.stderr);
  });

  test("Node executes the spec in the retained process only with explicit no-isolation", async t => {
    for (const args of [approved, ["--test", spec]]) {
      const { options, file, trace } = checkout(t, "quiet");
      const coverage = file("coverage");
      const result = await exec(process.execPath, [...launcher, "--", "node", ...args],
        { ...options, env: { ...options.env, NODE_V8_COVERAGE: coverage } });
      assert.equal(result.status, 0, result.stderr);
      const workers = readdirSync(coverage).filter(name => {
        const { result } = JSON.parse(readFileSync(join(coverage, name), "utf8"));
        return result.some(({ url }: { url: string }) => url.endsWith("/" + spec));
      });
      assert.equal(workers.length, 1);
      assert.equal(Number(workers[0].split("-")[1]) === trace()[0].pid, args === approved);
    }
  });

  test("confirmed worker exit permits one identical repeat and its pass leaves status 137", async t => {
    const home = checkout(t, "pass");
    assert.equal((await home.launch()).status, 137, home.errors());
    checkRecovery(home);
  });

  test("a legacy queue without a persisted store ID permits recovery", async t => {
    const home = checkout(t, "pass");
    const queue = home.file(".local/state/agents-kit/heavy-runs/state.json");
    mkdirSync(dirname(queue), { recursive: true });
    writeFileSync(queue, JSON.stringify({ ...emptyState(), storeId: undefined }));
    assert.equal((await home.launch()).status, 137, home.errors());
    checkRecovery(home);
  });

  test("progress one second before the deadline requires two new silent intervals", async t => {
    const home = checkout(t, "progress");
    assert.equal((await home.launch()).status, 137, home.errors());
    checkRecovery(home, { elapsed: 1_499_000 });
  });

  for (const mode of ["failing-retry", "cancel-retry"]) {
    test(mode + " reports the second outcome separately and leaves status 137", async t => {
      const home = checkout(t, mode);
      if (mode === "failing-retry") writeFileSync(home.file("skills/implement/agents/openai.yaml"), "allow_implicit_invocation: false");
      assert.equal((await home.launch()).status, 137, home.errors());
      checkRecovery(home, { status: mode === "cancel-retry" ? 143 : 1 });
    });
  }

  for (const mode of ["failed-stop", "exit-race"]) {
    test(mode + " preserves the original natural exit without starting another worker", async t => {
      const home = checkout(t, mode);
      assert.equal((await home.launch()).status, 0, home.errors());
      const [launch, stop, ...events] = home.trace();
      assert.equal(stop.stop, launch.pid);
      assert.deepEqual(events, [{ exit: launch.pid, code: 0, signal: null }]);
    });
  }

  for (const mode of ["changed-after", "env-after", "progress-after", "queue-after", "queue-missing", "queue-reset", "cancel-after", "lost", "group-survivor", "no-listing"]) {
    test(mode + " between confirmed exit and replay cannot start another worker", async t => {
      const home = checkout(t, mode);
      if (mode.startsWith("queue-")) {
        const queue = home.file(".local/state/agents-kit/heavy-runs/state.json");
        mkdirSync(dirname(queue), { recursive: true });
        writeFileSync(queue, JSON.stringify(emptyState()));
        utimesSync(queue, 1, 1);
      }
      const result = await home.launch();
      if (mode.startsWith("queue-")) assert.match(home.errors(), /watchdog queue observation unavailable/);
      if (mode === "lost") assert.equal(result.signal, "SIGKILL");
      else {
        assert.equal(result.status, 137, home.errors());
        assert.match(home.errors(), /Retry suppressed/);
      }
      const [first, stop, ...events] = home.trace();
      assert.equal(stop.stop, first.pid);
      assert.deepEqual(events, [{ exit: first.pid, code: null, signal: "SIGKILL" }]);
    });
  }

  test("an occupied worker group record only warns and leaves recovery, retry and status 137 unchanged", async t => {
    const home = checkout(t, "pass");
    writeFileSync(home.file("ids.groups"), "untouched");
    assert.equal((await home.launch(undefined, true)).status, 137, home.errors());
    checkRecovery(home);
    assert.equal(home.errors().match(/direct-run: worker group record unavailable/g)?.length, 2, home.errors());
    assert.equal(readFileSync(home.file("ids.groups"), "utf8"), "untouched");
    assert.match(readFileSync(home.file("ids"), "utf8"), /^[a-f0-9-]{36}\n[a-f0-9-]{36}\n$/);
  });

  test("an unreadable worker identity only warns and leaves the recipe launch and its status unchanged", async t => {
    const { file, options } = fixture(t);
    copyInputs(options.cwd);
    const preload = "--import=" + new URL("./fixtures/watchdog/direct.ts?no-identity", import.meta.url);
    const env = { ...options.env, PATH: dirname(process.execPath) + delimiter + process.env.PATH };
    const result = await exec(process.execPath, [preload, direct, "--run-id-file", file("ids"), "--", "node", ...approved], { ...options, env });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /pass 4/);
    assert.match(result.stderr, /direct-run: worker group record unavailable/);
    assert.equal(existsSync(file("ids.groups")), false);
    assert.match(readFileSync(file("ids"), "utf8"), /^[a-f0-9-]{36}\n$/);
  });

  test("documented cleanup skips exited processes, refuses non-leaders and altered groups, and reports a missing record", async t => {
    assert.ok(cleanup);
    const { file, options } = fixture(t);
    const group = spawn("/bin/sh", ["-c", "sleep 30 & echo $!; wait"], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
    const [line] = await once(group.stdout, "data");
    const leader = await alive(group.pid!);
    const member = await alive(Number(String(line).trim()));
    t.after(async () => { if ((await alive(group.pid!))?.start === leader?.start) process.kill(-group.pid!, "SIGKILL"); });
    assert.ok(leader && member && member.group === leader.pid);
    const dead = await deadPid();
    const run = (records?: string) => {
      const scratch = file(String(Math.random()).slice(2));
      mkdirSync(scratch);
      if (records !== undefined) writeFileSync(join(scratch, "ids.groups"), records);
      return exec("/bin/sh", ["-c", cleanup[1]], { ...options, env: { ...options.env, scratch } });
    };
    const missing = await run();
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /ids\.groups/);
    const mismatched = [`${member.pid} ${leader.pid} ${member.start}`, `${leader.pid} ${member.pid} ${leader.start}`];
    const refused = await run([`${dead} ${dead} ${leader.start}`, ...mismatched].join("\n") + "\n");
    assert.equal(refused.status, 0, refused.stderr);
    assert.equal(refused.stderr, `direct-run cleanup: process ${member.pid} no longer matches its record\ndirect-run cleanup: process ${leader.pid} no longer matches its record\n`);
    assert.deepEqual([await alive(leader.pid), await alive(member.pid)], [leader, member]);
    const removed = await run(`${dead} ${dead} ${leader.start}\n${leader.pid} ${leader.pid} ${leader.start}\n`);
    assert.equal(removed.status, 0, removed.stderr);
    assert.equal(removed.stderr, "");
    const gone = Date.now() + 5_000;
    while ((await alive(leader.pid) || await alive(member.pid)) && Date.now() < gone) await delay(20);
    assert.deepEqual([await alive(leader.pid), await alive(member.pid)], [null, null]);
  });

  test("documented cleanup kills the recorded worker group after a host group SIGKILL only while its identity matches", async t => {
    const { file, options } = checkout(t, "orphan");
    assert.ok(cleanup);
    const env = { ...options.env, PATH: dirname(process.execPath) + delimiter + process.env.PATH };
    const host = spawn("/bin/sh", ["-c", 'exec "$@" >out 2>err', "sh", process.execPath, ...launcher, "--run-id-file", file("ids"), "--", "node", ...approved],
      { cwd: options.cwd, env, detached: true, stdio: "ignore" });
    const exited = once(host, "exit");
    const record = () => existsSync(file("ids.groups")) ? readFileSync(file("ids.groups"), "utf8") : "";
    const deadline = Date.now() + 10_000;
    while (!record().endsWith("\n") && Date.now() < deadline) await delay(5);
    const fields = /^(\d+) (\d+) (.+)\n$/.exec(record());
    if (!fields) {
      await exec("pkill", ["-KILL", "-P", String(host.pid)]);
      process.kill(-host.pid!, "SIGKILL");
    }
    assert.ok(fields, record());
    const [pid, group, start] = [Number(fields[1]), Number(fields[2]), fields[3]];
    const worker = () => alive(pid);
    t.after(async () => { if ((await worker())?.start === start) process.kill(-group, "SIGKILL"); });
    process.kill(-host.pid!, "SIGKILL");
    assert.deepEqual(await exited, [null, "SIGKILL"]);
    assert.equal(group, pid);
    assert.notEqual(group, host.pid);
    assert.deepEqual(await worker(), { pid, group, start });
    mkdirSync(file("altered"));
    writeFileSync(file("altered/ids.groups"), `${pid} ${group} Thu Jan  1 00:00:00 1970\n`);
    const refused = await exec("/bin/sh", ["-c", cleanup[1]], { ...options, env: { ...env, scratch: file("altered") } });
    assert.equal(refused.status, 0, refused.stderr);
    assert.equal(refused.stderr, `direct-run cleanup: process ${pid} no longer matches its record\n`);
    assert.deepEqual(await worker(), { pid, group, start });
    const removed = await exec("/bin/sh", ["-c", cleanup[1]], { ...options, env: { ...env, scratch: options.cwd } });
    assert.equal(removed.status, 0, removed.stderr);
    assert.equal(removed.stderr, "");
    const gone = Date.now() + 5_000;
    while (await worker() && Date.now() < gone) await delay(20);
    assert.equal(await worker(), null);
  });

  for (const host of ["claude", "codex"] as const) {
    test(host + " receives the first five-minute warning and a distinct retry stall once each before exit", async t => {
      const home = checkout(t, "double");
      const { env, collect, end } = await installedWatchdog(host, home);
      const run = home.launch(env);
      let ended = false;
      run.then(() => { ended = true; });
      try {
        const ids = new Set<string>();
        const workers: string[] = [];
        for (const [attempt, interval] of [[1, 1], [2, 3]]) {
          const name = "stall-" + attempt;
          while (!existsSync(home.file(name)) && !ended) await delay(5);
          const events = home.read(name);
          assert.equal(events.length, 1);
          const [{ id, lastProgressAt, at }] = events;
          assert.equal(ids.add(id).size, attempt);
          assert.equal(readFileSync(home.file("ids"), "utf8"), [...ids].join("\n") + "\n");
          assert.equal(at - lastProgressAt, interval * 300_000);
          const { pid } = home.trace().filter(event => "args" in event)[attempt - 1];
          workers.push(`${pid} ${pid} ${(await alive(pid))?.start}`);
          assert.equal(readFileSync(home.file("ids.groups"), "utf8"), workers.join("\n") + "\n");
          assert.equal(statSync(home.file("ids.groups")).mode & 0o777, 0o600);
          if (attempt === 1) assert.equal(home.trace().length, 1);
          else assert.ok(home.errors().includes("Retry run " + id));
          const since = new Date(lastProgressAt).toISOString();
          await collect(`Watchdog: direct run ${id} silent since ${since} (interval ${interval}, activity inactive).\n`);
          await collect();
          writeFileSync(home.file("release-" + attempt), "");
        }
      } finally {
        for (const attempt of [1, 2]) writeFileSync(home.file("release-" + attempt), "");
        await run;
      }
      assert.equal((await run).status, 137, home.errors());
      checkRecovery(home);
      await collect();
      assert.equal((await end()).status, 0);
      assert.deepEqual(readdirSync(home.file(".local/state/agents-kit/watchdog")), []);
    });
  }
});
