import { NODE_COMPILE_CACHE } from "./fixtures/compile-cache.ts";
import assert from "node:assert";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { NO_NAMES, parseArgs, parseNames, watch, type GhResult, type Mode, type Names } from "../scripts/pr-watch.ts";
import { exec } from "./fixtures/process.ts";

const REPO_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(REPO_DIR, "scripts", "pr-watch.ts");
const GUIDE = readFileSync(join(REPO_DIR, "references", "scripts", "pr-watch.md"), "utf8");
const TEST_ROOT = mkdtempSync(join(tmpdir(), "agents-kit-pr-watch-"));
const URL = "https://github.com/acme/widgets/pull/42";
const HEAD = "a".repeat(40);
const PUSHED = "b".repeat(40);
const LATER = "c".repeat(40);
const START = Date.UTC(2026, 0, 1);
const MINUTE = 60_000;

after(() => rmSync(TEST_ROOT, { recursive: true, force: true }));

interface CheckEntry {
  readonly name: string;
  readonly state: string;
  readonly bucket: string;
}

type ChecksReply = readonly CheckEntry[] | "none" | "timeout";

interface Poll {
  readonly state?: string;
  readonly sha?: string;
  readonly headFails?: true;
  readonly checks?: ChecksReply;
}

const passed = (name: string): CheckEntry => ({ name, state: "SUCCESS", bucket: "pass" });
const failed = (name: string): CheckEntry => ({ name, state: "FAILURE", bucket: "fail" });
const pending = (name: string): CheckEntry => ({ name, state: "IN_PROGRESS", bucket: "pending" });
const queued = (name: string): CheckEntry => ({ name, state: "QUEUED", bucket: "pending" });

function reply(stdout: string, status = 0): GhResult {
  return { status, stdout, stderr: "", timedOut: false };
}

const TIMED_OUT: GhResult = { status: null, stdout: "", stderr: "", timedOut: true };
const FAILED: GhResult = { status: 1, stdout: "", stderr: "HTTP 502:\n  bad gateway\n", timedOut: false };

function checksReply(checks: ChecksReply): GhResult {
  if (checks === "timeout") return TIMED_OUT;
  if (checks === "none") return FAILED;
  return reply(JSON.stringify(checks), checks.some((check) => check.bucket === "pending") ? 8 : 0);
}

interface Run {
  readonly outcome: string;
  readonly minutes: number;
  readonly headReads: number;
  readonly checksReads: number;
}

interface Setup {
  readonly names?: Names;
  readonly resume?: string;
  readonly startMinute?: number;
}

async function run(mode: Mode, polls: readonly Poll[] | ((read: number) => Poll), setup: Setup = {}): Promise<Run> {
  const start = START + (setup.startMinute ?? 0) * MINUTE;
  let now = start;
  let headReads = 0;
  let checksReads = 0;
  let current: Poll = {};
  const options = parseArgs([mode, URL, "--head", HEAD, ...(setup.resume === undefined ? [] : ["--resume", setup.resume])]);
  const outcome = await watch(options, setup.names ?? NO_NAMES, {
    now: () => now,
    sleep: async (ms) => {
      now += ms;
    },
  }, (args) => {
    if (args[1] === "checks") {
      checksReads += 1;
      return checksReply(current.checks ?? "none");
    }
    headReads += 1;
    const next = typeof polls === "function" ? polls(headReads) : polls[headReads - 1];
    assert.ok(next, `the watch made an unexpected head read ${headReads}`);
    current = next;
    return next.headFails ? FAILED : reply(JSON.stringify({ state: next.state ?? "OPEN", headRefOid: next.sha ?? HEAD }));
  });
  return { outcome, minutes: (now - start) / MINUTE, headReads, checksReads };
}

const repeat = (count: number, poll: Poll): Poll[] => Array.from({ length: count }, () => poll);
const names = (failing: readonly string[], ignored: readonly string[] = []): Names => parseNames(JSON.stringify({ ignored, failing }));
const continuation = (outcome: string): string => {
  const match = /^(?:waiting|queued): (\S+)/.exec(outcome);
  assert.ok(match, outcome);
  return match[1];
};

