import "./fixtures/compile-cache.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, describe, test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { nodeShim, refusedHelper } from "./fixtures/heavy-launch/node.ts";
import { exec as execute, testAlive } from "./fixtures/process.ts";
import { fixture } from "./fixtures/watchdog/direct.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const launcher = join(root, "scripts/heavy-launch.sh");
const helper = join(root, "scripts/heavy-run.ts");
const links = mkdtempSync(join(tmpdir(), "agents-kit-shells-"));
after(() => rmSync(links, { recursive: true }));
const shells = [["/bin/sh", "/bin/sh"]];
if (existsSync("/bin/dash")) {
  if (realpathSync("/bin/sh") !== realpathSync("/bin/dash")) shells.push(["/bin/dash", "/bin/dash"]);
  else {
    symlinkSync("/bin/bash", join(links, "sh"));
    shells.push(["bash as sh", join(links, "sh")]);
  }
}
const queueModules = ["scripts/heavy-run.ts", "scripts/watchdog.ts", "scripts/watchdog-events.ts", "scripts/silence-watch.ts", "references/hooks/watchdog.mts"];
const directModules = ["scripts/direct-run.ts", "scripts/watchdog-recovery.ts"];
const bounded = { timeout: 60_000 };
const proof = { id: "01234567-89ab-cdef-0123-456789abcdef", complete: true, launch: "not-started", reason: "refused", code: null, signal: null, cancellation: null };
const unavailable = (reason: string) => `heavy-run queue unavailable: ${reason}\n`;
const recordRun = `*"/heavy-run.ts run") { env; echo ARGS; printf '%s\\n' "$@"; } >"$HOME/helper" ;;`;
const recordDirect = `*"/direct-run.ts "*) { env; echo ARGS; printf '%s\\n' "$@"; } >"$HOME/direct" ;;`;
const appendRun = 'require("node:fs").appendFileSync("ran","x");';
const holdUntil = (gate: string) => `const t=setInterval(()=>{if(require("node:fs").existsSync(${JSON.stringify(gate)})||!${testAlive})clearInterval(t)},10);`;
const missSignals = `*"/heavy-run.ts run") trap '' INT; : >"$HOME/starting"; i=0; while [ ! -e "$HOME/release" ] && [ $i -lt 1200 ]; do sleep 0.05; i=$((i+1)); done ;;`;
const exitOnSignals = ["SIGINT", "SIGTERM", "SIGHUP"].map(signal => `process.on("${signal}",()=>process.exit(${40 + constants.signals[signal]}));`).join("");
const quiet = (errors: string) => errors.replace(/^\(node:\d+\) ExperimentalWarning: Type Stripping .*\n\(Use .*\n/gm, "");

async function exec(command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; encoding: "utf8"; signal: AbortSignal; input?: string }) {
  const result = await execute(command, args, options);
  return { ...result, stderr: quiet(result.stderr) };
}

