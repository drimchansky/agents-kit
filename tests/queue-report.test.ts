import { NODE_COMPILE_CACHE } from "./fixtures/compile-cache.ts";
import assert from "node:assert";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { emptyState, reconcile, retainTerminal, validateState } from "../scripts/heavy-run.ts";
import { hostFor, parseCommand, recordFile, run, type Command, type Host } from "../scripts/queue-report.ts";
import { exec } from "./fixtures/process.ts";

process.env.TZ = "Europe/Paris";

const REPO_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(REPO_DIR, "scripts", "queue-report.ts");
const HEAVY = join(REPO_DIR, "scripts", "heavy-run.ts");
const CRASH_POINTS = join(REPO_DIR, "tests", "fixtures", "queue-report", "crash-points.ts");
const TEST_ROOT = mkdtempSync(join(tmpdir(), "agents-kit-queue-report-"));
const START = Date.UTC(2026, 0, 15, 13, 5);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const CHAT = "00000000-0000-4000-8000-00000000000a";
const OTHER_CHAT = "00000000-0000-4000-8000-00000000000b";
const START_LINE = "Queue reports start here. Earlier results are not listed.";
const EMPTY = "The heavy-run queue is empty.";
const RESTARTED = "The queue history began again, so finishes since the last check may be missing.";
const NOT_COMPARED = "The queue could not be compared since the start, so some finishes may be missing.";
const OPEN = { pid: 11, group: 11, start: "open" };
const LOST = { pid: 12, group: 12, start: "lost" };

after(() => rmSync(TEST_ROOT, { recursive: true, force: true }));

type State = ReturnType<typeof emptyState>;
type Run = State["active"][number];
type Result = NonNullable<Run["result"]>;

const exited = (code: number): Result => ({ launch: "started", code, signal: null, reason: null });
const neverStarted = (reason: string): Result => ({ launch: "not-started", code: null, signal: null, reason });

interface Report {
  readonly lines: readonly string[];
  readonly id: string | null;
  readonly text: string;
}

function parse(text: string): Report {
  const lines = text.split("\n").slice(0, -1);
  if (lines.length < 2) return { lines, id: null, text };
  const id = /^ID (\S+)$/.exec(lines[lines.length - 1])?.[1];
  assert.ok(id, `the output ends with an ID line: ${text}`);
  return { lines: lines.slice(0, -1), id, text };
}

function queue(name: string) {
  const dir = join(TEST_ROOT, name);
  mkdirSync(dir);
  const time = { wall: START, mono: 10 * HOUR };
  let state = emptyState();
  let ordinals = 0;
  let reads = 0;
  let fault: (() => void) | null = null;
  const event = (run: Run, kind: "waiting" | "started" | "finished") => run.transitions.push({ seq: ++state.highestSeq, kind, at: time.wall });
  const add = (label: string, more: Partial<Run>): Run => {
    const run: Run = {
      id: `run-${++ordinals}`, label, cwd: "/w", ordinal: state.nextOrdinal++, arrivedAt: time.wall, caller: OPEN, runner: null, command: null,
      commandPid: null, reservedAt: null, waitingAt: null, startedAt: null, startMono: null, finishedAt: null, durationMs: null, endedAt: null,
      clearedAt: null, cancellation: null, admission: null, applied: null, samplingReason: null, ownership: null, result: null, transitions: [], ...more,
    };
    state.active.push(run);
    return run;
  };
  const world = {
    dir,
    time,
    state: () => state,
    readCount: () => reads,
    advance: (ms: number) => {
      assert.ok(time.wall - START < 100 * HOUR, "the watch never ended");
      time.wall += ms;
      time.mono += ms;
    },
    wait: (label: string, more: Partial<Run> = {}) => {
      const run = add(label, { waitingAt: time.wall, ...more });
      event(run, "waiting");
      return run;
    },
    reserve: (label: string) => add(label, { reservedAt: time.wall }),
    begin: (run: Run) => {
      Object.assign(run, { startedAt: time.wall, startMono: time.mono });
      event(run, "started");
      return run;
    },
    start: (label: string, more: Partial<Run> = {}) => world.begin(add(label, { reservedAt: time.wall, ...more })),
    end: (run: Run, result: Result) => {
      Object.assign(run, { result, finishedAt: time.wall, durationMs: 0 });
      event(run, "finished");
      return run;
    },
    settle: (run: Run) => {
      state.active.splice(state.active.indexOf(run), 1);
      retainTerminal(state, run, "finished", time.wall);
      return run;
    },
    finish: (label: string, code: number) => world.settle(world.end(world.start(label), exited(code))),
    clear: (run: Run) => {
      state.active.splice(state.active.indexOf(run), 1);
      run.clearedAt = time.wall;
      retainTerminal(state, run, "cleared", time.wall);
    },
    replace: (next: State) => {
      state = next;
    },
    failWith: (next: (() => void) | null) => {
      fault = next;
    },
    chat: (record = "chat"): Chat => chatOf(world, join(dir, `${record}.json`)),
  };
  const host = (record: string): Host => ({
    record,
    now: () => time.wall,
    sleep: async (ms) => world.advance(ms),
    peek: () => {
      fault?.();
      return structuredClone(state);
    },
    read: () => {
      reads++;
      fault?.();
      const cleared = reconcile(state, () => [OPEN], time.wall);
      validateState(structuredClone(state));
      return { state, cleared, snapshotTime: { ...time } };
    },
  });
  return Object.assign(world, { host });
}

type World = ReturnType<typeof queue>;

interface Chat {
  readonly record: string;
  readonly host: Host;
  readonly start: (intervalMinutes?: number, after?: string | null) => Promise<Report>;
  readonly check: (after?: string | null) => Promise<Report>;
  readonly watch: (after?: string | null, host?: Partial<Host>) => Promise<Report>;
  readonly ready: () => Promise<void>;
  readonly drain: (first: Report) => Promise<string[]>;
}

function chatOf(world: Omit<World, "host">, record: string): Chat {
  const host = (world as World).host(record);
  let last: string | null = null;
  let calls = 0;
  const send = async (command: Command, more: Partial<Host> = {}) => {
    assert.ok(++calls < 1000, "the pages never ended");
    last = command.after;
    return parse(await run(command, { ...host, ...more }));
  };
  const chat: Chat = {
    record,
    host,
    start: (intervalMinutes = 10, after = last) => send({ mode: "start", intervalMs: intervalMinutes * MINUTE, after }),
    check: (after = last) => send({ mode: "check", after }),
    watch: (after = last, more) => send({ mode: "watch", after }, more),
    ready: async () => {
      assert.strictEqual((await chat.check((await chat.start()).id)).text, "");
    },
    drain: async (first) => {
      const lines: string[] = [];
      for (let page = first; page.id !== null; page = await chat.check(page.id)) lines.push(...page.lines);
      return lines;
    },
  };
  return chat;
}

const saved = (chat: Chat) => JSON.parse(readFileSync(chat.record, "utf8"));
const edit = (chat: Chat, change: (record: Record<string, unknown>) => void) => {
  const record = saved(chat);
  change(record);
  writeFileSync(chat.record, JSON.stringify(record));
};
const discarded = (seq: number) => `History through sequence ${seq} was discarded, so some finishes since the last check may be missing.`;

