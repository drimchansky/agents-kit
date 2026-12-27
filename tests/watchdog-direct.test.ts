import "./fixtures/compile-cache.ts";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { fixture, installedWatchdog } from "./fixtures/watchdog/direct.ts";
import { publishNotice } from "./fixtures/watchdog/notice.ts";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { delimiter, dirname, relative, resolve } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { nodeShim, refusedHelper } from "./fixtures/heavy-launch/node.ts";
import { exec, testAlive } from "./fixtures/process.ts";

const script = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const direct = script("../scripts/direct-run.ts");
const heavy = script("../scripts/heavy-run.ts");
const queueLauncher = readFileSync(script("../scripts/heavy-launch.sh"), "utf8");
const kitRoot = dirname(dirname(direct));
const heavyGuide = readFileSync(script("../references/workflow/heavy-runs.md"), "utf8");
const directGuide = readFileSync(script("../references/workflow/shell-waiting.md"), "utf8");
function recipe(guide: string, marker: string) {
  const block = [...guide.matchAll(/^\x60{3}sh\n([\s\S]*?)^\x60{3}$/gm)].find(match => match[1].includes(marker));
  assert.ok(block, marker);
  return block[1];
}

const queued = recipe(heavyGuide, 'scripts/heavy-launch.sh" --label "$run_label" --receipt "$receipt" -- "$@"');

function managedLaunch({ file, options }: ReturnType<typeof fixture>, route: "direct" | "fallback" | "queue", value?: string) {
  const env = {
    ...options.env, PATH: dirname(process.execPath) + delimiter + options.env.PATH,
    NODE_OPTIONS: value, kit_root: kitRoot, run_ids: file(route === "fallback" ? "receipt.run-ids" : "run-ids"), run_label: "unit",
    progress_log: file("log"), receipt: file("receipt")
  };
  if (route === "queue") return { env, program: queued };
  if (route === "direct") return { env, program: recipe(directGuide, "scripts/direct-run.ts") };
  writeFileSync(file("refusal"), JSON.stringify({
    id: "01234567-89ab-cdef-0123-456789abcdef", complete: true, launch: "not-started",
    reason: "refused", code: null, signal: null, cancellation: null
  }));
  env.PATH = nodeShim(options.cwd, refusedHelper(125, 'cp "$HOME/refusal" "$2"'));
  return { env, program: recipe(heavyGuide, "--managed-fallback") };
}

const clock = "--import=" + new URL("./fixtures/watchdog/direct-clock.ts", import.meta.url);
const heldGate = `const fs=require("node:fs");fs.writeFileSync(process.argv[1],"");const t=setInterval(()=>{if(fs.existsSync(process.argv[2])||!${testAlive})clearInterval(t)},5)`;
const gate = heldGate + ";setTimeout(()=>clearInterval(t),15000).unref()";

async function wait(path: string) {
  const deadline = Date.now() + 10_000;
  while (!existsSync(path) && Date.now() < deadline) await delay(5);
  assert.ok(existsSync(path), path);
}

