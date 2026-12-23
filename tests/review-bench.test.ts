import "./fixtures/compile-cache.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync,
  symlinkSync, writeFileSync,
} from "node:fs";
import { cp, rm } from "node:fs/promises";
import { devNull, tmpdir, userInfo } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { exec } from "./fixtures/process.ts";
import { benchDir, compare, judge, prepare, readPulls, repositoryDir, review, type Bench, type Pull, type ReviewOptions } from "../scripts/review-bench.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(REPO, "scripts/review-bench.ts");
const TEMP = realpathSync(mkdtempSync(join(tmpdir(), "review-bench-tests-")));
after(() => rm(TEMP, { recursive: true, force: true }));

const GIT_ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: "1", GIT_TEMPLATE_DIR: "",
  GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.com", GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.com",
};
const git = (root: string, ...args: string[]) => execFileSync("git", ["-C", root, ...args], { env: GIT_ENV, encoding: "utf8" }).trim();

function commitFiles(root: string, files: Record<string, string>): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "--message", "fixture");
  return git(root, "rev-parse", "HEAD");
}

function newRepository(path: string): string {
  mkdirSync(path, { recursive: true });
  git(path, "init", "--quiet", "--initial-branch=trunk");
  return path;
}

const PULLS = [{ nwo: "acme/shop", number: 7 }, { nwo: "acme/tools", number: 12 }];

const FAKE_EVAL = `
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { AuthStorage, createAgentSession, DefaultResourceLoader, getAgentDir, ModelRegistry, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { Judged } from "../lib/judged.js";
const option = (name: string) => process.argv[process.argv.indexOf(name) + 1];
const { findings } = JSON.parse(readFileSync(option("--candidate"), "utf8"));
if (findings.length === 0 && !process.argv.includes("--allow-empty")) throw new Error("candidate input produced 0 findings");
const registry = ModelRegistry.create(AuthStorage.create());
const model = registry.getAvailable().find((entry: any) => entry.provider === option("--provider") && entry.id === option("--model"));
const open = async (cwd: string, extra: object) => {
  const resourceLoader = new DefaultResourceLoader({ cwd, agentDir: getAgentDir(), systemPrompt: "Judge." });
  await resourceLoader.reload();
  return (await createAgentSession({ cwd, model, resourceLoader, sessionManager: SessionManager.inMemory(), settingsManager: SettingsManager.inMemory({}), ...extra })).session;
};
const matcher = await open(process.cwd(), { thinkingLevel: "low", noTools: "all" });
const classifier = await open(option("--snapshot-dir"), { thinkingLevel: "medium", tools: ["read", "grep", "find", "ls"] });
let turns = 0;
classifier.subscribe((event: any) => { if (event.type === "turn_end") turns += 1; });
const answers: string[] = [];
for (const [index] of findings.slice(0, 3).entries()) for (const session of [matcher, classifier]) {
  await session.prompt("finding " + index);
  answers.push(session.messages.at(-1).content[0].text);
}
matcher.dispose();
writeFileSync(option("--output"), JSON.stringify(new Judged(answers, turns)));
process.exit(0);
`;

interface Remotes { readonly root: string; readonly commit: string }

function remotes(): Remotes {
  const root = mkdtempSync(join(TEMP, "remotes-"));
  const entries = PULLS.map(({ nwo, number }) => {
    const repository = newRepository(join(root, `${nwo.replace("/", "_")}.git`));
    const base = commitFiles(repository, { "src/cart.ts": "export const total = 1;\n", "src/api/index.ts": "export {};\n", "docs/index.ts": "export {};\n" });
    const head = commitFiles(repository, { "src/cart.ts": "export const total = 2;\n", "src/tax.ts": "export const tax = 3;\n" });
    return { nwo, repo: `https://github.com/${nwo}`, pr_number: number, base, head, title: "Change", body: "" };
  });
  const benchmark = newRepository(join(root, "benchmark"));
  const commit = commitFiles(benchmark, {
    "corpus/test/test.json": JSON.stringify(entries), "package.json": '{ "type": "module" }', "scripts/eval/eval.ts": FAKE_EVAL,
    "scripts/lib/judged.ts": "export class Judged { constructor(public answers: string[], public turns: number) {} }\n",
  });
  return { root, commit };
}

let shared: Remotes;
before(() => { shared = remotes(); });

function ownRemotes(): Remotes {
  const root = mkdtempSync(join(TEMP, "remotes-"));
  cpSync(shared.root, root, { recursive: true });
  return { ...shared, root };
}

function newBench({ root, commit } = shared): Bench {
  return {
    commit,
    benchmarkUrl: join(root, "benchmark"),
    repositoryUrl: nwo => join(root, `${nwo.replace("/", "_")}.git`),
    home: mkdtempSync(join(TEMP, "home-")),
    kitRoot: REPO,
    workRoot: TEMP,
    env: {},
  };
}

async function prepared(bench: Bench): Promise<Pull[]> {
  assert.equal(await prepare(bench, () => {}), 0);
  return readPulls(bench);
}

const KIT_FILES = {
  "CORE_RULES.md": "# Rules\n",
  "skills/review-code/SKILL.md": "---\nname: review-code\n---\n\nReview.\n",
  "references/workflow/reviewer-contract.md": "# Contract\n",
  "references/maintenance/scripts.md": "# Scripts\n",
  "agents/reviewer.md": "---\nname: reviewer\nmodel: opus\neffort: xhigh\n---\n\nReview.\n",
  "agents/reviewer.toml": 'name = "reviewer"\nmodel = "gpt-9-sol"\nmodel_reasoning_effort = "xhigh"\n',
};

const FAKE_CLAUDE = `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path");
if (process.argv[2] === "--version") { console.log("9.9.9 (Fake Claude)"); process.exit(0); }
const home = process.env.HOME, args = process.argv.slice(2), repo = path.basename(process.cwd());
const option = name => args[args.indexOf(name) + 1];
if (args.includes("--json-schema")) {
  const input = fs.readFileSync(0, "utf8"), answers = path.join(home, "splits.json");
  const [findings, ...rest] = JSON.parse(fs.readFileSync(answers, "utf8"));
  if (rest.length > 0) fs.writeFileSync(answers, JSON.stringify(rest));
  fs.appendFileSync(path.join(home, "launches.jsonl"), JSON.stringify({ kind: "split", args, input }) + "\\n");
  const state = path.join(home, "judge.json"), { split, isPassing } = fs.existsSync(state) ? JSON.parse(fs.readFileSync(state, "utf8")) : {};
  if (split === "hang") { setInterval(() => {}, 1000); return; }
  if (isPassing) fs.rmSync(state);
  if (split !== undefined) { console.log(JSON.stringify({ is_error: true, result: split })); process.exit(1); }
  console.log(JSON.stringify({ is_error: false, result: "", structured_output: { findings }, total_cost_usd: 0.25 }));
  return;
}
if (!args.includes("stream-json")) {
  const input = fs.readFileSync(0, "utf8"), state = path.join(home, "judge.json"), isNew = args.includes("--session-id");
  const plan = fs.existsSync(state) ? JSON.parse(fs.readFileSync(state, "utf8")) : {};
  const session = option(isNew ? "--session-id" : "--resume"), file = path.join(home, ".claude", "projects", process.cwd().replace(/[^A-Za-z0-9]/g, "-"), session + ".jsonl");
  fs.appendFileSync(path.join(home, "launches.jsonl"), JSON.stringify({ kind: "judge", args, input, cwd: process.cwd() }) + "\\n");
  if (isNew === fs.existsSync(file)) { console.error("session state is wrong"); process.exit(1); }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, input + "\\n");
  if (plan.hang === input) { setInterval(() => {}, 1000); return; }
  if (plan.failures > 0 && (plan.on ?? input) === input) {
    fs.writeFileSync(state, JSON.stringify({ ...plan, failures: plan.failures - 1 }));
    console.log(JSON.stringify({ is_error: true, result: plan.message ?? "Overloaded" }));
    process.exit(1);
  }
  const turn = fs.readFileSync(file, "utf8").trim().split("\\n").length;
  console.log(JSON.stringify({ is_error: false, result: "answer to " + input, total_cost_usd: turn }));
  return;
}
const plan = { cost: 1.5, used: 0.2, model: "claude-opus-5-6", effort: "xhigh", reviewers: 1, ...JSON.parse(fs.readFileSync(path.join(home, "plan.json"), "utf8"))[repo] };
const slug = process.cwd().replace(/[^A-Za-z0-9]/g, "-"), session = option("--session-id");
const folder = path.join(home, ".claude", "projects", slug);
const say = event => console.log(JSON.stringify(event));
const record = (file, model, effort) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ type: "assistant", effort, message: { model } }) + "\\n"); };
fs.appendFileSync(path.join(home, "launches.jsonl"), JSON.stringify({ repo, args, cwd: process.cwd(), env: process.env, settings: JSON.parse(fs.readFileSync(option("--settings"), "utf8")) }) + "\\n");
const status = plan.rejected ? "rejected" : "allowed", resetsAt = Date.now() / 1000 + 9000;
const oneModel = plan.usedByModel === undefined ? {} : { seven_day_opus: { utilization: plan.usedByModel, resetsAt } };
say({ type: "rate_limit_event", rate_limit_info: { status, rateLimitType: "seven_day", unifiedWindows: { seven_day: { utilization: plan.used, resetsAt }, ...oneModel } } });
record(path.join(folder, session + ".jsonl"), "claude-opus-5-6", "xhigh");
for (let index = 1; index <= plan.reviewers; index += 1) {
  say({ type: "system", subtype: "task_started", task_id: "r" + index, subagent_type: "reviewer" });
  record(path.join(folder, session, "subagents", "agent-r" + index + ".jsonl"), plan.model, plan.effort);
}
if (plan.change) fs.appendFileSync(plan.change, "changed\\n");
const finish = () => {
  say({ type: "result", result: "Launched the reviewer.", total_cost_usd: 0.5, is_error: false });
  if (plan.reply !== null) say({ type: "result", result: plan.reply ?? "1. **Major** src/cart.ts:1 wrong total\\n\\n- **Review pass:** delegated (claude-opus-5-6; scripts: none exposed)", total_cost_usd: plan.cost, is_error: plan.isError ?? false });
  process.exitCode = plan.exit ?? 0;
};
if (plan.hang) setInterval(() => {}, 1000);
else if (plan.release) {
  fs.writeFileSync(plan.release + ".waiting", "");
  const timer = setInterval(() => { if (fs.existsSync(plan.release)) { clearInterval(timer); finish(); } }, 20);
} else finish();
`;

