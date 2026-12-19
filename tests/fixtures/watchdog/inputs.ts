import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { delimiter } from "node:path";
import { gateRecipe } from "../../../scripts/watchdog-recovery.ts";
import { exec } from "../process.ts";

process.chdir("parent/kit");
const spec = "tests/invocation-gate.test.ts";
const args = ["--test", "--test-isolation=none", spec];
const recipe = () => gateRecipe("node", args);
for (const command of ["sh", "nx", "invocation-gate.test.ts", "./node"]) assert.equal(gateRecipe(command, args), undefined);
for (const other of [["--test"], ["--test", spec], [...args, spec], [...args, "--label", spec],
  ["--test", "--test-isolation=none", "tests/setup-install.test.ts"], ["-e", spec]]) {
  assert.equal(gateRecipe("node", other), undefined);
}
for (const key of ["NODE_OPTIONS", "NODE_TEST_CONTEXT", "NODE_V8_COVERAGE", "DYLD_INSERT_LIBRARIES", "LD_PRELOAD"]) {
  process.env[key] = "unexpected";
  assert.equal(recipe(), undefined);
  delete process.env[key];
}
const path = process.env.PATH;
symlinkSync("/bin/sh", "node");
process.env.PATH = "." + delimiter + path;
assert.equal(recipe(), undefined);
process.env.PATH = path;

const parent = "../package.json";
const runSpec = () => exec(process.execPath, args, { timeout: 5000, encoding: "utf8" });
const before = await runSpec();
assert.equal(before.status, 0, before.stderr);
const inherited = recipe();
assert.ok(inherited?.());
writeFileSync(parent, '{"type":"commonjs"}');
const after = await runSpec();
assert.equal(after.status, 1, after.stderr);
assert.equal(inherited(), false);

function assertChanged(change: () => void) {
  const unchanged = recipe();
  assert.ok(unchanged?.());
  change();
  assert.equal(unchanged(), false);
}
assertChanged(() => writeFileSync(parent, '{"type":"module"}'));
assertChanged(() => unlinkSync(parent));
assertChanged(() => symlinkSync("../package.json", parent));
assert.equal(recipe(), undefined);
unlinkSync(parent);

writeFileSync("tests/package.json", "{}");
const local = recipe();
assert.ok(local?.());
writeFileSync("package.json", "{}");
writeFileSync(parent, "{}");
assert.equal(local(), true);

assertChanged(() => unlinkSync("tests/package.json"));
assertChanged(() => unlinkSync("package.json"));
assertChanged(() => appendFileSync("references/workflow/skill-conventions.md", "\n"));
assertChanged(() => appendFileSync("skills/implement/agents/openai.yaml", "\n"));
assertChanged(() => appendFileSync("skills/implement/SKILL.md", "\n"));
assertChanged(() => mkdirSync("skills/new"));
assertChanged(() => writeFileSync("skills/new/SKILL.md", "added"));
assertChanged(() => appendFileSync(spec, "\n"));
assert.equal(recipe(), undefined);
