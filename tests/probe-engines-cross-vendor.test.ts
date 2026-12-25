import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { NODE_COMPILE_CACHE } from "./fixtures/compile-cache.ts";

const RECIPE = new URL("../references/workflow/probe-engines-cross-vendor.md", import.meta.url);
const fence = (start: string) => {
  const command = readFileSync(RECIPE, "utf8").match(new RegExp("```bash\\n\\s*(" + start + "[\\s\\S]*?)\\n\\s*```"))?.[1];
  assert.ok(command, start);
  return command;
};
const LISTING = fence("set -o pipefail");

function list(listing: string, exitCode = 0) {
  const dir = mkdtempSync(join(tmpdir(), "probe-engines-"));
  try {
    const root = join(dir, "project with spaces");
    mkdirSync(join(dir, "project"));
    mkdirSync(root);
    writeFileSync(join(dir, "codex"), `#!/bin/sh
pwd -P > "$FIXTURE/cwd"
printf '%s\\n' "$@" > "$FIXTURE/args"
echo "codex stderr" >&2
cat "$FIXTURE/listing" || exit 1
exit ${exitCode}
`);
    chmodSync(join(dir, "codex"), 0o755);
    writeFileSync(join(dir, "listing"), listing);
    const result = spawnSync("bash", ["--norc", "-c", LISTING], {
      encoding: "utf8", env: { PATH: `${dir}${delimiter}${process.env.PATH}`, FIXTURE: dir, WORKING_ROOT: root, NODE_COMPILE_CACHE },
    });
    const cwd = join(dir, "cwd");
    assert.ok(existsSync(cwd), result.stderr || "the listing did not run codex");
    assert.equal(readFileSync(cwd, "utf8").trimEnd(), realpathSync(root));
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, args: readFileSync(join(dir, "args"), "utf8").split("\n") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the listing emits one override with literal keys for enabled servers only", () => {
  const result = list(JSON.stringify([
    { name: "alpha", enabled: true, transport: { env: { TOKEN: "s3cret" } } },
    { name: "beta", enabled: false },
    { name: "a@b:c/d", enabled: true },
    { name: "docs.v2", enabled: true },
  ]));
  const override = 'mcp_servers={"alpha"={enabled=false},"a@b:c/d"={enabled=false},"docs.v2"={enabled=false}}\n';
  assert.deepEqual([result.status, result.stdout, result.stderr], [0, override, ""]);
  assert.deepEqual(result.args.slice(0, 7), ["mcp", "list", "--json", "--disable", "apps", "--disable", "plugins"]);
  assert.ok(result.args.includes('mcp_oauth_credentials_store="disabled"'));
});

test("an empty listing prints nothing and succeeds", () => {
  assert.deepEqual(Object.values(list("[]")).slice(0, 3), [0, "", ""]);
});

test("a listing with only disabled servers needs no override", () => {
  const { status, stdout, stderr } = list('[{"name":"docs.v2","enabled":false}]');
  assert.deepEqual([status, stdout, stderr], [0, "", ""]);
});

test("a failed codex run reports listing failed without its stderr", () => {
  assert.deepEqual(Object.values(list("", 1)).slice(0, 3), [1, "", "listing failed\n"]);
});

test("the pipeline preserves a failed codex exit even with a valid empty listing", () => {
  const { status, stdout, stderr } = list("[]", 7);
  assert.deepEqual([status, stdout, stderr], [7, "", ""]);
});

for (const listing of ["not json", '{"servers":[]}', "[null]", '[{"name":"alpha"}]', '[{"enabled":true}]', '[{"name":1,"enabled":true}]']) {
  test(`an unrecognized listing fails closed: ${listing}`, () => {
    assert.deepEqual(Object.values(list(listing)).slice(0, 3), [1, "", "unreadable MCP listing\n"]);
  });
}

for (const name of ["", "a b", "x'y", 'x"y']) {
  test(`the listing rejects an unsafe server name: ${name}`, () => {
    assert.deepEqual(Object.values(list(JSON.stringify([{ name, enabled: true }]))).slice(0, 3), [1, "", "unsafe MCP server name\n"]);
  });
}

function launch(engine: "codex" | "claude", command: string) {
  const dir = mkdtempSync(join(tmpdir(), "probe-launch-"));
  try {
    writeFileSync(join(dir, engine), `#!/bin/sh
printf '%s\\n' "$@" > "$FIXTURE/args"
cat > "$FIXTURE/input"
`);
    chmodSync(join(dir, engine), 0o755);
    writeFileSync(join(dir, "probe-prompt.md"), "fixture prompt\n");
    const values: Record<string, string> = { "search mode": "-c 'web_search=\"cached\"'", "server overrides": "-c 'mcp_servers={}'", scratch: dir, "working-root": dir };
    const result = spawnSync("bash", ["--norc", "-c", command.replace(/<([a-z][a-z -]*)>/g, (_, name) => values[name])], {
      encoding: "utf8", env: { PATH: `${dir}${delimiter}${process.env.PATH}`, FIXTURE: dir, WORKING_ROOT: dir },
    });
    assert.deepEqual([result.status, result.stderr], [0, ""]);
    assert.equal(readFileSync(join(dir, "input"), "utf8"), engine === "codex" ? `Read ${dir}/probe-prompt.md in full and follow it.\n` : "fixture prompt\n");
    const args = readFileSync(join(dir, "args"), "utf8").trimEnd().split("\n");
    return { args, valuesOf: (flag: string) => args.filter((_, index) => args[index - 1] === flag) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the Codex launch passes the skill and agent switches and the chosen search mode", () => {
  const { args, valuesOf } = launch("codex", fence("codex exec"));
  assert(args.includes("--no-subagents"));
  assert.deepEqual(valuesOf("--disable"), ["apps", "plugins", "hooks", "multi_agent_v2"]);
  for (const value of ["skills.include_instructions=false", 'web_search="cached"', "mcp_servers={}"]) assert(valuesOf("-c").includes(value), value);
  assert.equal(args.at(-1), "-");
});

test("the Claude launch passes the skill and agent switches in plan mode", () => {
  const { args, valuesOf } = launch("claude", fence("cd <working-root> && claude"));
  assert(args.includes("--disable-slash-commands"));
  assert.deepEqual(valuesOf("--permission-mode"), ["plan"]);
  assert.deepEqual(args.slice(args.indexOf("--disallowedTools")), ["--disallowedTools", "Agent", "Workflow", "RemoteTrigger"]);
});