describe("push", () => {
  test("a push is reported once the new head has stood for five minutes", async () => {
    const result = await run("push", repeat(6, { sha: PUSHED }));
    assert.deepStrictEqual(result, { outcome: `updated: ${PUSHED}`, minutes: 6, headReads: 6, checksReads: 0 });
  });

  test("another push restarts the five minutes", async () => {
    const result = await run("push", [...repeat(2, { sha: PUSHED }), ...repeat(6, { sha: LATER })]);
    assert.strictEqual(result.outcome, `updated: ${LATER}`);
    assert.strictEqual(result.minutes, 8);
  });

  test("a return to the reviewed head discards the pushed one", async () => {
    const result = await run("push", [...repeat(5, { sha: PUSHED }), {}, ...repeat(6, { sha: PUSHED })]);
    assert.strictEqual(result.outcome, `updated: ${PUSHED}`);
    assert.strictEqual(result.minutes, 12);
  });

  test("a closed or merged pull request ends the watch at its first read", async () => {
    for (const state of ["CLOSED", "MERGED"]) {
      const result = await run("push", [{ state, sha: PUSHED }]);
      assert.strictEqual(result.outcome, `closed: ${state}`);
      assert.strictEqual(result.minutes, 1);
    }
  });

  test("five failed head reads in a row end the watch with a one-line reason", async () => {
    const result = await run("push", repeat(5, { headFails: true }));
    assert.strictEqual(result.outcome, "error: 5 head reads in a row failed: HTTP 502: bad gateway");
    assert.strictEqual(result.minutes, 5);
  });

  test("a successful head read restarts the failure count", async () => {
    const result = await run("push", [...repeat(4, { headFails: true }), {}, ...repeat(4, { headFails: true }), { state: "CLOSED" }]);
    assert.strictEqual(result.outcome, "closed: CLOSED");
    assert.strictEqual(result.minutes, 10);
  });

  test("failed and timed-out checks reads change nothing", async () => {
    const result = await run("push", [...repeat(6, { checks: "none" }), { checks: "timeout" }, { checks: [passed("build")] }], { names: names(["build"]) });
    assert.strictEqual(result.outcome, `cleared: ${HEAD}`);
    assert.strictEqual(result.minutes, 8);
  });

  test("a named failure clears once it passes on the reviewed head and nothing is pending", async () => {
    const result = await run("push", [
      { headFails: true },
      { checks: [failed("build"), passed("lint")] },
      { checks: [passed("build"), pending("lint")] },
      { checks: [passed("build"), failed("lint")] },
    ], { names: names(["build"]) });
    assert.deepStrictEqual(result, { outcome: `cleared: ${HEAD}`, minutes: 4, headReads: 4, checksReads: 3 });
  });

  test("a cancelled named check holds, while a missing one or one that needs an action clears", async () => {
    const result = await run("push", [
      { checks: [{ name: "build", state: "CANCELLED", bucket: "cancel" }] },
      { checks: [{ name: "build", state: "ACTION_REQUIRED", bucket: "fail" }] },
    ], { names: names(["build", "gone"]) });
    assert.strictEqual(result.outcome, `cleared: ${HEAD}`);
    assert.strictEqual(result.minutes, 2);
  });

  test("ignored checks hold nothing, whether pending or named as failing", async () => {
    const result = await run("push", [
      { checks: [failed("build"), pending("lint"), failed("e2e")] },
      { checks: [failed("build"), pending("lint"), passed("e2e")] },
    ], { names: names(["build", "e2e"], ["build", "lint"]) });
    assert.strictEqual(result.outcome, `cleared: ${HEAD}`);
    assert.strictEqual(result.minutes, 2);
  });

  test("a pushed head is reported without reading its checks", async () => {
    const result = await run("push", [{ checks: [failed("build")] }, ...repeat(6, { sha: PUSHED, checks: [passed("build")] })], { names: names(["build"]) });
    assert.deepStrictEqual(result, { outcome: `updated: ${PUSHED}`, minutes: 7, headReads: 7, checksReads: 1 });
  });

  test("without failing names the watch reads no checks, even with ignored names", async () => {
    for (const setup of [{}, { names: names([], ["lint"]) }]) {
      const result = await run("push", [...repeat(3, { checks: [passed("build")] }), { state: "CLOSED" }], setup);
      assert.strictEqual(result.outcome, "closed: CLOSED");
      assert.strictEqual(result.checksReads, 0);
    }
  });
});