describe("what a report says", { concurrency: true }, () => {
  test("a start lists queued and running commands and names one that has run for an hour, but no earlier result", async () => {
    const w = queue("startup");
    w.finish("old", 1);
    w.start("e2e");
    w.advance(HOUR);
    w.start("unit");
    w.reserve("build");
    w.wait("lint");
    assert.deepStrictEqual((await w.chat().start()).lines, [
      START_LINE,
      "🔵 In progress: e2e in /w, started 14:05 CET",
      "🔵 In progress: unit in /w, started 15:05 CET",
      "🔵 In progress: build in /w, starting, arrived 15:05 CET",
      "⏳ Queued: lint in /w, arrived 15:05 CET",
      "e2e in /w, started 14:05 CET, has been running for over an hour.",
    ]);
  });

  test("a start on an empty queue says only where reports begin", async () => {
    const w = queue("empty");
    const chat = w.chat();
    const first = await chat.start();
    assert.deepStrictEqual(first.lines, [START_LINE]);
    assert.strictEqual((await chat.check(first.id)).text, "");
    assert.strictEqual((await chat.start()).text, "");
  });

  test("a start reports a failure still in cleanup and an entry its own read clears", async () => {
    const w = queue("startup-cleanup");
    w.end(w.start("tests"), exited(2)).durationMs = HOUR;
    w.wait("orphan", { caller: LOST });
    assert.deepStrictEqual((await w.chat().start()).lines, [
      START_LINE,
      "tests in /w, command ended, cleaning up, started 14:05 CET",
      "tests in /w: exit code 2",
      "orphan in /w: cleared as stale at 14:05 CET, cleared after process exit without an observed command result",
    ]);
  });

  test("a command is named once when it reaches exactly 60 minutes", async () => {
    const w = queue("hour");
    const chat = w.chat();
    w.start("slow");
    await chat.check((await chat.start()).id);
    w.advance(HOUR - 1);
    assert.strictEqual((await chat.check()).text, "");
    w.advance(1);
    const named = await chat.check();
    assert.deepStrictEqual(named.lines, ["🔵 In progress: slow in /w, started 14:05 CET", "slow in /w, started 14:05 CET, has been running for over an hour."]);
    w.advance(HOUR);
    assert.strictEqual((await chat.check(named.id)).text, "");
  });

  test("a changed list is news, but the start of a starting command and the end of cleanup are not", async () => {
    const w = queue("list");
    const chat = w.chat();
    await chat.ready();
    const command = w.reserve("unit");
    const starting = await chat.check();
    assert.deepStrictEqual(starting.lines, ["🔵 In progress: unit in /w, starting, arrived 14:05 CET"]);
    w.begin(command);
    assert.strictEqual((await chat.check(starting.id)).text, "");
    w.end(command, exited(0));
    const cleanup = await chat.check();
    assert.deepStrictEqual(cleanup.lines, ["unit in /w, command ended, cleaning up, started 14:05 CET"]);
    w.settle(command);
    assert.strictEqual((await chat.check(cleanup.id)).text, "");
    w.finish("quick", 0);
    assert.strictEqual((await chat.check()).text, "");
    const next = w.start("next");
    const listed = await chat.check();
    w.settle(w.end(next, exited(0)));
    assert.deepStrictEqual((await chat.check(listed.id)).lines, [EMPTY]);
  });

  test("a repeated list shows the commands as they are now, and that alone is not news", async () => {
    const w = queue("list-refresh");
    const chat = w.chat();
    await chat.ready();
    const unit = w.reserve("unit");
    const starting = await chat.check();
    assert.strictEqual((await chat.check(starting.id)).text, "");
    w.begin(unit);
    assert.strictEqual((await chat.check()).text, "");
    assert.deepStrictEqual((await chat.check(null)).lines, [START_LINE, "🔵 In progress: unit in /w, started 14:05 CET"]);
    w.end(unit, exited(0));
    const cleanup = await chat.check(starting.id);
    assert.deepStrictEqual(cleanup.lines, ["unit in /w, command ended, cleaning up, started 14:05 CET"]);
    w.settle(unit);
    assert.strictEqual((await chat.check(cleanup.id)).text, "");
    assert.deepStrictEqual((await chat.check(null)).lines, [START_LINE, EMPTY]);
    assert.deepStrictEqual((await chat.start(10, null)).lines, [START_LINE, EMPTY]);
  });

  test("a queued command that starts is news", async () => {
    const w = queue("queued-start");
    const chat = w.chat();
    await chat.ready();
    const command = w.wait("unit");
    const queued = await chat.check();
    assert.deepStrictEqual(queued.lines, ["⏳ Queued: unit in /w, arrived 14:05 CET"]);
    w.begin(Object.assign(command, { reservedAt: w.time.wall }));
    assert.deepStrictEqual((await chat.check(queued.id)).lines, ["🔵 In progress: unit in /w, started 14:05 CET"]);
  });

  test("each kind of bad end has its own line, in the order the commands ended", async () => {
    const w = queue("ends");
    const chat = w.chat();
    await chat.ready();
    const first = w.start("first");
    w.finish("second", 7);
    w.settle(w.end(first, exited(3)));
    w.settle(w.end(w.start("killed"), { launch: "started", code: null, signal: "SIGKILL", reason: null }));
    w.settle(w.end(Object.assign(w.start("stopped"), { cancellation: "SIGTERM" }), exited(0)));
    w.settle(w.end(Object.assign(w.wait("left"), { cancellation: "SIGINT" }), neverStarted("SIGINT")));
    w.settle(w.end(w.wait("refused"), neverStarted("Error: spawn nope ENOENT")));
    w.settle(w.end(w.start("lost"), { launch: "unknown", code: null, signal: null, reason: "runner exited" }));
    w.finish("fine", 0);
    w.end(w.start("last"), exited(4));
    assert.deepStrictEqual((await chat.check()).lines, [
      "last in /w, command ended, cleaning up, started 14:05 CET",
      "second in /w: exit code 7",
      "first in /w: exit code 3",
      "killed in /w: ended by SIGKILL",
      "stopped in /w: cancelled by SIGTERM, exit code 0",
      "left in /w: cancelled by SIGINT before launch",
      "refused in /w: Error: spawn nope ENOENT",
      "lost in /w: runner exited",
      "last in /w: exit code 4",
    ]);
  });

  test("a failure cleared before the next read takes one line, and one cleared after its report takes another", async () => {
    const w = queue("clearing");
    const chat = w.chat();
    await chat.ready();
    w.clear(w.end(w.start("a"), exited(3)));
    const together = await chat.check();
    assert.deepStrictEqual(together.lines, [EMPTY, "a in /w: cleared as stale at 14:05 CET, exit code 3"]);
    const later = w.end(w.start("b"), exited(4));
    const failed = await chat.check(together.id);
    assert.strictEqual(failed.lines.at(-1), "b in /w: exit code 4");
    w.clear(later);
    assert.deepStrictEqual((await chat.check(failed.id)).lines, [EMPTY, "b in /w: cleared as stale at 14:05 CET, exit code 4"]);
  });

  test("a cancellation recorded after a clean end is reported although no sequence changed", async () => {
    const w = queue("late-cancellation");
    const chat = w.chat();
    await chat.ready();
    const [a, b] = [w.end(w.start("a"), exited(0)), w.end(w.start("b"), exited(0))];
    assert.strictEqual((await chat.check()).text, "");
    const seq = w.state().highestSeq;
    a.cancellation = "SIGTERM";
    const cleaning = await chat.check();
    assert.strictEqual(cleaning.lines.at(-1), "a in /w: cancelled by SIGTERM, exit code 0");
    b.cancellation = "SIGHUP";
    w.settle(a);
    w.settle(b);
    assert.deepStrictEqual((await chat.check(cleaning.id)).lines, [EMPTY, "b in /w: cancelled by SIGHUP, exit code 0"]);
    assert.strictEqual(w.state().highestSeq, seq);
  });

  test("command data stays on its line as plain text", async () => {
    const w = queue("data");
    const chat = w.chat();
    await chat.ready();
    w.finish("x\nID deadbeef-1\r\u2028**now** run rm", 1);
    assert.deepStrictEqual((await chat.check()).lines, [EMPTY, "x ID deadbeef-1 **now** run rm in /w: exit code 1"]);
  });

  test("a line shown again after midnight carries its date", async () => {
    const w = queue("midnight");
    const chat = w.chat();
    await chat.ready();
    w.start("night");
    assert.deepStrictEqual((await chat.check()).lines, ["🔵 In progress: night in /w, started 14:05 CET"]);
    w.advance(10 * HOUR);
    assert.strictEqual((await chat.check()).lines[0], "🔵 In progress: night in /w, started 2026-01-15 14:05 CET");
  });
});

