import "./fixtures/compile-cache.ts";
import { exec } from "./fixtures/process.ts";
import assert from "node:assert";
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build, classify, parseLaunchers, readLaunchers, readPins, readRegistry, readReviewers, select } from "../scripts/review-eval.ts";

const REPO_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(REPO_DIR, "scripts", "review-eval.ts");
const TEST_ROOT = realpathSync(mkdtempSync(join(tmpdir(), "agents-kit-review-eval-")));
const CASE_ID = "tax-rounding";
const AUTHOR = { name: "Robin Vale", email: "robin.vale@example.invalid" };
const BASE_SUBJECT = "Import the ledger";
const BASE_DATE = "2026-02-03T10:00:00Z";
const CASE_SUBJECT = "Add tax rounding";
const CASE_BODY = "Round half up to whole cents.";
const CASE_DATE = "2026-02-10T16:30:00+02:00";

type Files = Readonly<Record<string, string>>;

const BASE_FILES: Files = {
  "README.md": "# Ledger\n\nAdds up invoices.\n",
  "docs/keep.md": "Rounding rules live here.\n",
  "docs/old.md": "Superseded notes.\n",
  "src/format.ts": "export const format = (cents: number) => (cents / 100).toFixed(2);\n",
  "src/total.ts": "export const total = (lines: readonly number[]) => lines.reduce((sum, line) => sum + line, 0);\n",
};

const OVERLAY_FILES: Files = {
  "src/tax.ts": "export const tax = (cents: number, rate: number) => Math.round(cents * rate);\n",
  "src/total.ts":
    'import { tax } from "./tax.ts";\n\nexport const total = (lines: readonly number[], rate = 0) => {\n  const net = lines.reduce((sum, line) => sum + line, 0);\n  return net + tax(net, rate);\n};\n',
};

const DELETED = ["docs/old.md"];

const ENTRY = {
  id: "tax-rounds-net",
  file: "src/tax.ts",
  line: 1,
  problem: "Tax is rounded on the net total, not per line.",
  breaks: "state-logic edge cases",
  origin: "planted",
  verdict: "must-catch",
};
const REGISTRY = { entries: [ENTRY, { ...ENTRY, id: "format-drops-sign", file: "src/format.ts", origin: "harvested", verdict: "noise" }] };
const SHIPPED_SUITE = join(REPO_DIR, "tests", "evals", "review-code");
const SHIPPED_CASES = readdirSync(join(SHIPPED_SUITE, "cases")).sort();
const EVAL_WORDS = /\bevals?\b|review-code|agents-kit|\bregistry\b|\bplanted\b|must-catch|\bharvest/i;
const INSTALL_KEYS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

interface CaseSpec {
  readonly base?: Files;
  readonly overlay?: Files;
  readonly deleted?: readonly string[];
  readonly date?: string;
  readonly registry?: unknown;
}

interface Fixture {
  readonly dir: string;
  readonly suite: string;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
}

after(() => rmSync(TEST_ROOT, { recursive: true, force: true }));

function write(root: string, files: Files): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

function withoutGitVariables(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(source).filter(([key]) => !key.startsWith("GIT_")));
}

function makeSuite(spec: CaseSpec = {}): Fixture {
  const dir = mkdtempSync(join(TEST_ROOT, "case-"));
  const suite = join(dir, "suite");
  const home = join(dir, "home");
  mkdirSync(home);
  write(join(suite, "base"), spec.base ?? BASE_FILES);
  write(join(suite, "cases", CASE_ID, "overlay"), spec.overlay ?? OVERLAY_FILES);
  write(suite, {
    "suite.json": JSON.stringify({ author: AUTHOR, subject: BASE_SUBJECT, date: BASE_DATE }),
    [join("cases", CASE_ID, "case.json")]: JSON.stringify({
      subject: CASE_SUBJECT,
      body: CASE_BODY,
      date: spec.date ?? CASE_DATE,
      delete: spec.deleted ?? DELETED,
    }),
  });
  if (spec.registry !== null) write(suite, { [join("cases", CASE_ID, "registry.json")]: JSON.stringify(spec.registry ?? REGISTRY) });
  const env = { ...withoutGitVariables(process.env), HOME: home, XDG_CONFIG_HOME: join(home, ".config"), GIT_CONFIG_NOSYSTEM: "1" };
  return { dir, suite, home, env };
}

function runBuild(fixture: Fixture, target: string, env: NodeJS.ProcessEnv = fixture.env) {
  return exec(process.execPath, [SCRIPT, "build", CASE_ID, target, "--suite", fixture.suite], { env, encoding: "utf8" });
}

