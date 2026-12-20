import "./fixtures/compile-cache.ts";
import { exec } from "./fixtures/process.ts";
import assert from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build, readRegistry } from "../scripts/review-eval.ts";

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
