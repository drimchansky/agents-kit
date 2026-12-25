import { appendFileSync, existsSync } from "node:fs";

const { HEAVY_RUN_ESCALATION_LOG: log, HEAVY_RUN_ESCALATION_GATE: gate } = process.env;

if (process.argv[2] === "--runner" && log && gate) {
  const record = (event: string, fields: Record<string, unknown> = {}) =>
    appendFileSync(log, JSON.stringify({ event, wall: Date.now(), mono: performance.now(), ...fields }) + "\n");
  const schedule = globalThis.setTimeout;
  globalThis.setTimeout = ((callback: (...values: unknown[]) => void, ms?: number, ...values: unknown[]) => {
    record("arm", { ms });
    const timer = schedule((...fired: unknown[]) => {
      if (ms === 3000 && !existsSync(gate)) {
        timer.refresh();
        return;
      }
      record("fire", { ms });
      callback(...fired);
    }, ms, ...values);
    return timer;
  }) as typeof setTimeout;
  const signal = process.kill.bind(process);
  process.kill = ((pid: number, kind?: string | number) => {
    if (pid < 0 && kind !== 0) record(kind === "SIGKILL" ? "kill" : "signal", { group: -pid });
    return signal(pid, kind);
  }) as typeof process.kill;
}
