import { writeSync } from "node:fs";
import { observe } from "../../../scripts/watchdog.ts";
import type { SilenceEvent } from "../../../scripts/watchdog-events.ts";

const START = Date.UTC(2026, 0, 1);
const events: (SilenceEvent | null)[] = [];
const controller = new AbortController();
let elapsed = 0;
await observe({
  id: "run", phase: "direct", started: { mono: 0, wall: START }, signal: controller.signal, command: null, sources: [2],
  nestedQueue() {
    if (elapsed !== 540_000) return false;
    if (process.argv[2] === "output") writeSync(2, "worker output\n");
    throw new Error("queue replaced");
  },
  now: () => ({ mono: elapsed, wall: START + elapsed }),
  publish: event => events.push(event),
  sleep: async ms => {
    elapsed += ms;
    if (elapsed >= 900_000) controller.abort();
  }
});
process.stdout.write(JSON.stringify(events));
