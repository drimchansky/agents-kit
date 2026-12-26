import "./fixtures/compile-cache.ts";
import assert from "node:assert/strict";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { observe } from "../scripts/watchdog.ts";
import type { SilenceEvent } from "../scripts/watchdog-events.ts";
import { exec, testAlive } from "./fixtures/process.ts";

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "agents-kit-watchdog-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

const START = Date.UTC(2026, 0, 1);
const time = (ms: number) => ({ mono: ms, wall: START + ms });

describe("running silence", { concurrency: true }, () => {
  test("old log starts at spawn, notices repeat once per interval, cancellation clears the live notice", async t => {
    const file = join(fixture(t), "phase");
    writeFileSync(file, "");
    utimesSync(file, 0, 0);
    const events: (SilenceEvent | null)[] = [];
    const controller = new AbortController();
    let elapsed = 0;
    await observe({
      id: "run", phase: "queued", started: time(0), signal: controller.signal, sources: [file], command: null,
      now: () => time(elapsed), publish: event => events.push(event),
      sleep: async ms => {
        elapsed += ms;
        if (elapsed === 299_000) assert.equal(events.length, 0);
        if (elapsed >= 900_000) controller.abort();
      }
    });
    assert.deepEqual(events, [
      { id: "run", phase: "queued", at: START + 300_000, lastProgressAt: START, interval: 1, activity: "insufficient", observable: true },
      { id: "run", phase: "queued", at: START + 600_000, lastProgressAt: START, interval: 2, activity: "insufficient", observable: true },
      null
    ]);
  });

  test("a pipe makes the notice unobservable while a missing declared log does not", async t => {
    const home = fixture(t);
    const log = join(home, "phase");
    const fifo = join(home, "pipe");
    writeFileSync(log, "");
    const made = await exec("mkfifo", [fifo], { encoding: "utf8" });
    assert.equal(made.status, 0, made.stderr);
    const pipe = openSync(fifo, "r+");
    t.after(() => closeSync(pipe));
    const notices: (SilenceEvent | null)[][] = [];
    for (const sources of [[pipe, log], [log, join(home, "absent.log")]]) {
      const events: (SilenceEvent | null)[] = [];
      const controller = new AbortController();
      let elapsed = 0;
      await observe({
        id: "run", phase: "direct", started: time(0), signal: controller.signal, sources, command: null,
        now: () => time(elapsed), publish: event => events.push(event),
        sleep: async ms => {
          elapsed += ms;
          if (elapsed > 300_000) controller.abort();
        }
      });
      notices.push(events);
    }
    const notice = { id: "run", phase: "direct", at: START + 300_000, lastProgressAt: START, interval: 1, activity: "insufficient" };
    assert.deepEqual(notices, [[{ ...notice, observable: false }, null], [{ ...notice, observable: true }, null]]);
  });

  test("the launcher's queue warning on observed stderr is not progress, while worker output before it is", async t => {
    const home = fixture(t);
    const runs = await Promise.all(["warning", "output"].map(async mode => {
      const log = join(home, mode + ".log");
      const result = await exec("/bin/sh", ["-c", '"$@" 2> "$LOG"', "warn", process.execPath, "tests/fixtures/watchdog/queue-warning.ts", mode], {
        cwd: fileURLToPath(new URL("../", import.meta.url)), env: { ...process.env, LOG: log }, encoding: "utf8", timeout: 20_000
      });
      assert.equal(result.status, 0, result.stderr);
      return [readFileSync(log, "utf8"), JSON.parse(result.stdout).map((event: SilenceEvent | null) =>
        event && [event.at - START, event.lastProgressAt - START, event.interval])];
    }));
    const warning = "watchdog queue observation unavailable\n";
    assert.deepEqual(runs, [
      [warning, [[300_000, 0, 1], [600_000, 0, 2], null]],
      ["worker output\n" + warning, [[300_000, 0, 1], null, [840_000, 540_000, 1], null]]
    ]);
  });

  for (const held of [false, true]) {
    test(`redirected check restarts silence at second 299 and preserves streams and status${held ? " with blocked start write" : ""}`, async t => {
      const home = fixture(t);
      const read = (file: string) => JSON.parse(readFileSync(join(home, file), "utf8"));
      const receipt = join(home, "receipt");
      const log = join(home, "inner.log");
      const helper = held ? ["tests/fixtures/heavy-run/held-start.ts", receipt]
        : ["scripts/heavy-run.ts", "run", "--label", "private label", "--receipt", receipt, "--"];
      const clock = new URL("./fixtures/watchdog/clock.ts", import.meta.url);
      const result = await exec("/bin/sh", ["-c", '"$@" > "$LOG" 2>&1', "quiet", process.execPath, ...helper,
        process.execPath, "tests/fixtures/watchdog/worker.ts", held ? "held" : "free"], {
        cwd: fileURLToPath(new URL("../", import.meta.url)),
        env: { ...process.env, HOME: home, LOG: log, NODE_OPTIONS: "--import=" + clock, WATCHDOG_HELD: held ? "yes" : "" },
        encoding: "utf8", timeout: 20_000
      });
      const output = readFileSync(log, "utf8");
      assert.equal(result.status, 3, output);
      assert.equal(result.stdout + result.stderr, "");
      assert.equal(output, "private output\nprivate error\n");
      const { id, complete, code } = read("receipt");
      assert.deepEqual([complete, code], [true, 3]);
      const { startedAt } = read(".local/state/agents-kit/heavy-runs/state.json").terminal[0];
      if (held) assert.equal(read("held.json").active[0].startedAt, null);
      assert.equal(read("598000"), null);
      for (const interval of [1, 2]) {
        const elapsed = 299_000 + interval * 300_000;
        assert.deepEqual(read(String(elapsed)), { mode: 0o600, event: {
          id, phase: "queued", at: startedAt + elapsed, lastProgressAt: startedAt + 299_000, interval,
          activity: interval === 1 ? "insufficient" : "working-child", observable: true
        } });
      }
      assert.equal(existsSync(join(home, ".local/state/agents-kit/watchdog", id + ".json")), false);
    });
  }

  test("a queued command quiet on its streams is silent only after its declared logs stop changing", async t => {
    const runs = await Promise.all([true, false].map(async declared => {
      const home = fixture(t);
      const read = (file: string) => JSON.parse(readFileSync(join(home, file), "utf8"));
      const logs = declared ? ["step-0.log", "step-1.log"].flatMap(name => ["--log", join(home, name)]) : [];
      const clock = new URL("./fixtures/watchdog/log-clock.ts", import.meta.url);
      const waiting = `setInterval(()=>{if(require("node:fs").existsSync(process.argv[1])||!${testAlive})process.exit(3)},5)`;
      const result = await exec("/bin/sh", ["-c", '"$@" > "$LOG" 2>&1', "quiet", process.execPath, "scripts/heavy-run.ts", "run",
        "--label", "private label", "--receipt", join(home, "receipt"), ...logs, "--", process.execPath, "-e", waiting, join(home, "observed")], {
        cwd: fileURLToPath(new URL("../", import.meta.url)),
        env: { ...process.env, HOME: home, LOG: join(home, "inner.log"), NODE_OPTIONS: "--disable-warning=ExperimentalWarning --import=" + clock },
        encoding: "utf8", timeout: 20_000
      });
      assert.equal(result.status, 3, readFileSync(join(home, "inner.log"), "utf8"));
      assert.equal(readFileSync(join(home, "inner.log"), "utf8"), "");
      const state = read(".local/state/agents-kit/heavy-runs/state.json");
      assert.doesNotMatch(JSON.stringify([state, read("receipt")]), /step-\d\.log/);
      const { startedAt, command } = state.terminal[0];
      assert.deepEqual(Object.keys(command), ["pid", "group", "start"]);
      return {
        notices: read("observed").map(({ at, lastProgressAt, interval }: SilenceEvent) => [at - startedAt, lastProgressAt - startedAt, interval]),
        shape: [Object.keys(state), Object.keys(state.terminal[0]), Object.keys(read("receipt"))]
      };
    }));
    assert.deepEqual(runs.map(run => run.notices), [
      [[1_101_000, 801_000, 1]],
      [[300_000, 0, 1], [600_000, 0, 2], [900_000, 0, 3]]
    ]);
    assert.deepEqual(runs[0].shape, runs[1].shape);
  });
});