describe("renewal", () => {
  test("chained watches keep waiting past four hours and still report a late push", async () => {
    const late = (startMinute: number) => (read: number): Poll => (startMinute + read >= 300 ? { sha: PUSHED } : {});
    let startMinute = 0;
    let resume: string | undefined;
    const outcomes: string[] = [];
    for (let launch = 0; launch < 8; launch++) {
      const result = await run("push", late(startMinute), { startMinute, resume });
      outcomes.push(result.outcome);
      startMinute += result.minutes;
      if (!result.outcome.startsWith("waiting: ")) break;
      assert.strictEqual(result.minutes, 55);
      resume = continuation(result.outcome);
    }
    assert.deepStrictEqual(outcomes, [...Array.from({ length: 5 }, () => "waiting: 0"), `updated: ${PUSHED}`]);
    assert.strictEqual(startMinute, 305);
  });

  test("the fifth failed head read in a row ends the watch even when a renewal falls between them", async () => {
    const first = await run("push", (read) => (read >= 52 ? { headFails: true } : {}));
    assert.strictEqual(first.outcome, "waiting: 4");
    const second = await run("push", [{ headFails: true }], { startMinute: 55, resume: continuation(first.outcome) });
    assert.match(second.outcome, /^error: /);
  });

  test("a fifth failed head read at minute 55 ends the watch instead of renewing it", async () => {
    const result = await run("push", (read) => (read >= 51 ? { headFails: true } : {}));
    assert.match(result.outcome, /^error: /);
    assert.strictEqual(result.minutes, 55);
  });

  test("four stable minutes before a renewal and one after it make five", async () => {
    const first = await run("push", (read) => (read >= 51 ? { sha: PUSHED } : {}));
    assert.strictEqual(first.outcome, `waiting: 0:${PUSHED}:${START + 51 * MINUTE}`);
    const second = await run("push", [{ sha: PUSHED }], { startMinute: 55, resume: continuation(first.outcome) });
    assert.strictEqual(second.outcome, `updated: ${PUSHED}`);
    assert.strictEqual(second.minutes, 1);
  });

  test("a different push after a renewal restarts the five minutes, and a return to the reviewed head drops the pushed one", async () => {
    const resume = `2:${PUSHED}:${START}`;
    const later = await run("push", repeat(6, { sha: LATER }), { startMinute: 55, resume });
    assert.strictEqual(later.outcome, `updated: ${LATER}`);
    assert.strictEqual(later.minutes, 6);
    const returned = await run("push", [{}, ...repeat(6, { sha: PUSHED })], { startMinute: 55, resume });
    assert.strictEqual(returned.outcome, `updated: ${PUSHED}`);
    assert.strictEqual(returned.minutes, 7);
  });

  test("a push that lands between two watches takes its five minutes from the first read that sees it", async () => {
    const result = await run("push", repeat(6, { sha: PUSHED }), { startMinute: 60, resume: "0" });
    assert.strictEqual(result.outcome, `updated: ${PUSHED}`);
    assert.strictEqual(result.minutes, 6);
  });

  test("a clearing check at minute 55 is reported instead of a renewal", async () => {
    const result = await run("push", (read) => ({ checks: [read === 55 ? passed("build") : failed("build")] }), { names: names(["build"]) });
    assert.strictEqual(result.outcome, `cleared: ${HEAD}`);
    assert.strictEqual(result.minutes, 55);
  });

  test("a review watch renews at 55 minutes with a value it accepts back", async () => {
    const first = await run("review", () => ({}));
    assert.strictEqual(first.minutes, 55);
    const second = await run("review", [{ sha: PUSHED }], { startMinute: 55, resume: continuation(first.outcome) });
    assert.strictEqual(second.outcome, `moved: ${PUSHED}`);
  });
});

