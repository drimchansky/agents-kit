import "./fixtures/compile-cache.ts";
import assert from "node:assert";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { applyProposal, openStore, append, status as runbookStatus } from "../scripts/secretary-state.ts";

import { configure as configureMeeting, start as startMeeting, finish as finishMeeting, status as meetingStatus } from "../scripts/meeting-sync-state.ts";

const TESTS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_DIR = resolve(TESTS_DIR, "..");
const SKILL_DIR = join(REPO_DIR, "skills", "start-secretary");
const SKILL = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8");
const HELPER = join(REPO_DIR, "scripts", "secretary-state.ts");
const TEST_ROOT = realpathSync(mkdtempSync(join(tmpdir(), "agents-kit-start-secretary-")));

after(() => rmSync(TEST_ROOT, { recursive: true, force: true }));

function section(text: string, heading: string): string {
  const level = /^#+/.exec(heading)?.[0].length ?? 0;
  assert.ok(level > 0, `not a heading: ${heading}`);
  const body = text.split(`\n${heading}\n`)[1];
  assert.ok(body !== undefined, `missing heading: ${heading}`);
  return body.split(new RegExp(`\\n#{1,${level}} `))[0];
}

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function exec(command: string, args: readonly string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; input?: string } = {}): Promise<Run> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (status) => resolveRun({ status, stdout, stderr }));
    if (options.input !== undefined) {
      child.stdin.on("error", () => {});
      child.stdin.end(options.input);
    }
  });
}

function helper(home: string, args: readonly string[], input?: string): Promise<Run> {
  return exec(process.execPath, [HELPER, ...args], {
    env: { ...process.env, HOME: home },
    input,
  });
}

function configuredHome(name: string): { readonly home: string; readonly runbook: string } {
  const home = join(TEST_ROOT, name);
  const runbook = join(home, "runbook");
  mkdirSync(runbook, { recursive: true });
  writeFileSync(join(runbook, "README.md"), "# Runbook\n");
  mkdirSync(join(home, ".config", "agents-kit"), { recursive: true });
  writeFileSync(join(home, ".config", "agents-kit", "config.json"), JSON.stringify({ runbookRoot: "~/runbook" }));
  return { home, runbook };
}

