import "./fixtures/compile-cache.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { deadPid, exec } from "./fixtures/process.ts";
import { publishNotice } from "./fixtures/watchdog/notice.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const hook = 'try{require(require("path").join(require("os").homedir(),".claude","references","hooks","claude-watchdog.mts"))}catch{}';

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "agents-kit-claude-"));
  const file = (name: string) => join(home, name);
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const hooks = file(".claude/references/hooks");
  mkdirSync(hooks, { recursive: true });
  for (const name of ["watchdog.mts", "claude-watchdog.mts"]) copyFileSync(join(root, "references/hooks", name), join(hooks, name));
  const owner = randomUUID();
  const env = { HOME: home, PATH: process.env.PATH, NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE, CLAUDE_CODE_SESSION_ID: owner };
  const options = { cwd: root, encoding: "utf8", timeout: 20_000 } as const;
  const invoke = (hook_event_name: string, extra = {}, session = owner) => exec(process.execPath, ["-e", hook], {
    ...options, env: { ...env, CLAUDE_CODE_SESSION_ID: session }, input: JSON.stringify({ hook_event_name, session_id: session, ...extra })
  });
  const wait = (extra: Record<string, string | undefined> = {}) =>
    exec(process.execPath, [join(hooks, "claude-watchdog.mts"), "--wait"], { ...options, env: { ...env, ...extra } })
      .then(({ status, stdout, stderr }) => [status, stdout, stderr]);
  async function start(session = owner) {
    const { stdout } = await invoke("SessionStart", {}, session);
    const { hookSpecificOutput } = JSON.parse(stdout);
    assert.equal(hookSpecificOutput.hookEventName, "SessionStart");
    assert.equal(hookSpecificOutput.additionalContext, "agents-kit watchdog active");
    const [path] = hookSpecificOutput.watchPaths;
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(statSync(dirname(path)).mode & 0o777, 0o700);
    return path;
  }
  async function waitFor(name: string) {
    const deadline = Date.now() + 10_000;
    while (!existsSync(file(name)) && Date.now() < deadline) await delay(5);
    return readFileSync(file(name), "utf8");
  }
  async function run(signal: string, check: () => Promise<void>, launch: Record<string, string | undefined> = {}) {
    const clock = new URL("./fixtures/watchdog/clock.ts", import.meta.url);
    const command = exec("/bin/sh", ["-c", '"$@" > "$HOME/log" 2>&1', "quiet", process.execPath,
      "scripts/heavy-run.ts", "run", "--label", "private label", "--receipt", file("receipt"), "--",
      process.execPath, "tests/fixtures/watchdog/worker.ts", "delivery"
    ], { ...options, env: { ...env, ...launch, NODE_OPTIONS: "--import=" + clock, WATCHDOG_LONG_PROGRESS: "yes" } });
    try {
      await waitFor("write");
      assert.equal(readFileSync(signal, "utf8"), "");
      writeFileSync(file("stall"), "");
      await check();
    } finally {
      writeFileSync(file("stall"), "");
      writeFileSync(file("first"), "");
      writeFileSync(file("next"), "");
      const result = await command;
      assert.equal(result.status, 3, readFileSync(file("log"), "utf8"));
      assert.equal(result.stdout + result.stderr, "");
    }
  }
  async function notice(at: string) {
    return JSON.parse(await waitFor(at)).event;
  }
  return { owner, file, invoke, start, run, notice, wait };
}