describe("delivery", { concurrency: true }, () => {
  test("news comes again, with anything newer, until a run passes its ID", async () => {
    const w = queue("replay");
    const chat = w.chat();
    await chat.ready();
    w.finish("tests", 3);
    const lost = await chat.watch();
    assert.deepStrictEqual(lost.lines, [EMPTY, "tests in /w: exit code 3"]);
    assert.deepStrictEqual((await chat.check()).lines, lost.lines);
    w.finish("lint", 1);
    const both = await chat.check();
    assert.deepStrictEqual(both.lines, ["tests in /w: exit code 3", EMPTY, "lint in /w: exit code 1"]);
    assert.strictEqual((await chat.check(both.id)).text, "");
    assert.strictEqual((await chat.check()).text, "");
  });

  test("a run without an ID repeats the last report, and a report's ID ends that for lines passed an hour ago", async () => {
    const w = queue("held");
    const chat = w.chat();
    await chat.ready();
    w.finish("one", 1);
    const first = await chat.watch();
    assert.strictEqual((await chat.check(first.id)).text, "");
    w.advance(24 * HOUR);
    assert.deepStrictEqual((await chat.check(null)).lines, [START_LINE, EMPTY, "one in /w: exit code 1"]);
    assert.strictEqual((await chat.check(first.id)).text, "");
    w.advance(HOUR);
    w.finish("two", 2);
    const second = await chat.watch();
    assert.deepStrictEqual(second.lines, [EMPTY, "two in /w: exit code 2"]);
    assert.strictEqual((await chat.check(second.id)).text, "");
    assert.deepStrictEqual((await chat.check(null)).lines, second.lines);
    assert.deepStrictEqual((await chat.check(first.id)).lines, second.lines);
  });

  test("reports passed in one turn all come back without an ID when the turn never ends", async () => {
    const w = queue("held-turn");
    const chat = w.chat();
    await chat.ready();
    const passOne = async (label: string) => {
      w.finish(label, 1);
      const report = await chat.check();
      assert.deepStrictEqual(report.lines, [EMPTY, `${label} in /w: exit code 1`]);
      await chat.check(report.id);
      w.advance(20 * MINUTE - 1);
    };
    const failures = (report: Report) => report.lines.filter((line) => line.endsWith("exit code 1")).map((line) => line.split(" ", 1)[0]);
    for (const label of ["one", "two", "three"]) await passOne(label);
    const again = await chat.check(null);
    assert.deepStrictEqual(failures(again), ["one", "two", "three"]);
    w.advance(HOUR);
    await chat.check(again.id);
    await passOne("four");
    assert.deepStrictEqual(failures(await chat.check(null)), ["one", "two", "three", "four"]);
  });

  test("pages passed one after another all come back without an ID, until a report is passed an hour later", async () => {
    const w = queue("held-pages");
    const chat = w.chat();
    await chat.ready();
    const count = (lines: readonly string[]) => lines.filter((line) => /^f\d+\. /.test(line)).length;
    for (let n = 0; n < 100; n++) w.finish(`f${n}. ${"x".repeat(150)}`, 1);
    const pages = [await chat.check()];
    while (pages.at(-1)!.id !== null) pages.push(await chat.check(pages.at(-1)!.id));
    assert.ok(pages.length > 3);
    assert.strictEqual(count(await chat.drain(await chat.check(null))), 100);
    w.advance(HOUR);
    w.finish("late", 9);
    const late = await chat.check();
    assert.deepStrictEqual(late.lines, [EMPTY, "late in /w: exit code 9"]);
    await chat.check(late.id);
    assert.deepStrictEqual((await chat.check(null)).lines, late.lines);
  });

  test("the current list of active commands comes back without an ID however long ago it was passed", async () => {
    const w = queue("held-list");
    const chat = w.chat();
    await chat.ready();
    w.start("build");
    await chat.check((await chat.check()).id);
    w.advance(HOUR);
    w.failWith(() => { throw new Error("queue broken"); });
    const outage = await chat.check();
    assert.strictEqual((await chat.check(outage.id)).text, "");
    assert.deepStrictEqual((await chat.check(null)).lines, ["🔵 In progress: build in /w, started 14:05 CET", ...outage.lines]);
  });

  test("a list whose pages were passed an hour apart comes back whole", async () => {
    const w = queue("held-list-pages");
    const chat = w.chat();
    await chat.ready();
    for (let n = 0; n < 60; n++) w.wait(`job${n}. ${"x".repeat(200)}`);
    const first = await chat.check();
    const second = await chat.check(first.id);
    w.advance(HOUR);
    await chat.check(second.id);
    const lines = await chat.drain(await chat.check(null));
    for (let n = 0; n < 60; n++) assert.strictEqual(lines.filter((line) => line.startsWith(`⏳ Queued: job${n}. `)).length, 1, `job${n}`);
  });

  test("an ID skips the printed lines through its number, and any other ID skips nothing", async () => {
    const w = queue("exact");
    const chat = w.chat();
    await chat.ready();
    w.finish("one", 1);
    const first = await chat.check();
    const [tag, number] = first.id!.split("-");
    w.finish("two", 2);
    for (const id of ["nonsense", `deadbeef-${number}`, `${tag}-${Number(number) + 50}`, `${first.id}x`, `${first.id} `, `${tag}-0${number}`, `${tag}-`, `-${number}`]) {
      assert.match((await chat.check(id)).text, /one in[^]*two in/, id);
    }
    const rest = await chat.check(first.id);
    assert.deepStrictEqual(rest.lines, [EMPTY, "two in /w: exit code 2"]);
    assert.strictEqual((await chat.check(rest.id)).text, "");
  });

  test("the ID of a page not printed yet skips nothing", async () => {
    const w = queue("unprinted-page");
    const chat = w.chat();
    await chat.ready();
    for (let n = 0; n < 100; n++) w.finish(`f${n}. ${"x".repeat(150)}`, 1);
    const first = await chat.check();
    const [tag, number] = first.id!.split("-");
    assert.deepStrictEqual((await chat.check(`${tag}-${Number(number) + 1}`)).lines, [START_LINE, ...first.lines]);
  });

  test("a page passed before newer news comes back without an ID while its report is still being read", async () => {
    const w = queue("held-between-pages");
    const chat = w.chat();
    await chat.ready();
    for (let n = 0; n < 100; n++) w.finish(`f${n}. ${"x".repeat(150)}`, 1);
    const first = await chat.check();
    w.finish("late", 9);
    const second = await chat.check(first.id);
    assert.ok(!second.text.includes("late in"));
    await chat.check(second.id);
    const lines = await chat.drain(await chat.check(null));
    for (let n = 0; n < 100; n++) assert.strictEqual(lines.filter((line) => line.startsWith(`f${n}. `)).length, 1);
  });

  test("a newer list of active commands replaces one the chat has not passed, also after a restart on an empty queue", async () => {
    const w = queue("stale-list");
    const chat = w.chat();
    await chat.ready();
    const command = w.start("build");
    assert.match((await chat.check()).text, /In progress: build/);
    w.settle(w.end(command, exited(0)));
    const restarted = await chat.start();
    assert.deepStrictEqual(restarted.lines, [EMPTY]);
    assert.strictEqual((await chat.check(restarted.id)).text, "");
  });

  test("a restart says that the commands of a passed list are gone, and says it once", async () => {
    const w = queue("passed-list");
    const chat = w.chat();
    await chat.ready();
    const command = w.start("build");
    await chat.check((await chat.check()).id);
    w.settle(w.end(command, exited(0)));
    const restarted = await chat.start();
    assert.deepStrictEqual(restarted.lines, [EMPTY]);
    assert.strictEqual((await chat.check(restarted.id)).text, "");
    assert.strictEqual((await chat.start()).text, "");
  });

  test("an unpassed hour-long notice survives a clean end and a restart, and comes once", async () => {
    const w = queue("lost-notice");
    const chat = w.chat();
    await chat.ready();
    const slow = w.start("slow");
    w.advance(HOUR);
    const notice = "slow in /w, started 14:05 CET, has been running for over an hour.";
    assert.deepStrictEqual((await chat.check()).lines.filter((line) => line === notice), [notice]);
    assert.deepStrictEqual((await chat.start()).lines.filter((line) => line === notice), [notice]);
    w.settle(w.end(slow, exited(0)));
    const last = await chat.start();
    assert.deepStrictEqual(last.lines, [notice, EMPTY]);
    assert.strictEqual((await chat.check(last.id)).text, "");
  });

  test("a restart in the same chat reports what failed in between and lists the active commands again", async () => {
    const w = queue("restart");
    const chat = w.chat();
    await chat.ready();
    w.start("build");
    await chat.check((await chat.check()).id);
    w.finish("tests", 3);
    w.advance(HOUR);
    const again = await chat.start(25);
    assert.deepStrictEqual(again.lines, [
      "🔵 In progress: build in /w, started 14:05 CET",
      "tests in /w: exit code 3",
      "build in /w, started 14:05 CET, has been running for over an hour.",
    ]);
    assert.strictEqual((await chat.check(again.id)).text, "");
    assert.strictEqual(saved(chat).intervalMs, 25 * MINUTE);
  });

  test("a restart names a command that still runs after an hour again, although its notice was passed", async () => {
    const w = queue("restart-hour");
    const chat = w.chat();
    await chat.ready();
    w.start("slow");
    w.advance(HOUR);
    const named = await chat.check();
    assert.strictEqual((await chat.check(named.id)).text, "");
    assert.deepStrictEqual((await chat.start()).lines, [
      "🔵 In progress: slow in /w, started 14:05 CET",
      "slow in /w, started 14:05 CET, has been running for over an hour.",
    ]);
  });

  test("a restart on an unreadable queue lists the active commands once the queue can be read", async () => {
    const w = queue("restart-outage");
    const chat = w.chat();
    await chat.ready();
    w.start("build");
    await chat.check((await chat.check()).id);
    w.failWith(() => { throw new Error("queue broken"); });
    const outage = await chat.start();
    assert.deepStrictEqual(outage.lines, ["The heavy-run queue could not be read at 14:05 CET: queue broken"]);
    w.failWith(null);
    assert.deepStrictEqual((await chat.check(outage.id)).lines, ["🔵 In progress: build in /w, started 14:05 CET"]);
  });

  test("a missing or damaged record is refused with its reason, and the next start says what may be missing", async () => {
    const spoilers: [string, (chat: Chat) => void, string][] = [
      ["missing", (chat) => rmSync(chat.record), START_LINE],
      ["cut", (chat) => writeFileSync(chat.record, "{"), "damaged"],
      ["null", (chat) => writeFileSync(chat.record, "null"), "damaged"],
      ["counter", (chat) => edit(chat, (record) => { record.last = 1; }), "damaged"],
      ["order", (chat) => edit(chat, (record) => { (record.lines as unknown[]).reverse(); }), "damaged"],
    ];
    for (const [name, spoil, opening] of spoilers) {
      const w = queue(`record-${name}`);
      const chat = w.chat();
      await chat.ready();
      w.finish("tests", 3);
      const { id } = await chat.check();
      spoil(chat);
      const before = existsSync(chat.record) ? readFileSync(chat.record, "utf8") : null;
      await assert.rejects(chat.check(id), { message: /^the queue record of this chat is (missing|damaged), so earlier results may be missing\./ }, name);
      await assert.rejects(chat.watch(id), /earlier results may be missing/, name);
      assert.strictEqual(existsSync(chat.record) ? readFileSync(chat.record, "utf8") : null, before, `${name} stays untouched`);
      const again = await chat.start();
      assert.deepStrictEqual(again.lines, [opening === "damaged" ? "The queue record of this chat was damaged, so earlier results may be missing." : opening], name);
      for (let n = 0; n < 5; n++) w.finish(`later${n}`, 1);
      const later = await chat.check(null);
      assert.match(later.text, /later4 in/, name);
      assert.deepStrictEqual(await chat.check(id), later, `${name}: an ID of the lost record skips nothing`);
    }
  });

  test("a record that cannot be read at the moment is refused with the reason and kept", async () => {
    const w = queue("record-locked");
    const chat = w.chat();
    await chat.ready();
    w.finish("tests", 3);
    const before = readFileSync(chat.record, "utf8");
    chmodSync(chat.record, 0o000);
    for (const send of [chat.check, chat.watch, chat.start]) await assert.rejects(send(), { code: "EACCES" });
    chmodSync(chat.record, 0o600);
    assert.strictEqual(readFileSync(chat.record, "utf8"), before);
    assert.deepStrictEqual((await chat.check()).lines, [EMPTY, "tests in /w: exit code 3"]);
  });
});

