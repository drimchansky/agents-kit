import "./fixtures/compile-cache.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { exec, testAlive } from "./fixtures/process.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const hook = 'try{require(require("path").join(require("os").homedir(),".codex","references","hooks","codex-watchdog.mts"))}catch{}';
const clock = "--import=" + new URL("./fixtures/watchdog/codex-clock.ts", import.meta.url);
const worker = `const fs=require("node:fs");const t=setInterval(()=>{if(fs.existsSync(process.env.WATCHDOG_GATE)||!${testAlive})clearInterval(t)},5);process.exitCode=3`;
const claimer = fileURLToPath(new URL("./fixtures/watchdog/claimer.ts", import.meta.url));
const bounded = { timeout: 120_000 };

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "agents-kit-codex-"));
  const hooks = join(home, ".codex/references/hooks");
  const state = join(home, ".local/state/agents-kit/watchdog");
  mkdirSync(hooks, { recursive: true });
  for (const name of ["watchdog.mts", "codex-watchdog.mts"]) copyFileSync(join(root, "references/hooks", name), join(hooks, name));
  const env = { HOME: home, PATH: process.env.PATH, NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE };
  const options = { cwd: root, encoding: "utf8", signal: t.signal } as const;
  const session_id = randomUUID();
  const owner = { CODEX_SESSION_ID: session_id, CODEX_THREAD_ID: session_id };
  const pending = new Set<(cleanup?: boolean) => Promise<void>>();
  t.after(async () => {
    const settled = await Promise.allSettled([...pending].map(finish => finish(true)));
    rmSync(home, { recursive: true, force: true });
    const failure = settled.find(result => result.status === "rejected");
    if (failure) throw failure.reason;
  });
  async function invoke(args: string[], extra = {}, input?: string) {
    const result = await exec(process.execPath, args, { ...options, env: { ...env, ...extra }, input });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    return result.stdout;
  }
  const command = [join(hooks, "codex-watchdog.mts"), "--collect"];
  const collect = (extra = {}) => invoke(command, { ...owner, ...extra });
  const incomplete = () => exec(process.execPath, command, { ...options, env: { ...env, CODEX_THREAD_ID: session_id } });
  const quick = () => invoke(["scripts/direct-run.ts", "--", process.execPath, "-e", ""], owner);
  const prompt = (fields = {}, extra = {}) => invoke(["-e", hook], extra, JSON.stringify({
    hook_event_name: "UserPromptSubmit", session_id, prompt: "private input", ...fields
  }));
  async function launch(extra = {}) {
    const gate = join(home, randomUUID());
    const record = gate + ".ids";
    const args = [clock, "scripts/direct-run.ts", "--run-id-file", record, "--", process.execPath, "-e", worker];
    const child = spawn(process.execPath, args, { cwd: root, env: { ...env, ...owner, ...extra, WATCHDOG_GATE: gate }, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    const command = once(child, "close");
    async function finish(cleanup = false) {
      writeFileSync(gate, "");
      const escalation = cleanup ? [setTimeout(() => child.kill("SIGTERM"), 20_000), setTimeout(() => child.kill("SIGKILL"), 30_000)] : [];
      const [status] = await command.finally(() => escalation.forEach(clearTimeout));
      pending.delete(finish);
      assert.deepEqual([status, stdout, stderr], [3, "", ""]);
    }
    pending.add(finish);
    async function wait(interval: number) {
      const path = gate + "." + interval * 300_000;
      while (!existsSync(path)) await delay(5, undefined, { signal: t.signal });
    }
    await wait(1);
    const id = readFileSync(record, "utf8").trim();
    return { id, finish, next: () => { writeFileSync(gate + ".resume", ""); return wait(2); } };
  }
  function notices() {
    return readdirSync(state).filter(name => name.endsWith(".json")).map(name => JSON.parse(readFileSync(join(state, name), "utf8")));
  }
  return { collect, incomplete, launch, notices, prompt, quick, session_id, state };
}

describe("Codex event delivery", { concurrency: true }, () => {
  test("a shell drain and the next prompt compete for one live notice without any background or PostToolUse hook", bounded, async t => {
    const { collect, launch, notices, prompt } = fixture(t);
    const run = await launch();
    const [first] = notices();
    assert.deepEqual([first.at - first.lastProgressAt, first.observable], [300_000, false]);
    const expected = `Watchdog: direct run ${first.id} output not observable (interval 1, activity insufficient).\n`;
    assert.equal(await collect(), expected);
    assert.equal(await prompt(), "");
    await run.next();
    assert.equal(notices()[0].at - first.at, 300_000);
    assert.equal((await Promise.all([collect(), prompt()])).join(""), expected.replace("interval 1", "interval 2"));
  });

  test("a delayed prompt receives the latest interval for its own thread only", bounded, async t => {
    const { collect, incomplete, launch, prompt, session_id } = fixture(t);
    const agent_id = randomUUID();
    const sibling = randomUUID();
    const other = randomUUID();
    const child = await launch({ CODEX_THREAD_ID: agent_id });
    const second = await launch({ CODEX_THREAD_ID: sibling });
    await child.next();
    assert.equal(await prompt(), "");
    assert.equal(await prompt({ session_id: other, agent_id, agent_type: "executor" }), "");
    assert.equal(await prompt({ agent_type: "executor" }), "");
    assert.equal(await prompt({ agent_id, agent_type: "executor" }, { CODEX_THREAD_ID: sibling }), "");
    assert.equal(await prompt({ agent_id, agent_type: "executor", hook_event_name: "SessionEnd" }), "");
    await second.finish();
    assert.equal(await collect({ CODEX_THREAD_ID: sibling }), "");
    assert.match(await prompt({ agent_id, agent_type: "executor" }), /^Watchdog: direct run .*interval 2.*\n$/);
    assert.equal(await collect({ CODEX_THREAD_ID: agent_id }), "");
    await launch();
    const unavailable = await incomplete();
    assert.deepEqual([unavailable.status, unavailable.stdout, unavailable.stderr], [1, "", "watchdog delivery unavailable\n"]);
    assert.equal(await prompt({ agent_id: session_id, agent_type: "executor" }), "");
    assert.match(await prompt(), /interval 1/);
  });

  test("ambiguous launches and expired links stay local", bounded, async t => {
    const { collect, launch, notices, prompt, state } = fixture(t);
    await launch();
    const [first] = notices();
    utimesSync(join(state, first.id + ".json"), 0, 0);
    await launch({ CLAUDE_CODE_SESSION_ID: randomUUID() });
    assert.equal(await prompt(), "");
    assert.equal(await collect(), "");
    assert.equal(notices().length, 2);
  });

  test("a command that exits before its first interval creates no session inbox until a later notice", bounded, async t => {
    const { collect, launch, quick, state } = fixture(t);
    assert.equal(await quick(), "");
    assert.deepEqual((existsSync(state) ? readdirSync(state) : []).filter(name => name.startsWith("codex-")), []);
    await launch();
    assert.match(await collect(), /^Watchdog: direct run .*interval 1.*\n$/);
  });

  test("more concurrent commands than background hook slots finish out of order and never replay after teardown", bounded, async t => {
    const { collect, launch, notices, prompt } = fixture(t);
    const runs = await Promise.all(Array.from({ length: 9 }, () => launch()));
    await runs[8].finish();
    const ids = (await collect()).trim().split("\n").map(line => /^Watchdog: direct run (\S+) /.exec(line)?.[1]);
    assert.equal(new Set(ids).size, 8);
    assert.deepEqual(ids.sort(), runs.slice(0, 8).map(run => run.id).sort());
    assert.equal(await prompt({ hook_event_name: "SessionEnd" }), "");
    await launch();
    await runs[0].next();
    assert.ok(notices().some(event => event.interval === 2 && event.id === runs[0].id));
    assert.match(await collect(), /^Watchdog: direct run .*interval 1.*\n$/);
    assert.equal(await prompt(), "");
  });

  test("four drainers released together onto one notice per round deliver it exactly once, and a claimed name is never collected again", bounded, async t => {
    const home = mkdtempSync(join(tmpdir(), "agents-kit-claim-"));
    const session = randomUUID();
    const digest = (value: string) => createHash("sha256").update(value).digest("hex");
    const state = join(home, ".local/state/agents-kit/watchdog");
    const inbox = join(state, "codex-" + digest(session));
    const sentinels = join(home, "sentinels");
    mkdirSync(inbox, { recursive: true, mode: 0o700 });
    mkdirSync(sentinels);
    const names = ["a", "b", "c", "d"];
    const claimers = names.map(name => spawn(process.execPath, [claimer, join(root, "references/hooks/watchdog.mts"), session, sentinels, name], {
      env: { HOME: home, PATH: process.env.PATH, NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE }, stdio: ["pipe", "ignore", "ignore"]
    }));
    t.after(async () => {
      for (const child of claimers) child.stdin.end();
      await Promise.all(claimers.map(child => child.exitCode === null && child.signalCode === null ? once(child, "exit") : null));
      rmSync(home, { recursive: true, force: true });
    });
    const until = async (ready: () => boolean) => { while (!ready()) await delay(1, undefined, { signal: t.signal }); };
    await until(() => names.every(name => existsSync(join(sentinels, "ready-" + name))));
    const publish = () => {
      const id = randomUUID();
      const notice = join(state, id + ".json");
      const at = Date.now();
      writeFileSync(notice, JSON.stringify({ id, phase: "direct", at, lastProgressAt: at - 300_000, interval: 1, activity: "insufficient", observable: false }), { mode: 0o600 });
      const link = join(inbox, digest(session) + "." + randomUUID() + "." + process.pid);
      linkSync(notice, link);
      return link;
    };
    const release = async (round: number) => {
      for (const child of claimers) child.stdin.write("\n");
      const won = names.map(name => join(sentinels, `won-${round}-${name}`));
      await until(() => won.every(path => existsSync(path)));
      return won.reduce((total, path) => total + Number(readFileSync(path, "utf8")), 0);
    };
    const winners: number[] = [];
    for (let round = 0; round < 200; round++) {
      publish();
      winners.push(await release(round));
    }
    const tally = Object.entries(Object.groupBy(winners, count => String(count))).map(([count, rounds]) => count + " winners: " + rounds!.length + " rounds");
    assert.deepEqual(tally, ["1 winners: 200 rounds"]);
    const claimed = publish() + ".claimed-" + randomUUID();
    renameSync(claimed.slice(0, claimed.lastIndexOf(".claimed-")), claimed);
    assert.equal(await release(200), 0);
    assert.equal(existsSync(claimed), true);
  });
});
