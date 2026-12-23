import { NODE_COMPILE_CACHE } from "./fixtures/compile-cache.ts";
import assert from "node:assert";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Exit, run, type Host } from "../scripts/task-batch.ts";
import { exec } from "./fixtures/process.ts";

const SCRIPT = join(resolve(dirname(fileURLToPath(import.meta.url)), ".."), "scripts", "task-batch.ts");
const TEST_ROOT = mkdtempSync(join(tmpdir(), "agents-kit-task-batch-"));
const GROUP = "GROUP-SESSION";
const WINDOW = "GROUP-WINDOW";
const START = Date.UTC(2026, 0, 1, 12, 0, 0);
const CLAUDE_HOOKS = JSON.stringify({
  hooks: Object.fromEntries(["UserPromptSubmit", "Stop"].map((event) => [event, [{ hooks: [{ type: "command", command: "'/x/agterm-claude-status.sh' x" }] }]])),
});
const CODEX_HOOKS = ["user-prompt-submit", "stop"].map((event) => `command = "'/x/agterm-codex-status.sh' ${event}"`).join("\n");

const FAKE_AGTERMCTL = `#!${process.execPath}
const fs = require("node:fs");
const [state, calls] = [process.env.FAKE_AGTERM + "/state.json", process.env.FAKE_AGTERM + "/calls.jsonl"];
const args = process.argv.slice(2);
const input = args.includes("--stdin") ? fs.readFileSync(0, "utf8") : "";
const agterm = JSON.parse(fs.readFileSync(state, "utf8"));
const option = (name) => args[args.indexOf(name) + 1];
fs.appendFileSync(calls, JSON.stringify({ args, input }) + "\\n");
const reply = (result) => process.stdout.write(JSON.stringify({ ok: true, result }));
if (agterm.down) { process.stderr.write("error: agterm is not running"); process.exitCode = 1; }
else if (args[0] === "tree") {
  const sessions = option("--window") === agterm.window ? agterm.sessions : agterm.frontSessions;
  reply({ tree: { workspaces: [{ name: "Current", sessions }, { name: "Empty", sessions: [] }] } });
} else if (args[1] === "new") {
  const id = "NEW-" + agterm.sessions.length;
  agterm.sessions.push({ id, name: option("--name"), parent: option("--parent") });
  fs.writeFileSync(state, JSON.stringify(agterm));
  reply({ id, parent: option("--parent") });
} else {
  const session = agterm.sessions.find((candidate) => candidate.id === option("--target"));
  if (agterm.onType === "close") agterm.sessions.splice(agterm.sessions.indexOf(session), 1);
  else if (agterm.onType) Object.assign(session, { status: agterm.onType, statusChangedAt: 1 });
  fs.writeFileSync(state, JSON.stringify(agterm));
  reply({ id: session.id });
}
`;

const FAKE_AGENT = `#!${process.execPath}
process.stdout.write(JSON.stringify([require("node:path").basename(process.argv[1]), ...process.argv.slice(2)]));
`;

const BIN = join(TEST_ROOT, "bin");
mkdirSync(BIN);
for (const [name, source] of [["agtermctl", FAKE_AGTERMCTL], ["claude", FAKE_AGENT], ["codex", FAKE_AGENT]]) {
  writeFileSync(join(BIN, name), source);
  chmodSync(join(BIN, name), 0o755);
}

after(() => rmSync(TEST_ROOT, { recursive: true, force: true }));

interface FakeSession {
  readonly id: string;
  readonly name: string;
  readonly parent?: string;
  readonly status?: string;
  readonly statusChangedAt?: number;
}

interface FakeAgterm {
  window: string;
  sessions: FakeSession[];
  frontSessions: FakeSession[];
  onType: string | null;
  down: boolean;
}

interface Call {
  readonly args: string[];
  readonly input: string;
}

let created = 0;