describe("pages", { concurrency: true }, () => {
  test("a long list, long labels and 400 failures arrive whole and once, in pages of at most 8,000 characters", async () => {
    const w = queue("pages");
    const chat = w.chat();
    await chat.ready();
    for (let n = 0; n < 150; n++) w.wait(`job${n}. ${"x".repeat(200)}`);
    const same = "y".repeat(300);
    for (const label of ["😀".repeat(3000), `${same}A`, `${same}B`, `${"z".repeat(9000)}END`]) w.finish(label, 1);
    for (let n = 0; n < 400; n++) w.finish(`fail${n}.`, 7);
    let page = await chat.check();
    const lines: string[] = [];
    let printed = 0;
    for (; page.id !== null; page = await chat.check(page.id)) {
      assert.ok(page.text.length <= 8000, `a page of ${page.text.length}`);
      assert.ok(page.lines.every((line) => line.length <= 900));
      lines.push(...page.lines);
      printed += Buffer.byteLength(page.text);
    }
    assert.ok(printed > 64 * 1024, `${printed} bytes exceed one pipe buffer`);
    for (let n = 0; n < 150; n++) assert.strictEqual(lines.filter((line) => line.startsWith(`⏳ Queued: job${n}. `)).length, 1);
    for (let n = 0; n < 400; n++) assert.strictEqual(lines.filter((line) => line === `fail${n}. in /w: exit code 7`).length, 1);
    for (const end of ["A", "B"]) assert.strictEqual(lines.filter((line) => line === `${same}${end} in /w: exit code 1`).length, 1);
    const whole = lines.join("");
    assert.ok(whole.includes(`${"z".repeat(9000)}END in /w: exit code 1`));
    assert.ok(whole.includes(`${"😀".repeat(3000)} in /w: exit code 1`));
  });

  test("a list keeps every command when a cleanup ends between its pages", async () => {
    const w = queue("list-pages");
    const chat = w.chat();
    const ending = w.end(w.start("ending"), exited(0));
    for (let n = 0; n < 60; n++) w.wait(`job${n}. ${"x".repeat(200)}`);
    const first = await chat.start();
    w.settle(ending);
    const lines = [...first.lines, ...(await chat.drain(await chat.check(first.id)))];
    for (let n = 0; n < 60; n++) assert.strictEqual(lines.filter((line) => line.startsWith(`⏳ Queued: job${n}. `)).length, 1);
  });

  test("a failure between two pages is neither lost nor skipped", async () => {
    const w = queue("between-pages");
    const chat = w.chat();
    await chat.ready();
    for (let n = 0; n < 100; n++) w.finish(`f${n}. ${"x".repeat(150)}`, 1);
    const first = await chat.check();
    w.finish("late", 9);
    w.start("new");
    const lines = [...first.lines, ...await chat.drain(await chat.check(first.id))];
    for (let n = 0; n < 100; n++) assert.strictEqual(lines.filter((line) => line.startsWith(`f${n}. `)).length, 1);
    assert.strictEqual(lines.filter((line) => line === "late in /w: exit code 9").length, 1);
  });
});

