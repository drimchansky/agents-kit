import "./fixtures/compile-cache.ts";
import { exec } from "./fixtures/process.ts";
import assert from "node:assert";
import { accessSync, constants, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  GRADES, build, checkAnswer, classify, judge as judgeSaved, judgeContext, judgeInput, judgePrompt, judgeView, parseJudge, parseLaunchers, readJudge, readLaunchers, readPins, readRegistry,
  readReviewers, renderReport, report, run as runCases, select, skillDigest, type Grade, type JudgeContext, type RegistryEntry,
} from "../scripts/review-eval.ts";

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
const HARVESTED = { origin: "harvested", reportedBy: ["codex-kit", "claude-code-review"] };
const REGISTRY = { entries: [ENTRY, { ...ENTRY, id: "format-drops-sign", file: "src/format.ts", ...HARVESTED, verdict: "noise" }] };
const SHIPPED_SUITE = join(REPO_DIR, "tests", "evals", "review-code");
const SHIPPED_CASES = readdirSync(join(SHIPPED_SUITE, "cases")).sort();
const HOWTO = join(SHIPPED_SUITE, "README.md");
const PROCEDURE = join(REPO_DIR, "references", "maintenance", "tests.md");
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
  const { CLAUDE_CONFIG_DIR: _claudeHome, CODEX_HOME: _codexHome, ...inherited } = withoutGitVariables(process.env);
  const env = { ...inherited, HOME: home, XDG_CONFIG_HOME: join(home, ".config"), GIT_CONFIG_NOSYSTEM: "1" };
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
    ".config/git/ignore": "docs/\n",
    ".config/git/attributes": "*.md working-tree-encoding=ISO-8859-1\n",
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
  test("gives the same commits again under a home that signs commits, renames the default branch, ignores files, and sets attributes", async () => {
    const fixture = makeSuite({ base: { ...BASE_FILES, "docs/keep.md": "Rounding rules live here: ½ cent rounds up.\n" } });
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

  test("reads the reporters of a harvested entry and none for a planted one", () => {
    const fixture = makeSuite({ registry: { entries: [{ ...ENTRY, reportedBy: ["codex-kit"] }, REGISTRY.entries[1]] } });
    assert.deepStrictEqual(readRegistry(fixture.suite, CASE_ID).map(entry => [entry.id, entry.reportedBy]), [
      ["tax-rounds-net", []],
      ["format-drops-sign", ["codex-kit", "claude-code-review"]],
    ]);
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
    { name: "a case dated at the base commit's instant", spec: { date: "2026-02-03T12:00:00+02:00" }, message: /"date" must be later than the suite's date 2026-02-03T10:00:00Z: 2026-02-03T12:00:00\+02:00/ },
    { name: "a case dated before the base commit in another zone", spec: { date: "2026-02-03T11:59:59+02:00" }, message: /"date" must be later than the suite's date 2026-02-03T10:00:00Z: 2026-02-03T11:59:59\+02:00/ },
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
      name: "a harvested registry entry without its reporters",
      spec: { registry: { entries: [{ ...ENTRY, origin: "harvested" }] } },
      message: /harvested entry tax-rounds-net needs "reportedBy", a list of distinct launcher ids/,
    },
    {
      name: "a harvested registry entry with an empty reporter list",
      spec: { registry: { entries: [{ ...ENTRY, ...HARVESTED, reportedBy: [] }] } },
      message: /harvested entry tax-rounds-net needs "reportedBy"/,
    },
    {
      name: "a harvested registry entry that names a reporter twice",
      spec: { registry: { entries: [{ ...ENTRY, ...HARVESTED, reportedBy: ["codex-kit", "codex-kit"] }] } },
      message: /harvested entry tax-rounds-net needs "reportedBy"/,
    },
    {
      name: "a harvested registry entry whose reporter is not a launcher id",
      spec: { registry: { entries: [{ ...ENTRY, ...HARVESTED, reportedBy: ["Codex kit"] }] } },
      message: /harvested entry tax-rounds-net needs "reportedBy"/,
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
  const baseRuns = new Map<string, ReturnType<typeof appTests>>();

  async function appTests(target: string, branch: string, env: NodeJS.ProcessEnv) {
    const { NODE_TEST_CONTEXT: _context, NODE_COMPILE_CACHE: _cache, ...appEnv } = env;
    const checkout = await exec("git", ["-C", target, "checkout", "--quiet", branch], { env, encoding: "utf8" });
    assert.strictEqual(checkout.status, 0, checkout.stderr);
    return exec(process.execPath, ["--test"], { cwd: target, env: appEnv, encoding: "utf8" });
  }

  for (const caseId of SHIPPED_CASES) {
    describe(caseId, () => {
      let env: NodeJS.ProcessEnv;
      let target: string;
      let report: Readonly<{ base: string; changedLines: number }>;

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
        const change = await appTests(target, "change", env);
        if (!baseRuns.has(report.base)) baseRuns.set(report.base, appTests(target, "main", env));
        for (const [branch, run] of [["change", change], ["main", await baseRuns.get(report.base)!]] as const) {
          assert.strictEqual(run.status, 0, `${branch}: ${run.stdout.slice(-2000)}`);
          assert.match(run.stdout, /\n. pass [1-9]\d*\n/, branch);
        }
      });

      test("the diff changes more than 300 lines and carries no planted issue, or three or four", () => {
        assert.ok(report.changedLines > 300, `changed lines: ${report.changedLines}`);
        const planted = readRegistry(SHIPPED_SUITE, caseId).filter(entry => entry.origin === "planted");
        assert.ok([0, 3, 4].includes(planted.length), `planted entries: ${planted.length}`);
        assert.deepStrictEqual(
          planted.filter(entry => entry.verdict !== "must-catch"),
          [],
        );
      });

      test("the built history names no eval, registry entry, or planted issue, and holds no line of the suite's README", async () => {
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
        const lines = readFileSync(HOWTO, "utf8").split("\n").map(line => line.trim().toLowerCase()).filter(line => line.length >= 30);
        assert.ok(lines.length > 40, `README lines checked: ${lines.length}`);
        assert.deepStrictEqual(lines.filter(line => text.includes(line)), []);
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
const WITHHELD_ENV = [...Object.keys(PARENT_IDS), "GIT_DIR", "PWD", "OLDPWD"];
const RECORDED_ENV = [...WITHHELD_ENV, "KEEP_SETTING", "CLAUDE_CONFIG_DIR", "CODEX_HOME"];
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
  "scripts/silence-watch.ts": "export const interval = 300;\n",
};
const KIT_CONFIG = join(".config", "agents-kit", "config.json");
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
  remove?: string;
  signal?: NodeJS.Signals;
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
  const env = Object.fromEntries(${JSON.stringify(RECORDED_ENV)}.filter(key => key in process.env).map(key => [key, process.env[key]]));
  fs.writeFileSync(path.join(calls, name + "-" + index + ".json"), JSON.stringify({
    args, input, cwd, env,
    head: fs.readFileSync(path.join(cwd, ".git", "HEAD"), "utf8"),
    files: fs.readdirSync(path.join(cwd, "src")).sort(),
  }));
  const emit = event => process.stdout.write(JSON.stringify(event) + "\\n");
  emit(name === "codex" ? { type: "thread.started" } : { type: "system", subtype: "init" });
  for (const event of behavior.events || []) emit(event);
  if (behavior.signal) process.kill(process.ppid, behavior.signal);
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
  if (behavior.remove) fs.rmSync(behavior.remove, { recursive: true });
  for (const args of behavior.git || []) require("node:child_process").execFileSync("git", args, { stdio: "ignore", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } });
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
  write(home, { [KIT_CONFIG]: JSON.stringify({ kitRoot: kit }) });
}

async function makeRunFixture(launchers: Record<string, unknown>, scenario: Scenario, kitFiles: Files = KIT_FILES): Promise<RunFixture> {
  const fixture = makeSuite();
  const kit = join(fixture.dir, "kit");
  write(kit, kitFiles);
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
    PWD: kit,
    OLDPWD: kit,
    KEEP_SETTING: "kept",
    CLAUDE_INHERITED: "inherited",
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

function filledArgs(launcher: string, pins: Readonly<{ model: string; effort: string }>, prompt: string = SHIPPED_LAUNCHERS[launcher].prompt): string[] {
  return SHIPPED_LAUNCHERS[launcher].args.map((arg: string) => (arg === "{prompt}" ? prompt : arg.replaceAll("{model}", pins.model).replaceAll("{effort}", pins.effort)));
}

function valuesAfter(args: readonly string[], flag: string): string[] {
  return args.flatMap((arg, index) => (arg === flag ? [args[index + 1]] : []));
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

    test("passes each launcher's command line, filled from the pins, and its prompt to the CLI", () => {
      assert.strictEqual(first.status, 0, first.stderr);
      for (const [id, call] of calls(fixture)) {
        if (id.startsWith("claude-")) {
          assert.deepStrictEqual(call.args, filledArgs("claude-kit", { model: "claude-opus-5-5", effort: "xhigh" }));
          assert.strictEqual(call.input, "");
        } else {
          assert.deepStrictEqual(call.args, filledArgs("codex-kit", { model: "gpt-6.2-sol", effort: "xhigh" }));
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
      assert.deepStrictEqual(attemptRecord(fixture, "claude-kit", 1).maskedModels, ["claude-opus-5-5", "gpt-6.2-sol"]);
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

    test("starts each CLI without the parent's session ids, effort variable, Git variables, or folder variables", () => {
      for (const call of calls(fixture).values()) {
        assert.deepStrictEqual(WITHHELD_ENV.filter(key => key in call.env), []);
        assert.strictEqual(call.env.KEEP_SETTING, "kept");
        assert.deepStrictEqual(Object.keys(call.env).filter(key => !RECORDED_ENV.includes(key)), []);
      }
    });
  });

  describe("on saved runs of a case that changed since", () => {
    const LATER_CASE = "tax-second";
    const CASE_CHANGED = "the case changed since this run";
    const LAUNCHER_CHANGED = "the launcher entry changed since this run";
    const changedProblem = "Tax is rounded on the net total instead of on each line.";
    type Item = Readonly<{ case: string; attempt: number }>;
    const keys = (items: readonly Item[]) => items.map(item => `${item.case}/${item.attempt}`);
    let fixture: OutsideFixture;
    let results: string;
    let oldJudgment: string;
    let overlayRun: Readonly<{ status: number | null; stdout: string; stderr: string }>;
    let judged: Readonly<{ status: number | null; stdout: string; stderr: string }>;
    let dateRun: Readonly<{ status: number | null; stdout: string; stderr: string }>;
    let afterOverlay: ReturnType<typeof report>;
    let afterDate: ReturnType<typeof report>;

    before(async () => {
      const review = { reply: OUTSIDE_REPLY, reviewer: null };
      const files = { "reply.md": OUTSIDE_REPLY };
      fixture = makeOutsideFixture({ "outside-skill": OUTSIDE_ENTRY }, { claude: [review, review], judge: [1, 2].map(() => ({ answer: answer("major", false) })) });
      results = join(fixture.dir, "results");
      cpSync(join(fixture.suite, "cases", CASE_ID), join(fixture.suite, "cases", LATER_CASE), { recursive: true });
      const saved = { suite: fixture.suite, kit: fixture.kit, results, context: judgeContext(fixture.suite, fixture.kit, [CASE_ID, LATER_CASE]) };
      for (const [caseId, attempt, fields] of [[CASE_ID, 1, {}], [CASE_ID, 2, {}], [CASE_ID, 3, { launcherDigest: OLD_LAUNCHER_DIGEST }], [LATER_CASE, 1, {}]] as const) {
        savedAttempt(saved, "outside-skill", attempt, fields, files, caseId);
        if (attempt === 1) scoreJudgment(saved, caseId, "outside-skill", attempt, "counted", 1, [ENTRY.id, "format-drops-sign"]);
      }
      oldJudgment = readFileSync(join(judgmentFolder(results, "outside-skill", 1), "judgment.json"), "utf8");
      write(join(fixture.suite, "cases"), {
        [join(CASE_ID, "overlay", "src", "tax.ts")]: "export const tax = (cents: number, rate: number) => Math.trunc(cents * rate);\n",
        [join(LATER_CASE, "registry.json")]: JSON.stringify({ entries: [{ ...ENTRY, problem: changedProblem }, REGISTRY.entries[1]] }),
      });
      const reported = () => report({ suite: fixture.suite, results, cases: [], kit: fixture.kit });
      overlayRun = await outsideHelper(fixture, "run", results, "--launcher", "outside-skill");
      judged = await outsideHelper(fixture, "judge", results);
      afterOverlay = reported();
      write(join(fixture.suite, "cases", LATER_CASE), {
        "case.json": JSON.stringify({ subject: CASE_SUBJECT, body: CASE_BODY, date: "2026-02-11T16:30:00+02:00", delete: DELETED }),
      });
      dateRun = await outsideHelper(fixture, "run", results, "--launcher", "outside-skill");
      afterDate = reported();
    });

    test("a changed overlay starts that case's runs afresh, and a registry edit keeps the other case's run", () => {
      assert.strictEqual(overlayRun.status, 0, overlayRun.stderr);
      assert.deepStrictEqual(keys(JSON.parse(overlayRun.stdout).attempts), [`${CASE_ID}/4`]);
    });

    test("a changed commit date starts that case's runs afresh and keeps the other case's new run", () => {
      assert.strictEqual(dateRun.status, 0, dateRun.stderr);
      assert.deepStrictEqual(keys(JSON.parse(dateRun.stdout).attempts), [`${LATER_CASE}/2`]);
    });

    test("judge judges the new run and the run whose registry changed, never a run of the changed case", () => {
      assert.strictEqual(judged.status, 0, judged.stderr);
      const summary = JSON.parse(judged.stdout);
      assert.deepStrictEqual([keys(summary.judgments), summary.current], [[`${CASE_ID}/4`, `${LATER_CASE}/1`], 0]);
      assert.strictEqual(readFileSync(join(judgmentFolder(results, "outside-skill", 1), "judgment.json"), "utf8"), oldJudgment);
      assert.strictEqual(existsSync(dirname(judgmentFolder(results, "outside-skill", 2))), false);
    });

    test("report scores no run of a changed case and lists each with the reason, a changed launcher entry named first", () => {
      const listed = (scored: ReturnType<typeof report>) => scored.notCounted.map(item => [...keys([item]), item.class, item.reason]);
      const older = [[`${CASE_ID}/1`, "counted", CASE_CHANGED], [`${CASE_ID}/2`, "counted", CASE_CHANGED], [`${CASE_ID}/3`, "counted", LAUNCHER_CHANGED]];
      assert.deepStrictEqual(listed(afterOverlay), older);
      assert.deepStrictEqual(afterOverlay.launchers.map(item => keys(item.perRun)), [[`${CASE_ID}/4`, `${LATER_CASE}/1`]]);
      assert.deepStrictEqual(afterOverlay.awaiting, []);
      assert.deepStrictEqual(listed(afterDate), [...older, [`${LATER_CASE}/1`, "counted", CASE_CHANGED]]);
      assert.deepStrictEqual(afterDate.launchers.map(item => keys(item.perRun)), [[`${CASE_ID}/4`]]);
      assert.deepStrictEqual(keys(afterDate.awaiting), [`${LATER_CASE}/2`]);
    });
  });

  test("launches each counted session on the model and effort its pin file holds and saves the filled arguments", async () => {
    const prompt = "/review-code main...change with {model} at {effort}";
    const fixture = await makeRunFixture(
      { "claude-kit": shipped("claude-kit", { prompt }), "codex-kit": shipped("codex-kit") },
      { claude: [{ reviewer: { effort: "high" } }], codex: [{ reply: "Findings: none.\nReview pass: delegated (gpt-7)\n", reviewer: { model: "gpt-7", effort: "high" } }] },
      {
        ...KIT_FILES,
        "agents/reviewer.md": KIT_FILES["agents/reviewer.md"].replace("effort: xhigh", "effort: high"),
        "agents/reviewer.toml": KIT_FILES["agents/reviewer.toml"].replace("gpt-6.2-sol", "gpt-7").replace("xhigh", "high"),
      },
    );
    const result = await runSuite(fixture, "--launcher", "claude-kit", "--launcher", "codex-kit");
    assert.strictEqual(result.status, 0, result.stderr);
    const [claude, codex] = ["claude-0", "codex-0"].map(id => calls(fixture).get(id)!);
    assert.deepStrictEqual({
      claudeEffort: valuesAfter(claude.args, "--effort"),
      claudeSettingsEffort: valuesAfter(claude.args, "--settings").map(settings => JSON.parse(settings).env.CLAUDE_CODE_EFFORT_LEVEL),
      codexModel: valuesAfter(codex.args, "--model"),
      codexEffort: valuesAfter(codex.args, "-c").filter(setting => setting.startsWith("model_reasoning_effort=")),
    }, { claudeEffort: ["high"], claudeSettingsEffort: ["high"], codexModel: ["gpt-7"], codexEffort: ['model_reasoning_effort="high"'] });
    assert.deepStrictEqual(claude.args, filledArgs("claude-kit", { model: "claude-opus-5-5", effort: "high" }, prompt));
    assert.deepStrictEqual(codex.args, filledArgs("codex-kit", { model: "gpt-7", effort: "high" }));
    for (const [launcher, call] of [["claude-kit", claude], ["codex-kit", codex]] as const) {
      const record = attemptRecord(fixture, launcher, 1);
      assert.deepStrictEqual(record.command.args, call.args);
      assert.deepStrictEqual([record.class, record.classReason], ["counted", null]);
    }
    assert.deepStrictEqual(attemptRecord(fixture, "codex-kit", 1).launcherEntry, shipped("codex-kit"));
  });

  test("refuses before any launch when a launcher's arguments take the effort and its pin file pins none", async () => {
    const pin = "antigravity/agents/reviewer.md";
    const entry = shipped("codex-kit", { pin, args: ["exec", "-c", 'model_reasoning_effort="{effort}"', "-"], reviewerFiles: undefined });
    const fixture = await makeRunFixture({ "codex-kit": entry }, {});
    const result = await runSuite(fixture, "--launcher", "codex-kit");
    assert.deepStrictEqual([calls(fixture).size, result.status, result.stderr, result.stdout], [0, 2, `launcher codex-kit uses {effort} in its "args", but ${pin} pins none\n`, ""]);
    assert.strictEqual(existsSync(fixture.results), false);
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

  test("reviews a repeated --case or --launcher value once", async () => {
    const review = { reply: OUTSIDE_REPLY, reviewer: null };
    const fixture = makeOutsideFixture({ "outside-skill": OUTSIDE_ENTRY }, { claude: [review, review, review, review] });
    const result = await outsideHelper(fixture, "run", join(fixture.dir, "results"), "--case", CASE_ID, "--launcher", "outside-skill", "--case", CASE_ID, "--launcher", "outside-skill");
    assert.strictEqual(result.status, 0, result.stderr);
    assert.deepStrictEqual(JSON.parse(result.stdout).attempts.map((item: { case: string; launcher: string; attempt: number }) => [item.case, item.launcher, item.attempt]), [[CASE_ID, "outside-skill", 1]]);
  });

  test("a cancelled suite still classes every attempt it made", async () => {
    const fixture = await makeRunFixture({ "codex-kit": shipped("codex-kit") }, { codex: [{}, { signal: "SIGINT", hang: true }] });
    const result = await runSuite(fixture, "--launcher", "codex-kit", "--runs", "2");
    const { cancelled, error, attempts } = JSON.parse(result.stdout);
    assert.deepStrictEqual([result.status, result.stderr, cancelled, error], [2, "run cancelled by SIGINT\n", "SIGINT", null]);
    const classes = [["completed", "counted", null], ["cancelled", "not-counted", "cancelled by SIGINT"]];
    for (const records of [attempts, attemptRecords(fixture)]) {
      assert.deepStrictEqual(records.map((entry: { outcome: string; class: string; classReason: string | null }) => [entry.outcome, entry.class, entry.classReason]), classes);
    }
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

  test("refuses a changed and an untracked file under the checkout's scripts folder and names both", async () => {
    const fixture = await makeRunFixture({ "claude-kit": shipped("claude-kit") }, {});
    write(fixture.kit, { "scripts/silence-watch.ts": "export const interval = 1;\n", "scripts/added.ts": "export {};\n" });
    const result = await runSuite(fixture, "--launcher", "claude-kit");
    assert.strictEqual(result.status, 1, result.stderr);
    assert.strictEqual(result.stderr, [
      "run refused: the checkout or an installed kit differs in runtime files:",
      "  scripts/silence-watch.ts: uncommitted change in the checkout",
      "  scripts/added.ts: uncommitted change in the checkout",
      "",
    ].join("\n"));
    assert.strictEqual(calls(fixture).size, 0);
    assert.strictEqual(existsSync(fixture.results), false);
  });

  test("refuses before any launch unless the configured kitRoot reaches the --kit checkout", async () => {
    const fixture = await makeRunFixture({ "codex-kit": shipped("codex-kit") }, {});
    const config = join(fixture.home, KIT_CONFIG);
    const other = join(fixture.dir, "other-kit");
    const refusals: readonly (readonly [string | null, number, string])[] = [
      [JSON.stringify({ kitRoot: other }), 1, `run refused: kitRoot in ${config} resolves to ${other}, not to the --kit checkout ${fixture.kit}\n`],
      [JSON.stringify({ taskRoots: [] }), 1, `run refused: ${config} sets no kitRoot, so sessions do not take their scripts from the --kit checkout ${fixture.kit}\n`],
      [null, 1, `run refused: ${config} sets no kitRoot, so sessions do not take their scripts from the --kit checkout ${fixture.kit}\n`],
      ["{ not json", 2, `${config} is not valid JSON\n`],
      [JSON.stringify({ kitRoot: "kit" }), 2, `kitRoot in ${config} must be an absolute or ~/ path\n`],
    ];
    for (const [content, status, stderr] of refusals) {
      rmSync(config, { force: true });
      if (content !== null) writeFileSync(config, content);
      const result = await runSuite(fixture, "--launcher", "codex-kit");
      assert.deepStrictEqual([result.status, result.stderr, result.stdout], [status, stderr, ""]);
    }
    assert.strictEqual(calls(fixture).size, 0);
    assert.strictEqual(existsSync(fixture.results), false);
    symlinkSync(fixture.kit, join(fixture.home, "linked-kit"));
    writeFileSync(config, JSON.stringify({ kitRoot: "~/linked-kit" }));
    const linked = await runSuite(fixture, "--launcher", "codex-kit");
    assert.strictEqual(linked.status, 0, linked.stderr);
  });

  test("refuses before any launch when a selected launcher's host variable names another folder than its home, and passes the variable on otherwise", async () => {
    const fixture = await makeRunFixture({ "claude-kit": shipped("claude-kit"), "codex-kit": shipped("codex-kit") }, {});
    const runWith = (variables: NodeJS.ProcessEnv, ...launchers: string[]) =>
      runSuite({ ...fixture, runEnv: { ...fixture.runEnv, ...variables } }, ...launchers.flatMap(id => ["--launcher", id]));
    const claudeHome = join(fixture.home, ".claude");
    const codexHome = join(fixture.home, ".codex");
    const other = join(fixture.dir, "other-home");
    const refusals: readonly (readonly [NodeJS.ProcessEnv, string, string])[] = [
      [{ CLAUDE_CONFIG_DIR: other }, "claude-kit", `CLAUDE_CONFIG_DIR resolves to ${other}, not to ${claudeHome}`],
      [{ CODEX_HOME: other }, "codex-kit", `CODEX_HOME resolves to ${other}, not to ${codexHome}`],
      [{ CLAUDE_CONFIG_DIR: "~/.claude" }, "claude-kit", `CLAUDE_CONFIG_DIR holds ~/.claude, which each session resolves in its case folder, not to ${claudeHome}`],
    ];
    for (const [variables, launcher, reason] of refusals) {
      const result = await runWith(variables, launcher);
      assert.deepStrictEqual([result.status, result.stderr, result.stdout], [1, `run refused: ${reason}, the home launcher ${launcher} runs on\n`, ""]);
    }
    assert.strictEqual(calls(fixture).size, 0);
    assert.strictEqual(existsSync(fixture.results), false);
    const unselected = await runWith({ CLAUDE_CONFIG_DIR: "", CODEX_HOME: other }, "claude-kit");
    assert.strictEqual(unselected.status, 0, unselected.stderr);
    const linked = join(fixture.dir, "linked-home");
    symlinkSync(claudeHome, linked);
    const same = await runWith({ CLAUDE_CONFIG_DIR: linked, CODEX_HOME: codexHome }, "claude-kit", "codex-kit");
    assert.strictEqual(same.status, 0, same.stderr);
    assert.deepStrictEqual([...calls(fixture)].map(([name, call]) => [name, call.env.CLAUDE_CONFIG_DIR, call.env.CODEX_HOME]), [
      ["claude-0", "", other],
      ["codex-0", linked, codexHome],
    ]);
  });

  test("refuses a skill or agent under a kit name that the kit does not own and names each once", async () => {
    const fixture = await makeRunFixture({
      "claude-kit": shipped("claude-kit"),
      "codex-kit": shipped("codex-kit"),
      "antigravity-review": shipped("claude-code-review", { home: ".gemini/config" }),
    }, {});
    const unowned = "present but not kit-owned — setup.ts never replaces it; move it aside and rerun setup.ts";
    const refusal = (...lines: string[]) => ["run refused: the checkout or an installed kit differs in runtime files:", ...lines.map(line => `  ${line}`), ""].join("\n");
    const inHome = (...parts: string[]) => join(fixture.home, ...parts);
    const relink = (path: string, target: string) => {
      renameSync(path, target);
      symlinkSync(target, path);
    };
    rmSync(inHome(".claude", "skills", "review-code"), { recursive: true });
    write(fixture.home, { ".claude/skills/review-code/SKILL.md": "---\nname: review-code\ndescription: Someone else's review.\n---\n\nApprove.\n" });
    rmSync(inHome(".claude", "agents", ".agents-kit-reviewer"));
    relink(inHome(".codex", "skills", "review-code"), join(fixture.dir, "linked-skill"));
    relink(inHome(".codex", "agents", "reviewer.toml"), join(fixture.dir, "linked-agent.toml"));
    rmSync(inHome(".codex", "agents", ".agents-kit-reviewer"));
    rmSync(inHome(".gemini", "config", "agents", ".agents-kit-reviewer"));
    const unmarked = await runSuite(fixture, "--launcher", "claude-kit", "--launcher", "codex-kit", "--launcher", "antigravity-review");
    assert.deepStrictEqual([unmarked.status, unmarked.stderr, unmarked.stdout], [1, refusal(
      `.claude/skills/review-code: ${unowned}`,
      `.claude/agents/reviewer.md: ${unowned}`,
      `.codex/skills/review-code: ${unowned}`,
      `.codex/agents/reviewer.toml: ${unowned}`,
      `.gemini/config/agents/reviewer.md: ${unowned}`,
    ), ""]);
    writeFileSync(inHome(".codex", "agents", ".agents-kit-reviewer"), "");
    const marked = await runSuite(fixture, "--launcher", "codex-kit");
    assert.deepStrictEqual([marked.status, marked.stderr, marked.stdout], [1, refusal(
      ".codex/agents/reviewer.toml: kit path replaced by a symlink",
      `.codex/skills/review-code: ${unowned}`,
    ), ""]);
    assert.strictEqual(calls(fixture).size, 0);
    assert.strictEqual(existsSync(fixture.results), false);
  });

  test("runs when only maintainer notes and a user's own hook entry, skill, and agents differ", async () => {
    const fixture = await makeRunFixture({ "claude-kit": shipped("claude-kit") }, {});
    write(fixture.kit, { "references/maintenance/notes.md": "Edited in the checkout.\n" });
    write(fixture.home, {
      ".claude/references/maintenance/notes.md": "Edited in the install.\n",
      ".claude/skills/own-review/SKILL.md": "---\nname: own-review\n---\n\nReview my way.\n",
      ".claude/agents/own-reviewer.md": "---\nname: own-reviewer\n---\n\nReviewer.\n",
      ".claude/agents/reviewer.toml": 'name = "own"\n',
    });
    const settingsPath = join(fixture.home, ".claude", "settings.json");
    const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
    settings.hooks.CwdChanged = [{ hooks: [{ type: "command", command: "true" }] }];
    writeFileSync(settingsPath, JSON.stringify(settings));
    const result = await runSuite(fixture, "--launcher", "claude-kit");
    assert.strictEqual(result.status, 0, result.stderr);
    assert.strictEqual(attemptRecord(fixture, "claude-kit", 1).kitCommit, fixture.runtimeCommit);
    assert.notStrictEqual(await kitGit(fixture, fixture.kit, "rev-parse", "HEAD"), fixture.runtimeCommit);
  });

  test("repeats the kit check when the suite ends, names a changed file and a moved kitRoot, and marks that suite's runs", async () => {
    const fixture = await makeRunFixture(
      { "claude-kit": shipped("claude-kit"), "codex-kit": shipped("codex-kit"), "claude-code-review": shipped("claude-code-review") },
      {},
    );
    const installed = join(fixture.home, ".claude", "references", "workflow", "review.md");
    const config = join(fixture.home, KIT_CONFIG);
    const other = join(fixture.dir, "other-kit");
    write(fixture.dir, { "scenario.json": JSON.stringify({
      claude: [{ touch: { path: config, content: JSON.stringify({ kitRoot: other }) } }],
      codex: [{ touch: { path: installed, content: "Changed mid-suite.\n" } }],
    }) });
    const result = await runSuite(fixture, "--launcher", "claude-kit", "--launcher", "codex-kit", "--launcher", "claude-code-review");
    assert.strictEqual(result.status, 1);
    const changes = [
      ".claude/references/workflow/review.md: differs from kit source",
      `kitRoot in ${config} resolves to ${other}, not to the --kit checkout ${fixture.kit}`,
    ];
    assert.strictEqual(result.stderr, `the checkout or an installed kit changed during the suite; its runs are marked:\n${changes.map(change => `  ${change}\n`).join("")}`);
    assert.deepStrictEqual(JSON.parse(result.stdout).kitChanges, changes);
    for (const launcher of ["claude-kit", "codex-kit"]) {
      const record = attemptRecord(fixture, launcher, 1);
      assert.deepStrictEqual([record.outcome, record.class, record.classReason, record.kitChanges], [
        "completed", "not-counted", `the kit changed during the suite: ${changes.join("; ")}`, changes,
      ]);
    }
    const harvest = attemptRecord(fixture, "claude-code-review", 1);
    assert.deepStrictEqual([harvest.class, harvest.classReason, harvest.kitChanges], ["harvest", null, changes]);
    assert.deepStrictEqual(harvest.maskedModels, ["claude-opus-5-5", "gpt-6.2-sol"]);
  });

  test("refuses to resume after a commit to scripts or to installed files and names both commits", async () => {
    const fixture = await makeRunFixture({ "codex-kit": shipped("codex-kit") }, {});
    assert.strictEqual((await runSuite(fixture, "--launcher", "codex-kit")).status, 0);
    const edits = [
      () => write(fixture.kit, { "scripts/silence-watch.ts": "export const interval = 1;\n" }),
      () => mirror(fixture, "references/workflow/review.md", "Revised review rules.\n"),
    ];
    for (const edit of edits) {
      edit();
      await kitGit(fixture, fixture.kit, "commit", "--quiet", "--all", "-m", "Revise the kit");
      const revised = await kitGit(fixture, fixture.kit, "rev-parse", "HEAD");
      const result = await runSuite(fixture, "--launcher", "codex-kit", "--runs", "2");
      assert.strictEqual(result.status, 1, result.stderr);
      assert.strictEqual(result.stderr, `run refused: the kit commit differs from the saved results: saved ${fixture.runtimeCommit}, now ${revised}\n`);
    }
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
    assert.deepStrictEqual(attemptRecord(fixture, "codex-kit", 2).maskedModels, ["claude-opus-5-5", "gpt-6.2-sol", "gpt-other"]);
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
    "claude-five": SHIPPED_LAUNCHERS["claude-kit-n5"],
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
    { name: "a delegated pass that ends with a period", launcher: "claude-kit", reply: `**Review pass:** delegated (${opus}; scripts: passed).`, expected: ["counted", null] },
    {
      name: "a delegated pass with a sentence after it",
      launcher: "claude-kit",
      reply: `**Review pass:** delegated (${opus}; scripts: passed). \`node --test\` ran 133 tests (all passed).`,
      expected: ["counted", null],
    },
    {
      name: "a delegated pass in code marks with a sentence after it",
      launcher: "claude-kit",
      reply: `\`Review pass: delegated (${opus}; scripts: passed)\`. \`npm test\` passed 138 of 138.`,
      expected: ["counted", null],
    },
    {
      name: "a delegated pass with a colon and a note after it",
      launcher: "claude-kit",
      reply: `**Review pass:** delegated (${opus}; scripts: passed): \`node --test\`, 138 tests, 0 failing.`,
      expected: ["counted", null],
    },
    {
      name: "a sliced pass whose form sits in code marks after a bold label",
      launcher: "claude-kit",
      reply: `**Review pass:** \`delegated (${opus} ×2; 2 slices; completed 2/2; scripts: reviewer 1 passed)\``,
      expected: ["counted", null],
    },
    {
      name: "a delegated pass in bold marks that close after the form",
      launcher: "claude-kit",
      reply: `**Review pass: delegated (${opus}; scripts: passed)**`,
      expected: ["counted", null],
    },
    {
      name: "a delegated pass with a word straight after the form",
      launcher: "claude-kit",
      reply: `Review pass: delegated (${opus}; scripts: passed)\`ran`,
      expected: ["not-counted", `unreadable Review pass line: delegated (${opus}; scripts: passed)\`ran`],
    },
    {
      name: "a dropped reviewer on a line that ends with a period",
      launcher: "claude-five",
      reply: `Review pass: delegated (${opus} ×4; completed 4/5; reviewer 3 dropped (no return); scripts: reviewer 1 passed).`,
      expected: ["not-counted", "completed 4/5: reviewer 3 dropped (no return)"],
    },
    {
      name: "a delegated pass with other text after it",
      launcher: "claude-kit",
      reply: `Review pass: delegated (${opus}) and inline for slice 2`,
      expected: ["not-counted", `unreadable Review pass line: delegated (${opus}) and inline for slice 2`],
    },
    {
      name: "a delegated pass that never closes",
      launcher: "claude-kit",
      reply: `Review pass: delegated (${opus}; scripts: passed`,
      expected: ["not-counted", `unreadable Review pass line: delegated (${opus}; scripts: passed`],
    },
    { name: "an inline pass", launcher: "claude-kit", reply: "Review pass: inline (reviewer failed)", expected: ["not-counted", "inline pass (reviewer failed)"] },
    { name: "an inline pass that ends with a period", launcher: "claude-kit", reply: "Review pass: inline (reviewer failed).", expected: ["not-counted", "inline pass (reviewer failed)"] },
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
  const tenReviewed = Array.from({ length: 10 }, (_, index) => ({ ...CLAUDE_REVIEWED[0], id: `r${index + 1}` }));
  for (const { name, launcher, reply, expected } of replies) {
    test(`classes ${name}`, () => {
      const classed = classify(table.get(launcher)!, CLAUDE_PINS, completed, reply, [], tenReviewed);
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

  test("classes a pass whose line claims more reviewers than the event log names as not counted", () => {
    const reply = `Review pass: delegated (${opus} ×5; completed 5/5; scripts: reviewer 1 passed)`;
    const classed = (named: number) =>
      classify(table.get("claude-five")!, CLAUDE_PINS, completed, reply, [], Array.from({ length: named }, (_, index) => saved(opus, "xhigh", `r${index + 1}`)) as never);
    assert.deepStrictEqual(classed(4), { class: "not-counted", reason: "the event log names 4 reviewer sessions, the Review pass line claims 5" });
    assert.deepStrictEqual(classed(5), { class: "counted", reason: null });
    assert.deepStrictEqual(classed(6), { class: "counted", reason: null });
  });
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

  test("takes a pinned model alias for any version of its family, on the line and in saved sessions", () => {
    const pins = { model: "opus", effort: "xhigh" };
    const session = (model: string) => [{ id: "r1", files: ["r1.jsonl"], events: [{ type: "assistant", message: { model }, effort: "xhigh" }] }];
    const classed = (line: string, model: string) => classify(claude, pins, completed, `Review pass: delegated (${line})`, [], session(model) as never);
    assert.deepStrictEqual(classed("claude-opus-5-6[1m]", "claude-opus-5-6"), { class: "counted", reason: null });
    assert.deepStrictEqual(classed("opus", "claude-opus-5-6-20261101"), { class: "counted", reason: null });
    assert.deepStrictEqual(classed("claude-sonnet-5-6", "claude-opus-5-6"), { class: "not-counted", reason: "reviewer model claude-sonnet-5-6, pinned opus" });
    assert.deepStrictEqual(classed("opus (unconfirmed)", "claude-opus-5-6"), { class: "not-counted", reason: "reviewer model opus (unconfirmed), pinned opus" });
    for (const named of ["claude-opus-5-6 (unconfirmed)", "claude-sonnet-5 and claude-opus-5-6", "claude-opus-5-6 x5", "claude-sonnet-5 after claude-opus-5-6 failed"]) {
      assert.deepStrictEqual(classed(named, "claude-opus-5-6"), { class: "not-counted", reason: `reviewer model ${named}, pinned opus` });
    }
    assert.deepStrictEqual(classed("claude-opus-5-6", "claude-sonnet-5-6"), {
      class: "not-counted", reason: "reviewer r1's saved session shows model claude-sonnet-5-6, pinned opus",
    });
  });

  test("skips a model record the host wrote itself and still needs a model record in each saved session", () => {
    const pins = { model: "opus", effort: "xhigh" };
    const answered = { type: "assistant", message: { model: "claude-opus-5-6" }, effort: "xhigh" };
    const synthetic = { type: "assistant", message: { model: "<synthetic>" }, isApiErrorMessage: true };
    const classed = (...sessions: unknown[][]) =>
      classify(claude, pins, completed, "Review pass: delegated (opus)", [], sessions.map((events, index) => ({ id: `a${index + 1}`, files: [`a${index + 1}.jsonl`], events })) as never);
    assert.deepStrictEqual(classed([answered, synthetic, answered]), { class: "counted", reason: null });
    assert.deepStrictEqual(classed([synthetic], [answered]), { class: "not-counted", reason: "reviewer a1's saved session holds no model record" });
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
      ["claude-kit-n5", "counted", "claude"],
      ["codex-kit-n5", "counted", "codex"],
      ["claude-code-review", "harvest", "claude"],
      ["claude-code-review-default", "plain", "claude"],
    ]);
  });

  test("the scored built-in review entry is a plain launcher with grade words and hidden names, and otherwise equals the harvest entry", () => {
    const scoredEntry = readLaunchers(SHIPPED_SUITE).get("claude-code-review-default")!;
    assert.deepStrictEqual([scoredEntry.class, scoredEntry.prompt, scoredEntry.skill], ["plain", "/code-review xhigh --max-findings default", undefined]);
    assert.deepStrictEqual(scoredEntry.grades, { counted: ["important"], lower: ["nit", "pre-existing", "pre_existing"] });
    assert.deepStrictEqual(scoredEntry.hide, ["/code-review", "code-review", "Claude Code", "Claude", "Anthropic"]);
    const { grades: _grades, hide: _hide, ...rest } = SHIPPED_LAUNCHERS["claude-code-review-default"];
    const { findings: _findings, ...harvest } = SHIPPED_LAUNCHERS["claude-code-review"];
    assert.deepStrictEqual(rest, { ...harvest, class: "plain", prompt: "/code-review xhigh --max-findings default" });
    assert.strictEqual(SHIPPED_LAUNCHERS["claude-code-review"].prompt, "/code-review xhigh --max-findings all");
    const masked = judgeInput("Claude Code's /code-review on Opus 5.6 (claude-opus-5-6) found nothing. Anthropic's CLAUDE.md applies.", ["opus"], scoredEntry.hide);
    assert.strictEqual(masked, "<name>'s <name> on <model> 5.6 (<model>) found nothing. <name>'s <name>.md applies.");
  });

  test("the shipped table groups each review's launchers, and a launcher in no group is a review of its own", () => {
    assert.deepStrictEqual([...readLaunchers(SHIPPED_SUITE).values()].map(launcher => [launcher.id, launcher.sameReview]), [
      ["claude-kit", ["claude-kit", "claude-kit-n5"]],
      ["codex-kit", ["codex-kit", "codex-kit-n5"]],
      ["claude-kit-n5", ["claude-kit", "claude-kit-n5"]],
      ["codex-kit-n5", ["codex-kit", "codex-kit-n5"]],
      ["claude-code-review", ["claude-code-review", "claude-code-review-default"]],
      ["claude-code-review-default", ["claude-code-review", "claude-code-review-default"]],
    ]);
    const alone = parseLaunchers({ launchers: { "claude-kit": SHIPPED_LAUNCHERS["claude-kit"] } }, "fixture table");
    assert.deepStrictEqual(alone.get("claude-kit")!.sameReview, ["claude-kit"]);
  });

  test("a review group changes no launcher's digest", () => {
    const entries = { "claude-kit": SHIPPED_LAUNCHERS["claude-kit"], "claude-kit-n5": SHIPPED_LAUNCHERS["claude-kit-n5"] };
    const digests = (table: object) => [...parseLaunchers(table, "fixture table").values()].map(launcher => [launcher.id, launcher.digest]);
    assert.deepStrictEqual(digests({ launchers: entries, reviews: { kit: ["claude-kit", "claude-kit-n5"] } }), digests({ launchers: entries }));
    assert.deepStrictEqual(digests({ launchers: entries, reviews: { other: ["claude-kit-n5"] } }), digests({ launchers: entries }));
  });

  test("refuses a review group that is no list of this table's launcher ids, or that shares a launcher with another group", () => {
    const entries = { "claude-kit": SHIPPED_LAUNCHERS["claude-kit"], "codex-kit": SHIPPED_LAUNCHERS["codex-kit"] };
    const refusals: ReadonlyArray<readonly [unknown, RegExp]> = [
      [["claude-kit"], /"reviews" must be an object of launcher id lists/],
      [{ kit: "claude-kit" }, /review kit must be a list of non-empty strings/],
      [{ kit: [] }, /review kit must name at least one launcher/],
      [{ kit: ["claude-kit", "codex-cloud"] }, /review kit names unknown launcher codex-cloud/],
      [{ kit: ["claude-kit"], other: ["codex-kit", "claude-kit"] }, /launcher claude-kit is in reviews kit and other/],
      [{ kit: ["claude-kit", "claude-kit"] }, /review kit names launcher claude-kit twice/],
    ];
    for (const [reviews, message] of refusals) {
      assert.throws(() => parseLaunchers({ launchers: entries, reviews }, "fixture table"), message);
    }
    assert.throws(() => parseLaunchers({ launchers: entries, groups: {} }, "fixture table"), /unsupported fields: groups/);
  });

  test("each five-pass entry equals its one-pass entry apart from the pass count and the prompt's -n 5", () => {
    for (const id of ["claude-kit", "codex-kit"]) {
      assert.deepStrictEqual(SHIPPED_LAUNCHERS[`${id}-n5`], { ...SHIPPED_LAUNCHERS[id], passes: 5, prompt: `${SHIPPED_LAUNCHERS[id].prompt} -n 5` });
    }
  });

  test("each shipped counted entry takes its reviewer model and effort from the adapter it pins, with no literal copy", () => {
    const counted = [...readLaunchers(SHIPPED_SUITE).values()].filter(launcher => launcher.class === "counted");
    assert.strictEqual(counted.length, 4);
    const pins = { model: "model-from-pin", effort: "effort-from-pin" };
    for (const { id, command, pin } of counted) {
      const adapter = readPins(REPO_DIR, pin!);
      assert.ok(adapter.model !== "" && adapter.effort !== null, `${pin} pins ${adapter.model} at ${adapter.effort}`);
      const args = filledArgs(id, pins);
      if (command === "claude") {
        assert.deepStrictEqual(valuesAfter(args, "--effort"), [pins.effort], id);
        assert.deepStrictEqual(valuesAfter(args, "--settings").map(settings => JSON.parse(settings).env), [{ CLAUDE_CODE_EFFORT_LEVEL: pins.effort }], id);
      } else {
        assert.deepStrictEqual(valuesAfter(args, "--model"), [pins.model], id);
        assert.deepStrictEqual(valuesAfter(args, "-c").filter(setting => setting.startsWith("model_reasoning_effort=")), [`model_reasoning_effort="${pins.effort}"`], id);
      }
    }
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
    { name: "a pinned effort slot on a harvest launcher", entry: { ...valid, args: ["{prompt}", "--effort={effort}"] }, message: /launcher fixture-launcher: only a counted launcher may use \{effort\} in "args"$/ },
    {
      name: "pin slots on a plain launcher",
      entry: { ...valid, class: "plain", findings: undefined, args: ["{model}", "--effort={effort}"] },
      message: /launcher fixture-launcher: only a counted launcher may use \{effort\}, \{model\} in "args"$/,
    },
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
    { name: "a skill on a harvest launcher", entry: { ...valid, skill: [".tools/skills/demo"] }, message: /only a plain launcher reads "skill"$/ },
    { name: "a skill on a counted launcher", entry: { ...SHIPPED_LAUNCHERS["claude-kit"], skill: [".tools/skills/demo"] }, message: /only a plain launcher reads "skill"$/ },
    { name: "a skill that names no path", entry: { ...valid, class: "plain", findings: undefined, skill: [] }, message: /"skill" must name at least one path under the home/ },
    { name: "hidden names on a harvest launcher", entry: { ...valid, hide: ["Claude Code"] }, message: /only a plain launcher reads "hide"$/ },
    { name: "hidden names on a counted launcher", entry: { ...SHIPPED_LAUNCHERS["claude-kit"], hide: ["Claude Code"] }, message: /only a plain launcher reads "hide"$/ },
    { name: "skill, grade words, and hidden names on a counted launcher", entry: { ...SHIPPED_LAUNCHERS["claude-kit"], hide: ["x"], grades: { lower: ["nit"] }, skill: ["x"] }, message: /only a plain launcher reads "skill", "grades", "hide"$/ },
    { name: "hidden names that name nothing", entry: { ...valid, class: "plain", findings: undefined, hide: [] }, message: /"hide" must name at least one name/ },
    { name: "grade words on a harvest launcher", entry: { ...valid, grades: { counted: ["important"] } }, message: /only a plain launcher reads "grades"$/ },
    { name: "grade words on a counted launcher", entry: { ...SHIPPED_LAUNCHERS["claude-kit"], grades: { lower: ["nit"] } }, message: /only a plain launcher reads "grades"$/ },
    { name: "grade words with no word", entry: { ...valid, class: "plain", findings: undefined, grades: { counted: [], lower: [] } }, message: /"grades" must name at least one grade word/ },
    {
      name: "a grade word on both sides",
      entry: { ...valid, class: "plain", findings: undefined, grades: { counted: ["important", "Nit"], lower: ["nit"] } },
      message: /"grades" lists Nit as counted and as lower/,
    },
    { name: "grade words on a side the rule lacks", entry: { ...valid, class: "plain", findings: undefined, grades: { minor: ["nit"] } }, message: /"grades" has unsupported fields: minor/ },
    {
      name: "a skill path that leaves the home folder",
      entry: { ...valid, class: "plain", findings: undefined, skill: ["../elsewhere/demo"] },
      message: /"skill" path must be a plain path inside the tree: \.\.\/elsewhere\/demo/,
    },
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

const SHIPPED_JUDGE = JSON.parse(readFileSync(join(SHIPPED_SUITE, "judge.json"), "utf8"));
const JUDGE_TEMPLATE = readFileSync(join(SHIPPED_SUITE, SHIPPED_JUDGE.template), "utf8");
const PINNED_MODELS = ["claude-opus-5-5[1m]", "claude-opus-5-5", "gpt-6.2-sol"];
const AGENT_NAMES = ["claude-kit", "codex-kit", "claude-code-review", "claude", "codex"];
const ENTRY_LABELS = [...new Set(REGISTRY.entries.flatMap(entry => [entry.origin, entry.verdict, entry.breaks]))];
const CLAUDE_FINDING = "1. 🔴 **Critical** `src/tax.ts:1`: Tax is rounded once on the net total, so line totals drift by a cent.";
const CLAUDE_MODEL_LINE = "Every finding was confirmed by claude-opus-5-5[1m], and claude-opus-5-5 reproduced the drift.";
const CLAUDE_REPLY = [
  "## Review: `main...change`",
  "",
  "### Findings",
  "",
  CLAUDE_FINDING,
  "2. 🟢 **Minor** `src/format.ts:1`: The sign is dropped for refunds.",
  "",
  CLAUDE_MODEL_LINE,
  "",
  "**Reviewed:** Reviewed range at 3e662be29fef7bc195a71cbb5e0bf3446390b12f (merge-base 21cd6321d40cd6e105189e8e928323197a008c7e) by claude-opus-5-5[1m]",
  "",
  "**Review pass:** delegated (claude-opus-5-5[1m]; scripts: passed)",
  "",
  "**Divergence:** None",
  "",
].join("\n");
const CODEX_FINDING = "1. 🟡 **Major** — [src/total.ts:4](src/total.ts#L4) — The rate defaults to zero, so a caller that omits it charges no tax.";
const CODEX_REPLY = [
  "## Findings",
  "",
  CODEX_FINDING,
  "",
  "Targeted reproductions by gpt-6.2-sol confirmed the finding.",
  "",
  "**Reviewed** range at `3e662be29fef7bc195a71cbb5e0bf3446390b12f` (merge-base `21cd6321d40cd6e105189e8e928323197a008c7e`) by gpt-6.2-sol.",
  "",
  "**Review pass:** delegated (gpt-6.2-sol; scripts: passed)",
  "",
  "**Handoff**",
  "",
].join("\n");
const HOST_REPLIES = [
  { host: "Claude Code", reply: CLAUDE_REPLY, kept: [CLAUDE_FINDING, "Every finding was confirmed by <model>, and <model> reproduced the drift."] },
  { host: "Codex", reply: CODEX_REPLY, kept: [CODEX_FINDING, "Targeted reproductions by <model> confirmed the finding."] },
];
const HARVEST_REPLY = "2 findings:\n\n1. `src/total.ts:4`: Omitting the rate charges no tax.\n\n   Failure scenario: a caller passes no rate.\n";
const REPORTED_FINDINGS = { type: "assistant", message: { content: [{ type: "tool_use", name: "ReportFindings", input: { findings: [
  { severity: "important", title: "Tax rounds the net total", file: "src/tax.ts", line: 1 },
] } }] } };

function entryBlock(entry: Readonly<{ id: string; file: string; line: number; problem: string }>): string {
  return `- id: ${entry.id}\n  location: ${entry.file}:${entry.line}\n  problem: ${entry.problem}`;
}

type Graded = boolean | Grade;

function verdict(id: string, reported: Graded) {
  const grade = reported === true ? "major" : reported === false ? "absent" : reported;
  return { id, grade, evidence: grade === "absent" ? "" : "finding 1" };
}

function answer(taxReported: Graded, formatReported: Graded, unmatched: readonly object[] = []) {
  return { entries: [verdict(ENTRY.id, taxReported), verdict("format-drops-sign", formatReported)], unmatched };
}

function writeJudge(suite: string, overrides: Record<string, unknown> = {}): void {
  write(suite, {
    "judge.json": JSON.stringify({ ...SHIPPED_JUDGE, command: "judge", timeoutSeconds: 20, ...overrides }),
    [SHIPPED_JUDGE.template]: JUDGE_TEMPLATE,
  });
}

function filledJudgeArgs(): string[] {
  const filled: Record<string, string> = { "{model}": SHIPPED_JUDGE.model, "{system}": SHIPPED_JUDGE.system, "{schema}": JSON.stringify(SHIPPED_JUDGE.schema) };
  return SHIPPED_JUDGE.args.map((arg: string) => filled[arg] ?? arg);
}

function fakeJudge(bin: string, dir: string): void {
  writeFileSync(join(bin, "judge"), `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const dir = ${JSON.stringify(dir)};
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--version") {
  process.stdout.write("judge fake 3.1.4\\n");
  return;
}
const calls = path.join(dir, "calls");
fs.mkdirSync(calls, { recursive: true });
const index = fs.readdirSync(calls).filter(file => file.startsWith("judge-")).length;
const behavior = (JSON.parse(fs.readFileSync(path.join(dir, "scenario.json"), "utf8")).judge || [])[index] || {};
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", chunk => { input += chunk; });
process.stdin.on("end", () => {
  const cwd = process.cwd();
  const env = Object.fromEntries(${JSON.stringify(RECORDED_ENV)}.filter(key => key in process.env).map(key => [key, process.env[key]]));
  fs.writeFileSync(path.join(calls, "judge-" + index + ".json"), JSON.stringify({ args, input, cwd, env, files: fs.readdirSync(cwd) }));
  const model = behavior.model || "claude-opus-5-5";
  const emit = event => process.stdout.write(JSON.stringify(event) + "\\n");
  emit({ type: "system", subtype: "init", model, tools: ["StructuredOutput"] });
  emit({ type: "assistant", message: { model, content: [{ type: "tool_use", name: "StructuredOutput", input: behavior.answer }] } });
  emit({ type: "result", subtype: "success", is_error: false, result: JSON.stringify(behavior.answer), structured_output: behavior.answer, total_cost_usd: 0.02, usage: { input_tokens: 900, output_tokens: 60 }, modelUsage: {} });
  process.exitCode = behavior.exit ?? 0;
});
`, { mode: 0o755 });
}

function judgeCalls(dir: string): Call[] {
  const folder = join(dir, "calls");
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter(file => file.startsWith("judge-")).sort((left, right) => Number(left.slice(6, -5)) - Number(right.slice(6, -5)))
    .map(file => JSON.parse(readFileSync(join(folder, file), "utf8")));
}

function judgmentFolder(results: string, launcher: string, attempt: number, pass = 1): string {
  return join(results, "runs", CASE_ID, launcher, String(attempt), "judgments", String(pass));
}

function savedJudgment(results: string, launcher: string, attempt: number, pass = 1) {
  return JSON.parse(readFileSync(join(judgmentFolder(results, launcher, attempt, pass), "judgment.json"), "utf8"));
}

function savedPrompt(results: string, launcher: string, attempt: number, pass = 1): string {
  return readFileSync(join(judgmentFolder(results, launcher, attempt, pass), "prompt.md"), "utf8");
}

function runJudge(results: string, suite: string, kit: string, env: NodeJS.ProcessEnv, ...args: string[]) {
  return exec(process.execPath, [SCRIPT, "judge", results, "--suite", suite, "--kit", kit, ...args], { env, encoding: "utf8" });
}

function judgedList(stdout: string) {
  return JSON.parse(stdout).judgments.map((entry: { launcher: string; attempt: number; pass: number; outcome: string; reason: string | null }) =>
    [entry.launcher, entry.attempt, entry.pass, entry.outcome, entry.reason]);
}

const SAVED_COMMITS = new Map<string, Readonly<{ base: string; head: string }>>();

function savedCommits(suite: string, caseId: string): Readonly<{ base: string; head: string }> {
  const caseDir = join(suite, "cases", caseId);
  const trees = [join(suite, "base"), join(caseDir, "overlay")].map(root => listFolder(root).map(path => [path, readFileSync(join(root, path), "utf8")]));
  const key = JSON.stringify([...[join(suite, "suite.json"), join(caseDir, "case.json")].map(path => readFileSync(path, "utf8")), ...trees]);
  const known = SAVED_COMMITS.get(key);
  if (known !== undefined) return known;
  const target = join(TEST_ROOT, `commits-${SAVED_COMMITS.size}`);
  const { base, head } = build({ suite, caseId, target });
  rmSync(target, { recursive: true, force: true });
  SAVED_COMMITS.set(key, { base, head });
  return { base, head };
}

function savedAttempt(fixture: Readonly<{ suite: string; results: string }>, launcher: string, attempt: number, fields: Record<string, unknown>, files: Files = {}, caseId = CASE_ID): void {
  write(join(fixture.results, "runs", caseId, launcher, String(attempt)), {
    "attempt.json": JSON.stringify({
      case: caseId, launcher, attempt, ...(fields.head === undefined ? savedCommits(fixture.suite, caseId) : {}),
      outcome: "completed", reason: null, class: "counted", classReason: null, version: "fake 1.0.0",
      kitCommit: OLD_KIT, kitChanges: [], usage: {}, reviewers: [], findings: null,
      launcherDigest: readLaunchers(fixture.suite).get(launcher)?.digest ?? OLD_LAUNCHER_DIGEST, ...fields,
    }),
    ...files,
  });
}

describe("review-eval judge prompt and answer", { concurrency: 6 }, () => {
  const shippedJudge = readJudge(SHIPPED_SUITE);
  const entries = REGISTRY.entries as RegistryEntry[];

  for (const { host, reply, kept } of HOST_REPLIES) {
    test(`the prompt for a ${host} reply holds every entry and the reply without its Review pass and Reviewed lines`, () => {
      const prompt = judgePrompt(shippedJudge, entries, judgeInput(reply, PINNED_MODELS), "graded");
      for (const entry of entries) assert.ok(prompt.includes(entryBlock(entry)), entry.id);
      for (const line of kept) assert.ok(prompt.includes(line), line);
      assert.doesNotMatch(prompt, /Review pass|merge-base|Reviewed/);
    });

    test(`the prompt for a ${host} reply names neither pinned model, no agent, and no entry label`, () => {
      const prompt = judgePrompt(shippedJudge, entries, judgeInput(reply, PINNED_MODELS), "graded").toLowerCase();
      for (const name of [...PINNED_MODELS, ...AGENT_NAMES, ...ENTRY_LABELS]) assert.strictEqual(prompt.includes(name.toLowerCase()), false, name);
    });
  }

  test("drops both lines as list items, as plain text, and in code marks or emphasis after a bold label, and keeps a sentence that starts with Reviewed", () => {
    const reply = [
      "- **Reviewed:** Reviewed branch at abc (merge-base def) by gpt-6.2-sol",
      "* Review pass: delegated (gpt-6.2-sol ×2; completed 2/2; scripts: passed)",
      "Reviewed paths 0a1b at abc (3 files) by GPT-6.2-SOL",
      "**Reviewed:** `Reviewed range at abc (merge-base def) by gpt-6.2-sol ×3`",
      "**Reviewed:** *Reviewed range at abc (merge-base def) by gpt-6.2-sol*",
      "Review pass: inline (reviewer failed)",
      "Reviewed the migration by hand.",
    ].join("\n");
    assert.strictEqual(judgeInput(reply, PINNED_MODELS), "Reviewed the migration by hand.");
  });

  test("asks a counted run for the unmatched findings that count under the grade rule and a harvest run for every unmatched finding", () => {
    const graded = judgePrompt(shippedJudge, entries, "Findings.", "graded");
    const all = judgePrompt(shippedJudge, entries, "Findings.", "all");
    assert.ok(graded.includes(SHIPPED_JUDGE.unmatched.graded) && !graded.includes(SHIPPED_JUDGE.unmatched.all));
    assert.ok(all.includes(SHIPPED_JUDGE.unmatched.all) && !all.includes(SHIPPED_JUDGE.unmatched.graded));
    for (const grade of GRADES.filter(known => known !== "absent")) assert.ok(SHIPPED_JUDGE.unmatched.graded.includes(`"${grade}"`), grade);
  });

  test("names a launcher's grade words on their side of the rule and adds no sentence without them", () => {
    const sentence = (side: "counted" | "lower", words: string) => SHIPPED_JUDGE.grades[side].replace("{words}", () => words);
    const withGrades = (grades: string) => JUDGE_TEMPLATE.replace("\n{grades}\n", () => grades).replace("{unmatched}", () => SHIPPED_JUDGE.unmatched.graded)
      .replace("{input}", "Findings.").replace("{entries}", () => entries.map(entryBlock).join("\n"));
    const plain = judgePrompt(shippedJudge, entries, "Findings.", "graded");
    assert.strictEqual(judgePrompt(shippedJudge, entries, "Findings.", "graded", undefined), plain);
    assert.strictEqual(plain, withGrades("\n\n"));
    for (const side of ["counted", "lower"] as const) assert.strictEqual(plain.includes(SHIPPED_JUDGE.grades[side].split("{words}")[0]), false, side);
    const both = judgePrompt(shippedJudge, entries, "Findings.", "graded", { counted: ["important"], lower: ["nit", "pre-existing", "$& style"] });
    const counted = sentence("counted", '"important"');
    const lower = sentence("lower", '"nit", "pre-existing", or "$& style"');
    assert.strictEqual(both, withGrades(`\n\n${counted} ${lower}\n\n`));
    const lowerOnly = judgePrompt(shippedJudge, entries, "Findings.", "graded", { counted: [], lower: ["nit", "style"] });
    assert.ok(lowerOnly.includes(`\n\n${sentence("lower", '"nit" or "style"')}\n\n`));
    assert.strictEqual(lowerOnly.includes(SHIPPED_JUDGE.grades.counted.split("{words}")[1]), false);
  });

  test("fills each template slot once, so reply text that looks like a slot stays as written", () => {
    const prompt = judgePrompt(shippedJudge, entries, "Literal {entries} and {unmatched} in the reply.", "graded");
    assert.ok(prompt.includes("<review>\nLiteral {entries} and {unmatched} in the reply.\n</review>"));
    assert.strictEqual(prompt.split(entryBlock(ENTRY)).length, 2);
  });

  test("the shipped judge sends the prompt on stdin to its pinned model with no tools and a JSON schema", () => {
    assert.strictEqual(shippedJudge.model, "opus");
    assert.strictEqual(shippedJudge.command, "claude");
    assert.deepStrictEqual(SHIPPED_JUDGE.args, [
      "-p", "--output-format", "stream-json", "--verbose", "--model", "{model}", "--effort", "high", "--tools", "", "--disable-slash-commands",
      "--strict-mcp-config", "--no-session-persistence", "--permission-mode", "dontAsk", "--system-prompt", "{system}", "--json-schema", "{schema}",
    ]);
    assert.deepStrictEqual(SHIPPED_JUDGE.answer, [{ type: "result" }, "structured_output"]);
    assert.strictEqual(JUDGE_TEMPLATE.toLowerCase().includes("claude") || JUDGE_TEMPLATE.toLowerCase().includes("codex"), false);
  });

  test("accepts a complete answer and returns its verdicts in registry order", () => {
    const checked = checkAnswer(shippedJudge, [ENTRY.id, "format-drops-sign"], {
      entries: [verdict("format-drops-sign", false), verdict(ENTRY.id, true)],
      unmatched: [{ severity: "Major", location: "src/total.ts:4", summary: "The rate defaults to zero." }],
    });
    assert.deepStrictEqual(checked, {
      answer: { entries: [verdict(ENTRY.id, true), verdict("format-drops-sign", false)], unmatched: [{ severity: "Major", location: "src/total.ts:4", summary: "The rate defaults to zero." }] },
      reason: null,
    });
  });

  const malformed: ReadonlyArray<{ readonly name: string; readonly value: unknown; readonly reason: string }> = [
    { name: "an answer that leaves an entry out", value: { entries: [verdict(ENTRY.id, true)], unmatched: [] }, reason: "the answer leaves out format-drops-sign" },
    { name: "an answer that names an entry twice", value: { entries: [verdict(ENTRY.id, true), verdict(ENTRY.id, false)], unmatched: [] }, reason: `the answer names entry ${ENTRY.id} twice` },
    { name: "an answer that names an unknown entry", value: { ...answer(true, false), entries: [...answer(true, false).entries, verdict("other", false)] }, reason: "the answer names an unknown entry: other" },
    { name: "a grade the schema does not list", value: { entries: [{ ...verdict(ENTRY.id, true), grade: "minor" }], unmatched: [] }, reason: "the answer.entries[0].grade must be one of the listed values" },
    { name: "a verdict without a grade", value: { entries: [{ id: ENTRY.id, evidence: "finding 1" }], unmatched: [] }, reason: `the answer.entries[0] lacks "grade"` },
    { name: "a verdict with a field the schema lacks", value: { entries: [{ ...verdict(ENTRY.id, true), confidence: 1 }], unmatched: [] }, reason: `the answer.entries[0] holds an unexpected "confidence"` },
    { name: "an answer without unmatched findings", value: { entries: answer(true, false).entries }, reason: `the answer lacks "unmatched"` },
    { name: "an unmatched finding without a summary", value: { ...answer(true, false), unmatched: [{ severity: "Major", location: "src/a.ts:1" }] }, reason: `the answer.unmatched[0] lacks "summary"` },
    { name: "an answer that is a list", value: [], reason: "the answer must be object" },
  ];
  for (const { name, value, reason } of malformed) {
    test(`rejects ${name}`, () => {
      assert.deepStrictEqual(checkAnswer(shippedJudge, [ENTRY.id, "format-drops-sign"], value), { answer: null, reason });
    });
  }

  for (const grade of GRADES) {
    test(`accepts the grade ${grade} and keeps it as given`, () => {
      const value = { entries: [verdict(ENTRY.id, grade)], unmatched: [] };
      assert.deepStrictEqual(checkAnswer(shippedJudge, [ENTRY.id], value), { answer: value, reason: null });
    });
  }

  for (const grade of GRADES.filter(known => known !== "absent")) {
    test(`rejects an entry reported as ${grade} without evidence`, () => {
      const value = { entries: [{ ...verdict(ENTRY.id, grade), evidence: " " }, verdict("format-drops-sign", false)], unmatched: [] };
      assert.deepStrictEqual(checkAnswer(shippedJudge, [ENTRY.id, "format-drops-sign"], value), { answer: null, reason: `the answer reports entry ${ENTRY.id} without evidence` });
    });
  }

  test("the shipped schema lists exactly the grades the helper scores, and the template names each one", () => {
    assert.deepStrictEqual(SHIPPED_JUDGE.schema.properties.entries.items.properties.grade.enum, [...GRADES]);
    for (const grade of GRADES) assert.ok(JUDGE_TEMPLATE.includes(`"${grade}"`), grade);
  });

  test("rejects a grade that a judge entry's schema allows and the helper does not score", () => {
    const schema = structuredClone(SHIPPED_JUDGE.schema);
    schema.properties.entries.items.properties.grade.enum.push("minor");
    const wider = parseJudge({ ...SHIPPED_JUDGE, schema }, () => JUDGE_TEMPLATE, "fixture judge");
    assert.deepStrictEqual(checkAnswer(wider, [ENTRY.id], { entries: [{ ...verdict(ENTRY.id, true), grade: "minor" }], unmatched: [] }), {
      answer: null, reason: `each entry verdict needs a string "id", a "grade" among ${GRADES.join(", ")}, and a string "evidence"`,
    });
  });

  const configs: ReadonlyArray<{ readonly name: string; readonly entry: Record<string, unknown>; readonly template?: string; readonly message: RegExp }> = [
    { name: "arguments without the model slot", entry: { ...SHIPPED_JUDGE, args: SHIPPED_JUDGE.args.filter((arg: string) => arg !== "{model}") }, message: /"args" must hold \{model\} once/ },
    { name: "a prompt slot used twice", entry: { ...SHIPPED_JUDGE, args: [...SHIPPED_JUDGE.args, "{prompt}", "{prompt}"] }, message: /"args" must hold \{prompt\} at most once/ },
    { name: "a template without the reply slot", entry: SHIPPED_JUDGE, template: "{entries} {unmatched}", message: /must hold \{input\} once/ },
    { name: "a template without the grade-words slot", entry: SHIPPED_JUDGE, template: "{entries} {input} {unmatched}", message: /must hold \{grades\} once/ },
    { name: "no grade-word sentences", entry: { ...SHIPPED_JUDGE, grades: undefined }, message: /"grades" must be an object/ },
    {
      name: "a grade-word sentence without the words slot",
      entry: { ...SHIPPED_JUDGE, grades: { ...SHIPPED_JUDGE.grades, lower: "A lower grade." } },
      message: /"grades" "lower" must hold \{words\} once/,
    },
    { name: "a schema keyword the helper does not check", entry: { ...SHIPPED_JUDGE, schema: { ...SHIPPED_JUDGE.schema, minProperties: 1 } }, message: /"schema" has unsupported fields: minProperties/ },
    { name: "a field the judge entry does not define", entry: { ...SHIPPED_JUDGE, temperature: 0 }, message: /has unsupported fields: temperature/ },
    { name: "a template outside the suite", entry: { ...SHIPPED_JUDGE, template: "../prompt.md" }, message: /plain path inside the tree: \.\.\/prompt\.md/ },
  ];
  for (const { name, entry, template, message } of configs) {
    test(`rejects a judge entry with ${name}`, () => {
      assert.throws(() => parseJudge(entry, () => template ?? JUDGE_TEMPLATE, "fixture judge"), message);
    });
  }
});

describe("review-eval judge", { concurrency: 8 }, () => {
  describe("on saved runs of fake claude and codex", () => {
    let fixture: RunFixture;
    let reviewCalls: number;
    let first: Readonly<{ status: number | null; stdout: string; stderr: string }>;
    let labelsOnly: Readonly<{ status: number | null; stdout: string; stderr: string }>;
    let rejudged: Readonly<{ status: number | null; stdout: string; stderr: string }>;
    let firstCalls: Call[];
    const prompts = new Map<string, string>();
    const judgments = new Map<string, Record<string, unknown>>();
    const scored = [["claude-code-review", 1], ["claude-code-review", 2], ["claude-kit", 1], ["codex-kit", 2]] as const;
    const unmatchedMajor = { severity: "Major", location: "src/total.ts:4", summary: "Omitting the rate charges no tax." };
    const answers = [answer(true, false), answer(false, false, [{ ...unmatchedMajor, severity: "unstated" }]), answer("critical", "lower"), answer(false, false, [unmatchedMajor])];
    const changedProblem = "Tax is rounded on the net total instead of on each line.";

    before(async () => {
      fixture = await makeRunFixture(
        { "claude-kit": shipped("claude-kit"), "codex-kit": shipped("codex-kit"), "claude-code-review": shipped("claude-code-review") },
        {
          claude: [{ reply: CLAUDE_REPLY }, { events: [REPORTED_FINDINGS], reply: "Reported." }],
          codex: [{ reply: "Findings: none.\n" }, { reply: CODEX_REPLY }],
          judge: [...answers, ...answers].map(value => ({ answer: value })),
        },
      );
      writeJudge(fixture.suite);
      fakeJudge(fixture.bin, fixture.dir);
      const ran = await runSuite(fixture, "--launcher", "claude-kit", "--launcher", "codex-kit", "--launcher", "claude-code-review", "--extra", "1");
      assert.strictEqual(ran.status, 0, ran.stderr);
      savedAttempt(fixture, "claude-code-review", 2, { class: "harvest" }, { "reply.md": HARVEST_REPLY });
      reviewCalls = calls(fixture).size;
      first = Object.freeze(await runJudge(fixture.results, fixture.suite, fixture.kit, fixture.runEnv));
      firstCalls = judgeCalls(fixture.dir);
      for (const [launcher, attempt] of scored) {
        prompts.set(`${launcher}/${attempt}`, savedPrompt(fixture.results, launcher, attempt));
        judgments.set(`${launcher}/${attempt}`, savedJudgment(fixture.results, launcher, attempt));
      }
      const registryPath = join(fixture.suite, "cases", CASE_ID, "registry.json");
      const relabeled = { entries: REGISTRY.entries.map(entry => ({ ...entry, ...HARVESTED, verdict: "noise", breaks: "a relabeled checklist row" })) };
      writeFileSync(registryPath, JSON.stringify(relabeled));
      labelsOnly = Object.freeze(await runJudge(fixture.results, fixture.suite, fixture.kit, fixture.runEnv));
      writeFileSync(registryPath, JSON.stringify({ entries: [{ ...ENTRY, problem: changedProblem }, REGISTRY.entries[1]] }));
      rejudged = Object.freeze(await runJudge(fixture.results, fixture.suite, fixture.kit, fixture.runEnv));
    });

    test("judges each counted and harvest run once and never a not-counted run", () => {
      assert.strictEqual(first.status, 0, first.stderr);
      assert.deepStrictEqual(judgedList(first.stdout), scored.map(([launcher, attempt]) => [launcher, attempt, 1, "judged", null]));
      assert.strictEqual(JSON.parse(first.stdout).current, 0);
      assert.strictEqual(attemptRecord(fixture, "codex-kit", 1).class, "not-counted");
      assert.strictEqual(existsSync(join(fixture.results, "runs", CASE_ID, "codex-kit", "1", "judgments")), false);
    });

    test("sends each prompt on stdin verbatim with the judge entry's arguments from an empty folder that names nothing", () => {
      assert.strictEqual(firstCalls.length, 4);
      const names = [CASE_ID, ...AGENT_NAMES, "judge"];
      for (const [index, [launcher, attempt]] of scored.entries()) {
        const call = firstCalls[index];
        assert.strictEqual(call.input, prompts.get(`${launcher}/${attempt}`));
        assert.deepStrictEqual(call.args, filledJudgeArgs());
        assert.deepStrictEqual(call.files, []);
        assert.strictEqual(dirname(call.cwd), CASE_TEMP);
        assert.deepStrictEqual(call.cwd.split(sep).filter(component => namesRun(component, names)), []);
        assert.strictEqual(existsSync(call.cwd), false);
        assert.deepStrictEqual(WITHHELD_ENV.filter(key => key in call.env), []);
        assert.deepStrictEqual(Object.keys(call.env).filter(key => !RECORDED_ENV.includes(key)), []);
        assert.strictEqual(prompts.get(`${launcher}/${attempt}`)!.includes(fixture.results), false);
      }
      assert.strictEqual(new Set(firstCalls.map(call => call.cwd)).size, 4);
    });

    for (const { host, launcher, attempt, kept } of [
      { host: "Claude Code", launcher: "claude-kit", attempt: 1, kept: HOST_REPLIES[0].kept },
      { host: "Codex", launcher: "codex-kit", attempt: 2, kept: HOST_REPLIES[1].kept },
    ]) {
      test(`the prompt for a saved ${host} reply holds the entries and the reply without its two lines and names no model, agent, kit commit, or entry label`, () => {
        const prompt = prompts.get(`${launcher}/${attempt}`)!;
        for (const entry of REGISTRY.entries) assert.ok(prompt.includes(entryBlock(entry)), entry.id);
        for (const line of kept) assert.ok(prompt.includes(line), line);
        assert.doesNotMatch(prompt, /Review pass|merge-base|Reviewed/);
        const lower = prompt.toLowerCase();
        for (const name of [...PINNED_MODELS, ...AGENT_NAMES, ...ENTRY_LABELS, fixture.runtimeCommit]) assert.strictEqual(lower.includes(name.toLowerCase()), false, name);
        assert.ok(prompt.includes(SHIPPED_JUDGE.unmatched.graded));
      });
    }

    test("judges a harvest run from the findings its launcher reads and otherwise from its reply", () => {
      const fromFindings = prompts.get("claude-code-review/1")!;
      assert.ok(fromFindings.includes('"title": "Tax rounds the net total"'));
      assert.strictEqual(fromFindings.includes("Reported."), false);
      assert.ok(prompts.get("claude-code-review/2")!.includes(HARVEST_REPLY.trim()));
      assert.deepStrictEqual(["claude-code-review/1", "claude-code-review/2", "claude-kit/1"].map(key => [judgments.get(key)!.source, judgments.get(key)!.scope]), [
        ["findings", "all"], ["reply", "all"], ["reply", "graded"],
      ]);
      for (const key of ["claude-code-review/1", "claude-code-review/2"]) assert.ok(prompts.get(key)!.includes(SHIPPED_JUDGE.unmatched.all));
    });

    test("saves each verdict in the answer schema's shape beside the prompt and the raw event log", () => {
      const shippedJudge = readJudge(SHIPPED_SUITE);
      for (const [index, [launcher, attempt]] of scored.entries()) {
        const saved = judgments.get(`${launcher}/${attempt}`)!;
        assert.deepStrictEqual([saved.outcome, saved.reason, saved.pass, saved.model, saved.version], ["judged", null, 1, "claude-opus-5-5", "judge fake 3.1.4"]);
        assert.deepStrictEqual({ entries: saved.entries, unmatched: saved.unmatched }, answers[index]);
        assert.strictEqual(checkAnswer(shippedJudge, [ENTRY.id, "format-drops-sign"], { entries: saved.entries, unmatched: saved.unmatched }).reason, null);
        assert.match(String(saved.digest), /^[0-9a-f]{64}$/);
        assert.deepStrictEqual(saved.usage, { costUsd: 0.02, tokens: { input_tokens: 900, output_tokens: 60 }, models: {} });
      }
      const folder = judgmentFolder(fixture.results, "codex-kit", 2);
      assert.match(readFileSync(join(folder, "session.stdout"), "utf8"), /^\{"type":"system","subtype":"init","model":"claude-opus-5-5"/);
      assert.deepStrictEqual(readdirSync(join(folder, "..")), ["1"]);
    });

    test("keeps saved verdicts when only an entry's labels change and re-judges saved replies after a registry change without a review session", () => {
      assert.strictEqual(labelsOnly.status, 0, labelsOnly.stderr);
      assert.deepStrictEqual(JSON.parse(labelsOnly.stdout).judgments, []);
      assert.strictEqual(JSON.parse(labelsOnly.stdout).current, 4);
      assert.strictEqual(rejudged.status, 0, rejudged.stderr);
      assert.deepStrictEqual(judgedList(rejudged.stdout), scored.map(([launcher, attempt]) => [launcher, attempt, 1, "judged", null]));
      assert.strictEqual(judgeCalls(fixture.dir).length, 8);
      assert.strictEqual([...calls(fixture).keys()].filter(id => !id.startsWith("judge-")).length, reviewCalls);
      assert.strictEqual(reviewCalls, 4);
      const prompt = savedPrompt(fixture.results, "claude-kit", 1);
      assert.ok(prompt.includes(changedProblem));
      assert.strictEqual(prompt.replace(changedProblem, ENTRY.problem), prompts.get("claude-kit/1"));
      assert.notStrictEqual(savedJudgment(fixture.results, "claude-kit", 1).digest, judgments.get("claude-kit/1")!.digest);
    });
  });

  test("saves a malformed answer, a failed session, and another model as failed judgments, retries them, and never judges a run of a changed or removed launcher entry", async () => {
    const fixture = makeSuite();
    const kit = join(fixture.dir, "kit");
    const bin = join(fixture.dir, "bin");
    const results = join(fixture.dir, "results");
    write(kit, KIT_FILES);
    mkdirSync(bin);
    assert.ok(GIT_PATH, "git must be on PATH");
    symlinkSync(GIT_PATH, join(bin, "git"));
    fakeJudge(bin, fixture.dir);
    writeJudge(fixture.suite);
    write(fixture.suite, { "launchers.json": JSON.stringify({ launchers: { "claude-kit": shipped("claude-kit"), "codex-kit": shipped("codex-kit") } }) });
    const saved = { suite: fixture.suite, results };
    for (const attempt of [1, 2, 3, 4]) savedAttempt(saved, "claude-kit", attempt, {}, { "reply.md": CLAUDE_REPLY });
    savedAttempt(saved, "claude-kit", 5, { launcherDigest: OLD_LAUNCHER_DIGEST }, { "reply.md": CLAUDE_REPLY });
    savedAttempt(saved, "retired-kit", 1, {}, { "reply.md": CLAUDE_REPLY });
    write(fixture.dir, { "scenario.json": JSON.stringify({ judge: [
      { answer: { entries: [verdict(ENTRY.id, true)], unmatched: [] } },
      { answer: "not json" },
      { exit: 3, answer: answer(true, false) },
      { model: "claude-sonnet-5", answer: answer(true, false) },
      ...[1, 2, 3, 4].map(() => ({ answer: answer(true, false) })),
    ] }) });
    const env = { ...fixture.env, PATH: bin, TMPDIR: CASE_TEMP };
    const failed = await runJudge(results, fixture.suite, kit, env);
    assert.strictEqual(failed.status, 1, failed.stderr);
    const reasons = [
      "the answer leaves out format-drops-sign",
      "the answer is not JSON",
      "session exit status 3",
      "the event log shows model claude-sonnet-5, judge.json names opus",
    ];
    assert.deepStrictEqual(judgedList(failed.stdout), reasons.map((reason, index) => ["claude-kit", index + 1, 1, "failed", reason]));
    assert.match(failed.stderr, /^judgment failed: tax-rounding claude-kit 1 pass 1: the answer leaves out format-drops-sign$/m);
    for (const attempt of [1, 2, 3, 4]) {
      const saved = savedJudgment(results, "claude-kit", attempt);
      assert.deepStrictEqual([saved.outcome, saved.reason, saved.entries], ["failed", reasons[attempt - 1], null]);
      assert.match(readFileSync(join(judgmentFolder(results, "claude-kit", attempt), "session.stdout"), "utf8"), /"type":"system"/);
    }
    const retried = await runJudge(results, fixture.suite, kit, env);
    assert.strictEqual(retried.status, 0, retried.stderr);
    assert.deepStrictEqual(judgedList(retried.stdout), [1, 2, 3, 4].map(attempt => ["claude-kit", attempt, 1, "judged", null]));
    assert.strictEqual(judgeCalls(fixture.dir).length, 8);
    for (const [launcher, attempt] of [["claude-kit", "5"], ["retired-kit", "1"]]) {
      assert.strictEqual(existsSync(join(results, "runs", CASE_ID, launcher, attempt, "judgments")), false);
    }
  });

  test("refuses a judge call without a results folder and an unreadable results folder", async () => {
    const fixture = makeSuite();
    const bare = await exec(process.execPath, [SCRIPT, "judge"], { env: fixture.env, encoding: "utf8" });
    assert.strictEqual(bare.status, 2);
    assert.match(bare.stderr, /^usage: node scripts\/review-eval\.ts build /);
    const missing = await exec(process.execPath, [SCRIPT, "judge", join(fixture.dir, "missing")], { env: fixture.env, encoding: "utf8" });
    assert.strictEqual(missing.status, 2);
    assert.match(missing.stderr, /missing is not a results folder$/m);
    assert.strictEqual(missing.stdout, "");
  });
});

const OUTSIDE_ENTRY = { ...shipped("claude-code-review"), class: "plain", findings: undefined, home: undefined };
const OUTSIDE_REPLY = "1 finding:\n\n1. `src/tax.ts:1`: Tax is rounded once on the net total.\n";

interface OutsideFixture extends Fixture {
  readonly kit: string;
  readonly runEnv: NodeJS.ProcessEnv;
}

function makeOutsideFixture(launchers: Record<string, unknown>, scenario: Scenario): OutsideFixture {
  const fixture = makeSuite();
  const kit = join(fixture.dir, "kit");
  const bin = join(fixture.dir, "bin");
  write(kit, KIT_FILES);
  mkdirSync(bin);
  assert.ok(GIT_PATH, "git must be on PATH");
  symlinkSync(GIT_PATH, join(bin, "git"));
  fakeCli(bin, fixture.dir, "claude");
  fakeJudge(bin, fixture.dir);
  writeJudge(fixture.suite);
  write(fixture.suite, { "launchers.json": JSON.stringify({ launchers }) });
  write(fixture.dir, { "scenario.json": JSON.stringify(scenario) });
  return { ...fixture, kit, runEnv: { ...fixture.env, PATH: bin, TMPDIR: CASE_TEMP } };
}

function outsideHelper(fixture: OutsideFixture, command: string, results: string, ...args: string[]) {
  return exec(process.execPath, [SCRIPT, command, results, "--suite", fixture.suite, "--kit", fixture.kit, ...args], { env: fixture.runEnv, encoding: "utf8" });
}

describe("review-eval launcher file", { concurrency: 4 }, () => {
  let fixture: OutsideFixture;
  let table: string;

  function launcherFile(name: string, content: string | null): string {
    const path = join(fixture.dir, "own", name);
    if (content !== null) write(fixture.dir, { [join("own", name)]: content });
    return path;
  }

  function helper(command: string, results: string, ...args: string[]) {
    return outsideHelper(fixture, command, results, ...args);
  }

  before(() => {
    fixture = makeOutsideFixture(
      { "claude-kit": shipped("claude-kit") },
      { claude: [{ reply: OUTSIDE_REPLY, reviewer: null }], judge: [{ answer: answer("unstated", false) }] },
    );
    table = join(fixture.suite, "launchers.json");
  });

  test("a plain launcher from a file outside the suite runs, is judged, and is scored, and the suite folder stays byte-identical", async () => {
    const file = launcherFile("launchers.json", JSON.stringify({ launchers: { "outside-skill": OUTSIDE_ENTRY } }));
    const results = join(fixture.dir, "results");
    const suiteBytes = () => listFolder(fixture.suite).map(path => [path, readFileSync(join(fixture.suite, path), "base64")]);
    const untouched = suiteBytes();
    const ran = await helper("run", results, "--launchers", file, "--launcher", "outside-skill");
    assert.strictEqual(ran.status, 0, ran.stderr);
    assert.deepStrictEqual(
      JSON.parse(ran.stdout).attempts.map((item: { launcher: string; outcome: string; class: string }) => [item.launcher, item.outcome, item.class]),
      [["outside-skill", "completed", "counted"]],
    );
    const judged = await helper("judge", results, "--launchers", file);
    assert.strictEqual(judged.status, 0, judged.stderr);
    assert.deepStrictEqual(judgedList(judged.stdout), [["outside-skill", 1, 1, "judged", null]]);
    assert.ok(savedPrompt(results, "outside-skill", 1).includes(OUTSIDE_REPLY.trim()));
    const withFile = await helper("report", results, "--launchers", file, "--json");
    assert.strictEqual(withFile.status, 0, withFile.stderr);
    const scored = JSON.parse(withFile.stdout);
    assert.deepStrictEqual(
      scored.launchers.map((item: { launcher: string; runs: number; planted: object }) => [item.launcher, item.runs, item.planted]),
      [["outside-skill", 1, { reported: 1, of: 1, rate: 1 }]],
    );
    assert.deepStrictEqual([scored.notCounted, scored.awaiting], [[], []]);
    assert.deepStrictEqual([scored.launchers[0].class, scored.launchers[0].skillVersions], ["plain", []]);
    const withoutFile = await helper("report", results, "--json");
    assert.strictEqual(withoutFile.status, 0, withoutFile.stderr);
    const bare = JSON.parse(withoutFile.stdout);
    assert.deepStrictEqual(bare.launchers, []);
    assert.deepStrictEqual(bare.notCounted, [{ case: CASE_ID, launcher: "outside-skill", attempt: 1, class: "counted", reason: "launcher outside-skill is not in the table" }]);
    assert.deepStrictEqual(suiteBytes(), untouched);
  });

  test("refuses a launcher file that names an id the suite's table holds, is missing, or is malformed, and names the file", () => {
    const taken = launcherFile("taken.json", JSON.stringify({ launchers: { "claude-kit": OUTSIDE_ENTRY } }));
    const absent = launcherFile("absent.json", null);
    const broken = launcherFile("broken.json", "{");
    const bare = launcherFile("bare.json", JSON.stringify({ "outside-skill": OUTSIDE_ENTRY }));
    const invalid = launcherFile("invalid.json", JSON.stringify({ launchers: { "outside-skill": { ...OUTSIDE_ENTRY, model: "opus" } } }));
    const expected: ReadonlyArray<readonly [string, string]> = [
      [taken, `${taken}: launcher claude-kit is already in ${table}`],
      [absent, `cannot read ${absent}: ENOENT`],
      [broken, `${broken} is not valid JSON`],
      [bare, `${bare} must hold a "launchers" object`],
      [invalid, `${invalid}: launcher outside-skill has unsupported fields: model`],
    ];
    for (const [file, message] of expected) {
      assert.throws(() => readLaunchers(fixture.suite, file), { message });
    }
    assert.deepStrictEqual([...readLaunchers(fixture.suite).keys()], ["claude-kit"]);
  });

  test("a launcher file may group its own entries into a review, and may not name the suite's launchers there", () => {
    const grouped = launcherFile("grouped.json", JSON.stringify({
      launchers: { "outside-skill": OUTSIDE_ENTRY, "outside-skill-deep": OUTSIDE_ENTRY },
      reviews: { outside: ["outside-skill", "outside-skill-deep"] },
    }));
    assert.deepStrictEqual([...readLaunchers(fixture.suite, grouped).values()].map(launcher => [launcher.id, launcher.sameReview]), [
      ["claude-kit", ["claude-kit"]],
      ["outside-skill", ["outside-skill", "outside-skill-deep"]],
      ["outside-skill-deep", ["outside-skill", "outside-skill-deep"]],
    ]);
    const reaching = launcherFile("reaching.json", JSON.stringify({ launchers: { "outside-skill": OUTSIDE_ENTRY }, reviews: { mixed: ["outside-skill", "claude-kit"] } }));
    assert.throws(() => readLaunchers(fixture.suite, reaching), { message: `${reaching}: review mixed names unknown launcher claude-kit` });
  });

  test("run, judge, and report each stop on a refused launcher file before any launch", async () => {
    const taken = launcherFile("taken-run.json", JSON.stringify({ launchers: { "claude-kit": OUTSIDE_ENTRY } }));
    const absent = launcherFile("absent-judge.json", null);
    const broken = launcherFile("broken-report.json", "[]");
    const results = join(fixture.dir, "refused");
    const refusals = [
      await helper("run", results, "--launchers", taken, "--launcher", "claude-kit"),
      await helper("judge", results, "--launchers", absent),
      await helper("report", results, "--launchers", broken),
    ];
    assert.deepStrictEqual(refusals.map(result => [result.status, result.stdout, result.stderr.trim()]), [
      [2, "", `${taken}: launcher claude-kit is already in ${table}`],
      [2, "", `cannot read ${absent}: ENOENT`],
      [2, "", `${broken} must hold a JSON object`],
    ]);
    assert.strictEqual(existsSync(results), false);
  });
});

describe("review-eval grade words", { concurrency: 4 }, () => {
  test("judge sends a launcher's grade words to the judge and none for a launcher without them", async () => {
    const grades = { counted: ["important"], lower: ["nit", "pre-existing"] };
    const fixture = makeOutsideFixture(
      { "outside-graded": { ...OUTSIDE_ENTRY, grades }, "outside-skill": OUTSIDE_ENTRY },
      { judge: [{ answer: answer("major", "lower") }, { answer: answer("unstated", false) }] },
    );
    const results = join(fixture.dir, "results");
    for (const launcher of ["outside-graded", "outside-skill"]) savedAttempt({ suite: fixture.suite, results }, launcher, 1, { kitCommit: null }, { "reply.md": OUTSIDE_REPLY });
    const judged = await outsideHelper(fixture, "judge", results);
    assert.strictEqual(judged.status, 0, judged.stderr);
    assert.deepStrictEqual(judgedList(judged.stdout), [["outside-graded", 1, 1, "judged", null], ["outside-skill", 1, 1, "judged", null]]);
    const [graded, plain] = judgeCalls(fixture.dir).map(call => call.input);
    const counted = SHIPPED_JUDGE.grades.counted.replace("{words}", '"important"');
    const lower = SHIPPED_JUDGE.grades.lower.replace("{words}", '"nit" or "pre-existing"');
    assert.ok(graded.includes(`\n\n${counted} ${lower}\n\n`));
    assert.strictEqual(plain, graded.replace(`${counted} ${lower}\n\n`, ""));
    for (const prompt of [graded, plain]) assert.ok(prompt.includes(SHIPPED_JUDGE.unmatched.graded));
    assert.deepStrictEqual([savedPrompt(results, "outside-graded", 1), savedPrompt(results, "outside-skill", 1)], [graded, plain]);
    assert.notStrictEqual(savedJudgment(results, "outside-graded", 1).digest, savedJudgment(results, "outside-skill", 1).digest);
  });
});

describe("review-eval hidden names", { concurrency: 4 }, () => {
  const hide = ["Claude", "claude code", "/Code-Review", "code-review", "claude-opus-5-5", "$& skill"];
  const reply = [
    "3 findings from CLAUDE CODE's /code-review on Claude-Opus-5-5:",
    "",
    "1. `src/tax.ts:1`: Tax is rounded once on the net total.",
    "",
    "Claude ran the Code-Review checks twice. The $& Skill note stays. Reviewed by hand, not by gpt-6.2-sol.",
    "",
  ].join("\n");
  const hidden = [
    "3 findings from <name>'s <name> on <model>:",
    "",
    "1. `src/tax.ts:1`: Tax is rounded once on the net total.",
    "",
    "<name> ran the <name> checks twice. The <name> note stays. Reviewed by hand, not by <model>.",
  ].join("\n");

  test("replaces each hidden name in any letter case, a containing name first, after the pinned models", () => {
    assert.strictEqual(judgeInput(reply, PINNED_MODELS, hide), hidden);
    assert.strictEqual(judgeInput(reply, PINNED_MODELS, [...hide].reverse()), hidden);
    assert.strictEqual(judgeInput(reply, PINNED_MODELS), reply.trim().replace("gpt-6.2-sol", "<model>").replace("Claude-Opus-5-5", "<model>"));
    assert.strictEqual(judgeInput("Claude Code and claude-opus-5-5[1m].", PINNED_MODELS, ["claude"]), "<name> Code and <model>.");
  });

  test("masks every version of a pinned alias's family and the alias as a word", () => {
    const said = "Found by claude-opus-5-6[1m], confirmed on Claude-Opus-5-6-20261101 and by Opus; gpt-6.2-sol agreed. The magnum opuscule stays.";
    assert.strictEqual(judgeInput(said, ["opus", "gpt-6.2-sol"]), "Found by <model>, confirmed on <model> and by <model>; <model> agreed. The magnum opuscule stays.");
  });

  test("judge takes any version of its entry's model alias and saves the version that ran", async () => {
    const fixture = makeOutsideFixture({ "outside-skill": OUTSIDE_ENTRY }, { judge: [
      { answer: answer("unstated", false), model: "claude-opus-5-6[1m]" }, { answer: answer("unstated", false), model: "claude-sonnet-5-6" },
      { answer: answer("unstated", false), model: "claude-opus-5-7" },
    ] });
    const results = join(fixture.dir, "results");
    const scored = () => report({ suite: fixture.suite, results, cases: [], kit: fixture.kit });
    const saved = (attempt: number) => JSON.parse(readFileSync(join(judgmentFolder(results, "outside-skill", attempt), "judgment.json"), "utf8"));
    for (const attempt of [1, 2]) savedAttempt({ suite: fixture.suite, results }, "outside-skill", attempt, { kitCommit: null }, { "reply.md": OUTSIDE_REPLY });
    const judged = await outsideHelper(fixture, "judge", results);
    assert.strictEqual(judged.status, 1, judged.stderr);
    assert.deepStrictEqual([1, 2].map(saved).map(item => [item.outcome, item.model, item.reason]), [
      ["judged", "claude-opus-5-6", null],
      ["failed", "opus", "the event log shows model claude-sonnet-5-6, judge.json names opus"],
    ]);
    assert.deepStrictEqual([scored().judgeModels, scored().mixedJudgeModels], [["claude-opus-5-6"], false]);
    const again = await outsideHelper(fixture, "judge", results);
    assert.strictEqual(again.status, 0, again.stderr);
    assert.deepStrictEqual([saved(2).outcome, saved(2).model], ["judged", "claude-opus-5-7"]);
    assert.deepStrictEqual([scored().judgeModels, scored().mixedJudgeModels], [["claude-opus-5-6", "claude-opus-5-7"], true]);
    assert.ok(renderReport(scored()).includes("- Judge model: claude-opus-5-6, claude-opus-5-7 (**mixed judge models**)"));
  });

  test("keeps masking the models an attempt ran under after the reviewer pins move on", () => {
    const fixture = makeReportFixture(REGISTRY.entries);
    const moved = join(dirname(fixture.kit), "moved-kit");
    write(moved, {
      ...KIT_FILES,
      "agents/reviewer.md": KIT_FILES["agents/reviewer.md"].replace("claude-opus-5-5[1m]", "claude-opus-6"),
      "agents/reviewer.toml": KIT_FILES["agents/reviewer.toml"].replace("gpt-6.2-sol", "gpt-7"),
    });
    const context = judgeContext(fixture.suite, moved, [CASE_ID]);
    const said = "1. `src/tax.ts:1`: Tax is rounded once on the net total. Found by claude-opus-5-5[1m] and gpt-6.2-sol.\n";
    for (const launcher of ["claude-kit", "claude-code-review"]) savedAttempt(fixture, launcher, 1, {}, { "reply.md": said });
    const prompt = (launcher: string, runClass: "counted" | "harvest", fields: object) =>
      judgeView(context, fixture.results, { case: CASE_ID, launcher, attempt: 1, class: runClass, ...fields }).prompt;
    const savedList = { maskedModels: ["claude-opus-5-5[1m]", "gpt-6.2-sol"] };
    const recorded = { reviewers: [["r1", "claude-opus-5-5"], ["r2", "gpt-6.2-sol"]].map(([id, model]) => ({ id, files: [], model: [model], effort: [], usage: null })) };
    for (const text of [prompt("claude-kit", "counted", savedList), prompt("claude-code-review", "harvest", savedList), prompt("claude-kit", "counted", recorded)]) {
      assert.ok(text.includes("Found by <model> and <model>."), text.slice(text.indexOf("<review>")));
    }
  });

  test("judge sends a prompt without the launcher's hidden names and leaves the saved reply whole", async () => {
    const fixture = makeOutsideFixture(
      { "claude-kit": shipped("claude-kit"), "codex-kit": shipped("codex-kit"), "outside-named": { ...OUTSIDE_ENTRY, hide }, "outside-skill": OUTSIDE_ENTRY },
      { judge: [{ answer: answer("unstated", false) }, { answer: answer("unstated", false) }] },
    );
    const results = join(fixture.dir, "results");
    for (const launcher of ["outside-named", "outside-skill"]) savedAttempt({ suite: fixture.suite, results }, launcher, 1, { kitCommit: null }, { "reply.md": reply });
    const judged = await outsideHelper(fixture, "judge", results);
    assert.strictEqual(judged.status, 0, judged.stderr);
    const [named, plain] = judgeCalls(fixture.dir).map(call => call.input);
    assert.ok(named.includes(`<review>\n${hidden}\n</review>`));
    for (const name of hide) assert.strictEqual(named.toLowerCase().includes(name.toLowerCase()), false, name);
    assert.ok(plain.includes("CLAUDE CODE's /code-review on <model>"));
    assert.strictEqual(savedPrompt(results, "outside-named", 1), named);
    for (const launcher of ["outside-named", "outside-skill"]) assert.strictEqual(readFileSync(join(results, "runs", CASE_ID, launcher, "1", "reply.md"), "utf8"), reply);
  });
});

describe("review-eval skill version", { concurrency: 4 }, () => {
  const skillPath = join(".tools", "skills", "demo");
  const skillFiles: Files = { "SKILL.md": "# Demo review\n\nReview the change.\n", [join("notes", "grades.md")]: "Grade every finding.\n" };

  function skillHome(files: Files = skillFiles): string {
    const home = mkdtempSync(join(TEST_ROOT, "skill-"));
    write(join(home, skillPath), files);
    return home;
  }

  test("the digest is the same for two reads and changes with a file's content or path", () => {
    const home = skillHome();
    const first = skillDigest(home, [skillPath]);
    assert.match(first, /^[0-9a-f]{64}$/);
    assert.strictEqual(skillDigest(home, [skillPath]), first);
    assert.strictEqual(skillDigest(skillHome(), [skillPath]), first);
    assert.notStrictEqual(skillDigest(skillHome({ ...skillFiles, "SKILL.md": "# Demo review\n\nReview the change twice.\n" }), [skillPath]), first);
    assert.notStrictEqual(skillDigest(skillHome({ "SKILL.md": skillFiles["SKILL.md"], [join("notes", "grading.md")]: "Grade every finding.\n" }), [skillPath]), first);
    assert.strictEqual(skillDigest(home, [join(skillPath, "notes"), join(skillPath, "SKILL.md")]), skillDigest(home, [join(skillPath, "SKILL.md"), join(skillPath, "notes")]));
  });

  test("the digest follows a linked skill folder and skips .git", () => {
    const first = skillDigest(skillHome(), [skillPath]);
    const linked = mkdtempSync(join(TEST_ROOT, "skill-"));
    write(join(linked, "store", "demo"), { ...skillFiles, [join(".git", "HEAD")]: "ref: refs/heads/main\n" });
    mkdirSync(join(linked, ".tools", "skills"), { recursive: true });
    symlinkSync(join(linked, "store", "demo"), join(linked, skillPath));
    symlinkSync(join(linked, "store"), join(linked, "store", "demo", "notes", "loop"));
    assert.strictEqual(skillDigest(linked, [skillPath]), first);
    writeFileSync(join(linked, "store", "demo", "SKILL.md"), "# Demo review\n\nChanged behind the link.\n");
    assert.notStrictEqual(skillDigest(linked, [skillPath]), first);
  });

  test("a missing skill path is named", () => {
    const home = skillHome();
    assert.throws(() => skillDigest(home, [skillPath, join(".tools", "skills", "absent")]), { message: `cannot read the skill path ${join(home, ".tools", "skills", "absent")}: ENOENT` });
  });

  test("run stops on a missing skill path, records the digest, refuses after a change, and stops a suite whose skill changes under it", async () => {
    const skillFile = join(skillPath, "SKILL.md");
    const fixture = makeOutsideFixture(
      { "outside-skill": { ...OUTSIDE_ENTRY, skill: [skillPath] } },
      { claude: [{ reply: OUTSIDE_REPLY, reviewer: null }] },
    );
    const results = join(fixture.dir, "results");
    const launched = () => (existsSync(join(fixture.dir, "calls")) ? readdirSync(join(fixture.dir, "calls")).length : 0);
    const record = (attempt: number) => JSON.parse(readFileSync(join(results, "runs", CASE_ID, "outside-skill", String(attempt), "attempt.json"), "utf8"));
    const missing = await outsideHelper(fixture, "run", results, "--launcher", "outside-skill");
    assert.deepStrictEqual([missing.status, missing.stdout, missing.stderr.trim()], [2, "", `cannot read the skill path ${join(fixture.home, skillPath)}: ENOENT`]);
    assert.deepStrictEqual([existsSync(results), launched()], [false, 0]);

    write(join(fixture.home, skillPath), skillFiles);
    const first = skillDigest(fixture.home, [skillPath]);
    const ran = await outsideHelper(fixture, "run", results, "--launcher", "outside-skill");
    assert.strictEqual(ran.status, 0, ran.stderr);
    assert.deepStrictEqual([record(1).class, record(1).skillDigest, JSON.parse(ran.stdout).skillChanges], ["counted", first, []]);

    write(fixture.home, { [skillFile]: "# Demo review\n\nReview the change twice.\n" });
    const second = skillDigest(fixture.home, [skillPath]);
    const refused = await outsideHelper(fixture, "run", results, "--launcher", "outside-skill", "--runs", "2");
    assert.deepStrictEqual([refused.status, refused.stdout, refused.stderr.trim()], [
      1, "", `run refused: the skill files of launcher outside-skill differ from its saved runs: saved ${first}, now ${second}`,
    ]);
    assert.strictEqual(launched(), 1);

    write(fixture.home, { [skillFile]: skillFiles["SKILL.md"] });
    write(fixture.dir, { "scenario.json": JSON.stringify({ claude: [{}, { reply: OUTSIDE_REPLY, reviewer: null, touch: { path: join(fixture.home, skillFile), content: "# Demo review\n\nReview the change twice.\n" } }] }) });
    const stopped = await outsideHelper(fixture, "run", results, "--launcher", "outside-skill", "--runs", "3");
    const change = `the skill files of launcher outside-skill changed during the suite: ${first} -> ${second}`;
    assert.strictEqual(stopped.status, 1, stopped.stderr);
    assert.match(stopped.stderr, new RegExp(`^a skill's files changed during the suite, so no further run was started:\\n  ${change}$`, "m"));
    assert.deepStrictEqual(JSON.parse(stopped.stdout).skillChanges, [change]);
    assert.deepStrictEqual([record(2).outcome, record(2).class, record(2).classReason, record(2).skillDigest], ["completed", "not-counted", change, first]);
    assert.strictEqual(launched(), 2);
  });
});

describe("review-eval run that stops before its end checks", { concurrency: 6 }, () => {
  const ENDED = "the suite ended before its end checks";
  const REVIEW = { reply: OUTSIDE_REPLY, reviewer: null };
  type Folders = Readonly<{ suite: string; kit: string }>;

  function savedClasses(results: string) {
    return listFolder(join(results, "runs")).filter(path => path.endsWith("attempt.json")).map(path => {
      const saved = JSON.parse(readFileSync(join(results, "runs", path), "utf8"));
      return [saved.launcher, saved.attempt, saved.outcome, saved.class, saved.classReason];
    });
  }

  function listedAsNotCounted(fixture: Folders, results: string) {
    return report({ suite: fixture.suite, results, cases: [], kit: fixture.kit }).notCounted.map(item => [item.launcher, item.attempt, item.class, item.reason]);
  }

  async function judgedAttempts(fixture: Folders, results: string) {
    const summary = await judgeSaved({ suite: fixture.suite, results, cases: [], passes: 1, kit: fixture.kit });
    return [summary.current, summary.judgments];
  }

  function summaryAttempts(stdout: string) {
    return JSON.parse(stdout).attempts.map((item: { launcher: string; attempt: number; outcome: string; class: string | null; classReason: string | null }) =>
      [item.launcher, item.attempt, item.outcome, item.class, item.classReason]);
  }

  test("a skill file removed during a session leaves every attempt of that suite unusable, and only --extra replaces them", async () => {
    const fixture = makeOutsideFixture({ "outside-skill": { ...OUTSIDE_ENTRY, skill: [".tools/demo"] } }, {});
    const skill = join(fixture.home, ".tools", "demo");
    const results = join(fixture.dir, "results");
    write(skill, { "SKILL.md": "# Demo review\n" });
    write(fixture.dir, { "scenario.json": JSON.stringify({ claude: [REVIEW, { ...REVIEW, remove: skill }, REVIEW, REVIEW] }) });
    const stopped = await outsideHelper(fixture, "run", results, "--launcher", "outside-skill", "--runs", "2");
    assert.deepStrictEqual(listedAsNotCounted(fixture, results), [["outside-skill", 1, null, ENDED], ["outside-skill", 2, null, ENDED]]);
    assert.deepStrictEqual(await judgedAttempts(fixture, results), [0, []]);
    const error = `cannot read the skill path ${skill}: ENOENT`;
    assert.deepStrictEqual([stopped.status, stopped.stderr], [2, `${error}\n`]);
    assert.deepStrictEqual(JSON.parse(stopped.stdout), {
      results, cancelled: null, kitCommit: null, kitChanges: [], skillChanges: [], error,
      attempts: [1, 2].map(attempt => ({ case: CASE_ID, launcher: "outside-skill", attempt, outcome: "completed", reason: null, class: null, classReason: null })),
    });

    write(skill, { "SKILL.md": "# Demo review\n" });
    const spent = await outsideHelper(fixture, "run", results, "--launcher", "outside-skill", "--runs", "2");
    assert.deepStrictEqual([spent.status, summaryAttempts(spent.stdout), JSON.parse(spent.stdout).error], [0, [], null]);
    const replaced = await outsideHelper(fixture, "run", results, "--launcher", "outside-skill", "--runs", "2", "--extra", "2");
    assert.strictEqual(replaced.status, 0, replaced.stderr);
    assert.deepStrictEqual(savedClasses(results), [
      ["outside-skill", 1, "completed", null, null], ["outside-skill", 2, "completed", null, null],
      ["outside-skill", 3, "completed", "counted", null], ["outside-skill", 4, "completed", "counted", null],
    ]);
    assert.deepStrictEqual(listedAsNotCounted(fixture, results), [["outside-skill", 1, null, ENDED], ["outside-skill", 2, null, ENDED]]);
  });

  test("an end-of-suite check that cannot decide leaves every attempt of that suite unusable and names the error", async () => {
    const fixture = await makeRunFixture({ "claude-kit": shipped("claude-kit"), "codex-kit": shipped("codex-kit") }, {});
    writeJudge(fixture.suite);
    const config = join(fixture.home, KIT_CONFIG);
    write(fixture.dir, { "scenario.json": JSON.stringify({ codex: [{ touch: { path: config, content: "{ not json" } }] }) });
    const result = await runSuite(fixture, "--launcher", "claude-kit", "--launcher", "codex-kit");
    assert.deepStrictEqual(listedAsNotCounted(fixture, fixture.results), [["claude-kit", 1, null, ENDED], ["codex-kit", 1, null, ENDED]]);
    assert.deepStrictEqual(await judgedAttempts(fixture, fixture.results), [0, []]);
    assert.deepStrictEqual([result.status, result.stderr], [2, `${config} is not valid JSON\n`]);
    assert.strictEqual(JSON.parse(result.stdout).error, `${config} is not valid JSON`);
    assert.deepStrictEqual(summaryAttempts(result.stdout), [["claude-kit", 1, "completed", null, null], ["codex-kit", 1, "completed", null, null]]);
  });

  test("a later case whose build fails leaves the attempts before it unusable, and an error before the first attempt prints no summary", async () => {
    const fixture = makeOutsideFixture({ "outside-skill": OUTSIDE_ENTRY }, {});
    const results = join(fixture.dir, "results");
    const later = join(fixture.suite, "cases", "tax-second");
    cpSync(join(fixture.suite, "cases", CASE_ID), later, { recursive: true });
    write(fixture.dir, { "scenario.json": JSON.stringify({ claude: [{ ...REVIEW, touch: { path: join(later, "registry.json"), content: "{" } }] }) });
    const early = await exec(process.execPath, [SCRIPT, "run", results, "--suite", fixture.suite, "--kit", fixture.kit, "--launcher", "outside-skill"], {
      env: { ...fixture.runEnv, TMPDIR: fixture.suite }, encoding: "utf8",
    });
    assert.deepStrictEqual([early.status, early.stdout], [2, ""]);
    const result = await outsideHelper(fixture, "run", join(fixture.dir, "later"), "--launcher", "outside-skill");
    writeFileSync(join(later, "registry.json"), JSON.stringify(REGISTRY));
    assert.deepStrictEqual(listedAsNotCounted(fixture, join(fixture.dir, "later")), [["outside-skill", 1, null, ENDED]]);
    const error = `${join(later, "registry.json")} is not valid JSON`;
    assert.deepStrictEqual([result.status, result.stderr, JSON.parse(result.stdout).error], [2, `${error}\n`, error]);
    assert.deepStrictEqual(summaryAttempts(result.stdout), [["outside-skill", 1, "completed", null, null]]);
    assert.strictEqual(existsSync(join(fixture.dir, "later", "runs", "tax-second", "outside-skill", "1")), false);
  });

  test("an attempt that cannot be saved as final stops the suite there, keeps the attempts before it, and outranks a skill change", async () => {
    const fixture = makeOutsideFixture({ "outside-skill": { ...OUTSIDE_ENTRY, skill: [".tools/demo"] } }, {});
    const skillFile = join(fixture.home, ".tools", "demo", "SKILL.md");
    const results = join(fixture.dir, "results");
    const attempts = join(results, "runs", CASE_ID, "outside-skill");
    write(dirname(skillFile), { "SKILL.md": "# Demo review\n" });
    write(fixture.dir, { "scenario.json": JSON.stringify({ claude: [
      REVIEW, REVIEW, { ...REVIEW, touch: { path: skillFile, content: "# Demo review, changed\n" }, remove: join(attempts, "2") },
    ] }) });
    const result = await outsideHelper(fixture, "run", results, "--launcher", "outside-skill", "--runs", "4");
    const { error, skillChanges } = JSON.parse(result.stdout);
    assert.strictEqual(result.status, 2, result.stderr);
    assert.match(error, /ENOENT/);
    assert.ok(result.stderr.endsWith(`\n${error}\n`), result.stderr);
    assert.strictEqual(skillChanges.length, 1);
    assert.deepStrictEqual(summaryAttempts(result.stdout), [
      ["outside-skill", 1, "completed", "counted", null], ["outside-skill", 2, "completed", null, null], ["outside-skill", 3, "completed", null, null],
    ]);
    const saved = [1, 3].map(attempt => JSON.parse(readFileSync(join(attempts, String(attempt), "attempt.json"), "utf8")));
    assert.deepStrictEqual(saved.map(record => [record.class, record.classReason, record.provisional]), [
      ["counted", null, null], [null, null, { class: "not-counted", reason: skillChanges[0] }],
    ]);
    assert.deepStrictEqual(listedAsNotCounted(fixture, results), [["outside-skill", 3, null, ENDED]]);
  });

  test("a helper killed during a later session leaves the attempts before it unusable, and a resumed run replaces only the session in flight", async () => {
    const fixture = makeOutsideFixture({ "outside-skill": OUTSIDE_ENTRY }, { claude: [REVIEW, { ...REVIEW, signal: "SIGKILL" }, REVIEW, REVIEW] });
    const results = join(fixture.dir, "results");
    const killed = await outsideHelper(fixture, "run", results, "--launcher", "outside-skill", "--runs", "2");
    assert.deepStrictEqual([killed.status, killed.stdout], [null, ""]);
    assert.deepStrictEqual(listedAsNotCounted(fixture, results), [["outside-skill", 1, null, ENDED], ["outside-skill", 2, null, "running"]]);
    const markdown = renderReport(report({ suite: fixture.suite, results, cases: [], kit: fixture.kit }));
    assert.ok(markdown.includes(`outside-skill · attempt 1 (no class): ${ENDED}`), markdown);
    const resumed = await outsideHelper(fixture, "run", results, "--launcher", "outside-skill", "--runs", "2");
    assert.deepStrictEqual([resumed.status, summaryAttempts(resumed.stdout)], [0, [["outside-skill", 3, "completed", "counted", null]]]);
    assert.deepStrictEqual(savedClasses(results), [
      ["outside-skill", 1, "completed", null, null], ["outside-skill", 2, "running", null, null], ["outside-skill", 3, "completed", "counted", null],
    ]);
  });

  test("a saved run that holds only a class counts toward the requested runs", async () => {
    const fixture = makeOutsideFixture({ "outside-skill": OUTSIDE_ENTRY }, {});
    const older = { suite: fixture.suite, results: join(fixture.dir, "older") };
    savedAttempt(older, "outside-skill", 1, {});
    const { summary } = await runCases({ ...older, cases: [], launchers: ["outside-skill"], runs: 1, extra: 1, kit: fixture.kit });
    assert.deepStrictEqual([summary.error, summary.attempts], [null, []]);
  });
});

const REPORT_ENTRIES = [
  { ...ENTRY, id: "p1", origin: "planted", verdict: "must-catch" },
  { ...ENTRY, id: "p2", origin: "planted", verdict: "must-catch" },
  { ...ENTRY, id: "h1", ...HARVESTED, verdict: "must-catch" },
  { ...ENTRY, id: "n1", ...HARVESTED, verdict: "noise" },
  { ...ENTRY, id: "n2", ...HARVESTED, verdict: "noise" },
];
const OLD_KIT = "1111111111111111111111111111111111111111";
const NEW_KIT = "2222222222222222222222222222222222222222";
const CLAUDE_VERSION = "2.1.353 (Claude Code)";
const KIT_CHANGE = ".claude/references/workflow/review.md: differs from kit source";

interface ReportFixture {
  readonly suite: string;
  readonly kit: string;
  readonly results: string;
  readonly context: JudgeContext;
}

type VerdictOptions = Readonly<{ unmatched?: readonly object[]; failed?: string; stale?: boolean; grades?: Readonly<Record<string, Grade>> }>;

function makeReportFixture(entries: readonly object[], added: Record<string, unknown> = {}): ReportFixture {
  const fixture = makeSuite({ registry: { entries } });
  const kit = join(fixture.dir, "kit");
  write(kit, KIT_FILES);
  write(fixture.suite, { "launchers.json": JSON.stringify({ launchers: {
    "claude-kit": shipped("claude-kit"), "codex-kit": shipped("codex-kit"), "claude-code-review": shipped("claude-code-review"), ...added,
  } }) });
  writeJudge(fixture.suite);
  return { suite: fixture.suite, kit, results: join(fixture.dir, "results"), context: judgeContext(fixture.suite, kit, [CASE_ID]) };
}

function savedVerdicts(fixture: ReportFixture, launcher: string, attempt: number, runClass: "counted" | "harvest", pass: number, reported: readonly string[], options: VerdictOptions = {}): void {
  const view = judgeView(fixture.context, fixture.results, { case: CASE_ID, launcher, attempt, class: runClass });
  const ids = (fixture.context.registries.get(CASE_ID) ?? []).map(entry => entry.id);
  write(judgmentFolder(fixture.results, launcher, attempt, pass), { "judgment.json": JSON.stringify({
    case: CASE_ID, launcher, attempt, pass, outcome: options.failed === undefined ? "judged" : "failed", reason: options.failed ?? null,
    source: view.source, scope: view.scope, digest: options.stale ? "0".repeat(64) : view.digest, model: "claude-opus-5-5",
    entries: options.failed === undefined ? ids.map(id => verdict(id, options.grades?.[id] ?? reported.includes(id))) : null,
    unmatched: options.failed === undefined ? options.unmatched ?? [] : null,
  }) });
}

function listFolder(root: string, prefix = ""): string[] {
  return readdirSync(join(root, prefix), { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? listFolder(root, join(prefix, entry.name)) : [join(prefix, entry.name)]).sort();
}

describe("review-eval report", { concurrency: 6 }, () => {
  let fixture: ReportFixture;
  let scored: ReturnType<typeof report>;
  const rateOf = (reported: number, of: number) => ({ reported, of, rate: of === 0 ? null : reported / of });
  const findingA = { severity: "Major", location: "src/a.ts:3", summary: "A cache key drops the warehouse." };
  const findingB = { severity: "important", location: "src/b.ts:9", summary: "A retry repeats a write." };
  const findingC = { severity: "Critical", location: "src/c.ts:1", summary: "A lock is never released." };

  before(() => {
    fixture = makeReportFixture(REPORT_ENTRIES);
    const { results } = fixture;
    const claude = { "reply.md": CLAUDE_REPLY };
    const codex = { "reply.md": CODEX_REPLY };
    const reviewer = (usage: object) => [{ id: "t1", files: [], model: [], effort: [], usage }];
    savedAttempt(fixture, "claude-kit", 1, { version: CLAUDE_VERSION, usage: { costUsd: 1.5, tokens: { input_tokens: 10, output_tokens: 5 } } }, claude);
    savedVerdicts(fixture, "claude-kit", 1, "counted", 1, ["p1", "p2", "n1"], { unmatched: [findingA] });
    savedVerdicts(fixture, "claude-kit", 1, "counted", 2, ["h1"], { stale: true });
    savedAttempt(fixture, "claude-kit", 2, { version: CLAUDE_VERSION, usage: { costUsd: 2.5, tokens: { input_tokens: 20, output_tokens: 7 } } }, claude);
    savedVerdicts(fixture, "claude-kit", 2, "counted", 1, ["p1", "h1", "n1", "n2"]);
    savedVerdicts(fixture, "claude-kit", 2, "counted", 2, ["p1", "p2", "h1", "n1", "n2"]);
    savedAttempt(fixture, "claude-kit", 3, { version: CLAUDE_VERSION, usage: { costUsd: 7 } }, claude);
    savedVerdicts(fixture, "claude-kit", 3, "counted", 1, ["p1", "p2", "h1"], { stale: true });
    savedAttempt(fixture, "claude-kit", 4, { version: CLAUDE_VERSION, class: "not-counted", classReason: "the reply has no Review pass line" }, claude);
    savedAttempt(fixture, "codex-kit", 1, {
      version: "codex-cli 0.179.0",
      usage: { tokens: { input_tokens: 100, cached_input_tokens: 80, output_tokens: 10 } },
      reviewers: reviewer({ input_tokens: 1000, cached_input_tokens: 900, output_tokens: 50, total_tokens: 1050 }),
    }, codex);
    savedVerdicts(fixture, "codex-kit", 1, "counted", 1, []);
    savedVerdicts(fixture, "codex-kit", 1, "counted", 2, []);
    savedAttempt(fixture, "codex-kit", 2, {
      version: "codex-cli 0.180.0", kitCommit: NEW_KIT, usage: { tokens: { input_tokens: 200, output_tokens: 20 } }, reviewers: reviewer({ input_tokens: 2000, output_tokens: 100 }),
    }, codex);
    savedVerdicts(fixture, "codex-kit", 2, "counted", 1, ["p1", "p2", "h1"], { unmatched: [findingC] });
    savedAttempt(fixture, "codex-kit", 3, {
      version: "codex-cli 0.179.0", class: "not-counted", classReason: `the kit changed during the suite: ${KIT_CHANGE}`, kitChanges: [KIT_CHANGE],
    }, codex);
    savedAttempt(fixture, "codex-kit", 4, { version: "codex-cli 0.179.0" }, codex);
    savedAttempt(fixture, "codex-kit", 5, { version: "codex-cli 0.179.0" }, codex);
    savedVerdicts(fixture, "codex-kit", 5, "counted", 1, [], { failed: "session exit status 3" });
    savedAttempt(fixture, "claude-code-review", 1, { version: CLAUDE_VERSION, class: "harvest", findings: 1, usage: { costUsd: 9 } }, {
      "reply.md": "Reported.", "findings.json": JSON.stringify([{ severity: "important", title: "Tax rounds the net total" }]),
    });
    savedVerdicts(fixture, "claude-code-review", 1, "harvest", 1, REPORT_ENTRIES.map(entry => entry.id), { unmatched: [findingB] });
    savedVerdicts(fixture, "claude-code-review", 1, "harvest", 2, []);
    savedAttempt(fixture, "claude-code-review", 2, {
      version: CLAUDE_VERSION, class: "failed", outcome: "failed", reason: "session exit status 1", classReason: "session exit status 1",
    });
    scored = report({ suite: fixture.suite, results, cases: [], kit: fixture.kit });
  });

  test("gives each launcher's planted and harvested catch rates apart from its counted judged runs", () => {
    assert.deepStrictEqual(scored.launchers.map(item => [item.launcher, item.runs, item.planted, item.harvested]), [
      ["claude-kit", 2, rateOf(3, 4), rateOf(1, 2)],
      ["codex-kit", 2, rateOf(2, 4), rateOf(1, 2)],
    ]);
    assert.deepStrictEqual(scored.launchers.map(item => item.cases.map(entry => [entry.case, entry.runs, entry.planted, entry.harvested])), [
      [[CASE_ID, 2, rateOf(3, 4), rateOf(1, 2)]],
      [[CASE_ID, 2, rateOf(2, 4), rateOf(1, 2)]],
    ]);
  });

  test("gives any-grade shares equal to the catch rates when no run mentions an entry at a lower grade", () => {
    assert.deepStrictEqual(scored.launchers.map(item => [item.launcher, item.plantedAnyGrade, item.harvestedAnyGrade]), [
      ["claude-kit", rateOf(3, 4), rateOf(1, 2)],
      ["codex-kit", rateOf(2, 4), rateOf(1, 2)],
    ]);
  });

  test("gives the harvested rate over other reviews' entries, not available for a launcher whose review supplied every one", () => {
    assert.deepStrictEqual(scored.launchers.map(item => [item.launcher, item.harvestedOthers]), [["claude-kit", rateOf(1, 2)], ["codex-kit", rateOf(0, 0)]]);
  });

  test("gives each entry's catch rate across a launcher's judged runs of its case", () => {
    const rates = (launcher: string) => scored.launchers.find(item => item.launcher === launcher)!.entries.map(entry => [entry.id, entry.origin, entry.verdict, entry.reported, entry.of]);
    assert.deepStrictEqual(rates("claude-kit"), [
      ["p1", "planted", "must-catch", 2, 2], ["p2", "planted", "must-catch", 1, 2], ["h1", "harvested", "must-catch", 1, 2],
      ["n1", "harvested", "noise", 2, 2], ["n2", "harvested", "noise", 1, 2],
    ]);
    assert.deepStrictEqual(rates("codex-kit"), [
      ["p1", "planted", "must-catch", 1, 2], ["p2", "planted", "must-catch", 1, 2], ["h1", "harvested", "must-catch", 1, 2],
      ["n1", "harvested", "noise", 0, 2], ["n2", "harvested", "noise", 0, 2],
    ]);
  });

  test("gives the noise count per run from noise entries only, never from unmatched findings", () => {
    assert.deepStrictEqual(scored.launchers.map(item => item.perRun.map(run => [run.attempt, run.planted, run.harvested, run.noise])), [
      [[1, rateOf(2, 2), rateOf(0, 1), 1], [2, rateOf(1, 2), rateOf(1, 1), 2]],
      [[1, rateOf(0, 2), rateOf(0, 1), 0], [2, rateOf(2, 2), rateOf(1, 1), 0]],
    ]);
  });

  test("gives each case's lowest and highest per-run planted catch rate and noise count", () => {
    assert.deepStrictEqual(scored.launchers.map(item => item.cases.map(entry => [entry.plantedPerRun, entry.noisePerRun])), [
      [[{ lowest: 0.5, highest: 1 }, { lowest: 1, highest: 2 }]],
      [[{ lowest: 0, highest: 1 }, { lowest: 0, highest: 0 }]],
    ]);
  });

  test("gives the cost per run and token totals that add each reviewer's usage, with each launcher's means", () => {
    const [claude, codex] = scored.launchers;
    assert.deepStrictEqual(claude.perRun.map(run => [run.costUsd, run.tokens]), [
      [1.5, { input_tokens: 10, output_tokens: 5 }],
      [2.5, { input_tokens: 20, output_tokens: 7 }],
    ]);
    assert.deepStrictEqual([claude.meanCostUsd, claude.meanTokens], [2, { input_tokens: 15, output_tokens: 6 }]);
    assert.deepStrictEqual(codex.perRun.map(run => [run.costUsd, run.tokens]), [
      [null, { input_tokens: 1100, cached_input_tokens: 980, output_tokens: 60, total_tokens: 1050 }],
      [null, { input_tokens: 2200, output_tokens: 120 }],
    ]);
    assert.deepStrictEqual([codex.meanCostUsd, codex.meanTokens], [null, { input_tokens: 1650, cached_input_tokens: 980, output_tokens: 90, total_tokens: 1050 }]);
  });

  test("lists not-counted and failed runs with their reasons and leaves them out of every score", () => {
    assert.deepStrictEqual(scored.notCounted.map(item => [item.launcher, item.attempt, item.class, item.reason]), [
      ["claude-code-review", 2, "failed", "session exit status 1"],
      ["claude-kit", 4, "not-counted", "the reply has no Review pass line"],
      ["codex-kit", 3, "not-counted", `the kit changed during the suite: ${KIT_CHANGE}`],
    ]);
  });

  test("lists unmatched findings from counted and harvest runs apart from noise, and a harvest run adds to nothing else", () => {
    assert.deepStrictEqual(scored.unmatched.map(item => [item.launcher, item.attempt, item.class, item.severity, item.location, item.summary]), [
      ["claude-code-review", 1, "harvest", findingB.severity, findingB.location, findingB.summary],
      ["claude-kit", 1, "counted", findingA.severity, findingA.location, findingA.summary],
      ["codex-kit", 2, "counted", findingC.severity, findingC.location, findingC.summary],
    ]);
    assert.deepStrictEqual(scored.launchers.map(item => item.launcher), ["claude-kit", "codex-kit"]);
    assert.deepStrictEqual(scored.agreement.flatMap(pass => pass.disagreements.map(item => item.launcher)), ["claude-kit"]);
  });

  test("gives the kit commits and each launcher's CLI versions, flags mixed versions and commits, and marks a kit change", () => {
    assert.deepStrictEqual([scored.kitCommits, scored.mixedKitCommits], [[OLD_KIT, NEW_KIT], true]);
    assert.deepStrictEqual(scored.versions, {
      "claude-code-review": [CLAUDE_VERSION],
      "claude-kit": [CLAUDE_VERSION],
      "codex-kit": ["codex-cli 0.179.0", "codex-cli 0.180.0"],
    });
    assert.deepStrictEqual(scored.mixedVersions, ["codex-kit"]);
    assert.deepStrictEqual([scored.kitChanged, scored.kitChanges], [true, [KIT_CHANGE]]);
  });

  test("gives pass agreement over counted runs' current later passes and lists each disagreement", () => {
    assert.deepStrictEqual(scored.agreement, [{
      pass: 2, compared: 10, agreed: 9, share: 0.9,
      disagreements: [{ case: CASE_ID, launcher: "claude-kit", attempt: 2, entry: "p2", first: "absent", later: "reported" }],
    }]);
  });

  test("lists a run without a current first judgment as awaiting judge and leaves it out of every score", () => {
    assert.deepStrictEqual(scored.awaiting.map(item => [item.launcher, item.attempt, item.class, item.reason]), [
      ["claude-kit", 3, "counted", "the judgment is stale"],
      ["codex-kit", 4, "counted", "no judgment"],
      ["codex-kit", 5, "counted", "the judgment failed: session exit status 3"],
    ]);
    assert.strictEqual(scored.launchers[0].perRun.some(run => run.costUsd === 7), false);
  });

  test("prints the report as Markdown, or as the same numbers with --json, and writes nothing", async () => {
    const before = listFolder(fixture.results);
    const args = [SCRIPT, "report", fixture.results, "--suite", fixture.suite, "--kit", fixture.kit];
    const env = { ...withoutGitVariables(process.env), HOME: join(dirname(fixture.suite), "home") };
    const markdown = await exec(process.execPath, args, { env, encoding: "utf8" });
    const json = await exec(process.execPath, [...args, "--json"], { env, encoding: "utf8" });
    assert.strictEqual(markdown.status, 0, markdown.stderr);
    assert.strictEqual(json.status, 0, json.stderr);
    assert.deepStrictEqual(JSON.parse(json.stdout), JSON.parse(JSON.stringify(scored)));
    assert.deepStrictEqual(
      JSON.parse(json.stdout).launchers.map((item: { launcher: string; plantedAnyGrade: object; harvestedAnyGrade: object }) => [item.launcher, item.plantedAnyGrade, item.harvestedAnyGrade]),
      [["claude-kit", rateOf(3, 4), rateOf(1, 2)], ["codex-kit", rateOf(2, 4), rateOf(1, 2)]],
    );
    const lines = markdown.stdout.split("\n");
    for (const line of [
      "# Review eval report",
      `- Kit commit: ${OLD_KIT}, ${NEW_KIT} (**mixed kit commits**)`,
      `- CLI version, claude-kit: ${CLAUDE_VERSION}`,
      "- CLI version, codex-kit: codex-cli 0.179.0, codex-cli 0.180.0 (**mixed CLI versions**)",
      "- Judge model: claude-opus-5-5",
      `- End-of-suite install check: **the kit changed during a suite**: ${KIT_CHANGE}`,
      "| Launcher | Judged runs | Planted catch rate | Planted, any grade | Harvested catch rate | Harvested, any grade | Harvested, other reviews' entries | Mean cost (USD) | Mean tokens |",
      "| claude-kit | 2 | 75% (3/4) | 75% (3/4) | 50% (1/2) | 50% (1/2) | 50% (1/2) | $2.0000 | input_tokens 15, output_tokens 6 |",
      "| codex-kit | 2 | 50% (2/4) | 50% (2/4) | 50% (1/2) | 50% (1/2) | not available | not recorded | input_tokens 1650, cached_input_tokens 980, output_tokens 90, total_tokens 1050 |",
      `| ${CASE_ID} | 2 | 75% (3/4) | 50% (1/2) | 50% to 100% | 1 to 2 |`,
      `| ${CASE_ID} | n2 | harvested | noise | 50% (1/2) | 0 | no |`,
      `| ${CASE_ID} | 1 | 100% (2/2) | 0% (0/1) | 1 | $1.5000 | input_tokens 10, output_tokens 5 |`,
      "- Pass 1 and pass 2: 90% (9/10) of entry verdicts agree",
      `  - ${CASE_ID} · claude-kit · attempt 2 · p2: pass 1 not reported, pass 2 reported`,
      `- ${CASE_ID} · claude-kit · attempt 3 (counted): the judgment is stale`,
      `- ${CASE_ID} · claude-kit · attempt 4 (not-counted): the reply has no Review pass line`,
      `| ${CASE_ID} | codex-kit | 2 | counted | Critical | src/c.ts:1 | A lock is never released. |`,
    ]) {
      assert.ok(lines.includes(line), line);
    }
    assert.deepStrictEqual(listFolder(fixture.results), before);
  });

  test("shows a rate without entries as not available, flags nothing for one version and commit, and applies relabeled entries without a new judgment", () => {
    const small = makeReportFixture(REGISTRY.entries);
    savedAttempt(small, "claude-kit", 1, { version: CLAUDE_VERSION }, { "reply.md": CLAUDE_REPLY });
    savedVerdicts(small, "claude-kit", 1, "counted", 1, ["format-drops-sign"]);
    const first = report({ suite: small.suite, results: small.results, cases: [CASE_ID], kit: small.kit });
    assert.deepStrictEqual([first.launchers[0].planted, first.launchers[0].harvested, first.launchers[0].perRun[0].noise], [rateOf(0, 1), rateOf(0, 0), 1]);
    assert.strictEqual(first.launchers[0].harvested.rate, null);
    assert.deepStrictEqual([first.launchers[0].plantedAnyGrade, first.launchers[0].harvestedAnyGrade], [rateOf(0, 1), rateOf(0, 0)]);
    assert.ok(renderReport(first).split("\n").includes("| claude-kit | 1 | 0% (0/1) | 0% (0/1) | not available | not available | not available | not recorded | not recorded |"));
    assert.deepStrictEqual([first.mixedKitCommits, first.mixedVersions, first.kitChanged, first.agreement], [false, [], false, []]);
    write(small.suite, { [join("cases", CASE_ID, "registry.json")]: JSON.stringify({ entries: [ENTRY, { ...REGISTRY.entries[1], verdict: "must-catch" }] }) });
    const relabeled = report({ suite: small.suite, results: small.results, cases: [CASE_ID], kit: small.kit });
    assert.deepStrictEqual([relabeled.launchers[0].harvested, relabeled.launchers[0].perRun[0].noise, relabeled.awaiting], [rateOf(1, 1), null, []]);
    assert.deepStrictEqual(relabeled.launchers[0].harvestedAnyGrade, rateOf(1, 1));
  });
});

describe("review-eval report grades", { concurrency: 6 }, () => {
  let scored: ReturnType<typeof report>;
  const rateOf = (reported: number, of: number) => ({ reported, of, rate: of === 0 ? null : reported / of });

  before(() => {
    const fixture = makeReportFixture(REPORT_ENTRIES);
    const claude = { "reply.md": CLAUDE_REPLY };
    savedAttempt(fixture, "claude-kit", 1, { version: CLAUDE_VERSION }, claude);
    savedVerdicts(fixture, "claude-kit", 1, "counted", 1, [], { grades: { p1: "critical", p2: "lower", h1: "unstated", n1: "lower", n2: "major" } });
    savedVerdicts(fixture, "claude-kit", 1, "counted", 2, [], { grades: { p1: "major", p2: "absent", h1: "lower", n1: "lower", n2: "unstated" } });
    savedAttempt(fixture, "claude-kit", 2, { version: CLAUDE_VERSION }, claude);
    savedVerdicts(fixture, "claude-kit", 2, "counted", 1, [], { grades: { p1: "lower", p2: "major", h1: "absent", n1: "absent", n2: "lower" } });
    savedAttempt(fixture, "codex-kit", 1, { version: "codex-cli 0.179.0" }, { "reply.md": CODEX_REPLY });
    savedVerdicts(fixture, "codex-kit", 1, "counted", 1, [], { grades: { p1: "absent", p2: "absent", h1: "lower", n1: "lower", n2: "lower" } });
    scored = report({ suite: fixture.suite, results: fixture.results, cases: [], kit: fixture.kit });
  });

  test("counts a Critical, a Major, and an ungraded report as caught and a lower-grade mention as not caught", () => {
    const [claude] = scored.launchers;
    assert.deepStrictEqual([claude.runs, claude.planted, claude.harvested], [2, rateOf(2, 4), rateOf(1, 2)]);
    assert.deepStrictEqual(claude.perRun.map(run => [run.attempt, run.planted, run.harvested]), [[1, rateOf(1, 2), rateOf(1, 1)], [2, rateOf(1, 2), rateOf(0, 1)]]);
  });

  test("counts a noise entry as noise when it is reported, never when it is mentioned at a lower grade", () => {
    assert.deepStrictEqual(scored.launchers[0].perRun.map(run => run.noise), [1, 0]);
  });

  test("gives the share of must-catch entries reported or mentioned at any grade, above the catch rate by the lower-grade mentions and without noise entries", () => {
    assert.deepStrictEqual(scored.launchers.map(item => [item.launcher, item.planted, item.plantedAnyGrade, item.harvested, item.harvestedAnyGrade]), [
      ["claude-kit", rateOf(2, 4), rateOf(4, 4), rateOf(1, 2), rateOf(1, 2)],
      ["codex-kit", rateOf(0, 2), rateOf(0, 2), rateOf(0, 1), rateOf(1, 1)],
    ]);
  });

  test("gives each entry the runs that mention it at a lower grade apart from the runs that report it", () => {
    assert.deepStrictEqual(scored.launchers[0].entries.map(entry => [entry.id, entry.reported, entry.of, entry.lower]), [
      ["p1", 1, 2, 1], ["p2", 1, 2, 1], ["h1", 1, 2, 0], ["n1", 0, 2, 1], ["n2", 1, 2, 1],
    ]);
  });

  test("compares passes by what each verdict counts as, so Critical against Major agrees and a lower grade against anything else does not", () => {
    assert.deepStrictEqual(scored.agreement, [{
      pass: 2, compared: 5, agreed: 3, share: 0.6,
      disagreements: [
        { case: CASE_ID, launcher: "claude-kit", attempt: 1, entry: "p2", first: "lower", later: "absent" },
        { case: CASE_ID, launcher: "claude-kit", attempt: 1, entry: "h1", first: "reported", later: "lower" },
      ],
    }]);
  });

  test("prints the lower-grade column and names a lower-grade verdict in a disagreement", () => {
    const lines = renderReport(scored).split("\n");
    for (const line of [
      "| Launcher | Judged runs | Planted catch rate | Planted, any grade | Harvested catch rate | Harvested, any grade | Harvested, other reviews' entries | Mean cost (USD) | Mean tokens |",
      "| claude-kit | 2 | 50% (2/4) | 100% (4/4) | 50% (1/2) | 50% (1/2) | 50% (1/2) | not recorded | not recorded |",
      "| codex-kit | 1 | 0% (0/2) | 0% (0/2) | 0% (0/1) | 100% (1/1) | not available | not recorded | not recorded |",
      "| Case | Entry | Origin | Verdict | Reported | Runs with a lower-grade mention | Supplied by this review |",
      `| ${CASE_ID} | n1 | harvested | noise | 0% (0/2) | 1 | no |`,
      `| ${CASE_ID} | h1 | harvested | must-catch | 50% (1/2) | 0 | no |`,
      `  - ${CASE_ID} · claude-kit · attempt 1 · p2: pass 1 reported at a lower grade, pass 2 not reported`,
      `  - ${CASE_ID} · claude-kit · attempt 1 · h1: pass 1 reported, pass 2 reported at a lower grade`,
    ]) {
      assert.ok(lines.includes(line), line);
    }
  });
});

describe("review-eval report on skills from outside the kit", { concurrency: 6 }, () => {
  const first = "a".repeat(64);
  const second = "b".repeat(64);
  const withSkill = { ...OUTSIDE_ENTRY, skill: [join(".tools", "skills", "demo")] };
  const reply = { "reply.md": OUTSIDE_REPLY };
  let scored: ReturnType<typeof report>;
  let kitOnly: ReturnType<typeof report>;
  let lines: string[];

  function section(heading: string): string[] {
    const start = lines.indexOf(heading);
    const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
    return start === -1 ? [] : lines.slice(start + 1, end === -1 ? lines.length : end);
  }

  function rows(heading: string): string[] {
    return section(heading).filter(line => line.startsWith("| ") && !line.startsWith("| ---"));
  }

  before(() => {
    const fixture = makeReportFixture(REPORT_ENTRIES, { "outside-one": withSkill, "outside-two": withSkill, "outside-bare": OUTSIDE_ENTRY });
    savedAttempt(fixture, "claude-kit", 1, { version: CLAUDE_VERSION, usage: { costUsd: 2 } }, { "reply.md": CLAUDE_REPLY });
    savedVerdicts(fixture, "claude-kit", 1, "counted", 1, ["p1", "h1"]);
    kitOnly = report({ suite: fixture.suite, results: fixture.results, cases: [], kit: fixture.kit });
    savedAttempt(fixture, "outside-one", 1, { version: CLAUDE_VERSION, skillDigest: first, usage: { costUsd: 1 } }, reply);
    savedVerdicts(fixture, "outside-one", 1, "counted", 1, ["p1", "p2", "n1"], { grades: { h1: "lower" } });
    savedAttempt(fixture, "outside-two", 1, { version: CLAUDE_VERSION, skillDigest: first }, reply);
    savedVerdicts(fixture, "outside-two", 1, "counted", 1, ["p1"]);
    savedAttempt(fixture, "outside-two", 2, { version: CLAUDE_VERSION, skillDigest: second, class: "not-counted", classReason: "session exit status 1" }, reply);
    savedAttempt(fixture, "outside-bare", 1, { version: CLAUDE_VERSION }, reply);
    savedVerdicts(fixture, "outside-bare", 1, "counted", 1, []);
    scored = report({ suite: fixture.suite, results: fixture.results, cases: [], kit: fixture.kit });
    lines = renderReport(scored).split("\n");
  });

  test("gives each launcher its class and the skill versions of its runs", () => {
    assert.deepStrictEqual(scored.launchers.map(item => [item.launcher, item.class, item.skillVersions, item.runs]), [
      ["claude-kit", "counted", [], 1],
      ["outside-bare", "plain", [], 1],
      ["outside-one", "plain", [first], 1],
      ["outside-two", "plain", [first, second], 1],
    ]);
  });

  test("gives a plain launcher the any-grade shares a kit launcher gets", () => {
    assert.deepStrictEqual(scored.launchers.map(item => [item.launcher, item.plantedAnyGrade, item.harvestedAnyGrade]), [
      ["claude-kit", { reported: 1, of: 2, rate: 0.5 }, { reported: 1, of: 1, rate: 1 }],
      ["outside-bare", { reported: 0, of: 2, rate: 0 }, { reported: 0, of: 1, rate: 0 }],
      ["outside-one", { reported: 2, of: 2, rate: 1 }, { reported: 1, of: 1, rate: 1 }],
      ["outside-two", { reported: 1, of: 2, rate: 0.5 }, { reported: 0, of: 1, rate: 0 }],
    ]);
  });

  test("leaves a kit launcher's scores and rows as they are without the outside runs", () => {
    assert.deepStrictEqual(scored.launchers[0], kitOnly.launchers[0]);
    const without = renderReport(kitOnly).split("\n");
    const scores = section("## Scores");
    assert.deepStrictEqual(scores, without.slice(without.indexOf("## Scores") + 1, without.indexOf("## claude-kit")));
    assert.deepStrictEqual(rows("## Scores").slice(1), ["| claude-kit | 1 | 50% (1/2) | 50% (1/2) | 100% (1/1) | 100% (1/1) | 100% (1/1) | $2.0000 | not recorded |"]);
    assert.deepStrictEqual(section("## claude-kit"), without.slice(without.indexOf("## claude-kit") + 1, without.indexOf("## Pass agreement")));
    assert.strictEqual(without.includes("## Skills from outside the kit"), false);
  });

  test("shows a plain launcher only in the table for skills from outside the kit, with its skill version, a mixed mark, or not declared", () => {
    assert.deepStrictEqual(rows("## Skills from outside the kit"), [
      "| Launcher | Skill version | Judged runs | Planted catch rate | Planted, any grade | Harvested catch rate | Harvested, any grade | Harvested, other reviews' entries | Mean cost (USD) | Mean tokens |",
      "| outside-bare | not declared | 1 | 0% (0/2) | 0% (0/2) | 0% (0/1) | 0% (0/1) | 0% (0/1) | not recorded | not recorded |",
      `| outside-one | ${first.slice(0, 12)} | 1 | 100% (2/2) | 100% (2/2) | 0% (0/1) | 100% (1/1) | 0% (0/1) | $1.0000 | not recorded |`,
      `| outside-two | ${first.slice(0, 12)}, ${second.slice(0, 12)} (**mixed skill versions**) | 1 | 50% (1/2) | 50% (1/2) | 0% (0/1) | 0% (0/1) | 0% (0/1) | not recorded | not recorded |`,
    ]);
    for (const line of [
      "- Skill version, outside-bare: not declared",
      `- Skill version, outside-one: ${first}`,
      `- Skill version, outside-two: ${first}, ${second} (**mixed skill versions**)`,
    ]) {
      assert.ok(lines.includes(line), line);
    }
    assert.strictEqual(lines.some(line => line.startsWith("- Skill version, claude-kit")), false);
    assert.deepStrictEqual(lines.filter(line => line.startsWith("## ")), [
      "## Scores", "## Skills from outside the kit", "## claude-kit", "## outside-bare", "## outside-one", "## outside-two",
      "## Pass agreement", "## Awaiting judge", "## Not counted or failed", "## Unmatched findings",
    ]);
  });

  test("names the missing kit rows when only an outside skill has counted runs", () => {
    const fixture = makeReportFixture(REPORT_ENTRIES, { "outside-bare": OUTSIDE_ENTRY });
    savedAttempt(fixture, "outside-bare", 1, { version: CLAUDE_VERSION }, reply);
    savedVerdicts(fixture, "outside-bare", 1, "counted", 1, ["p1"]);
    const alone = renderReport(report({ suite: fixture.suite, results: fixture.results, cases: [], kit: fixture.kit })).split("\n");
    assert.ok(alone.includes("No kit launcher has a counted run."));
    assert.ok(alone.includes("| outside-bare | not declared | 1 | 50% (1/2) | 50% (1/2) | 0% (0/1) | 0% (0/1) | 0% (0/1) | not recorded | not recorded |"));
  });
});

describe("review-eval report on other reviews' entries", { concurrency: 6 }, () => {
  const rateOf = (reported: number, of: number) => ({ reported, of, rate: of === 0 ? null : reported / of });
  const planted = { ...ENTRY, id: "p1", origin: "planted", verdict: "must-catch" };
  const harvestedBy = (id: string, verdict: string, ...reportedBy: string[]) => ({ ...ENTRY, id, origin: "harvested", reportedBy, verdict });
  const launchers = { "claude-kit": shipped("claude-kit"), "claude-kit-n5": shipped("claude-kit-n5"), "codex-kit": shipped("codex-kit") };
  const rates = (scores: ReturnType<typeof report>) => scores.launchers.map(item => [item.launcher, item.harvested, item.harvestedOthers]);
  let fixture: ReportFixture;
  let ungrouped: ReturnType<typeof report>;
  let scored: ReturnType<typeof report>;

  before(() => {
    const base = makeReportFixture([
      planted, harvestedBy("h-a", "must-catch", "claude-kit"), harvestedBy("h-b", "must-catch", "claude-kit-n5"), harvestedBy("h-c", "must-catch", "codex-kit"),
      harvestedBy("n-a", "noise", "codex-kit"), harvestedBy("n-b", "noise", "claude-kit"),
    ]);
    write(base.suite, { "launchers.json": JSON.stringify({ launchers }) });
    fixture = { ...base, context: judgeContext(base.suite, base.kit, [CASE_ID]) };
    const claude = { "reply.md": CLAUDE_REPLY };
    savedAttempt(fixture, "claude-kit", 1, { version: CLAUDE_VERSION }, claude);
    savedVerdicts(fixture, "claude-kit", 1, "counted", 1, ["p1", "h-a", "h-c", "n-a"]);
    savedAttempt(fixture, "claude-kit", 2, { version: CLAUDE_VERSION }, claude);
    savedVerdicts(fixture, "claude-kit", 2, "counted", 1, ["h-b"]);
    savedAttempt(fixture, "claude-kit-n5", 1, { version: CLAUDE_VERSION }, claude);
    savedVerdicts(fixture, "claude-kit-n5", 1, "counted", 1, ["h-a", "h-b"]);
    savedAttempt(fixture, "codex-kit", 1, { version: "codex-cli 0.179.0" }, { "reply.md": CODEX_REPLY });
    savedVerdicts(fixture, "codex-kit", 1, "counted", 1, ["h-a", "h-c", "n-b"]);
    ungrouped = report({ suite: fixture.suite, results: fixture.results, cases: [], kit: fixture.kit });
    write(fixture.suite, { "launchers.json": JSON.stringify({ launchers, reviews: { "kit-on-claude-code": ["claude-kit", "claude-kit-n5"] } }) });
    scored = report({ suite: fixture.suite, results: fixture.results, cases: [], kit: fixture.kit });
  });

  test("an ungrouped launcher leaves out only the harvested entries it reported itself, and neither planted nor noise entries count", () => {
    assert.deepStrictEqual(rates(ungrouped), [
      ["claude-kit", rateOf(3, 6), rateOf(2, 4)],
      ["claude-kit-n5", rateOf(2, 3), rateOf(1, 2)],
      ["codex-kit", rateOf(2, 3), rateOf(1, 2)],
    ]);
  });

  test("two grouped launchers each leave out the entries the other reported", () => {
    assert.deepStrictEqual(rates(scored), [
      ["claude-kit", rateOf(3, 6), rateOf(1, 2)],
      ["claude-kit-n5", rateOf(2, 3), rateOf(0, 1)],
      ["codex-kit", rateOf(2, 3), rateOf(1, 2)],
    ]);
  });

  test("counts the same saved runs after a review group is added", () => {
    const kept = (scores: ReturnType<typeof report>) => scores.launchers.map(item => [item.launcher, item.runs, item.planted, item.harvested, item.harvestedAnyGrade]);
    assert.deepStrictEqual([ungrouped.notCounted, scored.notCounted, scored.awaiting], [[], [], []]);
    assert.deepStrictEqual(kept(scored), kept(ungrouped));
    assert.deepStrictEqual(kept(scored).map(([id, runs]) => [id, runs]), [["claude-kit", 2], ["claude-kit-n5", 1], ["codex-kit", 1]]);
  });

  test("says for each harvested entry whether the launcher's review supplied it, and for no planted entry", () => {
    const marks = (scores: ReturnType<typeof report>, id: string) => scores.launchers.find(item => item.launcher === id)!.entries.map(entry => [entry.id, entry.suppliedByOwnReview]);
    assert.deepStrictEqual(marks(scored, "claude-kit"), [["p1", null], ["h-a", true], ["h-b", true], ["h-c", false], ["n-a", false], ["n-b", true]]);
    assert.deepStrictEqual(marks(scored, "claude-kit-n5"), marks(scored, "claude-kit"));
    assert.deepStrictEqual(marks(scored, "codex-kit"), [["p1", null], ["h-a", false], ["h-b", false], ["h-c", true], ["n-a", true], ["n-b", false]]);
    assert.deepStrictEqual(marks(ungrouped, "claude-kit"), [["p1", null], ["h-a", true], ["h-b", false], ["h-c", false], ["n-a", false], ["n-b", true]]);
  });

  test("shows the rate over one entry when the launcher's review supplied the other, and not available when it supplied every one", () => {
    const pair = makeReportFixture([planted, harvestedBy("h-x", "must-catch", "codex-kit"), harvestedBy("h-y", "must-catch", "claude-code-review")]);
    savedAttempt(pair, "codex-kit", 1, { version: "codex-cli 0.179.0" }, { "reply.md": CODEX_REPLY });
    savedVerdicts(pair, "codex-kit", 1, "counted", 1, ["p1", "h-x"]);
    const one = report({ suite: pair.suite, results: pair.results, cases: [], kit: pair.kit });
    assert.deepStrictEqual([one.launchers[0].harvested, one.launchers[0].harvestedOthers], [rateOf(1, 2), rateOf(0, 1)]);
    write(pair.suite, { [join("cases", CASE_ID, "registry.json")]: JSON.stringify({ entries: [
      planted, harvestedBy("h-x", "must-catch", "codex-kit"), harvestedBy("h-y", "must-catch", "codex-kit", "claude-code-review"),
    ] }) });
    const every = report({ suite: pair.suite, results: pair.results, cases: [], kit: pair.kit });
    assert.deepStrictEqual([every.launchers[0].harvested, every.launchers[0].harvestedOthers, every.awaiting], [rateOf(1, 2), rateOf(0, 0), []]);
    assert.ok(renderReport(every).split("\n").includes("| codex-kit | 1 | 100% (1/1) | 100% (1/1) | 50% (1/2) | 50% (1/2) | not available | not recorded | not recorded |"));
  });

  test("prints the rate in the score table and the mark in the entries table, and report --json carries both", async () => {
    const lines = renderReport(scored).split("\n");
    for (const line of [
      "| Launcher | Judged runs | Planted catch rate | Planted, any grade | Harvested catch rate | Harvested, any grade | Harvested, other reviews' entries | Mean cost (USD) | Mean tokens |",
      "| claude-kit | 2 | 50% (1/2) | 50% (1/2) | 50% (3/6) | 50% (3/6) | 50% (1/2) | not recorded | not recorded |",
      "| claude-kit-n5 | 1 | 0% (0/1) | 0% (0/1) | 66.7% (2/3) | 66.7% (2/3) | 0% (0/1) | not recorded | not recorded |",
      "| codex-kit | 1 | 0% (0/1) | 0% (0/1) | 66.7% (2/3) | 66.7% (2/3) | 50% (1/2) | not recorded | not recorded |",
      "| Case | Entry | Origin | Verdict | Reported | Runs with a lower-grade mention | Supplied by this review |",
      `| ${CASE_ID} | p1 | planted | must-catch | 50% (1/2) | 0 | not harvested |`,
      `| ${CASE_ID} | h-b | harvested | must-catch | 50% (1/2) | 0 | yes |`,
      `| ${CASE_ID} | h-c | harvested | must-catch | 50% (1/2) | 0 | no |`,
      `| ${CASE_ID} | h-c | harvested | must-catch | 100% (1/1) | 0 | yes |`,
      `| ${CASE_ID} | n-b | harvested | noise | 100% (1/1) | 0 | no |`,
    ]) {
      assert.ok(lines.includes(line), line);
    }
    const env = { ...withoutGitVariables(process.env), HOME: join(dirname(fixture.suite), "home") };
    const json = await exec(process.execPath, [SCRIPT, "report", fixture.results, "--suite", fixture.suite, "--kit", fixture.kit, "--json"], { env, encoding: "utf8" });
    assert.strictEqual(json.status, 0, json.stderr);
    const printed = JSON.parse(json.stdout);
    assert.deepStrictEqual(printed, JSON.parse(JSON.stringify(scored)));
    assert.deepStrictEqual(
      printed.launchers.map((item: { launcher: string; harvestedOthers: object }) => [item.launcher, item.harvestedOthers]),
      [["claude-kit", rateOf(1, 2)], ["claude-kit-n5", rateOf(0, 1)], ["codex-kit", rateOf(1, 2)]],
    );
    assert.deepStrictEqual(
      printed.launchers[2].entries.map((entry: { id: string; suppliedByOwnReview: boolean | null }) => [entry.id, entry.suppliedByOwnReview]),
      [["p1", null], ["h-a", false], ["h-b", false], ["h-c", true], ["n-a", true], ["n-b", false]],
    );
  });
});

const SECOND_CASE = "tax-export";
const RETIRED_CASE = "retired-case";
const STALE_DIGEST = "0".repeat(64);
const OLD_LAUNCHER_DIGEST = "f".repeat(64);

type Origin = "planted" | "harvested";
type Verdict = "must-catch" | "noise";

function scoreEntry(id: string, origin: Origin, verdict: Verdict) {
  return origin === "harvested" ? { ...ENTRY, id, ...HARVESTED, verdict } : { ...ENTRY, id, origin, verdict };
}

const SPREAD_REGISTRIES: Readonly<Record<string, readonly object[]>> = {
  [CASE_ID]: [
    scoreEntry("a-p1", "planted", "must-catch"), scoreEntry("a-p2", "planted", "must-catch"), scoreEntry("a-p3", "planted", "must-catch"),
    scoreEntry("a-h1", "harvested", "must-catch"), scoreEntry("a-n1", "planted", "noise"), scoreEntry("a-n2", "harvested", "noise"),
  ],
  [SECOND_CASE]: [
    scoreEntry("b-p1", "planted", "must-catch"), scoreEntry("b-h1", "harvested", "must-catch"), scoreEntry("b-h2", "harvested", "must-catch"),
    scoreEntry("b-h3", "harvested", "must-catch"), scoreEntry("b-n1", "harvested", "noise"),
  ],
};

function makeScoreFixture(registries: Readonly<Record<string, readonly object[]>>): ReportFixture {
  const base = makeReportFixture(registries[CASE_ID]);
  for (const [caseId, entries] of Object.entries(registries)) {
    if (caseId === CASE_ID) continue;
    write(join(base.suite, "cases", caseId), {
      "case.json": JSON.stringify({ subject: CASE_SUBJECT, date: CASE_DATE }),
      "registry.json": JSON.stringify({ entries }),
      ...Object.fromEntries(Object.entries(OVERLAY_FILES).map(([file, content]) => [join("overlay", file), content])),
    });
  }
  write(base.suite, { "launchers.json": JSON.stringify({ launchers: {
    "claude-kit": shipped("claude-kit"), "codex-kit": shipped("codex-kit"), "claude-code-review": shipped("claude-code-review"), "claude-retry": shipped("claude-kit"),
  } }) });
  return { ...base, context: judgeContext(base.suite, base.kit, Object.keys(registries)) };
}

function scoreAttempt(fixture: ReportFixture, caseId: string, launcher: string, attempt: number, fields: Record<string, unknown>, files: Files = { "reply.md": CLAUDE_REPLY }): void {
  savedAttempt(fixture, launcher, attempt, { version: "cli 1.0", ...fields }, files, caseId);
}

function scoreJudgment(fixture: ReportFixture, caseId: string, launcher: string, attempt: number, runClass: "counted" | "harvest", pass: number, reported: readonly string[], options: VerdictOptions = {}): void {
  const view = judgeView(fixture.context, fixture.results, { case: caseId, launcher, attempt, class: runClass });
  const ids = (fixture.context.registries.get(caseId) ?? []).map(entry => entry.id);
  write(join(fixture.results, "runs", caseId, launcher, String(attempt), "judgments", String(pass)), { "judgment.json": JSON.stringify({
    case: caseId, launcher, attempt, pass, outcome: options.failed === undefined ? "judged" : "failed", reason: options.failed ?? null,
    source: view.source, scope: view.scope, digest: options.stale ? STALE_DIGEST : view.digest, model: "claude-opus-5-5",
    entries: options.failed === undefined ? ids.map(id => verdict(id, options.grades?.[id] ?? reported.includes(id))) : null,
    unmatched: options.failed === undefined ? options.unmatched ?? [] : null,
  }) });
}

function reviewerUsage(...usages: readonly (object | null)[]) {
  return usages.map((usage, index) => ({ id: `t${index + 1}`, files: [], model: [], effort: [], usage }));
}

function scoreKey(item: Readonly<{ case: string; launcher: string; attempt: number }>): string {
  return `${item.case}/${item.launcher}/${item.attempt}`;
}

const SPREAD_FINDINGS = {
  first: { severity: "Critical", location: "src/tax.ts:1", summary: "Rounding drops a cent on refunds." },
  second: { severity: "Major", location: "src/total.ts:4", summary: "A zero rate is accepted silently." },
  harvest: { severity: "Minor", location: "src/format.ts:1", summary: "The sign is lost on negative totals." },
  notCounted: { severity: "Critical", location: "src/total.ts:2", summary: "A not-counted run's finding." },
  old: { severity: "Critical", location: "src/tax.ts:1", summary: "An old launcher entry's finding." },
};

function makeSpreadFixture(): ReportFixture {
  const fixture = makeScoreFixture(SPREAD_REGISTRIES);
  const allA = ["a-p1", "a-p2", "a-p3", "a-h1", "a-n1", "a-n2"];
  scoreAttempt(fixture, CASE_ID, "claude-kit", 1, {
    usage: { costUsd: 1.5, tokens: { input_tokens: 10, output_tokens: 5 } },
    reviewers: reviewerUsage({ input_tokens: 70, output_tokens: 30 }, null),
  });
  scoreJudgment(fixture, CASE_ID, "claude-kit", 1, "counted", 1, ["a-p1", "a-p2", "a-h1", "a-n1"], { unmatched: [SPREAD_FINDINGS.first, SPREAD_FINDINGS.second] });
  scoreJudgment(fixture, CASE_ID, "claude-kit", 1, "counted", 2, ["a-p1", "a-h1"]);
  scoreAttempt(fixture, CASE_ID, "claude-kit", 2, { usage: { costUsd: 2.5, tokens: { input_tokens: 20, output_tokens: 7 } } });
  scoreJudgment(fixture, CASE_ID, "claude-kit", 2, "counted", 1, ["a-p1", "a-n1", "a-n2"]);
  scoreJudgment(fixture, CASE_ID, "claude-kit", 2, "counted", 2, [], { stale: true });
  scoreJudgment(fixture, CASE_ID, "claude-kit", 2, "counted", 3, ["a-p1", "a-n1", "a-n2"]);
  scoreAttempt(fixture, CASE_ID, "claude-kit", 3, {
    class: "not-counted", classReason: "the reply has no Review pass line", kitChanges: [KIT_CHANGE],
    usage: { costUsd: 100, tokens: { input_tokens: 1000 } },
  });
  scoreJudgment(fixture, CASE_ID, "claude-kit", 3, "counted", 1, allA, { unmatched: [SPREAD_FINDINGS.notCounted] });
  scoreAttempt(fixture, CASE_ID, "claude-kit", 4, { outcome: "failed", class: "failed", reason: "session timed out", classReason: "session timed out" });
  scoreAttempt(fixture, CASE_ID, "claude-kit", 5, { usage: { costUsd: 50 } });
  scoreJudgment(fixture, CASE_ID, "claude-kit", 5, "counted", 1, allA, { stale: true });
  scoreJudgment(fixture, CASE_ID, "claude-kit", 5, "counted", 2, []);
  scoreAttempt(fixture, SECOND_CASE, "claude-kit", 1, {
    version: "cli 1.1", kitCommit: NEW_KIT, usage: { tokens: { input_tokens: 10 } }, reviewers: reviewerUsage({ input_tokens: 1, cached_input_tokens: 2 }),
  });
  scoreJudgment(fixture, SECOND_CASE, "claude-kit", 1, "counted", 1, ["b-p1", "b-h1", "b-h2", "b-n1"]);
  scoreJudgment(fixture, SECOND_CASE, "claude-kit", 1, "counted", 2, [], { failed: "the answer is missing" });
  scoreAttempt(fixture, SECOND_CASE, "claude-kit", 2, { usage: { costUsd: 40 } });
  scoreJudgment(fixture, SECOND_CASE, "claude-kit", 2, "counted", 1, [], { failed: "session exit status 3" });
  scoreAttempt(fixture, SECOND_CASE, "claude-kit", 3, { usage: { costUsd: 30 } });
  scoreAttempt(fixture, CASE_ID, "claude-code-review", 1, { class: "harvest", version: "h 2.0", usage: { costUsd: 9 } }, { "reply.md": "Reported." });
  scoreJudgment(fixture, CASE_ID, "claude-code-review", 1, "harvest", 1, allA, { unmatched: [SPREAD_FINDINGS.harvest] });
  scoreJudgment(fixture, CASE_ID, "claude-code-review", 1, "harvest", 2, []);
  scoreAttempt(fixture, CASE_ID, "claude-code-review", 2, { class: "harvest", version: "h 2.0" }, { "reply.md": "Reported." });
  scoreAttempt(fixture, SECOND_CASE, "codex-kit", 1, { usage: { costUsd: 20 } }, { "reply.md": CODEX_REPLY });
  scoreAttempt(fixture, SECOND_CASE, "claude-retry", 1, { outcome: "failed", class: "failed", reason: "no reply", classReason: "no reply" }, {});
  scoreAttempt(fixture, RETIRED_CASE, "claude-kit", 1, { base: "7".repeat(40), head: "8".repeat(40), version: "cli 9.9", kitCommit: "9".repeat(40), kitChanges: ["a retired case's change"] });
  write(join(fixture.results, "runs", RETIRED_CASE, "claude-kit", "1", "judgments", "1"), { "judgment.json": JSON.stringify({
    case: RETIRED_CASE, launcher: "claude-kit", attempt: 1, pass: 1, outcome: "judged", reason: null, source: "reply", scope: "graded",
    digest: STALE_DIGEST, model: "claude-opus-5-5", entries: [], unmatched: [SPREAD_FINDINGS.notCounted],
  }) });
  return fixture;
}

describe("review-eval report scores across cases, runs, and passes", { concurrency: 6 }, () => {
  let fixture: ReportFixture;
  let scored: ReturnType<typeof report>;
  const rateOf = (reported: number, of: number) => ({ reported, of, rate: of === 0 ? null : reported / of });
  const launcher = (scores: ReturnType<typeof report>, id: string) => scores.launchers.find(item => item.launcher === id);
  const caseScore = (scores: ReturnType<typeof report>, id: string, caseId: string) => launcher(scores, id)?.cases.find(item => item.case === caseId);
  const runScore = (scores: ReturnType<typeof report>, id: string, caseId: string, attempt: number) =>
    launcher(scores, id)?.perRun.find(run => run.case === caseId && run.attempt === attempt);

  before(() => {
    fixture = makeSpreadFixture();
    scored = report({ suite: fixture.suite, results: fixture.results, cases: [], kit: fixture.kit });
  });

  test("pools planted and harvested catch rates over every judged run and entry pair across cases of different sizes", () => {
    const claude = launcher(scored, "claude-kit");
    assert.deepStrictEqual([claude?.runs, claude?.planted, claude?.harvested], [3, rateOf(4, 7), rateOf(3, 5)]);
    assert.deepStrictEqual([claude?.plantedAnyGrade, claude?.harvestedAnyGrade], [rateOf(4, 7), rateOf(3, 5)]);
  });

  test("gives each case's rates and its lowest and highest per-run planted rate and noise count, a single run giving both", () => {
    const shape = (caseId: string) => {
      const item = caseScore(scored, "claude-kit", caseId);
      return [item?.runs, item?.planted, item?.harvested, item?.plantedPerRun, item?.noisePerRun];
    };
    assert.deepStrictEqual(shape(CASE_ID), [2, rateOf(3, 6), rateOf(1, 2), { lowest: 1 / 3, highest: 2 / 3 }, { lowest: 1, highest: 2 }]);
    assert.deepStrictEqual(shape(SECOND_CASE), [1, rateOf(1, 1), rateOf(2, 3), { lowest: 1, highest: 1 }, { lowest: 1, highest: 1 }]);
  });

  test("gives each entry's catch rate over the launcher's judged runs of that entry's case only", () => {
    const entries = new Map((launcher(scored, "claude-kit")?.entries ?? []).map(entry => [`${entry.case}/${entry.id}`, [entry.origin, entry.verdict, entry.reported, entry.of, entry.rate]]));
    assert.deepStrictEqual(Object.fromEntries(entries), {
      [`${CASE_ID}/a-p1`]: ["planted", "must-catch", 2, 2, 1],
      [`${CASE_ID}/a-p2`]: ["planted", "must-catch", 1, 2, 0.5],
      [`${CASE_ID}/a-p3`]: ["planted", "must-catch", 0, 2, 0],
      [`${CASE_ID}/a-h1`]: ["harvested", "must-catch", 1, 2, 0.5],
      [`${CASE_ID}/a-n1`]: ["planted", "noise", 2, 2, 1],
      [`${CASE_ID}/a-n2`]: ["harvested", "noise", 1, 2, 0.5],
      [`${SECOND_CASE}/b-p1`]: ["planted", "must-catch", 1, 1, 1],
      [`${SECOND_CASE}/b-h1`]: ["harvested", "must-catch", 1, 1, 1],
      [`${SECOND_CASE}/b-h2`]: ["harvested", "must-catch", 1, 1, 1],
      [`${SECOND_CASE}/b-h3`]: ["harvested", "must-catch", 0, 1, 0],
      [`${SECOND_CASE}/b-n1`]: ["harvested", "noise", 1, 1, 1],
    });
  });

  test("counts noise per run from noise entries of either origin, never from unmatched findings, and keeps planted and harvested apart", () => {
    const shape = (caseId: string, attempt: number) => {
      const run = runScore(scored, "claude-kit", caseId, attempt);
      return [run?.planted, run?.harvested, run?.noise];
    };
    assert.deepStrictEqual(shape(CASE_ID, 1), [rateOf(2, 3), rateOf(1, 1), 1]);
    assert.deepStrictEqual(shape(CASE_ID, 2), [rateOf(1, 3), rateOf(0, 1), 2]);
    assert.deepStrictEqual(shape(SECOND_CASE, 1), [rateOf(1, 1), rateOf(2, 3), 1]);
    assert.strictEqual(launcher(scored, "claude-kit")?.perRun.length, 3);
  });

  test("adds reviewer tokens to the main session's, skips null reviewer usage, and averages cost and each token field over the runs that record it", () => {
    const shape = (caseId: string, attempt: number) => {
      const run = runScore(scored, "claude-kit", caseId, attempt);
      return [run?.costUsd, run?.tokens];
    };
    assert.deepStrictEqual(shape(CASE_ID, 1), [1.5, { input_tokens: 80, output_tokens: 35 }]);
    assert.deepStrictEqual(shape(CASE_ID, 2), [2.5, { input_tokens: 20, output_tokens: 7 }]);
    assert.deepStrictEqual(shape(SECOND_CASE, 1), [null, { input_tokens: 11, cached_input_tokens: 2 }]);
    const claude = launcher(scored, "claude-kit");
    assert.deepStrictEqual([claude?.meanCostUsd, claude?.meanTokens], [2, { input_tokens: 37, output_tokens: 21, cached_input_tokens: 2 }]);
  });

  test("compares each current later pass with a current pass 1 of a counted run, skipping stale and failed passes and harvest runs", () => {
    const passes = Object.fromEntries(scored.agreement.map(item => [item.pass, item]));
    assert.deepStrictEqual(Object.keys(passes).sort(), ["2", "3"]);
    assert.deepStrictEqual([passes[2].compared, passes[2].agreed, passes[2].share], [6, 4, 4 / 6]);
    assert.deepStrictEqual(
      [...passes[2].disagreements].sort((left, right) => left.entry.localeCompare(right.entry)),
      [
        { case: CASE_ID, launcher: "claude-kit", attempt: 1, entry: "a-n1", first: "reported", later: "absent" },
        { case: CASE_ID, launcher: "claude-kit", attempt: 1, entry: "a-p2", first: "reported", later: "absent" },
      ],
    );
    assert.deepStrictEqual([passes[3].compared, passes[3].agreed, passes[3].share, passes[3].disagreements], [6, 6, 1, []]);
  });

  test("lists counted and harvest runs without a current pass-1 judgment as awaiting judge, keeping them out of every score", () => {
    assert.deepStrictEqual(scored.awaiting.map(scoreKey).sort(), [
      `${SECOND_CASE}/claude-kit/2`, `${SECOND_CASE}/claude-kit/3`, `${SECOND_CASE}/codex-kit/1`, `${CASE_ID}/claude-code-review/2`, `${CASE_ID}/claude-kit/5`,
    ]);
    const reason = (key: string) => scored.awaiting.find(item => scoreKey(item) === key)?.reason ?? "";
    const reasons = [`${CASE_ID}/claude-kit/5`, `${SECOND_CASE}/claude-kit/2`, `${SECOND_CASE}/claude-kit/3`].map(reason);
    assert.ok(reasons.every(text => text.trim() !== ""), JSON.stringify(reasons));
    assert.strictEqual(new Set(reasons).size, 3, JSON.stringify(reasons));
    assert.deepStrictEqual(scored.launchers.flatMap(item => item.perRun.map(run => run.costUsd)).filter(cost => cost !== null && cost >= 20), []);
  });

  test("lists not-counted and failed runs with their reasons and keeps even a saved judgment of theirs out of scores and lists", () => {
    assert.deepStrictEqual(scored.notCounted.map(item => [scoreKey(item), item.class, item.reason]).sort(), [
      [`${SECOND_CASE}/claude-retry/1`, "failed", "no reply"],
      [`${CASE_ID}/claude-kit/3`, "not-counted", "the reply has no Review pass line"],
      [`${CASE_ID}/claude-kit/4`, "failed", "session timed out"],
    ]);
    assert.ok(!scored.unmatched.some(item => item.summary === SPREAD_FINDINGS.notCounted.summary));
    assert.ok(!scored.awaiting.some(item => item.class === "not-counted" || item.class === "failed"));
  });

  test("lists unmatched findings of counted and harvest runs apart, and scores no harvest-only, failed-only, or retired-case launcher", () => {
    assert.deepStrictEqual(scored.unmatched.map(item => [scoreKey(item), item.class, item.severity, item.location, item.summary]).sort(), [
      [`${CASE_ID}/claude-code-review/1`, "harvest", SPREAD_FINDINGS.harvest.severity, SPREAD_FINDINGS.harvest.location, SPREAD_FINDINGS.harvest.summary],
      [`${CASE_ID}/claude-kit/1`, "counted", SPREAD_FINDINGS.first.severity, SPREAD_FINDINGS.first.location, SPREAD_FINDINGS.first.summary],
      [`${CASE_ID}/claude-kit/1`, "counted", SPREAD_FINDINGS.second.severity, SPREAD_FINDINGS.second.location, SPREAD_FINDINGS.second.summary],
    ]);
    assert.deepStrictEqual(scored.launchers.map(item => item.launcher).sort(), ["claude-kit", "codex-kit"]);
    const codex = launcher(scored, "codex-kit");
    assert.deepStrictEqual([codex?.runs, codex?.planted, codex?.harvested, codex?.perRun, codex?.meanCostUsd, codex?.meanTokens], [0, rateOf(0, 0), rateOf(0, 0), [], null, null]);
  });

  test("gives the header from the current cases' attempts, flagging the launcher with two CLI versions, mixed kit commits, and the kit change", () => {
    assert.deepStrictEqual(scored.versions, {
      "claude-code-review": ["h 2.0"], "claude-kit": ["cli 1.0", "cli 1.1"], "claude-retry": ["cli 1.0"], "codex-kit": ["cli 1.0"],
    });
    assert.deepStrictEqual(scored.mixedVersions, ["claude-kit"]);
    assert.deepStrictEqual([[...scored.kitCommits].sort(), scored.mixedKitCommits], [[OLD_KIT, NEW_KIT], true]);
    assert.deepStrictEqual([scored.kitChanged, scored.kitChanges], [true, [KIT_CHANGE]]);
  });

  test("scores only the selected cases", () => {
    const selected = report({ suite: fixture.suite, results: fixture.results, cases: [SECOND_CASE], kit: fixture.kit });
    const claude = launcher(selected, "claude-kit");
    assert.deepStrictEqual([claude?.runs, claude?.planted, claude?.harvested, claude?.cases.map(item => item.case)], [1, rateOf(1, 1), rateOf(2, 3), [SECOND_CASE]]);
    assert.deepStrictEqual(selected.awaiting.map(scoreKey).sort(), [`${SECOND_CASE}/claude-kit/2`, `${SECOND_CASE}/claude-kit/3`, `${SECOND_CASE}/codex-kit/1`]);
    assert.deepStrictEqual([selected.unmatched, selected.agreement, selected.kitChanged], [[], [], false]);
  });

  test("applies an origin and a verdict relabeled in the registry without a new judgment", () => {
    const relabel = makeSpreadFixture();
    const entries = SPREAD_REGISTRIES[CASE_ID].map(entry => {
      const item = entry as ReturnType<typeof scoreEntry>;
      if (item.id === "a-p3") return { ...item, ...HARVESTED };
      if (item.id === "a-n1") return { ...item, verdict: "must-catch" };
      return item;
    });
    write(relabel.suite, { [join("cases", CASE_ID, "registry.json")]: JSON.stringify({ entries }) });
    const relabeled = report({ suite: relabel.suite, results: relabel.results, cases: [], kit: relabel.kit });
    const claude = launcher(relabeled, "claude-kit");
    assert.deepStrictEqual([claude?.runs, claude?.planted, claude?.harvested], [3, rateOf(6, 7), rateOf(3, 7)]);
    assert.deepStrictEqual([1, 2].map(attempt => runScore(relabeled, "claude-kit", CASE_ID, attempt)?.noise), [0, 1]);
    assert.deepStrictEqual(relabeled.awaiting.map(scoreKey).sort(), scored.awaiting.map(scoreKey).sort());
  });

  test("gives not-available rates and noise counts for missing entry kinds and an empty registry, all and none reported, and tokens without a main session total", () => {
    const edges = makeScoreFixture({
      [CASE_ID]: [scoreEntry("p-1", "planted", "must-catch"), scoreEntry("p-2", "planted", "must-catch")],
      "empty-case": [],
    });
    scoreAttempt(edges, CASE_ID, "claude-kit", 1, { usage: { costUsd: 3 }, reviewers: reviewerUsage({ input_tokens: 4, output_tokens: 6 }, null) });
    scoreJudgment(edges, CASE_ID, "claude-kit", 1, "counted", 1, ["p-1", "p-2"]);
    scoreAttempt(edges, CASE_ID, "claude-kit", 2, {});
    scoreJudgment(edges, CASE_ID, "claude-kit", 2, "counted", 1, []);
    scoreAttempt(edges, "empty-case", "claude-kit", 1, { usage: { tokens: { input_tokens: 8 } }, reviewers: reviewerUsage(null) });
    scoreJudgment(edges, "empty-case", "claude-kit", 1, "counted", 1, []);
    scoreAttempt(edges, "empty-case", "codex-kit", 1, {}, { "reply.md": CODEX_REPLY });
    scoreJudgment(edges, "empty-case", "codex-kit", 1, "counted", 1, []);
    const scores = report({ suite: edges.suite, results: edges.results, cases: [], kit: edges.kit });
    const claude = launcher(scores, "claude-kit");
    assert.deepStrictEqual([claude?.runs, claude?.planted, claude?.harvested], [3, rateOf(2, 4), rateOf(0, 0)]);
    assert.deepStrictEqual([claude?.plantedAnyGrade, claude?.harvestedAnyGrade], [rateOf(2, 4), rateOf(0, 0)]);
    const codex = launcher(scores, "codex-kit");
    assert.deepStrictEqual([codex?.runs, codex?.planted, codex?.plantedAnyGrade, codex?.harvested, codex?.harvestedAnyGrade], [1, rateOf(0, 0), rateOf(0, 0), rateOf(0, 0), rateOf(0, 0)]);
    const planted = caseScore(scores, "claude-kit", CASE_ID);
    assert.deepStrictEqual([planted?.runs, planted?.planted, planted?.harvested, planted?.plantedPerRun, planted?.noisePerRun],
      [2, rateOf(2, 4), rateOf(0, 0), { lowest: 0, highest: 1 }, null]);
    const empty = caseScore(scores, "claude-kit", "empty-case");
    assert.deepStrictEqual([empty?.runs, empty?.planted, empty?.harvested, empty?.noisePerRun], [1, rateOf(0, 0), rateOf(0, 0), null]);
    assert.deepStrictEqual(claude?.entries.map(entry => [entry.case, entry.id, entry.reported, entry.of]), [[CASE_ID, "p-1", 1, 2], [CASE_ID, "p-2", 1, 2]]);
    const run = (caseId: string, attempt: number) => {
      const item = runScore(scores, "claude-kit", caseId, attempt);
      return [item?.planted, item?.harvested, item?.noise, item?.costUsd, item?.tokens];
    };
    assert.deepStrictEqual(run(CASE_ID, 1), [rateOf(2, 2), rateOf(0, 0), null, 3, { input_tokens: 4, output_tokens: 6 }]);
    assert.deepStrictEqual(run(CASE_ID, 2), [rateOf(0, 2), rateOf(0, 0), null, null, null]);
    assert.deepStrictEqual(run("empty-case", 1), [rateOf(0, 0), rateOf(0, 0), null, null, { input_tokens: 8 }]);
    const shown = renderReport(scores).split("\n");
    assert.ok(shown.includes("| empty-case | 1 | not available | not available | not available | not available |"), shown.join("\n"));
    assert.ok(shown.includes("| empty-case | 1 | not available | not available | not available | not recorded | input_tokens 8 |"), shown.join("\n"));
    assert.ok(shown.includes("| claude-kit | 3 | 50% (2/4) | 50% (2/4) | not available | not available | not available | $3.0000 | input_tokens 6, output_tokens 6 |"), shown.join("\n"));
    assert.ok(shown.includes("| codex-kit | 1 | not available | not available | not available | not available | not available | not recorded | not recorded |"), shown.join("\n"));
    assert.deepStrictEqual([claude?.meanCostUsd, claude?.meanTokens], [3, { input_tokens: 6, output_tokens: 6 }]);
    assert.deepStrictEqual([scores.mixedKitCommits, scores.mixedVersions, scores.kitChanged, scores.kitChanges], [false, [], false, []]);
  });

  test("exits 2 on an unknown case or a missing results folder", async () => {
    const env = { ...withoutGitVariables(process.env), HOME: join(dirname(fixture.suite), "home") };
    const args = ["--suite", fixture.suite, "--kit", fixture.kit];
    const unknown = await exec(process.execPath, [SCRIPT, "report", fixture.results, "--case", "no-such-case", ...args], { env, encoding: "utf8" });
    const missing = await exec(process.execPath, [SCRIPT, "report", join(dirname(fixture.suite), "missing"), ...args], { env, encoding: "utf8" });
    assert.deepStrictEqual([unknown.status, unknown.stdout], [2, ""], unknown.stderr);
    assert.deepStrictEqual([missing.status, missing.stdout], [2, ""], missing.stderr);
  });

  test("leaves no case build behind and exits 2 on a case it cannot build", async () => {
    const small = makeReportFixture(REGISTRY.entries);
    const temp = join(dirname(small.suite), "temp");
    mkdirSync(temp);
    savedAttempt(small, "claude-kit", 1, {}, { "reply.md": CLAUDE_REPLY });
    const env = { ...withoutGitVariables(process.env), HOME: join(dirname(small.suite), "home"), TMPDIR: temp };
    const args = [SCRIPT, "report", small.results, "--suite", small.suite, "--kit", small.kit];
    const built = await exec(process.execPath, args, { env, encoding: "utf8" });
    assert.deepStrictEqual([built.status, readdirSync(temp)], [0, []], built.stderr);
    write(small.suite, { [join("base", ".gitignore")]: "tax.ts\n" });
    const failed = await exec(process.execPath, args, { env, encoding: "utf8" });
    assert.deepStrictEqual([failed.status, failed.stdout, failed.stderr, readdirSync(temp)], [2, "", "the tree ignores a file it should commit: src/tax.ts\n", []]);
  });

  describe("attempts made under an older or removed launcher entry", () => {
    let old: ReportFixture;
    let oldScored: ReturnType<typeof report>;

    before(() => {
      old = makeScoreFixture({
        [CASE_ID]: [scoreEntry("a-p1", "planted", "must-catch"), scoreEntry("a-h1", "harvested", "must-catch"), scoreEntry("a-n1", "harvested", "noise")],
      });
      scoreAttempt(old, CASE_ID, "claude-kit", 1, { usage: { costUsd: 2 } });
      scoreJudgment(old, CASE_ID, "claude-kit", 1, "counted", 1, ["a-p1"]);
      scoreAttempt(old, CASE_ID, "claude-kit", 2, {
        launcherDigest: OLD_LAUNCHER_DIGEST, version: "cli 0.9", kitCommit: NEW_KIT, kitChanges: [KIT_CHANGE], usage: { costUsd: 10 },
      });
      scoreJudgment(old, CASE_ID, "claude-kit", 2, "counted", 1, ["a-p1", "a-h1", "a-n1"], { unmatched: [SPREAD_FINDINGS.old] });
      scoreJudgment(old, CASE_ID, "claude-kit", 2, "counted", 2, []);
      scoreAttempt(old, CASE_ID, "claude-kit", 3, { launcherDigest: OLD_LAUNCHER_DIGEST });
      scoreAttempt(old, CASE_ID, "claude-code-review", 1, { class: "harvest", launcherDigest: OLD_LAUNCHER_DIGEST, version: "h 1.0" }, { "reply.md": "Reported." });
      scoreJudgment(old, CASE_ID, "claude-code-review", 1, "harvest", 1, [], { unmatched: [SPREAD_FINDINGS.harvest] });
      scoreAttempt(old, CASE_ID, "retired-kit", 1, { version: "cli 7.0", usage: { costUsd: 5 } });
      scoreJudgment(old, CASE_ID, "retired-kit", 1, "counted", 1, ["a-p1", "a-h1", "a-n1"]);
      oldScored = report({ suite: old.suite, results: old.results, cases: [], kit: old.kit });
    });

    test("scores only attempts made under the launcher's current entry", () => {
      assert.deepStrictEqual(oldScored.launchers.map(item => item.launcher), ["claude-kit"]);
      const claude = launcher(oldScored, "claude-kit");
      assert.deepStrictEqual([claude?.runs, claude?.planted, claude?.harvested, claude?.meanCostUsd], [1, rateOf(1, 1), rateOf(0, 1), 2]);
      assert.deepStrictEqual(claude?.entries.map(entry => [entry.id, entry.reported, entry.of]), [["a-p1", 1, 1], ["a-h1", 0, 1], ["a-n1", 0, 1]]);
      assert.deepStrictEqual(caseScore(oldScored, "claude-kit", CASE_ID)?.noisePerRun, { lowest: 0, highest: 0 });
    });

    test("lists an attempt of a changed or removed launcher entry as not counted, and nowhere else", () => {
      const listed = new Map(oldScored.notCounted.map(item => [scoreKey(item), item.reason]));
      assert.deepStrictEqual([...listed.keys()].sort(), [
        `${CASE_ID}/claude-code-review/1`, `${CASE_ID}/claude-kit/2`, `${CASE_ID}/claude-kit/3`, `${CASE_ID}/retired-kit/1`,
      ]);
      for (const key of [`${CASE_ID}/claude-code-review/1`, `${CASE_ID}/claude-kit/2`, `${CASE_ID}/claude-kit/3`]) {
        assert.match(listed.get(key) ?? "", /launcher entry changed/i, key);
      }
      assert.match(listed.get(`${CASE_ID}/retired-kit/1`) ?? "", /not in the (launcher )?table/i);
      assert.deepStrictEqual([oldScored.awaiting, oldScored.unmatched, oldScored.agreement], [[], [], []]);
    });

    test("leaves an attempt of a changed or removed launcher entry out of the header", () => {
      assert.deepStrictEqual([oldScored.kitCommits, oldScored.mixedKitCommits, oldScored.kitChanged, oldScored.kitChanges], [[OLD_KIT], false, false, []]);
      assert.deepStrictEqual([oldScored.versions["claude-kit"], oldScored.mixedVersions], [["cli 1.0"], []]);
      assert.deepStrictEqual([oldScored.versions["claude-code-review"] ?? [], oldScored.versions["retired-kit"] ?? []], [[], []]);
    });
  });
});

const SUMMARY_LAUNCHERS = {
  "outside-skill": OUTSIDE_ENTRY, "claude-kit-n5": shipped("claude-kit-n5"), "claude-kit": shipped("claude-kit"), "codex-kit-n5": shipped("codex-kit-n5"),
  "codex-kit": shipped("codex-kit"), "claude-code-review": shipped("claude-code-review"), "second-only": shipped("claude-kit"), "unjudged": shipped("claude-kit"),
};
const SUMMARY_REVIEWS = { "kit-on-claude-code": ["claude-kit", "claude-kit-n5"], "kit-on-codex": ["codex-kit", "codex-kit-n5"] };

function summaryEntry(id: string, origin: Origin, verdict: Verdict, ...reportedBy: string[]) {
  return origin === "harvested" ? { ...ENTRY, id, origin, reportedBy, verdict } : { ...ENTRY, id, origin, verdict };
}

function makeSummaryFixture(): ReportFixture {
  const base = makeScoreFixture({
    [CASE_ID]: [
      summaryEntry("p1", "planted", "must-catch"), summaryEntry("p2", "planted", "must-catch"),
      summaryEntry("h-a", "harvested", "must-catch", "claude-kit"), summaryEntry("h-b", "harvested", "must-catch", "codex-kit-n5"),
      summaryEntry("h-c", "harvested", "must-catch", "outside-skill"),
      summaryEntry("n1", "harvested", "noise", "codex-kit"), summaryEntry("n2", "harvested", "noise", "codex-kit"),
    ],
    [SECOND_CASE]: [summaryEntry("q1", "planted", "must-catch")],
  });
  write(base.suite, { "launchers.json": JSON.stringify({ launchers: SUMMARY_LAUNCHERS, reviews: SUMMARY_REVIEWS }) });
  const fixture = { ...base, context: judgeContext(base.suite, base.kit, [CASE_ID, SECOND_CASE]) };
  const judged = (caseId: string, launcher: string, attempt: number, reported: readonly string[], fields: Record<string, unknown> = {}) => {
    scoreAttempt(fixture, caseId, launcher, attempt, fields);
    scoreJudgment(fixture, caseId, launcher, attempt, "counted", 1, reported);
  };
  const reviewer = (model: readonly string[], effort: readonly string[]) => ({ reviewers: [{ id: "r1", files: [], model, effort, usage: null }] });
  const launched = (...args: string[]) => ({ command: { command: "cli", args, input: null } });
  judged(CASE_ID, "claude-kit", 1, ["p1", "p2", "h-a", "n1"], { usage: { costUsd: 1.5 }, ...reviewer(["claude-opus-5-5"], ["xhigh"]) });
  judged(CASE_ID, "claude-kit", 2, ["p1", "h-b"], { usage: { costUsd: 2.5 }, ...reviewer(["claude-opus-5-5[1m]", "<synthetic>"], ["high"]), ...launched("--model", "opus", "--effort", "max") });
  judged(SECOND_CASE, "claude-kit", 1, ["q1"]);
  judged(CASE_ID, "claude-kit-n5", 1, ["p1", "p2", "h-a", "h-b", "h-c"]);
  scoreAttempt(fixture, CASE_ID, "claude-kit-n5", 2, {});
  scoreAttempt(fixture, CASE_ID, "claude-kit-n5", 3, {});
  scoreAttempt(fixture, SECOND_CASE, "claude-kit-n5", 1, {});
  judged(CASE_ID, "codex-kit", 1, ["p1", "p2", "h-b", "h-c", "n1", "n2"]);
  judged(CASE_ID, "codex-kit-n5", 1, ["p1", "p2", "h-a", "h-b", "h-c"], { ...reviewer(["gpt-6.2-sol"], []), ...launched("exec", "--model", "gpt-9", "-c", 'model_reasoning_effort="xhigh"') });
  judged(CASE_ID, "outside-skill", 1, ["p1", "p2", "h-a"], { usage: { models: { "claude-opus-5-5[1m]": {} } }, ...launched("-p", "{prompt}", "--model", "opus", "--effort", "high") });
  judged(SECOND_CASE, "outside-skill", 1, ["q1"], { usage: { models: { "claude-opus-5-5": {} } }, ...launched("-p", "{prompt}", "--model", "opus", "--effort", "high") });
  judged(SECOND_CASE, "second-only", 1, [], launched("--model", "opus"));
  judged(SECOND_CASE, "second-only", 2, []);
  scoreAttempt(fixture, CASE_ID, "unjudged", 1, {});
  scoreAttempt(fixture, CASE_ID, "claude-code-review", 1, { class: "harvest" }, { "reply.md": "Reported." });
  scoreJudgment(fixture, CASE_ID, "claude-code-review", 1, "harvest", 1, ["p1", "p2", "h-a", "h-b", "h-c"]);
  return fixture;
}

describe("review-eval report summary", { concurrency: 6 }, () => {
  const rateOf = (reported: number, of: number) => ({ reported, of, rate: of === 0 ? null : reported / of });
  let fixture: ReportFixture;
  let scored: ReturnType<typeof report>;
  const row = (review: string) => scored.summary.reviews.find(item => item.review === review);

  before(() => {
    fixture = makeSummaryFixture();
    scored = report({ suite: fixture.suite, results: fixture.results, cases: [], kit: fixture.kit });
  });

  test("gives one row per review, read from its launcher with the most judged runs, and the table's order settles a tie", () => {
    assert.deepStrictEqual(scored.launchers.map(item => [item.launcher, item.runs]), [
      ["claude-kit", 3], ["claude-kit-n5", 1], ["codex-kit", 1], ["codex-kit-n5", 1], ["outside-skill", 2], ["second-only", 2], ["unjudged", 0],
    ]);
    assert.deepStrictEqual(scored.summary.reviews.map(item => [item.review, item.launcher, item.outside, item.runs]), [
      ["kit-on-codex", "codex-kit-n5", false, 1],
      ["outside-skill", "outside-skill", true, 2],
      ["kit-on-claude-code", "claude-kit", false, 3],
      ["second-only", "second-only", false, 2],
    ]);
  });

  test("ranks rows by harvested catch rate, keeps the table's order for equal rates, and puts a row with nothing to catch last", () => {
    assert.deepStrictEqual(scored.summary.reviews.map(item => [item.review, item.harvested]), [
      ["kit-on-codex", rateOf(3, 3)], ["outside-skill", rateOf(1, 3)], ["kit-on-claude-code", rateOf(2, 6)], ["second-only", rateOf(0, 0)],
    ]);
    assert.strictEqual(row("outside-skill")?.harvested.rate, row("kit-on-claude-code")?.harvested.rate);
  });

  test("carries each row's rates from the launcher it reads, with the planted entries missed and the runs they fell in", () => {
    const claude = scored.launchers.find(item => item.launcher === "claude-kit");
    assert.deepStrictEqual(
      [row("kit-on-claude-code")?.planted, row("kit-on-claude-code")?.harvested, row("kit-on-claude-code")?.harvestedOthers],
      [claude?.planted, claude?.harvested, claude?.harvestedOthers],
    );
    assert.deepStrictEqual(scored.summary.reviews.map(item => [item.review, item.planted, item.plantedMissed, item.plantedMissedRuns]), [
      ["kit-on-codex", rateOf(2, 2), 0, 0], ["outside-skill", rateOf(3, 3), 0, 0], ["kit-on-claude-code", rateOf(4, 5), 1, 1], ["second-only", rateOf(0, 2), 1, 2],
    ]);
  });

  test("gives mean noise over the runs on cases that hold a noise entry, and the launcher's mean cost", () => {
    assert.deepStrictEqual(scored.summary.reviews.map(item => [item.review, item.meanNoise, item.meanCostUsd]), [
      ["kit-on-codex", 0, null], ["outside-skill", 0, null], ["kit-on-claude-code", 0.5, 2], ["second-only", null, null],
    ]);
  });

  test("counts the harvested entries each review supplied, its rate over other reviews' entries, and the cases a row lacks", () => {
    assert.deepStrictEqual(scored.summary.reviews.map(item => [item.review, item.supplied, item.suppliedOf, item.harvestedOthers, item.missingCases]), [
      ["kit-on-codex", 1, 3, rateOf(2, 2), [SECOND_CASE]],
      ["outside-skill", 1, 3, rateOf(1, 2), []],
      ["kit-on-claude-code", 1, 3, rateOf(1, 4), []],
      ["second-only", 0, 0, rateOf(0, 0), [CASE_ID]],
    ]);
  });

  test("names each row's models and efforts from its runs' reviewer records, else from the session's models and the launch command", () => {
    assert.deepStrictEqual(scored.summary.reviews.map(item => [item.review, item.models, item.efforts]), [
      ["kit-on-codex", ["gpt-6.2-sol"], ["xhigh"]],
      ["outside-skill", ["claude-opus-5-5"], ["high"]],
      ["kit-on-claude-code", ["claude-opus-5-5"], ["high", "xhigh"]],
      ["second-only", ["opus"], []],
    ]);
  });

  test("counts the cases with a judged run and their planted and harvested must-catch entries", () => {
    assert.deepStrictEqual([scored.summary.cases, scored.summary.planted, scored.summary.harvested], [2, 3, 3]);
  });

  test("carries no row when no run is judged, and keeps every earlier field of the report", () => {
    const bare = makeReportFixture(REPORT_ENTRIES);
    savedAttempt(bare, "claude-kit", 1, { version: CLAUDE_VERSION }, { "reply.md": CLAUDE_REPLY });
    const empty = report({ suite: bare.suite, results: bare.results, cases: [], kit: bare.kit });
    assert.deepStrictEqual(empty.summary, { cases: 0, planted: 0, harvested: 0, reviews: [] });
    assert.deepStrictEqual(empty.awaiting.map(item => [item.launcher, item.reason]), [["claude-kit", "no judgment"]]);
    assert.deepStrictEqual(Object.keys(scored), [
      "results", "kitCommits", "mixedKitCommits", "kitChanged", "kitChanges", "versions", "mixedVersions", "judgeModels", "mixedJudgeModels",
      "launchers", "summary", "agreement", "awaiting", "notCounted", "unmatched",
    ]);
  });

  test("report --json prints the same summary", async () => {
    const env = { ...withoutGitVariables(process.env), HOME: join(dirname(fixture.suite), "home") };
    const json = await exec(process.execPath, [SCRIPT, "report", fixture.results, "--suite", fixture.suite, "--kit", fixture.kit, "--json"], { env, encoding: "utf8" });
    assert.strictEqual(json.status, 0, json.stderr);
    const printed = JSON.parse(json.stdout);
    assert.deepStrictEqual(printed.summary, JSON.parse(JSON.stringify(scored.summary)));
    assert.deepStrictEqual(printed, JSON.parse(JSON.stringify(scored)));
  });

  describe("printed block", () => {
    type Scored = ReturnType<typeof report>;
    const FENCE = "```";
    const printed = (item: Scored) => {
      const lines = renderReport(item).split("\n");
      const open = lines.indexOf(`${FENCE}text`);
      const close = lines.indexOf(FENCE, open + 1);
      return { lines, open, close, body: lines.slice(open + 1, close) };
    };
    const withRows = (rows: Scored["summary"]["reviews"], added: Partial<Scored["summary"]> = {}): Scored => ({ ...scored, summary: { ...scored.summary, ...added, reviews: rows } });
    const cells = (...parts: string[]) => parts.join("  ");
    const rowLines = (body: readonly string[]) => body.filter(line => /^ +\d+  /.test(line));

    test("stands in one fence after the results path and before the header list", () => {
      const { lines, open, close } = printed(scored);
      assert.deepStrictEqual(lines.slice(0, open + 1), ["# Review eval report", "", `Results: \`${scored.results}\``, "", `${FENCE}text`]);
      assert.deepStrictEqual([lines[close + 1], lines[close + 2]], ["", `- Kit commit: ${OLD_KIT}`]);
      assert.strictEqual(lines.filter(line => line.startsWith(FENCE)).length, 2);
    });

    test("prints the title, the planted sentence, the ranked rows, the launchers read, the cases a row lacks, and the caveat", () => {
      assert.deepStrictEqual(printed(scored).body, [
        "Review eval · 2 cases · kit 11111111",
        "",
        "Planted bugs (3 known): kit-on-codex and outside-skill caught all in every run;",
        "kit-on-claude-code missed 1, in 1 of 3 runs;",
        "second-only missed 1, in 2 of 2 runs.",
        "",
        cells("Other real bugs caught (3 known)".padEnd(50), "noise/run", "cost/run", "runs", "model          ", "effort"),
        cells(" 1", "kit-on-codex      ", "█".repeat(20), "100%", "      0.0", "     n/a", "   1", "gpt-6.2-sol    ", "xhigh"),
        cells(" 2", "outside-skill *   ", "█".repeat(7) + "░".repeat(13), " 33%", "      0.0", "     n/a", "   2", "claude-opus-5-5", "high"),
        cells(" 3", "kit-on-claude-code", "█".repeat(7) + "░".repeat(13), " 33%", "      0.5", "   $2.00", "   3", "claude-opus-5-5", "high, xhigh"),
        cells(" 4", "second-only       ", " ".repeat(20), " n/a", "      n/a", "     n/a", "   2", "opus           ", "n/a"),
        " * a review skill from outside the kit",
        "Launchers read: codex-kit-n5, outside-skill, claude-kit, second-only.",
        `Not every case: kit-on-codex has no judged run on ${SECOND_CASE}.`,
        `Not every case: second-only has no judged run on ${CASE_ID}.`,
        "",
        "Caveat: a review has a head start on bugs it supplied at harvest.",
        "Supplied: kit-on-codex 1 of 3, outside-skill 1 of 3, kit-on-claude-code 1 of 3, second-only n/a.",
        "Caught of the bugs other reviews supplied: kit-on-codex 100%, outside-skill 50%, kit-on-claude-code 25%, second-only n/a.",
      ]);
    });

    test("starts every column at one place in the header and each row, pads no line's end, and gives no line a reported/of pair", () => {
      const { body } = printed(scored);
      const header = body.find(line => line.startsWith("Other real bugs caught")) ?? "";
      const [model, effort] = [header.indexOf("  model") + 2, header.indexOf("  effort") + 2];
      assert.deepStrictEqual([model, effort], [79, 96]);
      for (const line of [header, ...rowLines(body)]) {
        assert.match(`${line.slice(model - 3, model + 1)}|${line.slice(effort - 2, effort + 1)}`, /^\S {2}\S\| {2}\S$/, line);
        assert.strictEqual(line, line.trimEnd());
      }
      assert.deepStrictEqual(body.filter(line => /\d\/\d/.test(line)), []);
    });

    test("fills the bar to the nearest of 20 characters beside a whole percentage", () => {
      const base = scored.summary.reviews[0];
      const { body } = printed(withRows([{ ...base, review: "first", harvested: rateOf(12, 20) }, { ...base, review: "second", harvested: rateOf(7, 19) }]));
      assert.deepStrictEqual(rowLines(body).map(line => [line.split("█").length - 1, line.split("░").length - 1, / (\d+%) /.exec(line)?.[1]]), [[12, 8, "60%"], [7, 13, "37%"]]);
    });

    test("marks a row read from a plain launcher, and explains the mark only then", () => {
      const { body } = printed(withRows(scored.summary.reviews.filter(item => !item.outside)));
      assert.deepStrictEqual(body.filter(line => line.includes("*")), []);
      assert.ok(printed(scored).body.includes(" * a review skill from outside the kit"));
    });

    test("says tie only when several reviews reported every planted entry in every run", () => {
      const full = scored.summary.reviews.filter(item => item.plantedMissed === 0);
      assert.strictEqual(full.length, 2);
      assert.ok(printed(withRows(full)).body.includes("Planted bugs (3 known): tie. Every review caught all in every run."));
      assert.ok(printed(withRows([full[0]])).body.includes("Planted bugs (3 known): kit-on-codex caught all in every run."));
      assert.deepStrictEqual(printed(scored).body.filter(line => line.includes("tie")), []);
    });

    test("names a review whose cases hold no planted entry, and says when the cases hold none at all", () => {
      const [first, second] = scored.summary.reviews;
      const without = { ...second, planted: rateOf(0, 0), plantedMissed: 0, plantedMissedRuns: 0 };
      const { body } = printed(withRows([first, without]));
      assert.deepStrictEqual(body.slice(2, 4), ["Planted bugs (3 known): kit-on-codex caught all in every run;", "outside-skill ran on no case with a planted bug."]);
      assert.ok(printed(withRows([first, without], { planted: 0 })).body.includes("Planted bugs: none in these cases."));
    });

    test("gives every kit commit when they are mixed, and says when none is recorded", () => {
      assert.strictEqual(printed({ ...scored, kitCommits: [OLD_KIT, NEW_KIT], mixedKitCommits: true }).body[0], "Review eval · 2 cases · kit 11111111, 22222222 (mixed)");
      assert.strictEqual(printed({ ...scored, kitCommits: [], mixedKitCommits: false }).body[0], "Review eval · 2 cases · kit not recorded");
    });

    test("leaves out the caveat when the cases hold no harvested must-catch entry", () => {
      const planted = makeReportFixture([REPORT_ENTRIES[0], REPORT_ENTRIES[1]]);
      savedAttempt(planted, "claude-kit", 1, { version: CLAUDE_VERSION, usage: { costUsd: 1.234 } }, { "reply.md": CLAUDE_REPLY });
      savedVerdicts(planted, "claude-kit", 1, "counted", 1, ["p1", "p2"]);
      assert.deepStrictEqual(printed(report({ suite: planted.suite, results: planted.results, cases: [], kit: planted.kit })).body, [
        "Review eval · 1 case · kit 11111111",
        "",
        "Planted bugs (2 known): claude-kit caught all in every run.",
        "",
        cells("Other real bugs caught (none known)".padEnd(41), "noise/run", "cost/run", "runs", "model", "effort"),
        cells(" 1", "claude-kit", " ".repeat(20), "n/a", "      n/a", "   $1.23", "   1", "n/a  ", "n/a"),
        "Launchers read: claude-kit.",
      ]);
    });

    test("prints one line in place of the rows when no run is judged", () => {
      const bare = makeReportFixture(REPORT_ENTRIES);
      savedAttempt(bare, "claude-kit", 1, { version: CLAUDE_VERSION }, { "reply.md": CLAUDE_REPLY });
      assert.deepStrictEqual(printed(report({ suite: bare.suite, results: bare.results, cases: [], kit: bare.kit })).body, [
        "Review eval · 0 cases · kit 11111111", "", "No review has a judged run.",
      ]);
    });
  });
});

describe("review-eval how-to for skills from outside the kit", { concurrency: 4 }, () => {
  const howto = readFileSync(HOWTO, "utf8");
  const procedure = readFileSync(PROCEDURE, "utf8");

  function anchors(path: string): string[] {
    return readFileSync(path, "utf8").split("\n").filter(line => /^#{1,6} /.test(line))
      .map(line => line.replace(/^#+ /, "").toLowerCase().replace(/[^a-z0-9 _-]/g, "").replaceAll(" ", "-"));
  }

  test("report --launchers accepts the README's example launcher file as written", async () => {
    const example = /```json\n([\s\S]*?)\n```/.exec(howto)?.[1];
    assert.ok(example, "the README holds a JSON example");
    const dir = mkdtempSync(join(TEST_ROOT, "howto-"));
    const file = join(dir, "launchers.json");
    const results = join(dir, "results");
    writeFileSync(file, example);
    mkdirSync(results);
    const added = [...readLaunchers(SHIPPED_SUITE, file)].filter(([id]) => !(id in SHIPPED_LAUNCHERS));
    assert.deepStrictEqual(added.map(([id, launcher]) => [id, launcher.class, launcher.home]), [["my-review", "plain", undefined]]);
    const launcher = added[0][1];
    assert.deepStrictEqual([launcher.skill, launcher.grades?.counted.length, launcher.grades?.lower.length], [[".claude/skills/my-review"], 2, 2]);
    assert.ok(launcher.hide?.includes("my-review"));
    for (const field of Object.keys(launcher.entry)) assert.ok(howto.includes(`\`${field}\``), `the README explains ${field}`);
    const printed = await exec(process.execPath, [SCRIPT, "report", results, "--case", SHIPPED_CASES[0], "--launchers", file], { env: { ...withoutGitVariables(process.env), HOME: join(dir, "home") }, encoding: "utf8" });
    assert.deepStrictEqual([printed.status, printed.stderr], [0, ""]);
    assert.match(printed.stdout, /^No kit launcher has a counted run\.$/m);
  });

  test("each command in the README and in the maintainer procedure matches the helper's usage text", async () => {
    const bare = await exec(process.execPath, [SCRIPT], { env: { ...withoutGitVariables(process.env), HOME: join(TEST_ROOT, "howto-home") }, encoding: "utf8" });
    const usage = new Map([...bare.stderr.matchAll(/node scripts\/review-eval\.ts (\w+) (.*)$/gm)].map(match => [match[1], match[2]] as const));
    assert.deepStrictEqual([...usage.keys()], ["build", "run", "judge", "report"]);
    const expected: ReadonlyArray<readonly [string, string, readonly string[]]> = [
      ["README", howto, ["judge", "report", "run"]],
      ["procedure", procedure.slice(procedure.indexOf("## Opt-in live review evals")), ["build", "judge", "report", "run"]],
    ];
    for (const [name, text, subcommands] of expected) {
      const commands = [...text.matchAll(/node scripts\/review-eval\.ts ([a-z]+)((?: [^`\n]+)?)/g)].map(match => [match[1], match[2].trim().split(" ")] as const);
      assert.deepStrictEqual([...new Set(commands.map(([subcommand]) => subcommand))].sort(), subcommands, name);
      for (const [subcommand, parts] of commands) {
        const form = usage.get(subcommand) ?? "";
        const said = `${name}: ${subcommand} ${parts.join(" ")}`;
        const required = form.split(" [")[0].split(" ");
        const leading = required.findIndex(part => part.startsWith("--"));
        const positional = leading === -1 ? required.length : leading;
        assert.ok(parts.length >= positional && parts.slice(0, positional).every(part => !part.startsWith("--")), said);
        for (const option of required.filter(part => part.startsWith("--"))) assert.ok(parts.includes(option), `${said} lacks ${option}`);
        for (const option of parts.filter(part => part.startsWith("--"))) assert.ok(new RegExp(`${option}[ \\]]`).test(`${form} `), `${said} uses ${option}`);
      }
    }
  });

  test("the repository README and the maintainer procedure link the how-to, and its own links resolve", () => {
    assert.ok(readFileSync(join(REPO_DIR, "README.md"), "utf8").includes("(./tests/evals/review-code/README.md)"));
    assert.ok(procedure.includes("(../../tests/evals/review-code/README.md)"));
    const links = [...howto.matchAll(/\]\((\.[^)#]+)(?:#([^)]+))?\)/g)].map(match => [resolve(SHIPPED_SUITE, match[1]), match[2]] as const);
    assert.ok(links.length >= 2);
    for (const [path, anchor] of links) {
      assert.ok(existsSync(path), path);
      if (anchor !== undefined) assert.ok(anchors(path).includes(anchor), `${path}#${anchor}`);
    }
  });
});