function fixture(agterm: Partial<FakeAgterm> = {}) {
  const dir = join(TEST_ROOT, `case-${created++}`);
  const home = join(dir, "home");
  const repository = join(dir, "repository");
  for (const path of [join(home, ".claude"), join(home, ".codex"), repository]) mkdirSync(path, { recursive: true });
  writeFileSync(join(home, ".claude", "settings.json"), CLAUDE_HOOKS);
  writeFileSync(join(home, ".codex", "config.toml"), CODEX_HOOKS);
  const setAgterm = (change: Partial<FakeAgterm>) => {
    const state = { window: WINDOW, sessions: [{ id: GROUP, name: "group" }], frontSessions: [], onType: "active", down: false, ...agterm, ...change };
    writeFileSync(join(dir, "state.json"), JSON.stringify(state));
  };
  setAgterm({});
  writeFileSync(join(dir, "calls.jsonl"), "");
  const env: NodeJS.ProcessEnv = {
    HOME: home, PATH: `${BIN}${delimiter}/usr/bin${delimiter}/bin`, FAKE_AGTERM: dir, NODE_COMPILE_CACHE,
    TMPDIR: dir, AGTERM_SESSION_ID: GROUP, AGTERM_WINDOW_ID: WINDOW,
  };
  let now = START;
  const output: string[] = [];
  const host: Host = {
    env,
    now: () => now,
    sleep: async (ms) => { now += ms; },
    stdin: async () => "",
    write: (text) => { output.push(text); },
  };
  return {
    dir, home, repository, env, host, output, setAgterm,
    task: (name: string) => {
      const task = join(dir, "group", name);
      mkdirSync(task, { recursive: true });
      return task;
    },
    calls: (): Call[] => readFileSync(join(dir, "calls.jsonl"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)),
    opened: function () { return this.calls().filter(({ args }) => args[1] === "new"); },
  };
}

type Fixture = ReturnType<typeof fixture>;

function optionOf(call: Call, name: string): string {
  return call.args[call.args.indexOf(name) + 1];
}

async function refusal(work: Promise<void>): Promise<Exit> {
  try {
    await work;
  } catch (err) {
    assert.ok(err instanceof Exit, `expected a refusal, got ${err}`);
    return err;
  }
  throw new assert.AssertionError({ message: "expected a refusal" });
}

async function launched(kit: Fixture, args: readonly string[], brief = ""): Promise<string[]> {
  const stdin = brief === "" ? [] : ["--brief-stdin"];
  await run(["start", "--cwd", kit.repository, ...args, ...stdin], { ...kit.host, stdin: async () => brief });
  const typed = kit.calls().findLast(({ args: sent }) => sent[1] === "type");
  assert.ok(typed, "nothing was typed into the session");
  assert.ok(Buffer.byteLength(typed.input) < 1024, "the typed line exceeds a terminal's input limit");
  assert.match(typed.input, /^[^\n]+\n$/, "the launch is one submitted line");
  const agent = await exec("/bin/sh", ["-c", typed.input], { env: kit.env, encoding: "utf8" });
  assert.strictEqual(agent.stderr, "");
  return JSON.parse(agent.stdout);
}