const FAKE_CODEX = `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path");
const args = process.argv.slice(2), home = process.env.HOME;
if (args[0] === "--version") { console.log("codex-cli 9.9.9"); process.exit(0); }
const repo = path.basename(process.cwd()), prompt = fs.readFileSync(0, "utf8");
const settings = Object.fromEntries(args.flatMap((arg, index) => arg === "-c" ? [[args[index + 1].slice(0, args[index + 1].indexOf("=")), args[index + 1].slice(args[index + 1].indexOf("=") + 1)]] : []));
const filesystem = Object.fromEntries([...settings["permissions.review.filesystem"].matchAll(/"([^"]+)"="([^"]+)"/g)].map(match => [match[1], match[2]]));
const plan = { used: 20, model: "gpt-9-sol", effort: "xhigh", reviewers: 1, ...JSON.parse(fs.readFileSync(path.join(home, "plan.json"), "utf8"))[repo] };
fs.appendFileSync(path.join(home, "launches.jsonl"), JSON.stringify({ repo, args, prompt, cwd: process.cwd(), env: process.env, settings, filesystem }) + "\\n");
const say = event => console.log(JSON.stringify(event));
const day = new Date(), session = "root-" + process.pid;
const folder = path.join(home, ".codex", "sessions", String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0"));
const log = (id, role, model, effort, tokens, isOpen) => {
  const entries = Object.entries(filesystem).filter(([path, access]) => access === "deny" && !(isOpen && path.endsWith("agents-kit"))).map(([path, access]) => ({ path: { type: "path", path }, access }));
  const usage = { input_tokens: tokens - 10, cached_input_tokens: 5, output_tokens: 10, total_tokens: tokens };
  const window = { used_percent: plan.used, window_minutes: 10080, resets_at: Date.now() / 1000 + 9000 };
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "rollout-" + id + ".jsonl"), [
    { type: "session_meta", payload: { id, session_id: session, agent_role: role } },
    { type: "turn_context", payload: { model, effort, permission_profile: { file_system: { entries }, network: plan.network ?? "restricted" } } },
    { type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { ...usage, total_tokens: 1 } }, rate_limits: null } },
    { type: "event_msg", payload: { type: "token_count", info: { total_token_usage: usage }, rate_limits: { primary: { ...window, window_minutes: 300, used_percent: 99 }, secondary: window, rate_limit_reached_type: plan.rejected ? "primary" : null } } },
  ].map(record => JSON.stringify(record)).join("\\n") + "\\n");
};
say({ type: "thread.started", thread_id: session });
log(session, null, plan.sessionModel ?? "gpt-9-sol", "xhigh", 100, plan.open === "session");
for (let index = 1; index <= plan.reviewers; index += 1) log("reviewer-" + index + "-" + process.pid, "reviewer", plan.model, plan.effort, 1000, plan.open === "reviewer");
if (plan.change) fs.appendFileSync(plan.change, "changed\\n");
const finish = () => {
  if (plan.isError) { say({ type: "turn.failed", error: { message: plan.reply } }); process.exitCode = 1; return; }
  if (plan.reply !== null) say({ type: "item.completed", item: { type: "agent_message", text: plan.reply ?? "1. **Major** src/cart.ts:1 wrong total\\n\\n- **Review pass:** delegated (gpt-9-sol; scripts: none exposed)" } });
  if (!plan.exit) say({ type: "turn.completed" });
  process.exitCode = plan.exit ?? 0;
};
if (plan.hang) setInterval(() => {}, 1000);
else if (plan.release) {
  fs.writeFileSync(plan.release + ".waiting", "");
  const timer = setInterval(() => { if (fs.existsSync(plan.release)) { clearInterval(timer); finish(); } }, 20);
} else finish();
`;

interface Machine { readonly bench: Bench; readonly kit: string; readonly plan: (plans: Record<string, object>) => void; readonly launches: () => any[] }

const FAKES = join(TEMP, "bin");
let template: string;
before(async () => {
  template = mkdtempSync(join(TEMP, "machine-"));
  const kit = newRepository(join(template, "kit"));
  mkdirSync(join(kit, "antigravity", "agents"), { recursive: true });
  mkdirSync(join(kit, "skills", "review-code"), { recursive: true });
  symlinkSync("../../references", join(kit, "skills", "review-code", "references"));
  cpSync(join(REPO, "setup.ts"), join(kit, "setup.ts"));
  commitFiles(kit, KIT_FILES);
  const home = join(template, "home");
  for (const folder of [".claude", ".codex"]) mkdirSync(join(home, folder), { recursive: true });
  execFileSync(process.execPath, [join(kit, "setup.ts")], { env: { ...process.env, HOME: home }, stdio: "ignore" });
  mkdirSync(FAKES);
  for (const [name, source] of [["claude", FAKE_CLAUDE], ["codex", FAKE_CODEX]] as const) {
    writeFileSync(join(FAKES, name), source);
    chmodSync(join(FAKES, name), 0o755);
  }
  writeFileSync(join(home, "plan.json"), "{}");
  const bench = { ...newBench(), home };
  const repositories = (await prepared(bench)).map(pull => repositoryDir(bench, pull));
  for (const repository of [kit, ...repositories]) git(repository, "repack", "-a", "-d", "--quiet");
  const unused = [
    join(home, ".gemini"), join(home, ".local", "share"), join(benchDir(bench), "benchmark", ".git"),
    ...repositories.flatMap(repository => ["hooks", "logs"].map(name => join(repository, ".git", name))),
  ];
  await Promise.all(unused.map(path => rm(path, { recursive: true, force: true })));
});