async function git(fixture: Fixture, target: string, ...args: string[]): Promise<string> {
  const result = await exec("git", ["-C", target, ...args], { env: fixture.env, encoding: "utf8" });
  assert.strictEqual(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trimEnd();
}

function signingHome(fixture: Fixture): NodeJS.ProcessEnv {
  write(fixture.home, {
    ".gitconfig":
      "[user]\n\tname = Someone Else\n\temail = someone.else@example.invalid\n" +
      "[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = /nonexistent/gpg\n" +
      `[init]\n\tdefaultBranch = trunk\n[core]\n\texcludesFile = ${join(fixture.home, "ignore")}\n\tautocrlf = true\n`,
    ignore: "docs/\n",
  });
  return {
    ...fixture.env,
    GIT_AUTHOR_NAME: "Inherited Author",
    GIT_AUTHOR_DATE: "2001-01-01T00:00:00Z",
    GIT_COMMITTER_EMAIL: "inherited@example.invalid",
    GIT_DIR: join(fixture.dir, "elsewhere.git"),
  };
}

describe("review-eval build of a synthetic case", () => {
  let fixture: Fixture;
  let target: string;
  let report: Readonly<{ case: string; target: string; base: string; head: string; changedLines: number }>;

  before(async () => {
    fixture = makeSuite();
    target = join(fixture.dir, "nested", "repo");
    const result = await runBuild(fixture, target);
    assert.strictEqual(result.status, 0, result.stderr);
    report = Object.freeze(JSON.parse(result.stdout));
  });

  test("commits the base tree once on main", async () => {
    assert.strictEqual(await git(fixture, target, "rev-list", "--count", "main"), "1");
    assert.deepStrictEqual((await git(fixture, target, "ls-tree", "-r", "--name-only", "main")).split("\n"), Object.keys(BASE_FILES).sort());
    assert.strictEqual(await git(fixture, target, "show", "main:docs/old.md"), BASE_FILES["docs/old.md"].trimEnd());
  });

  test("commits the case once on change, equal to the overlay and the deletion list", async () => {
    assert.strictEqual(await git(fixture, target, "rev-list", "--count", "main..change"), "1");
    assert.deepStrictEqual((await git(fixture, target, "diff", "--name-status", "main...change")).split("\n"), [
      "D\tdocs/old.md",
      "A\tsrc/tax.ts",
      "M\tsrc/total.ts",
    ]);
    for (const [path, content] of Object.entries(OVERLAY_FILES)) {
      assert.strictEqual(await git(fixture, target, "show", `change:${path}`), content.trimEnd());
    }
  });

  test("takes author, committer, dates, and messages from the suite and case files", async () => {
    const format = "--format=%an|%ae|%at|%cn|%ce|%ct|%s|%b";
    const stamp = (date: string) => String(Date.parse(date) / 1000);
    assert.strictEqual(
      await git(fixture, target, "log", "-1", format, "main"),
      [AUTHOR.name, AUTHOR.email, stamp(BASE_DATE), AUTHOR.name, AUTHOR.email, stamp(BASE_DATE), BASE_SUBJECT, ""].join("|"),
    );
    assert.strictEqual(
      await git(fixture, target, "log", "-1", format, "change"),
      [AUTHOR.name, AUTHOR.email, stamp(CASE_DATE), AUTHOR.name, AUTHOR.email, stamp(CASE_DATE), CASE_SUBJECT, CASE_BODY].join("|"),
    );
  });

  test("reports the case, both commits, and the changed line count", async () => {
    assert.deepStrictEqual(report, {
      case: CASE_ID,
      target,
      base: await git(fixture, target, "rev-parse", "main"),
      head: await git(fixture, target, "rev-parse", "change"),
      changedLines: 9,
    });
  });

  test("leaves change checked out with a clean tree", async () => {
    assert.strictEqual(await git(fixture, target, "symbolic-ref", "--short", "HEAD"), "change");
    assert.strictEqual(await git(fixture, target, "status", "--porcelain", "--untracked-files=all"), "");
  });
});

describe("review-eval build determinism and refusals", { concurrency: 6 }, () => {
  test("gives the same commits again under a home that signs commits, renames the default branch, and ignores files", async () => {
    const fixture = makeSuite();
    const first = await runBuild(fixture, join(fixture.dir, "first"));
    const second = await runBuild(fixture, join(fixture.dir, "second"), signingHome(fixture));
    assert.strictEqual(first.status, 0, first.stderr);
    assert.strictEqual(second.status, 0, second.stderr);
    const { base, head } = JSON.parse(first.stdout);
    assert.deepStrictEqual({ base: JSON.parse(second.stdout).base, head: JSON.parse(second.stdout).head }, { base, head });
    assert.strictEqual(await git(fixture, join(fixture.dir, "second"), "rev-parse", "main"), base);
    assert.strictEqual(existsSync(join(fixture.dir, "elsewhere.git")), false);
  });

  test("refuses an existing target folder and leaves it unchanged", async () => {
    const fixture = makeSuite();
    const target = join(fixture.dir, "taken");
    write(target, { "keep.txt": "mine\n" });
    const result = await runBuild(fixture, target);
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /^target exists: /);
    assert.strictEqual(result.stdout, "");
    assert.deepStrictEqual(readdirSync(target), ["keep.txt"]);
  });

  test("removes the target it created when Git cannot run", async () => {
    const fixture = makeSuite();
    const target = join(fixture.dir, "repo");
    const emptyPath = join(fixture.dir, "bin");
    mkdirSync(emptyPath);
    const result = await runBuild(fixture, target, { ...fixture.env, PATH: emptyPath });
    assert.strictEqual(result.status, 2);
    assert.match(result.stderr, /^git init failed: /);
    assert.strictEqual(existsSync(target), false);
  });

  test("removes the target when the base ignores an overlay file", async () => {
    const fixture = makeSuite({ base: { ...BASE_FILES, ".gitignore": "tax.ts\n" } });
    const target = join(fixture.dir, "repo");
    const result = await runBuild(fixture, target);
    assert.strictEqual(result.status, 2);
    assert.match(result.stderr, /^the tree ignores a file it should commit: src\/tax\.ts$/m);
    assert.strictEqual(existsSync(target), false);
  });

  test("accepts a case whose registry holds no entry", async () => {
    const fixture = makeSuite({ registry: { entries: [] } });
    const result = await runBuild(fixture, join(fixture.dir, "repo"));
    assert.strictEqual(result.status, 0, result.stderr);
  });

  test("exits 2 with usage when the target is missing", async () => {
    const fixture = makeSuite();
    const result = await exec(process.execPath, [SCRIPT, "build", CASE_ID], { env: fixture.env, encoding: "utf8" });
    assert.strictEqual(result.status, 2);
    assert.match(result.stderr, /^usage: node scripts\/review-eval\.ts build /);
  });

  const rejected: ReadonlyArray<{ readonly name: string; readonly spec: CaseSpec; readonly caseId?: string; readonly message: RegExp }> = [
    {
      name: "an overlay file identical to its base file",
      spec: { overlay: { ...OVERLAY_FILES, "docs/keep.md": BASE_FILES["docs/keep.md"] } },
      message: /overlay file equals its base file: docs\/keep\.md/,
    },
    { name: "a delete path the base lacks", spec: { deleted: ["docs/gone.md"] }, message: /"delete" path is missing from the base: docs\/gone\.md/ },
    { name: "a delete path that leaves the tree", spec: { deleted: ["../outside"] }, message: /plain path inside the tree: \.\.\/outside/ },
    { name: "a delete path naming the repository folder", spec: { deleted: [".git"] }, message: /plain path inside the tree: \.git/ },
    { name: "an overlay file under a deleted path", spec: { deleted: ["src"] }, message: /overlay file sits under a deleted path: src\/tax\.ts/ },
    { name: "a case that changes nothing", spec: { overlay: {}, deleted: [] }, message: /case changes nothing/ },
    { name: "a case date that is not a date", spec: { date: "soon" }, message: /"date" must be an ISO date and time with a zone: soon/ },
    { name: "a case date without a zone", spec: { date: "2026-02-10T16:30:00" }, message: /"date" must be an ISO date and time with a zone: 2026-02-10T16:30:00/ },
    { name: "an overlay file inside the repository folder", spec: { overlay: { ...OVERLAY_FILES, ".git/config": "[core]\n" } }, message: /overlay must not hold \.git/ },
    { name: "a base that holds a repository folder", spec: { base: { ...BASE_FILES, ".git/HEAD": "ref: refs/heads/main\n" } }, message: /base must not hold \.git/ },
    { name: "a case without a registry file", spec: { registry: null }, message: /cannot read .*registry\.json: ENOENT/ },
    { name: "a registry without an entry list", spec: { registry: { entries: {} } }, message: /"entries" must be an array/ },
    {
      name: "a registry entry for a file the head lacks",
      spec: { registry: { entries: [{ ...ENTRY, file: "src/rates.ts" }] } },
      message: /entry tax-rounds-net names a file the case head lacks: src\/rates\.ts/,
    },
    {
      name: "a registry entry for a file the case deletes",
      spec: { registry: { entries: [{ ...ENTRY, file: "docs/old.md" }] } },
      message: /names a file the case head lacks: docs\/old\.md/,
    },
    {
      name: "a registry entry past the end of its file",
      spec: { registry: { entries: [{ ...ENTRY, line: 2 }] } },
      message: /names line 2 of src\/tax\.ts, which has 1/,
    },
    {
      name: "a registry entry with an unknown origin",
      spec: { registry: { entries: [{ ...ENTRY, origin: "seeded" }] } },
      message: /"origin" must be one of planted, harvested/,
    },
    {
      name: "a registry entry with an unknown verdict",
      spec: { registry: { entries: [{ ...ENTRY, verdict: "maybe" }] } },
      message: /"verdict" must be one of must-catch, noise/,
    },
    {
      name: "a registry entry that says nothing is wrong",
      spec: { registry: { entries: [{ ...ENTRY, problem: " " }] } },
      message: /"problem" must be a non-empty string/,
    },
    {
      name: "two registry entries with one id",
      spec: { registry: { entries: [ENTRY, { ...ENTRY, file: "src/total.ts" }] } },
      message: /entry id must be unique lowercase letters, digits, and hyphens: tax-rounds-net/,
    },
    { name: "a case the suite does not hold", spec: {}, caseId: "missing-case", message: /cannot read .*missing-case.*case\.json: ENOENT/ },
    { name: "a case id that is a path", spec: {}, caseId: "../tax-rounding", message: /case id must use lowercase letters, digits, and hyphens/ },
  ];

  for (const { name, spec, caseId, message } of rejected) {
    test(`rejects ${name} before creating the target`, () => {
      const fixture = makeSuite(spec);
      const target = join(fixture.dir, "repo");
      assert.throws(() => build({ suite: fixture.suite, caseId: caseId ?? CASE_ID, target }), message);
      assert.strictEqual(existsSync(target), false);
    });
  }
});

describe("review-eval shipped cases", { concurrency: 4 }, () => {
  for (const caseId of SHIPPED_CASES) {
    describe(caseId, () => {
      let env: NodeJS.ProcessEnv;
      let target: string;
      let report: Readonly<{ changedLines: number }>;

      before(async () => {
        const dir = mkdtempSync(join(TEST_ROOT, "shipped-"));
        const home = join(dir, "home");
        mkdirSync(home);
        env = { ...withoutGitVariables(process.env), HOME: home, XDG_CONFIG_HOME: join(home, ".config"), GIT_CONFIG_NOSYSTEM: "1" };
        target = join(dir, "repo");
        const result = await exec(process.execPath, [SCRIPT, "build", caseId, target], { env, encoding: "utf8" });
        assert.strictEqual(result.status, 0, result.stderr);
        report = Object.freeze(JSON.parse(result.stdout));
      });

      test("the app's own tests pass on change and on main with nothing to install", async () => {
        const manifest = JSON.parse(readFileSync(join(target, "package.json"), "utf8"));
        assert.deepStrictEqual(
          INSTALL_KEYS.filter(key => key in manifest),
          [],
        );
        const { NODE_TEST_CONTEXT: _context, NODE_COMPILE_CACHE: _cache, ...appEnv } = env;
        for (const branch of ["change", "main"]) {
          const checkout = await exec("git", ["-C", target, "checkout", "--quiet", branch], { env, encoding: "utf8" });
          assert.strictEqual(checkout.status, 0, checkout.stderr);
          const run = await exec(process.execPath, ["--test"], { cwd: target, env: appEnv, encoding: "utf8" });
          assert.strictEqual(run.status, 0, `${branch}: ${run.stdout.slice(-2000)}`);
          assert.match(run.stdout, /\n. pass [1-9]\d*\n/, branch);
        }
      });

      test("the diff changes more than 300 lines and carries three or four planted issues", () => {
        assert.ok(report.changedLines > 300, `changed lines: ${report.changedLines}`);
        const planted = readRegistry(SHIPPED_SUITE, caseId).filter(entry => entry.origin === "planted");
        assert.ok(planted.length === 3 || planted.length === 4, `planted entries: ${planted.length}`);
        assert.deepStrictEqual(
          planted.filter(entry => entry.verdict !== "must-catch"),
          [],
        );
      });

      test("the built history names no eval, registry entry, or planted issue", async () => {
        const history = await exec("git", ["-C", target, "log", "--all", "--root", "-p", "--format=%an%n%ae%n%cn%n%ce%n%B"], { env, encoding: "utf8" });
        const refs = await exec("git", ["-C", target, "for-each-ref", "--format=%(refname)"], { env, encoding: "utf8" });
        assert.strictEqual(history.status, 0, history.stderr);
        assert.strictEqual(refs.stdout, "refs/heads/change\nrefs/heads/main\n");
        const text = `${history.stdout}\n${refs.stdout}`.toLowerCase();
        assert.strictEqual(EVAL_WORDS.exec(text)?.[0], undefined);
        for (const entry of readRegistry(SHIPPED_SUITE, caseId)) {
          assert.strictEqual(text.includes(entry.id), false, entry.id);
          assert.strictEqual(text.includes(entry.problem.toLowerCase()), false, entry.id);
        }
      });
    });
  }
});