describe("start", { concurrency: 8 }, () => {
  const launches: { name: string; args: string[]; brief?: string; expected: string[] }[] = [
    { name: "Claude plans", args: ["--stage", "plan"], expected: ["claude", "/plan-task TASK"] },
    { name: "Claude reviews", args: ["--stage", "review"], expected: ["claude", "/review-task TASK"] },
    { name: "Claude implements", args: ["--stage", "implement"], expected: ["claude", "/implement-task TASK"] },
    { name: "Claude with Codex executors plans without the executor flag", args: ["--stage", "plan", "--agent", "claude-codex"], expected: ["claude", "/plan-task TASK"] },
    { name: "Claude with Codex executors reviews without the executor flag", args: ["--stage", "review", "--agent", "claude-codex"], expected: ["claude", "/review-task TASK"] },
    {
      name: "Claude with Codex executors implements with the executor flag after the brief",
      args: ["--stage", "implement", "--agent", "claude-codex", "--model", "opus", "--effort", "xhigh"], brief: "Use the dev group.\n\nDon't touch prod.\n",
      expected: ["claude", "--model", "opus", "--effort", "xhigh", "/implement-task TASK Use the dev group. Don't touch prod. -e codex"],
    },
    { name: "Codex plans", args: ["--stage", "plan", "--agent", "codex"], expected: ["codex", "$plan-task TASK"] },
    { name: "Codex reviews", args: ["--stage", "review", "--agent", "codex"], expected: ["codex", "$review-task TASK"] },
    {
      name: "Codex implements with a model, an effort and a brief", args: ["--stage", "implement", "--agent", "codex", "--model", "gpt-6.3-astra", "--effort", "high"],
      brief: "Say \"done\" & stop; $HOME stays text", expected: ["codex", "--model", "gpt-6.3-astra", "-c", 'model_reasoning_effort="high"', "$implement-task TASK Say \"done\" & stop; $HOME stays text"],
    },
  ];
  for (const { name, args, brief, expected } of launches) {
    test(name, async () => {
      const kit = fixture();
      const task = kit.task("08-dialog");
      assert.deepStrictEqual(await launched(kit, ["--task", task, ...args], brief), expected.map((part) => part.replace("TASK", task)));
    });
  }

  test("a folder name with spaces and quotes reaches the agent and the session name intact", async () => {
    const kit = fixture();
    const task = kit.task(`08 it's a "dialog"`);
    assert.deepStrictEqual(await launched(kit, ["--task", task, "--stage", "implement"]), ["claude", `/implement-task ${JSON.stringify(task)}`]);
    assert.strictEqual(optionOf(kit.opened()[0], "--name"), `08 it's a "dialog"`);
  });

  test("the session opens in the background under the group's session, in the group's window and the task's repository", async () => {
    const kit = fixture({ frontSessions: [{ id: "OTHER", name: "08-dialog · plan", status: "active", statusChangedAt: 1 }] });
    await run(["start", "--task", kit.task("08-dialog"), "--stage", "plan", "--cwd", kit.repository], kit.host);
    const [opened] = kit.opened();
    assert.strictEqual(optionOf(opened, "--parent"), GROUP);
    assert.strictEqual(optionOf(opened, "--cwd"), kit.repository);
    assert.strictEqual(optionOf(opened, "--name"), "08-dialog · plan");
    assert.ok(opened.args.includes("--no-select"));
    for (const call of kit.calls()) assert.strictEqual(optionOf(call, "--window"), WINDOW, `${call.args[0]} left the group's window out`);
    assert.deepStrictEqual(kit.output, ["working: 08-dialog · plan\n"]);
  });

  test("a group session that is a companion opens the task beside itself and sees its siblings", async () => {
    const sessions = [{ id: "PARENT", name: "parent" }, { id: GROUP, name: "group", parent: "PARENT" }];
    const kit = fixture({ sessions });
    const task = kit.task("08-dialog");
    await run(["start", "--task", task, "--stage", "plan", "--cwd", kit.repository], kit.host);
    assert.strictEqual(optionOf(kit.opened()[0], "--parent"), "PARENT");
    assert.strictEqual((await refusal(run(["start", "--task", task, "--stage", "plan", "--cwd", kit.repository], kit.host))).code, 1);
  });

  test("an agent that never begins working leaves its session open and exits 1", async () => {
    const kit = fixture({ onType: null });
    const refused = await refusal(run(["start", "--task", kit.task("08-dialog"), "--stage", "implement", "--cwd", kit.repository], kit.host));
    assert.strictEqual(refused.code, 1);
    assert.match(refused.message, /"08-dialog" is open, but its agent didn't begin working within 60 seconds/);
    assert.strictEqual(kit.opened().length, 1);
    assert.deepStrictEqual(kit.output, []);
  });

  test("a session that closes before its agent works exits 1", async () => {
    const kit = fixture({ onType: "close" });
    const refused = await refusal(run(["start", "--task", kit.task("08-dialog"), "--stage", "implement", "--cwd", kit.repository], kit.host));
    assert.strictEqual(refused.code, 1);
    assert.match(refused.message, /closed before its agent began working/);
  });

  const companions: { name: string; session: Omit<FakeSession, "id">; stage: string; opens: boolean }[] = [
    { name: "a working session of the same stage", session: { name: "08-dialog", status: "active", statusChangedAt: 1 }, stage: "implement", opens: false },
    { name: "a stopped session of the same stage", session: { name: "08-dialog", status: "completed", statusChangedAt: 1 }, stage: "implement", opens: false },
    { name: "a working session of an earlier stage", session: { name: "08-dialog · plan", status: "active", statusChangedAt: 1 }, stage: "review", opens: false },
    { name: "an earlier stage's session with an open question", session: { name: "08-dialog · plan", status: "blocked", statusChangedAt: 1 }, stage: "review", opens: false },
    { name: "a session of a later stage", session: { name: "08-dialog", status: "completed", statusChangedAt: 1 }, stage: "review", opens: false },
    { name: "another task's working session", session: { name: "08-dialog-2", status: "active", statusChangedAt: 1 }, stage: "plan", opens: true },
  ];
  for (const { name, session, stage, opens } of companions) {
    test(`${name} ${opens ? "doesn't hold the task" : "keeps a second one from opening"}`, async () => {
      const kit = fixture({ sessions: [{ id: GROUP, name: "group" }, { id: "S1", parent: GROUP, ...session }] });
      const launch = run(["start", "--task", kit.task("08-dialog"), "--stage", stage, "--cwd", kit.repository], kit.host);
      if (opens) await launch;
      else assert.strictEqual((await refusal(launch)).code, 1);
      assert.strictEqual(kit.opened().length, opens ? 1 : 0);
    });
  }

  test("a plan already under way beside a stopped review session keeps a second session from opening", async () => {
    const kit = fixture({ sessions: group(companion("08-dialog · review", "completed")) });
    const task = kit.task("08-dialog");
    const args = ["start", "--task", task, "--stage", "implement", "--cwd", kit.repository];
    writePlan(task, { status: "executing", done: 1 });
    assert.match((await refusal(run(args, kit.host))).message, /"08-dialog · review" is still open and the plan is already executing/);
    assert.strictEqual(kit.opened().length, 0);
    writePlan(task, { status: "to-do" });
    await run(args, kit.host);
    assert.strictEqual(kit.opened().length, 1);
  });

  test("a session with the task's name elsewhere in the window doesn't hold the task", async () => {
    const kit = fixture({ sessions: [{ id: GROUP, name: "group" }, { id: "S1", name: "08-dialog", status: "active", statusChangedAt: 1 }] });
    await run(["start", "--task", kit.task("08-dialog"), "--stage", "implement", "--cwd", kit.repository], kit.host);
    assert.strictEqual(kit.opened().length, 1);
  });

  const missing: { name: string; agent: string; prepare: (kit: Fixture) => void; reason: RegExp }[] = [
    { name: "outside agterm", agent: "claude", prepare: (kit) => { delete kit.env.AGTERM_SESSION_ID; }, reason: /doesn't run inside agterm/ },
    { name: "without Claude Code's status hooks", agent: "claude-codex", prepare: (kit) => writeFileSync(join(kit.home, ".claude", "settings.json"), "{}"), reason: /hooks for Claude Code aren't installed/ },
    {
      name: "with a commented-out Codex status hook", agent: "codex",
      prepare: (kit) => writeFileSync(join(kit.home, ".codex", "config.toml"), CODEX_HOOKS.replaceAll("command", "# command")), reason: /hooks for Codex aren't installed/,
    },
    { name: "while agterm is down", agent: "claude", prepare: (kit) => kit.setAgterm({ down: true }), reason: /agterm is not running/ },
    { name: "from a session agterm doesn't list", agent: "claude", prepare: (kit) => kit.setAgterm({ sessions: [] }), reason: /doesn't hold this session/ },
  ];
  for (const { name, agent, prepare, reason } of missing) {
    test(`${name}, start names the missing part and opens nothing`, async () => {
      const kit = fixture();
      prepare(kit);
      await assert.rejects(run(["start", "--task", kit.task("08-dialog"), "--stage", "plan", "--agent", agent, "--cwd", kit.repository], kit.host), reason);
      assert.deepStrictEqual(kit.opened(), []);
    });
  }

  test("a dry run prints the launch and opens nothing", async () => {
    const kit = fixture();
    const task = kit.task("08-dialog");
    await run(["start", "--task", task, "--stage", "implement", "--agent", "claude-codex", "--cwd", kit.repository, "--dry-run"], kit.host);
    assert.deepStrictEqual(kit.output, [`session: 08-dialog\nfolder: ${kit.repository}\ncommand: claude '/implement-task ${task} -e codex'\n`]);
    assert.deepStrictEqual(kit.opened(), []);
  });
});

interface PlanShape {
  readonly status: string;
  readonly done?: number;
  readonly cause?: string;
}

const STEP_TITLES = ["Read the reasons", "Show the refusal reasons", "Cover the empty list"];

function writePlan(task: string, { status, done = 0, cause }: PlanShape): void {
  const steps = STEP_TITLES.map((title, index) => `### Step ${index + 1} — ${title}\n\n- [${index < done ? "x" : " "}] **What:** ${title}.\n- **Verify:** it shows.\n`);
  writeFileSync(join(task, "plan.md"), `# Dialog\n\n**Status:** ${status}\n\n## Steps\n\n${steps.join("\n")}`);
  const example = "## Notes\n\n**Cause:** not this one\n\n```\n## Blocked\n**Cause:** a fenced example\n```\n";
  if (cause !== undefined) writeFileSync(join(task, "result.md"), `# Result\n\n${example}\n## Blocked\n\n**Cause:** ${cause}\n**Tried:** a retry\n`);
}

const SEEN_LINE = /^seen: [0-9a-f]{8}(,[0-9a-f]{8})*$/;

function linesOf(output: string): { lines: string[]; seen: string } {
  assert.ok(output.endsWith("\n"));
  const lines = output.slice(0, -1).split("\n");
  const seen = lines.pop() ?? "";
  assert.match(seen, SEEN_LINE);
  return { lines, seen: seen.slice("seen: ".length) };
}

function companion(name: string, status?: string, minutesAgo = 0): FakeSession {
  return { id: `ID ${name}`, name, parent: GROUP, status, statusChangedAt: (START - minutesAgo * 60_000) / 1000 };
}

function group(...sessions: FakeSession[]): FakeSession[] {
  return [{ id: GROUP, name: "group" }, ...sessions];
}

describe("status", { concurrency: 8 }, () => {
  const PLAN = "08-dialog · plan";
  const REVIEW = "08-dialog · review";
  const WORK = "08-dialog";
  const cases: { name: string; plan?: PlanShape; sessions?: FakeSession[]; args?: string[]; expected: string }[] = [
    { name: "a working planning session", sessions: [companion(PLAN, "active")], expected: "working · planning" },
    { name: "a working review session", plan: { status: "to-do" }, sessions: [companion(REVIEW, "active")], expected: "working · plan review" },
    { name: "a working implementation shows its current step", plan: { status: "executing", done: 1 }, sessions: [companion(WORK, "active")], expected: "working · step 2 of 3: Show the refusal reasons" },
    { name: "a working implementation with every step checked", plan: { status: "executing", done: 3 }, sessions: [companion(WORK, "active")], expected: "working · final checks" },
    { name: "a planning session that stopped without a plan", sessions: [companion(PLAN, "completed")], expected: "waiting for you in its session · planning" },
    { name: "a planning session that stopped with a plan", plan: { status: "to-do" }, sessions: [companion(PLAN, "completed")], expected: "next · plan written, its review starts next" },
    { name: "a planning session with an open question after it wrote the plan", plan: { status: "to-do" }, sessions: [companion(PLAN, "blocked")], expected: "waiting for you in its session · planning" },
    { name: "a stopped review session", plan: { status: "to-do" }, sessions: [companion(REVIEW, "completed")], expected: "plan ready, waiting for your review" },
    { name: "a visited review session, whose status agterm cleared", plan: { status: "to-do" }, sessions: [companion(REVIEW)], expected: "plan ready, waiting for your review" },
    { name: "a review session with an open question", plan: { status: "to-do" }, sessions: [companion(REVIEW, "blocked")], expected: "waiting for you in its session · plan review" },
    { name: "a review session whose agent never started", plan: { status: "to-do" }, sessions: [{ id: "S1", name: REVIEW, parent: GROUP }], expected: "waiting for you in its session · plan review" },
    { name: "a stopped implementation", plan: { status: "executing", done: 2 }, sessions: [companion(WORK, "completed")], expected: "waiting for you in its session · step 3 of 3" },
    { name: "an implementation with an open question", plan: { status: "executing", done: 2 }, sessions: [companion(WORK, "blocked")], expected: "waiting for you in its session · step 3 of 3" },
    { name: "an implementation the user started in the review session", plan: { status: "executing", done: 1 }, sessions: [companion(REVIEW, "completed")], args: ["--stage", "review"], expected: "waiting for you in its session · step 2 of 3" },
    { name: "a blocked plan", plan: { status: "blocked", done: 1, cause: "the dev group has no test company" }, sessions: [companion(WORK, "completed")], expected: "blocked: the dev group has no test company" },
    { name: "a blocked plan without its session", plan: { status: "blocked", cause: "no company" }, args: ["--stage", "implement"], expected: "blocked: no company" },
    { name: "a blocked plan without a recorded cause", plan: { status: "blocked" }, sessions: [companion(WORK, "completed")], expected: "blocked: its result.md names no cause" },
    { name: "a blocked plan whose session works again", plan: { status: "blocked", done: 1, cause: "no company" }, sessions: [companion(WORK, "active")], expected: "working · step 2 of 3: Show the refusal reasons" },
    { name: "a finished plan", plan: { status: "done", done: 3 }, expected: "finished · done" },
    { name: "a parked plan whose session still runs a leftover server", plan: { status: "in-review", done: 3 }, sessions: [companion(WORK, "active", 50)], expected: "finished · in review" },
    { name: "a task that hasn't started", plan: { status: "to-do" }, args: ["--waits", "07-list, which isn't merged"], expected: "next · waits on 07-list, which isn't merged" },
    { name: "an approved plan that waits for a place beside its stopped review session", plan: { status: "to-do" }, sessions: [companion(REVIEW, "completed")], args: ["--waits", "a free place"], expected: "next · waits on a free place" },
    { name: "a waiting task whose user still works in its review session", plan: { status: "to-do" }, sessions: [companion(REVIEW, "active")], args: ["--waits", "a free place"], expected: "working · plan review" },
    { name: "an unfinished plan the batch hasn't started", plan: { status: "executing", done: 1 }, args: ["--waits", "a free place"], expected: "next · waits on a free place" },
    { name: "an executing plan without a session", plan: { status: "executing", done: 1 }, expected: "session closed · step 2 of 3" },
    { name: "a planning task without a session", args: ["--stage", "plan"], expected: "session closed · planning" },
    { name: "a closed implementation beside its old review session", plan: { status: "executing", done: 1 }, sessions: [companion(REVIEW, "completed")], args: ["--stage", "implement"], expected: "session closed · step 2 of 3" },
    { name: "a plan without a recognized status", plan: { status: "soon" }, sessions: [companion(WORK, "completed")], expected: "plan unreadable: its status isn't recognized" },
    { name: "two sessions of one task, where the later stage counts", plan: { status: "to-do" }, sessions: [companion(REVIEW, "completed"), companion(PLAN, "active")], expected: "plan ready, waiting for your review" },
    { name: "a working session quiet for 29 minutes", plan: { status: "executing" }, sessions: [companion(WORK, "active", 29)], expected: "working · step 1 of 3: Read the reasons" },
    { name: "a session under another parent", plan: { status: "executing" }, sessions: [{ ...companion(WORK, "active"), parent: "OTHER" }], expected: "session closed · step 1 of 3" },
  ];
  for (const { name, plan, sessions = [], args = [], expected } of cases) {
    test(name, async () => {
      const kit = fixture({ sessions: group(...sessions) });
      const task = kit.task("08-dialog");
      if (plan !== undefined) writePlan(task, plan);
      await run(["status", "--task", task, ...args], kit.host);
      assert.deepStrictEqual(linesOf(kit.output.join("")).lines, [`08-dialog — ${expected}`]);
    });
  }

  test("a working session without activity for 30 minutes shows since when", async () => {
    const kit = fixture({ sessions: group(companion(WORK, "active", 30), companion("09-panel", "active", 26 * 60)) });
    const tasks = [kit.task(WORK), kit.task("09-panel")];
    for (const task of tasks) writePlan(task, { status: "executing" });
    await run(["status", "--task", tasks[0], "--task", tasks[1]], kit.host);
    const [today, earlier] = linesOf(kit.output.join("")).lines;
    assert.match(today, /^08-dialog — working · step 1 of 3: Read the reasons · quiet since \d\d:\d\d$/);
    assert.match(earlier, / · quiet since \d{4}-\d\d-\d\d \d\d:\d\d$/);
  });

  test("a plan that can't be read", async () => {
    const kit = fixture();
    const task = kit.task("08-dialog");
    mkdirSync(join(task, "plan.md"));
    await run(["status", "--task", task], kit.host);
    assert.deepStrictEqual(linesOf(kit.output.join("")).lines, ["08-dialog — plan unreadable: EISDIR"]);
  });

  test("the lines keep the batch order, and a moved folder leaves the others readable", async () => {
    const kit = fixture({ sessions: group(companion("09-panel", "active")) });
    const [dialog, panel] = [kit.task("08-dialog"), kit.task("09-panel")];
    writePlan(panel, { status: "executing" });
    await run(["status", "--task", panel, "--task", join(kit.dir, "group", "07-list"), "--task", dialog, "--waits", "09-panel"], kit.host);
    assert.deepStrictEqual(linesOf(kit.output.join("")).lines, [
      "09-panel — working · step 1 of 3: Read the reasons",
      "07-list — its folder was moved or removed",
      "08-dialog — next · waits on 09-panel",
    ]);
  });

  for (const [name, args] of [
    ["no task", []],
    ["a reason before any task", ["--waits", "a merge"]],
    ["a stage and a reason for one task", ["--task", TEST_ROOT, "--stage", "plan", "--waits", "a merge"]],
    ["an unknown stage", ["--task", TEST_ROOT, "--stage", "ship"]],
  ] as const) {
    test(`${name} is refused with the usage`, async () => {
      const refused = await refusal(run(["status", ...args], fixture().host));
      assert.strictEqual(refused.code, 2);
      assert.match(refused.message, /^usage: /);
    });
  }

  for (const [name, session, reason] of [
    ["a status it doesn't know", { status: "paused", statusChangedAt: 1 }, /unknown status for "08-dialog": "paused"/],
    ["a status without its time", { status: "active" }, /no status time for "08-dialog"/],
  ] as const) {
    test(`${name} stops the report instead of guessing`, async () => {
      const kit = fixture({ sessions: group({ id: "S1", name: WORK, parent: GROUP, ...session }) });
      await assert.rejects(run(["status", "--task", kit.task(WORK)], kit.host), reason);
      assert.deepStrictEqual(kit.output, []);
    });
  }
});

class WatchCut extends Error {}

async function watched(kit: Fixture, tasks: readonly string[], changes: readonly (() => void)[], seen?: string): Promise<string[][]> {
  const args = ["watch", ...tasks.flatMap((task) => ["--task", task]), ...(seen === undefined ? [] : ["--seen", seen])];
  let readings = 0;
  const sleep = async (ms: number) => {
    await kit.host.sleep(ms);
    if (readings === changes.length) throw new WatchCut();
    changes[readings++]();
  };
  kit.output.length = 0;
  await run(args, { ...kit.host, sleep }).catch((err) => {
    if (!(err instanceof WatchCut)) throw err;
  });
  return kit.output.map((text) => text.trimEnd().split("\n"));
}

const same = () => {};

describe("watch", { concurrency: 8 }, () => {
  const dialogAndPanel = (dialogStatus: string | undefined, panelStatus: string | undefined) =>
    group(companion("08-dialog", dialogStatus), companion("09-panel", panelStatus));

  function twoTasks() {
    const kit = fixture({ sessions: dialogAndPanel("active", "active") });
    const [dialog, panel] = [kit.task("08-dialog"), kit.task("09-panel")];
    for (const task of [dialog, panel]) writePlan(task, { status: "executing" });
    return { kit, dialog, panel, tasks: [dialog, panel] };
  }

  const PANEL_WORKS = "09-panel — working · step 1 of 3: Read the reasons";
  const events: { name: string; change: (batch: ReturnType<typeof twoTasks>) => void; line: string }[] = [
    { name: "a stop", change: ({ kit }) => kit.setAgterm({ sessions: dialogAndPanel("completed", "active") }), line: "waiting for you in its session · step 1 of 3" },
    { name: "an open question", change: ({ kit }) => kit.setAgterm({ sessions: dialogAndPanel("blocked", "active") }), line: "waiting for you in its session · step 1 of 3" },
    { name: "a finish", change: ({ dialog }) => writePlan(dialog, { status: "done", done: 3 }), line: "finished · done" },
    {
      name: "a block",
      change: ({ kit, dialog }) => {
        writePlan(dialog, { status: "blocked", cause: "no company" });
        kit.setAgterm({ sessions: dialogAndPanel("completed", "active") });
      },
      line: "blocked: no company",
    },
    { name: "a closed session", change: ({ kit }) => kit.setAgterm({ sessions: group(companion("09-panel", "active")) }), line: "session closed · step 1 of 3" },
  ];
  for (const { name, change, line } of events) {
    test(`${name} prints every line once`, async () => {
      const batch = twoTasks();
      const prints = await watched(batch.kit, batch.tasks, [same, () => change(batch), same, same, same]);
      assert.strictEqual(prints.length, 1);
      assert.deepStrictEqual(prints[0].slice(0, -1), [`08-dialog — ${line}`, PANEL_WORKS]);
      assert.match(prints[0].at(-1) ?? "", SEEN_LINE);
    });
  }

  test("a task still waiting after more turns prints nothing, and prints again after another completed step", async () => {
    const { kit, dialog, tasks } = twoTasks();
    const turn = (status: string) => () => kit.setAgterm({ sessions: dialogAndPanel(status, "active") });
    const prints = await watched(kit, tasks, [
      turn("completed"), same, turn("active"), same, turn("completed"), same, turn("active"), same,
      () => writePlan(dialog, { status: "executing", done: 1 }), same, turn("completed"), same,
    ]);
    assert.deepStrictEqual(prints.map(([line]) => line), [
      "08-dialog — waiting for you in its session · step 1 of 3",
      "08-dialog — waiting for you in its session · step 2 of 3",
    ]);
  });

  test("a task that was last printed as working prints when it stops again", async () => {
    const { kit, tasks } = twoTasks();
    const show = (dialog: string, panel: string) => () => kit.setAgterm({ sessions: dialogAndPanel(dialog, panel) });
    const prints = await watched(kit, tasks, [show("completed", "active"), same, show("active", "completed"), same, show("completed", "completed"), same]);
    assert.strictEqual(prints.length, 3);
    assert.strictEqual(prints[2][0], "08-dialog — waiting for you in its session · step 1 of 3");
  });

  test("a status that flips back within one reading prints nothing", async () => {
    const { kit, tasks } = twoTasks();
    const flip = () => kit.setAgterm({ sessions: dialogAndPanel("completed", "active") });
    const back = () => kit.setAgterm({ sessions: dialogAndPanel("active", "active") });
    assert.deepStrictEqual(await watched(kit, tasks, [same, flip, back, same, same]), []);
  });

  test("a working session without activity for 30 minutes is reported once", async () => {
    const almostQuiet = companion("08-dialog", "active", 30 - 12 / 60);
    const kit = fixture({ sessions: group(almostQuiet) });
    const task = kit.task("08-dialog");
    writePlan(task, { status: "executing" });
    const prints = await watched(kit, [task], [same, same, same, same, same, same]);
    assert.strictEqual(prints.length, 1);
    assert.match(prints[0][0], /^08-dialog — working · step 1 of 3: Read the reasons · quiet since \d\d:\d\d$/);
  });

  test("a new watch reports what changed since the last printed states and repeats nothing else", async () => {
    const { kit, panel, tasks } = twoTasks();
    kit.setAgterm({ sessions: dialogAndPanel("completed", "active") });
    await run(["status", "--task", tasks[0], "--task", tasks[1]], kit.host);
    const { seen } = linesOf(kit.output.join(""));
    assert.deepStrictEqual(await watched(kit, tasks, [same, same], seen), []);
    writePlan(panel, { status: "done", done: 3 });
    const reported = await watched(kit, tasks, [same, same], seen);
    assert.deepStrictEqual(reported.map((lines) => lines.slice(0, -1)), [
      ["08-dialog — waiting for you in its session · step 1 of 3", "09-panel — finished · done"],
    ]);
    const next = reported[0].at(-1)?.slice("seen: ".length);
    assert.deepStrictEqual(await watched(kit, tasks.toReversed(), [same, same], next), []);
  });

  test("it ends once every task is finished or its folder moved", async () => {
    const { kit, dialog, panel, tasks } = twoTasks();
    const finish = () => {
      writePlan(dialog, { status: "in-review", done: 3 });
      rmSync(panel, { recursive: true });
    };
    const prints = await watched(kit, tasks, [finish, same, same, same]);
    assert.strictEqual(prints.length, 1);
    const [dialogLine, panelLine, seenLine, closing] = prints[0];
    assert.deepStrictEqual([dialogLine, panelLine], ["08-dialog — finished · in review", "09-panel — its folder was moved or removed"]);
    assert.strictEqual(closing, "watch ended: every task is finished");
    assert.deepStrictEqual(await watched(kit, tasks, [same, same], seenLine.slice("seen: ".length)), [[closing]]);
  });

  test("a task that waits for its start keeps the watch open", async () => {
    const { kit, dialog, panel } = twoTasks();
    writePlan(dialog, { status: "done", done: 3 });
    kit.setAgterm({ sessions: group(companion("08-dialog", "completed")) });
    const args = ["watch", "--task", dialog, "--task", panel, "--waits", "08-dialog"];
    let readings = 0;
    const sleep = async () => {
      if (++readings === 4) throw new WatchCut();
    };
    await assert.rejects(run(args, { ...kit.host, sleep }), WatchCut);
    assert.strictEqual(kit.output.length, 1);
    assert.match(kit.output[0], /09-panel — next · waits on 08-dialog\nseen: [^\n]+\n$/);
  });

  test("two missed answers pass, and the third in a row ends the watch with an error on stdout", async () => {
    const { kit, tasks } = twoTasks();
    const [down, up] = [() => kit.setAgterm({ down: true }), () => kit.setAgterm({})];
    assert.deepStrictEqual(await watched(kit, tasks, [down, same, up, down, same, up]), []);
    const stopped = await refusal(watched(kit, tasks, [down, same, same, same]).then(() => {}));
    assert.strictEqual(stopped.code, 2);
    assert.deepStrictEqual(kit.output, ["watch stopped: agterm didn't answer: error: agterm is not running\n"]);
  });

  test("states it didn't print are refused", async () => {
    const { kit, dialog } = twoTasks();
    for (const args of [["watch", "--task", dialog, "--seen", "working"], ["watch"], ["status", "--task", dialog, "--seen", "0123abcd"]]) {
      assert.strictEqual((await refusal(run(args, kit.host))).code, 2);
    }
  });
});

describe("command line", { concurrency: 4 }, () => {
  const cli = (kit: Fixture, args: readonly string[], input?: string) => exec(process.execPath, [SCRIPT, ...args], { env: kit.env, encoding: "utf8", input });

  test("start reads the brief from stdin and exits 0 once the agent works", async () => {
    const kit = fixture();
    const result = await cli(kit, ["start", "--task", kit.task("08-dialog"), "--stage", "plan", "--cwd", kit.repository, "--brief-stdin"], "Keep it short.");
    assert.deepStrictEqual([result.status, result.stdout, result.stderr], [0, "working: 08-dialog · plan\n", ""]);
  });

  for (const [name, args] of [
    ["an unknown command", ["stop"]],
    ["an unknown stage", ["start", "--task", TEST_ROOT, "--cwd", TEST_ROOT, "--stage", "ship"]],
    ["an unknown option", ["start", "--force"]],
  ] as const) {
    test(`${name} exits 2 with the usage`, async () => {
      const result = await cli(fixture(), args);
      assert.strictEqual(result.status, 2);
      assert.match(result.stderr, /^\[task-batch\] [\s\S]*usage: node scripts\/task-batch\.ts start/);
      assert.strictEqual(result.stdout, "");
    });
  }
});
