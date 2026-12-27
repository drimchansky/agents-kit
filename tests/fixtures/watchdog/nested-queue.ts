import childProcess, { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { emptyState, identity, nestedQueue } from "../../../scripts/heavy-run.ts";

const worker = 424242;
const store = join(homedir(), ".local/state/agents-kit/heavy-runs");
mkdirSync(store, { recursive: true });
const holder = spawn("/bin/sleep", ["30"], { stdio: "ignore" });
const held = identity(holder.pid!);
const state = emptyState();
state.nextOrdinal = 2;
const run = (caller: typeof held) => ({
  id: "nested", label: "nested", cwd: "/tmp", arrivedAt: 1000, ordinal: 1, caller: { ...caller, ancestors: [worker] },
  runner: null, reservedAt: null, waitingAt: null, admission: null, samplingReason: null, transitions: [] as { seq: number; kind: string; at: number }[],
  applied: null, startMono: null, durationMs: null, endedAt: null as number | null, finishedAt: null, clearedAt: null, cancellation: null,
  startedAt: null, commandPid: null, command: null, ownership: null, result: null as object | null
});
function write(active: ReturnType<typeof run>[], terminal: ReturnType<typeof run>[] = []) {
  Object.assign(state, { active, terminal });
  writeFileSync(join(store, "next.json"), JSON.stringify(state));
  renameSync(join(store, "next.json"), join(store, "state.json"));
}
const poll = nestedQueue(worker, 0);
const calls = () => [poll(), poll(), poll()];
const observed: Record<string, (boolean | number)[]> = {};
write([run({ ...held, start: "Thu Jan  1 00:00:00 1970" })]);
observed.otherStart = calls();
write([run({ ...held, group: held.group + 1 })]);
observed.otherGroup = calls();
write([run(held)]);
observed.recorded = calls();
const inspect = childProcess.execFileSync;
let [time, checks] = [performance.now(), 0];
performance.now = () => time;
childProcess.execFileSync = ((...args: Parameters<typeof inspect>) => {
  time += 5000;
  checks += 1;
  return inspect(...args);
}) as typeof inspect;
syncBuiltinESMExports();
write([run(held)]);
observed.slowCheck = [...calls(), checks];
holder.kill("SIGKILL");
await once(holder, "exit");
observed.exited = calls();
const finished = run(held);
state.highestSeq = 1;
finished.transitions.push({ seq: 1, kind: "finished", at: 2000 });
finished.endedAt = 2000;
finished.result = { launch: "started", code: 0, signal: null, reason: null };
write([], [finished]);
observed.terminal = calls();
process.stdout.write(JSON.stringify(observed));