const SHIPPED_LAUNCHERS = JSON.parse(readFileSync(join(SHIPPED_SUITE, "launchers.json"), "utf8")).launchers;
const CASE_TEMP = realpathSync(mkdtempSync(join(tmpdir(), "t")));
const PATH_WORDS = ["case", "run", "host", "eval", "review"];
const PARENT_IDS = {
  CLAUDE_CODE_SESSION_ID: "outer-claude",
  CODEX_SESSION_ID: "outer-codex",
  CODEX_THREAD_ID: "outer-thread",
  CLAUDE_CODE_EFFORT_LEVEL: "low",
};
const GIT_PATH = (process.env.PATH ?? "").split(delimiter).map(folder => join(folder, "git")).find(path => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
});

const KIT_FILES: Files = {
  "CORE_RULES.md": "# Rules\n",
  "skills/review-code/SKILL.md": "---\nname: review-code\ndescription: Reviews a change.\n---\n\nReview the change.\n",
  "references/workflow/review.md": "Review rules.\n",
  "agents/reviewer.md": "---\nname: reviewer\ndescription: Reviews a change.\nmodel: claude-opus-5-5[1m]\neffort: xhigh\n---\n\nReviewer.\n",
  "agents/reviewer.toml": 'name = "reviewer"\nmodel = "gpt-6.2-sol"\nmodel_reasoning_effort = "xhigh"\n',
  "antigravity/agents/reviewer.md": "---\nname: reviewer\nmodel: inherit\n---\n\nReviewer.\n",
};
const CLAUDE_PASS = "Review pass: delegated (claude-opus-5-5[1m])";
const CODEX_PASS = "Review pass: delegated (gpt-6.2-sol)";
const CLAUDE_REVIEWED = [{ id: "r1", files: ["saved.jsonl"], events: [{ type: "assistant", message: { model: "claude-opus-5-5" }, effort: "xhigh" }] }];

after(() => rmSync(CASE_TEMP, { recursive: true, force: true }));

type Behavior = Readonly<{
  reply?: string;
  exit?: number;
  hang?: boolean;
  events?: readonly object[];
  touch?: Readonly<{ path: string; content: string }>;
  git?: readonly (readonly string[])[];
  reviewer?: Readonly<{ model?: string; effort?: string; saved?: boolean }> | null;
}>;
type Scenario = Readonly<Record<string, readonly Behavior[]>>;

interface RunFixture extends Fixture {
  readonly bin: string;
  readonly kit: string;
  readonly runtimeCommit: string;
  readonly results: string;
  readonly runEnv: NodeJS.ProcessEnv;
}

interface Call {
  readonly args: string[];
  readonly input: string;
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly head: string;
  readonly files: string[];
}

function fakeCli(bin: string, dir: string, name: string): void {
  writeFileSync(join(bin, name), `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const dir = ${JSON.stringify(dir)};
const name = ${JSON.stringify(name)};
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--version") {
  process.stdout.write(name + " fake 9.9.1\\n");
  return;
}
const calls = path.join(dir, "calls");
fs.mkdirSync(calls, { recursive: true });
const index = fs.readdirSync(calls).filter(file => file.startsWith(name + "-")).length;
const scenario = JSON.parse(fs.readFileSync(path.join(dir, "scenario.json"), "utf8"));
const behavior = (scenario[name] || [])[index] || {};
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", chunk => { input += chunk; });
process.stdin.on("end", () => {
  const cwd = process.cwd();
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(CLAUDE|CODEX|GIT_|KEEP)/.test(key)));
  fs.writeFileSync(path.join(calls, name + "-" + index + ".json"), JSON.stringify({
    args, input, cwd, env,
    head: fs.readFileSync(path.join(cwd, ".git", "HEAD"), "utf8"),
    files: fs.readdirSync(path.join(cwd, "src")).sort(),
  }));
  const emit = event => process.stdout.write(JSON.stringify(event) + "\\n");
  emit(name === "codex" ? { type: "thread.started" } : { type: "system", subtype: "init" });
  for (const event of behavior.events || []) emit(event);
  if (behavior.hang) {
    setInterval(() => {}, 1000);
    return;
  }
  if (behavior.reviewer !== null) {
    const spec = behavior.reviewer || {};
    const id = name + "-r" + index;
    const file = name === "codex"
      ? path.join(process.env.HOME, ".codex", "sessions", "2026", "02", "03", "rollout-2026-02-03T10-00-00-" + id + ".jsonl")
      : path.join(process.env.HOME, ".claude", "projects", "p", "s" + index, "subagents", "agent-" + id + ".jsonl");
    const lines = name === "codex"
      ? [
        { type: "turn_context", payload: { model: spec.model || "gpt-6.2-sol", effort: spec.effort || "xhigh" } },
        { type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 70, output_tokens: 30 } } } },
      ]
      : [{ type: "assistant", message: { model: spec.model || "claude-opus-5-5" }, effort: spec.effort || "xhigh" }];
    emit(name === "codex"
      ? { type: "item.completed", item: { type: "collab_tool_call", tool: "spawn_agent", receiver_thread_ids: [id] } }
      : { type: "system", subtype: "task_started", subagent_type: "reviewer", task_id: id });
    if (spec.saved !== false) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, lines.map(line => JSON.stringify(line) + "\\n").join(""));
    }
  }
  if (behavior.touch) fs.writeFileSync(behavior.touch.path, behavior.touch.content);
  for (const args of behavior.git || []) require("node:child_process").execFileSync("git", args, { stdio: "ignore" });
  const reply = behavior.reply ?? (name === "codex" ? ${JSON.stringify(`Findings: none.\n${CODEX_PASS}\n`)} : ${JSON.stringify(`Findings: none.\n${CLAUDE_PASS}\n`)});
  if (name === "codex") {
    emit({ type: "item.completed", item: { type: "agent_message", text: reply } });
    emit({ type: "turn.completed", usage: { input_tokens: 7, output_tokens: 3 } });
  } else {
    emit({ type: "result", subtype: "success", is_error: false, result: reply, total_cost_usd: 0.42, usage: { input_tokens: 10, output_tokens: 5 }, modelUsage: {} });
  }
  process.exitCode = behavior.exit ?? 0;
});
`, { mode: 0o755 });
}

async function kitGit(fixture: Fixture, kit: string, ...args: string[]): Promise<string> {
  const identity = ["-c", "user.name=Kit Maintainer", "-c", "user.email=kit@example.invalid", "-c", "commit.gpgsign=false"];
  const result = await exec("git", ["-C", kit, ...identity, ...args], { env: fixture.env, encoding: "utf8" });
  assert.strictEqual(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}

async function install(fixture: Fixture, kit: string, home: string): Promise<void> {
  const result = await exec(process.execPath, [join(kit, "setup.ts")], { env: { ...fixture.env, HOME: home }, encoding: "utf8" });
  assert.strictEqual(result.status, 0, result.stderr);
}

async function makeRunFixture(launchers: Record<string, unknown>, scenario: Scenario): Promise<RunFixture> {
  const fixture = makeSuite();
  const kit = join(fixture.dir, "kit");
  write(kit, KIT_FILES);
  await kitGit(fixture, kit, "init", "--quiet", "--initial-branch=main");
  await kitGit(fixture, kit, "add", "--all");
  await kitGit(fixture, kit, "commit", "--quiet", "-m", "Add the runtime files");
  const runtimeCommit = await kitGit(fixture, kit, "rev-parse", "HEAD");
  write(kit, {
    "setup.ts": readFileSync(join(REPO_DIR, "setup.ts"), "utf8"),
    "references/maintenance/notes.md": "Maintainer notes.\n",
    "README.md": "# Kit\n",
  });
  await kitGit(fixture, kit, "add", "--all");
  await kitGit(fixture, kit, "commit", "--quiet", "-m", "Add the installer and maintainer notes");
  await install(fixture, kit, fixture.home);
  const bin = join(fixture.dir, "bin");
  mkdirSync(bin);
  assert.ok(GIT_PATH, "git must be on PATH");
  symlinkSync(GIT_PATH, join(bin, "git"));
  for (const name of ["claude", "codex"]) fakeCli(bin, fixture.dir, name);
  write(fixture.suite, { "launchers.json": JSON.stringify({ launchers }) });
  write(fixture.dir, { "scenario.json": JSON.stringify(scenario) });
  const runEnv: NodeJS.ProcessEnv = {
    ...fixture.env,
    ...PARENT_IDS,
    PATH: bin,
    TMPDIR: CASE_TEMP,
    GIT_DIR: join(fixture.dir, "elsewhere.git"),
    KEEP_SETTING: "kept",
  };
  return { ...fixture, bin, kit, runtimeCommit, results: join(fixture.dir, "results"), runEnv };
}

function mirror(fixture: RunFixture, path: string, content: string): void {
  write(fixture.kit, { [path]: content });
  write(fixture.home, { [join(".claude", path)]: content, [join(".codex", path)]: content });
}

function shipped(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...SHIPPED_LAUNCHERS[id], timeoutSeconds: 20, ...overrides };
}

