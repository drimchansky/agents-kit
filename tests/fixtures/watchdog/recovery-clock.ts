import childProcess, { type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, readdirSync, unlinkSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import timers from "node:timers/promises";
import { promisify } from "node:util";
import { publishJson } from "./clock.ts";

const spawn = childProcess.spawn;
const delay = timers.setTimeout;
const wall = Date.now();
const mono = process.hrtime.bigint();
let elapsed = 0;
Date.now = () => wall + elapsed;
process.hrtime.bigint = () => mono + BigInt(elapsed) * 1_000_000n;
const trace = (value: unknown) => appendFileSync("trace", JSON.stringify(value) + "\n");
const mode = readFileSync("mode", "utf8");
const change = () => appendFileSync("skills/implement/agents/openai.yaml", "\n");
let worker: ChildProcess;
let count = 0;
let launched = 0;
const stuck = mode === "cancel-stuck" || mode === "cancel-prompt";
if (stuck) process.once("exit", () => writeFileSync("ended", ""));
if (mode === "group-survivor" || mode === "no-listing") {
  const inspect = promisify(childProcess.execFile);
  childProcess.execFile = childProcess.execFile.bind(childProcess);
  childProcess.execFile[promisify.custom] = async (file, ...args) => {
    if (file !== "/bin/ps" || worker?.signalCode !== "SIGKILL") return inspect(file, ...args);
    if (mode === "no-listing") throw new Error("inspection denied");
    return { stdout: `${worker.pid + 1} 1 ${worker.pid} S 0:00.01 survivor\n`, stderr: "" };
  };
}
childProcess.spawn = (command, args, options) => {
  const preload = stuck && args.includes("--test") ? ["--import=" + new URL("./stuck-worker.ts", import.meta.url)] : [];
  const child = spawn(command, [...preload, ...args], options);
  if (!args.includes("--test")) return child;
  worker = child;
  launched = elapsed;
  count++;
  const pid = child.pid;
  const paused = count === 1 || mode === "double" || mode === "cancel-retry";
  if (paused) process.kill(pid, "SIGSTOP");
  const release = setTimeout(() => process.kill(pid, "SIGCONT"), 12_000);
  const kill = child.kill.bind(child);
  child.kill = signal => {
    trace({ stop: pid, signal, elapsed });
    if (mode === "failed-stop") return false;
    if (mode === "exit-race") return true;
    return kill(signal);
  };
  child.once("exit", (code, signal) => {
    clearTimeout(release);
    trace({ exit: pid, code, signal });
    if (mode === "changed-after") change();
    if (mode === "env-after") process.env.SAMPLE = "different";
    if (mode === "progress-after") writeSync(1, "late progress\n");
    const queue = ".local/state/agents-kit/heavy-runs/state.json";
    if (mode === "queue-missing" && count === 1) unlinkSync(queue);
    if (mode === "queue-reset") {
      const state = JSON.parse(readFileSync(queue, "utf8"));
      publishJson(queue, { ...state, storeId: "replacement" });
    }
    if (mode === "queue-after") {
      writeFileSync(queue, " ".repeat(readFileSync(queue).length));
      utimesSync(queue, 1, 1);
    }
    if (mode === "cancel-after") process.nextTick(() => process.emit("SIGTERM"));
    if (mode === "lost") process.kill(process.pid, "SIGKILL");
  });
  const env = createHash("sha256").update(JSON.stringify(options.env ?? process.env)).digest("hex");
  trace({ pid, command, args, cwd: options.cwd ?? process.cwd(), env });
  return child;
};

timers.setTimeout = async (ms, value, options) => {
  if (options?.ref !== false || mode === "orphan") return delay(ms, value, options);
  const age = elapsed - launched;
  if (age + ms === 899_000 && mode === "progress" && count === 1) writeSync(1, "progress\n");
  if (age === 899_000 && mode === "changed") change();
  if ((age === 899_000 && (mode === "cancel" || stuck)) || (count === 2 && mode === "cancel-retry")) {
    process.kill(worker.pid, "SIGCONT");
    while (stuck && !existsSync("stuck")) await delay(5, undefined, options);
    process.emit("SIGTERM");
    return delay(ms, value, options);
  }
  if (mode === "double" && (count === 1 && age === 300_000 || count === 2 && age === 900_000)) {
    const dir = ".local/state/agents-kit/watchdog/";
    const events = readdirSync(dir).filter(name => name.endsWith(".json"));
    publishJson("stall-" + count, events.map(name => JSON.parse(readFileSync(dir + name, "utf8"))));
    while (!existsSync("release-" + count)) await delay(5, undefined, options);
  }
  const limit = mode === "progress" ? 1_499_000 : mode === "quiet" ? 600_000 : 900_000;
  if (age >= limit || count === 2 && mode !== "double") {
    if (!worker.killed) process.kill(worker.pid, "SIGCONT");
    return delay(1000, value, options);
  }
  elapsed += ms;
  return value;
};
syncBuiltinESMExports();