describe("Claude Code event delivery", { concurrency: true }, () => {
  test("a quiet nested launch wakes only its owner once per interval across stops and compaction", async t => {
    const { file, invoke, start, run, notice } = fixture(t);
    const file_path = await start();
    const sibling = randomUUID();
    const other = await start(sibling);
    const changed = { file_path, event: "change" };
    assert.equal((await invoke("Stop")).status, 0);
    await run(file_path, async () => {
      const first = await notice("599000");
      const state = JSON.parse(readFileSync(file(".local/state/agents-kit/heavy-runs/state.json"), "utf8"));
      assert.equal(first.lastProgressAt - state.active[0].startedAt, 799_000);
      assert.equal(first.at - first.lastProgressAt, 300_000);
      const token = readFileSync(file_path, "utf8");
      assert.ok(token);
      assert.equal(readFileSync(other, "utf8"), "");
      const ignored = await Promise.all([
        invoke("FileChanged", changed, sibling), invoke("FileChanged", { ...changed, session_id: sibling }),
        invoke("FileChanged", { ...changed, agent_id: "child" }), invoke("FileChanged", { ...changed, file_path: other })
      ]);
      for (const result of ignored) assert.deepEqual([result.status, result.stdout, result.stderr], [0, "", ""]);
      const duplicates = await Promise.all([invoke("FileChanged", changed), invoke("FileChanged", changed)]);
      assert.deepEqual(duplicates.map(result => result.status).sort(), [0, 2]);
      const since = new Date(first.lastProgressAt).toISOString();
      assert.equal(duplicates.map(result => result.stderr).join(""), `Watchdog: queued run ${first.id} silent since ${since} (interval 1, activity insufficient).\n`);
      assert.equal((await invoke("Stop", { background_tasks: [{ id: "ignored" }] })).status, 0);
      assert.equal(await start(), file_path);
      writeFileSync(file("first"), "");
      const second = await notice("899000");
      assert.equal(second.at - first.at, 300_000);
      assert.notEqual(readFileSync(file_path, "utf8"), token);
      const wake = await invoke("FileChanged", changed);
      assert.equal(wake.status, 2);
      assert.match(wake.stderr, /interval 2, activity working-child/);
    });
    assert.equal((await invoke("FileChanged", changed)).status, 0);
    assert.equal((await invoke("SessionEnd")).status, 0);
    assert.equal(existsSync(dirname(file_path)), false);
    assert.ok(existsSync(other));
  });

  test("a directory change watches the same signal again", async t => {
    const { invoke, start } = fixture(t);
    const watchPaths = [await start()];
    const { status, stdout } = await invoke("CwdChanged", { old_cwd: "/before", new_cwd: "/after" });
    assert.equal(status, 0);
    assert.deepEqual(JSON.parse(stdout), { hookSpecificOutput: { hookEventName: "CwdChanged", watchPaths } });
  });

  test("a start or directory change the hook does not own prints no output", async t => {
    const { invoke } = fixture(t);
    const results = await Promise.all(["SessionStart", "CwdChanged"].flatMap(event =>
      [invoke(event, { agent_id: "child" }), invoke(event, { session_id: randomUUID() })]));
    for (const result of results) assert.deepEqual([result.status, result.stdout, result.stderr], [0, "", ""]);
  });

  for (const phase of ["queued", "direct"] as const) {
    test(`the backup leaves a fresh ${phase} notice to the hook and prints an uncollected one once`, async t => {
      const { invoke, start, wait } = fixture(t);
      const file_path = await start();
      const changed = { file_path, event: "change" };
      const backup = wait({ CLAUDE_PID: String(process.pid) });
      const fresh = publishNotice(file_path, phase, 45_000);
      assert.equal(await Promise.race([backup, delay(2_500, "waiting")]), "waiting");
      const wake = await invoke("FileChanged", changed);
      assert.deepEqual([wake.status, wake.stderr], [2, fresh]);
      const uncollected = publishNotice(file_path, phase, 61_000);
      assert.deepEqual(await backup, [0, uncollected, ""]);
      const late = await invoke("FileChanged", changed);
      assert.deepEqual([late.status, late.stdout, late.stderr], [0, "", ""]);
    });
  }

  test("a notice dated ahead of the clock still wakes the owner", async t => {
    const { invoke, start } = fixture(t);
    const file_path = await start();
    const ahead = publishNotice(file_path, "direct", -2_000);
    const wake = await invoke("FileChanged", { file_path, event: "change" });
    assert.deepEqual([wake.status, wake.stderr], [2, ahead]);
  });

  test("the backup reports unavailable delivery and a lost launching process", async t => {
    const { owner, invoke, start, wait } = fixture(t);
    const unavailable = [1, "", "watchdog delivery unavailable\n"];
    assert.deepEqual(await wait(), unavailable);
    await start();
    const refused = [{ CLAUDE_CODE_SESSION_ID: undefined }, { CODEX_SESSION_ID: "other" }, { CODEX_THREAD_ID: "other" }];
    for (const result of await Promise.all(refused.map(wait))) assert.deepEqual(result, unavailable);
    const orphaned = await wait({ CLAUDE_PID: String(await deadPid()) });
    assert.deepEqual(orphaned, [1, "", `watchdog backup lost its launching process (session ${owner})\n`]);
    const backup = wait();
    assert.equal(await Promise.race([backup, delay(2_500, "waiting")]), "waiting");
    await invoke("SessionEnd");
    assert.deepEqual(await backup, unavailable);
  });

  test("a launch without the session ID leaves the owner's inbox untouched", async t => {
    const { invoke, start, run, notice } = fixture(t);
    const file_path = await start();
    await run(file_path, async () => {
      assert.equal((await notice("599000")).interval, 1);
      assert.equal(readFileSync(file_path, "utf8"), "");
      assert.deepEqual(readdirSync(dirname(file_path)), ["signal"]);
      const wake = await invoke("FileChanged", { file_path, event: "change" });
      assert.deepEqual([wake.status, wake.stdout, wake.stderr], [0, "", ""]);
    }, { CLAUDE_CODE_SESSION_ID: undefined });
  });

  test("teardown during silence leaves the local observer running and the channel closed", async t => {
    const { file, invoke, start, run, notice } = fixture(t);
    const file_path = await start();
    await run(file_path, async () => {
      assert.equal((await notice("599000")).interval, 1);
      await invoke("SessionEnd");
      writeFileSync(file("first"), "");
      assert.equal((await notice("899000")).interval, 2);
      assert.equal(existsSync(dirname(file_path)), false);
    });
    await start();
    assert.equal((await invoke("FileChanged", { file_path, event: "change" })).status, 0);
  });

  test("invalid diagnostic fields and an uncollected notice after exit stay silent", async t => {
    const { file, invoke, start, run, notice } = fixture(t);
    const file_path = await start();
    const changed = { file_path, event: "change" };
    await run(file_path, async () => {
      const event = await notice("599000");
      writeFileSync(file(`.local/state/agents-kit/watchdog/${event.id}.json`), JSON.stringify({ ...event, activity: "private log" }));
      const invalid = await invoke("FileChanged", changed);
      assert.deepEqual([invalid.status, invalid.stdout, invalid.stderr], [0, "", ""]);
      writeFileSync(file("first"), "");
      assert.equal((await notice("899000")).interval, 2);
    });
    assert.equal((await invoke("FileChanged", changed)).status, 0);
  });
});