const MEETING_HELPER = join(REPO_DIR, "scripts/meeting-sync-state.ts");
async function meetingCommand(home: string, command: string, request: unknown) {
  const result = await exec(process.execPath, [MEETING_HELPER, command, "-"], { env: { ...process.env, HOME: home }, input: JSON.stringify(request) });
  assert.strictEqual(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

describe("concurrent", { concurrency: 6 }, () => {
  test("the coordinator duty's filtered checks read clearings, changes past the boundary, and history coverage from the queue helper", async () => {
    const duty = readFileSync(join(REPO_DIR, "references/secretary/heavy-runs.md"), "utf8");
    const calls = [...section(duty, "## Check and report").matchAll(/\x60node <retained heavy helper path> ([^\x60]+)\x60/g)].map(match => match[1]);
    assert.deepStrictEqual(calls, ["status --since <check start>", "status --after <boundary>"]);
    const [startupCall, boundaryCall] = calls.map(call => call.split(" ").slice(0, 2));
    const home = join(TEST_ROOT, "queue-report");
    mkdirSync(home);
    const heavy = join(REPO_DIR, "scripts/heavy-run.ts");
    const options = { cwd: home, env: { ...process.env, HOME: home, LC_ALL: "C", TZ: "UTC0" } };
    const seed = await exec(process.execPath, [heavy, "run", "--label", "seed", "--receipt", join(home, "receipt"), "--", process.execPath, "-e", "process.exitCode=3"], options);
    assert.strictEqual(seed.status, 3, seed.stderr);
    const queue = join(home, ".local", "state", "agents-kit", "heavy-runs", "state.json");
    const state = JSON.parse(readFileSync(queue, "utf8"));
    const record = state.terminal[0];
    state.discardedThroughSeq = 1;
    state.discardedThroughTime = record.arrivedAt;
    record.waitingAt = record.arrivedAt;
    record.transitions = [{ seq: 2, kind: "waiting", at: record.waitingAt },
      { seq: 3, kind: "started", at: record.startedAt }, { seq: 4, kind: "finished", at: record.finishedAt }];
    state.highestSeq = 4;
    const lost = { ...record, id: "abandoned", ordinal: 2, caller: { ...record.caller, start: "old caller" },
      result: null, runner: null, command: null, commandPid: null, startedAt: null, finishedAt: null, durationMs: null, endedAt: null,
      transitions: [{ seq: ++state.highestSeq, kind: "waiting", at: record.waitingAt }] };
    const identity = await exec("ps", ["-p", String(process.pid), "-o", "pgid=,lstart="], options);
    assert.strictEqual(identity.status, 0, identity.stderr);
    const match = /^(\d+)\s+(.+)$/.exec(identity.stdout.trim());
    assert.ok(match);
    const running = { ...record, id: "running", ordinal: 3, caller: { pid: process.pid, group: Number(match[1]), start: match[2] },
      endedAt: null, waitingAt: null, finishedAt: null, result: null, durationMs: null, startMono: 0,
      transitions: [{ seq: ++state.highestSeq, kind: "started", at: record.startedAt }] };
    state.nextOrdinal = 4;
    state.active = [lost, running];
    writeFileSync(queue, JSON.stringify(state));
    const collect = async (call: string[], value: string) => {
      const result = await exec(process.execPath, [heavy, ...call, value], options);
      assert.strictEqual(result.status, 0, result.stderr);
      return JSON.parse(result.stdout);
    };
    const startup = await collect(startupCall, new Date().toISOString());
    assert.deepStrictEqual([startup.highestSeq, startup.discardedThroughSeq, startup.historyComplete], [7, 1, true]);
    assert.deepStrictEqual(startup.clearedIds, ["abandoned"]);
    assert.deepStrictEqual(startup.terminal.map(run => run.id), ["abandoned"]);
    assert.deepStrictEqual(startup.terminal[0].transitions.map(event => event.kind), ["waiting", "cleared"]);
    assert.deepStrictEqual(startup.active.map(run => [run.id, run.phase]), [["running", "running"]]);
    const pruned = JSON.parse(readFileSync(queue, "utf8"));
    const later = { ...pruned.terminal[0], id: "later", ordinal: 4, transitions: [{ seq: 9, kind: "waiting", at: record.waitingAt },
      { seq: 10, kind: "started", at: record.startedAt }, { seq: 11, kind: "finished", at: record.finishedAt }] };
    Object.assign(pruned, { terminal: [later], nextOrdinal: 5, highestSeq: 11, discardedThroughSeq: 8, discardedThroughTime: pruned.terminal[1].endedAt });
    writeFileSync(queue, JSON.stringify(pruned));
    const gap = await collect(boundaryCall, String(startup.highestSeq));
    assert.deepStrictEqual([gap.highestSeq, gap.discardedThroughSeq, gap.historyComplete], [11, 8, false]);
    assert.deepStrictEqual(gap.terminal.map(run => run.id), ["later"]);
    assert.deepStrictEqual(gap.terminal[0].transitions.map(event => event.kind), ["waiting", "started", "finished"]);
    assert.deepStrictEqual(gap.clearedIds, []);
    const quiet = await collect(boundaryCall, String(gap.highestSeq));
    assert.deepStrictEqual([quiet.highestSeq, quiet.discardedThroughSeq, quiet.historyComplete], [11, 8, true]);
    assert.deepStrictEqual(quiet.terminal, []);
    assert.deepStrictEqual(quiet.clearedIds, []);
    assert.deepStrictEqual(quiet.active[0].transitions, startup.active[0].transitions);
    assert.strictEqual(quiet.active[0].id, "running");
    assert.strictEqual(quiet.active[0].phase, "running");
    assert.ok(quiet.active[0].durationMs >= startup.active[0].durationMs);
    assert.deepStrictEqual([startup.storeId, gap.storeId], [quiet.storeId, quiet.storeId]);
    const kept = { boundary: quiet.highestSeq, storeId: quiet.storeId };
    renameSync(queue, `${queue}.refused`);
    for (let n = 0; n < 6; n++) {
      const ran = await exec(process.execPath, [heavy, "run", "--label", `after-${n}`, "--receipt", join(home, `receipt-${n}`), "--", process.execPath, "-e", "0"], options);
      assert.strictEqual(ran.status, 0, ran.stderr);
    }
    const restart = await collect(boundaryCall, String(kept.boundary));
    assert.ok(restart.highestSeq >= kept.boundary, "the restarted queue reaches the kept boundary");
    assert.deepStrictEqual([restart.historyComplete, restart.terminal.map(run => run.label)], [true, ["after-5"]]);
    assert.notStrictEqual(restart.storeId, kept.storeId);
    const restartRule = section(duty, "## Check and report").split("\n\n").find(paragraph => paragraph.includes("restarted"));
    assert.ok(restartRule?.includes("`storeId`") && restartRule.includes("`highestSeq`"), "the restart rule compares the queue's storeId and highestSeq with the kept boundary");
    assert.ok(!existsSync(join(home, ".local/state/agents-kit/secretary")));
  });

  test("every section that matches automatic wakes uses the owner tag the wake prompt opens with", () => {
    const tag = "[agents-kit secretary <id>]";
    const prompts = [...section(SKILL, "## Arm the wake").matchAll(/`([^`]+)`/g)].map((match) => match[1]).filter((span) => span.startsWith(`${tag} `));
    assert.strictEqual(prompts.length, 1, `Arm the wake creates one prompt opening with ${tag}`);
    for (const heading of ["## Existing session", "## Arm the wake", "## Wake", "## Stop"]) {
      assert.ok(section(SKILL, heading).includes(`\`${tag}\``), `${heading} matches jobs by ${tag}`);
    }
  });

  test("status selects another store after retargeting and distinguishes malformed, missing, and unreadable configuration", async () => {
    const { home } = configuredHome("stop-identity");
    const original = await helper(home, ["status"]);
    assert.strictEqual(original.status, 0, original.stderr);
    const identity = JSON.parse(original.stdout);
    const otherRunbook = join(home, "other-runbook");
    mkdirSync(otherRunbook);
    const config = join(home, ".config", "agents-kit", "config.json");
    writeFileSync(config, JSON.stringify({ runbookRoot: otherRunbook }));
    const changed = await helper(home, ["status"]);
    assert.strictEqual(changed.status, 0, changed.stderr);
    const other = JSON.parse(changed.stdout);
    assert.notStrictEqual(other.id, identity.id, "a new configuration selects a different store without an error");
    assert.strictEqual(other.runbook, realpathSync(otherRunbook));

    writeFileSync(config, "{");
    const malformed = await helper(home, ["status"]);
    assert.strictEqual(malformed.status, 2, malformed.stderr);
    rmSync(config);
    const missing = await helper(home, ["status"]);
    assert.strictEqual(missing.status, 1, missing.stderr);
    mkdirSync(config);
    const unreadable = await helper(home, ["status"]);
    assert.strictEqual(unreadable.status, 2, unreadable.stderr);
  });

  test("the helper commands and status fields the skill uses run against a temporary store", async () => {
    const { home, runbook } = configuredHome("commands");
    const token = /`(review-\d{8}T\d{6}Z-[a-z0-9]{6})`/.exec(SKILL)?.[1];
    assert.ok(token, "the skill gives an example attempt token");
    const owner = "session-20261022T140000Z-a1b2c3";
    const started = await helper(home, ["append", "--type", "attempt-started", "--json", "-"], JSON.stringify({ attempt: token, owner, job: "review" }));
    assert.strictEqual(started.status, 0, started.stderr);
    assert.strictEqual(JSON.parse(started.stdout).event.payload.attempt, token);
    const proposal = {
      attempt: token,
      target: "README.md",
      summary: "Name the index owner.",
      evidence: [{ source: "../sources/owner.md", published: "2026-10-01", observed: "2026-10-22" }],
      before: null,
      body: "# Runbook\n\nOwner: synthetic.\n",
    };
    const proposed = await helper(home, ["append", "--type", "proposal", "--json", "-"], JSON.stringify(proposal));
    assert.strictEqual(proposed.status, 0, proposed.stderr);
    const { proposal: id, bodyHash } = JSON.parse(proposed.stdout).event.payload;

    const state = await helper(home, ["status"]);
    assert.strictEqual(state.status, 0, state.stderr);
    const report = JSON.parse(state.stdout);
    for (const field of ["id", "runbook", "ready", "reason", "lastSeq", "lastReview", "activeAttempt", "review", "next"]) {
      assert.ok(Object.hasOwn(report, field), `status carries ${field}`);
      assert.ok(SKILL.includes(`\`${field}\``), `the skill reads ${field}`);
    }
    for (const field of ["due", "blockedBy"]) {
      assert.ok(Object.hasOwn(report.review, field), `status review carries ${field}`);
      assert.ok([`\`${field}\``, `\`${field}.`, `review.${field}`].some((spelling) => SKILL.includes(spelling)), `the skill reads review.${field}`);
    }
    for (const field of ["owner", "at", "leaseUntil"]) {
      assert.ok(Object.hasOwn(report.review.blockedBy, field), `a blocking attempt carries ${field}`);
      assert.ok(SKILL.includes(`\`${field}\``) || SKILL.includes(`\`<${field}>\``), `the skill reads blockedBy.${field}`);
    }
    for (const field of ["proposal", "revision", "bodyBytes"]) {
      assert.ok(Object.hasOwn(report.pending[0], field), `a pending pointer carries ${field}`);
      assert.ok(SKILL.includes(`<${field}>`) || SKILL.includes(`\`${field}\``), `the skill reads ${field}`);
    }
    assert.strictEqual(report.runbook, realpathSync(runbook));
    assert.strictEqual(report.ready, true);
    assert.strictEqual(report.activeAttempt.attempt, token);
    assert.strictEqual(report.review.blockedBy.owner, owner);
    assert.match(report.id, /^runbook-[0-9a-f]{16}$/);

    const placeholders: Record<string, string> = { "<next>": id, "<kept lastSeq>": "1", "<bodyHash>": bodyHash };
    const commands = new Set([...SKILL.matchAll(/`((?:status|history|body|recover)(?: [^`]*)?)`/g)].map((match) => match[1]));
    for (const name of ["status", "history", "body", "recover"]) {
      assert.ok([...commands].some((command) => command.split(" ")[0] === name), `the skill runs ${name}`);
    }
    for (const command of commands) {
      const args = command.split(" ").reduce<string[]>((list, word) => {
        const last = list.at(-1);
        if (last !== undefined && last.startsWith("<") && !last.endsWith(">")) list[list.length - 1] = `${last} ${word}`;
        else list.push(word);
        return list;
      }, []);
      const resolved = args.map((arg) => placeholders[arg] ?? arg);
      assert.ok(resolved.every((arg) => !arg.startsWith("<")), `every placeholder in \`${command}\` is known`);
      const result = await helper(home, resolved);
      assert.strictEqual(result.status, 0, `\`${command}\`: ${result.stderr}`);
    }
    const proposals = JSON.parse((await helper(home, ["history", "--after", "1", "--type", "proposal"])).stdout);
    assert.deepStrictEqual(
      proposals.events.map((event: { payload: { proposal: string } }) => event.payload.proposal),
      [id],
    );

    const appends = [...SKILL.matchAll(/`append --type ([a-z-]+) --json -`[^`]*`(\{[^`]+\})`/g)].map((match) => [match[1], match[2]] as const);
    assert.deepStrictEqual([...new Set(appends.map(([type]) => type))].sort(), ["attempt-stopped", "decision"], "the session records only stops and decisions");
    const stops = appends.filter(([type]) => type === "attempt-stopped");
    assert.deepStrictEqual(stops.map(([, payload]) => JSON.parse(payload.replace("<attempt>", "x")).reason).sort(), ["interrupted", "stopped"]);
    for (const [index, [type, payload]] of stops.entries()) {
      const attempt = index === 0 ? token : `${token}-${index}`;
      if (index > 0) {
        const restarted = await helper(home, ["append", "--type", "attempt-started", "--json", "-"], JSON.stringify({ attempt, owner, job: index === 1 ? "apply" : "review" }));
        assert.strictEqual(restarted.status, 0, restarted.stderr);
      }
      const recorded = await helper(home, ["append", "--type", type, "--json", "-"], payload.replace("<attempt>", attempt));
      assert.strictEqual(recorded.status, 0, `${type} ${payload}: ${recorded.stderr}`);
      const after = JSON.parse((await helper(home, ["status"])).stdout);
      assert.deepStrictEqual([after.activeAttempt, after.review.blockedBy], [null, null], `${payload} clears the attempt`);
      const late = await helper(home, ["append", "--type", "proposal", "--json", "-"], JSON.stringify({ ...proposal, attempt }));
      assert.strictEqual(late.status, 1, "a stopped attempt records no late proposal");
    }

    const decisions = appends.filter(([type]) => type === "decision").map(([, payload]) => payload);
    assert.strictEqual(decisions.length, 1, "one decision payload shape");
    const values: Record<string, string> = { "<proposal>": id, "<revision>": "1", "<decision>": "accepted", "<source>": `user message 2026-10-22T14:10:00Z: "accept ${id}@1, it's right"` };
    const filled = Object.entries(values).reduce((text, [placeholder, value]) => text.replace(placeholder, JSON.stringify(value).slice(1, -1)), decisions[0]);
    const decided = await helper(home, ["append", "--type", "decision", "--json", "-"], filled);
    assert.strictEqual(decided.status, 0, decided.stderr);
    const pending = JSON.parse((await helper(home, ["status"])).stdout).pending;
    assert.deepStrictEqual(pending.map((entry: { proposal: string; decision: string; apply: unknown }) => [entry.proposal, entry.decision, entry.apply]), [[id, "accepted", null]]);
  });

  test("startup status keeps an undecided proposal pending while an interrupted apply settles and the next review is scheduled", () => {
    for (const interrupted of [false, true]) {
      const { home, runbook } = configuredHome(`startup-questions-${interrupted}`);
      const store = openStore(home, { runbook, intervalMinutes: 1440 });
      const reviewedAt = new Date("2026-11-02T10:00:00Z");
      const startupAt = new Date("2026-11-02T12:00:00Z");
      append(store, "attempt-started", { attempt: "inherited-review", owner: "earlier-session", job: "review" }, reviewedAt);
      const undecided = append(store, "proposal", { attempt: "inherited-review", target: "undecided.md", summary: "Pending choice", evidence: [{ source: "source.md", published: null, observed: null }], before: null, body: "# Undecided\n" }, reviewedAt);
      assert.strictEqual(undecided.type, "proposal");
      const accepted = interrupted ? append(store, "proposal", { attempt: "inherited-review", target: "accepted.md", summary: "Accepted update", evidence: [{ source: "source.md", published: null, observed: null }], before: null, body: "# Accepted\n" }, reviewedAt) : null;
      append(store, "review-completed", { attempt: "inherited-review", outcome: "complete", summary: "Reviewed", unavailable: [] }, reviewedAt);
      if (accepted !== null) {
        assert.strictEqual(accepted.type, "proposal");
        append(store, "decision", { proposal: accepted.payload.proposal, revision: 1, decision: "accepted", source: "user message: accept exact revision" }, reviewedAt);
        append(store, "attempt-started", { attempt: "interrupted-apply", owner: "earlier-session", job: "apply" }, reviewedAt);
        assert.throws(() => applyProposal(store, { attempt: "interrupted-apply", proposal: accepted.payload.proposal, revision: 1 }, reviewedAt, { afterReplace: () => { throw new Error("interrupted"); } }), /interrupted/);
      }
      const inherited = runbookStatus(store, null, startupAt);
      assert.strictEqual(inherited.review?.due, false);
      assert.strictEqual(inherited.review?.blockedBy, null);
      assert.deepStrictEqual(inherited.pending.filter((entry) => entry.decision === null).map((entry) => entry.proposal), [undecided.payload.proposal]);
      if (accepted !== null) {
        assert.strictEqual(inherited.pending.find((entry) => entry.proposal === accepted.payload.proposal)?.apply?.state, "intent");
        append(store, "attempt-started", { attempt: "settle-apply", owner: "fresh-session", job: "apply" }, startupAt);
        const settled = applyProposal(store, { attempt: "settle-apply", proposal: accepted.payload.proposal, revision: 1 }, startupAt);
        assert.strictEqual(settled.type, "apply-result");
        assert.strictEqual(settled.payload.outcome, "applied");
        assert.strictEqual(settled.payload.recovered, true);
      }
      const ready = runbookStatus(store, null, startupAt);
      assert.strictEqual(ready.activeAttempt, null);
      assert.strictEqual(ready.review?.due, false);
      assert.ok(Date.parse(ready.review!.dueAt!) > startupAt.getTime());
      assert.deepStrictEqual(ready.pending.map((entry) => [entry.proposal, entry.decision, entry.apply]), [[undecided.payload.proposal, null, null]]);
    }
  });

  for (const changed of ["retargeted", "malformed", "deleted"] as const) {
    test(`retained lifecycle commands review, read, recover, apply, and stop after config is ${changed}`, async () => {
      const { home, runbook } = configuredHome(`retained-lifecycle-${changed}`);
      const config = join(home, ".config", "agents-kit", "config.json");
      const other = join(home, "other");
      mkdirSync(other);
      writeFileSync(join(other, "README.md"), "# Other runbook\n");
      const snapshot = { root: realpathSync(runbook), interval: 17, helper: HELPER, owner: "session-retained", id: "" };
      const call = (args: readonly string[], payload?: unknown): Promise<Run> =>
        exec(process.execPath, [snapshot.helper, ...args, "--runbook", snapshot.root, "--interval-minutes", String(snapshot.interval)], { env: { ...process.env, HOME: home }, input: payload === undefined ? undefined : JSON.stringify(payload) });
      const ok = async (args: readonly string[], payload?: unknown) => {
        const result = await call(args, payload);
        assert.strictEqual(result.status, 0, result.stderr);
        return JSON.parse(result.stdout);
      };
      snapshot.id = (await ok(["status"])).id;
      const appendEvent = async (type: string, payload: unknown) => (await ok(["append", "--type", type, "--json", "-"], payload)).event;
      await appendEvent("attempt-started", { attempt: "review-a", owner: snapshot.owner, job: "review" });
      const body = "# Accepted A\n";
      const proposed = await appendEvent("proposal", { attempt: "review-a", target: "entry.md", summary: "Update A.", evidence: [{ source: "../source.md", published: null, observed: null }], before: null, body });
      await appendEvent("review-completed", { attempt: "review-a", outcome: "complete", summary: "Checked.", unavailable: [] });
      await appendEvent("decision", { proposal: proposed.payload.proposal, revision: 1, decision: "accepted", source: "user message: accept A" });
      await appendEvent("attempt-started", { attempt: "apply-crash", owner: snapshot.owner, job: "apply" });
      const store = openStore(home, { runbook: snapshot.root, intervalMinutes: snapshot.interval });
      assert.throws(() => applyProposal(store, { attempt: "apply-crash", proposal: proposed.payload.proposal, revision: 1 }, new Date(), { beforeReplace: () => { throw new Error("interrupted"); } }), /interrupted/);
      writeFileSync(config, JSON.stringify({ runbookRoot: other, secretary: { duties: { "runbook-maintenance": { intervalMinutes: 43 } } } }));
      const otherStore = openStore(home);
      const otherStart = await helper(home, ["append", "--type", "attempt-started", "--json", "-"], JSON.stringify({ attempt: "review-b", owner: "session-b", job: "review" }));
      assert.strictEqual(otherStart.status, 0, otherStart.stderr);
      const otherProposal = await helper(home, ["append", "--type", "proposal", "--json", "-"], JSON.stringify({ attempt: "review-b", target: "entry.md", summary: "B stays pending.", evidence: [{ source: "../other-source.md", published: null, observed: null }], before: null, body: "# B\n" }));
      assert.strictEqual(otherProposal.status, 0, otherProposal.stderr);
      assert.strictEqual(JSON.parse(otherProposal.stdout).event.payload.proposal, proposed.payload.proposal);
      const otherBefore = readFileSync(join(otherStore.dir, "state.json"));
      if (changed === "malformed") writeFileSync(config, "{");
      if (changed === "deleted") rmSync(config);
      const fresh = await helper(home, ["status"]);
      assert.strictEqual(fresh.status, changed === "retargeted" ? 0 : changed === "deleted" ? 1 : 2, fresh.stderr);
      if (changed === "retargeted") assert.strictEqual(JSON.parse(fresh.stdout).id, otherStore.id);
      const state = await ok(["status"]);
      assert.strictEqual(state.id, snapshot.id);
      assert.strictEqual(state.pending[0].apply.state, "intent");
      assert.strictEqual((await ok(["event", "--seq", String(proposed.seq)])).event.payload.summary, "Update A.");
      assert.strictEqual((await ok(["body", "--hash", proposed.payload.bodyHash])).text, body);
      assert.ok((await ok(["history", "--type", "proposal"])).events.every((event: { payload: { summary: string } }) => event.payload.summary === "Update A."));
      assert.strictEqual(readFileSync(join(snapshot.root, "README.md"), "utf8"), "# Runbook\n");
      const request = ["--proposal", proposed.payload.proposal, "--revision", "1"];
      assert.strictEqual((await call(["apply", "--attempt", "apply-crash", ...request])).status, 1);
      const held = (await ok(["status"])).pending[0];
      assert.strictEqual(held.decision, "accepted");
      assert.strictEqual(held.apply.state, "held");
      await appendEvent("attempt-started", { attempt: "apply-fresh", owner: snapshot.owner, job: "apply" });
      assert.strictEqual((await ok(["apply", "--attempt", "apply-fresh", ...request])).event.payload.outcome, "applied");
      rmSync(join(store.dir, "state.json"));
      assert.strictEqual((await ok(["status"])).ready, false);
      assert.strictEqual((await ok(["recover"])).complete, true);
      rmSync(config, { force: true });
      await appendEvent("attempt-started", { attempt: "stop-a", owner: snapshot.owner, job: "review" });
      await appendEvent("attempt-stopped", { attempt: "stop-a", reason: "stopped" });
      assert.strictEqual((await ok(["status"])).activeAttempt, null);
      assert.strictEqual(readFileSync(join(snapshot.root, "entry.md"), "utf8"), body);
      assert.ok(!existsSync(join(other, "entry.md")));
      assert.deepStrictEqual(readFileSync(join(otherStore.dir, "state.json")), otherBefore);
      writeFileSync(config, JSON.stringify({ runbookRoot: other, secretary: { duties: { "runbook-maintenance": { intervalMinutes: 43 } } } }));
      assert.strictEqual(JSON.parse((await helper(home, ["status"])).stdout).id, otherStore.id);
      assert.strictEqual(openStore(home).intervalMinutes, 43);
    });
  }

  test("documented meetings-only commands sync without runbook records and retain targets until restart", async () => {
    const home = join(TEST_ROOT, "meetings-only");
    const original = join(home, "original");
    const replacement = join(home, "replacement");
    const config = join(home, ".config/agents-kit/config.json");
    mkdirSync(original, { recursive: true });
    mkdirSync(replacement);
    mkdirSync(dirname(config), { recursive: true });
    const settings = (folder: string, intervalMinutes: number) => ({ secretary: { duties: { "meeting-sync": { folder, intervalMinutes } } } });
    writeFileSync(config, JSON.stringify(settings(original, 17)));
    const retained = await meetingCommand(home, "configure", { owner: "session-original" });
    assert.strictEqual(retained.folder, original);
    assert.strictEqual(retained.intervalMinutes, 17);
    const first = await meetingCommand(home, "start", { retained });
    await meetingCommand(home, "create", { retained, token: first.token, path: "first.md", body: "prep" });
    await meetingCommand(home, "finish", { retained, token: first.token, outcome: "complete" });
    writeFileSync(config, JSON.stringify(settings(replacement, 29)));
    const restored = JSON.parse(JSON.stringify({ mode: "on-demand", owner: "session-original", duties: { "meeting-sync": { retained, helper: MEETING_HELPER } }, ownedAgentIds: [] }));
    const next = await meetingCommand(home, "start", { retained: restored.duties["meeting-sync"].retained, explicit: true });
    rmSync(config);
    await meetingCommand(home, "create", { retained, token: next.token, path: "followup.md", body: "original target" });
    await meetingCommand(home, "finish", { retained, token: next.token, outcome: "stopped" });
    assert.strictEqual(readFileSync(join(original, "followup.md"), "utf8"), "original target");
    assert.ok(!existsSync(join(replacement, "followup.md")));
    assert.ok(!existsSync(join(home, ".local/state/agents-kit/secretary/runbook")));
    writeFileSync(config, JSON.stringify(settings(replacement, 29)));
    const fresh = await meetingCommand(home, "configure", { owner: "session-restarted" });
    assert.strictEqual(fresh.folder, replacement);
    assert.strictEqual(fresh.intervalMinutes, 29);
    assert.notStrictEqual(fresh.store, retained.store);
    const restarted = await meetingCommand(home, "start", { retained: fresh });
    await meetingCommand(home, "create", { retained: fresh, token: restarted.token, path: "fresh.md", body: "new target" });
    await meetingCommand(home, "finish", { retained: fresh, token: restarted.token, outcome: "complete" });
    assert.ok(!existsSync(join(original, "fresh.md")));
    assert.strictEqual(readFileSync(join(replacement, "fresh.md"), "utf8"), "new target");
  });

  test("documented combined-duty commands preserve accepted runbook identifiers and history during sync", async () => {
    const { home, runbook } = configuredHome("combined-duty");
    const folder = join(home, "meetings");
    mkdirSync(folder);
    writeFileSync(join(home, ".config/agents-kit/config.json"), JSON.stringify({ runbookRoot: runbook, secretary: { duties: { "meeting-sync": { folder } } } }));
    const runbookCall = async (args: string[], input?: unknown) => {
      const result = await helper(home, [...args, "--runbook", runbook, "--interval-minutes", "1440"], input === undefined ? undefined : JSON.stringify(input));
      assert.strictEqual(result.status, 0, result.stderr);
      return JSON.parse(result.stdout);
    };
    const appendEvent = async (type: string, input: unknown) => (await runbookCall(["append", "--type", type, "--json", "-"], input)).event;
    const originalId = (await runbookCall(["status"])).id;
    await appendEvent("attempt-started", { attempt: "review-combined", owner: "session-combined", job: "review" });
    const proposed = await appendEvent("proposal", { attempt: "review-combined", target: "accepted.md", summary: "Accepted revision", evidence: [{ source: "source", published: null, observed: null }], before: null, body: "# Accepted\n" });
    await appendEvent("review-completed", { attempt: "review-combined", outcome: "complete", summary: "Reviewed", unavailable: [] });
    await appendEvent("decision", { proposal: proposed.payload.proposal, revision: 1, decision: "accepted", source: "user message: accept exact revision" });
    const before = await runbookCall(["history"]);
    const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
    const historyDigest = digest(before);
    const pending = (await runbookCall(["status"])).pending;
    const retained = await meetingCommand(home, "configure", { owner: "session-combined" });
    const attempt = await meetingCommand(home, "start", { retained });
    await meetingCommand(home, "create", { retained, token: attempt.token, path: "meeting.md", body: "prep" });
    await meetingCommand(home, "finish", { retained, token: attempt.token, outcome: "complete" });
    const second = await meetingCommand(home, "start", { retained, explicit: true });
    const duplicate = await exec(process.execPath, [MEETING_HELPER, "create", "-"], { env: { ...process.env, HOME: home }, input: JSON.stringify({ retained, token: second.token, path: "meeting.md", body: "replacement" }) });
    assert.strictEqual(duplicate.status, 1);
    assert.match(duplicate.stderr, /destination exists/);
    await meetingCommand(home, "finish", { retained, token: second.token, outcome: "complete" });
    assert.strictEqual(readFileSync(join(folder, "meeting.md"), "utf8"), "prep");
    assert.strictEqual(digest(await runbookCall(["history"])), historyDigest);
    assert.strictEqual(digest((await runbookCall(["status"])).pending), digest(pending));
    assert.deepStrictEqual(await runbookCall(["history"]), before);
    assert.deepStrictEqual((await runbookCall(["status"])).pending, pending);
    assert.strictEqual((await runbookCall(["status"])).id, originalId);
    assert.ok(!existsSync(join(runbook, "accepted.md")));
    await appendEvent("attempt-started", { attempt: "apply-combined", owner: "session-combined", job: "apply" });
    const applied = await runbookCall(["apply", "--attempt", "apply-combined", "--proposal", proposed.payload.proposal, "--revision", "1"]);
    assert.strictEqual(applied.event.payload.outcome, "applied");
    assert.strictEqual(readFileSync(join(runbook, "accepted.md"), "utf8"), "# Accepted\n");
  });

  test("runbook-only and no-duty initialization leave meeting records absent", async () => {
    const { home } = configuredHome("runbook-only-duty");
    assert.strictEqual(await meetingCommand(home, "configure", { owner: "session-runbook" }), null);
    assert.strictEqual((await helper(home, ["status"])).status, 0);
    assert.ok(!existsSync(join(home, ".local/state/agents-kit/secretary/meeting-sync")));
    const empty = join(TEST_ROOT, "no-duty");
    mkdirSync(empty);
    assert.strictEqual(await meetingCommand(empty, "configure", { owner: "session-empty" }), null);
    assert.ok(!existsSync(join(empty, ".local/state")));
  });

  test("fixed-clock shared deadlines isolate failed meetings while runbook work continues", () => {
    const { home, runbook } = configuredHome("independent-deadlines");
    const folder = join(home, "meetings");
    mkdirSync(folder);
    writeFileSync(join(home, ".config/agents-kit/config.json"), JSON.stringify({ runbookRoot: runbook, secretary: { duties: { "meeting-sync": { folder, intervalMinutes: 60 } } } }));
    const now = Date.parse("2026-11-02T10:00:00Z");
    const retained = configureMeeting(home, "session-clock", now);
    assert.ok(retained);
    const store = openStore(home, { runbook, intervalMinutes: 15 });
    assert.strictEqual(runbookStatus(store, null, new Date(now)).review.due, true);
    assert.strictEqual(meetingStatus(home, retained, now).due, true);
    append(store, "attempt-started", { attempt: "review-clock", owner: retained.owner, job: "review" }, new Date(now));
    append(store, "review-completed", { attempt: "review-clock", outcome: "partial", summary: "Partial fixture", unavailable: ["source missing"] }, new Date(now));
    const token = startMeeting(home, retained, { now });
    finishMeeting(home, retained, { token, outcome: "failed", now: now + 60000 });
    const meetingDeadline = meetingStatus(home, retained, now + 60000).eligible;
    const reviewDeadline = Date.parse(runbookStatus(store, null, new Date(now + 60000)).review.dueAt!);
    assert.strictEqual(Math.min(reviewDeadline, meetingDeadline), now + 15 * 60000);
    assert.strictEqual(meetingDeadline, now + 61 * 60000);
    append(store, "attempt-started", { attempt: "review-healthy", owner: retained.owner, job: "review" }, new Date(reviewDeadline));
    append(store, "review-completed", { attempt: "review-healthy", outcome: "complete", summary: "Healthy fixture", unavailable: [] }, new Date(reviewDeadline));
    assert.strictEqual(meetingStatus(home, retained, reviewDeadline).due, false);
    const explicit = startMeeting(home, retained, { explicit: true, now: reviewDeadline });
    assert.throws(() => startMeeting(home, retained, { explicit: true, now: reviewDeadline + 1 }), /leased/);
    assert.strictEqual(meetingStatus(home, retained, reviewDeadline).eligible, reviewDeadline + 3600000);
    finishMeeting(home, retained, { token: explicit, outcome: "partial", now: reviewDeadline + 1 });
    assert.strictEqual(meetingStatus(home, retained, reviewDeadline + 1).retry, null);
    const missed = now + 10 * 3600000;
    assert.strictEqual(runbookStatus(store, null, new Date(missed)).review.due, true);
    const coalesced = startMeeting(home, retained, { now: missed });
    finishMeeting(home, retained, { token: coalesced, outcome: "complete", now: missed });
    assert.strictEqual(meetingStatus(home, retained, missed).eligible, missed + 3600000);
    assert.throws(() => startMeeting(home, retained, { now: missed }), /not due/);
  });
});