describe("review", () => {
  test("the first read is immediate and reports a moved head", async () => {
    const result = await run("review", [{ sha: PUSHED }]);
    assert.deepStrictEqual(result, { outcome: `moved: ${PUSHED}`, minutes: 0, headReads: 1, checksReads: 0 });
  });

  test("a closed pull request ends the watch", async () => {
    const result = await run("review", [{}, { state: "MERGED" }]);
    assert.strictEqual(result.outcome, "closed: MERGED");
    assert.strictEqual(result.minutes, 1);
  });

  test("failed head reads are retried without a limit", async () => {
    const result = await run("review", [...repeat(9, { headFails: true }), { sha: PUSHED }]);
    assert.strictEqual(result.outcome, `moved: ${PUSHED}`);
    assert.strictEqual(result.minutes, 9);
  });
});

describe("checks", () => {
  test("the poll settles once no check is pending, whatever the others show", async () => {
    const result = await run("checks", [{ checks: [pending("build"), failed("lint")] }, { checks: [passed("build"), failed("lint")] }]);
    assert.deepStrictEqual(result, { outcome: "settled", minutes: 1, headReads: 2, checksReads: 2 });
  });

  test("a moved head ends the poll before its checks are read", async () => {
    const result = await run("checks", [{ checks: [pending("build")] }, { sha: PUSHED }]);
    assert.deepStrictEqual(result, { outcome: `moved: ${PUSHED}`, minutes: 1, headReads: 2, checksReads: 1 });
  });

  test("a failed head read still leads to the checks read", async () => {
    const result = await run("checks", [{ headFails: true, checks: [pending("build")] }, { headFails: true, checks: [passed("build")] }]);
    assert.strictEqual(result.outcome, "settled");
    assert.strictEqual(result.checksReads, 2);
  });

  test("no check list settles the poll, while a timed-out read is retried", async () => {
    assert.strictEqual((await run("checks", [{ checks: "none" }])).outcome, "settled");
    const retried = await run("checks", [{ checks: "timeout" }, { checks: [pending("build")] }, { checks: [] }]);
    assert.strictEqual(retried.outcome, "settled");
    assert.strictEqual(retried.minutes, 2);
  });

  test("the poll gives up after 30 minutes, also when every read times out", async () => {
    for (const checks of [[pending("build")], "timeout"] as const) {
      const result = await run("checks", () => ({ checks }));
      assert.deepStrictEqual(result, { outcome: "pending", minutes: 30, headReads: 31, checksReads: 31 });
    }
  });

  test("an ignored pending check does not hold the poll, and omitted names count every check", async () => {
    const polls = [{ checks: [pending("lint")] }, { checks: [passed("lint")] }];
    assert.strictEqual((await run("checks", polls, { names: names([], ["lint"]) })).minutes, 0);
    assert.strictEqual((await run("checks", polls)).minutes, 1);
  });
});

describe("queued checks", () => {
  test("checks that only stay queued are named after ten minutes", async () => {
    const result = await run("checks", () => ({ checks: [queued("build"), queued('e2e "smoke"'), passed("lint")] }));
    assert.strictEqual(result.outcome, `queued: ${START} ["build","e2e \\"smoke\\""]`);
    assert.strictEqual(result.minutes, 10);
  });

  test("a running check holds the notice until it ends, and an ignored queued check never causes one", async () => {
    const running = await run("checks", (read) => ({ checks: [queued("build"), read <= 15 ? pending("e2e") : passed("e2e")] }));
    assert.strictEqual(running.outcome, `queued: ${START} ["build"]`);
    assert.strictEqual(running.minutes, 15);
    const ignored = await run("checks", (read) => ({ checks: [queued("lint"), read <= 15 ? pending("build") : passed("build")] }), { names: names([], ["lint"]) });
    assert.strictEqual(ignored.outcome, "settled");
  });

  test("a check that starts and is queued again gets its ten minutes anew, and a timed-out read keeps them", async () => {
    const result = await run("checks", (read) => ({ checks: read === 6 ? [pending("build")] : read === 9 ? "timeout" : [queued("build")] }));
    assert.strictEqual(result.outcome, `queued: ${START} ["build"]`);
    assert.strictEqual(result.minutes, 16);
  });

  test("after the notice the poll waits quietly until the thirtieth minute from its original start", async () => {
    const first = await run("checks", () => ({ checks: [queued("build")] }));
    const second = await run("checks", () => ({ checks: [queued("build")] }), { startMinute: 12, resume: continuation(first.outcome) });
    assert.strictEqual(second.outcome, "pending");
    assert.strictEqual(second.minutes, 18);
  });

  test("a check that starts after the notice settles the poll once it ends", async () => {
    const resume = String(START);
    const result = await run("checks", (read) => ({ checks: [read <= 3 ? pending("build") : passed("build")] }), { startMinute: 11, resume });
    assert.strictEqual(result.outcome, "settled");
    assert.strictEqual(result.minutes, 3);
  });

  test("at the deadline the poll ends instead of reporting a queue", async () => {
    const result = await run("checks", (read) => ({ checks: [read <= 20 ? pending("build") : queued("build")] }));
    assert.strictEqual(result.outcome, "pending");
    assert.strictEqual(result.minutes, 30);
  });
});