const PID = process.pid + 100;
const root = `${PID} ${process.pid} ${PID} S 00:01:00 start`;
const child = `${PID + 1} ${PID} ${PID} S 0:00.01 child`;

interface Scenario {
  samples: string[];
  nestedQueue?(): boolean;
  onStall?(quiet: () => boolean): void;
  tick?(ms: number, file: string): void;
  clock?(ms: number): ReturnType<typeof time>;
  until?: number;
  opaque?: boolean;
  lag?: number[];
}

async function scenario(t: TestContext, { samples, tick, clock = time, until = 300_000, opaque, onStall, nestedQueue, lag = [] }: Scenario) {
  const home = fixture(t);
  const file = join(home, "phase");
  writeFileSync(file, "");
  const events: SilenceEvent[] = [];
  const controller = new AbortController();
  let elapsed = 0;
  let index = 0;
  await observe({
    id: "run", phase: onStall ? "direct" : "queued", onStall, started: time(0), signal: controller.signal, sources: opaque ? [file, -1] : [file],
    command: { pid: PID, group: PID, start: "start" }, nestedQueue,
    inspect: async () => {
      elapsed += lag[index] ?? 0;
      const sample = samples[index++];
      if (!sample) throw new Error("inspection denied");
      return sample;
    },
    now: () => clock(elapsed),
    publish: event => { if (event) events.push(event); },
    sleep: async ms => {
      elapsed += ms;
      tick?.(elapsed, file);
      if (elapsed > until) controller.abort();
    }
  });
  return events.map(({ activity, interval, lastProgressAt }) => [activity, interval, lastProgressAt - START]);
}