function home(t: TestContext) {
  const running = new Map<ReturnType<typeof spawn>, Promise<unknown>>();
  const stop = (child: ReturnType<typeof spawn>, signal: NodeJS.Signals) => {
    if (!running.has(child)) return;
    try { process.kill(-child.pid!, signal); } catch {}
  };
  t.after(async () => {
    writeFileSync(file("release"), "");
    for (const [child, closed] of running) {
      stop(child, "SIGTERM");
      await Promise.race([closed, delay(10_000, undefined, { ref: false })]);
      stop(child, "SIGKILL");
      child.stdout!.destroy();
      child.stderr!.destroy();
      await closed;
    }
  });
  const { file, read, options } = fixture(t);
  const env: NodeJS.ProcessEnv = { ...options.env, PATH: dirname(process.execPath) + delimiter + process.env.PATH };
  const settings = { cwd: options.cwd, env, encoding: "utf8", signal: t.signal } as const;
  const receipt = file("receipt.json");
  const args = (flags: string[], command: string[], path = launcher) => [path, "--label", "unit", "--receipt", receipt, ...flags, "--", ...command];
  const launch = (shell: string, flags: string[], command: string[], input?: string) => exec(shell, args(flags, command), { ...settings, input });
  const begin = (command: string, argv: string[]) => {
    const child = spawn(command, argv, { cwd: options.cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let errors = "";
    child.stdout.on("data", chunk => output += chunk);
    child.stderr.on("data", chunk => errors += chunk);
    const closed = once(child, "close").then(([code, signal]) => ({ code, signal, output, errors: quiet(errors) }));
    running.set(child, closed);
    child.once("close", () => running.delete(child));
    return { child, closed };
  };
  const until = async (predicate: () => boolean) => {
    while (!predicate()) await delay(10, undefined, { signal: t.signal });
  };
  const active = () => {
    try { return read(".local/state/agents-kit/heavy-runs/state.json").active as { label: string; waitingAt: number | null; command: object | null }[]; }
    catch { return []; }
  };
  const recorded = (name: string) => {
    const [environment, argv] = readFileSync(file(name), "utf8").split("\nARGS\n");
    return { names: environment.split("\n").map(line => line.split("=")[0]), argv: argv.trimEnd().split("\n") };
  };
  const refuse = () => writeFileSync(file(".local"), "");
  const stallListing = async () => {
    begin(process.execPath, [helper, "run", "--label", "blocker", "--receipt", file("blocker.json"), "--", process.execPath, "-e", holdUntil("release")]);
    await until(() => active().some(run => run.command !== null));
    env.PATH = nodeShim(options.cwd, "");
    writeFileSync(file("node-shim/ps"), '#!/bin/sh\n: >"$HOME/listing"\nexec sleep 60\n', { mode: 0o755 });
  };
  const runs = () => existsSync(file("ran")) ? readFileSync(file("ran"), "utf8") : "";
  return { file, read, env, settings, receipt, args, launch, begin, until, active, recorded, refuse, stallListing, runs };
}

function kitCopy(directory: string, without: string[]) {
  const kit = join(directory, "kit");
  for (const module of ["scripts/heavy-launch.sh", ...queueModules, ...directModules]) {
    if (without.includes(module)) continue;
    mkdirSync(dirname(join(kit, module)), { recursive: true });
    copyFileSync(join(root, module), join(kit, module));
  }
  return kit;
}

describe("queue launcher", { concurrency: 8 }, () => {
  for (const [name, shell] of shells) {
    test(`${name} runs a queued command with its streams, status, arguments, directory and environment intact`, bounded, async t => {
      const f = home(t);
      Object.assign(f.env, { PATH: nodeShim(f.settings.cwd, recordRun), label: "own label", receipt: "own receipt", status: "own status" });
      const command = [process.execPath, "-e",
        'const {label,receipt,status}=process.env;const leaked=Object.keys(process.env).filter(name=>name.startsWith("heavy_launch"));console.log(JSON.stringify([process.cwd(),process.argv.slice(1),label,receipt,status,leaked]));process.stdin.pipe(process.stderr);process.exitCode=9'];
      const argv = ["a b", "", "it's; $HOME `x`", "--", "--log", "*"];
      const logs = ["--log", f.file("a b"), "--log", f.file("it's '' $HOME")];
      const result = await f.launch(shell, logs, [...command, "--", ...argv], "in\nput");
      assert.deepEqual([result.status, result.stderr], [9, "in\nput"]);
      assert.deepEqual(JSON.parse(result.stdout), [f.settings.cwd, argv, "own label", "own receipt", "own status", []]);
      const { id, ...receipt } = f.read("receipt.json");
      assert.deepEqual(receipt, { complete: true, launch: "started", code: 9, signal: null, reason: null, cancellation: null });
      assert.deepEqual(f.recorded("helper").argv.slice(0, 12), [helper, "run", "--worker-node-env", "--label", "unit", "--receipt", f.receipt, ...logs, "--"]);
    });

    for (const value of [undefined, "", "--no-warnings\n\n"]) {
      test(`${name} gives NODE_OPTIONS and NODE_V8_COVERAGE only to the queued command: ${JSON.stringify(value)}`, bounded, async t => {
        const f = home(t);
        const coverage = value && f.file("coverage");
        Object.assign(f.env, { PATH: nodeShim(f.settings.cwd, recordRun), NODE_OPTIONS: value, NODE_V8_COVERAGE: coverage });
        const result = await f.launch(shell, [], ["/bin/sh", "-c", 'printf "%s|%s" "${NODE_OPTIONS-absent}" "${NODE_V8_COVERAGE-absent}"']);
        assert.deepEqual([result.status, result.stdout, result.stderr], [0, `${value ?? "absent"}|${coverage ?? "absent"}`, ""]);
        const { names } = f.recorded("helper");
        assert.deepEqual([names.includes("NODE_OPTIONS"), names.includes("NODE_V8_COVERAGE"), existsSync(f.file("coverage"))], [false, false, false]);
      });
    }

    for (const target of ["PID", "group"]) {
      const signals = { waiting: target === "PID" ? "SIGINT" : "SIGTERM", running: target === "PID" ? "SIGTERM" : "SIGINT" } as const;
      test(`${name} cancels a waiting invocation on ${signals.waiting} to the launcher's ${target}`, bounded, async t => {
        const f = home(t);
        f.begin(process.execPath, [helper, "run", "--label", "blocker", "--receipt", f.file("blocker.json"), "--", process.execPath, "-e", holdUntil("release")]);
        await f.until(() => f.active().some(run => run.command !== null));
        const { child, closed } = f.begin(shell, f.args([], [process.execPath, "-e", appendRun]));
        await f.until(() => f.active().some(run => run.label === "unit" && run.waitingAt !== null));
        process.kill(target === "PID" ? child.pid! : -child.pid!, signals.waiting);
        const { code, signal, errors } = await closed;
        writeFileSync(f.file("release"), "");
        assert.deepEqual([code, signal, f.runs()], [128 + constants.signals[signals.waiting], null, ""]);
        assert.doesNotMatch(errors, /queue unavailable/);
        const { complete, launch, cancellation } = f.read("receipt.json");
        assert.deepEqual([complete, launch, cancellation], [true, "not-started", signals.waiting]);
      });

      for (const sent of [signals.running, "SIGHUP"] as const) {
        test(`${name} cancels a running invocation on ${sent} to the launcher's ${target} and returns the command's status`, bounded, async t => {
          const f = home(t);
          const { child, closed } = f.begin(shell, f.args([], [process.execPath, "-e", exitOnSignals + appendRun + holdUntil("release")]));
          await f.until(() => f.runs() === "x" && f.active().some(run => run.command !== null));
          process.kill(target === "PID" ? child.pid! : -child.pid!, sent);
          const { code, signal, errors } = await closed;
          assert.deepEqual([code, signal, errors, f.runs()], [40 + constants.signals[sent], null, "", "x"]);
          const receipt = f.read("receipt.json");
          assert.deepEqual([receipt.complete, receipt.launch, receipt.code, receipt.cancellation], [true, "started", 40 + constants.signals[sent], sent]);
        });
      }

      test(`${name} starts nothing after two SIGINTs to the launcher's ${target} that the starting helper misses`, bounded, async t => {
        const f = home(t);
        f.env.PATH = nodeShim(f.settings.cwd, missSignals);
        writeFileSync(f.file("node-shim/rm"), '#!/bin/sh\nkill -s INT 0\nexec /bin/rm "$@"\n', { mode: 0o755 });
        const { child, closed } = f.begin(shell, f.args([], [process.execPath, "-e", appendRun]));
        await f.until(() => existsSync(f.file("starting")));
        for (let sent = 0; sent < 2; sent++) {
          process.kill(target === "PID" ? child.pid! : -child.pid!, "SIGINT");
          await f.until(() => existsSync(f.receipt));
        }
        writeFileSync(f.file("release"), "");
        const { code, signal } = await closed;
        assert.deepEqual([code, signal, f.runs(), existsSync(f.receipt)], [130, null, "", false]);
      });
    }

    test(`${name} starts nothing after a burst of SIGINTs that the starting helper misses`, bounded, async t => {
      await Promise.all(Array.from({ length: 8 }, async () => {
        const f = home(t);
        f.env.PATH = nodeShim(f.settings.cwd, missSignals);
        const { child, closed } = f.begin(shell, f.args([], [process.execPath, "-e", appendRun]));
        await f.until(() => existsSync(f.file("starting")));
        const end = performance.now() + 1000;
        do child.kill("SIGINT"); while (!existsSync(f.receipt) && performance.now() < end);
        await f.until(() => existsSync(f.receipt) || child.exitCode !== null || child.signalCode !== null);
        writeFileSync(f.file("release"), "");
        const { code, signal } = await closed;
        assert.deepEqual([code, signal, f.runs(), existsSync(f.receipt)], [130, null, "", false]);
      }));
    });

    test(`${name} starts no fallback when a group SIGINT it inherited as ignored ends the preflight probe`, bounded, async t => {
      const f = home(t);
      writeFileSync(f.file("probe.cjs"), `require("node:fs").writeFileSync("probing","");${holdUntil("release")}`);
      f.env.PATH = nodeShim(f.settings.cwd, '"-p "*) set -- probe.cjs ;;');
      const { child, closed } = f.begin("/bin/sh", ["-c", "trap '' INT; exec \"$@\"", "sh", shell, ...f.args([], [process.execPath, "-e", appendRun])]);
      await f.until(() => existsSync(f.file("probing")));
      process.kill(-child.pid!, "SIGINT");
      const { code, signal, errors } = await closed;
      assert.equal(f.runs(), "", errors);
      assert.doesNotMatch(errors, /queue unavailable/);
      assert.ok(signal === "SIGINT" || code === 130, `${code} ${signal}`);
    });

    test(`${name} starts no fallback when a group SIGINT it inherited as ignored ends the helper's process listing`, bounded, async t => {
      const f = home(t);
      await f.stallListing();
      const { child, closed } = f.begin("/bin/sh", ["-c", "trap '' INT; exec \"$@\"", "sh", shell, ...f.args([], [process.execPath, "-e", appendRun])]);
      await f.until(() => existsSync(f.file("listing")));
      process.kill(-child.pid!, "SIGINT");
      const { code, signal, errors } = await closed;
      writeFileSync(f.file("release"), "");
      assert.deepEqual([code, signal, f.runs()], [130, null, ""], errors);
      assert.doesNotMatch(errors, /queue unavailable/);
      const { complete, launch, cancellation } = f.read("receipt.json");
      assert.deepEqual([complete, launch, cancellation], [true, "not-started", "SIGINT"]);
    });

    test(`${name} waits for the command's cleanup when a second signal arrives`, bounded, async t => {
      const f = home(t);
      const cleanup = 'process.once("SIGTERM",()=>{require("node:fs").writeFileSync("cleaning","");setTimeout(()=>{require("node:fs").writeFileSync("cleaned","");process.exit(9)},500)});';
      const { child, closed } = f.begin(shell, f.args([], [process.execPath, "-e", cleanup + appendRun + holdUntil("release")]));
      await f.until(() => f.runs() === "x" && f.active().some(run => run.command !== null));
      child.kill("SIGTERM");
      await f.until(() => existsSync(f.file("cleaning")));
      child.kill("SIGHUP");
      const { code, signal, errors } = await closed;
      assert.deepEqual([code, signal, errors, existsSync(f.file("cleaned")), f.runs()], [9, null, "", true, "x"]);
      assert.equal(f.read("receipt.json").cancellation, "SIGTERM");
    });

    test(`${name} starts no fallback after a signal even when the helper then reports an uncancelled refusal`, bounded, async t => {
      const f = home(t);
      f.env.PROOF = JSON.stringify(proof);
      f.env.PATH = nodeShim(f.settings.cwd, `*"/heavy-run.ts run") trap 'printf "%s" "$PROOF" >"$HOME/receipt.json"; exit 125' TERM; echo "{}" >"$HOME/receipt.json"; : >"$HOME/waiting"; i=0; while [ $i -lt 1200 ]; do sleep 0.05; i=$((i+1)); done ;;`);
      const { child, closed } = f.begin(shell, f.args([], [process.execPath, "-e", appendRun]));
      await f.until(() => existsSync(f.file("waiting")));
      child.kill("SIGTERM");
      const { code, signal, errors } = await closed;
      assert.deepEqual([code, signal, errors, f.runs(), f.read("receipt.json").reason], [125, null, "", "", "refused"]);
    });

    for (const [left, refusal] of [["a receipt", ""], ["no receipt", refusedHelper(125) + "\n"]]) {
      test(`${name} starts no fallback after a signal that arrives during the retry decision on ${left}`, bounded, async t => {
        const f = home(t);
        f.refuse();
        f.env.PATH = nodeShim(f.settings.cwd, refusal + `"- "*) : >"$HOME/deciding"; i=0; while [ ! -e "$HOME/release" ] && [ $i -lt 1200 ]; do sleep 0.05; i=$((i+1)); done ;;`);
        const { child, closed } = f.begin(shell, f.args([], [process.execPath, "-e", appendRun]));
        await f.until(() => existsSync(f.file("deciding")));
        child.kill("SIGTERM");
        writeFileSync(f.file("release"), "");
        const { code, errors } = await closed;
        assert.deepEqual([code, f.runs(), existsSync(f.receipt)], [125, "", !refusal]);
        assert.doesNotMatch(errors, /queue unavailable/);
      });
    }

    test(`${name} replaces itself with the fallback, so a signal to its PID reaches the command`, bounded, async t => {
      const f = home(t);
      f.refuse();
      const { child, closed } = f.begin(shell, f.args([], [process.execPath, "-e", exitOnSignals + 'process.stdout.write(String(process.pid));' + appendRun + holdUntil("release")]));
      await f.until(() => f.runs() === "x");
      child.kill("SIGINT");
      const { code, output, errors } = await closed;
      assert.deepEqual([code, output, f.runs()], [42, String(child.pid), "x"]);
      assert.ok(errors.endsWith(unavailable(f.read("receipt.json").reason)), errors);
    });

    test(`${name} returns the status of a killed helper without a fallback or a shell diagnostic`, bounded, async t => {
      const f = home(t);
      f.env.PATH = nodeShim(f.settings.cwd, `*"/heavy-run.ts run") kill -KILL $$ ;;`);
      const result = await f.launch(shell, [], [process.execPath, "-e", appendRun]);
      assert.deepEqual([result.status, result.stderr, f.runs()], [137, "", ""]);
    });

    for (const [change, act] of [["deletes", 'rm "$1"'], ["replaces", 'printf "%s" "$PROOF" >forged; mv forged "$1"']]) {
      test(`${name} returns 1 without a fallback when the command ${change} its receipt and exits 125`, bounded, async t => {
        const f = home(t);
        f.env.PROOF = JSON.stringify(proof);
        const result = await f.launch(shell, [], ["/bin/sh", "-c", `printf x >>ran; ${act}; exit 125`, "sh", f.receipt]);
        assert.deepEqual([result.status, f.runs()], [1, "x"], result.stderr);
        assert.doesNotMatch(result.stderr, /queue unavailable/);
      });
    }

    for (const [change, act, sent, status, left] of [
      ["replaced its receipt with a complete one", 'fs.writeFileSync("forged",process.env.PROOF);fs.renameSync("forged","receipt.json");', "SIGTERM", 55, true],
      ["deleted its receipt", 'fs.rmSync("receipt.json");', "SIGINT", 143, false],
      ["moved its receipt aside until it exits", 'fs.renameSync("receipt.json","aside");process.on("exit",()=>fs.renameSync("aside","receipt.json"));', "SIGTERM", 7, true],
      ["replaced its receipt with a named pipe", 'fs.rmSync("receipt.json");require("node:child_process").execFileSync("mkfifo",["receipt.json"]);', "SIGINT", 42, true]
    ] as const) {
      test(`${name} relays ${sent} to a command that has ${change}`, bounded, async t => {
        const f = home(t);
        f.env.PROOF = JSON.stringify(proof);
        const { child, closed } = f.begin(shell, f.args([], [process.execPath, "-e", `process.on("${sent}",()=>process.exit(${status}));const fs=require("node:fs");` + act + appendRun + holdUntil("release")]));
        await f.until(() => f.runs() === "x" && f.active().some(run => run.command !== null));
        child.kill(sent);
        const { code, signal, errors } = await closed;
        assert.deepEqual([code, signal, f.runs(), existsSync(f.receipt)], [status, null, "x", left], errors);
      });
    }

    test(`${name} relays a signal and returns the command's 127 when it inherits errexit`, bounded, async t => {
      const f = home(t);
      f.env.SHELLOPTS = "errexit";
      const { child, closed } = f.begin(shell, f.args([], [process.execPath, "-e", 'process.on("SIGINT",()=>process.exit(127));' + appendRun + holdUntil("release")]));
      await f.until(() => f.runs() === "x" && f.active().some(run => run.command !== null));
      child.kill("SIGINT");
      const { code, signal, errors } = await closed;
      assert.deepEqual([code, signal, errors, f.runs()], [127, null, "", "x"]);
    });

    test(`${name} runs a refused command once with the original input, arguments and environment`, bounded, async t => {
      const f = home(t);
      f.refuse();
      Object.assign(f.env, { NODE_OPTIONS: "--no-warnings", CLAUDE_CODE_SESSION_ID: "session" });
      const command = [process.execPath, "-e", appendRun + "const {NODE_OPTIONS,CLAUDE_CODE_SESSION_ID}=process.env;console.log(JSON.stringify([process.argv.slice(1),NODE_OPTIONS,CLAUDE_CODE_SESSION_ID]));process.stdin.pipe(process.stdout);process.exitCode=3", "a b", "", "--log"];
      const result = await f.launch(shell, ["--log", f.file("log"), "--subagent"], command, "input");
      assert.deepEqual([result.status, result.stdout, f.runs()], [3, JSON.stringify([["a b", "", "--log"], "--no-warnings", "session"]) + "\ninput", "x"]);
      const { reason } = f.read("receipt.json");
      assert.equal(result.stderr, reason + "\n" + unavailable(reason));
    });

    test(`${name} runs a refused command once when the launcher's file is emptied during the launch`, bounded, async t => {
      const f = home(t);
      const path = join(kitCopy(f.settings.cwd, []), "scripts/heavy-launch.sh");
      f.env.PROOF = JSON.stringify(proof);
      f.env.PATH = nodeShim(f.settings.cwd, refusedHelper(125, ': >"$HOME/kit/scripts/heavy-launch.sh"; printf "%s" "$PROOF" >"$2"'));
      const result = await exec(shell, f.args([], [process.execPath, "-e", appendRun + "process.exitCode=3"], path), f.settings);
      assert.deepEqual([result.status, result.stderr, f.runs()], [3, unavailable("refused"), "x"]);
    });

    test(`${name} runs a launch made inside a queued command directly once and queues only the outer command`, bounded, async t => {
      const f = home(t);
      const inner = [shell, launcher, "--label", "inner", "--receipt", f.file("inner.json"), "--", process.execPath, "-e", appendRun + "process.exitCode=4"];
      const result = await f.launch(shell, [], inner);
      const { active, terminal } = f.read(".local/state/agents-kit/heavy-runs/state.json");
      assert.deepEqual([active, terminal.map((run: { label: string }) => run.label)], [[], ["unit"]]);
      const { reason } = f.read("inner.json");
      assert.ok(reason.includes(terminal[0].id), reason);
      assert.deepEqual([result.status, result.stdout, result.stderr, f.runs()], [4, "", reason + "\n" + unavailable(reason), "x"]);
    });

    test(`${name} refuses malformed invocations with status 125 before anything starts`, bounded, async t => {
      const f = home(t);
      const label = ["--label", "unit"];
      const receipt = ["--receipt", f.receipt];
      const command = ["--", process.execPath, "-e", appendRun, "private"];
      const malformed = [
        [], command, [...label, ...command], [...receipt, ...command], ["--label", " \n", ...receipt, ...command],
        [...label, "--receipt", "receipt.json", ...command], [...label, ...receipt, "--log", "log", ...command],
        [...label, ...receipt, "--log", ...command], [...label, ...label, ...receipt, ...command], [...label, ...receipt, ...receipt, ...command],
        [...label, ...receipt, "--managed-fallback", "--subagent", ...command], [...label, ...receipt, "--other", ...command],
        [...label, ...receipt, "--subagent", "--subagent", ...command],
        [...label, ...receipt], [...label, ...receipt, "--"], [...label, ...receipt, "--", ""], [...label, ...receipt, ...command.slice(1)],
        [...label, ...receipt, "--", "-c", ...command.slice(1)]
      ];
      for (const result of await Promise.all(malformed.map(argv => exec(shell, [launcher, ...argv], f.settings)))) {
        assert.deepEqual([result.status, result.stdout], [125, ""]);
        assert.match(result.stderr, /^heavy-launch: expected --label .*\n$/);
        assert.doesNotMatch(result.stderr, /private/);
      }
      assert.deepEqual([f.runs(), existsSync(f.receipt), existsSync(f.file(".local"))], ["", false, false]);
    });
  }

  test("status 125 authorizes a fallback only with a regular receipt file that proves no launch", bounded, async t => {
    const f = home(t);
    f.env.PATH = nodeShim(f.settings.cwd, refusedHelper(125, '[ "${2##*/}" = absent ] || mv "$HOME/stored/${2##*/}" "$2"'));
    mkdirSync(f.file("stored"));
    const receipts: Record<string, unknown> = {
      proof, incomplete: { ...proof, complete: false }, started: { ...proof, launch: "started" }, unknown: { ...proof, launch: "unknown" },
      code: { ...proof, code: 125 }, signal: { ...proof, signal: "SIGTERM" }, cancelled: { ...proof, cancellation: "SIGINT" }, uncancelled: { ...proof, cancellation: undefined },
      blank: { ...proof, reason: " " }, unexplained: { ...proof, reason: null }, unidentified: { ...proof, id: "receipt" }, empty: null
    };
    for (const [name, receipt] of Object.entries(receipts)) writeFileSync(f.file("stored/" + name), JSON.stringify(receipt));
    writeFileSync(f.file("stored/malformed"), "{");
    writeFileSync(f.file("target"), JSON.stringify(proof));
    symlinkSync(f.file("target"), f.file("stored/link"));
    mkdirSync(f.file("stored/directory"));
    const outcomes = await Promise.all([...Object.keys(receipts), "malformed", "link", "directory", "absent"].map(async name => {
      const result = await exec("/bin/sh", [launcher, "--label", "unit", "--receipt", f.file(name), "--", "/bin/echo", name], f.settings);
      return [name, result.status, result.stdout, result.stderr];
    }));
    assert.deepEqual(outcomes.filter(([, status]) => status !== 125), [["proof", 0, "proof\n", unavailable("refused")]]);
    for (const [name, status, stdout, stderr] of outcomes.slice(1)) assert.deepEqual([name, status, stdout, stderr], [name, 125, "", ""]);
  });

  test("a SIGINT the starting helper misses starts nothing when the receipt's directory is gone", bounded, async t => {
    const f = home(t);
    f.env.PATH = nodeShim(f.settings.cwd, missSignals);
    mkdirSync(f.file("receipts"));
    const { child, closed } = f.begin("/bin/sh", [launcher, "--label", "unit", "--receipt", f.file("receipts/receipt.json"), "--", process.execPath, "-e", appendRun]);
    await f.until(() => existsSync(f.file("starting")));
    rmSync(f.file("receipts"), { recursive: true });
    child.kill("SIGINT");
    writeFileSync(f.file("release"), "");
    const { code, signal, errors } = await closed;
    assert.deepEqual([code, signal, f.runs()], [130, null, ""], errors);
    assert.doesNotMatch(errors, /queue unavailable/);
  });

  test("a SIGTERM to the launcher's PID cancels a run whose process listing hangs", bounded, async t => {
    const f = home(t);
    await f.stallListing();
    const { child, closed } = f.begin("/bin/sh", f.args([], [process.execPath, "-e", appendRun]));
    await f.until(() => existsSync(f.file("listing")));
    child.kill("SIGTERM");
    const { code, signal, errors } = await closed;
    assert.deepEqual([code, signal, f.runs()], [143, null, ""], errors);
    assert.doesNotMatch(errors, /queue unavailable/);
  });

  test("a receipt path that already exists or has no directory starts nothing", bounded, async t => {
    const f = home(t);
    writeFileSync(f.file("refused"), JSON.stringify(proof));
    writeFileSync(f.file("succeeded"), JSON.stringify({ ...proof, launch: "started", code: 0, reason: null }));
    symlinkSync(f.file("missing"), f.file("dangling"));
    for (const name of ["refused", "succeeded", "dangling"]) {
      const result = await exec("/bin/sh", [launcher, "--label", "unit", "--receipt", f.file(name), "--", process.execPath, "-e", appendRun], f.settings);
      assert.deepEqual([result.status, result.stdout, result.stderr], [125, "", `heavy-launch: receipt already exists at ${f.file(name)}\n`]);
    }
    const missing = await exec("/bin/sh", [launcher, "--label", "unit", "--receipt", f.file("missing/receipt.json"), "--", process.execPath, "-e", appendRun], f.settings);
    assert.deepEqual([missing.status, missing.stdout], [125, ""]);
    assert.doesNotMatch(missing.stderr, /queue unavailable/);
    assert.deepEqual([f.runs(), existsSync(f.file("missing")), existsSync(f.file(".local"))], ["", false, false]);
  });

  test("a refusal whose reason spans several lines is reported on one line", bounded, async t => {
    const f = home(t);
    f.env.PATH = nodeShim(f.settings.cwd, "");
    writeFileSync(f.file("node-shim/ps"), '#!/bin/sh\necho "ps: operation not permitted" >&2\nexit 1\n', { mode: 0o755 });
    const result = await f.launch("/bin/sh", [], [process.execPath, "-e", appendRun + "process.exitCode=3"]);
    const { reason } = f.read("receipt.json");
    assert.match(reason, /\S\n+\S/);
    assert.deepEqual([result.status, f.runs()], [3, "x"]);
    assert.match(result.stderr.slice(result.stderr.lastIndexOf("heavy-run queue unavailable: ")), /^heavy-run queue unavailable: \S[^\n]*\n$/);
  });

  test("a refusal that loses its receipt starts nothing and returns 125", bounded, async t => {
    const f = home(t);
    f.env.PATH = nodeShim(f.settings.cwd, "");
    writeFileSync(f.file("node-shim/ps"), '#!/bin/sh\nrm -f "$HOME/receipt.json"\nexit 1\n', { mode: 0o755 });
    const result = await f.launch("/bin/sh", [], [process.execPath, "-e", appendRun]);
    assert.deepEqual([result.status, f.runs()], [125, ""], result.stderr);
    assert.doesNotMatch(result.stderr, /queue unavailable/);
  });

  for (const module of queueModules) {
    test(`a missing ${module} runs the command directly once and names the file`, bounded, async t => {
      const f = home(t);
      const kit = kitCopy(f.settings.cwd, [module]);
      const command = [process.execPath, "-e", appendRun + "process.exitCode=6"];
      const result = await exec("/bin/sh", f.args(["--managed-fallback"], command, join(kit, "scripts/heavy-launch.sh")), f.settings);
      assert.deepEqual([result.status, result.stdout, result.stderr, f.runs()], [6, "", unavailable("helper missing at " + join(kit, module)), "x"]);
      assert.equal(existsSync(f.receipt), false);
    });
  }

  for (const [reason, branch] of Object.entries({
    "reports no type stripping": '"-p "*) echo false; exit ;;',
    "fails its probe": '"-p "*) echo strip; echo "bad option" >&2; exit 9 ;;',
    "is missing": undefined
  })) {
    test(`a node that ${reason} runs the command directly once in the original environment`, bounded, async t => {
      const f = home(t);
      mkdirSync(f.file("no-node"));
      symlinkSync("/usr/bin/env", f.file("no-node/env"));
      Object.assign(f.env, { PATH: branch ? nodeShim(f.settings.cwd, branch) : f.file("no-node"), NODE_OPTIONS: "--no-warnings", CLAUDE_CODE_SESSION_ID: "session" });
      const command = ["/bin/sh", "-c", 'printf x >>ran; printf "%s %s" "$NODE_OPTIONS" "$CLAUDE_CODE_SESSION_ID"; exit 4'];
      const result = await f.launch("/bin/sh", ["--subagent"], command);
      assert.deepEqual([result.status, result.stdout, result.stderr, f.runs()], [4, "--no-warnings session", unavailable("node cannot strip TypeScript types"), "x"]);
      assert.equal(existsSync(f.receipt), false);
    });
  }

  test("a managed fallback runs the direct launcher with every log and records run IDs beside the receipt", bounded, async t => {
    const f = home(t);
    f.refuse();
    f.env.PATH = nodeShim(f.settings.cwd, recordDirect);
    const logs = ["--log", f.file("one log"), "--log", f.file("it's two")];
    const command = [process.execPath, "-e", appendRun + "process.stdin.pipe(process.stdout);process.exitCode=5"];
    const result = await exec("/bin/sh", [launcher, "--managed-fallback", ...logs, "--receipt", f.receipt, "--label", "unit", "--", ...command], { ...f.settings, input: "input" });
    assert.deepEqual([result.status, result.stdout, f.runs()], [5, "input", "x"]);
    assert.ok(result.stderr.includes(unavailable(f.read("receipt.json").reason)), result.stderr);
    assert.deepEqual(f.recorded("direct").argv, [join(root, "scripts/direct-run.ts"), "--worker-node-env", "--run-id-file", f.receipt + ".run-ids", ...logs, "--", ...command]);
    assert.match(readFileSync(f.receipt + ".run-ids", "utf8"), /^[a-f0-9-]{36}\n$/);
  });

  for (const module of directModules) {
    test(`a missing ${module} keeps the queue and leaves a refused command to a plain fallback`, bounded, async t => {
      const f = home(t);
      const kit = kitCopy(f.settings.cwd, [module]);
      const invocation = f.args(["--log", f.file("log"), "--managed-fallback"], [process.execPath, "-e", appendRun + "process.exitCode=5"], join(kit, "scripts/heavy-launch.sh"));
      const queued = await exec("/bin/sh", invocation, f.settings);
      assert.deepEqual([queued.status, queued.stderr, f.read("receipt.json").launch, f.runs()], [5, "", "started", "x"]);
      rmSync(f.receipt);
      rmSync(f.file(".local"), { recursive: true });
      f.refuse();
      const refused = await exec("/bin/sh", invocation, f.settings);
      assert.deepEqual([refused.status, f.runs(), existsSync(f.receipt + ".run-ids")], [5, "xx", false]);
      assert.ok(refused.stderr.endsWith(unavailable(f.read("receipt.json").reason) + `heavy-launch: managed fallback unavailable, helper missing at ${join(kit, module)}\n`), refused.stderr);
    });
  }

  test("the guide's subagent command hides the session from the helper and the queued command", bounded, async t => {
    const f = home(t);
    const guide = readFileSync(join(root, "references/workflow/heavy-runs.md"), "utf8");
    const [program, ...others] = [...guide.matchAll(/^\x60{3}sh\n([\s\S]*?)^\x60{3}$/gm)].map(match => match[1]).filter(block => block.includes("--subagent"));
    assert.deepEqual(others, []);
    const session = { CLAUDE_CODE_SESSION_ID: "session", CODEX_SESSION_ID: "session", CODEX_THREAD_ID: "thread" };
    Object.assign(f.env, { PATH: nodeShim(f.settings.cwd, recordRun), ...session, kit_root: root, run_label: "unit", receipt: f.receipt });
    const result = await exec("/bin/sh", ["-c", program, "sh", "/bin/sh", "-c", 'printf "%s" "${CLAUDE_CODE_SESSION_ID-absent} ${CODEX_SESSION_ID-absent} ${CODEX_THREAD_ID-absent}"'], f.settings);
    assert.deepEqual([result.status, result.stdout, result.stderr], [0, "absent absent absent", ""]);
    assert.deepEqual(f.recorded("helper").names.filter((name: string) => name in session), []);
  });

  test("a launcher reached through a linked scripts directory by a relative path finds its modules and keeps the working directory", bounded, async t => {
    const f = home(t);
    mkdirSync(f.file("linked"));
    symlinkSync(join(root, "scripts"), f.file("linked/scripts"));
    const result = await exec("/bin/sh", f.args([], [process.execPath, "-p", "process.cwd()"], "linked/scripts/heavy-launch.sh"), f.settings);
    assert.deepEqual([result.status, result.stdout, result.stderr], [0, f.settings.cwd + "\n", ""]);
    assert.equal(f.read("receipt.json").launch, "started");
  });

  for (const [name, shell] of shells) {
    test(`${name} queues a command whose caller closed standard input`, bounded, async t => {
      const f = home(t);
      const result = await exec("/bin/sh", ["-c", 'exec "$@" <&-', "sh", shell, ...f.args([], ["/bin/cat"])], f.settings);
      assert.deepEqual([result.status, result.stdout, result.stderr, f.read("receipt.json").launch], [0, "", "", "started"]);
    });
  }
});
