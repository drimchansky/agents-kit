import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { before, describe, test } from "node:test";

const SKILL = readFileSync(new URL("../skills/commit/SKILL.md", import.meta.url), "utf8");
const SCAN = SKILL.match(/\n2\. \*\*Scan for secrets[^\n]*\n\n\s*```sh\n([\s\S]*?)\n\s*```/)?.[1] ?? "";
assert.ok(SCAN, "the step 2 scan block is present");

const POSITIVES: readonly (readonly [string, readonly string[]])[] = [
  ["private-key-header", ["-----BEGIN RSA PRIVATE", " KEY-----"]],
  ["github-fine-grained", ["github", "_pat_EXAMPLE"]],
  ["github-classic", ["gh", "p_EXAMPLE"]],
  ["gitlab", ["gl", "pat-EXAMPLE"]],
  ["slack-bot", ["xo", "xb-EXAMPLE"]],
  ["stripe-live", ["sk", "_live_EXAMPLE"]],
  ["sk-dash", ["sk", "-EXAMPLEEXAMPLE"]],
  ["aws-access-key", ["AKIA", "IOSFODNN7EXAMPLE"]],
  ["google-api-key", ["AIza", "EXAMPLEEXAMPLEEXAMPLE0"]],
  ["npm", ["npm", "_EXAMPLE0000"]],
  ["url-userinfo-password", ["https://fixture:", "example@db.example.invalid/app"]],
  ["bearer", ["X-Fixture: Bear", "er EXAMPLE.EXAMPLE.EXAMPLE"]],
  ["jwt", ["eyJhbGciOiJub25lIn0", ".eyJzdWIiOiJleGFtcGxlIn0.ZXhhbXBsZQ"]],
  ["slack-webhook", ["https://hooks.slack", ".com/services/EXAMPLE"]],
  ["authorization-header", ["Authorization", ": Basic ZXhhbXBsZQ=="]],
  ["slack-app", ["xa", "pp-1-EXAMPLE"]],
  ["google-oauth", ["ya29", ".EXAMPLEEXAMPLEEXAMPLE0"]],
  ["hugging-face", ["hf", "_EXAMPLEEXAMPLEEXAMPLE0"]],
  ["azure-account-key", ["DefaultEndpointsProtocol=https;Account", "Key=ZXhhbXBsZQ=="]],
  ["xml-password-element", ["<pass", "word>example</password>"]],
];

const NEGATIVES: readonly (readonly [string, string])[] = [
  ["plain prose", "Plain prose about tokens and keys."],
  ["a short sk- value", "sk-short"],
  ["a URL without userinfo", "https://example.com/a"],
  ["a URL with a user and no password", "ssh://git@example.com/repo"],
  ["the word bearer alone", "bearer"],
  ["bearer in prose", "Send a bearer token in the header."],
  ["sk- inside a word", "See task-delivery-edges for the gate."],
  ["a test-key prefix inside an identifier", "Run disk_test_fixture and network_test_helper."],
  ["a password input element", '<input type="password">'],
  ["a short hf_ value", "hf_short"],
];

const PROSE_LINES: readonly string[] = [
  "# Heading",
  "**Bold lead.** text",
  "* list item with (parens) and = sign",
  "<!-- cold -->",
  "/* note */",
];

const DEBUG_FIXTURES: readonly (readonly [path: string, lines: readonly string[], debugLines: readonly number[]])[] = [
  ["prose/notes.md", PROSE_LINES, []],
  ["prose/Release Notes.MD", PROSE_LINES, []],
  ["code/sample.js", ["// const x = 1;", "/* return foo(); */", "/* note */"], [1, 2]],
  ["code/page.html", ["<!-- cold -->", '<!-- <p class="x"></p> -->'], [2]],
  ["prose/tab\tnotes.md", PROSE_LINES, []],
  ["code/tab\tsample.js", ["// const x = 1;"], [1]],
  ["code/debug.py", [["break", "point()"].join(""), ["import pdb; pdb.", "set_trace()"].join(""), "set_breakpoint(x)"], [1, 2]],
  ["code/debug.rb", [["binding", ".pry"].join("")], [1]],
  ["code/debug.rs", [["dbg", "!(x);"].join("")], [1]],
  ["code/debug.js", [["console", ".debug(x);"].join(""), ["console", ".trace();"].join("")], [1, 2]],
  ["code/m.h", ["#define MAX(a, b) ((a) > (b) ? (a) : (b))", "#if defined(DEBUG)"], []],
  ["code/commented.py", ["# if foo(x):"], [1]],
  ["code/run.sh", ["docker run \\", "  --env=FOO \\", "  image"], []],
  ["code/query.sql", ["-- select a from t;"], [1]],
  ["code/greet.ts", ["/**", " * @param {string} name - the name", " * @returns {string} the greeting", " */"], []],
  [
    "code/log.js",
    [["console", ".log(x);"].join(""), ["debug", "ger;"].join(""), "obj.print(x);", "const debuggerEnabled = true;"],
    [1, 2],
  ],
  ["code/show.py", [["pri", "nt(x)"].join("")], [1]],
];