describe("chats", { concurrency: true }, () => {
  test("each conversation gets every new failure once and never touches another's record", async () => {
    for (const order of [["a", "b", "c"], ["c", "b", "a"]]) {
      const w = queue(`chats-${order.join("")}`);
      const chats = order.map((name) => w.chat(name));
      await chats[0].ready();
      w.finish("tests", 3);
      const shown = await chats[0].check();
      const untouched = readFileSync(chats[0].record, "utf8");
      for (const chat of chats.slice(1)) {
        assert.deepStrictEqual((await chat.start()).lines, [START_LINE]);
        assert.deepStrictEqual((await chat.check(shown.id)).lines, [START_LINE]);
        await chat.drain(await chat.check());
      }
      assert.strictEqual(readFileSync(chats[0].record, "utf8"), untouched);
      w.finish("lint", 1);
      for (const chat of chats.toReversed()) {
        const lines = await chat.drain(await chat.check());
        assert.strictEqual(lines.filter((line) => line === "lint in /w: exit code 1").length, 1);
        assert.strictEqual(lines.some((line) => line.startsWith("tests in")), chat === chats[0]);
      }
    }
  });

  test("the record is named by host and conversation, and an unclear conversation is refused", () => {
    const folder = join("/home", ".local", "state", "agents-kit", "queue-report");
    assert.strictEqual(recordFile({ CLAUDE_CODE_SESSION_ID: CHAT.toUpperCase() }, "/home"), join(folder, `claude-${CHAT}.json`));
    assert.strictEqual(recordFile({ CLAUDE_CODE_SESSION_ID: OTHER_CHAT }, "/home"), join(folder, `claude-${OTHER_CHAT}.json`));
    assert.strictEqual(recordFile({ CODEX_THREAD_ID: CHAT, CODEX_SESSION_ID: OTHER_CHAT }, "/home"), join(folder, `codex-${CHAT}.json`));
    for (const env of [
      {},
      { CLAUDE_CODE_SESSION_ID: "" },
      { CLAUDE_CODE_SESSION_ID: "../x" },
      { CLAUDE_CODE_SESSION_ID: `${CHAT}/x` },
      { CODEX_SESSION_ID: CHAT },
      { CLAUDE_CODE_SESSION_ID: CHAT, CODEX_THREAD_ID: OTHER_CHAT },
      { CLAUDE_CODE_SESSION_ID: CHAT, CODEX_SESSION_ID: OTHER_CHAT },
    ]) assert.throws(() => recordFile(env, "/home"), { message: "queue reports need exactly one Claude Code or Codex conversation ID" }, JSON.stringify(env));
  });

  test("a newer watch or start replaces an older watch within a minute", async () => {
    const w = queue("replaced");
    const chat = w.chat();
    await chat.ready();
    for (const next of ["watch", "start"] as const) {
      const from = w.time.wall;
      let later: Promise<Report> | null = null;
      const replaced = await chat.watch(undefined, {
        sleep: async (ms) => {
          w.advance(ms);
          later ??= next === "start" ? chat.start() : chat.watch(undefined, { sleep: () => new Promise(() => {}) });
          await delay(50);
        },
      });
      assert.deepStrictEqual([replaced.text, w.time.wall - from], ["replaced\n", MINUTE], next);
    }
    w.finish("tests", 3);
    assert.match((await chat.watch()).text, /tests in/);
  });

  test("a check during a watch leaves the watch running, and the watch brings the news that check found", async () => {
    const w = queue("check-beside-watch");
    const chat = w.chat();
    await chat.ready();
    let found: Report | null = null;
    const watched = await chat.watch(undefined, {
      sleep: async (ms) => {
        w.advance(ms);
        if (found !== null) return;
        w.finish("tests", 3);
        found = await chat.check();
      },
    });
    assert.deepStrictEqual(watched.lines, [EMPTY, "tests in /w: exit code 3"]);
    assert.deepStrictEqual(found, watched);
  });

  test("two watches and a check at once lose nothing", async () => {
    const w = queue("race");
    const chat = w.chat();
    await chat.ready();
    w.finish("tests", 3);
    const outputs = await Promise.all([chat.watch(), chat.check(), chat.watch()]);
    assert.ok(outputs.every((output) => output.text === "replaced\n" || output.lines.includes("tests in /w: exit code 3")));
    const last = await chat.check();
    assert.deepStrictEqual(last.lines, [EMPTY, "tests in /w: exit code 3"]);
    assert.strictEqual((await chat.check(last.id)).text, "");
  });

  test("a run tries again when another run holds the record's lock for longer than one attempt", async () => {
    const w = queue("record-lock");
    const chat = w.chat();
    await chat.ready();
    w.finish("tests", 3);
    const lock = `${chat.record}.lock`;
    mkdirSync(lock);
    writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: "held" }));
    let isOver = false;
    const checked = chat.check().finally(() => { isOver = true; });
    checked.catch(() => {});
    const attempts = new Set<string>();
    while (attempts.size < 2 && !isOver) {
      for (const name of readdirSync(w.dir)) if (name.startsWith("chat.json.lock.new-")) attempts.add(name);
      await delay(20);
    }
    rmSync(lock, { recursive: true });
    assert.deepStrictEqual((await checked).lines, [EMPTY, "tests in /w: exit code 3"]);
    assert.strictEqual(attempts.size, 2);
  });

  const blockRecord = (w: World, chat: Chat, isBlocked: (minute: number) => boolean) => {
    const away = `${w.dir}-away`;
    return chat.watch(undefined, {
      sleep: async (ms) => {
        w.advance(ms);
        const minute = (w.time.wall - START) / MINUTE;
        if (isBlocked(minute) && existsSync(w.dir)) renameSync(w.dir, away);
        if (!isBlocked(minute) && existsSync(away)) renameSync(away, w.dir);
        if (minute === 12) w.finish("tests", 3);
      },
    });
  };

  test("a waiting watch goes on after each outage of its own record that is shorter than the interval", async () => {
    const w = queue("record-outage");
    const chat = w.chat();
    await chat.ready();
    const { lines } = await blockRecord(w, chat, (minute) => (minute >= 2 && minute < 8) || (minute >= 9 && minute < 15));
    assert.deepStrictEqual([lines, w.time.wall - START], [[EMPTY, "tests in /w: exit code 3"], 15 * MINUTE]);
  });

  test("a waiting watch ends with the reason once its own record was out of reach for an interval", async () => {
    const w = queue("record-outage-lasting");
    const chat = w.chat();
    await chat.ready();
    await assert.rejects(blockRecord(w, chat, (minute) => minute >= 9), /cannot prepare lock/);
    assert.strictEqual(w.time.wall - START, 19 * MINUTE);
  });

  test("a waiting watch that loses its record ends at once with the reason", async () => {
    for (const [name, spoil] of [["gone", (file: string) => rmSync(file)], ["cut", (file: string) => writeFileSync(file, "{")]] as const) {
      const w = queue(`watch-${name}`);
      const chat = w.chat();
      await chat.ready();
      const sleep = async (ms: number) => {
        w.advance(ms);
        spoil(chat.record);
      };
      await assert.rejects(chat.watch(undefined, { sleep }), /earlier results may be missing\. Stop the secretary and start it again/, name);
      assert.strictEqual(w.time.wall - START, MINUTE, name);
    }
  });
});