describe("input", () => {
  test("arguments outside the contract are refused", () => {
    const base = ["push", URL, "--head", HEAD];
    const refused = [
      [],
      ["push"],
      ["watch", URL, "--head", HEAD],
      ["push", "42", "--head", HEAD],
      ["push", "https://github.com/acme/widgets", "--head", HEAD],
      ["push", URL],
      ["push", URL, "--head", HEAD.slice(0, 12)],
      [...base, "extra"],
      [...base, "--every", "5"],
      ["review", URL, "--head", HEAD, "--names"],
      ["checks", URL, "--head", HEAD, "--resume", "0"],
      ["checks", URL, "--head", HEAD, "--resume", `${START} ["build"]`],
      [...base, "--resume", "5"],
      [...base, "--resume", ""],
      [...base, "--resume", `0:${PUSHED}`],
      [...base, "--resume", `0:${PUSHED.slice(0, 12)}:${START}`],
      [...base, "--resume", `0:${HEAD}:${START}`],
      [...base, "--resume", "0; rm -rf ~"],
    ];
    for (const args of refused) assert.throws(() => parseArgs(args), { code: 2, message: /usage: node scripts\/pr-watch\.ts/ }, JSON.stringify(args));
  });

  test("names outside the contract are refused, and an omitted list is empty", () => {
    for (const text of ["", "lint", "[]", "null", '{"ignored":"lint"}', '{"failing":[1]}', '{"ignore":[]}', '{"ignored":["lint"]']) {
      assert.throws(() => parseNames(text), { code: 2, message: /^--names needs / }, text);
    }
    assert.deepStrictEqual(parseNames('{"ignored":["lint"]}'), { ignored: new Set(["lint"]), failing: new Set() });
    assert.deepStrictEqual(parseNames("{}"), NO_NAMES);
  });
});

interface FakeGh {
  readonly env: NodeJS.ProcessEnv;
  readonly calls: () => string[];
  readonly hungPid: string;
}

function fakeGh(name: string, view: string, checks: string): FakeGh {
  const root = join(TEST_ROOT, name);
  const bin = join(root, "bin");
  const log = join(root, "calls");
  const hungPid = join(root, "hung-pid");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(root, "view"), view);
  writeFileSync(join(root, "checks"), checks);
  const gh = join(bin, "gh");
  writeFileSync(gh, `#!/bin/sh
printf '%s %s %s%s %s\\n' "$GH_HOST" "$GH_REPO" "$CLICOLOR_FORCE" "$GH_FORCE_TTY" "$*" >> "$FAKE_GH_ROOT/calls"
if [ "$(cat "$FAKE_GH_ROOT/$2")" = HANG ]; then
  trap '' TERM INT HUP
  echo $$ > "$FAKE_GH_ROOT/hung-pid"
  exec sleep 300
fi
cat "$FAKE_GH_ROOT/$2"
[ "$2" = view ] || exit 8
`);
  chmodSync(gh, 0o755);
  return {
    env: { ...process.env, NODE_COMPILE_CACHE, FAKE_GH_ROOT: root, GH_HOST: "elsewhere.example", GH_REPO: "other/repo", CLICOLOR_FORCE: "1", GH_FORCE_TTY: "1", PATH: `${bin}${delimiter}${process.env.PATH ?? ""}` },
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []),
    hungPid,
  };
}

