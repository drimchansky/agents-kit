import assert from "node:assert/strict";
import childProcess, { fork, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { exec } from "../process.ts";

if (import.meta.url.endsWith("?no-identity")) {
  childProcess.execFileSync = () => { throw new Error("inspection unavailable"); };
  syncBuiltinESMExports();
}

if (import.meta.url.endsWith("?slow-ps")) {
  const inspectSync = childProcess.execFileSync;
  const inspect = promisify(childProcess.execFile);
  const slow = (args: string[]) => ["-c", '/bin/sleep 1.2; exec /bin/ps "$@"', "ps", ...args];
  childProcess.execFileSync = (_file, args, options) => inspectSync("/bin/sh", slow(args), options);
  childProcess.execFile = childProcess.execFile.bind(childProcess);
  childProcess.execFile[promisify.custom] = (_file, args, options) => inspect("/bin/sh", slow(args), options);
  syncBuiltinESMExports();
}

if (import.meta.url.endsWith("?observe")) {
  if (existsSync("leader-first")) {
    const launch = childProcess.spawn;
    childProcess.spawn = (...args) => {
      const leader = launch(...args);
      process.once("SIGUSR2", () => {
        leader.once("exit", () => {
          if (!process.send) return process.kill(-process.pid, "SIGTERM");
          process.channel?.ref();
          process.once("message", () => process.channel?.unref());
          process.send("exited");
        });
        leader.kill("SIGTERM");
      });
      return leader;
    };
  }
  const inspect = promisify(childProcess.execFile);
  childProcess.execFile = childProcess.execFile.bind(childProcess);
  childProcess.execFile[promisify.custom] = async (file, ...args) => {
    const result = await inspect(file, ...args);
    if (file === "/bin/ps" && existsSync("worker")) {
      const pid = Number(readFileSync("worker", "utf8"));
      const row = new RegExp(`^\\s*${pid}\\s+\\d+\\s+${process.pid}\\s`, "m");
      if (row.test(result.stdout)) setImmediate(() => writeFileSync("observed", ""));
    }
    return result;
  };
  syncBuiltinESMExports();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, script, role, signal, direct] = process.argv;
  if (role === "group-leader" || role === "group-worker") {
    setTimeout(() => process.exit(1), 10_000);
    process.once(signal, () => {
      appendFileSync(role, signal + " ");
      process.once(signal, () => process.exit(41));
      setTimeout(() => {
        appendFileSync(role, "cleaned");
        process.exit(0);
      }, role === "group-leader" ? 300 : 500);
    });
    if (role === "group-leader") spawn(process.execPath, [script, "group-worker", signal], { stdio: "inherit" });
    else writeFileSync("worker", String(process.pid));
  } else if (role === "mixed") {
    const args = process.argv.slice(3);
    process.once("SIGTERM", () => {
      spawn(process.execPath, [script, "ordinary", ...args], { stdio: "inherit" });
      setTimeout(() => process.exit(1), 5500);
    });
    spawn(args[0], args.slice(1), { stdio: "inherit" });
  } else if (role === "ordinary") {
    process.on("SIGTERM", () => {});
    appendFileSync("trace", "cleanup");
    process.once("exit", () => appendFileSync("trace", " survived"));
    setTimeout(() => process.exit(1), 15_000);
  } else if (role === "host") {
    const peer = spawn("/bin/cat");
    peer.stdout.pipe(process.stdout);
    const launcher = spawn(process.execPath, [direct, "--", process.execPath, script, "leader", signal],
      { timeout: 15_000, killSignal: "SIGKILL", stdio: ["pipe", "pipe", "pipe", "ipc"] });
    launcher.stderr.pipe(process.stderr);
    launcher.stdout.once("data", () => launcher.send(signal));
    launcher.once("exit", code => {
      appendFileSync("trace", "exit");
      peer.stdin.end("responsive");
      process.exitCode = code ?? 1;
    });
  } else {
    const start = (next: string) => spawn(process.execPath, [script, next, signal], { stdio: "inherit" });
    setTimeout(() => process.exit(1), 10_000);
    if (role === "leader") {
      appendFileSync("trace", "start ");
      if (signal === "SIGHUP") process.once(signal, () => process.exit(37));
      if (signal === "SIGTERM") {
        process.once(signal, () => fork(script, ["cleanup", signal]).once("message", () => {
          setTimeout(() => process.exit(37), 700);
        }));
        process.stdout.write("ready");
      } else spawn("true").once("exit", () => start("worker"));
    } else if (role === "cleanup" || role === "finish") {
      const finish = () => {
        appendFileSync("trace", role + " ");
        process.exit(0);
      };
      process.once("disconnect", () => {
        if (role === "cleanup") {
          fork(script, ["finish", signal]).once("message", () => setTimeout(finish, 700));
        } else setTimeout(finish, 150);
      });
      process.send?.("ready");
    } else {
      process.once(signal, () => setTimeout(() => {
        appendFileSync("trace", role + " ");
        process.exit(0);
      }, role === "worker" ? 50 : 300));
      if (role === "worker") start("leaf");
      else process.stdout.write("ready");
    }
  }
}

export function fixture(t: TestContext) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "agents-kit-direct-")));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const file = (name: string) => join(cwd, name);
  const read = (name: string) => JSON.parse(readFileSync(file(name), "utf8"));
  const env = { HOME: cwd, PATH: process.env.PATH, NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE, SAMPLE: "a b" };
  const options = { cwd, env, timeout: 20_000, encoding: "utf8" } as const;
  return { file, read, options };
}

export async function installedWatchdog(host: "claude" | "codex", { read, options }: ReturnType<typeof fixture>) {
  const setup = await exec(process.execPath, [fileURLToPath(new URL("../../../setup.ts", import.meta.url))], options);
  assert.equal(setup.status, 0, setup.stderr);
  const claude = host === "claude";
  const { hooks } = read(claude ? ".claude/settings.json" : ".codex/hooks.json");
  const session_id = randomUUID();
  const identity = claude ? { CLAUDE_CODE_SESSION_ID: session_id } : { CODEX_SESSION_ID: session_id, CODEX_THREAD_ID: session_id };
  const env = { ...options.env, ...identity, PATH: `${dirname(process.execPath)}${delimiter}${options.env.PATH ?? ""}` };
  writeFileSync(join(options.cwd, "worker-only.cjs"), 'if (!process.argv[1]) process.exit(9)');
  async function invoke(hook_event_name: string, extra = {}) {
    const entry = hooks[hook_event_name].find((group: { matcher?: string }) => group.matcher === undefined);
    const input = JSON.stringify({ hook_event_name, session_id, ...extra });
    const coverage = join(options.cwd, "hook-coverage");
    const result = await exec("/bin/sh", ["-c", entry.hooks[0].command], {
      ...options, env: { ...env, NODE_OPTIONS: "--require=./worker-only.cjs", NODE_V8_COVERAGE: coverage }, input
    });
    assert.notEqual(result.status, 9, "worker preload ran in hook");
    assert.ok(!existsSync(coverage));
    return result;
  }
  const file_path = claude ? JSON.parse((await invoke("SessionStart")).stdout).hookSpecificOutput.watchPaths[0] : undefined;
  async function collect(expected = "") {
    const result = claude ? await invoke("FileChanged", { file_path, event: "change" }) : await invoke("UserPromptSubmit");
    assert.deepEqual([result.status, result.stdout, result.stderr], claude && expected ? [2, "", expected] : [0, expected, ""]);
  }
  return { env, signal: file_path, collect, end: () => invoke("SessionEnd") };
}