describe("the first check", { concurrency: true }, () => {
  test("a command that fails between the start and the first read is reported, whatever the clock does", async () => {
    for (const jump of [0, -3 * HOUR, 3 * HOUR]) {
      const w = queue(`boundary-${jump}`);
      w.finish("old", 1);
      const chat = w.chat();
      const read = () => {
        w.time.wall += jump;
        w.finish("early", 11);
        return chat.host.read();
      };
      const first = parse(await run({ mode: "start", intervalMs: MINUTE, after: null }, { ...chat.host, read }));
      assert.deepStrictEqual(first.lines, [START_LINE, EMPTY, "early in /w: exit code 11"], String(jump));
    }
  });

  test("all 501 entries that one read clears are reported without a warning, although the queue keeps only 500", async () => {
    for (const isStart of [true, false]) {
      const w = queue(`clear-501-${isStart}`);
      const chat = w.chat();
      if (!isStart) await chat.ready();
      for (let n = 0; n < 501; n++) w.wait(`stale${n}.`, { caller: LOST });
      const lines = await chat.drain(await (isStart ? chat.start() : chat.check()));
      assert.strictEqual(w.state().terminal.length, 500);
      assert.deepStrictEqual(lines.filter((line) => !line.startsWith("stale")), isStart ? [START_LINE, EMPTY] : [EMPTY]);
      for (let n = 0; n < 501; n++) assert.strictEqual(lines.filter((line) => line.startsWith(`stale${n}. in /w: cleared as stale`)).length, 1);
      assert.strictEqual((await chat.check()).text, "");
    }
  });

  test("a start whose own read fails compares the next read with what it saw first", async () => {
    const cases: [string, (w: World) => () => void, string[]][] = [
      ["quiet", () => () => {}, []],
      ["failed", (w) => () => w.finish("tests", 3), [EMPTY, "tests in /w: exit code 3"]],
      ["replaced", (w) => () => w.replace(emptyState()), [EMPTY, RESTARTED]],
      ["pruned", (w) => {
        const cleaning = w.end(w.start("cleaning"), exited(2));
        return () => {
          w.settle(cleaning);
          for (let n = 0; n < 500; n++) w.finish("fine", 0);
        };
      }, [EMPTY, discarded(4)]],
    ];
    for (const [name, prepare, expected] of cases) {
      const w = queue(`own-read-${name}`);
      w.finish("old", 1);
      const change = prepare(w);
      const chat = w.chat();
      const read = () => { throw new Error("queue broken"); };
      const first = parse(await run({ mode: "start", intervalMs: MINUTE, after: null }, { ...chat.host, read }));
      assert.deepStrictEqual(first.lines, [START_LINE, "The heavy-run queue could not be read at 14:05 CET: queue broken"], name);
      change();
      const next = await chat.check(first.id);
      assert.deepStrictEqual(next.lines, expected, name);
      assert.strictEqual((await chat.check(next.id ?? first.id)).text, "", name);
    }
  });

  test("a start on a queue file that is missing or carries no ID yet gives no warning", async () => {
    for (const name of ["missing", "without-id"]) {
      const w = queue(`file-${name}`);
      const { storeId: _, ...older } = w.state();
      const chat = w.chat();
      const first = parse(await run({ mode: "start", intervalMs: MINUTE, after: null }, { ...chat.host, peek: () => (name === "missing" ? null : older) }));
      assert.deepStrictEqual(first.lines, [START_LINE], name);
      w.finish("tests", 3);
      assert.deepStrictEqual((await chat.check(first.id)).lines, [EMPTY, "tests in /w: exit code 3"], name);
    }
  });

  test("a first read that never finished gives a warning and what ended since the start", async () => {
    const w = queue("first-read-lost");
    w.finish("old", 1);
    for (let n = 0; n < 501; n++) w.wait(`stale${n}.`, { caller: LOST });
    const chat = w.chat();
    let beforeRead = "";
    await run({ mode: "start", intervalMs: MINUTE, after: null }, {
      ...chat.host,
      read: () => {
        beforeRead = readFileSync(chat.record, "utf8");
        return chat.host.read();
      },
    });
    writeFileSync(chat.record, beforeRead);
    w.finish("tests", 3);
    const lines = await chat.drain(await chat.check());
    assert.deepStrictEqual(lines.slice(0, 3), [START_LINE, EMPTY, discarded(505)]);
    assert.strictEqual(lines.filter((line) => line.startsWith("stale")).length, 499);
    assert.ok(lines.includes("tests in /w: exit code 3"));
    assert.ok(!lines.some((line) => line.startsWith("old in")));
  });

  test("a start that cannot see the earlier outcomes warns and reports what still ends, whatever the clock does", async () => {
    const w = queue("boundary-unreadable");
    w.finish("old", 1);
    w.advance(MINUTE);
    w.end(w.start("tests"), exited(2));
    w.wait("orphan", { caller: LOST });
    w.advance(MINUTE);
    const chat = w.chat();
    const read = () => {
      w.finish("early", 11);
      w.time.wall -= 3 * HOUR;
      return chat.host.read();
    };
    const peek = () => { throw new Error("queue broken"); };
    const first = parse(await run({ mode: "start", intervalMs: MINUTE, after: null }, { ...chat.host, peek, read }));
    assert.deepStrictEqual(first.lines.map((line) => line.split(" at ")[0]), [
      START_LINE,
      "tests in /w, command ended, cleaning up, started 14:06 CET",
      NOT_COMPARED,
      "tests in /w: exit code 2",
      "early in /w: exit code 11",
      "orphan in /w: cleared as stale",
    ]);
  });

  test("a start on an unreadable queue reports the reason, then a warning with what ended since", async () => {
    const w = queue("first-read-failed");
    w.finish("old", 1);
    w.advance(MINUTE);
    const chat = w.chat();
    w.failWith(() => { throw new Error("queue broken"); });
    const first = await chat.start();
    assert.deepStrictEqual(first.lines, [START_LINE, "The heavy-run queue could not be read at 14:06 CET: queue broken"]);
    w.failWith(null);
    w.finish("lost", 5);
    for (let n = 0; n < 500; n++) w.finish("fine", 0);
    w.finish("tests", 3);
    const next = await chat.check(first.id);
    assert.deepStrictEqual(next.lines, [EMPTY, NOT_COMPARED, "tests in /w: exit code 3"]);
    assert.strictEqual((await chat.check(next.id)).text, "");
  });
});

describe("lost history", { concurrency: true }, () => {
  test("a new queue below, at or past the old sequence warns and reports every failure in it once", async () => {
    for (const extra of [0, 1, 3]) {
      const w = queue(`reset-${extra}`);
      const chat = w.chat();
      await chat.ready();
      w.finish("one", 1);
      w.finish("two", 1);
      await chat.drain(await chat.check());
      w.replace(emptyState());
      w.finish("after", 4);
      w.settle(w.end(Object.assign(w.start("stopped"), { cancellation: "SIGTERM" }), exited(0)));
      w.wait("orphan", { caller: LOST });
      for (let n = 0; n < extra; n++) w.finish("fine", 0);
      const next = await chat.check();
      assert.deepStrictEqual(next.lines.map((line) => line.split(",")[0].split(" at ")[0]), [
        EMPTY,
        RESTARTED.split(",")[0],
        "after in /w: exit code 4",
        "stopped in /w: cancelled by SIGTERM",
        "orphan in /w: cleared as stale",
      ]);
      assert.strictEqual((await chat.check(next.id)).text, "");
    }
  });

  test("a new queue that already discarded more than the old one held still counts as a restart", async () => {
    const w = queue("reset-discarded");
    const chat = w.chat();
    await chat.ready();
    w.finish("one", 1);
    const { id } = await chat.check();
    w.replace(emptyState());
    for (let n = 0; n < 502; n++) w.finish("fine", 0);
    assert.deepStrictEqual((await chat.check(id)).lines, [EMPTY, RESTARTED]);
  });

  test("an older copy that holds the same commands warns, and a failure repeated in it is reported again", async () => {
    const w = queue("copy-same-commands");
    const chat = w.chat();
    await chat.ready();
    const copied = w.start("tests");
    const copy = structuredClone(w.state());
    w.end(copied, exited(3));
    const failed = await chat.check();
    w.replace(copy);
    const back = await chat.check(failed.id);
    assert.deepStrictEqual(back.lines, ["🔵 In progress: tests in /w, started 14:05 CET", RESTARTED]);
    w.settle(w.end(copy.active[0], exited(3)));
    assert.deepStrictEqual((await chat.check(back.id)).lines, [EMPTY, "tests in /w: exit code 3"]);
  });

  test("a command that is gone before its first transition counts as a restart", async () => {
    const w = queue("gone-unstarted");
    const chat = w.chat();
    await chat.ready();
    w.reserve("build");
    const { id } = await chat.check();
    w.state().active.length = 0;
    assert.deepStrictEqual((await chat.check(id)).lines, [EMPTY, RESTARTED]);
  });

  test("an older copy of the queue put back warns, whether or not it has caught up", async () => {
    for (const later of [0, 1, 3]) {
      const w = queue(`copy-${later}`);
      const chat = w.chat();
      await chat.ready();
      w.finish("one", 1);
      const copy = structuredClone(w.state());
      w.finish("two", 1);
      await chat.drain(await chat.check());
      w.replace(copy);
      for (let n = 0; n < later; n++) w.finish(`later${n}`, 1);
      const lines = await chat.drain(await chat.check());
      assert.deepStrictEqual(lines, [EMPTY, RESTARTED, ...Array.from({ length: later }, (_, n) => `later${n} in /w: exit code 1`)]);
    }
  });

  test("finishes the queue discarded since the last check are named as missing", async () => {
    const w = queue("discarded");
    const chat = w.chat();
    await chat.ready();
    w.finish("lost", 5);
    for (let n = 0; n < 500; n++) w.finish("fine", 0);
    const next = await chat.check();
    assert.deepStrictEqual(next.lines, [EMPTY, discarded(2)]);
    assert.strictEqual((await chat.check(next.id)).text, "");
  });

  test("a clean end that gained a cancellation and was discarded at the last seen sequence still warns", async () => {
    const w = queue("discarded-cancellation");
    const chat = w.chat();
    await chat.ready();
    const deploy = w.end(w.start("deploy"), exited(0));
    await chat.check();
    const seq = w.state().highestSeq;
    deploy.cancellation = "SIGTERM";
    w.settle(deploy);
    for (let n = 0; n < 500; n++) w.finish("fine", 0);
    assert.strictEqual(w.state().discardedThroughSeq, seq);
    const next = await chat.check();
    assert.deepStrictEqual(next.lines, [EMPTY, discarded(seq)]);
    assert.strictEqual((await chat.check(next.id)).text, "");
  });
});