async function machine(): Promise<Machine> {
  const root = mkdtempSync(join(TEMP, "machine-"));
  await cp(template, root, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
  const [home, kit, workRoot] = [join(root, "home"), join(root, "kit"), join(root, "work")];
  mkdirSync(workRoot);
  const env = { PATH: [FAKES, process.env.PATH].join(delimiter), HOME: home, NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE, ANTHROPIC_API_KEY: "secret", CLAUDECODE: "1" };
  const launches = join(home, "launches.jsonl");
  return {
    bench: { ...newBench(), home, kitRoot: kit, workRoot, env },
    kit,
    plan: plans => writeFileSync(join(home, "plan.json"), JSON.stringify(plans)),
    launches: () => existsSync(launches) ? readFileSync(launches, "utf8").split("\n").slice(0, -1).map(line => JSON.parse(line)) : [],
  };
}

const resultSet = (bench: Bench) => {
  const results = join(benchDir(bench), "results");
  const names = readdirSync(results);
  assert.equal(names.length, 1);
  assert.match(names[0], /^(claude|codex)-[0-9a-f]{12}$/);
  return join(results, names[0]);
};
const runOf = (bench: Bench, repo: string) => {
  const pull = readPulls(bench).find(entry => entry.nwo === `acme/${repo}`)!;
  return JSON.parse(readFileSync(join(resultSet(bench), pull.key, "run.json"), "utf8"));
};

async function reviewOn(host: ReviewOptions["host"], bench: Bench, options: Partial<ReviewOptions> = {}, signal?: AbortSignal): Promise<{ code: number; output: string }> {
  const lines: string[] = [];
  const code = await review(bench, { host, prs: [], stopAtPercent: 85, atOnce: 2, minutes: 5, ...options }, line => lines.push(line), signal);
  return { code, output: lines.join("\n") };
}

const eventually = async (isDone: () => boolean) => { while (!isDone()) await new Promise(done => setTimeout(done, 20)); };

function queueThirdPull(bench: Bench): void {
  const list = join(benchDir(bench), "benchmark", "corpus/test/test.json");
  const entries = JSON.parse(readFileSync(list, "utf8"));
  writeFileSync(list, JSON.stringify([...entries, { ...entries[0], nwo: "acme/extra" }]));
  const [shop, , extra] = readPulls(bench);
  cpSync(repositoryDir(bench, shop), repositoryDir(bench, extra), { recursive: true });
}

const HOSTS = {
  claude: {
    title: "Claude Code", folder: ".claude", cli: "9.9.9 (Fake Claude)", model: "claude-opus-5-6", pin: "opus", usage: { usd: 1.5 }, percent: (used: number) => used / 100,
    error: /ended with status 1: Claude Code reported an error: Not logged in/, refusal: /Claude Code's seven_day usage limit is reached/,
  },
  codex: {
    title: "Codex", folder: ".codex", cli: "codex-cli 9.9.9", model: "gpt-9-sol", pin: "gpt-9-sol", usage: { tokens: 1100, input: 1080, cached: 10, output: 20 }, percent: (used: number) => used,
    error: /ended with status 1: Codex reported an error: Not logged in/, refusal: /Codex's usage limit is reached: primary/,
  },
} as const;

describe("review-bench", { concurrency: 4 }, () => {
  describe("prepare", { concurrency: 4 }, () => {
    test("each PR becomes a repository whose main...change range is the listed change, with no remote", async () => {
      const bench = newBench();
      const pulls = await prepared(bench);
      assert.deepEqual(pulls.map(pull => pull.nwo), PULLS.map(pull => pull.nwo));
      for (const pull of pulls) {
        const root = repositoryDir(bench, pull);
        assert.equal(git(root, "diff", "main...change"), git(bench.repositoryUrl(pull.nwo), "diff", pull.base, pull.head));
        assert.equal(git(root, "merge-base", "main", "change"), pull.base);
        assert.equal(git(root, "rev-parse", "HEAD"), pull.head);
        assert.equal(git(root, "symbolic-ref", "--short", "HEAD"), "change");
        assert.equal(git(root, "remote"), "");
        assert.equal(existsSync(join(root, ".git", "FETCH_HEAD")), false);
      }
    });

    test("a second run changes nothing", async () => {
      const bench = newBench();
      await prepared(bench);
      const snapshot = () => readdirSync(benchDir(bench), { recursive: true, encoding: "utf8" }).sort()
        .map(path => [path, statSync(join(benchDir(bench), path)).mtimeMs]);
      const before = snapshot();
      await prepared(bench);
      assert.deepEqual(snapshot(), before);
    });

    test("a failed download names its PR, keeps the others and is retried by the next run", async () => {
      const source = ownRemotes();
      const bench = newBench(source);
      const missing = join(source.root, "acme_tools.git");
      renameSync(missing, `${missing}.away`);
      const lines: string[] = [];
      assert.equal(await prepare(bench, line => lines.push(line)), 1);
      const [shop, tools] = readPulls(bench);
      assert.match(lines.find(line => line.startsWith(tools.key))!, /: failed: git fetch failed: /);
      assert.equal(existsSync(repositoryDir(bench, tools)), false);
      assert.equal(existsSync(repositoryDir(bench, shop)), true);
      renameSync(`${missing}.away`, missing);
      await prepared(bench);
      assert.equal(git(repositoryDir(bench, tools), "rev-parse", "change"), tools.head);
    });

    test("a base that is not the merge base is refused", async () => {
      const { root } = ownRemotes();
      const list = join(root, "benchmark", "corpus/test/test.json");
      const entries = JSON.parse(readFileSync(list, "utf8"));
      const repository = join(root, "acme_shop.git");
      git(repository, "checkout", "--quiet", "-b", "side", entries[0].base);
      const side = commitFiles(repository, { "src/other.ts": "export {};\n" });
      const commit = commitFiles(join(root, "benchmark"), { "corpus/test/test.json": JSON.stringify([{ ...entries[0], base: side }]) });
      const lines: string[] = [];
      assert.equal(await prepare(newBench({ root, commit }), line => lines.push(line)), 1);
      assert.match(lines.join("\n"), new RegExp(`the merge base is ${entries[0].base}, not the listed ${side}`));
    });
  });

  for (const host of ["claude", "codex"] as const) describe(`review on ${HOSTS[host].title}`, { concurrency: 8, timeout: 120_000 }, () => {
    const { folder, cli, model, pin, usage, percent, error, refusal } = HOSTS[host];
    const runReviews = (bench: Bench, options: Partial<ReviewOptions> = {}, signal?: AbortSignal) => reviewOn(host, bench, options, signal);

    test("a finished review is counted once, with its reply and record", async () => {
      const { bench, kit, launches } = await machine();
      const first = await runReviews(bench);
      assert.equal(first.code, 0, first.output);
      const run = runOf(bench, "shop");
      assert.deepEqual(
        [run.pr, run.host, run.kit, run.cli, run.counted, run.reason, run.model, run.effort, run.reviewers, run.usage, run.weekly.after],
        ["acme/shop", host, git(kit, "rev-parse", "HEAD"), cli, true, null, model, "xhigh", 1, usage, 0.2],
      );
      assert.equal(typeof run.minutes, "number");
      assert.match(readFileSync(join(resultSet(bench), readPulls(bench)[0].key, "reply.md"), "utf8"), /wrong total/);
      assert.deepEqual(readdirSync(bench.workRoot), []);
      if (host === "claude") assert.deepEqual(readdirSync(join(bench.home, ".claude", "projects")), []);
      const second = await runReviews(bench);
      assert.equal(second.code, 0);
      assert.equal(launches().length, 2);
    });

    for (const [name, plan, reason] of [
      ["fewer reviewer logs than reviewers", { reply: `**Review pass:** delegated (${model} ×2; 2 slices; completed 2/2; scripts: none exposed)` }, /counts 2 reviewers, but only 1/],
      ["another reviewer model", { model: "claude-sonnet-5" }, new RegExp(`^reviewer \\S+ ran on claude-sonnet-5, not on the pinned ${pin} at xhigh$`)],
      ["another reviewer effort", { effort: "high" }, new RegExp(`^reviewer \\S+ ran on high, not on the pinned ${pin} at xhigh$`)],
      ["an error result", { reply: "Not logged in", isError: true, exit: 1 }, error],
      ["no result", { reply: null, exit: 3 }, /^ended with status 3: /],
    ] as const) {
      test(`a review with ${name} fails`, async () => {
        const { bench, plan: setPlan } = await machine();
        setPlan({ shop: plan });
        const { code, output } = await runReviews(bench, { prs: ["acme/shop"] });
        assert.equal(code, 1);
        assert.match(output, /acme\/shop: failed: [\s\S]*0 of 1 reviews counted/);
        const run = runOf(bench, "shop");
        assert.equal(run.counted, false);
        assert.match(run.reason, reason);
      });
    }

    test("a complete sliced review counts", async () => {
      const { bench, plan } = await machine();
      plan({ shop: { reviewers: 2, reply: "**Review pass:** delegated (Opus 5.6 ×2; 2 slices; completed 2/2; scripts: reviewer 1 unavailable (pip; no network))" } });
      assert.equal((await runReviews(bench, { prs: ["acme/shop"] })).code, 0);
      assert.equal(runOf(bench, "shop").reviewers, 2);
    });

    test("a run stopped with several reviews under way starts no queued one, and the next run finishes all", async () => {
      const { bench, plan, launches } = await machine();
      queueThirdPull(bench);
      const neverReleased = ["shop", "tools"].map(repo => join(bench.home, `release-${repo}`));
      plan({ shop: { release: neverReleased[0] }, tools: { release: neverReleased[1] } });
      const controller = new AbortController();
      const running = runReviews(bench, {}, controller.signal);
      await eventually(() => neverReleased.every(path => existsSync(`${path}.waiting`)));
      controller.abort();
      const { code, output } = await running;
      assert.equal(code, 1);
      assert.match(output, /Stopped: it was interrupted[\s\S]*0 of 3 reviews counted/);
      assert.deepEqual(["shop", "tools"].map(repo => runOf(bench, repo).reason), ["interrupted", "interrupted"]);
      assert.deepEqual(readdirSync(bench.workRoot), []);
      if (host === "claude") assert.deepEqual(readdirSync(join(bench.home, ".claude", "projects")), []);
      plan({});
      assert.equal((await runReviews(bench)).code, 0);
      assert.deepEqual(launches().map(launch => launch.repo).sort(), ["extra", "shop", "shop", "tools", "tools"]);
    });

    test("usage that a running review reports stops later launches, and that review still counts", async () => {
      const { bench, plan, launches } = await machine();
      queueThirdPull(bench);
      const release = { shop: join(bench.home, "release-shop"), tools: join(bench.home, "release-tools") };
      plan({ shop: { used: percent(85), release: release.shop }, tools: { release: release.tools } });
      const running = runReviews(bench);
      await eventually(() => Object.values(release).every(path => existsSync(`${path}.waiting`)));
      writeFileSync(release.tools, "");
      await eventually(() => runOf(bench, "tools").minutes !== null);
      writeFileSync(release.shop, "");
      const { code, output } = await running;
      assert.equal(code, 1);
      assert.match(output, /Stopped: .* reports 85% of its weekly usage[\s\S]*2 of 3 reviews counted/);
      assert.deepEqual(launches().map(launch => launch.repo).sort(), ["shop", "tools"]);
    });

    test("a review left behind by a killed run is cleaned up and repeated", async () => {
      const { bench } = await machine();
      await runReviews(bench, { prs: ["acme/shop"] });
      const dir = join(resultSet(bench), readPulls(bench)[0].key);
      const work = join(bench.workRoot, "0123456789ab");
      const sessions = join(bench.home, ".claude", "projects", join(work, "shop").replace(/[^A-Za-z0-9]/g, "-"));
      for (const folder of [work, sessions]) mkdirSync(folder, { recursive: true });
      writeFileSync(join(dir, "run.json"), JSON.stringify({
        ...runOf(bench, "shop"), counted: false, reason: "interrupted", minutes: null, pid: 2 ** 22 + 1, work, repository: join(work, "shop"),
      }));
      assert.equal((await runReviews(bench, { prs: ["acme/shop"] })).code, 0);
      assert.equal(existsSync(work), false);
      assert.equal(existsSync(sessions), host !== "claude");
    });

    test("a refused session stops the run", async () => {
      const { bench, plan, launches } = await machine();
      plan({ shop: { rejected: true, reply: null, exit: 1 } });
      const { code, output } = await runReviews(bench, { atOnce: 1 });
      assert.equal(code, 1);
      assert.match(runOf(bench, "shop").reason, refusal);
      assert.match(output, /Stopped: .*usage limit is reached/);
      assert.equal(launches().length, 1);
    });

    for (const [name, change, difference] of [
      ["an installed file that differs", (home: string) => appendFileSync(join(home, folder, "references/workflow/reviewer-contract.md"), "drift\n"), /references\/workflow\/reviewer-contract\.md: differs/],
      ["a review-code that setup.ts did not install", (home: string) => rmSync(join(home, folder, "skills/review-code/.agents-kit")), /skills\/review-code\/\.agents-kit: missing/],
    ] as const) {
      test(`${name} is named and nothing starts`, async () => {
        const { bench, launches } = await machine();
        change(bench.home);
        await assert.rejects(runReviews(bench), (error: Error & { code: number }) => error.code === 2 && difference.test(error.message));
        assert.deepEqual(launches(), []);
        assert.equal(existsSync(join(benchDir(bench), "results")), false);
      });
    }
  });

  describe("review, the same on either host", { concurrency: 8, timeout: 120_000 }, () => {
    const runReviews = (bench: Bench, options: Partial<ReviewOptions> = {}, signal?: AbortSignal) => reviewOn("claude", bench, options, signal);

    for (const [name, plan, reason] of [
      ["no Review pass line", { reply: "I am still waiting for the reviewer." }, /no Review pass line/],
      ["a dropped reviewer", { reviewers: 2, reply: `**Review pass:** delegated (claude-opus-5-6 ×1; 2 slices; completed 1/2; reviewer 2 (slice 2) dropped (no return); scripts: none exposed)` }, /not complete: delegated .*completed 1\/2/],
      ["a slice reviewed inline", { reviewers: 2, reply: `**Review pass:** delegated (claude-opus-5-6 ×2; 2 slices; completed 2/2; slice 2 inline (reviewer failed))` }, /not complete/],
      ["an inline pass", { reviewers: 0, reply: "- **Review pass:** inline (reviewer failed)" }, /not complete: inline/],
    ] as const) {
      test(`a review with ${name} fails`, async () => {
        const { bench, plan: setPlan } = await machine();
        setPlan({ shop: plan });
        const { code, output } = await runReviews(bench, { prs: ["acme/shop"] });
        assert.equal(code, 1);
        assert.match(output, /acme\/shop: failed: [\s\S]*0 of 1 reviews counted/);
        const run = runOf(bench, "shop");
        assert.equal(run.counted, false);
        assert.match(run.reason, reason);
      });
    }

    test("a stopped run ends its reviews, and the next run repeats only those", async () => {
      const { bench, plan, launches } = await machine();
      plan({ tools: { hang: true } });
      const controller = new AbortController();
      const running = runReviews(bench, { atOnce: 1 }, controller.signal);
      while (launches().length < 2) await new Promise(done => setTimeout(done, 20));
      controller.abort();
      const { code, output } = await running;
      assert.equal(code, 1);
      assert.match(output, /acme\/tools: failed: interrupted[\s\S]*Stopped: it was interrupted/);
      assert.deepEqual(readdirSync(bench.workRoot), []);
      plan({});
      assert.equal((await runReviews(bench)).code, 0);
      assert.deepEqual(launches().map(launch => launch.repo), ["shop", "tools", "tools"]);
    });

    test("a PR that another live process is reviewing is left to it", async () => {
      const { bench, launches } = await machine();
      await runReviews(bench, { prs: ["acme/shop"] });
      const dir = join(resultSet(bench), readPulls(bench)[0].key);
      writeFileSync(join(dir, "run.json"), JSON.stringify({
        ...runOf(bench, "shop"), counted: false, minutes: null, pid: process.pid, startedAt: new Date().toISOString(),
      }));
      const { code, output } = await runReviews(bench, { prs: ["acme/shop"] });
      assert.equal(code, 1);
      assert.match(output, new RegExp(`acme/shop: left out, process ${process.pid} is reviewing it`));
      assert.equal(launches().length, 1);
    });

    test("no review starts once weekly usage reaches the limit, in this run or the next", async () => {
      const { bench, plan, launches } = await machine();
      plan({ shop: { used: 0.85 } });
      const first = await runReviews(bench, { atOnce: 1 });
      assert.equal(first.code, 1);
      assert.match(first.output, /acme\/shop: counted[\s\S]*Stopped: .* reports 85% of its weekly usage, and the limit is 85%/);
      const second = await runReviews(bench);
      assert.match(second.output, /Stopped: Claude Code reports 85%/);
      assert.equal(launches().length, 1);
      assert.equal((await runReviews(bench, { stopAtPercent: 90 })).code, 0);
      assert.equal(launches().length, 2);
    });

    test("a review over the time limit is stopped and fails", async () => {
      const { bench, plan } = await machine();
      plan({ shop: { hang: true } });
      const { code } = await runReviews(bench, { prs: ["acme/shop"], minutes: 0.02 });
      assert.equal(code, 1);
      assert.match(runOf(bench, "shop").reason, /not finished after 0\.02 minutes/);
    });

    for (const [name, change, difference] of [
      ["an uncommitted change in the checkout", (kit: string) => appendFileSync(join(kit, "agents/reviewer.toml"), "# note\n"), /agents\/reviewer\.toml: uncommitted in the checkout/],
      ["an uncommitted new file", (kit: string) => writeFileSync(join(kit, "references/workflow/new.md"), "new\n"), /references\/workflow\/new\.md: uncommitted in the checkout/],
    ] as const) {
      test(`${name} is named and nothing starts`, async () => {
        const { bench, kit, launches } = await machine();
        change(kit);
        await assert.rejects(runReviews(bench), (error: Error & { code: number }) => error.code === 2 && difference.test(error.message));
        assert.deepEqual(launches(), []);
        assert.equal(existsSync(join(benchDir(bench), "results")), false);
      });
    }

    test("a maintenance doc may be uncommitted, and its commit keeps the result set", async () => {
      const { bench, kit } = await machine();
      appendFileSync(join(kit, "references/maintenance/scripts.md"), "draft\n");
      assert.equal((await runReviews(bench, { prs: ["acme/shop"] })).code, 0);
      commitFiles(kit, { "references/maintenance/scripts.md": "# Scripts, revised\n", "tests/new.test.ts": "" });
      assert.equal((await runReviews(bench, { prs: ["acme/shop"] })).code, 0);
      assert.equal(readdirSync(join(benchDir(bench), "results")).length, 1);
    });

    test("a kit change during a review fails it and stops the run", async () => {
      const { bench, plan, launches } = await machine();
      plan({ shop: { change: join(bench.home, ".claude", "CORE_RULES.md") } });
      const { code, output } = await runReviews(bench, { atOnce: 1 });
      assert.equal(code, 1);
      assert.match(runOf(bench, "shop").reason, /the kit changed: \.\w+\/CORE_RULES\.md/);
      assert.match(output, /Stopped: the kit changed/);
      assert.equal(launches().length, 1);
    });

    test("a PR outside the test set and an unprepared one are refused", async () => {
      const { bench } = await machine();
      await assert.rejects(runReviews(bench, { prs: ["acme/none"] }), /not a test PR: acme\/none; choose from acme\/shop, acme\/tools/);
      rmSync(repositoryDir(bench, readPulls(bench)[0]), { recursive: true });
      await assert.rejects(runReviews(bench), /not prepared: acme\/shop/);
    });
  });

  describe("review launches", { concurrency: 4, timeout: 120_000 }, () => {
    const registerFolders = ({ home }: Bench) => {
      mkdirSync(join(home, ".config", "agents-kit"), { recursive: true });
      writeFileSync(join(home, ".config", "agents-kit", "config.json"), JSON.stringify({
        taskRoots: [{ path: "~/notes/tasks" }], runbookRoot: "~/notes/runbook", secretary: { duties: { "meeting-sync": { folder: "~/notes/meetings" } } },
      }));
    };
    const privateFolders = ({ home, workRoot }: Bench) => [
      ...["tasks", "runbook", "meetings"].map(name => join(home, "notes", name)),
      ...[".local/state/agents-kit", ".ssh", ".aws", ".config/gh", ".docker", ".netrc", ".npmrc", ".codex", ".claude.json"].map(name => join(home, name)),
      join(workRoot, `claude-${userInfo().uid}`),
    ];

    test("Claude Code gets a fresh copy, the pin, the sandbox and only the variables it needs", async () => {
      const { bench, launches } = await machine();
      registerFolders(bench);
      const other = join(bench.home, ".claude", "projects", "-Users-someone-notes");
      mkdirSync(other, { recursive: true });
      writeFileSync(join(bench.home, ".claude", "history.jsonl"), "");
      await reviewOn("claude", bench);
      const [shop, tools] = ["shop", "tools"].map(repo => launches().find(launch => launch.repo === repo));
      assert.deepEqual(shop.args.slice(0, 2), ["-p", "/review-code main...change"]);
      const option = (name: string) => shop.args[shop.args.indexOf(name) + 1];
      assert.deepEqual([option("--model"), option("--effort"), option("--setting-sources")], ["opus", "xhigh", "user"]);
      assert.equal(shop.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS, "0");
      assert.equal(shop.env.ANTHROPIC_API_KEY, undefined);
      assert.equal(shop.env.CLAUDECODE, undefined);
      const { sandbox, permissions } = shop.settings;
      assert.deepEqual([sandbox.enabled, sandbox.failIfUnavailable, sandbox.allowUnsandboxedCommands, sandbox.network.allowedDomains], [true, true, false, []]);
      const sessions = join(bench.home, ".claude", "projects");
      const own = join(sessions, shop.cwd.replace(/[^A-Za-z0-9]/g, "-"));
      for (const path of [...privateFolders(bench), join(bench.home, ".claude", "history.jsonl"), dirname(tools.cwd), option("--settings")]) {
        assert.ok(sandbox.filesystem.denyRead.includes(path), `the shell can read ${path}`);
        for (const rule of [`Read(/${path})`, `Read(/${path}/**)`]) assert.ok(permissions.deny.includes(rule), `no ${rule}`);
      }
      assert.ok(sandbox.filesystem.denyRead.includes(sessions));
      assert.deepEqual(sandbox.filesystem.allowRead, [own]);
      assert.ok(permissions.deny.includes(`Read(/${other}/**)`));
      assert.ok(!permissions.deny.some((rule: string) => rule.includes(own) || rule === `Read(/${sessions}/**)`));
      assert.ok(!shop.args.some((arg: string) => arg.includes(benchDir(bench))), "the launch names the benchmark");
    });

    test("Codex gets the pin, a profile that reopens only the kit, no web search and no user configuration", async () => {
      const { bench, launches } = await machine();
      registerFolders(bench);
      await reviewOn("codex", bench);
      const [shop, tools] = ["shop", "tools"].map(repo => launches().find(launch => launch.repo === repo));
      assert.equal(shop.prompt, "$review-code main...change");
      assert.ok(shop.args.includes("--ignore-user-config"));
      assert.equal(shop.args[shop.args.indexOf("--model") + 1], "gpt-9-sol");
      assert.deepEqual(
        ["model_reasoning_effort", "web_search", "approval_policy", "permissions.review.network.enabled", "agents.max_concurrent_threads_per_session", "default_permissions"].map(name => shop.settings[name]),
        ['"xhigh"', '"disabled"', '"never"', "false", "8", '"review"'],
      );
      for (const feature of ["apps", "memories", "browser_use"]) assert.ok(shop.args.some((arg: string, index: number) => arg === feature && shop.args[index - 1] === "--disable"), feature);
      for (const path of [...privateFolders(bench), join(bench.home, ".claude"), dirname(tools.cwd)]) assert.equal(shop.filesystem[path], "deny", path);
      const reopened = Object.keys(shop.filesystem).filter(path => shop.filesystem[path] === "read").map(path => path.slice(bench.home.length + 1));
      assert.deepEqual(reopened, ["agents", "AGENTS.md", "CORE_RULES.md", "packages", "references", "skills"].map(name => `.codex/${name}`));
      assert.equal(shop.env.ANTHROPIC_API_KEY, undefined);
      assert.ok(!shop.args.some((arg: string) => arg.includes(benchDir(bench))), "the launch names the benchmark");
    });

    for (const [name, plan, reason] of [
      ["session log lacks a blocked folder", { open: "session" }, /^the log of the session does not show .*agents-kit as blocked$/],
      ["reviewer log lacks a blocked folder", { open: "reviewer" }, /^the log of reviewer \S+ does not show .*agents-kit as blocked$/],
      ["log shows an open network", { network: "enabled" }, /does not show the network as blocked$/],
      ["session ran on another model", { sessionModel: "gpt-9-mini" }, /^the session ran on gpt-9-mini, not on the pinned gpt-9-sol/],
    ] as const) {
      test(`a Codex review fails when its ${name}`, async () => {
        const { bench, plan: setPlan } = await machine();
        setPlan({ shop: plan });
        assert.equal((await reviewOn("codex", bench, { prs: ["acme/shop"] })).code, 1);
        assert.match(runOf(bench, "shop").reason, reason);
      });
    }

    test("a run interrupted during its start checks starts no review", async () => {
      const { bench } = await machine();
      const controller = new AbortController();
      const running = reviewOn("claude", bench, {}, controller.signal);
      controller.abort();
      const { code, output } = await running;
      assert.equal(code, 1);
      assert.match(output, /interrupted/);
      assert.doesNotMatch(output, /acme\/\w+: failed/);
    });

    test("a kit change fails every review it overlapped, even one that ends after the kit is restored", async () => {
      const { bench, plan } = await machine();
      const installed = join(bench.home, ".claude", "CORE_RULES.md");
      const [text, release] = [readFileSync(installed, "utf8"), join(bench.home, "release")];
      plan({ shop: { change: installed }, tools: { release } });
      const running = reviewOn("claude", bench);
      await eventually(() => existsSync(`${release}.waiting`) && runOf(bench, "shop").minutes !== null);
      writeFileSync(installed, text);
      writeFileSync(release, "");
      const { code, output } = await running;
      assert.equal(code, 1);
      assert.match(output, /Stopped: the kit changed/);
      assert.match(String(runOf(bench, "tools").reason), /the kit changed/);
    });

    test("a kit change during a review that failed for another reason stops the next launch", async () => {
      const { bench, plan, launches } = await machine();
      plan({ shop: { change: join(bench.home, ".claude", "CORE_RULES.md"), reply: null, exit: 3 } });
      const { code, output } = await reviewOn("claude", bench, { atOnce: 1 });
      assert.equal(code, 1);
      assert.match(output, /Stopped: the kit changed/);
      assert.equal(launches().length, 1);
    });

    for (const [name, plan, stopAtPercent] of [
      ["85% of all models' usage beside 20% of one model's", { used: 0.85, usedByModel: 0.2 }, 85],
      ["exactly the 58% that the maintainer set", { used: 0.58 }, 58],
    ] as const) {
      test(`a saved review with ${name} stops the run`, async () => {
        const { bench, plan: setPlan, launches } = await machine();
        setPlan({ shop: plan });
        const { output } = await reviewOn("claude", bench, { atOnce: 1, stopAtPercent });
        assert.deepEqual(launches().map(launch => launch.repo), ["shop"]);
        assert.match(output, new RegExp(`Stopped: Claude Code reports ${stopAtPercent}%`));
      });
    }

    test("saved usage no longer counts once its week has ended", async () => {
      const { bench, plan } = await machine();
      plan({ shop: { used: 0.85 } });
      assert.equal((await reviewOn("claude", bench, { atOnce: 1 })).code, 1);
      const [path, run] = [join(resultSet(bench), readPulls(bench)[0].key, "run.json"), runOf(bench, "shop")];
      writeFileSync(path, JSON.stringify({ ...run, weekly: { ...run.weekly, resetsAt: Date.now() / 1000 - 1 } }));
      assert.equal((await reviewOn("claude", bench)).code, 0);
    });

    test("a failed review runs again, and each failed attempt is kept apart", async () => {
      const { bench, plan } = await machine();
      for (const reply of ["First.", "Second.", undefined]) {
        plan({ shop: reply === undefined ? {} : { reply } });
        const { code, output } = await reviewOn("claude", bench, { prs: ["acme/shop"] });
        assert.equal(code, reply === undefined ? 0 : 1, output);
      }
      const attempts = [1, 2].map(attempt => join(resultSet(bench), "failed", `${readPulls(bench)[0].key}-${attempt}`));
      assert.deepEqual(attempts.map(path => readFileSync(join(path, "reply.md"), "utf8")), ["First.", "Second."]);
      assert.equal(runOf(bench, "shop").counted, true);
    });

    test("each host gets its own result set", async () => {
      const { bench } = await machine();
      for (const host of ["claude", "codex"] as const) assert.equal((await reviewOn(host, bench, { prs: ["acme/shop"] })).code, 0);
      assert.deepEqual(readdirSync(join(benchDir(bench), "results")).map(name => name.split("-")[0]).sort(), ["claude", "codex"]);
    });
  });

  describe("judge converts a review", { concurrency: 6, timeout: 120_000 }, () => {
    const REVIEW = `## Summary

Request changes.

## Findings

**1. 🟡 Major: \`src/cart.ts:1\`: the total is wrong**
- **Impact:** a major problem for carts.

2. **\`tax.ts:1\`: the rate is fixed.** It ignores the region.

### 🟢 Minor \`index.ts:1\`: an empty module

## Improvements

- 🔵 FYI: add a test for \`src/api/index.ts\`.
- Rename the \`docs\` folder.

**Handoff**
- **Next:** fix finding 1.`;
    const lineOf = (text: string) => REVIEW.split("\n").findIndex(line => line.includes(text)) + 1;
    const SPLIT = [
      { review_line: lineOf("**1."), file: "src/cart.ts", start_line: 1, end_line: 1, message: "The total is wrong." },
      { review_line: lineOf("2. "), file: "tax.ts", start_line: 0, end_line: 0, message: "The rate is fixed." },
      { review_line: lineOf("### "), file: "index.ts", start_line: 1, end_line: 1, message: "An empty module." },
      { review_line: lineOf("FYI"), file: "./src/api/index.ts", start_line: 1, end_line: 1, message: "Add a test." },
      { review_line: lineOf("Rename"), file: "", start_line: 1, end_line: 1, message: "Rename the docs folder." },
    ];

    const convert = (...answers: object[][]) => convertText(REVIEW, ...answers);

    async function convertText(reply: string, ...answers: object[][]) {
      const { bench, launches } = await machine();
      const pull = readPulls(bench)[0];
      const set = join(benchDir(bench), "results", "claude-saved");
      const dir = join(set, pull.key);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(set, "set.json"), JSON.stringify({ benchmark: bench.commit }));
      writeFileSync(join(dir, "run.json"), JSON.stringify({ counted: true }));
      writeFileSync(join(dir, "reply.md"), reply);
      writeFileSync(join(bench.home, "splits.json"), JSON.stringify(answers));
      const run = async (signal?: AbortSignal) => {
        const lines: string[] = [];
        const code = await judge(bench, { set: "claude-saved", prs: ["acme/shop"], atOnce: 2 }, line => lines.push(line), signal);
        return { code, output: lines.join("\n") };
      };
      const splits = () => launches().filter(launch => launch.kind === "split");
      return { bench, run, launches: splits, pull, read: (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8")) };
    }

    test("each finding arrives once, in order, with the review's severity and a full path", async () => {
      const { run, launches, pull, read } = await convert([...SPLIT].reverse());
      const { output } = await run();
      const { pr, findings } = read("findings.json");
      assert.deepEqual(pr, { repo: pull.repo, pr_number: pull.number, base: pull.base, head: pull.head });
      assert.deepEqual(findings.map((finding: any) => [finding.file, finding.start_line, finding.end_line, finding.severity]), [
        ["src/cart.ts", 1, 1, "major"], ["src/tax.ts", 1, 1, "unstated"], ["index.ts", 1, 1, "minor"], ["src/api/index.ts", 1, 1, "improvement"], ["", 1, 1, "improvement"],
      ]);
      assert.match(output, /check: index\.ts is not in the repository: "An empty module\."/);
      assert.match(output, /check: no file: "Rename the docs folder\."/);
      assert.deepEqual(read("conversion.json").problems.length, 2);
      assert.match(launches()[0].input, /^1: ## Summary\n2: \n3: Request changes\./);
      const before = launches().length;
      assert.equal(before, 1);
      await run();
      assert.equal(launches().length, before);
    });

    test("a finding on the label of a link is judged on the link's target", async () => {
      const reply = ["## Findings", "1. **Major** [index.ts:1](/private/tmp/0a1b2c/shop/src/api/index.ts:1): wrong export", "2. **Minor** `index.ts:1`: no file", "3. **Minor** [\\[id\\].ts:4](<src/(shop)/[id].ts#L4>): wrong type"].join("\n");
      const { run, read } = await convertText(reply, [2, 3, 4].map(line => ({ ...SPLIT[0], review_line: line, file: line === 4 ? "[id].ts" : "index.ts" })));
      await run();
      assert.deepEqual(read("findings.json").findings.map((finding: any) => finding.file), ["src/api/index.ts", "index.ts", "src/(shop)/[id].ts"]);
    });

    test("each written path is judged on the file it means, and named when it is no file itself", async () => {
      const locations = [
        ["shop/src/cart.ts", "src/cart.ts", false], ["/private/tmp/0a1b2c/shop/src/cart.ts", "src/cart.ts", false], ["shop/cart.ts", "src/cart.ts", false],
        ["shop/index.ts", null, true], ["shop/src/pay.ts", null, true], ["docs/*.md", null, true],
        ["src/*.ts", "src/cart.ts", true], ["shop/src/*.ts", "src/cart.ts", true], ["src/**/index.ts", "src/api/index.ts", true], ["src/api/", "src/api/index.ts", true],
      ] as const;
      const reply = ["## Findings", ...locations.map(([written], index) => `${index + 1}. **Major** \`${written}\`: wrong`)].join("\n");
      const { run, read } = await convertText(reply, locations.map(([file], index) => ({ ...SPLIT[0], review_line: index + 2, file, message: `Wrong ${index}.` })));
      const { output } = await run();
      const files = read("findings.json").findings.map((finding: any) => finding.file);
      for (const [index, [written, judged, isNamed]] of locations.entries()) {
        assert.equal(files[index], judged ?? written, written);
        const problem = `check: ${written} is not in the repository${judged === null ? "" : `, judged as ${judged}`}: "Wrong ${index}."`;
        assert.equal(output.includes(problem), isNamed, `${problem}\n${output}`);
      }
      assert.equal(read("conversion.json").problems.length, locations.filter(([, , isNamed]) => isNamed).length);
    });

    test("a missing or invented finding is asked for again, then named", async () => {
      const invented = { ...SPLIT[1], review_line: 3, message: "Request changes." };
      const { run, launches, read } = await convert([SPLIT[0], ...SPLIT.slice(2), invented], [SPLIT[0], ...SPLIT.slice(2)]);
      const { output } = await run();
      assert.equal(launches().length, 2);
      assert.equal(read("findings.json").findings.length, 4);
      assert.equal(read("conversion.json").usd, 0.5);
      assert.match(output, /check: no finding for "2\. tax\.ts:1: the rate is fixed\./);
      assert.doesNotMatch(output, /Request changes/);
      assert.match((await (await convert([...SPLIT, invented])).run()).output, /check: the review lists no finding on line 3: "Request changes\."/);
    });

    test("a finding split over two files is put together again", async () => {
      const { run, launches, read } = await convert([SPLIT[0], { ...SPLIT[0], file: "src/tax.ts", message: "So is the tax." }, ...SPLIT.slice(1)]);
      await run();
      assert.equal(launches().length, 1);
      const { findings } = read("findings.json");
      assert.equal(findings.length, 5);
      assert.deepEqual([findings[0].file, findings[0].message], ["src/cart.ts", "The total is wrong.\n\nSo is the tax."]);
    });

    test("a conversion that meets a passing error is tried again", async () => {
      const { bench, run, launches } = await convertText("## Findings\n\nNone.", []);
      writeFileSync(join(bench.home, "judge.json"), JSON.stringify({ split: "Overloaded", isPassing: true }));
      const { code, output } = await run();
      assert.equal(code, 0, output);
      assert.equal(launches().length, 2);
    });

    for (const [name, split, stopped] of [
      ["a usage limit", "You've hit your weekly limit", /Stopped: Claude Code's usage limit is reached/],
      ["an interruption", "hang", /Stopped: it was interrupted/],
    ] as const) {
      test(`a conversion stopped by ${name} is not tried again until the next run, which finishes a review without findings`, async () => {
        const { bench, run, launches } = await convertText("## Findings\n\nNone.", []);
        const plan = join(bench.home, "judge.json");
        writeFileSync(plan, JSON.stringify({ split }));
        const controller = new AbortController();
        const running = run(controller.signal);
        await eventually(() => launches().length > 0);
        if (split === "hang") controller.abort();
        const { code, output } = await running;
        assert.equal(code, 1);
        assert.match(output, stopped);
        assert.equal(launches().length, 1);
        rmSync(plan);
        const next = await run();
        assert.equal(next.code, 0, next.output);
        assert.match(next.output, /acme\/shop: 0 findings[\s\S]*cost \$0\.25\n1 of 1 reviews judged/);
      });
    }

    test("a heading for a group of findings grades them and is no finding itself", async () => {
      const grouped = ["## Findings", "### Critical: this branch", "1. 🔴 Critical `src/cart.ts:1`: wrong total", "### Minor (1)", "#### Taxes", "2. `src/tax.ts:1`: fixed rate", "### Major", "None.", "## Notes", "1. All tests pass."].join("\n");
      const { run, launches, read } = await convertText(grouped, [{ ...SPLIT[0], review_line: 3 }, { ...SPLIT[1], review_line: 6 }]);
      await run();
      assert.equal(launches().length, 1);
      assert.deepEqual(read("findings.json").findings.map((finding: any) => finding.severity), ["critical", "minor"]);
      assert.deepEqual(read("conversion.json").problems, []);
    });
  });

  describe("judge scores a review", { concurrency: 6, timeout: 120_000 }, () => {
    const finding = (file: string) => ({ file, start_line: 1, end_line: 1, severity: "major", message: "Wrong.", producer: "review" });

    async function converted(reviews: Record<string, object[]>) {
      const { bench, launches } = await machine();
      const set = join(benchDir(bench), "results", "claude-saved");
      const dirs = Object.fromEntries(readPulls(bench).map(pull => [pull.nwo.split("/")[1], join(set, pull.key)]));
      mkdirSync(set, { recursive: true });
      writeFileSync(join(set, "set.json"), JSON.stringify({ benchmark: bench.commit }));
      for (const [repo, findings] of Object.entries(reviews)) {
        mkdirSync(dirs[repo]);
        writeFileSync(join(dirs[repo], "run.json"), JSON.stringify({ counted: true }));
        writeFileSync(join(dirs[repo], "reply.md"), "Review of ".repeat(findings.length + 1));
        writeFileSync(join(dirs[repo], "findings.json"), JSON.stringify({ findings }));
      }
      const run = async (options: Partial<Parameters<typeof judge>[1]> = {}, signal?: AbortSignal) => {
        const lines: string[] = [];
        const code = await judge(bench, { set: "claude-saved", prs: Object.keys(reviews).map(repo => `acme/${repo}`), atOnce: 1, ...options }, line => lines.push(line), signal);
        return { code, output: lines.join("\n") };
      };
      return { bench, dirs, run, launches, plan: (plan: object) => writeFileSync(join(bench.home, "judge.json"), JSON.stringify(plan)) };
    }

    const sessionsIn = (bench: Bench) => readdirSync(join(bench.home, ".claude", "projects"), { recursive: true, encoding: "utf8" }).filter(name => name.endsWith(".jsonl"));

    test("ReviewBench's own judge runs on the prepared repository, and each session costs its last value", async () => {
      const { bench, dirs, run, launches } = await converted({ shop: [finding("src/cart.ts"), finding("src/tax.ts"), finding("src/tax.ts")] });
      const { code, output } = await run();
      assert.equal(code, 0, output);
      assert.deepEqual(JSON.parse(readFileSync(join(dirs.shop, "judged", "score.json"), "utf8")), {
        answers: [0, 0, 1, 1, 2, 2].map(index => `answer to finding ${index}`), turns: 3,
      });
      assert.match(output, /acme\/shop: judged \(\$6\.00\)/);
      const [matcher, classifier] = launches();
      const option = (launch: any, name: string) => launch.args[launch.args.indexOf(name) + 1];
      assert.deepEqual([option(matcher, "--model"), option(matcher, "--effort"), option(matcher, "--tools"), option(matcher, "--system-prompt")], ["claude-sonnet-5", "low", "", "Judge."]);
      assert.deepEqual([option(classifier, "--effort"), option(classifier, "--tools"), option(classifier, "--allowedTools")], ["medium", "Read,Grep,Glob", "Read,Grep,Glob"]);
      assert.equal(classifier.cwd, repositoryDir(bench, readPulls(bench)[0]));
      assert.deepEqual(sessionsIn(bench), []);
      await run();
      assert.equal(launches().length, 6);
    });

    test("a review with no findings is scored", async () => {
      const { dirs, run } = await converted({ shop: [] });
      assert.equal((await run()).code, 0);
      assert.equal(existsSync(join(dirs.shop, "judged", "score.json")), true);
    });

    test("a failed judge call is tried again", async () => {
      const { bench, run, launches, plan } = await converted({ shop: [finding("src/cart.ts")] });
      plan({ failures: 1 });
      assert.equal((await run()).code, 0);
      assert.equal(launches().length, 3);
      assert.deepEqual(sessionsIn(bench), []);
    });

    test("a failed later call resumes its session, whose cost counts once", async () => {
      const { bench, dirs, run, launches, plan } = await converted({ shop: [finding("src/cart.ts"), finding("src/tax.ts")] });
      plan({ failures: 1, on: "finding 1" });
      const { code, output } = await run();
      assert.equal(code, 0, output);
      assert.deepEqual(JSON.parse(readFileSync(join(dirs.shop, "judged", "score.json"), "utf8")).answers, [0, 0, 1, 1].map(index => `answer to finding ${index}`));
      assert.equal(launches().length, 5);
      assert.match(output, /acme\/shop: judged \(\$5\.00\)/);
      assert.deepEqual(sessionsIn(bench), []);
    });

    test("an interrupted run leaves no session, and the next run judges only the unfinished PR", async () => {
      const { bench, dirs, run, launches, plan } = await converted({ shop: [finding("src/cart.ts"), finding("src/tax.ts")], tools: [finding("src/cart.ts")] });
      plan({ hang: "finding 1" });
      const controller = new AbortController();
      const running = run({ atOnce: 2 }, controller.signal);
      await eventually(() => existsSync(join(dirs.tools, "judged")) && launches().some(launch => launch.input === "finding 1"));
      controller.abort();
      const { code, output } = await running;
      assert.equal(code, 1);
      assert.match(output, /acme\/shop: failed: interrupted\nStopped: it was interrupted[\s\S]*1 of 2 reviews judged/);
      assert.deepEqual(sessionsIn(bench), []);
      const before = launches().length;
      plan({});
      assert.equal((await run()).code, 0);
      assert.equal(launches().length, before + 4);
    });

    test("an error leaves the PR unjudged, and the next run judges only that PR", async () => {
      const { bench, dirs, run, launches, plan } = await converted({ shop: [finding("src/cart.ts"), finding("src/tax.ts")], tools: [finding("src/cart.ts")] });
      plan({ failures: 3 });
      const { code, output } = await run();
      assert.equal(code, 1);
      assert.match(output, /acme\/shop: failed: judge call failed \(try 3 of 3\): claude reported an error: Overloaded[\s\S]*acme\/tools: judged[\s\S]*1 of 2 reviews judged/);
      assert.equal(existsSync(join(dirs.shop, "judged")), false);
      assert.deepEqual(sessionsIn(bench), []);
      const before = launches().length;
      assert.equal((await run()).code, 0);
      assert.equal(launches().length, before + 4);
    });

    test("a usage limit is not tried again and stops the run", async () => {
      const { run, launches, plan } = await converted({ shop: [finding("src/cart.ts"), finding("src/cart.ts")], tools: [finding("src/cart.ts")] });
      plan({ failures: 1, message: "You've hit your weekly limit" });
      const { code, output } = await run();
      assert.equal(code, 1);
      assert.match(output, /Stopped: Claude Code's usage limit is reached/);
      assert.equal(launches().length, 1);
    });

    test("sessions of a killed run are removed before the PR is judged again", async () => {
      const { bench, dirs, run } = await converted({ shop: [finding("src/cart.ts")] });
      const cwd = join(benchDir(bench), "benchmark");
      const folder = join(bench.home, ".claude", "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "old.jsonl"), "answers");
      writeFileSync(join(folder, "other.jsonl"), "someone else's");
      mkdirSync(join(dirs.shop, "judging"));
      writeFileSync(join(dirs.shop, "judging", "calls.jsonl"), JSON.stringify({ session: "old", cwd }));
      assert.equal((await run()).code, 0);
      assert.deepEqual(readdirSync(folder), ["other.jsonl"]);
    });

    test("sessions of a killed run are removed even when the next run stops before their PR", async () => {
      const { bench, dirs, run, launches, plan } = await converted({ shop: [finding("src/cart.ts"), finding("src/tax.ts")], tools: [finding("src/cart.ts")] });
      const cwd = join(benchDir(bench), "benchmark");
      const folder = join(bench.home, ".claude", "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "old.jsonl"), "answers");
      mkdirSync(join(dirs.tools, "judging"));
      writeFileSync(join(dirs.tools, "judging", "calls.jsonl"), JSON.stringify({ session: "old", cwd }));
      plan({ failures: 1, message: "You've hit your weekly limit" });
      assert.equal((await run()).code, 1);
      assert.equal(launches().length, 1);
      assert.deepEqual(sessionsIn(bench), []);
    });

    test("reviews that did not count are left out, and an unknown set is refused", async () => {
      const { run } = await converted({ shop: [] });
      const { code, output } = await run({ prs: [] });
      assert.equal(code, 1);
      assert.match(output, /1 of 2 reviews judged; 1 have no counted review/);
      await assert.rejects(run({ set: "codex-none" }), /no result set codex-none; choose from claude-saved/);
    });
  });

  describe("compare", () => {
    type Pull = { high?: [number, number]; medium?: [number, number]; low?: [number, number]; severities?: string[]; usd?: number; tokens?: number };
    const none: [number, number] = [0, 0];
    const metrics = ([covered, whole]: [number, number], findings = 0) =>
      ({ candidate_count: findings, matched_tp_count: findings, unmatched_tp_count: 0, golden_tp_count: whole, golden_covered_count: covered });

    function resultSets(sets: Record<string, { about?: object; pulls: Record<string, Pull> }>) {
      const bench = { ...newBench(), home: mkdtempSync(join(TEMP, "home-")) };
      const golden = join(benchDir(bench), "benchmark", "golden");
      mkdirSync(golden, { recursive: true });
      for (const [name, { about, pulls }] of Object.entries(sets)) {
        const set = join(benchDir(bench), "results", name);
        mkdirSync(set, { recursive: true });
        writeFileSync(join(set, "set.json"), JSON.stringify({ benchmark: bench.commit, skill: "review-code", host: "claude", kit: "abcdefabcdefabcdef", ...about }));
        for (const [key, { high = none, medium = none, low = none, severities = ["major"], usd = 2, tokens }] of Object.entries(pulls)) {
          const parts = { high, medium, low };
          const problems = Object.entries(parts).flatMap(([severity, [, whole]]) => Array.from({ length: whole }, () => ({ tp_fp: "tp", severity })));
          const covered = Object.values(parts).flatMap(([found, whole]) => Array.from({ length: whole }, (_, index) => index < found)).flatMap((isFound, index) => isFound ? [index] : []);
          mkdirSync(join(set, key, "judged"), { recursive: true });
          const write = (path: string, value: unknown) => writeFileSync(join(set, key, path), JSON.stringify(value));
          write("run.json", { pr: `acme/${key}`, counted: true, model: "claude-opus-5-6", effort: "xhigh", usage: tokens === undefined ? { usd } : { tokens } });
          write("findings.json", { findings: severities.map(severity => ({ severity })) });
          write("judged/score.json", { per_pr: [{ metrics: {
            overall: metrics([high[0] + medium[0] + low[0], problems.length], severities.length),
            by_severity: { high: metrics(high), medium: metrics(medium), low: metrics(low) },
          } }] });
          write("judged/score.details.json", [{ candidate_findings: severities.map((_, index) => ({ status: "matched_tp", covered_golden_indices: index === 0 ? covered : [] })) }]);
          writeFileSync(join(golden, `${key}.json`), JSON.stringify({ findings: [...problems, { tp_fp: "fp", severity: "high" }] }));
        }
      }
      return (first: string, second: string) => {
        const lines: string[] = [];
        assert.equal(compare(bench, [first, second], line => lines.push(line)), 0);
        const rows = lines.filter(line => line.startsWith("| ")).slice(2).map(line => line.split("|").slice(1, -1).map(cell => cell.trim()));
        return { rows, output: lines.join("\n") };
      };
    }
    const keys = ["a", "b", "c", "d", "e", "f"];
    const every = (pull: (index: number) => Pull) => Object.fromEntries(keys.map((key, index) => [key, pull(index)]));

    test("totals, shares and costs add up over the shared PRs, ranked by the share found", () => {
      const run = resultSets({
        weak: { about: { host: "codex", kit: "123456123456123456" }, pulls: { a: { high: [1, 2], medium: [0, 1], low: [0, 1], tokens: 3_000_000 }, b: { medium: [0, 2], tokens: 1_000_000 } } },
        strong: { pulls: { a: { high: [2, 2], medium: [1, 1], low: [0, 1], severities: ["critical", "minor"], usd: 3 }, b: { medium: [1, 2], severities: ["minor"], usd: 2 } } },
      });
      const { rows, output } = run("weak", "strong");
      assert.deepEqual(rows, [
        ["1", "review-code on Claude Code, kit abcdefabcdef", "claude-opus-5-6 at xhigh", "67% (4 of 6)", "100% (2 of 2)", "80% (4 of 5)", "100% (3 of 3)", "1.5", "$2.50"],
        ["2", "review-code on Claude Code, kit abcdefabcdef: Critical and Major only", "claude-opus-5-6 at xhigh", "50% (3 of 6)", "100% (2 of 2)", "60% (3 of 5)", "100% (1 of 1)", "0.5", "same run"],
        ["3", "review-code on Codex, kit 123456123456", "claude-opus-5-6 at xhigh", "17% (1 of 6)", "50% (1 of 2)", "20% (1 of 5)", "100% (2 of 2)", "1.0", "2.0M tokens"],
        ["4", "review-code on Codex, kit 123456123456: Critical and Major only", "claude-opus-5-6 at xhigh", "17% (1 of 6)", "50% (1 of 2)", "20% (1 of 5)", "100% (2 of 2)", "1.0", "same run"],
      ]);
      assert.match(output, /PRs compared: 2\. The first set is weak, the second strong\./);
      assert.match(output, /All real problems: the first set is 50\.0 points behind\. An interval needs at least 5 PRs\./);
    });

    test("a gap that every PR shows is larger than chance", () => {
      const run = resultSets({ weak: { pulls: every(index => ({ high: [index % 2, 4] })) }, strong: { pulls: every(index => ({ high: [3 + index % 2, 4] })) } });
      assert.match(run("strong", "weak").output, /All real problems: the first set is 75\.0 points ahead, with a 95% interval from 75\.0 to 75\.0\. This is larger than chance\./);
      assert.match(run("weak", "strong").output, /High or medium severity: the first set is 75\.0 points behind, with a 95% interval from -75\.0 to -75\.0\. This is larger than chance\./);
    });

    test("a gap that changes sides between PRs is within chance, and the interval repeats exactly", () => {
      const run = resultSets({ one: { pulls: every(index => ({ high: [index % 2 ? 4 : 0, 4] })) }, two: { pulls: every(index => ({ high: [index % 2 ? 1 : 2, 4] })) } });
      const { output } = run("one", "two");
      assert.match(output, /All real problems: the first set is 12\.5 points ahead, with a 95% interval from -\d+\.\d to \d+\.\d\. Chance alone could explain it\./);
      assert.equal(run("one", "two").output, output);
    });

    test("only the PRs both sets hold count, and the others are named", () => {
      const run = resultSets({ one: { pulls: { a: { high: [1, 1] }, b: { high: [0, 9] } } }, two: { pulls: { a: { high: [0, 1] }, c: { high: [9, 9] } } } });
      const { rows, output } = run("one", "two");
      assert.equal(rows[0][3], "100% (1 of 1)");
      assert.match(output, /Only in one, so left out: acme\/b\nOnly in two, so left out: acme\/c/);
    });

    test("a review without grades gets no row for its serious findings", () => {
      const run = resultSets({ graded: { pulls: { a: { high: [1, 1] } } }, plain: { about: { skill: "code-review", kit: null }, pulls: { a: { high: [0, 1], severities: ["unstated"] } } } });
      assert.deepEqual(run("graded", "plain").rows.map(row => row[1]), [
        "review-code on Claude Code, kit abcdefabcdef", "review-code on Claude Code, kit abcdefabcdef: Critical and Major only", "code-review on Claude Code",
      ]);
    });

    test("sets from two benchmark commits, and sets with no PR in common, are refused", () => {
      const run = resultSets({ one: { pulls: { a: {} } }, old: { about: { benchmark: "0000" }, pulls: { a: {} } }, other: { pulls: { b: {} } } });
      assert.throws(() => run("one", "old"), /old was scored on ReviewBench 0000, not on [0-9a-f]{40}/);
      assert.throws(() => run("one", "other"), /no PR is judged in both one and other/);
    });
  });
});

test("an unknown command prints the usage and exits 2", async () => {
  const result = await exec(process.execPath, [SCRIPT, "rank"], { encoding: "utf8", env: { ...process.env, HOME: TEMP } });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /usage: node scripts\/review-bench\.ts prepare/);
  assert.equal(result.stdout, "");
  const wrongLimit = await exec(process.execPath, [SCRIPT, "review", "--host", "claude", "--stop-at", "0.85x"], { encoding: "utf8", env: { ...process.env, HOME: TEMP } });
  assert.equal(wrongLimit.status, 2);
});