const PATH_CASES: readonly string[] = ["code/café.js", "code/tab\tname.js", "code/with space.js"];

const CREDENTIAL_FILES: readonly string[] = [
  ".env.café",
  ".env.tab\tname",
  "config/.env.local",
  ".netrc",
  ".npmrc",
  ".pypirc",
  "credentials.json",
  "secrets.yaml",
  "id_ed25519",
  "keys/x.pem",
  "keys/x.key",
  "keys/x.p12",
  "keys/x.pfx",
];

const NON_CREDENTIAL_FILES: readonly string[] = ["id_rsa.pub", ".envrc", "keys/readme.md"];

const DIFF_CONFIGS: readonly (readonly [string, string])[] = [
  ["diff.noprefix", "true"],
  ["diff.mnemonicPrefix", "true"],
];

const location = (path: string) => (/[\t\n"\\]/.test(path) ? JSON.stringify(path) : path);

const casePath = (name: string) => `cases/${name}.txt`;

const FILES: readonly (readonly [string, string])[] = [
  ...POSITIVES.map(([name, parts]) => [casePath(name), `Fixture line.\n${parts.join("")}\n`] as const),
  ...NEGATIVES.map(([, line], index) => [casePath(`negative-${index}`), `Fixture line.\n${line}\n`] as const),
  ...DEBUG_FIXTURES.map(([path, lines]) => [path, `${lines.join("\n")}\n`] as const),
  ...PATH_CASES.map((path) => [path, `${["sk", "-EXAMPLEEXAMPLE"].join("")}\n`] as const),
  ...CREDENTIAL_FILES.map((path) => [path, "Fixture line.\n"] as const),
  ...NON_CREDENTIAL_FILES.map((path) => [path, "Fixture line.\n"] as const),
];

const lineNumbers = (hits: readonly string[], prefix: string) =>
  hits.filter((hit) => hit.startsWith(prefix)).map((hit) => Number(hit.split(/\s/).at(-1)));

type Files = readonly (readonly [string, string | null])[];

function runScan({ base = [], files, config = [], extraEnv = {} }: {
  base?: Files;
  files: Files;
  config?: readonly (readonly [string, string])[];
  extraEnv?: Readonly<Record<string, string>>;
}) {
  const dir = mkdtempSync(join(tmpdir(), "commit-scan-"));
  try {
    const repo = join(dir, "repo");
    const home = join(dir, "home");
    mkdirSync(repo);
    mkdirSync(home);
    const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1" };
    const git = (...args: string[]) => {
      const run = spawnSync("git", args, { cwd: repo, env, encoding: "utf8" });
      assert.equal(run.status, 0, run.stderr);
    };
    const write = (entries: Files) => {
      for (const [path, content] of entries) {
        if (content === null) {
          rmSync(join(repo, path));
        } else {
          mkdirSync(dirname(join(repo, path)), { recursive: true });
          writeFileSync(join(repo, path), content);
        }
      }
    };
    git("init", "-q");
    for (const [key, value] of config) git("config", key, value);
    if (base.length > 0) {
      write(base);
      git("add", ".");
      git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "base");
    }
    write(files);
    git("add", "-A");
    const result = spawnSync("bash", ["--norc", "-c", SCAN], { cwd: repo, env: { ...env, ...extraEnv }, encoding: "utf8" });
    assert.ifError(result.error);
    return { status: result.status, stderr: result.stderr, lines: result.stdout.split("\n").filter(Boolean) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const scan = (config: readonly (readonly [string, string])[] = []) => runScan({ files: FILES, config });

test("the scan uses no regex interval, which some awks lack", () => {
  assert.doesNotMatch(SCAN, /\{[0-9]/);
});

describe("the step 2 scan over staged fixtures", () => {
  let result: Readonly<ReturnType<typeof scan>>;
  let hits: readonly string[];
  let debugHits: readonly string[];
  before(() => {
    result = Object.freeze(scan());
    hits = Object.freeze(result.lines.filter((line) => line.startsWith("secret ")));
    debugHits = Object.freeze(result.lines.filter((line) => line.startsWith("debug ")));
  });

  test("exits 0 without diagnostics", () => {
    assert.deepEqual([result.status, result.stderr], [0, ""]);
  });

  for (const [name] of POSITIVES) {
    test(`${name} gives a secret hit at its file and line`, () => {
      assert.ok(hits.includes(`secret ${casePath(name)} 2`), hits.join("\n"));
    });
  }

  for (const [index, [label]] of NEGATIVES.entries()) {
    test(`${label} gives no secret hit`, () => {
      assert.deepEqual(hits.filter((line) => line.startsWith(`secret ${casePath(`negative-${index}`)} `)), []);
    });
  }

  for (const path of PATH_CASES) {
    test(`${location(path)} gives a secret hit named by its path`, () => {
      assert.ok(hits.includes(`secret ${location(path)} 1`), hits.join("\n"));
    });
  }

  test("reports secret hits only at fixture credential lines", () => {
    assert.deepEqual(
      [...hits].sort(),
      [
        ...POSITIVES.map(([name]) => `secret ${casePath(name)} 2`),
        ...PATH_CASES.map((path) => `secret ${location(path)} 1`),
      ].sort(),
    );
  });

  test("reports exactly the credential file fixtures", () => {
    assert.deepEqual(
      result.lines.filter((line) => line.startsWith("credential file ")).sort(),
      CREDENTIAL_FILES.map((path) => `credential file ${location(path)}`).sort(),
    );
  });

  for (const [path, , debugLines] of DEBUG_FIXTURES) {
    test(`${location(path)} gives debug hits at lines [${debugLines.join(", ")}] only`, () => {
      assert.deepEqual(lineNumbers(debugHits, `debug ${location(path)} `), debugLines, debugHits.join("\n"));
    });
  }

  test("reports debug hits only in debug fixtures", () => {
    assert.deepEqual(
      debugHits.filter((hit) => !DEBUG_FIXTURES.some(([path]) => hit.startsWith(`debug ${location(path)} `))),
      [],
    );
  });

  for (const [key, value] of DIFF_CONFIGS) {
    test(`${key}=${value} leaves every scan line unchanged`, () => {
      assert.deepEqual(scan([[key, value]]), result);
    });
  }
});

describe("line numbers when Git adds context to the patch", () => {
  const original = ["one", "two", "three", "", "five", "six", "seven", "eight"];
  const fixtureValue = ["npm", "_EXAMPLE0000"].join("");
  const changed = original.map((line, index) => (index === 1 || index === 5 ? fixtureValue : line));
  const base: Files = [["context/base.txt", `${original.join("\n")}\n`]];
  const files: Files = [["context/base.txt", `${changed.join("\n")}\n`]];
  const suppressBlank: readonly (readonly [string, string])[] = [["diff.suppressBlankEmpty", "true"]];
  const cases: readonly (readonly [string, Parameters<typeof runScan>[0]])[] = [
    ["the default patch", { base, files }],
    ["diff.interHunkContext=5", { base, files, config: [["diff.interHunkContext", "5"]] }],
    ["GIT_DIFF_OPTS=-u3", { base, files, extraEnv: { GIT_DIFF_OPTS: "-u3" } }],
    [
      "diff.suppressBlankEmpty=true with diff.interHunkContext=5",
      { base, files, config: [...suppressBlank, ["diff.interHunkContext", "5"]] },
    ],
    [
      "diff.suppressBlankEmpty=true with GIT_DIFF_OPTS=-u3",
      { base, files, config: suppressBlank, extraEnv: { GIT_DIFF_OPTS: "-u3" } },
    ],
  ];
  for (const [label, options] of cases) {
    test(`${label} reports both secrets at their own lines`, () => {
      const result = runScan(options);
      assert.deepEqual(
        [result.status, result.lines.filter((line) => line.startsWith("secret "))],
        [0, ["secret context/base.txt 2", "secret context/base.txt 6"]],
      );
    });
  }
});

test("a -diff attribute does not hide a staged secret", () => {
  const result = runScan({
    files: [
      [".gitattributes", "*.json -diff\n"],
      ["config/app.json", `{\n  "${["pass", "word"].join("")}": "fixture-value"\n}\n`],
    ],
  });
  assert.deepEqual(
    [result.status, result.lines.filter((line) => line.startsWith("secret "))],
    [0, ["secret config/app.json 2"]],
  );
});

test("deletions and renames give coverage lines and no credential or secret hit", () => {
  const envFixture = `${["TOKEN", "="].join("")}fixture-value\n`;
  const result = runScan({
    base: [
      [".env", envFixture],
      ["keep.txt", "one\n"],
      ["old/gone.js", "export const gone = 1;\n"],
      ["old/moved.js", "export const moved = 1;\n"],
    ],
    files: [
      [".env", null],
      ["keep.txt", "two\n"],
      ["old/gone.js", null],
      ["old/moved.js", null],
      ["new/moved.js", "export const moved = 1;\n"],
    ],
  });
  assert.deepEqual(
    [result.status, result.lines],
    [0, ["coverage D\t.env", "coverage M\tkeep.txt", "coverage A\tnew/moved.js", "coverage D\told/gone.js", "coverage D\told/moved.js"]],
  );
});