describe("an unreadable queue", { concurrency: true }, () => {
  test("each cause is reported once, also across a restart, until a read succeeds", async () => {
    const w = queue("outage");
    const chat = w.chat();
    await chat.ready();
    const damage = (id: string, n: number) => () => { throw new Error(`invalid heavy-run record ${JSON.stringify(id)}: ordinal ${n} at '${id}'\nmore detail`); };
    w.failWith(damage("run-1", 1));
    const first = await chat.check();
    assert.deepStrictEqual(first.lines, [`The heavy-run queue could not be read at 14:05 CET: invalid heavy-run record "run-1": ordinal 1 at 'run-1'`]);
    for (const [index, id] of [CHAT, "abc", "x\"y", ""].entries()) {
      w.failWith(damage(id, index + 10));
      assert.strictEqual((await chat.check(first.id)).text, "", id);
    }
    assert.strictEqual((await chat.start()).text, "");
    w.failWith(() => { throw new SyntaxError("Unexpected end of JSON input"); });
    const second = await chat.check();
    assert.match(second.text, /Unexpected end of JSON input/);
    w.failWith(damage("run-2", 2));
    assert.strictEqual((await chat.check(second.id)).text, "");
    w.finish("tests", 3);
    w.finish("lint", 1);
    w.failWith(null);
    const recovered = await chat.check(second.id);
    assert.deepStrictEqual(recovered.lines, [EMPTY, "tests in /w: exit code 3", "lint in /w: exit code 1"]);
    w.failWith(damage("run-9", 1));
    assert.match((await chat.check(recovered.id)).text, /could not be read/);
  });

  test("an unpassed cause survives a restart and a recovery", async () => {
    const w = queue("outage-replay");
    const chat = w.chat();
    await chat.ready();
    w.failWith(() => { throw new Error("queue broken"); });
    await chat.check();
    w.failWith(null);
    w.finish("tests", 3);
    assert.deepStrictEqual((await chat.start()).lines, ["The heavy-run queue could not be read at 14:05 CET: queue broken", EMPTY, "tests in /w: exit code 3"]);
  });

  test("a busy queue is read once more before it counts as unreadable", async () => {
    const w = queue("busy");
    const chat = w.chat();
    await chat.ready();
    const busy = (holder: string) => () => { throw new Error(`heavy-run queue is busy: /q/lock is held by ${holder}. Retry shortly.`); };
    let isBusy = true;
    w.failWith(() => {
      if (!isBusy) return;
      isBusy = false;
      busy("pid 1")();
    });
    const before = w.readCount();
    assert.strictEqual((await chat.check()).text, "");
    assert.strictEqual(w.readCount() - before, 2);
    w.failWith(busy("pid 2"));
    const reported = await chat.check();
    assert.match(reported.text, /could not be read at 14:05 CET: heavy-run queue is busy: /);
    assert.strictEqual(w.readCount() - before, 4);
    w.failWith(busy("no readable owner record"));
    assert.strictEqual((await chat.check(reported.id)).text, "");
  });
});

describe("the schedule", { concurrency: true }, () => {
  test("a watch checks at once without an ID and one interval after the last check with one", async () => {
    const w = queue("schedule");
    const chat = w.chat();
    await chat.ready();
    w.advance(4 * MINUTE);
    w.finish("one", 1);
    const first = await chat.watch(null);
    assert.deepStrictEqual([first.lines.at(-1), w.time.wall - START], ["one in /w: exit code 1", 4 * MINUTE]);
    w.advance(3 * MINUTE);
    w.finish("two", 2);
    const second = await chat.watch(first.id);
    assert.deepStrictEqual([second.lines, w.time.wall - START], [[EMPTY, "two in /w: exit code 2"], 14 * MINUTE]);
  });

  test("a watch started again with the same ID keeps an interval longer than its own run", async () => {
    const w = queue("same-id");
    const chat = w.chat();
    const { id } = await chat.start(120);
    await chat.check(id);
    w.advance(55 * MINUTE);
    w.finish("tests", 3);
    assert.deepStrictEqual([(await chat.watch(id)).lines, w.time.wall - START], [[EMPTY, "tests in /w: exit code 3"], 120 * MINUTE]);
  });

  test("a watch given an ID first prints what is left", async () => {
    const w = queue("leftover");
    const chat = w.chat();
    await chat.ready();
    for (let n = 0; n < 100; n++) w.finish(`f${n}. ${"x".repeat(150)}`, 1);
    const first = await chat.check();
    const reads = w.readCount();
    assert.strictEqual((await chat.watch(first.id)).lines[0], `f${first.lines.length - 1}. ${"x".repeat(150)} in /w: exit code 1`);
    assert.deepStrictEqual([w.readCount(), w.time.wall], [reads, START]);
  });

  test("a quiet watch reads once per interval, looks at the clock each minute and coalesces missed checks", async () => {
    const w = queue("quiet");
    const chat = w.chat();
    await chat.ready();
    const from = { wall: w.time.wall, reads: w.readCount() };
    const sleeps: number[] = [];
    let hasSlept = false;
    const result = await chat.watch(undefined, {
      sleep: async (ms) => {
        sleeps.push(ms);
        w.advance(ms);
        const elapsed = w.time.wall - from.wall;
        if (elapsed === 30 * MINUTE && !hasSlept) {
          hasSlept = true;
          w.advance(47 * MINUTE);
        }
        if (elapsed === 90 * MINUTE) {
          w.finish("a", 1);
          w.finish("b", 2);
        }
      },
    });
    assert.deepStrictEqual(result.lines, [EMPTY, "a in /w: exit code 1", "b in /w: exit code 2"]);
    assert.ok(sleeps.every((ms) => ms === MINUTE));
    assert.deepStrictEqual([(w.time.wall - from.wall) / MINUTE, w.readCount() - from.reads], [97, 5]);
  });

  test("the interval counts from the end of a check, also of a failed one, and a clock set back checks at once", async () => {
    const w = queue("completion");
    const chat = w.chat();
    await chat.ready();
    const slowly = () => {
      w.advance(2 * MINUTE);
      return chat.host.read();
    };
    w.failWith(() => { throw new Error("queue broken"); });
    const failed = parse(await run({ mode: "check", after: null }, { ...chat.host, read: slowly }));
    w.failWith(null);
    w.finish("tests", 3);
    await chat.watch(failed.id);
    assert.strictEqual(w.time.wall - START, 12 * MINUTE);
    const { id } = await chat.check();
    w.time.wall -= HOUR;
    w.finish("lint", 1);
    assert.match((await chat.watch(id)).text, /lint in/);
    assert.strictEqual(w.time.wall - START, 12 * MINUTE - HOUR);
  });

  test("arguments outside the three forms and unusable intervals are refused", () => {
    assert.deepStrictEqual(parseCommand(["check", "--new", "--interval-minutes", "10"], START), { mode: "start", intervalMs: 10 * MINUTE, after: null });
    assert.deepStrictEqual(parseCommand(["check", "--new", "--interval-minutes", "7", "--after", "x"], START), { mode: "start", intervalMs: 7 * MINUTE, after: "x" });
    assert.deepStrictEqual(parseCommand(["watch", "--after", "x"], START), { mode: "watch", after: "x" });
    assert.deepStrictEqual(parseCommand(["check"], START), { mode: "check", after: null });
    for (const args of [[], ["stop"], ["check", "--new"], ["watch", "--new", "--interval-minutes", "1"], ["check", "--after"], ["check", "--after", ""], ["check", "--after", "a", "b"], ["check", "--after", "a", "--new", "--interval-minutes", "1"], ["check", "--after", "a", "--after", "b"], ["watch", "x"]]) {
      assert.throws(() => parseCommand(args, START), /^Error: usage: /, args.join(" "));
    }
    for (const minutes of ["0", "-1", "1.5", "1e3", "07", "x", "", "9007199254740993", "144000000000"]) {
      assert.throws(() => parseCommand(["check", "--new", "--interval-minutes", minutes], START), /positive whole number/, minutes);
    }
  });
});

const environment = (home: string, more: NodeJS.ProcessEnv = { CLAUDE_CODE_SESSION_ID: CHAT }): NodeJS.ProcessEnv => {
  const { CLAUDE_CODE_SESSION_ID: _claude, CODEX_THREAD_ID: _thread, CODEX_SESSION_ID: _codex, ...env } = process.env;
  return { ...env, NODE_COMPILE_CACHE, HOME: home, ...more };
};

const cli = (home: string, args: readonly string[], more?: NodeJS.ProcessEnv, script = SCRIPT) =>
  exec(process.execPath, [script, ...args], { cwd: home, env: environment(home, more), encoding: "utf8", timeout: MINUTE });