describe("direct checks", { concurrency: 3 }, () => {
  for (const fallback of [false, true]) {
    const route = fallback ? "managed fallback" : "managed direct check";
    const preload = '--require "./preload.cjs"';
    for (const [shell, command, status, stdout] of [
      ["/bin/sh", ["/bin/echo", "plain"], 0, "plain\n"],
      ["/bin/bash", ["node", "worker.cjs"], 7, "preload worker.cjs\ninput"],
      [existsSync("/bin/zsh") ? "/bin/zsh" : "/bin/sh", ["/bin/sh", "-c", 'printf "%s" "$NODE_OPTIONS"'], 0, preload]
    ] as const) {
      test(`${route} isolates the launcher and preserves ${command[0]} output`, async t => {
        const home = fixture(t);
        const { file, options } = home;
        writeFileSync(file("preload.cjs"), 'process.stdout.write("preload " + require("node:path").basename(process.argv[1]) + "\\n")');
        writeFileSync(file("worker.cjs"), 'process.stdin.pipe(process.stdout);process.exitCode=7');
        const { program, env } = managedLaunch(home, fallback ? "fallback" : "direct", preload);
        const result = await exec(shell, ["-c", program, "sh", ...command], { ...options, env, input: "input" });
        assert.deepEqual([result.status, result.stdout, result.stderr], [status, stdout, fallback ? "heavy-run queue unavailable: refused\n" : ""]);
        assert.match(readFileSync(env.run_ids, "utf8"), /^[a-f0-9-]{36}\n$/);
      });
    }
  }

  test("the queue guide applies a worker-only preload once and records the worker's exit", async t => {
    const home = fixture(t);
    const { file, options, read } = home;
    writeFileSync(file("private.cjs"), [
      'if (!process.argv[1].endsWith("/worker.cjs")) throw new Error("expected worker");',
      'require("node:fs").writeFileSync("applied", process.env.NODE_OPTIONS, { flag: "wx" });'
    ].join("\n"));
    writeFileSync(file("worker.cjs"), 'process.stdin.pipe(process.stdout);process.exitCode=7');
    const { env, program } = managedLaunch(home, "queue", '--require "./private.cjs"');
    const phases = program + 'rc=$?\necho next > phase\nexit "$rc"';
    const result = await exec("/bin/sh", ["-c", phases, "sh", "node", "worker.cjs"], { ...options, env, input: "input" });
    assert.equal(readFileSync(file("phase"), "utf8"), "next\n");
    assert.deepEqual([result.status, result.stdout, result.stderr], [7, "input", ""]);
    assert.equal(readFileSync(file("applied"), "utf8"), env.NODE_OPTIONS);
    const receipt = read("receipt");
    const queue = read(".local/state/agents-kit/heavy-runs/state.json");
    assert.deepEqual([receipt.complete, receipt.launch, receipt.code, queue.terminal[0].id], [true, "started", 7, receipt.id]);
    assert.doesNotMatch(JSON.stringify({ receipt, queue }), /private\.cjs/);
  });

  test("the guide and the queue launcher name every local module each launcher loads", () => {
    const loads = (entry: string, seen = new Set<string>()) => {
      for (const [, spec] of readFileSync(resolve(kitRoot, entry), "utf8").matchAll(/^import (?:(?!type )[^;"]*? from )?"(\.\.?\/[^"]+)";/gm)) {
        const path = relative(kitRoot, resolve(kitRoot, dirname(entry), spec));
        if (!seen.has(path)) loads(path, seen.add(path));
      }
      return seen;
    };
    const guideList = /verify `scripts\/direct-run\.ts` and each kit module it loads, [^.]+\. It loads (.+?)\. /.exec(heavyGuide);
    assert.ok(guideList);
    const named = [...guideList[1].matchAll(/`([^`]+)`/g)].map(match => match[1]);
    assert.deepEqual(named.sort(), [...loads("scripts/direct-run.ts")].sort());
    const checked = [...queueLauncher.matchAll(/^ *if (?:! )?heavy_launch_present (.+); then$/gm)].map(match => match[1].split(" ").sort());
    const files = (entry: string) => [entry, ...loads(entry)].sort();
    assert.deepEqual(checked, [files("scripts/heavy-run.ts"), files("scripts/direct-run.ts")]);
  });

  test("launcher preflight ignores ambient preloads", async t => {
    const { file, options } = fixture(t);
    writeFileSync(file("probe.cjs"), 'process.stdout.write("preloaded")');
    const probe = /\x60([^\x60\n]*node -p process\.features\.typescript)\x60/.exec(heavyGuide);
    assert.ok(probe);
    const env = { ...options.env, NODE_OPTIONS: "--require=./probe.cjs", NODE_V8_COVERAGE: file("coverage") };
    const result = await exec("/bin/sh", ["-c", probe[1]], { ...options, env });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^(strip|transform)\n$/);
    assert.ok(!existsSync(env.NODE_V8_COVERAGE));
  });

  for (const route of ["direct", "fallback", "queue"] as const) {
    test(`managed ${route} keeps V8 coverage exclusive to the worker`, async t => {
      const home = fixture(t);
      const { env, program } = managedLaunch(home, route, "--no-warnings");
      const coverage = home.file("worker coverage");
      const command = ["/bin/sh", "-c", 'printf "%s" "$NODE_V8_COVERAGE"'];
      const result = await exec("/bin/sh", ["-c", program, "sh", ...command],
        { ...home.options, env: { ...env, NODE_V8_COVERAGE: coverage } });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, coverage);
      assert.ok(!existsSync(coverage));
    });

    for (const value of [undefined, "unexported", "", "--no-warnings\n\n"]) {
      test(`managed ${route} preserves NODE_OPTIONS ${JSON.stringify(value)}`, async t => {
        const home = fixture(t);
        const setup = value === "unexported" ? "NODE_OPTIONS=--no-warnings\n" : "";
        const exported = setup ? undefined : value;
        const { env, program } = managedLaunch(home, route, exported);
        const command = ["/bin/sh", "-c", 'printf "%s" "${NODE_OPTIONS-absent}"'];
        const result = await exec("/bin/sh", ["-c", setup + program, "sh", ...command], { ...home.options, env });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout, exported ?? "absent");
      });
    }
  }

  test("a truncated options stream stops the launch without printing its contents", async t => {
    const { file, options } = fixture(t);
    writeFileSync(file("options"), "=private");
    writeFileSync(file("coverage"), "\n");
    const result = await exec("/bin/sh", ["-c", 'exec "$@" 3<options 4<coverage', "sh", process.execPath, direct,
      "--worker-node-env", "--", "touch", "marker"], options);
    assert.deepEqual([result.status, result.stdout, result.stderr], [2, "", "direct-run: worker options unavailable\n"]);
    assert.equal(existsSync(file("marker")), false);
  });

  test("a queued launch without option descriptors stops before the queue", async t => {
    const { file, options } = fixture(t);
    const result = await exec("/bin/sh", ["-c", 'exec "$@" 3<&- 4<&-', "sh", process.execPath, heavy, "run",
      "--worker-node-env", "--label", "x", "--receipt", file("receipt.json"), "--", "touch", "marker"], options);
    assert.deepEqual([result.status, result.stdout, result.stderr], [125, "", "Error: worker options unavailable\n"]);
    assert.equal(existsSync(file("marker")), false);
    assert.equal(existsSync(file("receipt.json")), false);
  });

  test("a named spec runs in the original environment without joining the queue", async t => {
    const { file, options } = fixture(t);
    writeFileSync(file("single.test.js"), 'require("node:fs").writeFileSync("ran",process.env.HOME)');
    const result = await exec(process.execPath, [direct, "--", process.execPath, "--test", "single.test.js"], options);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(readFileSync(file("ran"), "utf8"), options.cwd);
    assert.equal(existsSync(file(".local/state/agents-kit/heavy-runs")), false);
  });

  test("preserves argument boundaries, cwd, environment, all three streams and status 125", async t => {
    const { options, file } = fixture(t);
    const ids = file("run-ids");
    const args = ["a b", "", "a; $HOME", "--log", "--run-id-file"];
    const command = 'console.log(JSON.stringify([process.cwd(),process.env,process.argv.slice(1)]));process.stdin.pipe(process.stderr);process.exitCode=125';
    const invocation = ["-e", command, "--", ...args];
    const plain = await exec(process.execPath, invocation, options);
    const launch = [direct, "--run-id-file", ids, "--log", file("progress"), "--", process.execPath, ...invocation];
    const result = await exec(process.execPath, launch, { ...options, input: "input" });
    assert.equal(result.status, 125);
    assert.equal(result.stderr, "input");
    const [cwd, env, argv] = JSON.parse(result.stdout);
    assert.equal(cwd, options.cwd);
    assert.deepEqual(argv, args);
    assert.deepEqual(env, JSON.parse(plain.stdout)[1]);
    const stat = statSync(ids);
    assert.equal(stat.mode & 0o777, 0o600);
    assert.equal(stat.uid, process.getuid?.());
    assert.match(readFileSync(ids, "utf8"), /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\n$/);
  });

  test("refuses an occupied run ID path without overwriting it or launching the check", async t => {
    const { options, file } = fixture(t);
    const ids = file("existing");
    writeFileSync(ids, "untouched");
    const result = await exec(process.execPath, [direct, "--run-id-file", ids, "--", "touch", "marker"], options);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /run ID file unavailable/);
    assert.equal(readFileSync(ids, "utf8"), "untouched");
    assert.equal(existsSync(file("marker")), false);
  });

  test("refuses to record a run ID in a shared directory", async t => {
    const { options, file } = fixture(t);
    mkdirSync(file("shared"));
    chmodSync(file("shared"), 0o755);
    const ids = file("shared/ids");
    const result = await exec(process.execPath, [direct, "--run-id-file", ids, "--", "touch", "marker"], options);
    assert.equal(result.status, 2);
    assert.equal(existsSync(ids), false);
    assert.equal(existsSync(file("marker")), false);
  });

  test("ordinary checks retain access to the host's controlling terminal", async t => {
    const { file, options } = fixture(t);
    writeFileSync(file("probe.cjs"), 'require("node:fs").writeFileSync("/dev/tty","connected")');
    const command = 'exec "$NODE" "$DIRECT" -- "$NODE" probe.cjs';
    const args = process.platform === "darwin"
      ? ["-q", "/dev/null", "/bin/sh", "-c", command]
      : ["-qe", "-c", command, "/dev/null"];
    const env = { ...options.env, SHELL: "/bin/sh", NODE: process.execPath, DIRECT: direct };
    const result = await exec("script", args, { ...options, env, killSignal: "SIGKILL" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /connected/);
  });

  test("ignores unsupported requests, forwards the controller signal and reports the child's signal", async t => {
    const { options } = fixture(t);
    const command = 'process.on("SIGTERM",()=>process.kill(process.pid,"SIGUSR2"));process.stdout.write("ready");setTimeout(()=>{},15000)';
    const launcher = spawn(process.execPath, [direct, "--", process.execPath, "-e", command],
      { ...options, stdio: ["pipe", "pipe", "pipe", "ipc"], killSignal: "SIGKILL" });
    const closed = once(launcher, "close");
    await once(launcher.stdout, "data");
    launcher.send("SIGKILL");
    launcher.send("SIGTERM");
    assert.deepEqual(await closed, [128 + constants.signals.SIGUSR2, null]);
  });

  for (const inspect of [true, false]) {
    test(`repeated cancellation stops a resistant child after one grace period ${inspect ? "with" : "without"} ps`, async t => {
      const { options, file } = fixture(t);
      const preload = inspect ? [] : ["--import=" + new URL("./fixtures/watchdog/direct.ts?no-identity", import.meta.url)];
      const command = 'process.on("SIGTERM",()=>process.stdout.write("term"));require("node:fs").writeFileSync("ready",String(process.pid));setTimeout(()=>{},15000)';
      const launcher = spawn(process.execPath, [...preload, direct, "--", process.execPath, "-e", command],
        { ...options, stdio: ["pipe", "pipe", "pipe", "ipc"], killSignal: "SIGKILL" });
      const closed = once(launcher, "close");
      let output = "";
      launcher.stdout.on("data", chunk => output += chunk);
      await wait(file("ready"));
      const start = performance.now();
      launcher.send("SIGTERM");
      await Promise.race([once(launcher.stdout, "data"), closed]);
      assert.equal(output, "term");
      const child = Number(readFileSync(file("ready"), "utf8"));
      const running = () => { try { return process.kill(child, 0); } catch { return false; } };
      await delay(2000);
      const repeat = performance.now();
      assert.ok(launcher.send("SIGTERM"));
      while (running()) await delay(5);
      const stopped = performance.now();
      assert.ok(stopped - start >= 3000);
      assert.ok(stopped - repeat < 3000);
      assert.deepEqual(await closed, [137, null]);
      assert.equal(output, "term");
    });
  }

  test("SIGTERM to the launcher PID alone skips the ordinary child's trap and stops it with SIGKILL after grace", async t => {
    const { file, options } = fixture(t);
    const command = 'const fs=require("node:fs");process.on("SIGTERM",()=>fs.writeFileSync("trapped",""));fs.writeFileSync("ready","");setTimeout(()=>{},15000)';
    const launcher = spawn(process.execPath, [direct, "--", process.execPath, "-e", command], { ...options, killSignal: "SIGKILL" });
    const closed = once(launcher, "close");
    await wait(file("ready"));
    const start = performance.now();
    assert.ok(launcher.kill("SIGTERM"));
    assert.deepEqual(await closed, [137, null]);
    assert.ok(performance.now() - start >= 3000);
    assert.equal(existsSync(file("trapped")), false);
  });

  test("IPC cancellation reaches the grandchild when PATH omits ps", async t => {
    await cancelTree(t, false, { minimalPath: true });
  });

  test("IPC cancellation reaches the grandchild when each process listing takes over a second", async t => {
    await cancelTree(t, false, { preload: "slow-ps" });
  });

  for (const resistant of [false, true]) {
    const outcome = resistant ? "stops a resistant descendant after grace" : "waits for descendant cleanup";
    test(`launcher-only cancellation ${outcome} and preserves the leader's signal`, async t => {
      await cancelTree(t, resistant);
    });
    test(`group SIGTERM ${outcome} and preserves the exited leader's signal`, async t => {
      await cancelTree(t, resistant, { group: true });
    });
  }

  for (const replaceShell of [true, false]) {
    const role = replaceShell ? "child" : "descendant";
    test(`cancellation waits for a queued ${role}'s receipt after its worker resists SIGTERM`, async t => {
      const home = fixture(t);
      writeFileSync(home.file("check.sh"), replaceShell ? 'exec "$@"' : '"$@" & wait');
      await cancelQueued(home, ["/bin/sh", "check.sh"], replaceShell ? 137 : 143);
    });
  }

  test("cancellation waits for the receipt of a queue caller it launched itself", async t => {
    await cancelQueued(fixture(t), [], 137, [process.execPath, heavy, "run"]);
  });

  test("escalation spares the queue caller but stops a resistant leader and its late cleanup", async t => {
    const home = fixture(t);
    await cancelQueued(home, [process.execPath, script("./fixtures/watchdog/direct.ts"), "mixed"], 137);
    assert.equal(readFileSync(home.file("trace"), "utf8"), "cleanup");
  });

  test("IPC cancellation reaches a queue caller started during cleanup", async t => {
    const { file, options, read } = fixture(t);
    const leader = [
      'process.once("SIGTERM", () => require("node:child_process").spawn(process.execPath, process.argv.slice(1), { stdio: "inherit" }))',
      'require("node:fs").writeFileSync("ready", "")',
      'setTimeout(() => process.exit(1), 15000)'
    ].join("\n");
    const worker = 'setTimeout(() => require("node:fs").writeFileSync("survived", ""), 4000)';
    const launcher = spawn(process.execPath, [direct, "--", process.execPath, "-e", leader, heavy,
      "run", "--label", "cleanup", "--receipt", file("receipt"), "--", process.execPath, "-e", worker],
      { ...options, stdio: ["pipe", "pipe", "pipe", "ipc"], killSignal: "SIGKILL" });
    const closed = once(launcher, "close");
    await wait(file("ready"));
    launcher.send("SIGTERM");
    assert.deepEqual(await closed, [137, null]);
    const receipt = read("receipt");
    assert.deepEqual([receipt.complete, receipt.cancellation], [true, "SIGTERM"]);
    assert.ok(!existsSync(file("survived")));
  });

  async function cancelQueued({ file, options, read }: ReturnType<typeof fixture>, wrapper: string[], status: number, queue = ["/bin/sh", script("../scripts/heavy-launch.sh")]) {
    const worker = 'process.on("SIGTERM",()=>{});require("node:fs").writeFileSync("ready","");setTimeout(()=>{},15000)';
    const env = { ...options.env, PATH: dirname(process.execPath) + delimiter + options.env.PATH };
    const launcher = spawn(process.execPath, [direct, "--", ...wrapper, ...queue,
      "--label", "nested", "--receipt", file("receipt"), "--", process.execPath, "-e", worker],
      { ...options, env, stdio: ["pipe", "pipe", "pipe", "ipc"], killSignal: "SIGKILL" });
    const exited = once(launcher, "exit");
    const closed = once(launcher, "close");
    await wait(file("ready"));
    launcher.send("SIGTERM");
    assert.deepEqual(await exited, [status, null]);
    const { complete, launch, code, signal, cancellation } = read("receipt");
    assert.deepEqual([complete, launch, code, signal, cancellation], [true, "started", null, "SIGKILL", "SIGTERM"]);
    await closed;
  }

  test("group SIGTERM queued on leader exit waits for descendant cleanup", async t => {
    await cancelTree(t, false, { group: true, leaderFirst: true });
  });

  test("controller SIGTERM after leader exit reaches the retained descendant once and waits for cleanup", async t => {
    await cancelTree(t, false, { leaderFirst: true });
  });

  test("after leader exit a resistant descendant gets full grace despite a second controller signal", async t => {
    await cancelTree(t, true, { leaderFirst: true });
  });

  async function cancelTree(t: TestContext, resistant: boolean, { group = false, leaderFirst = false, minimalPath = false, preload = group || leaderFirst ? "observe" : "" } = {}) {
    const { file, options } = fixture(t);
    const observe = preload === "observe";
    if (leaderFirst) writeFileSync(file("leader-first"), "");
    const worker = [
      'process.on("SIGHUP", () => fs.appendFileSync("cancelled", "hup"))',
      'process.on("SIGTERM", () => {',
      '  fs.appendFileSync("cancelled", "term")',
      resistant ? '' : '  setTimeout(() => clearInterval(t), 250)',
      '})',
      'process.once("exit", () => fs.writeFileSync("cleaned", ""))',
      observe ? gate + ';fs.writeFileSync("worker",String(process.pid))' : gate
    ].join("\n");
    const command = 'require("node:child_process").spawn(process.execPath, ["-e", process.argv[1], "ready", "release"], {stdio:"inherit"})';
    const imports = preload ? ["--import=" + new URL("./fixtures/watchdog/direct.ts?" + preload, import.meta.url)] : [];
    const launcher = spawn(process.execPath, [...imports, direct, "--", process.execPath, "-e", command, worker],
      { ...options, env: minimalPath ? { ...options.env, PATH: options.cwd } : options.env,
        detached: true, stdio: group ? "pipe" : ["pipe", "pipe", "pipe", "ipc"], killSignal: "SIGKILL" });
    const exited = once(launcher, "exit");
    const closed = once(launcher, "close");
    try {
      await wait(file(observe ? "observed" : "ready"));
      let start = performance.now();
      if (leaderFirst) {
        launcher.kill("SIGUSR2");
        if (!group) {
          const [event] = await Promise.race([once(launcher, "message"), exited]);
          assert.equal(event, "exited");
          start = performance.now();
          launcher.send("SIGTERM");
          if (resistant) {
            await wait(file("cancelled"));
            launcher.send("SIGHUP");
          }
        }
      } else if (group) {
        assert.ok(launcher.pid);
        process.kill(-launcher.pid, "SIGTERM");
      } else launcher.send("SIGTERM");
      assert.deepEqual(await exited, [143, null]);
      const received = readFileSync(file("cancelled"), "utf8");
      assert.equal(received, "term");
      if (resistant) assert.ok(performance.now() - start >= 3000);
      else assert.ok(existsSync(file("cleaned")));
    } finally {
      writeFileSync(file("release"), "");
      await closed;
    }
    if (resistant) assert.ok(!existsSync(file("cleaned")));
  }

  for (const signal of ["SIGINT", "SIGHUP", "SIGTERM"] as const) {
    test(`one group ${signal} lets both leader and descendant finish cleanup`, async t => {
      const { file, options } = fixture(t);
      const worker = script("./fixtures/watchdog/direct.ts");
      const observer = "--import=" + new URL("./fixtures/watchdog/direct.ts?observe", import.meta.url);
      const launcher = spawn(process.execPath, [observer, direct, "--", process.execPath, worker, "group-leader", signal],
        { ...options, detached: true, killSignal: "SIGKILL" });
      const exited = once(launcher, "exit");
      const closed = once(launcher, "close");
      await wait(file("observed"));
      assert.ok(launcher.pid);
      process.kill(-launcher.pid, signal);
      assert.deepEqual(await exited, [0, null]);
      for (const role of ["group-leader", "group-worker"]) assert.equal(readFileSync(file(role), "utf8"), signal + " cleaned");
      await closed;
    });

    test(`launcher-only ${signal} waits for nested cleanup and spares a sibling in the host group`, async t => {
      const { file, options } = fixture(t);
      const host = script("./fixtures/watchdog/direct.ts");
      const group = spawn(process.execPath, [host, "host", signal, direct], { ...options, detached: true, killSignal: "SIGKILL" });
      let output = "";
      let errors = "";
      group.stdout.on("data", chunk => output += chunk);
      group.stderr.on("data", chunk => errors += chunk);
      assert.deepEqual(await once(group, "close"), [signal === "SIGINT" ? 130 : 37, null], errors);
      assert.equal(output, "responsive");
      const trace = readFileSync(file("trace"), "utf8");
      if (signal === "SIGTERM") assert.equal(trace, "start cleanup finish exit");
      else assert.match(trace, /^start (worker leaf|leaf worker) exit$/);
    });
  }

  test("a hard stop of the host group prevents further worker writes", async t => {
    const { file, options } = fixture(t);
    const command = gate + ';process.on("exit",()=>fs.writeFileSync("late",""))';
    const launcher = spawn(process.execPath, [direct, "--", process.execPath, "-e", command, "ready", "release"],
      { ...options, detached: true });
    const closed = once(launcher, "close");
    try {
      await wait(file("ready"));
      assert.ok(launcher.pid);
      process.kill(-launcher.pid, "SIGKILL");
      assert.deepEqual(await once(launcher, "exit"), [null, "SIGKILL"]);
    } finally {
      writeFileSync(file("release"), "");
      await closed;
    }
    assert.equal(existsSync(file("late")), false);
  });

  test("another direct check's queued work in the same group does not hide silence", async t => {
    const { file, read, options } = fixture(t);
    const quiet = exec(process.execPath, [direct, "--", process.execPath, "-e", gate, "ready", "done"],
      { ...options, env: { ...options.env, NODE_OPTIONS: clock } });
    const checks = [quiet];
    try {
      await wait(file("ready"));
      checks.push(exec(process.execPath, [direct, "--", process.execPath, heavy, "run", "--label", "peer",
        "--receipt", file("receipt"), "--", process.execPath, "-e", gate, "waiting", "done"], options));
      await wait(file("release"));
      const notices = read("release");
      assert.equal(notices.length, 1);
      assert.equal(notices[0].phase, "direct");
    } finally {
      writeFileSync(file("done"), "");
      const results = await Promise.all(checks);
      for (const result of results) assert.equal(result.status, 0, result.stderr);
    }
  });

  test("missing launcher tooling fails before the check can start", async t => {
    const { file, options } = fixture(t);
    writeFileSync(file("direct-run.ts"), readFileSync(direct));
    const result = await exec(process.execPath, [file("direct-run.ts"), "--", "touch", "marker"], options);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /ERR_MODULE_NOT_FOUND/);
    assert.equal(existsSync(file("marker")), false);
  });

  test("refuses relative progress logs before starting and reports a missing executable", async t => {
    const { file, options } = fixture(t);
    const refused = await exec(process.execPath, [direct, "--log", "bad", "--", "touch", "marker"], options);
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /usage:/);
    assert.equal(existsSync(file("marker")), false);
    const missing = await exec(process.execPath, [direct, "--", file("missing")], options);
    assert.equal(missing.status, 127);
    assert.match(missing.stderr, /ENOENT/);
  });

  test("malformed queue state refuses admission but the direct fallback still reports silence", async t => {
    const { file, options, read } = fixture(t);
    mkdirSync(file(".local/state/agents-kit/heavy-runs"), { recursive: true });
    writeFileSync(file(".local/state/agents-kit/heavy-runs/state.json"), "{");
    const command = [process.execPath, "-e", gate + ';process.stdout.write("once");process.exitCode=7', "waiting", "release"];
    const refused = await exec(process.execPath, [heavy, "run", "--label", "fallback", "--receipt", file("receipt"), "--", ...command], options);
    assert.equal(refused.status, 125);
    const { complete, launch, cancellation } = read("receipt");
    assert.deepEqual([complete, launch, cancellation], [true, "not-started", null]);
    const result = await exec(process.execPath, [clock, direct, "--", ...command], options);
    assert.equal(result.status, 7);
    assert.equal(result.stdout, "once");
    assert.equal(result.stderr, "watchdog queue observation unavailable\n");
    const notices = read("release");
    assert.equal(notices.length, 1);
    assert.equal(notices[0].phase, "direct");
    assert.equal(notices[0].interval, 1);
  });

  test("nested queue activity requires the recorded caller identity, starts the next check's delay after a slow one and reports an emptied list once at most", async t => {
    const { options } = fixture(t);
    const result = await exec(process.execPath, [script("./fixtures/watchdog/nested-queue.ts")], options);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      otherStart: [false, false, false], otherGroup: [false, false, false], recorded: [true, true, true],
      slowCheck: [true, true, true, 1], exited: [false, false, false], terminal: [true, false, false]
    });
  });

  test("loss of the notice store warns once while the original command exits once", async t => {
    const { file, options } = fixture(t);
    mkdirSync(file(".local/state/agents-kit"), { recursive: true });
    writeFileSync(file(".local/state/agents-kit/watchdog"), "");
    const result = await exec(process.execPath, [direct, "--", "/bin/sh", "-c", "echo once; exit 7"], {
      ...options, env: { ...options.env, NODE_OPTIONS: clock, LOSS: "yes" }
    });
    assert.equal(result.status, 7);
    assert.equal(result.stdout, "once\n");
    assert.equal(result.stderr, "watchdog observation unavailable\n");
  });

  for (const host of ["claude", "codex"] as const) {
    test(`installed ${host} hooks deliver a quiet script's inner and later E2E stalls once each, excluding admission`, { timeout: 120_000 }, async t => {
      await replay(t, host);
    });
  }

  test("the guide's backup command reports an uncollected notice from an installed home", async t => {
    const home = fixture(t);
    const { env, signal, collect, end } = await installedWatchdog("claude", home);
    const program = recipe(directGuide, "claude-watchdog.mts");
    const backup = async () => {
      const { status, stdout, stderr } = await exec("/bin/sh", ["-c", program], {
        ...home.options, env: { ...env, NODE_OPTIONS: "--require=./absent.cjs", NODE_V8_COVERAGE: home.file("coverage") }
      });
      return [status, stdout, stderr];
    };
    const notice = publishNotice(signal, "queued", 61_000);
    assert.deepEqual(await backup(), [0, notice, ""]);
    assert.ok(!existsSync(home.file("coverage")));
    await collect();
    await end();
    assert.deepEqual(await backup(), [1, "", "watchdog delivery unavailable\n"]);
  });

  function detached(args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }) {
    const child = spawn(process.execPath, args, { cwd: options.cwd, env: options.env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", chunk => out.push(chunk));
    child.stderr.on("data", chunk => err.push(chunk));
    const done = new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", status => resolve({ status, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() }));
    });
    return { child, done };
  }

  async function replay(t: TestContext, host: "claude" | "codex") {
    const launches: ReturnType<typeof detached>[] = [];
    const gates: string[] = [];
    t.after(async () => {
      const signal = (child: ChildProcess, name: NodeJS.Signals) => {
        try { process.kill(-child.pid!, name); }
        catch (error) { if (!["ESRCH", "EPERM"].includes((error as NodeJS.ErrnoException).code!)) throw error; }
      };
      const running = launches.filter(({ child }) => child.exitCode === null && child.signalCode === null);
      for (const { child } of running) signal(child, "SIGTERM");
      for (const gate of gates) writeFileSync(gate, "");
      const escalation = setTimeout(() => {
        for (const { child } of running) {
          signal(child, "SIGKILL");
          child.stdout?.destroy();
          child.stderr?.destroy();
        }
      }, 20_000);
      try { await Promise.all(launches.map(launch => launch.done)); }
      finally { clearTimeout(escalation); }
    });
    const home = fixture(t);
    const { file, read } = home;
    const { timeout, ...options } = home.options;
    gates.push(...["release", "next", "done"].map(file));
    const wait = async (path: string) => { while (!existsSync(path)) await delay(5, undefined, { signal: t.signal }); };
    const { env, collect, end } = await installedWatchdog(host, { ...home, options: { ...options, signal: t.signal } });
    const blocker = detached([heavy, "run", "--label", "blocker", "--receipt", file("first"), "--",
      process.execPath, "-e", heldGate, "ready", "release"], options);
    launches.push(blocker);
    try {
      await wait(file("ready"));
      writeFileSync(file("check.sh"), [
        'echo unit >> phases',
        'kit_root=$2; run_label=unit; receipt=$3; gate=$5',
        'set -- "$1" "$4" nested',
        queued.trimEnd() + " > inner.log 2>&1",
        'status=$?',
        'echo e2e >> phases',
        'echo running > e2e.log',
        '"$1" -e "$gate" e2e done',
        'exit "$status"'
      ].join("\n"));
      const launcher = detached([direct, "--log", file("e2e.log"), "--", "/bin/sh", "check.sh",
        process.execPath, kitRoot, file("receipt"), script("./fixtures/watchdog/worker.ts"), heldGate],
        { ...options, env: { ...env, PATH: nodeShim(options.cwd, `*"/heavy-run.ts run") export NODE_OPTIONS="$clock" ;;`), clock, NODE_OPTIONS: clock, WATCHDOG_TEST_PID: String(process.pid) } });
      launches.push(launcher);
      const running = launcher.done;
      try {
        await wait(file("release"));
        await wait(file("599000"));
        for (const [phase, release] of [["queued", "next"], ["direct", "done"]]) {
          await wait(file(phase));
          assert.equal(readFileSync(file("phases"), "utf8"), phase === "queued" ? "unit\n" : "unit\ne2e\n");
          const [event] = read(phase);
          const status = phase === "queued" ? "silent since " + new Date(event.lastProgressAt).toISOString() : "output not observable";
          await collect(`Watchdog: ${phase} run ${event.id} ${status} (interval ${event.interval}, activity ${event.activity}).\n`);
          await collect();
          writeFileSync(file(release), "");
        }
      } catch (error) {
        writeFileSync(file("next"), "");
        writeFileSync(file("done"), "");
        await running;
        throw error;
      }
      const result = await running;
      assert.equal(result.status, 3, result.stderr);
      assert.equal(result.stdout + result.stderr, "");
      assert.deepEqual(read("release"), []);
      assert.equal(readFileSync(file("phases"), "utf8"), "unit\ne2e\n");
      assert.equal(readFileSync(file("inner.log"), "utf8"), "heavy-run waiting: unit\nprivate output\nprivate error\n");
      assert.equal(read("598000"), null);
      const { id, complete, launch, code, signal, cancellation } = read("receipt");
      assert.deepEqual([complete, launch, code, signal, cancellation], [true, "started", 3, null, null]);
      const { active, terminal } = read(".local/state/agents-kit/heavy-runs/state.json");
      assert.deepEqual(active, []);
      assert.equal(terminal.length, 2);
      const started = terminal.find(run => run.id === id).startedAt;
      assert.deepEqual(read("599000").event, { id, phase: "queued", interval: 1, activity: "insufficient",
        at: started + 599_000, lastProgressAt: started + 299_000, observable: true });
      assert.deepEqual(read("queued"), [{ id, phase: "queued", interval: 2, activity: "working-child",
        at: started + 899_000, lastProgressAt: started + 299_000, observable: true }]);
      assert.deepEqual(read("before"), []);
      const events = read("direct");
      assert.equal(events.length, 1);
      assert.equal(events[0].phase, "direct");
      assert.notEqual(events[0].id, id);
      assert.deepEqual([events[0].at - events[0].lastProgressAt, events[0].observable], [300_000, false]);
      await collect();
      assert.equal((await end()).status, 0);
      assert.deepEqual(readdirSync(file(".local/state/agents-kit/watchdog")), []);
    } finally {
      writeFileSync(file("release"), "");
      assert.equal((await blocker.done).status, 0);
    }
  }
});