describe("activity of the observed command", { concurrency: true }, () => {
  test("a queue probe failure disables recovery even after queue detection resumes", async t => {
    let elapsed = 0;
    const events = await scenario(t, {
      samples: Array(5).fill(root), until: 1_050_000,
      tick(ms, file) {
        elapsed = ms;
        if (ms === 450_000) writeFileSync(file, "progress");
      },
      nestedQueue() {
        if (elapsed === 1000 || elapsed === 450_000) throw new Error("unreadable queue");
        return elapsed === 100_000;
      },
      onStall() { assert.fail("uncertain queue attribution"); }
    });
    assert.deepEqual(events, [["insufficient", 1, 100_000], ["insufficient", 1, 450_000], ["inactive", 2, 450_000]]);
  });

  test("nested activity during shutdown or after observation ends prevents replay", async t => {
    for (const duringShutdown of [true, false]) {
      let nested = false;
      let repeatIf: (() => boolean) | undefined;
      await scenario(t, {
        samples: Array(5).fill(root), until: 901_000,
        nestedQueue: () => nested,
        onStall(quiet) {
          assert.ok(quiet());
          repeatIf = quiet;
          nested = duringShutdown;
        }
      });
      nested = !duringShutdown;
      assert.equal(repeatIf?.(), false);
    }
  });

  test("only sustained isolated inactivity survives the final process and output checks", async t => {
    const alone = [root, root, root, root, root];
    const peer = root + "\n" + child.replace(` ${PID} `, ` ${process.pid} `);
    const candidates: Scenario[] = [
      { samples: alone, opaque: true },
      { samples: alone, until: 600_000 },
      { samples: alone, tick(ms, file) { if (ms === 500_000) writeFileSync(file, "progress"); } },
      { samples: alone, clock: ms => time(ms < 20_000 ? ms : ms + 100_000) },
      { samples: ["", ...alone] },
      { samples: [root + "\n" + child, ...alone] },
      { samples: Array(5).fill(peer) }
    ];
    for (const final of ["", root + "\n" + child, root.replace("start", "later"), root.replace("01:00", "01:01")]) {
      candidates.push({ samples: [...alone.slice(0, 4), final] });
    }
    for (const options of candidates) {
      await scenario(t, { until: 900_000, ...options, onStall: () => assert.fail("ambiguous stall") });
    }
    let count = 0;
    await scenario(t, { samples: [...alone, root, root], until: 1_200_000, onStall: () => count++ });
    assert.equal(count, 1);
  });

  test("a slow baseline inspection is not a polling gap", async t => {
    let count = 0;
    await scenario(t, { samples: Array(7).fill(root), lag: [3000], until: 1_200_000, onStall: () => count++ });
    assert.equal(count, 1);
  });

  test("recovery survives slow samples but not a suspension", async t => {
    const cases: [number, Partial<Scenario>][] = [
      [1, { lag: Array(7).fill(5000) }],
      [0, { lag: Array(7).fill(6500) }],
      [0, { clock: ms => time(ms < 20_000 ? ms : ms + 3000) }]
    ];
    for (const [expected, options] of cases) {
      let count = 0;
      await scenario(t, { samples: Array(7).fill(root), until: 1_200_000, ...options, onStall: () => count++ });
      assert.equal(count, expected, JSON.stringify(options));
    }
  });

  test("a quiet child uses CPU, a new descendant appears, then the same tree goes idle", async t => {
    const busy = child.replace("0:00.01", "0:00.02");
    const forked = [root, busy, `${PID + 2} ${PID + 1} ${PID} S 1-01:03:00 grandchild`].join("\n");
    const events = await scenario(t, {
      samples: [[root, child].join("\n"), [root, busy].join("\n"), forked, forked], until: 900_000
    });
    assert.deepEqual(events, [["working-cpu", 1, 0], ["working-child", 2, 0], ["inactive", 3, 0]]);
  });

  test("a sibling writing another log and using CPU cannot reset this phase", async t => {
    const sibling = `${PID + 2} ${process.pid} ${PID} S 1:00.01 sibling`;
    assert.deepEqual(await scenario(t, {
      samples: [root, root + "\n" + sibling, root + "\n" + sibling.replace("1:00.01", "2:55.51")],
      tick: (ms, file) => { if (ms === 299_000) writeFileSync(file + ".other", "private"); },
      until: 600_000
    }), [["inactive", 1, 0], ["inactive", 2, 0]]);
  });

  test("rotation starts fresh, then a missing log rules out inactivity", async t => {
    assert.deepEqual(await scenario(t, {
      samples: [root, root, root, root],
      tick: (ms, file) => {
        if (ms === 200_000) {
          renameSync(file, file + ".old");
          writeFileSync(file, "");
        }
        if (ms === 900_000) rmSync(file);
      },
      until: 1_100_000
    }), [["insufficient", 1, 200_000], ["inactive", 2, 200_000], ["insufficient", 3, 200_000]]);
  });

  const uncertain: Record<string, Scenario> = {
    "missing baseline": { samples: ["", root] },
    "denied inspection": { samples: [root, ""] },
    "opaque output": { samples: [root, root], opaque: true },
    "zombie": { samples: [root, root.replace(" S ", " Z ")] },
    "regressing CPU": { samples: [root, root.replace("00:01:00", "00:00:59")] },
    "reused leader": { samples: [root, root.replace("start", "later")] },
    "reused child": { samples: [root + "\n" + child, root + "\n" + child.replace("child", "later")] },
    "reparented child": { samples: [root + "\n" + child, root + "\n" + child.replace(` ${PID} `, ` ${process.pid} `)] },
    "suspended polling": { samples: [root, root], clock: ms => time(ms < 20_000 ? ms : ms + 100_000) },
    "wall clock jump": { samples: [root, root], clock: ms => ({ mono: ms, wall: START + ms + (ms < 20_000 ? 0 : 100_000) }) }
  };
  for (const [reason, options] of Object.entries(uncertain)) {
    test(`${reason} leaves insufficient evidence`, async t => {
      assert.deepEqual(await scenario(t, options), [["insufficient", 1, 0]]);
    });
  }
});