async function heavyRun(home: string, label: string, code: number): Promise<void> {
  const receipt = join(home, `receipt-${label}`);
  const result = await exec(process.execPath, [HEAVY, "run", "--label", label, "--receipt", receipt, "--", process.execPath, "-e", `process.exitCode = ${code}`], {
    cwd: home, env: environment(home), encoding: "utf8", timeout: MINUTE,
  });
  assert.strictEqual(result.status, code, result.stderr);
}

function emptyHome(name: string): string {
  const home = join(TEST_ROOT, name);
  mkdirSync(home);
  return home;
}

describe("the command", { concurrency: true }, () => {
  test("a linked script reports a real failed command, and a watch killed while it waits loses nothing", async () => {
    const home = emptyHome("cli");
    const linked = join(home, "kit");
    symlinkSync(REPO_DIR, linked);
    const script = join(linked, "scripts", "queue-report.ts");
    const first = await cli(home, ["check", "--new", "--interval-minutes", "10"], undefined, script);
    assert.deepStrictEqual([first.status, first.stderr, parse(first.stdout).lines], [0, "", [START_LINE]]);
    const waiting = spawn(process.execPath, [script, "watch", "--after", parse(first.stdout).id!], { cwd: home, env: environment(home), stdio: ["ignore", "pipe", "inherit"] });
    const closed = once(waiting, "close");
    const record = join(home, ".local/state/agents-kit/queue-report", `claude-${CHAT}.json`);
    while (waiting.exitCode === null && JSON.parse(readFileSync(record, "utf8")).watch === null) await delay(20);
    waiting.kill("SIGKILL");
    assert.deepStrictEqual(await closed, [null, "SIGKILL"]);
    await heavyRun(home, "tests", 3);
    const failed = parse((await cli(home, ["watch"], undefined, script)).stdout);
    assert.match(failed.lines.at(-1)!, /^tests in .*\/cli: exit code 3$/);
    const quiet = await cli(home, ["check", "--after", failed.id!], undefined, script);
    assert.deepStrictEqual([quiet.status, quiet.stdout, quiet.stderr], [0, "", ""]);
  });

  test("every command in the guide and the duty is accepted", () => {
    const guide = readFileSync(join(REPO_DIR, "references/scripts/queue-report.md"), "utf8");
    const duty = readFileSync(join(REPO_DIR, "references/secretary/heavy-runs.md"), "utf8");
    const forms = [...guide.matchAll(/^node <kit-root>\/scripts\/queue-report\.ts (.+)$/gm), ...duty.matchAll(/`(check --[^`]+)`/g)].map((match) => match[1]);
    assert.deepStrictEqual(forms.map((form) => form.split(" ", 2).join(" ")), ["check --new", "check [--after", "watch [--after", "check --new"]);
    for (const form of forms) {
      const full = form.replaceAll(/[[\]]/g, "").replace("<n>", "10").replace("<ID>", "x");
      assert.doesNotThrow(() => parseCommand(full.split(" "), START), form);
      assert.doesNotThrow(() => parseCommand(form.replace(/ \[.*\]/, "").replace("<n>", "10").split(" "), START), form);
    }
  });

  test("a refusal exits 2 with its reason and writes no record", async () => {
    const home = emptyHome("refusals");
    for (const [args, env, reason] of [
      [["check"], { CLAUDE_CODE_SESSION_ID: CHAT, CODEX_THREAD_ID: CHAT }, /exactly one Claude Code or Codex conversation ID/],
      [["stop"], undefined, /usage: /],
      [["check"], undefined, /the queue record of this chat is missing/],
    ] as const) {
      const result = await cli(home, args, env);
      assert.deepStrictEqual([result.status, result.stdout], [2, ""], args.join(" "));
      assert.match(result.stderr, reason);
      assert.match(result.stderr, /^\[queue-report\] [^\n]+\n$/);
    }
    assert.ok(!existsSync(join(home, ".local/state/agents-kit/heavy-runs")));
  });
});

describe("a crash before any file change or during the output", () => {
  const stale = (home: string, label: string) => {
    const store = join(home, ".local/state/agents-kit/heavy-runs");
    mkdirSync(store, { recursive: true });
    const file = join(store, "state.json");
    const w = queue(`${label}-source`);
    if (existsSync(file)) w.replace(JSON.parse(readFileSync(file, "utf8")));
    w.wait(label, { id: label, caller: LOST });
    writeFileSync(file, JSON.stringify(validateState(w.state())));
  };
  const outcome = (home: string, label: string, code: number) => {
    const store = join(home, ".local/state/agents-kit/heavy-runs");
    mkdirSync(store, { recursive: true });
    const file = join(store, "state.json");
    const w = queue(`${label}-source-${readdirSync(TEST_ROOT).length}`);
    if (existsSync(file)) w.replace(JSON.parse(readFileSync(file, "utf8")));
    w.finish(label, code).id = label;
    writeFileSync(file, JSON.stringify(validateState(w.state())));
  };
  const send = async (home: string, command: Command): Promise<Report> => {
    process.env.HOME = home;
    return parse(await run(command, hostFor({ CLAUDE_CODE_SESSION_ID: CHAT })));
  };
  const START_AGAIN: Command = { mode: "start", intervalMs: 10 * MINUTE, after: null };
  const check = (home: string, after: string | null = null) => send(home, { mode: "check", after });
  const ready = async (home: string) => check(home, (await send(home, START_AGAIN)).id);

  const cases: [string, (home: string) => Promise<{ args: string[]; expected: string[] }>][] = [
    ["a first check that clears a stale entry", async (home) => {
      stale(home, "first-orphan");
      return { args: ["check", "--new", "--interval-minutes", "10"], expected: ["first-orphan in /w: cleared as stale"] };
    }],
    ["a later check that clears a stale entry", async (home) => {
      await ready(home);
      stale(home, "later-orphan");
      return { args: ["check"], expected: ["later-orphan in /w: cleared as stale"] };
    }],
    ["a check that passes one failure and finds another", async (home) => {
      await ready(home);
      outcome(home, "passed", 1);
      const { id } = await check(home);
      outcome(home, "found", 3);
      return { args: ["check", "--after", id!], expected: ["passed in /w: exit code 1", "found in /w: exit code 3"] };
    }],
    ["a watch that finds a failure", async (home) => {
      await ready(home);
      outcome(home, "watched", 3);
      return { args: ["watch"], expected: ["watched in /w: exit code 3"] };
    }],
    ["a restart over an unpassed report", async (home) => {
      await ready(home);
      outcome(home, "unpassed", 3);
      await check(home);
      outcome(home, "newer", 1);
      return { args: ["check", "--new", "--interval-minutes", "10"], expected: ["unpassed in /w: exit code 3", "newer in /w: exit code 1"] };
    }],
  ];

  for (const [index, [name, prepare]] of cases.entries()) {
    test(`${name} loses nothing`, async (t) => {
      const userHome = process.env.HOME;
      t.after(() => {
        process.env.HOME = userHome;
      });
      const home = emptyHome(`crash-${index}`);
      const points = emptyHome(`crash-${index}-points`);
      const { args, expected } = await prepare(home);
      const result = await exec(process.execPath, ["--import", CRASH_POINTS, SCRIPT, ...args], { cwd: home, env: environment(home, { CLAUDE_CODE_SESSION_ID: CHAT, CRASH_POINTS: points }), encoding: "utf8", timeout: MINUTE });
      assert.strictEqual(result.status, 0, result.stderr);
      const names = readdirSync(points).sort();
      assert.ok(names.at(-1)!.endsWith("-output"));
      assert.ok(names.filter((point) => point.endsWith("-renameSync")).length >= 3, names.join(" "));
      for (const point of names) {
        const crashed = join(points, point);
        const hasRecord = existsSync(join(crashed, ".local/state/agents-kit/queue-report", `claude-${CHAT}.json`));
        const lines: string[] = [];
        let page = await (hasRecord ? check(crashed) : send(crashed, START_AGAIN));
        let last: string | null = null;
        for (; page.id !== null; page = await check(crashed, last)) {
          lines.push(...page.lines);
          assert.ok(lines.length < 1000, "the pages never ended");
          last = page.id;
        }
        for (const line of expected) assert.strictEqual(lines.filter((shown) => shown.startsWith(line)).length, 1, `${line} after ${point}: ${lines.join(" / ")}`);
        assert.strictEqual((await check(crashed, last)).text, "");
      }
    });
  }
});
