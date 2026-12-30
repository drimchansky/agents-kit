import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { NODE_COMPILE_CACHE } from "./fixtures/compile-cache.ts";

const SKILL = readFileSync(new URL("../skills/commit/SKILL.md", import.meta.url), "utf8");
const HELPER_PATH = SKILL.match(/Run `node <kit-root>\/(scripts\/[^ `]+)` at the root/)?.[1] ?? "";
assert.ok(HELPER_PATH, "step 2's helper command is present");
const SCAN_LINE = SKILL.match(/\n {4}(node <kit-root>\/scripts\/\S+ --require-clean [^\n]+)\n/)?.[1] ?? "";
assert.ok(SCAN_LINE.startsWith(`node <kit-root>/${HELPER_PATH} `), "step 4's scan line runs step 2's helper");
const SCRIPT = fileURLToPath(new URL(`../${HELPER_PATH}`, import.meta.url));
const EDGES = readFileSync(new URL("../references/workflow/commit-edges.md", import.meta.url), "utf8");
const FALLBACK = EDGES.match(/\n## Inline scan\n(?:(?!\n## )[\s\S])*?\n```sh\n([\s\S]*?)\n```\n/)?.[1] ?? "";
assert.ok(FALLBACK, "the fallback scan fence is present");
const BINARY_TYPE = SKILL.match(/When `(git cat-file -t <object>)` prints `blob`/)?.[1] ?? "";
const BINARY_COUNT = SKILL.match(/count with `(git cat-file blob <object> \| [^`]+)`/)?.[1] ?? "";
assert.ok(BINARY_TYPE && BINARY_COUNT, "the Binary paths commands are present");
const STAGED_READ = EDGES.match(/read its staged blob with `(git cat-file blob :0:<path>)`/)?.[1] ?? "";
const STAGED_OBJECT = SKILL.match(/Judge a staged path by its staged blob, `<object>` being `([^`]+)`/)?.[1] ?? "";
assert.equal(STAGED_OBJECT, ":0:<path>", "Binary paths names the stage-0 staged object");
const PATH_COMMAND = SKILL.match(/Read `(git diff --cached [^`]+ -- <path spec> <descendant spec>)` only/)?.[1] ?? "";
const PATH_SPEC = SKILL.match(/Form `<path spec>` as `([^`]+)`/)?.[1] ?? "";
const DESCENDANT_SPEC = SKILL.match(/and `<descendant spec>` as `([^`]+)`/)?.[1] ?? "";
assert.ok(PATH_COMMAND && PATH_SPEC && DESCENDANT_SPEC, "step 1's path command and its specs are present");
const GITLINK_OMITS = EDGES.match(/commit §1's path command minus `([^`]+)` and `([^`]+)`/)?.slice(1) ?? [];
assert.equal(GITLINK_OMITS.length, 2, "the parts a gitlink read omits are present");

const staged = (path: string) => STAGED_OBJECT.replace("<path>", path);
const pathRead = (path: string) =>
  PATH_COMMAND.replace("<path spec>", `'${PATH_SPEC.replace("<path>", path)}'`).replace(
    "<descendant spec>",
    `'${DESCENDANT_SPEC.replace("<path>", path)}'`,
  );
const gitlinkRead = (path: string) =>
  GITLINK_OMITS.reduce((command, part) => command.replace(` ${part}`, ""), PATH_COMMAND).replace(
    "<path spec>",
    `'${PATH_SPEC.replace("<path>", path)}'`,
  );
const utf16le = (text: string) => [...text].map((char) => `${char}\u0000`).join("");

const binaryCheck = (object: string) => {
  const fill = (command: string) => command.replaceAll("<object>", `'${object}'`);
  return `if [ "$(${fill(BINARY_TYPE)} 2>/dev/null)" = blob ]; then ${fill(BINARY_COUNT)}; else echo unknown; fi`;
};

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
  ["code/directive-like.py", ["#import os", "#if enabled():"], [2]],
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
  ".env.examples",
  ".env.example.key",
  ".env.d/foo.example",
  "credentials.env.example",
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
  "keys/x.pk8",
  "keys/x.ppk",
  "keys/x.der",
  "app/release.jks",
  "app/debug.keystore",
  "app/x.bks",
  "vault.kdbx",
];

const NON_CREDENTIAL_FILES: readonly string[] = [
  "id_rsa.pub",
  ".envrc",
  "keys/readme.md",
  ".env.example",
  ".env.sample",
  ".env.tab\tname.example",
  "config/.env.production.template",
  "upper/.ENV.EXAMPLE",
];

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

type Files = readonly (readonly [string, string | Uint8Array | null])[];

const HELPER: readonly string[] = [process.execPath, SCRIPT];
const INLINE_FALLBACK: readonly string[] = ["bash", "--norc", "-c", FALLBACK];

function runScan({ base = [], files, config = [], extraEnv = {}, probes = [], command = HELPER }: {
  base?: Files;
  files: Files;
  config?: readonly (readonly [string, string])[];
  extraEnv?: Readonly<Record<string, string>>;
  probes?: readonly string[];
  command?: readonly string[];
}) {
  const dir = mkdtempSync(join(tmpdir(), "commit-scan-"));
  try {
    const repo = join(dir, "repo");
    const home = join(dir, "home");
    mkdirSync(repo);
    mkdirSync(home);
    const env = {
      PATH: process.env.PATH,
      HOME: home,
      GIT_CONFIG_NOSYSTEM: "1",
      NODE_COMPILE_CACHE,
      NODE_OPTIONS: "--disable-warning=ExperimentalWarning",
    };
    const git = (...args: string[]) => {
      const run = spawnSync("git", args, { cwd: repo, env, encoding: "utf8" });
      assert.equal(run.status, 0, run.stderr);
    };
    const write = (entries: Files) => {
      for (const [path, content] of entries) {
        if (content === null) {
          rmSync(join(repo, path), { recursive: true });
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
    const result = spawnSync(command[0], command.slice(1), { cwd: repo, env: { ...env, ...extraEnv }, encoding: "utf8" });
    assert.ifError(result.error);
    const probed = probes.map((probe) => spawnSync("bash", ["--norc", "-c", probe], { cwd: repo, env, encoding: "utf8" }).stdout.trim());
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, lines: result.stdout.split("\n").filter(Boolean), probed };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const scan = (config: readonly (readonly [string, string])[] = []) => runScan({ files: FILES, config });

const scanWithSubmodule = (options: Pick<Parameters<typeof runScan>[0], "config" | "probes">) =>
  runScan({
    files: [],
    ...options,
    command: [
      "bash",
      "--norc",
      "-c",
      `git init -q sub && printf '${["TOKEN", "="].join("")}fixture-value\\n' >sub/a.txt && git -C sub add a.txt &&
        git -C sub -c user.name=Fixture -c user.email=fixture@example.invalid commit -q -m one &&
        git -c advice.addEmbeddedRepo=false add sub && exec "$@"`,
      "bash",
      ...HELPER,
    ],
  });

const quotedPath = (tool: string) => {
  const found = spawnSync("/bin/sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim();
  assert.ok(found, `${tool} is on PATH`);
  return `'${found.replaceAll("'", "'\\''")}'`;
};

const SCAN_TOOLS: readonly string[] = ["bash", "git", "awk", "tr"];

function withTools<T>(replaced: Readonly<Record<string, string | null>>, run: (path: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "commit-scan-tools-"));
  try {
    for (const tool of SCAN_TOOLS) {
      const body = tool in replaced ? replaced[tool] : `exec ${quotedPath(tool)} "$@"`;
      if (body !== null) writeFileSync(join(dir, tool), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    }
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the fallback fence is the program the helper passes to bash", () => {
  const { status, stdout } = withTools({ bash: `for last; do :; done; printf '%s' "$last"` }, (path) =>
    runScan({ files: [], extraEnv: { PATH: path } }),
  );
  assert.deepEqual([status, stdout], [0, FALLBACK]);
});

test("the scan uses no regex interval, which some awks lack", () => {
  assert.doesNotMatch(FALLBACK, /\{[0-9]/);
});

const ENV_FILE: Files = [["config/.env.local", `${["TOKEN", "="].join("")}fixture-value\n`]];
const ENV_FILE_RESULT: readonly string[] = ["coverage A\tconfig/.env.local", "credential file config/.env.local", "secret config/.env.local 1"];

describe("the caller's bash setup does not change the result", () => {
  const SETUPS: readonly (readonly [string, string])[] = [
    ["a BASH_ENV file that exits", "echo 'exit 0' >../startup; export BASH_ENV=../startup"],
    ["an exported function named command", "command() { :; }; export -f command"],
  ];
  for (const [label, setup] of SETUPS) {
    test(label, () => {
      const result = runScan({ files: ENV_FILE, command: ["bash", "--norc", "-c", `${setup}; exec "$@"`, "bash", ...HELPER] });
      assert.deepEqual([result.status, result.lines], [0, ENV_FILE_RESULT]);
    });
  }

  test("shell functions named like the tools, in the fallback", () => {
    const setup = "git() { :; }; awk() { :; }; tr() { :; }";
    const result = runScan({ files: ENV_FILE, command: ["bash", "--norc", "-c", `${setup}\n${FALLBACK}`] });
    assert.deepEqual([result.status, result.lines], [0, ENV_FILE_RESULT]);
  });
});

test("a staged name that is not valid UTF-8 keeps its bytes", () => {
  const { status, stdout } = runScan({
    files: [],
    command: [
      "bash",
      "--norc",
      "-c",
      `blob=$(printf 'a\\n' | git hash-object -w --stdin) &&
        printf '100644 %s\\tname-\\377.txt\\n' "$blob" | git update-index --index-info &&
        "$@" | od -An -v -tx1 | tr -d ' \\n'; exit "\${PIPESTATUS[0]}"`,
      "bash",
      ...HELPER,
    ],
  });
  assert.deepEqual([status, stdout], [0, Buffer.from("coverage A\tname-\u00ff.txt\n", "latin1").toString("hex")]);
});

test("diff.relative in a subdirectory hides no staged path", () => {
  const { status, lines } = runScan({
    files: [...ENV_FILE, ["sub/a.txt", "a\n"]],
    config: [["diff.relative", "true"]],
    command: ["bash", "--norc", "-c", 'cd sub && exec "$@"', "bash", ...HELPER],
  });
  const [coverage, credentialFile, secret] = ENV_FILE_RESULT;
  assert.deepEqual([status, lines], [0, [coverage, credentialFile, "coverage A\tsub/a.txt", secret]]);
});

test("diff.submodule=diff reports no line from inside a staged submodule", () => {
  const { status, lines } = scanWithSubmodule({ config: [["diff.submodule", "diff"]] });
  assert.deepEqual([status, lines], [0, ["coverage A\tsub"]]);
});

describe("a scan that cannot complete exits 2 with a reason and no output", () => {
  const files = ENV_FILE;
  const failure = ({ status, stdout, stderr }: { status: number | null; stdout: string; stderr: string }) => ({
    status,
    stdout,
    reason: stderr.split("\n").find((line) => line.startsWith("[commit-scan] ")) ?? "",
  });
  const assertFailed = (result: Parameters<typeof failure>[0], reason: RegExp) => {
    const failed = failure(result);
    assert.deepEqual([failed.status, failed.stdout], [2, ""], result.stderr);
    assert.match(failed.reason, reason);
  };

  test("the limited PATH itself completes the scan", () => {
    const result = withTools({}, (path) => runScan({ files, extraEnv: { PATH: path } }));
    assert.deepEqual([result.status, result.lines], [0, ENV_FILE_RESULT]);
  });

  test("outside a Git repository", () => {
    const dir = mkdtempSync(join(tmpdir(), "commit-scan-outside-"));
    try {
      const env = {
        PATH: process.env.PATH,
        HOME: dir,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CEILING_DIRECTORIES: dirname(realpathSync(dir)),
        NODE_COMPILE_CACHE,
      };
      assertFailed(spawnSync(process.execPath, [SCRIPT], { cwd: dir, env, encoding: "utf8" }), /scan failed with status 1$/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("with an argument", () => {
    assertFailed(runScan({ files, command: [...HELPER, "--all"] }), /usage: node scripts\/commit-scan\.ts \[--require-clean\]$/);
  });

  test("with --require-clean, for a failed scan and for a further argument", () => {
    const command = [...HELPER, "--require-clean"];
    assertFailed(withTools({ awk: null }, (path) => runScan({ files, command, extraEnv: { PATH: path } })), /scan failed with status 1$/);
    assertFailed(runScan({ files, command: [...command, "--all"] }), /usage: node scripts\/commit-scan\.ts \[--require-clean\]$/);
  });

  test("when stdout refuses the write", () => {
    assertFailed(runScan({ files, command: ["bash", "--norc", "-c", '"$@" 1</dev/null', "bash", ...HELPER] }), /EBADF: /);
  });

  const TOOL_FAILURES: readonly (readonly [string, Readonly<Record<string, string | null>>, RegExp])[] = [
    ["without bash", { bash: null }, /cannot run bash: /],
    ["without awk", { awk: null }, /scan failed with status 1$/],
    ["without tr", { tr: null }, /scan failed with status 127$/],
    [
      "when the patch read fails after the coverage read",
      { git: `case " $* " in *" -U0 "*) exit 3 ;; esac; exec ${quotedPath("git")} "$@"` },
      /scan failed with status 3$/,
    ],
    ["when the scan program is killed", { bash: "kill -KILL $$" }, /scan stopped by SIGKILL$/],
  ];
  for (const [label, replaced, reason] of TOOL_FAILURES) {
    test(label, () => {
      assertFailed(withTools(replaced, (path) => runScan({ files, extraEnv: { PATH: path } })), reason);
    });
  }
});

describe("step 4's scan line before the commit", () => {
  const command = [
    "bash",
    "--norc",
    "-c",
    `${SCAN_LINE.replace(`node <kit-root>/${HELPER_PATH}`, '"$@"')}\necho COMMITTED`,
    "bash",
    ...HELPER,
  ];
  const CASES: readonly (readonly [string, string, Readonly<Record<string, string | null>>, readonly [number, string]])[] = [
    ["a clean scan reaches the commit", "const answer = 1;", {}, [0, "COMMITTED\n"]],
    ["a harmless match stops before the commit", "// wait for a new answer", {}, [1, "COMMIT-STOP scan not clean\n"]],
    ["a secret stops before the commit", `${["TOKEN", "="].join("")}fixture-value`, {}, [1, "COMMIT-STOP scan not clean\n"]],
    ["a failed scan stops before the commit", "const answer = 1;", { awk: "exit 1" }, [1, "COMMIT-STOP scan not clean\n"]],
  ];
  for (const [label, line, replaced, expected] of CASES) {
    test(label, () => {
      const { status, stdout } = withTools(replaced, (path) =>
        runScan({ files: [["code/answer.js", `${line}\n`]], command, extraEnv: { PATH: path } }),
      );
      assert.deepEqual([status, stdout], expected);
    });
  }
});

const debugLines = (count: number): Files => [["many.js", ["console", ".log(x);\n"].join("").repeat(count)]];

test("a reader that closes the pipe before a result over 1 MiB ends leaves exit 0", () => {
  const { status, stdout, stderr } = runScan({
    files: debugLines(60_000),
    command: ["bash", "--norc", "-c", '"$@" | head -c 64; exit "${PIPESTATUS[0]}"', "bash", ...HELPER],
  });
  assert.deepEqual([status, stderr, stdout.length], [0, "", 64]);
});

describe("a result written to a file", () => {
  const files = debugLines(200);
  let complete: string;
  before(() => {
    const { status, stdout, stderr } = runScan({ files });
    assert.equal(status, 0, stderr);
    complete = stdout;
  });
  const toFile = (setup: string) =>
    runScan({
      files,
      command: ["bash", "--norc", "-c", `(${setup}"$@" >../out); status=$?; cat ../out; exit "$status"`, "bash", ...HELPER],
      extraEnv: { NODE_DISABLE_COMPILE_CACHE: "1" },
    });

  test("arrives whole", () => {
    const { status, stdout } = toFile("");
    assert.deepEqual([status, stdout], [0, complete]);
  });

  test("exits 2 with a reason when the file takes only part of it", () => {
    const { status, stdout, stderr } = toFile("ulimit -f 1; ");
    assert.deepEqual([status, stdout], [2, complete.slice(0, 1024)], stderr);
    assert.match(stderr, /^\[commit-scan\] EFBIG: /m);
  });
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

  test("the inline fallback gives the same result", () => {
    assert.deepEqual(runScan({ files: FILES, command: INLINE_FALLBACK }), result);
  });

  test("--require-clean changes only the exit status, to 1", () => {
    assert.deepEqual(runScan({ files: FILES, command: [...HELPER, "--require-clean"] }), { ...result, status: 1 });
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

test("a NUL byte hides no secret or debug hit", () => {
  const result = runScan({
    files: [
      ["bin/blob.dat", `a\u0000b ${["sk", "-EXAMPLEEXAMPLE"].join("")}\n${["// fixture", "(x);"].join("")}\n`],
      ["code/text.js", `${["// const", " x = 1;"].join("")}\n`],
    ],
  });
  assert.deepEqual(
    [result.status, result.lines.filter((line) => !line.startsWith("coverage "))],
    [0, ["secret bin/blob.dat 1", "debug bin/blob.dat 2", "debug code/text.js 1"]],
  );
});

test("a NUL byte between binary fields keeps a credential's left boundary", () => {
  const result = runScan({
    files: [["bin/fields.dat", `user\u0000${["gh", "p_EXAMPLEEXAMPLE"].join("")}\u0000\n`]],
  });
  assert.deepEqual(
    [result.status, result.lines.filter((line) => !line.startsWith("coverage "))],
    [0, ["secret bin/fields.dat 1"]],
  );
});

describe("the Binary paths check", () => {
  for (const path of ["keys/client.p12", "app/release.jks", "app/debug.keystore", "vault.kdbx", "keys/server.der"]) {
    test(`binary ${path} checks as binary and still gives its credential file line`, () => {
      const result = runScan({
        files: [[path, "0\u0082\u0000\u0004\u0002\u0001\u0003\n"]],
        probes: [binaryCheck(staged(path))],
      });
      assert.deepEqual(
        [result.status, result.lines.filter((line) => !line.startsWith("coverage ")), result.probed],
        [0, [`credential file ${path}`], ["1"]],
      );
    });
  }

  test("a deletion checks by its HEAD blob, and its staged object is unknown", () => {
    const result = runScan({
      base: [["logo.png", "\u0089PNG\u0000\u0001\u0002\n"]],
      files: [["logo.png", null]],
      probes: [binaryCheck(staged("logo.png")), binaryCheck("HEAD:logo.png")],
    });
    assert.deepEqual([result.status, result.lines, result.probed], [0, ["coverage D\tlogo.png"], ["unknown", "1"]]);
  });

  test("a text file replacing a binary checks binary on its HEAD side only, and its staged read prints the text", () => {
    assert.ok(STAGED_READ, "the Binary paths staged read is present");
    const result = runScan({
      base: [["asset.bin", "\u0089PNG\u0000\u0001\u0002\n"]],
      files: [["asset.bin", "plain text\n"]],
      probes: [binaryCheck(staged("asset.bin")), binaryCheck("HEAD:asset.bin"), STAGED_READ.replace("<path>", "'asset.bin'")],
    });
    assert.deepEqual([result.status, result.lines, result.probed], [0, ["coverage M\tasset.bin"], ["0", "1", "plain text"]]);
  });

  test("a NUL past the first 8000 bytes leaves a text path non-binary with its debug hit", () => {
    const debugLine = ["console", ".log(x);"].join("");
    const result = runScan({
      files: [["code/late-nul.js", `${debugLine}\n${"x".repeat(8100)}\u0000\n`]],
      probes: [binaryCheck(staged("code/late-nul.js"))],
    });
    assert.deepEqual(
      [result.status, result.lines.filter((line) => !line.startsWith("coverage ")), result.probed],
      [0, ["debug code/late-nul.js 1"], ["0"]],
    );
  });

  test("a UTF-16LE file checks as binary and still gives its secret hit", () => {
    const fixtureLine = ["pass", "word=fixture-value"].join("");
    const result = runScan({
      files: [["config/settings.xml", utf16le(`Fixture line.\n${fixtureLine}\n`)]],
      probes: [binaryCheck(staged("config/settings.xml"))],
    });
    assert.deepEqual(
      [result.status, result.lines.filter((line) => !line.startsWith("coverage ")), Number(result.probed[0]) > 0],
      [0, ["secret config/settings.xml 2"], true],
    );
  });

  test("UTF-16 text keeps its debug hits through the UTF-16 check, mixed-script text included, and other binaries do not", () => {
    const utf16Check = EDGES.match(/Drop its `debug` matches unless `([^`]+)` prints `utf16`/)?.[1] ?? "";
    assert.ok(utf16Check, "the Binary paths UTF-16 check is present");
    const debugLine = ["console", ".log(a);"].join("");
    const result = runScan({
      files: [
        ["code/bom.js", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`${debugLine}\n`, "utf16le")])],
        ["code/plain.js", utf16le(`${debugLine}\n`)],
        ["code/mixed.js", Buffer.from(`${["console", '.log("東京一");'].join("")}\n`, "utf16le")],
        ["asset.bin", "\u0089PNG\u0000\u0001\u0002\n"],
      ],
      probes: ["code/bom.js", "code/plain.js", "code/mixed.js", "asset.bin"].map((path) => utf16Check.replace("<path>", `'${path}'`)),
    });
    assert.deepEqual(
      [result.status, result.lines.filter((line) => line.startsWith("debug ")).sort(), result.probed],
      [0, ["debug code/bom.js 1", "debug code/mixed.js 1", "debug code/plain.js 1"], ["utf16", "utf16", "utf16", "other"]],
    );
  });

  test("a byte-order mark does not hide commented-out code on line 1", () => {
    const commented = "// const x = 1;\n";
    const result = runScan({
      files: [
        ["code/bom16.js", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(commented, "utf16le")])],
        ["code/bom8.js", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(commented)])],
      ],
    });
    assert.deepEqual(
      [result.status, result.lines.filter((line) => line.startsWith("debug ")).sort()],
      [0, ["debug code/bom16.js 1", "debug code/bom8.js 1"]],
    );
  });

  test("a staged name with a stage-like prefix checks its own blob", () => {
    const result = runScan({
      files: [
        ["config", "plain text\n"],
        ["0:config", "BIN\u0000\u0001\u0002\n"],
      ],
      probes: [binaryCheck(staged("0:config")), binaryCheck(staged("config"))],
    });
    assert.deepEqual([result.status, result.probed], [0, ["1", "0"]]);
  });
});

describe("step 1's path command", () => {
  const binary = "\u0089PNG\u0000\u0001\u0002\n";

  test("a file replaced by a directory of the same name reads only the file", () => {
    const result = runScan({
      base: [["assets", "plain text\n"]],
      files: [
        ["assets", null],
        ["assets/image.png", binary],
      ],
      probes: [pathRead("assets")],
    });
    assert.deepEqual(
      [result.probed[0].includes("diff --git a/assets b/assets"), result.probed[0].includes("image.png")],
      [true, false],
    );
  });

  test("a directory replaced by a file of the same name reads only the file", () => {
    const result = runScan({
      base: [["assets/image.png", binary]],
      files: [
        ["assets", null],
        ["assets", "plain text\n"],
      ],
      probes: [pathRead("assets")],
    });
    assert.deepEqual(
      [result.probed[0].includes("diff --git a/assets b/assets"), result.probed[0].includes("image.png")],
      [true, false],
    );
  });
});

test("a staged submodule's commit shows in the read for a path whose object is no blob", () => {
  const { status, lines, probed } = scanWithSubmodule({ probes: [binaryCheck(staged("sub")), gitlinkRead("sub")] });
  assert.deepEqual([status, lines, probed[0]], [0, ["coverage A\tsub"], "unknown"]);
  assert.match(probed[1], /^\+Subproject commit [0-9a-f]+$/m);
});

test("copy detection hides no secret or debug hit in a copied file", () => {
  const content = `${["console", ".log(x);"].join("")}\n${["TOKEN", "="].join("")}fixture-value\n`;
  const result = runScan({
    config: [["diff.renames", "copies"]],
    base: [["src/orig.js", content]],
    files: [
      ["src/orig.js", `${content}export const changed = 1;\n`],
      ["src/copy.js", content],
    ],
  });
  assert.deepEqual(
    [result.status, result.lines.filter((line) => !line.startsWith("coverage "))],
    [0, ["debug src/copy.js 1", "secret src/copy.js 2"]],
  );
});

test("a .env template gets no credential file line and keeps its secret hit", () => {
  const result = runScan({ files: [[".env.example", `${["TOKEN", "="].join("")}fixture-value\n`]] });
  assert.deepEqual([result.status, result.lines], [0, ["coverage A\t.env.example", "secret .env.example 1"]]);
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