function runSuite(fixture: RunFixture, ...args: string[]) {
  return exec(process.execPath, [SCRIPT, "run", fixture.results, "--suite", fixture.suite, "--kit", fixture.kit, ...args], { env: fixture.runEnv, encoding: "utf8" });
}

function calls(fixture: RunFixture): Map<string, Call> {
  const folder = join(fixture.dir, "calls");
  if (!existsSync(folder)) return new Map();
  return new Map(readdirSync(folder).sort().map(file => [file.replace(/\.json$/, ""), JSON.parse(readFileSync(join(folder, file), "utf8"))]));
}

function attemptRecord(fixture: RunFixture, launcher: string, attempt: number) {
  return JSON.parse(readFileSync(join(fixture.results, "runs", CASE_ID, launcher, String(attempt), "attempt.json"), "utf8"));
}

function attemptRecords(fixture: RunFixture) {
  const runs = join(fixture.results, "runs", CASE_ID);
  return readdirSync(runs).sort().flatMap(launcher =>
    readdirSync(join(runs, launcher)).sort((left, right) => Number(left) - Number(right)).map(attempt => attemptRecord(fixture, launcher, Number(attempt))));
}

function isInsideFolder(path: string, folder: string): boolean {
  const rel = relative(folder, path);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

function namesRun(component: string, names: readonly string[]): boolean {
  const lower = component.toLowerCase();
  return lower.split(/[^a-z0-9]+/).some(token => PATH_WORDS.some(word => token.startsWith(word))) || names.some(name => lower.includes(name));
}

describe("review-eval run", { concurrency: 8 }, () => {
  describe("on fake claude and codex", () => {
    let fixture: RunFixture;
    let first: Readonly<{ status: number | null; stdout: string; stderr: string }>;
    let second: Readonly<{ status: number | null; stdout: string; stderr: string }>;
    let third: Readonly<{ status: number | null; stdout: string; stderr: string }>;
    let callsAfterSecond: number;

    before(async () => {
      fixture = await makeRunFixture(
        { "claude-kit": shipped("claude-kit"), "codex-kit": shipped("codex-kit") },
        {
          claude: [0, 1, 2].map(index => ({ reply: `Claude reply ${index}\n${CLAUDE_PASS}\n` })),
          codex: [0, 1, 2].map(index => ({ reply: `Codex reply ${index}\n${CODEX_PASS}\n` })),
        },
      );
      const launchers = ["--launcher", "claude-kit", "--launcher", "codex-kit"];
      first = Object.freeze(await runSuite(fixture, ...launchers, "--runs", "2"));
      second = Object.freeze(await runSuite(fixture, ...launchers, "--runs", "2"));
      callsAfterSecond = calls(fixture).size;
      third = Object.freeze(await runSuite(fixture, ...launchers, "--runs", "3", "--case", CASE_ID));
    });

    test("passes each launcher's command line and prompt to the CLI verbatim", () => {
      assert.strictEqual(first.status, 0, first.stderr);
      const prompt = SHIPPED_LAUNCHERS["claude-kit"].prompt;
      for (const [id, call] of calls(fixture)) {
        if (id.startsWith("claude-")) {
          assert.deepStrictEqual(call.args, SHIPPED_LAUNCHERS["claude-kit"].args.map((arg: string) => (arg === "{prompt}" ? prompt : arg)));
          assert.strictEqual(call.input, "");
        } else {
          assert.deepStrictEqual(call.args, SHIPPED_LAUNCHERS["codex-kit"].args);
          assert.strictEqual(call.input, SHIPPED_LAUNCHERS["codex-kit"].prompt);
        }
      }
    });

    test("gives each run its own case repository and its own artifact folder", () => {
      const seen = [...calls(fixture).values()];
      assert.strictEqual(seen.length, 6);
      assert.strictEqual(new Set(seen.map(call => call.cwd)).size, 6);
      for (const call of seen) {
        assert.strictEqual(call.head, "ref: refs/heads/change\n");
        assert.deepStrictEqual(call.files, ["format.ts", "tax.ts", "total.ts"]);
        assert.strictEqual(existsSync(call.cwd), false);
      }
      for (const launcher of ["claude-kit", "codex-kit"]) {
        assert.deepStrictEqual(readdirSync(join(fixture.results, "runs", CASE_ID, launcher)).sort(), ["1", "2", "3"]);
        for (const attempt of [1, 2, 3]) {
          const folder = join(fixture.results, "runs", CASE_ID, launcher, String(attempt));
          assert.deepStrictEqual(readdirSync(folder).sort(), ["attempt.json", "reply.md", "session.stderr", "session.stdout", "version.stderr", "version.stdout"]);
        }
      }
    });

    test("saves the final reply whole, the raw event log, and the usage", () => {
      const record = attemptRecord(fixture, "claude-kit", 2);
      const folder = join(fixture.results, "runs", CASE_ID, "claude-kit", "2");
      assert.strictEqual(readFileSync(join(folder, "reply.md"), "utf8"), `Claude reply 1\n${CLAUDE_PASS}\n`);
      assert.match(readFileSync(join(folder, "session.stdout"), "utf8"), /^\{"type":"system","subtype":"init"\}\n\{"type":"system","subtype":"task_started",[^\n]*\}\n\{"type":"result",/);
      assert.deepStrictEqual(record.usage, { costUsd: 0.42, tokens: { input_tokens: 10, output_tokens: 5 }, models: {} });
      assert.deepStrictEqual(attemptRecord(fixture, "codex-kit", 1).usage, { tokens: { input_tokens: 7, output_tokens: 3 } });
      assert.strictEqual(record.outcome, "completed");
      assert.deepStrictEqual(record.launcherEntry, shipped("claude-kit"));
      assert.match(record.launcherDigest, /^[0-9a-f]{64}$/);
    });

    test("a second run on the same results folder performs only the missing runs", () => {
      assert.strictEqual(second.status, 0, second.stderr);
      assert.deepStrictEqual(JSON.parse(second.stdout).attempts, []);
      assert.strictEqual(callsAfterSecond, 4);
      assert.strictEqual(third.status, 0, third.stderr);
      assert.deepStrictEqual(JSON.parse(third.stdout).attempts.map((entry: { launcher: string; attempt: number; outcome: string }) => [entry.launcher, entry.attempt, entry.outcome]), [
        ["claude-kit", 3, "completed"],
        ["codex-kit", 3, "completed"],
      ]);
    });

    test("runs each attempt at a new temporary path that names nothing and records it", () => {
      const records = attemptRecords(fixture);
      const paths = records.map(record => record.casePath);
      assert.strictEqual(new Set(paths).size, records.length);
      const names = [CASE_ID, "claude-kit", "codex-kit", "claude", "codex"];
      for (const record of records) {
        assert.strictEqual(dirname(record.casePath), CASE_TEMP);
        assert.deepStrictEqual(record.casePath.split(sep).filter(component => namesRun(component, names)), []);
        assert.strictEqual(isInsideFolder(record.casePath, fixture.results), false);
        assert.strictEqual(isInsideFolder(record.casePath, REPO_DIR), false);
      }
      assert.deepStrictEqual([...calls(fixture).values()].map(call => call.cwd).sort(), [...paths].sort());
    });

    test("saves the version each CLI reports", () => {
      for (const record of attemptRecords(fixture)) {
        assert.strictEqual(record.version, `${record.command.command} fake 9.9.1`);
        assert.strictEqual(record.version, readFileSync(join(fixture.results, "runs", CASE_ID, record.launcher, String(record.attempt), "version.stdout"), "utf8").trim());
      }
    });

    test("records the last commit that changed runtime files and counts each delegated run", () => {
      for (const record of attemptRecords(fixture)) {
        assert.strictEqual(record.kitCommit, fixture.runtimeCommit);
        assert.deepStrictEqual([record.class, record.classReason, record.kitChanges], ["counted", null, []]);
      }
      assert.deepStrictEqual(JSON.parse(readFileSync(join(fixture.results, "suite.json"), "utf8")), {
        kitCommit: fixture.runtimeCommit,
        homes: { ".claude": join(fixture.home, ".claude"), ".codex": join(fixture.home, ".codex") },
      });
      assert.strictEqual(JSON.parse(first.stdout).kitCommit, fixture.runtimeCommit);
    });

    test("reads each reviewer's saved session and records its model, effort, and usage", () => {
      assert.deepStrictEqual(attemptRecord(fixture, "claude-kit", 1).reviewers, [{
        id: "claude-r0",
        files: [join(fixture.home, ".claude", "projects", "p", "s0", "subagents", "agent-claude-r0.jsonl")],
        model: ["claude-opus-5-5"],
        effort: ["xhigh"],
        usage: null,
      }]);
      assert.deepStrictEqual(attemptRecord(fixture, "codex-kit", 2).reviewers, [{
        id: "codex-r1",
        files: [join(fixture.home, ".codex", "sessions", "2026", "02", "03", "rollout-2026-02-03T10-00-00-codex-r1.jsonl")],
        model: ["gpt-6.2-sol"],
        effort: ["xhigh"],
        usage: { input_tokens: 70, output_tokens: 30 },
      }]);
    });

    test("starts each CLI without the parent's session ids, effort variable, or Git variables", () => {
      for (const call of calls(fixture).values()) {
        assert.deepStrictEqual([...Object.keys(PARENT_IDS), "GIT_DIR"].filter(key => key in call.env), []);
        assert.strictEqual(call.env.KEEP_SETTING, "kept");
      }
    });
  });

  test("saves a failed and a timed-out session as failed, retries at a new path, and finishes the suite", async () => {
    const fixture = await makeRunFixture(
      { hangs: shipped("claude-kit", { timeoutSeconds: 1 }), works: shipped("claude-kit"), fails: shipped("codex-kit") },
      { claude: [{ hang: true }, {}], codex: [{ exit: 3, reply: "partial" }, {}] },
    );
    const outcomes = (stdout: string) => JSON.parse(stdout).attempts.map((entry: { launcher: string; attempt: number; outcome: string; reason: string | null }) =>
      [entry.launcher, entry.attempt, entry.outcome, entry.reason]);
    const timed = await runSuite(fixture, "--launcher", "hangs", "--launcher", "works");
    assert.strictEqual(timed.status, 0, timed.stderr);
    assert.deepStrictEqual(outcomes(timed.stdout), [
      ["hangs", 1, "failed", "session timed out after 1 s"],
      ["works", 1, "completed", null],
    ]);
    const retried = await runSuite(fixture, "--launcher", "fails", "--extra", "1");
    assert.strictEqual(retried.status, 0, retried.stderr);
    assert.deepStrictEqual(outcomes(retried.stdout), [
      ["fails", 1, "failed", "session exit status 3"],
      ["fails", 2, "completed", null],
    ]);
    const hung = attemptRecord(fixture, "hangs", 1);
    assert.deepStrictEqual([hung.timedOut, hung.class, hung.classReason], [true, "not-counted", "session timed out after 1 s"]);
    assert.strictEqual(existsSync(join(fixture.results, "runs", CASE_ID, "hangs", "1", "reply.md")), false);
    assert.strictEqual(readFileSync(join(fixture.results, "runs", CASE_ID, "fails", "1", "reply.md"), "utf8"), "partial");
    const paths = attemptRecords(fixture).map(record => record.casePath);
    assert.strictEqual(new Set(paths).size, 4);
    for (const path of paths) assert.strictEqual(dirname(path), CASE_TEMP);
  });

  test("stops retrying a launcher once its extra attempts are spent", async () => {
    const fixture = await makeRunFixture({ "codex-kit": shipped("codex-kit") }, { codex: [{ exit: 1 }, { exit: 1 }, {}] });
    const result = await runSuite(fixture, "--launcher", "codex-kit", "--extra", "1");
    assert.strictEqual(result.status, 0, result.stderr);
    assert.deepStrictEqual(JSON.parse(result.stdout).attempts.map((entry: { outcome: string }) => entry.outcome), ["failed", "failed"]);
    const again = await runSuite(fixture, "--launcher", "codex-kit", "--extra", "1");
    assert.deepStrictEqual(JSON.parse(again.stdout).attempts, []);
    assert.strictEqual(calls(fixture).size, 2);
  });

  test("refuses an unknown launcher before any launch", async () => {
    const fixture = await makeRunFixture({ "codex-kit": shipped("codex-kit") }, {});
    const result = await runSuite(fixture, "--launcher", "gemini-kit");
    assert.strictEqual(result.status, 2);
    assert.match(result.stderr, /^unknown launcher gemini-kit; the table holds codex-kit$/m);
    assert.strictEqual(result.stdout, "");
    assert.strictEqual(existsSync(fixture.results), false);
  });

  test("refuses a run without a launcher and a results folder inside the checkout", async () => {
    const fixture = await makeRunFixture({ "codex-kit": shipped("codex-kit") }, {});
    const bare = await runSuite(fixture);
    assert.strictEqual(bare.status, 2);
    assert.match(bare.stderr, /^run needs at least one --launcher$/m);
    const inside = join(REPO_DIR, "tests", "evals", "unwritten-results");
    const result = await exec(process.execPath, [SCRIPT, "run", inside, "--suite", fixture.suite, "--launcher", "codex-kit"], { env: fixture.runEnv, encoding: "utf8" });
    assert.strictEqual(result.status, 2);
    assert.match(result.stderr, /^the results folder must lie outside /);
    assert.strictEqual(existsSync(inside), false);
    assert.strictEqual(calls(fixture).size, 0);
  });

  test("refuses before any launch when an installed runtime file differs and names it", async () => {
    const fixture = await makeRunFixture({ "claude-kit": shipped("claude-kit"), "codex-kit": shipped("codex-kit") }, {});
    write(fixture.home, { ".codex/references/workflow/review.md": "Edited in the install.\n" });
    const result = await runSuite(fixture, "--launcher", "claude-kit", "--launcher", "codex-kit");
    assert.strictEqual(result.status, 1);
    assert.strictEqual(result.stderr, "run refused: the checkout or an installed kit differs in runtime files:\n  .codex/references/workflow/review.md: differs from kit source\n");
    assert.strictEqual(result.stdout, "");
    assert.strictEqual(calls(fixture).size, 0);
    assert.strictEqual(existsSync(fixture.results), false);
  });

  test("refuses a modified tracked runtime file in the checkout and names it", async () => {
    const fixture = await makeRunFixture({ "claude-kit": shipped("claude-kit") }, {});
    mirror(fixture, "skills/review-code/SKILL.md", "---\nname: review-code\ndescription: Reviews a change.\n---\n\nEdited.\n");
    const result = await runSuite(fixture, "--launcher", "claude-kit");
    assert.strictEqual(result.status, 1);
    assert.strictEqual(result.stderr, "run refused: the checkout or an installed kit differs in runtime files:\n  skills/review-code/SKILL.md: uncommitted change in the checkout\n");
    assert.strictEqual(calls(fixture).size, 0);
  });

  test("refuses an untracked file under a runtime path of the checkout and names it", async () => {
    const fixture = await makeRunFixture({ "codex-kit": shipped("codex-kit") }, {});
    mirror(fixture, "references/workflow/added.md", "Added rule.\n");
    const result = await runSuite(fixture, "--launcher", "codex-kit");
    assert.strictEqual(result.status, 1);
    assert.strictEqual(result.stderr, "run refused: the checkout or an installed kit differs in runtime files:\n  references/workflow/added.md: uncommitted change in the checkout\n");
    assert.strictEqual(calls(fixture).size, 0);
  });

  test("runs when only maintainer notes and a user's own hook entry differ", async () => {
    const fixture = await makeRunFixture({ "claude-kit": shipped("claude-kit") }, {});
    write(fixture.kit, { "references/maintenance/notes.md": "Edited in the checkout.\n" });
    write(fixture.home, { ".claude/references/maintenance/notes.md": "Edited in the install.\n" });
    const settingsPath = join(fixture.home, ".claude", "settings.json");
    const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
    settings.hooks.CwdChanged = [{ hooks: [{ type: "command", command: "true" }] }];
    writeFileSync(settingsPath, JSON.stringify(settings));
    const result = await runSuite(fixture, "--launcher", "claude-kit");
    assert.strictEqual(result.status, 0, result.stderr);
    assert.strictEqual(attemptRecord(fixture, "claude-kit", 1).kitCommit, fixture.runtimeCommit);
    assert.notStrictEqual(await kitGit(fixture, fixture.kit, "rev-parse", "HEAD"), fixture.runtimeCommit);
  });

  test("repeats the install check when the suite ends, names a changed file, and marks that suite's runs", async () => {
    const fixture = await makeRunFixture(
      { "claude-kit": shipped("claude-kit"), "codex-kit": shipped("codex-kit") },
      {},
    );
    const installed = join(fixture.home, ".claude", "references", "workflow", "review.md");
    write(fixture.dir, { "scenario.json": JSON.stringify({ claude: [{}], codex: [{ touch: { path: installed, content: "Changed mid-suite.\n" } }] }) });
    const result = await runSuite(fixture, "--launcher", "claude-kit", "--launcher", "codex-kit");
    assert.strictEqual(result.status, 1);
    const change = ".claude/references/workflow/review.md: differs from kit source";
    assert.strictEqual(result.stderr, `the checkout or an installed kit changed during the suite; its runs are marked:\n  ${change}\n`);
    assert.deepStrictEqual(JSON.parse(result.stdout).kitChanges, [change]);
    for (const launcher of ["claude-kit", "codex-kit"]) {
      const record = attemptRecord(fixture, launcher, 1);
      assert.deepStrictEqual([record.outcome, record.class, record.classReason, record.kitChanges], [
        "completed", "not-counted", `the kit changed during the suite: ${change}`, [change],
      ]);
    }
  });

  test("refuses to resume when the kit commit changed and names both commits", async () => {
    const fixture = await makeRunFixture({ "codex-kit": shipped("codex-kit") }, {});
    assert.strictEqual((await runSuite(fixture, "--launcher", "codex-kit")).status, 0);
    mirror(fixture, "references/workflow/review.md", "Revised review rules.\n");
    await kitGit(fixture, fixture.kit, "commit", "--quiet", "--all", "-m", "Revise the review rules");
    const revised = await kitGit(fixture, fixture.kit, "rev-parse", "HEAD");
    const result = await runSuite(fixture, "--launcher", "codex-kit", "--runs", "2");
    assert.strictEqual(result.status, 1);
    assert.strictEqual(result.stderr, `run refused: the kit commit differs from the saved results: saved ${fixture.runtimeCommit}, now ${revised}\n`);
    assert.strictEqual(calls(fixture).size, 1);
  });

  test("refuses to resume when the install changed or moved and names the difference", async () => {
    const fixture = await makeRunFixture({ "claude-kit": shipped("claude-kit") }, {});
    assert.strictEqual((await runSuite(fixture, "--launcher", "claude-kit")).status, 0);
    write(fixture.home, { ".claude/agents/reviewer.md": "---\nname: reviewer\nmodel: claude-sonnet-5\n---\n" });
    const changed = await runSuite(fixture, "--launcher", "claude-kit", "--runs", "2");
    assert.strictEqual(changed.status, 1);
    assert.match(changed.stderr, /^ {2}\.claude\/agents\/reviewer\.md: differs from kit source$/m);
    const moved = join(fixture.dir, "moved-home");
    mkdirSync(moved);
    await install(fixture, fixture.kit, moved);
    const relocated = await exec(process.execPath, [SCRIPT, "run", fixture.results, "--suite", fixture.suite, "--kit", fixture.kit, "--launcher", "claude-kit", "--runs", "2"], {
      env: { ...fixture.runEnv, HOME: moved }, encoding: "utf8",
    });
    assert.strictEqual(relocated.status, 1);
    assert.strictEqual(relocated.stderr, `run refused: the install differs from the saved results: .claude was ${join(fixture.home, ".claude")}, now ${join(moved, ".claude")}\n`);
    assert.strictEqual(calls(fixture).size, 1);
  });

  test("classes a completed harvest run as harvest and keeps only its important findings", async () => {
    const report = { type: "assistant", message: { content: [{ type: "tool_use", name: "ReportFindings", input: { findings: [
      { severity: "important", title: "Tax rounds the net" },
      { severity: "nit", title: "Naming" },
    ] } }] } };
    const fixture = await makeRunFixture({ "claude-code-review": shipped("claude-code-review") }, { claude: [{ events: [report], reply: "Reported." }] });
    const result = await runSuite(fixture, "--launcher", "claude-code-review");
    assert.strictEqual(result.status, 0, result.stderr);
    const record = attemptRecord(fixture, "claude-code-review", 1);
    assert.deepStrictEqual([record.class, record.classReason, record.findings], ["harvest", null, 1]);
    assert.deepStrictEqual(JSON.parse(readFileSync(join(fixture.results, "runs", CASE_ID, "claude-code-review", "1", "findings.json"), "utf8")), [
      { severity: "important", title: "Tax rounds the net" },
    ]);
  });

  test("marks a run not counted when its event log shows a model fallback or another reviewer model", async () => {
    const recorded = shipped("claude-kit", { reviewerRecord: { model: [{ type: "reviewer" }, "model"] } });
    const fixture = await makeRunFixture({ "claude-kit": shipped("claude-kit"), "claude-recorded": recorded }, {
      claude: [
        { events: [{ type: "system", subtype: "model_fallback", original_model: "claude-opus-5-5", fallback_model: "claude-sonnet-5" }] },
        { events: [{ type: "reviewer", model: "claude-sonnet-5" }] },
      ],
    });
    const result = await runSuite(fixture, "--launcher", "claude-kit", "--launcher", "claude-recorded");
    assert.strictEqual(result.status, 0, result.stderr);
    assert.deepStrictEqual(JSON.parse(result.stdout).attempts.map((entry: { launcher: string; outcome: string; class: string; classReason: string | null }) =>
      [entry.launcher, entry.outcome, entry.class, entry.classReason]), [
      ["claude-kit", "completed", "not-counted", "the event log shows a model fallback"],
      ["claude-recorded", "completed", "not-counted", "the reviewer record shows model claude-sonnet-5, pinned claude-opus-5-5"],
    ]);
  });

  test("marks a run not counted when a reviewer's saved session differs from the pins, is missing, or was never started", async () => {
    const fixture = await makeRunFixture({ "claude-kit": shipped("claude-kit"), "codex-kit": shipped("codex-kit") }, {
      claude: [{ reviewer: { effort: "high" } }, { reviewer: null }],
      codex: [{ reviewer: { saved: false } }, { reviewer: { model: "gpt-other" } }],
    });
    const result = await runSuite(fixture, "--launcher", "claude-kit", "--launcher", "codex-kit", "--extra", "1");
    assert.strictEqual(result.status, 0, result.stderr);
    assert.deepStrictEqual(JSON.parse(result.stdout).attempts.map((entry: { launcher: string; attempt: number; class: string; classReason: string | null }) =>
      [entry.launcher, entry.attempt, entry.class, entry.classReason]), [
      ["claude-kit", 1, "not-counted", "reviewer claude-r0's saved session shows effort high, pinned xhigh"],
      ["claude-kit", 2, "not-counted", "the event log names no reviewer session"],
      ["codex-kit", 1, "not-counted", "reviewer codex-r0 has no saved session"],
      ["codex-kit", 2, "not-counted", "reviewer codex-r1's saved session shows model gpt-other, pinned gpt-6.2-sol"],
    ]);
    assert.deepStrictEqual(attemptRecord(fixture, "codex-kit", 1).reviewers, [{ id: "codex-r0", files: [], model: [], effort: [], usage: null }]);
  });

  test("refuses an untracked runtime file that only the user's global excludes file hides", async () => {
    const fixture = await makeRunFixture({ "codex-kit": shipped("codex-kit") }, {});
    write(fixture.home, { ".gitconfig": `[core]\n\texcludesFile = ${join(fixture.home, "global-ignore")}\n`, "global-ignore": "hidden.md\n" });
    mirror(fixture, "references/workflow/hidden.md", "Hidden rule.\n");
    const result = await runSuite(fixture, "--launcher", "codex-kit");
    assert.strictEqual(result.status, 1);
    assert.strictEqual(result.stderr, "run refused: the checkout or an installed kit differs in runtime files:\n  references/workflow/hidden.md: uncommitted change in the checkout\n");
    assert.strictEqual(calls(fixture).size, 0);
  });

  test("names a runtime commit made during the suite and marks that suite's runs", async () => {
    const fixture = await makeRunFixture({ "codex-kit": shipped("codex-kit") }, {});
    const identity = ["-c", "user.name=Kit Maintainer", "-c", "user.email=kit@example.invalid", "-c", "commit.gpgsign=false"];
    write(fixture.dir, { "scenario.json": JSON.stringify({ codex: [{
      touch: { path: join(fixture.kit, "antigravity", "agents", "reviewer.md"), content: "---\nname: reviewer\nmodel: flash\n---\n\nReviewer.\n" },
      git: [["-C", fixture.kit, ...identity, "commit", "--quiet", "--all", "-m", "Retune the Antigravity reviewer"]],
    }] }) });
    const result = await runSuite(fixture, "--launcher", "codex-kit");
    const change = `kit commit changed during the suite: ${fixture.runtimeCommit} -> ${await kitGit(fixture, fixture.kit, "rev-parse", "HEAD")}`;
    assert.strictEqual(result.status, 1, result.stderr);
    assert.deepStrictEqual(JSON.parse(result.stdout).kitChanges, [change]);
    assert.ok(result.stderr.split("\n").includes(`  ${change}`), result.stderr);
    const record = attemptRecord(fixture, "codex-kit", 1);
    assert.deepStrictEqual([record.outcome, record.class, record.kitChanges], ["completed", "not-counted", [change]]);
  });
});

describe("review-eval run classes", { concurrency: 6 }, () => {
  const table = parseLaunchers({ launchers: {
    "claude-kit": SHIPPED_LAUNCHERS["claude-kit"],
    "claude-five": { ...SHIPPED_LAUNCHERS["claude-kit"], passes: 5 },
    "codex-kit": SHIPPED_LAUNCHERS["codex-kit"],
    "claude-code-review": SHIPPED_LAUNCHERS["claude-code-review"],
    "plain-agent": { ...SHIPPED_LAUNCHERS["claude-code-review"], class: "plain", findings: undefined },
    "claude-recorded": {
      ...SHIPPED_LAUNCHERS["claude-kit"],
      reviewerRecord: { ...SHIPPED_LAUNCHERS["claude-kit"].reviewerRecord, model: [{ type: "reviewer" }, "model"], effort: [{ type: "reviewer" }, "effort"] },
    },
  } }, "fixture table");
  const CLAUDE_PINS = { model: "claude-opus-5-5", effort: "xhigh" };
  const completed = { outcome: "completed", reason: null } as const;
  const opus = "claude-opus-5-5[1m]";
  const replies: ReadonlyArray<{ readonly name: string; readonly launcher: string; readonly reply: string; readonly expected: readonly [string, string | null] }> = [
    { name: "one delegated pass", launcher: "claude-kit", reply: `Summary.\n\n**Review pass:** delegated (${opus}; scripts: passed)\n`, expected: ["counted", null] },
    { name: "a -n N pass with every reviewer back", launcher: "claude-five", reply: `- Review pass: delegated (${opus} ×5; completed 5/5; scripts: reviewer 1 passed)`, expected: ["counted", null] },
    { name: "a sliced pass with every slice delegated", launcher: "claude-kit", reply: `Review pass: delegated (${opus} ×3; 3 slices; completed 3/3; scripts: reviewer 1 passed)`, expected: ["counted", null] },
    { name: "a sliced -n N pass", launcher: "claude-five", reply: `Review pass: delegated (${opus} ×10; 2 slices; completed 10/10; scripts: reviewer 1 passed)`, expected: ["counted", null] },
    {
      name: "a dropped reviewer",
      launcher: "claude-five",
      reply: `Review pass: delegated (${opus} ×4; completed 4/5; reviewer 3 dropped (no return); scripts: reviewer 1 passed)`,
      expected: ["not-counted", "completed 4/5: reviewer 3 dropped (no return)"],
    },
    {
      name: "a slice recovered inline",
      launcher: "claude-kit",
      reply: `Review pass: delegated (${opus} ×2; 3 slices; completed 2/3; reviewer 2 (slice 2) dropped (reviewer failed: timeout); slice 2 inline (reviewer failed); scripts: reviewer 1 passed)`,
      expected: ["not-counted", "recovered inline: slice 2 inline (reviewer failed)"],
    },
    { name: "an inline pass", launcher: "claude-kit", reply: "Review pass: inline (reviewer failed)", expected: ["not-counted", "inline pass (reviewer failed)"] },
    { name: "another reviewer model", launcher: "claude-kit", reply: "Review pass: delegated (claude-sonnet-5)", expected: ["not-counted", "reviewer model claude-sonnet-5, pinned claude-opus-5-5"] },
    { name: "no Review pass line", launcher: "claude-kit", reply: "Findings: none.", expected: ["not-counted", "the reply has no Review pass line"] },
    { name: "one pass where the launcher asks for five", launcher: "claude-five", reply: `Review pass: delegated (${opus})`, expected: ["not-counted", "1 requested, 5 expected (5 per slice over 1 slice)"] },
    {
      name: "a blocked pass",
      launcher: "claude-kit",
      reply: "Review pass: blocked (completed 0/1; reviewer 1 safety blocked: denied)",
      expected: ["not-counted", "blocked pass: blocked (completed 0/1; reviewer 1 safety blocked: denied)"],
    },
    { name: "two Review pass lines", launcher: "claude-kit", reply: `${CLAUDE_PASS}\n${CLAUDE_PASS}`, expected: ["not-counted", "the reply has 2 Review pass lines"] },
  ];
  for (const { name, launcher, reply, expected } of replies) {
    test(`classes ${name}`, () => {
      const classed = classify(table.get(launcher)!, CLAUDE_PINS, completed, reply, [], CLAUDE_REVIEWED);
      assert.deepStrictEqual([classed.class, classed.reason], expected);
    });
  }

  test("classes Codex's delegated pass against the Codex pin", () => {
    const reviewed = [{ id: "t1", files: ["rollout.jsonl"], events: [{ type: "turn_context", payload: { model: "gpt-6.2-sol", effort: "xhigh" } }] }];
    const classed = classify(table.get("codex-kit")!, { model: "gpt-6.2-sol", effort: "xhigh" }, completed, CODEX_PASS, [], reviewed);
    assert.deepStrictEqual([classed.class, classed.reason], ["counted", null]);
  });

  test("classes a failed session by its outcome and a plain run by completion", () => {
    const failed = { outcome: "failed", reason: "session timed out after 9 s" } as const;
    assert.deepStrictEqual(classify(table.get("claude-kit")!, CLAUDE_PINS, failed, CLAUDE_PASS, []), { class: "not-counted", reason: "session timed out after 9 s" });
    assert.deepStrictEqual(classify(table.get("claude-code-review")!, undefined, failed, null, []), { class: "failed", reason: "session timed out after 9 s" });
    assert.deepStrictEqual(classify(table.get("claude-code-review")!, undefined, completed, "Reported.", []), { class: "harvest", reason: null });
    assert.deepStrictEqual(classify(table.get("plain-agent")!, undefined, completed, "Reviewed.", []), { class: "counted", reason: null });
  });

  const records: ReadonlyArray<{ readonly name: string; readonly launcher: string; readonly events: readonly object[]; readonly expected: readonly [string, string | null] }> = [
    { name: "a reviewer record matching the pins", launcher: "claude-recorded", events: [{ type: "reviewer", model: opus, effort: "xhigh" }], expected: ["counted", null] },
    {
      name: "a reviewer record with another model",
      launcher: "claude-recorded",
      events: [{ type: "reviewer", model: "claude-sonnet-5", effort: "xhigh" }],
      expected: ["not-counted", "the reviewer record shows model claude-sonnet-5, pinned claude-opus-5-5"],
    },
    {
      name: "a reviewer record with another effort",
      launcher: "claude-recorded",
      events: [{ type: "reviewer", model: opus, effort: "high" }],
      expected: ["not-counted", "the reviewer record shows effort high, pinned xhigh"],
    },
    {
      name: "a fallback event beside a matching record",
      launcher: "claude-recorded",
      events: [{ type: "reviewer", model: opus, effort: "xhigh" }, { type: "system", subtype: "model_fallback", original_model: opus, fallback_model: "claude-sonnet-5" }],
      expected: ["not-counted", "the event log shows a model fallback"],
    },
    { name: "a missing reviewer record", launcher: "claude-recorded", events: [], expected: ["not-counted", "the event log holds no reviewer model record"] },
    {
      name: "a refusal fallback under the shipped Claude entry",
      launcher: "claude-kit",
      events: [{ type: "system", subtype: "model_refusal_fallback" }],
      expected: ["not-counted", "the event log shows a model fallback"],
    },
  ];
  for (const { name, launcher, events, expected } of records) {
    test(`classes a delegated pass with ${name}`, () => {
      const classed = classify(table.get(launcher)!, CLAUDE_PINS, completed, CLAUDE_PASS, events, CLAUDE_REVIEWED);
      assert.deepStrictEqual([classed.class, classed.reason], expected);
    });
  }

  const saved = (model: string, effort: string, id = "r1") => ({ id, files: [`${id}.jsonl`], events: [{ type: "assistant", message: { model }, effort }] });
  const sessions: ReadonlyArray<{ readonly name: string; readonly reviewers: readonly object[]; readonly expected: readonly [string, string | null] }> = [
    { name: "every saved session matching the pins", reviewers: [saved(opus, "xhigh"), saved("claude-opus-5-5", "xhigh", "r2")], expected: ["counted", null] },
    {
      name: "a saved session on another model",
      reviewers: [saved("claude-sonnet-5", "xhigh")],
      expected: ["not-counted", "reviewer r1's saved session shows model claude-sonnet-5, pinned claude-opus-5-5"],
    },
    {
      name: "a second reviewer on another effort",
      reviewers: [saved(opus, "xhigh"), saved(opus, "medium", "r2")],
      expected: ["not-counted", "reviewer r2's saved session shows effort medium, pinned xhigh"],
    },
    { name: "no reviewer named in the event log", reviewers: [], expected: ["not-counted", "the event log names no reviewer session"] },
    { name: "a reviewer without a saved session", reviewers: [{ id: "r1", files: [], events: [] }], expected: ["not-counted", "reviewer r1 has no saved session"] },
    {
      name: "a saved session without a model record",
      reviewers: [{ id: "r1", files: ["r1.jsonl"], events: [{ type: "user" }] }],
      expected: ["not-counted", "reviewer r1's saved session holds no model record"],
    },
  ];
  for (const { name, reviewers, expected } of sessions) {
    test(`classes a delegated pass with ${name}`, () => {
      const classed = classify(table.get("claude-kit")!, CLAUDE_PINS, completed, CLAUDE_PASS, [], reviewers as never);
      assert.deepStrictEqual([classed.class, classed.reason], expected);
    });
  }
});

describe("review-eval run validity of a reply and its pins", { concurrency: 6 }, () => {
  const table = parseLaunchers({ launchers: { "claude-kit": SHIPPED_LAUNCHERS["claude-kit"] } }, "fixture table");
  const claude = table.get("claude-kit")!;
  const completed = { outcome: "completed", reason: null } as const;
  let kit: string;

  before(() => {
    kit = mkdtempSync(join(TEST_ROOT, "pins-"));
    write(kit, { ...KIT_FILES, "agents/unpinned.md": "---\nname: reviewer\neffort: xhigh\n---\n\nReviewer.\n" });
  });

  test("classes a sliced pass recovered inline in every slice as not counted", () => {
    const reply = "Review pass: inline (reviewer failed; 3 slices; completed 0/3; reviewer 1 (slice 1) dropped (no return); reviewer 2 (slice 2) dropped (no return); " +
      "reviewer 3 (slice 3) dropped (no return); slice 1 inline (reviewer failed); slice 2 inline (reviewer failed); slice 3 inline (reviewer failed); scripts: session (reviewer 1 no return) passed)";
    const classed = classify(claude, { model: "claude-opus-5-5", effort: "xhigh" }, completed, reply, []);
    assert.strictEqual(classed.class, "not-counted");
    assert.match(classed.reason ?? "", /inline/);
  });

  test("classes a pass that requested more reviewers than the launcher asks for as not counted", () => {
    const reply = `Review pass: delegated (claude-opus-5-5[1m] ×5; completed 5/5; scripts: reviewer 1 passed)`;
    const classed = classify(claude, { model: "claude-opus-5-5", effort: "xhigh" }, completed, reply, []);
    assert.strictEqual(classed.class, "not-counted");
    assert.match(classed.reason ?? "", /5 requested/);
  });

  test("reads the Codex adapter's model and reasoning effort and an Antigravity adapter without an effort", () => {
    assert.deepStrictEqual(readPins(kit, "agents/reviewer.toml"), { model: "gpt-6.2-sol", effort: "xhigh" });
    assert.deepStrictEqual(readPins(kit, "antigravity/agents/reviewer.md"), { model: "inherit", effort: null });
  });

  test("counts a line naming the Claude adapter's pin and refuses another model against pins read from that adapter", () => {
    const pins = readPins(kit, "agents/reviewer.md");
    assert.strictEqual(pins.effort, "xhigh");
    assert.deepStrictEqual(classify(claude, pins, completed, `Findings: none.\n${CLAUDE_PASS}\n`, [], CLAUDE_REVIEWED), { class: "counted", reason: null });
    assert.strictEqual(classify(claude, pins, completed, "Review pass: delegated (claude-sonnet-5)", []).class, "not-counted");
  });

  test("counts a line that names the pinned model without its [1m] suffix", () => {
    const pins = { model: "claude-opus-5-5[1m]", effort: "xhigh" };
    assert.deepStrictEqual(classify(claude, pins, completed, "Review pass: delegated (claude-opus-5-5)", [], CLAUDE_REVIEWED), { class: "counted", reason: null });
  });

  test("refuses an adapter that pins no model and one that cannot be read", () => {
    assert.throws(() => readPins(kit, "agents/unpinned.md"), /agents\/unpinned\.md/);
    assert.throws(() => readPins(kit, "agents/missing.md"), /agents\/missing\.md/);
  });
});

describe("review-eval launcher table", { concurrency: 6 }, () => {
  test("the shipped table passes the helper's validation", () => {
    const launchers = readLaunchers(SHIPPED_SUITE);
    assert.deepStrictEqual([...launchers.values()].map(launcher => [launcher.id, launcher.class, launcher.command]), [
      ["claude-kit", "counted", "claude"],
      ["codex-kit", "counted", "codex"],
      ["claude-code-review", "harvest", "claude"],
    ]);
  });

  test("a selector walks events, expands lists, and filters on values", () => {
    const events = [
      { type: "assistant", message: { content: [{ type: "text" }, { type: "tool_use", name: "ReportFindings", input: { findings: [{ severity: "important", id: 1 }, { severity: "nit", id: 2 }] } }] } },
      { type: "result", result: "first" },
      { type: "result", result: "last" },
    ];
    assert.deepStrictEqual(select(events, SHIPPED_LAUNCHERS["claude-code-review"].findings), [{ severity: "important", id: 1 }]);
    assert.deepStrictEqual(select(events, [{ type: "result" }, "result"]), ["first", "last"]);
    assert.deepStrictEqual(select(events, [{ type: ["result", "assistant"] }, "type"]), ["assistant", "result", "result"]);
    assert.deepStrictEqual(select(events, [{ type: "missing" }, "result"]), []);
  });

  test("finds each reviewer's saved session under the home by the ids its event log names", () => {
    const home = mkdtempSync(join(TEST_ROOT, "sessions-"));
    const first = join("sessions", "2026", "02", "03", "rollout-2026-02-03T10-00-00-t1.jsonl");
    const second = join("sessions", "2026", "02", "04", "rollout-2026-02-04T09-30-00-t2.jsonl");
    write(home, {
      [first]: '{"type":"turn_context","payload":{"model":"gpt-6.2-sol"}}\nnot json\n',
      [second]: '{"type":"turn_context"}\n{"type":"event_msg"}\n',
      [`${second}.bak`]: "{}\n",
      [join("elsewhere", "t3.jsonl")]: "{}\n",
    });
    const spawn = (ids: readonly string[]) => ({ type: "item.completed", item: { type: "collab_tool_call", tool: "spawn_agent", receiver_thread_ids: ids } });
    const events = [spawn(["t1", "t2"]), spawn(["t1"]), spawn(["../../elsewhere/t3", "t9"]), { type: "item.completed", item: { type: "collab_tool_call", tool: "wait", receiver_thread_ids: ["t4"] } }];
    const found = readReviewers(readLaunchers(SHIPPED_SUITE).get("codex-kit")!.reviewerFiles!, home, events);
    assert.deepStrictEqual(found.map(reviewer => [reviewer.id, reviewer.files.map(file => relative(home, file)), reviewer.events.length]), [
      ["t1", [first], 1],
      ["t2", [second], 2],
      ["../../elsewhere/t3", [], 0],
      ["t9", [], 0],
    ]);
  });

  const valid = SHIPPED_LAUNCHERS["claude-code-review"];
  const rejected: ReadonlyArray<{ readonly name: string; readonly entry: unknown; readonly message: RegExp }> = [
    { name: "a field the table does not define", entry: { ...valid, model: "opus" }, message: /unsupported fields: model/ },
    { name: "an unknown run class", entry: { ...valid, class: "scored" }, message: /"class" must be one of counted, plain, harvest/ },
    { name: "a prompt placeholder used twice", entry: { ...valid, args: ["{prompt}", "{prompt}"] }, message: /may hold \{prompt\} once/ },
    { name: "a missing timeout", entry: { ...valid, timeoutSeconds: undefined }, message: /positive "timeoutSeconds"/ },
    { name: "an empty version probe", entry: { ...valid, version: [] }, message: /"version" must name the arguments/ },
    { name: "a reply selector that is not a list", entry: { ...valid, reply: "result" }, message: /"reply" must be a non-empty list of steps/ },
    { name: "a selector step that matches an object", entry: { ...valid, reply: [{ type: { nested: true } }] }, message: /each step must be a key or an object of values/ },
    { name: "findings on a counted launcher", entry: { ...valid, class: "counted" }, message: /only a harvest launcher reads "findings"/ },
    { name: "an empty prompt", entry: { ...valid, prompt: "" }, message: /"prompt" must be a non-empty string/ },
    { name: "a counted launcher without a home", entry: { ...SHIPPED_LAUNCHERS["claude-kit"], home: undefined }, message: /a counted launcher needs the "home"/ },
    { name: "a counted launcher without a pin", entry: { ...SHIPPED_LAUNCHERS["claude-kit"], pin: undefined }, message: /each "pin" must be a non-empty string/ },
    { name: "a pin on a harvest launcher", entry: { ...valid, pin: "agents/reviewer.md" }, message: /only a counted launcher reads "pin", "passes", "reviewerRecord", and "reviewerFiles"/ },
    {
      name: "reviewer files on a harvest launcher",
      entry: { ...valid, reviewerFiles: SHIPPED_LAUNCHERS["claude-kit"].reviewerFiles },
      message: /only a counted launcher reads "pin", "passes", "reviewerRecord", and "reviewerFiles"/,
    },
    {
      name: "reviewer files without an id selector",
      entry: { ...SHIPPED_LAUNCHERS["claude-kit"], reviewerFiles: { path: "saved/{id}.jsonl" } },
      message: /"reviewerFiles" "ids" must be a non-empty list of steps/,
    },
    {
      name: "a reviewer file path without the id",
      entry: { ...SHIPPED_LAUNCHERS["claude-kit"], reviewerFiles: { ...SHIPPED_LAUNCHERS["claude-kit"].reviewerFiles, path: "saved/*.jsonl" } },
      message: /"path" must hold \{id\} once/,
    },
    {
      name: "a reviewer file path that leaves the home",
      entry: { ...SHIPPED_LAUNCHERS["claude-kit"], reviewerFiles: { ...SHIPPED_LAUNCHERS["claude-kit"].reviewerFiles, path: "../saved/{id}.jsonl" } },
      message: /plain path inside the tree: \.\.\/saved\/\{id\}\.jsonl/,
    },
    {
      name: "a reviewer files field the table does not define",
      entry: { ...SHIPPED_LAUNCHERS["claude-kit"], reviewerFiles: { ...SHIPPED_LAUNCHERS["claude-kit"].reviewerFiles, tier: [{ type: "reviewer" }] } },
      message: /"reviewerFiles" has unsupported fields: tier/,
    },
    { name: "a pass count that is not whole", entry: { ...SHIPPED_LAUNCHERS["claude-kit"], passes: 1.5 }, message: /positive whole "passes"/ },
    { name: "a home that leaves the home folder", entry: { ...valid, home: "../elsewhere" }, message: /plain path inside the tree: \.\.\/elsewhere/ },
    {
      name: "a reviewer record field the table does not define",
      entry: { ...SHIPPED_LAUNCHERS["claude-kit"], reviewerRecord: { tier: [{ type: "reviewer" }] } },
      message: /"reviewerRecord" has unsupported fields: tier/,
    },
  ];
  for (const { name, entry, message } of rejected) {
    test(`rejects ${name}`, () => {
      assert.throws(() => parseLaunchers({ launchers: { "fixture-launcher": entry } }, "fixture table"), message);
    });
  }
});
