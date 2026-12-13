import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";

const RECIPE = new URL("../references/workflow/probe-engines-cross-vendor.md", import.meta.url);
const LISTING = readFileSync(RECIPE, "utf8").match(/```bash\n\s*(set -o pipefail;[^\n]*codex mcp list[^\n]*)\n\s*```/)?.[1];
assert.ok(LISTING);

function list(listing: string, exitCode = 0) {
  const dir = mkdtempSync(join(tmpdir(), "probe-engines-"));
  try {
    writeFileSync(join(dir, "codex"), `#!/bin/sh
printf '%s\\n' "$@" > "$FIXTURE/args"
echo "codex stderr" >&2
cat "$FIXTURE/listing" || exit 1
exit ${exitCode}
`);
    chmodSync(join(dir, "codex"), 0o755);
    writeFileSync(join(dir, "listing"), listing);
    const result = spawnSync("bash", ["-c", LISTING.replace("<working-root>", dir)], {
      encoding: "utf8", env: { PATH: `${dir}${delimiter}${process.env.PATH}`, FIXTURE: dir },
    });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, args: readFileSync(join(dir, "args"), "utf8").split("\n") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the listing prints only enabled server names with credential storage off", () => {
  const result = list(JSON.stringify([
    { name: "alpha", enabled: true, transport: { env: { TOKEN: "s3cret" } } },
    { name: "beta", enabled: false },
    { name: "a@b:c/d", enabled: true },
  ]));
  assert.deepEqual([result.status, result.stdout, result.stderr], [0, "alpha\na@b:c/d\n", ""]);
  assert.deepEqual(result.args.slice(0, 7), ["mcp", "list", "--json", "--disable", "apps", "--disable", "plugins"]);
  assert.ok(result.args.includes('mcp_oauth_credentials_store="disabled"'));
});

test("an empty listing prints nothing and succeeds", () => {
  assert.deepEqual(Object.values(list("[]")).slice(0, 3), [0, "", ""]);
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

for (const name of ["docs.v2", "a b", "x'y"]) {
  test(`a server name codex cannot override fails: ${name}`, () => {
    assert.deepEqual(Object.values(list(JSON.stringify([{ name, enabled: true }]))).slice(0, 3), [1, "", "unsafe MCP server name\n"]);
  });
}