const LAUNCH = { encoding: "utf8", timeout: 60_000, killSignal: "SIGKILL" } as const;
const ENTERPRISE_URL = "https://git.example.com/acme/widgets/pull/7";
const openAt = (sha: string): string => JSON.stringify({ state: "OPEN", headRefOid: sha });

describe("CLI", { concurrency: true }, () => {
  test("the guide's command passes hostile check names intact and reads the named pull request on its own host", async () => {
    const hostile = 'e2e "smoke" it\'s $HOME `id` $(id)';
    const gh = fakeGh("guide", openAt(HEAD), JSON.stringify([pending(hostile), passed("build")]));
    const command = GUIDE.match(/```sh\n([\s\S]*?)```/)?.[1]
      .replace("<kit-root>", REPO_DIR)
      .replace("<review|checks|push>", "checks")
      .replace("<PR-URL>", ENTERPRISE_URL)
      .replace("<full-sha>", HEAD)
      .replace('"ignored":[]', () => `"ignored":${JSON.stringify([hostile])}`);
    assert.ok(command, "the guide fences the command");

    const result = await exec("sh", ["-c", command], { ...LAUNCH, env: gh.env });

    assert.strictEqual(result.stderr, "");
    assert.strictEqual(result.stdout, "settled\n");
    assert.strictEqual(result.status, 0);
    assert.deepStrictEqual(gh.calls(), [
      "git.example.com git.example.com/acme/widgets 0 pr view 7 --json state,headRefOid",
      "git.example.com git.example.com/acme/widgets 0 pr checks 7 --json name,state,bucket",
    ]);
  });

  test("a moved head is printed as one line with status 0", async () => {
    const gh = fakeGh("moved", openAt(PUSHED), "");
    const result = await exec(process.execPath, [SCRIPT, "review", ENTERPRISE_URL, "--head", HEAD], { ...LAUNCH, env: gh.env });
    assert.strictEqual(result.stdout, `moved: ${PUSHED}\n`);
    assert.strictEqual(result.status, 0, result.stderr);
  });

  test("invalid names end with status 2 before gh runs", async () => {
    const gh = fakeGh("names", openAt(HEAD), "[]");
    const result = await exec(process.execPath, [SCRIPT, "checks", ENTERPRISE_URL, "--head", HEAD, "--names"], { ...LAUNCH, env: gh.env, input: "lint, build" });
    assert.strictEqual(result.status, 2);
    assert.strictEqual(result.stdout, "");
    assert.match(result.stderr, /^\[pr-watch\] --names needs /);
    assert.deepStrictEqual(gh.calls(), []);
  });

  test("names that never arrive end the launch at the read deadline", async () => {
    const program = `import { main } from ${JSON.stringify(pathToFileURL(SCRIPT).href)}; await main(process.argv.slice(1), 500);`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", program, "checks", ENTERPRISE_URL, "--head", HEAD, "--names"], { stdio: ["pipe", "ignore", "pipe"], timeout: LAUNCH.timeout, killSignal: LAUNCH.killSignal });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const [, signal] = await once(child, "close");
    assert.strictEqual(signal, null, "the read has its own deadline");
    assert.match(stderr, /--names needs /);
  });

  test("a gh call that ignores normal termination is ended at the read deadline and leaves no process", async () => {
    const gh = fakeGh("hung", "HANG", "[]");
    const program = `import { main } from ${JSON.stringify(pathToFileURL(SCRIPT).href)}; await main(process.argv.slice(1), 1500);`;
    const result = await exec(process.execPath, ["--input-type=module", "-e", program, "checks", ENTERPRISE_URL, "--head", HEAD], { ...LAUNCH, env: gh.env });
    assert.strictEqual(result.stdout, "settled\n", result.stderr);
    assert.strictEqual(gh.calls().length, 2);
    assert.throws(() => process.kill(Number(readFileSync(gh.hungPid, "utf8")), 0), { code: "ESRCH" });
  });
});
