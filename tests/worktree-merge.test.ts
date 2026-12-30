import "./fixtures/compile-cache.ts";
import { exec } from "./fixtures/process.ts";
import assert from "node:assert";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const TESTS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_DIR = resolve(TESTS_DIR, "..");
const SCRIPT = join(REPO_DIR, "scripts", "worktree-merge.ts");
const TEST_ROOT = realpathSync(mkdtempSync(join(tmpdir(), "agents-kit-worktree-merge-")));
process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ""} --disable-warning=ExperimentalWarning`;

after(() => rmSync(TEST_ROOT, { recursive: true, force: true }));

interface Run {
  readonly stdout: string;
  readonly stderr: string;
}

async function run(expectedStatus: number, args: readonly string[], env?: NodeJS.ProcessEnv, cwd?: string): Promise<Run> {
  const result = await exec(process.execPath, [SCRIPT, ...args], { cwd, env: env ?? process.env, encoding: "utf8", timeout: 60_000 });
  assert.strictEqual(
    result.status,
    expectedStatus,
    `expected exit ${expectedStatus}, got ${result.status} for: ${args.join(" ")}\n` +
      `${result.stdout}${result.stderr || result.error?.message || ""}`,
  );
  return { stdout: result.stdout, stderr: result.stderr };
}

function withFilesystemHook(dir: string, hook: string): NodeJS.ProcessEnv {
  const preload = join(dir, "filesystem.mjs");
  write(preload, `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
function afterDisplacing(hook) {
  const { renameSync, rmdirSync } = fs;
  let displaced;
  fs.renameSync = (source, target) => {
    renameSync(source, target);
    displaced = source;
  };
  fs.rmdirSync = (directory, ...args) => {
    rmdirSync(directory, ...args);
    if (displaced === undefined || !directory.includes("/.worktree-merge-")) return;
    const file = displaced;
    displaced = undefined;
    hook(file);
  };
}
${hook}
syncBuiltinESMExports();
`);
  return { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(preload)}` };
}

async function git(cwd: string, ...args: readonly string[]): Promise<string> {
  const result = await exec("git", args, { cwd, encoding: "utf8" });
  assert.strictEqual(result.status, 0, `git ${args.join(" ")} failed:\n${result.stderr}`);
  return result.stdout;
}

async function commit(cwd: string, ...args: readonly string[]): Promise<void> {
  await git(cwd, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", "commit", ...args);
}

let caseCounter = 0;

function newCase(): { readonly dir: string; readonly path: (name: string) => string } {
  caseCounter += 1;
  const dir = join(TEST_ROOT, `case-${caseCounter}`);
  mkdirSync(dir, { recursive: true });
  return { dir, path: (name: string) => join(dir, name) };
}

function write(file: string, body: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
}

function seededPair(dir: string): { readonly shared: string; readonly worktree: string } {
  const shared = join(dir, "shared");
  const worktree = join(dir, "worktree");
  for (const root of [shared, worktree]) {
    write(join(root, "src", "app.ts"), "export const app = 1;\n");
    write(join(root, "src", "util.ts"), "export const util = 1;\n");
    write(join(root, "docs", "readme.md"), "# readme\n");
  }
  return { shared, worktree };
}

async function baseline(dir: string, tree: string, extra: readonly string[] = []): Promise<string> {
  const manifest = join(dir, "baseline.json");
  await run(0, ["baseline", tree, "--out", manifest, ...extra]);
  return manifest;
}

async function checkedManifest(dir: string, tree: string): Promise<string> {
  const reference = await baseline(dir, tree);
  const manifest = join(dir, "checked.json");
  await run(0, ["check", tree, "--baseline", reference, "--surface", ".", "--out", manifest]);
  return manifest;
}

describe("concurrent", { concurrency: 6 }, () => {
test("baseline manifests every path and prunes the tool trees", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  write(join(tree, "src", "app.ts"), "a\n");
  write(join(tree, ".git", "HEAD"), "ref\n");
  write(join(tree, "node_modules", "dep", "index.js"), "x\n");
  write(join(tree, ".nx", "workspace-data", "cache"), "y\n");
  write(join(tree, "cache", "state"), "z\n");

  write(join(tree, "src", "cache", "x.ts"), "c\n");
  write(join(tree, "src", "node_modules", "nested", "index.js"), "n\n");

  const manifest = join(dir, "m.json");
  const result = await run(0, ["baseline", tree, "--out", manifest, "--prune", ".nx", "--prune", "./cache/"]);
  assert.match(result.stdout, /paths 2$/m);

  const parsed = JSON.parse(readFileSync(manifest, "utf8"));
  assert.deepStrictEqual(Object.keys(parsed.entries), ["src/app.ts", "src/cache/x.ts"]);
  assert.strictEqual(parsed.root, realpathSync(tree));
  assert.strictEqual(parsed.gitignore, false, "a tree outside any checkout is measured unfiltered");
  assert.deepStrictEqual(parsed.prunes, [".nx", "cache"]);
});

test("prune takes an absolute path inside the root and refuses one outside it or covering it", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  write(join(tree, "src", "app.ts"), "a\n");
  write(join(tree, ".nx", "workspace-data", "cache"), "y\n");

  const manifest = join(dir, "m.json");
  await run(0, ["baseline", tree, "--out", manifest, "--prune", join(tree, ".nx")]);
  assert.deepStrictEqual(Object.keys(JSON.parse(readFileSync(manifest, "utf8")).entries), ["src/app.ts"]);

  assert.match(
    (await run(2, ["baseline", tree, "--out", manifest, "--prune", join(dir, "elsewhere")])).stderr,
    /prune outside the root/,
  );
  assert.match((await run(2, ["baseline", tree, "--out", manifest, "--prune", "."])).stderr, /prune covers the whole tree/);
  assert.match((await run(2, ["baseline", tree, "--out", manifest, "--prune", tree])).stderr, /prune covers the whole tree/);
});

test("baseline records a symlink by its target and never walks through it", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  const outside = path("outside");
  write(join(outside, "secret.ts"), "should not be walked\n");
  write(join(tree, "src", "app.ts"), "a\n");
  symlinkSync(outside, join(tree, "linked"));

  const manifest = join(dir, "m.json");
  await run(0, ["baseline", tree, "--out", manifest]);
  const parsed = JSON.parse(readFileSync(manifest, "utf8"));
  assert.deepStrictEqual(Object.keys(parsed.entries).sort(), ["linked", "src/app.ts"]);
  assert.strictEqual(parsed.entries["linked"].t, "l");
  assert.strictEqual(parsed.entries["linked"].d, outside);
});

test("check reports an empty delta for an untouched worktree", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);

  const result = await run(0, ["check", worktree, "--baseline", manifest, "--surface", "src"]);
  assert.match(result.stdout, /^delta 0 · escapes 0$/m);
});

test("check classifies additions, modifications, deletions, and the executable bit", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);

  write(join(worktree, "src", "app.ts"), "export const app = 2;\n");
  write(join(worktree, "src", "added.ts"), "export const added = 1;\n");
  rmSync(join(worktree, "src", "util.ts"));
  chmodSync(join(worktree, "docs", "readme.md"), 0o755);

  const result = await run(0, [
    "check",
    worktree,
    "--baseline",
    manifest,
    "--surface",
    "src",
    "--surface",
    "docs/readme.md",
  ]);
  assert.match(result.stdout, /^modified\s+docs\/readme\.md$/m);
  assert.match(result.stdout, /^added\s+src\/added\.ts$/m);
  assert.match(result.stdout, /^modified\s+src\/app\.ts$/m);
  assert.match(result.stdout, /^deleted\s+src\/util\.ts$/m);
  assert.match(result.stdout, /^delta 4 · escapes 0$/m);
});

test("check and apply measure permission-only changes even when executable status stays the same", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  chmodSync(path("shared/src/app.ts"), 0o654);
  chmodSync(path("shared/src/util.ts"), 0o644);
  const manifest = await baseline(dir, shared);
  chmodSync(path("worktree/src/app.ts"), 0o754);
  chmodSync(path("worktree/src/util.ts"), 0o1600);

  const next = path("checked.json");
  const result = await run(0, ["check", worktree, "--baseline", manifest, "--surface", "src", "--out", next]);
  assert.match(result.stdout, /^modified src\/app\.ts$/m);
  assert.match(result.stdout, /^modified src\/util\.ts$/m);
  assert.strictEqual(JSON.parse(readFileSync(next, "utf8")).entries["src/util.ts"].mode, 0o1600);
  await run(0, applyArgs(worktree, manifest, shared, path("receipt.json")));
  assert.strictEqual(lstatSync(path("shared/src/app.ts")).mode & 0o7777, 0o754);
  assert.strictEqual(lstatSync(path("shared/src/util.ts")).mode & 0o7777, 0o1600);
});

test("check and apply refuse an out-of-surface mode change before writing", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  chmodSync(path("shared/docs/readme.md"), 0o644);
  const manifest = await baseline(dir, shared);
  chmodSync(path("worktree/docs/readme.md"), 0o1644);
  write(path("worktree/src/app.ts"), "changed\n");
  const next = path("checked.json");
  const receipt = path("receipt.json");

  const checked = await run(1, ["check", worktree, "--baseline", manifest, "--surface", "src", "--out", next]);
  assert.match(checked.stdout, /^modified\s+docs\/readme\.md\s+ESCAPE$/m);
  assert.ok(!existsSync(next));
  const refused = await run(1, applyArgs(worktree, manifest, shared, receipt));
  assert.match(refused.stderr, /surface escape, nothing applied: docs\/readme\.md/);
  assert.strictEqual(readFileSync(path("shared/src/app.ts"), "utf8"), "export const app = 1;\n");
  assert.strictEqual(lstatSync(path("shared/docs/readme.md")).mode & 0o7777, 0o644);
  assert.ok(!existsSync(receipt));
});

test("apply withholds the receipt if only the copied file's permissions change before verification", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const target = path("shared/src/new.ts");
  write(path("worktree/src/new.ts"), "new\n");
  chmodSync(path("worktree/src/new.ts"), 0o644);
  const race = withFilesystemHook(dir, `
const { chmodSync, fchmodSync } = fs;
fs.fchmodSync = (fd, mode) => {
  fchmodSync(fd, mode);
  chmodSync(${JSON.stringify(target)}, 0o600);
};
`);
  const receipt = path("receipt.json");
  const refused = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
  assert.match(refused.stderr, /landed 0, did not land 1: src\/new\.ts/);
  assert.strictEqual(readFileSync(target, "utf8"), "new\n");
  assert.ok(!existsSync(receipt));
});

test("check refuses a change outside the declared surface", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src", "app.ts"), "changed\n");
  write(join(worktree, "docs", "readme.md"), "also changed\n");

  const result = await run(1, ["check", worktree, "--baseline", manifest, "--surface", "src"]);
  assert.match(result.stdout, /^modified\s+docs\/readme\.md\s+ESCAPE$/m);
  assert.match(result.stdout, /^delta 2 · escapes 1$/m);
  assert.match(result.stderr, /surface escape: docs\/readme\.md/);
});

test("check takes an absolute surface inside the baseline root and refuses one outside it", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src", "app.ts"), "changed\n");

  await run(0, ["check", worktree, "--baseline", manifest, "--surface", join(shared, "src")]);
  const outside = await run(2, ["check", worktree, "--baseline", manifest, "--surface", join(dir, "elsewhere")]);
  assert.match(outside.stderr, /surface outside the baseline root/);
});

for (const flag of ["--surface", "--prune"]) {
  test(`check resolves absolute ${flag} against the stored root after the baseline moves`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(path("container"));
    const root = existsSync(path("CONTAINER")) ? path("CONTAINER/shared") : shared;
    const manifest = await baseline(dir, root);
    renameSync(shared, path("moved"));
    write(join(worktree, "src/app.ts"), "changed\n");

    const args = ["check", worktree, "--baseline", manifest];
    if (flag === "--prune") args.push("--surface", ".");
    const checked = await run(0, [...args, flag, join(root, "src")]);
    assert.match(checked.stdout, flag === "--surface" ? /^delta 1 · escapes 0$/m : /^delta 0 · escapes 0$/m);

    const outside = await run(2, [...args, flag, join(worktree, "src")]);
    assert.match(outside.stderr, /outside the (baseline )?root/);
  });
}

test("check preserves the surface and prune through an alias after the baseline's parent moves", async () => {
  const { dir, path } = newCase();
  const shared = path("parent/shared");
  const worktree = path("worktree");
  write(join(shared, "src/app.ts"), "original\n");
  write(join(shared, "src/cache"), "old\n");
  const manifest = await baseline(dir, shared);
  renameSync(path("parent"), path("moved"));
  symlinkSync(dir, path("via"));
  write(join(worktree, "src/app.ts"), "changed\n");
  write(join(worktree, "src/cache"), "new\n");

  const check = ["check", worktree, "--baseline", manifest];
  const root = path("via/parent/shared");
  const absolute = [...check, "--surface", join(root, "src/app.ts"), "--prune", join(root, "src/cache")];
  const relative = await run(0, [...check, "--surface", "src/app.ts", "--prune", "src/cache"]);
  const checked = await run(0, absolute);
  assert.deepStrictEqual(checked, relative);
  assert.match(checked.stdout, /^modified src\/app\.ts\ndelta 1 · escapes 0$/m);

  write(join(worktree, "src/other.ts"), "outside\n");
  assert.match((await run(1, absolute)).stderr, /surface escape: src\/other\.ts/);
  assert.match((await run(0, [...check, "--surface", root])).stdout, /^delta 3 · escapes 0$/m);
  assert.match((await run(2, [...check, "--surface", ".", "--prune", root])).stderr, /prune covers the whole tree/);
});

test("apply refuses a missing destination after the baseline moves", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  renameSync(shared, path("moved"));
  write(join(worktree, "src/new.ts"), "new\n");

  const receipt = path("receipt.json");
  const refused = await run(2, [
    "apply", worktree, "--baseline", manifest, "--into", shared, "--surface", join(shared, "src"), "--receipt", receipt,
  ]);
  assert.match(refused.stderr, /not a directory/);
  assert.ok(!existsSync(shared));
  assert.ok(!existsSync(receipt));
});

test("apply incorporates the change set and writes a verified receipt", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");

  write(join(worktree, "src", "app.ts"), "export const app = 2;\n");
  write(join(worktree, "src", "added.ts"), "export const added = 1;\n");
  rmSync(join(worktree, "src", "util.ts"));

  const result = await run(0, [
    "apply",
    worktree,
    "--baseline",
    manifest,
    "--into",
    shared,
    "--surface",
    "src",
    "--receipt",
    receipt,
  ]);
  assert.match(result.stdout, /^applied 3 · verified$/m);

  assert.strictEqual(readFileSync(join(shared, "src", "app.ts"), "utf8"), "export const app = 2;\n");
  assert.strictEqual(readFileSync(join(shared, "src", "added.ts"), "utf8"), "export const added = 1;\n");
  assert.ok(!existsSync(join(shared, "src", "util.ts")), "the deletion is mirrored");
  assert.strictEqual(readFileSync(join(shared, "docs", "readme.md"), "utf8"), "# readme\n");

  const parsed = JSON.parse(readFileSync(receipt, "utf8"));
  assert.strictEqual(parsed.verified, true);
  assert.deepStrictEqual(
    parsed.applied.map((change: { path: string; op: string }) => `${change.op} ${change.path}`),
    ["added src/added.ts", "modified src/app.ts", "deleted src/util.ts"],
  );
});

test("apply changes nothing and writes no receipt on a surface escape", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  write(join(worktree, "src", "app.ts"), "changed\n");
  write(join(worktree, "docs", "readme.md"), "escaped\n");

  const result = await run(1, [
    "apply",
    worktree,
    "--baseline",
    manifest,
    "--into",
    shared,
    "--surface",
    "src",
    "--receipt",
    receipt,
  ]);
  assert.match(result.stderr, /surface escape, nothing applied/);
  assert.strictEqual(readFileSync(join(shared, "src", "app.ts"), "utf8"), "export const app = 1;\n");
  assert.ok(!existsSync(receipt), "no receipt is written for work that never landed");
});

test("apply mirrors a symlink rather than the tree behind it", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  symlinkSync(join(worktree, "src", "app.ts"), join(worktree, "src", "alias.ts"));

  await run(0, [
    "apply",
    worktree,
    "--baseline",
    manifest,
    "--into",
    shared,
    "--surface",
    "src",
    "--receipt",
    receipt,
  ]);
  assert.ok(lstatSync(join(shared, "src", "alias.ts")).isSymbolicLink(), "the link is a link, not a copy");
  assert.strictEqual(readFileSync(join(shared, "src", "alias.ts"), "utf8"), "export const app = 1;\n");

  await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.ok(!existsSync(worktree));
  assert.strictEqual(readlinkSync(join(shared, "src", "alias.ts")), join(realpathSync(shared), "src", "app.ts"));
  assert.strictEqual(readFileSync(join(shared, "src", "alias.ts"), "utf8"), "export const app = 1;\n");
});

test("apply keeps unresolved suffixes on direct and aliased worktree links", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  symlinkSync(worktree, path("alias"));
  const suffix = "/src/missing/../app.ts";
  symlinkSync(worktree + suffix, path("worktree/src/direct"));
  symlinkSync(path("alias") + suffix, path("worktree/src/aliased"));
  symlinkSync(`${worktree}/src/app.ts/.`, path("worktree/src/dot"));
  symlinkSync(path("worktree/src"), path("source"));
  const unresolved = "missing//./../app.ts";
  symlinkSync(`${path("source")}/${unresolved}`, path("worktree/src/nested"));
  symlinkSync(unresolved, path("worktree/src/relative"));

  await run(0, applyArgs(worktree, manifest, shared, receipt));
  await run(0, ["remove", worktree, "--receipt", receipt]);
  for (const link of ["direct", "aliased", "dot"]) {
    const copied = path(`shared/src/${link}`);
    assert.strictEqual(readlinkSync(copied), shared + (link === "dot" ? "/src/app.ts/." : suffix));
    assert.ok(!existsSync(copied));
  }
  const nested = path("shared/src/nested");
  const relativeLink = path("shared/src/relative");
  assert.strictEqual(readlinkSync(nested), `${shared}/src/${unresolved}`);
  assert.strictEqual(readlinkSync(relativeLink), unresolved);
  assert.ok(!existsSync(nested));
  assert.ok(!existsSync(relativeLink));
  mkdirSync(path("shared/src/missing"));
  for (const link of [nested, relativeLink]) {
    assert.strictEqual(readFileSync(link, "utf8"), "export const app = 1;\n");
  }
});

test("apply redirects worktree re-entry after .. and keeps the remaining traversal after removal", async () => {
  const { dir, path } = newCase();
  const worktree = path("scratch/worktree");
  const shared = path("shared");
  const receipt = path("receipt.json");
  for (const root of [worktree, shared]) {
    write(join(root, "src/value"), "inside\n");
    symlinkSync("value", join(root, "src/existing"));
  }
  const manifest = await baseline(dir, shared);
  write(path("external/value"), "outside\n");
  symlinkSync(path("external"), join(worktree, "src/outside"));
  symlinkSync(worktree, path("scratch/absolute"));
  symlinkSync("worktree/src", path("scratch/relative"));
  symlinkSync("relative/outside", path("scratch/across"));
  symlinkSync("../scratch/across", path("external/back"));
  symlinkSync("loop", join(worktree, "src/loop"));
  const targets = [
    ["literal", "worktree/src/value"],
    ["absolute", "absolute/src/value"],
    ["relative", "relative/value"],
    ["repeated", "absolute/../relative/value"],
    ["reused", "absolute/../absolute/src/value"],
    ["parent", "relative/../src/value"],
    ["nested", "across/back/value"],
    ["dangling", "relative/missing/../value"],
    ["not-dir", "relative/existing/../value"],
    ["looped", "relative/loop//."],
  ];
  for (const [name, suffix] of targets) symlinkSync(`${worktree}/../${suffix}`, join(worktree, "src", name));
  symlinkSync(path("external/value"), join(worktree, "src/external"));

  await run(0, applyArgs(worktree, manifest, shared, receipt));
  await run(0, ["remove", worktree, "--receipt", receipt]);
  for (const name of ["absolute", "literal", "relative", "repeated", "reused", "parent", "existing"]) {
    assert.strictEqual(readFileSync(join(shared, "src", name), "utf8"), "inside\n");
  }
  assert.strictEqual(readlinkSync(path("shared/src/existing")), "value");
  assert.strictEqual(readlinkSync(path("shared/src/external")), path("external/value"));
  assert.strictEqual(readlinkSync(path("shared/src/nested")), path("shared/src/outside/value"));
  assert.strictEqual(readFileSync(path("shared/src/nested"), "utf8"), "outside\n");
  assert.strictEqual(readlinkSync(path("shared/src/dangling")), `${shared}/src/missing/../value`);
  assert.strictEqual(readlinkSync(path("shared/src/not-dir")), `${shared}/src/existing/../value`);
  assert.strictEqual(readlinkSync(path("shared/src/looped")), `${shared}/src/loop//.`);
  assert.ok(!existsSync(path("shared/src/dangling")));
  mkdirSync(path("shared/src/missing"));
  assert.strictEqual(readFileSync(path("shared/src/dangling"), "utf8"), "inside\n");
});

test("apply keeps the physical outside target when .. exits a worktree under a different parent", async () => {
  const { dir, path } = newCase();
  const worktree = path("units/wt");
  const shared = path("repo/shared");
  const receipt = path("receipt.json");
  for (const root of [worktree, shared]) {
    write(join(root, "a"), "root-file\n");
    write(join(root, "src/app.ts"), "inside\n");
    write(join(root, "sub/deep/item"), "deep\n");
  }
  const manifest = await baseline(dir, shared);
  write(path("units/sib/f"), "worktree-sibling\n");
  write(path("repo/sib/f"), "shared-sibling\n");
  mkdirSync(path("outside"), { recursive: true });
  symlinkSync(worktree, path("outside/alias"));
  symlinkSync(`${worktree}/../sib`, path("outside/alias-sib"));
  symlinkSync("../../sib", join(worktree, "src/rel-out"));

  symlinkSync(`${worktree}/../sib/f`, join(worktree, "src/direct-existing"));
  symlinkSync(`${worktree}/../sib/missing`, join(worktree, "src/direct-missing"));
  symlinkSync(`${worktree}/..`, join(worktree, "src/direct-parent"));
  symlinkSync(`${path("outside/alias")}/../sib/f`, join(worktree, "src/alias-exit"));
  symlinkSync(`${path("outside/alias-sib")}/f`, join(worktree, "src/alias-target-exit"));
  symlinkSync(`${worktree}/sub/../a`, join(worktree, "src/interior-file"));
  symlinkSync(`${worktree}/sub/deep/../..`, join(worktree, "src/interior-root"));
  symlinkSync(`${worktree}/../wt/src/app.ts`, join(worktree, "src/reenter"));
  symlinkSync(`${worktree}/src/rel-out/f`, join(worktree, "src/in-tree-relative"));

  await run(0, applyArgs(worktree, manifest, shared, receipt));
  await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.strictEqual(readlinkSync(join(shared, "src/direct-existing")), path("units/sib/f"));
  assert.strictEqual(readFileSync(join(shared, "src/direct-existing"), "utf8"), "worktree-sibling\n");
  assert.strictEqual(readlinkSync(join(shared, "src/direct-missing")), path("units/sib/missing"));
  assert.ok(!existsSync(join(shared, "src/direct-missing")));
  assert.strictEqual(readlinkSync(join(shared, "src/direct-parent")), path("units"));
  assert.strictEqual(readlinkSync(join(shared, "src/alias-exit")), path("units/sib/f"));
  assert.strictEqual(readFileSync(join(shared, "src/alias-exit"), "utf8"), "worktree-sibling\n");
  assert.strictEqual(readlinkSync(join(shared, "src/alias-target-exit")), path("units/sib/f"));
  assert.strictEqual(readFileSync(join(shared, "src/alias-target-exit"), "utf8"), "worktree-sibling\n");
  assert.strictEqual(readlinkSync(join(shared, "src/interior-file")), join(shared, "a"));
  assert.strictEqual(readFileSync(join(shared, "src/interior-file"), "utf8"), "root-file\n");
  assert.strictEqual(readlinkSync(join(shared, "src/interior-root")), shared);
  assert.strictEqual(readlinkSync(join(shared, "src/reenter")), join(shared, "src/app.ts"));
  assert.strictEqual(readFileSync(join(shared, "src/reenter"), "utf8"), "inside\n");
  assert.strictEqual(readlinkSync(join(shared, "src/in-tree-relative")), join(shared, "src/rel-out/f"));
  assert.strictEqual(readFileSync(join(shared, "src/in-tree-relative"), "utf8"), "shared-sibling\n");
});

test("apply preserves indirection through an in-tree absolute link pointing inside the worktree", async () => {
  const { dir, path } = newCase();
  const worktree = path("units/wt");
  const shared = path("repo/shared");
  const receipt = path("receipt.json");
  for (const root of [worktree, shared]) {
    write(join(root, "rel/1/lib"), "v1\n");
    write(join(root, "rel/2/lib"), "v2\n");
    write(join(root, "src/app.ts"), "inside\n");
  }
  const manifest = await baseline(dir, shared);
  write(path("units/sib/f"), "worktree-sibling\n");
  write(path("repo/sib/f"), "shared-sibling\n");
  mkdirSync(path("external"), { recursive: true });
  symlinkSync("../units/wt/src", path("external/back"));

  symlinkSync(`${worktree}/rel/1`, join(worktree, "src/abs"));
  symlinkSync(`${worktree}/src/abs/lib`, join(worktree, "src/viaAbs"));
  symlinkSync(`${worktree}/../sib`, join(worktree, "src/absExit"));
  symlinkSync(`${worktree}/src/absExit/f`, join(worktree, "src/viaAbsExit"));
  symlinkSync(`${worktree}/src/abs/../../../sib/f`, join(worktree, "src/viaAbsParentExit"));
  symlinkSync(`${worktree}/src/absLoop`, join(worktree, "src/absLoop"));
  symlinkSync(`${worktree}/src/absLoop/lib`, join(worktree, "src/viaAbsLoop"));
  symlinkSync(path("external/back"), join(worktree, "src/absOutReenter"));
  symlinkSync(`${worktree}/src/absOutReenter/app.ts`, join(worktree, "src/viaAbsOutReenter"));
  symlinkSync(path("units"), join(worktree, "src/absParent"));
  symlinkSync(`${worktree}/src/absParent/wt/src/app.ts`, join(worktree, "src/viaAbsParentReenter"));

  await run(0, applyArgs(worktree, manifest, shared, receipt));
  await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.strictEqual(readlinkSync(join(shared, "src/abs")), join(shared, "rel/1"));
  assert.strictEqual(readlinkSync(join(shared, "src/viaAbs")), join(shared, "src/abs/lib"));
  assert.strictEqual(readFileSync(join(shared, "src/viaAbs"), "utf8"), "v1\n");
  unlinkSync(join(shared, "src/abs"));
  symlinkSync(join(shared, "rel/2"), join(shared, "src/abs"));
  assert.strictEqual(readFileSync(join(shared, "src/viaAbs"), "utf8"), "v2\n");
  assert.strictEqual(readlinkSync(join(shared, "src/absExit")), path("units/sib"));
  assert.strictEqual(readlinkSync(join(shared, "src/viaAbsExit")), join(shared, "src/absExit/f"));
  assert.strictEqual(readFileSync(join(shared, "src/viaAbsExit"), "utf8"), "worktree-sibling\n");
  assert.strictEqual(readlinkSync(join(shared, "src/viaAbsParentExit")), path("units/sib/f"));
  assert.strictEqual(readFileSync(join(shared, "src/viaAbsParentExit"), "utf8"), "worktree-sibling\n");
  assert.strictEqual(readlinkSync(join(shared, "src/absLoop")), join(shared, "src/absLoop"));
  assert.strictEqual(readlinkSync(join(shared, "src/viaAbsLoop")), join(shared, "src/absLoop/lib"));
  assert.strictEqual(readlinkSync(join(shared, "src/viaAbsOutReenter")), join(shared, "src/app.ts"));
  assert.strictEqual(readFileSync(join(shared, "src/viaAbsOutReenter"), "utf8"), "inside\n");
  assert.strictEqual(readlinkSync(join(shared, "src/absParent")), path("units"));
  assert.strictEqual(readlinkSync(join(shared, "src/viaAbsParentReenter")), join(shared, "src/app.ts"));
  assert.strictEqual(readFileSync(join(shared, "src/viaAbsParentReenter"), "utf8"), "inside\n");
});

test("apply repoints links written through an alternate volume spelling with matching device and inode", async () => {
  const { dir, path } = newCase();
  const worktree = path("units/wt");
  const shared = path("repo/shared");
  const receipt = path("receipt.json");
  for (const root of [worktree, shared]) {
    write(join(root, "a"), "root-file\n");
    write(join(root, "src/app.ts"), "inside\n");
    write(join(root, "sub/deep/item"), "deep\n");
    write(join(root, "rel/1/lib"), "v1\n");
    write(join(root, "rel/2/lib"), "v2\n");
  }
  const manifest = await baseline(dir, shared);
  write(path("units/sib/f"), "worktree-sibling\n");
  const alt = "/agents-kit-alt-volume";
  const physicalWorktree = realpathSync.native(worktree);
  const altWorktree = `${alt}${physicalWorktree}`;

  symlinkSync(`${altWorktree}/src/app.ts`, join(worktree, "src/direct"));
  symlinkSync(altWorktree, join(worktree, "src/root"));
  symlinkSync(`${altWorktree}/sub/../a`, join(worktree, "src/interior"));
  symlinkSync(`${altWorktree}/../sib/f`, join(worktree, "src/exit"));
  symlinkSync(`${altWorktree}/../wt/src/app.ts`, join(worktree, "src/reenter"));
  symlinkSync(`${altWorktree}/rel/1`, join(worktree, "src/abs"));
  symlinkSync(`${worktree}/src/abs/lib`, join(worktree, "src/viaAbs"));
  symlinkSync(`${altWorktree}/src/abs/lib`, join(worktree, "src/viaAbsAlt"));
  symlinkSync(`${altWorktree}/src/absLoop`, join(worktree, "src/absLoop"));
  symlinkSync(`${worktree}/src/absLoop/lib`, join(worktree, "src/viaAbsLoop"));

  const env = withFilesystemHook(dir, `
const alt = ${JSON.stringify(alt)};
const { lstatSync, statSync, readlinkSync, realpathSync: { native } } = fs;
const fakeDir = (opts) => ({
  isDirectory: () => true,
  isSymbolicLink: () => false,
  isFile: () => false,
  dev: opts?.bigint ? 999999n : 999999,
  ino: opts?.bigint ? 1n : 1,
});
const strip = (file) => (typeof file === "string" && file.startsWith(alt + "/") ? file.slice(alt.length) : file);
fs.lstatSync = (file, ...args) => (file === alt || file === alt + "/" ? fakeDir(args[0]) : lstatSync(strip(file), ...args));
fs.statSync = (file, ...args) => (file === alt || file === alt + "/" ? fakeDir(args[0]) : statSync(strip(file), ...args));
fs.readlinkSync = (file, ...args) => readlinkSync(strip(file), ...args);
fs.realpathSync.native = (file, ...args) => {
  if (file === alt || file === alt + "/") return alt;
  if (typeof file === "string" && file.startsWith(alt + "/")) {
    const resolved = native(file.slice(alt.length), ...args);
    return resolved === "/" ? alt : alt + resolved;
  }
  return native(file, ...args);
};
`);

  await run(0, applyArgs(worktree, manifest, shared, receipt), env);
  await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.ok(!existsSync(worktree));
  assert.strictEqual(readlinkSync(join(shared, "src/direct")), join(shared, "src/app.ts"));
  assert.strictEqual(readFileSync(join(shared, "src/direct"), "utf8"), "inside\n");
  assert.strictEqual(readlinkSync(join(shared, "src/root")), shared);
  assert.strictEqual(readlinkSync(join(shared, "src/interior")), join(shared, "a"));
  assert.strictEqual(readFileSync(join(shared, "src/interior"), "utf8"), "root-file\n");
  assert.strictEqual(readlinkSync(join(shared, "src/exit")), `${alt}${realpathSync.native(path("units/sib/f"))}`);
  assert.strictEqual(readlinkSync(join(shared, "src/reenter")), join(shared, "src/app.ts"));
  assert.strictEqual(readFileSync(join(shared, "src/reenter"), "utf8"), "inside\n");
  assert.strictEqual(readlinkSync(join(shared, "src/abs")), join(shared, "rel/1"));
  assert.strictEqual(readlinkSync(join(shared, "src/viaAbs")), join(shared, "src/abs/lib"));
  assert.strictEqual(readlinkSync(join(shared, "src/viaAbsAlt")), join(shared, "src/abs/lib"));
  assert.strictEqual(readFileSync(join(shared, "src/viaAbs"), "utf8"), "v1\n");
  assert.strictEqual(readFileSync(join(shared, "src/viaAbsAlt"), "utf8"), "v1\n");
  unlinkSync(join(shared, "src/abs"));
  symlinkSync(join(shared, "rel/2"), join(shared, "src/abs"));
  assert.strictEqual(readFileSync(join(shared, "src/viaAbs"), "utf8"), "v2\n");
  assert.strictEqual(readFileSync(join(shared, "src/viaAbsAlt"), "utf8"), "v2\n");
  assert.strictEqual(readlinkSync(join(shared, "src/absLoop")), join(shared, "src/absLoop"));
  assert.strictEqual(readlinkSync(join(shared, "src/viaAbsLoop")), join(shared, "src/absLoop/lib"));
});

test("apply repoints links written through /System/Volumes/Data on macOS", async (t) => {
  const { dir, path } = newCase();
  const worktree = path("units/wt");
  const shared = path("repo/shared");
  const receipt = path("receipt.json");
  for (const root of [worktree, shared]) {
    write(join(root, "a"), "root-file\n");
    write(join(root, "src/app.ts"), "inside\n");
    write(join(root, "sub/deep/item"), "deep\n");
    write(join(root, "rel/1/lib"), "v1\n");
    write(join(root, "rel/2/lib"), "v2\n");
  }
  const dataPrefix = "/System/Volumes/Data";
  const physicalWorktree = realpathSync.native(worktree);
  const altWorktree = `${dataPrefix}${physicalWorktree}`;
  if (!existsSync(altWorktree) || realpathSync.native(altWorktree) !== altWorktree) {
    t.skip("/System/Volumes/Data does not mirror the worktree with a preserved prefix");
    return;
  }
  const manifest = await baseline(dir, shared);
  write(path("units/sib/f"), "worktree-sibling\n");

  symlinkSync(`${altWorktree}/src/app.ts`, join(worktree, "src/direct"));
  symlinkSync(`${altWorktree}/sub/../a`, join(worktree, "src/interior"));
  symlinkSync(`${altWorktree}/../sib/f`, join(worktree, "src/exit"));
  symlinkSync(`${altWorktree}/../wt/src/app.ts`, join(worktree, "src/reenter"));
  symlinkSync(`${altWorktree}/rel/1`, join(worktree, "src/abs"));
  symlinkSync(`${worktree}/src/abs/lib`, join(worktree, "src/viaAbs"));
  symlinkSync(`${altWorktree}/src/abs/lib`, join(worktree, "src/viaAbsAlt"));

  await run(0, applyArgs(worktree, manifest, shared, receipt));
  await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.ok(!existsSync(worktree));
  assert.strictEqual(readlinkSync(join(shared, "src/direct")), join(shared, "src/app.ts"));
  assert.strictEqual(readFileSync(join(shared, "src/direct"), "utf8"), "inside\n");
  assert.strictEqual(readlinkSync(join(shared, "src/interior")), join(shared, "a"));
  assert.strictEqual(readFileSync(join(shared, "src/interior"), "utf8"), "root-file\n");
  assert.strictEqual(readlinkSync(join(shared, "src/exit")), `${dataPrefix}${realpathSync.native(path("units/sib/f"))}`);
  assert.strictEqual(readFileSync(join(shared, "src/exit"), "utf8"), "worktree-sibling\n");
  assert.strictEqual(readlinkSync(join(shared, "src/reenter")), join(shared, "src/app.ts"));
  assert.strictEqual(readFileSync(join(shared, "src/reenter"), "utf8"), "inside\n");
  assert.strictEqual(readlinkSync(join(shared, "src/abs")), join(shared, "rel/1"));
  assert.strictEqual(readlinkSync(join(shared, "src/viaAbs")), join(shared, "src/abs/lib"));
  assert.strictEqual(readlinkSync(join(shared, "src/viaAbsAlt")), join(shared, "src/abs/lib"));
  assert.strictEqual(readFileSync(join(shared, "src/viaAbs"), "utf8"), "v1\n");
  assert.strictEqual(readFileSync(join(shared, "src/viaAbsAlt"), "utf8"), "v1\n");
  unlinkSync(join(shared, "src/abs"));
  symlinkSync(join(shared, "rel/2"), join(shared, "src/abs"));
  assert.strictEqual(readFileSync(join(shared, "src/viaAbs"), "utf8"), "v2\n");
  assert.strictEqual(readFileSync(join(shared, "src/viaAbsAlt"), "utf8"), "v2\n");
});

test("apply follows worktree re-entry through an outside alias inside a relative symlink", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  symlinkSync(path("worktree/src"), path("back"));
  symlinkSync("../../back", path("worktree/src/via"));
  symlinkSync(path("worktree/src/via/app.ts"), path("worktree/src/link"));

  await run(0, applyArgs(worktree, manifest, shared, receipt));
  await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.strictEqual(readFileSync(path("shared/src/link"), "utf8"), "export const app = 1;\n");
});

test("apply redirects aliases at their first worktree entry even when the target exits again", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  write(path("external/value"), "outside\n");
  mkdirSync(path("external/deep"));
  symlinkSync(path("external"), path("worktree/src/outside"));
  symlinkSync(worktree, path("alias"));
  symlinkSync("worktree/src/outside", path("across"));
  symlinkSync(path("alias/src/outside/value"), path("worktree/src/link"));
  symlinkSync(path("across/value"), path("worktree/src/nested"));
  symlinkSync(`${path("across")}/deep/../value`, path("worktree/src/parent"));

  await run(0, applyArgs(worktree, manifest, shared, receipt));
  await run(0, ["remove", worktree, "--receipt", receipt]);
  for (const name of ["link", "nested", "parent"]) {
    const link = path(`shared/src/${name}`);
    const suffix = name === "parent" ? "deep/../value" : "value";
    assert.strictEqual(readlinkSync(link), `${shared}/src/outside/${suffix}`);
    assert.strictEqual(readFileSync(link, "utf8"), "outside\n");
  }
});

for (const code of ["EACCES", "EPERM"]) {
  for (const traversal of ["external", "unresolved parent", "worktree ancestor"]) {
    test(`apply handles an inaccessible link target (${code}, ${traversal})`, async (t) => {
      const { dir, path } = newCase();
      const { shared, worktree } = seededPair(dir);
      const manifest = await baseline(dir, shared);
      const receipt = path("receipt.json");
      mkdirSync(path("outside"), { mode: 0 });
      t.after(() => chmodSync(path("outside"), 0o700));
      const denied = traversal === "worktree ancestor" ? path("alias") : path("outside/child");
      symlinkSync(worktree, path("alias"));
      const target = traversal === "unresolved parent" ? `${denied}/../../worktree/src` : `${denied}//value`;
      symlinkSync(target, path("worktree/src/link"));
      write(path("worktree/src/added"), "new\n");
      const env = withFilesystemHook(dir, `
const { lstatSync } = fs;
fs.lstatSync = (file, ...args) => {
  if (file === ${JSON.stringify(denied)}) throw Object.assign(new Error(${JSON.stringify(code)}), { code: ${JSON.stringify(code)} });
  return lstatSync(file, ...args);
};
`);
      const args = applyArgs(worktree, manifest, shared, receipt);
      if (traversal !== "external") {
        assert.match((await run(2, args, env)).stderr, new RegExp(code));
        assert.ok(!existsSync(path("shared/src/added")));
        assert.ok(!existsSync(receipt));
        return;
      }
      await run(0, args, env);
      assert.strictEqual(readlinkSync(path("shared/src/link")), target);
      assert.strictEqual(readFileSync(path("shared/src/added"), "utf8"), "new\n");
      assert.strictEqual(JSON.parse(readFileSync(receipt, "utf8")).verified, true);
    });
  }
}

for (const code of ["EACCES", "EPERM"]) {
  test(`apply keeps the shared-tree text when a lookup after worktree entry is inaccessible (${code})`, async (t) => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    const manifest = await baseline(dir, shared);
    const receipt = path("receipt.json");
    mkdirSync(path("outside/denied"), { recursive: true });
    chmodSync(path("outside/denied"), 0);
    t.after(() => chmodSync(path("outside/denied"), 0o700));
    const denied = path("outside/denied/value");
    symlinkSync(path("outside"), path("worktree/src/out"));
    symlinkSync(path("worktree/src/out/denied/value"), path("worktree/src/link"));
    const env = withFilesystemHook(dir, `
const { lstatSync } = fs;
fs.lstatSync = (file, ...args) => {
  if (file === ${JSON.stringify(denied)}) throw Object.assign(new Error(${JSON.stringify(code)}), { code: ${JSON.stringify(code)} });
  return lstatSync(file, ...args);
};
`);

    await run(0, applyArgs(worktree, manifest, shared, receipt), env);
    assert.strictEqual(readlinkSync(path("shared/src/link")), `${shared}/src/out/denied/value`);
    assert.strictEqual(readlinkSync(path("shared/src/out")), path("outside"));
    const parsed = JSON.parse(readFileSync(receipt, "utf8"));
    assert.strictEqual(parsed.verified, true);
    assert.deepStrictEqual(parsed.applied, [
      { op: "added", path: "src/link" },
      { op: "added", path: "src/out" },
    ]);
  });
}

test("apply keeps the shared-tree text for an external symlink loop met after worktree entry", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  mkdirSync(path("outside"));
  symlinkSync("loop", path("outside/loop"));
  symlinkSync(path("outside"), path("worktree/src/out"));
  symlinkSync(path("worktree/src/out/loop/value"), path("worktree/src/link"));

  await run(0, applyArgs(worktree, manifest, shared, receipt));
  assert.strictEqual(readlinkSync(path("shared/src/link")), `${shared}/src/out/loop/value`);
  assert.strictEqual(readlinkSync(path("shared/src/out")), path("outside"));
  const parsed = JSON.parse(readFileSync(receipt, "utf8"));
  assert.strictEqual(parsed.verified, true);
  assert.deepStrictEqual(parsed.applied, [
    { op: "added", path: "src/link" },
    { op: "added", path: "src/out" },
  ]);
});

test("apply preserves an absolute link to an external symlink loop and verifies both changes", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  const loop = path("loop");
  symlinkSync("loop", loop);
  write(join(worktree, "src/app.ts"), "changed\n");
  symlinkSync(loop, join(worktree, "src/link"));

  await run(0, applyArgs(worktree, manifest, shared, receipt));
  assert.strictEqual(readFileSync(join(shared, "src/app.ts"), "utf8"), "changed\n");
  assert.strictEqual(readlinkSync(join(shared, "src/link")), loop);
  const parsed = JSON.parse(readFileSync(receipt, "utf8"));
  assert.strictEqual(parsed.verified, true);
  assert.deepStrictEqual(parsed.applied, [
    { op: "modified", path: "src/app.ts" },
    { op: "added", path: "src/link" },
  ]);
});

test("apply redirects a worktree loop through an external alias before removal", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  symlinkSync(worktree, path("alias"));
  symlinkSync("loop", path("worktree/loop"));
  symlinkSync("alias/loop", path("via"));
  mkdirSync(path("outside"));
  symlinkSync("loop", path("outside/loop"));
  symlinkSync(path("outside"), path("worktree/src/outside"));
  symlinkSync(path("alias/src/outside/loop"), path("worktree/src/through"));
  symlinkSync(path("alias/loop"), path("worktree/src/link"));
  symlinkSync(path("via/child"), path("worktree/src/nested"));
  symlinkSync(path("worktree/loop"), path("worktree/src/direct"));

  await run(0, applyArgs(worktree, manifest, shared, receipt, "--surface", "loop"));
  await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.strictEqual(readlinkSync(path("shared/src/link")), path("shared/loop"));
  assert.strictEqual(readlinkSync(path("shared/src/nested")), path("shared/loop/child"));
  assert.strictEqual(readlinkSync(path("shared/src/through")), path("shared/src/outside/loop"));
  assert.strictEqual(readlinkSync(path("shared/src/direct")), path("shared/loop"));
  assert.strictEqual(readlinkSync(path("shared/loop")), "loop");
});

test("apply preserves loop suffixes that require a directory after repair", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  symlinkSync(worktree, path("alias"));
  symlinkSync("loop", path("worktree/loop"));
  symlinkSync("alias/loop//.", path("via"));
  symlinkSync(`${path("alias/loop")}//.`, path("worktree/src/link"));
  symlinkSync(`${path("via")}/.`, path("worktree/src/nested"));

  await run(0, applyArgs(worktree, manifest, shared, receipt, "--surface", "loop"));
  await run(0, ["remove", worktree, "--receipt", receipt]);
  unlinkSync(path("shared/loop"));
  write(path("shared/loop"), "repaired\n");
  for (const [name, suffix] of [["link", "//."], ["nested", "//./."]]) {
    const copied = path(`shared/src/${name}`);
    assert.throws(() => readFileSync(copied), { code: "ENOTDIR" });
    assert.strictEqual(readlinkSync(copied), path("shared/loop") + suffix);
  }
});

test("apply refuses parent traversal beyond an unresolved loop before writes", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  write(path("worktree/src/app.ts"), "changed\n");
  symlinkSync(worktree, path("alias"));
  symlinkSync("loop", path("worktree/src/loop"));
  symlinkSync(`${path("alias/src/loop")}/../app.ts`, path("worktree/src/link"));

  const result = await run(1, applyArgs(worktree, manifest, shared, receipt));
  assert.match(result.stderr, /cannot locate symlink loop/);
  assert.strictEqual(readFileSync(path("shared/src/app.ts"), "utf8"), "export const app = 1;\n");
  assert.ok(!existsSync(receipt));
});

function linkFanOut(dir: string, depth: number): string {
  const fan = join(dir, "fan");
  mkdirSync(fan);
  symlinkSync(".", join(fan, `l${depth}`));
  for (let level = depth - 1; level >= 0; level -= 1) {
    symlinkSync(`l${level + 1}/l${level + 1}`, join(fan, `l${level}`));
  }
  return join(fan, "l0");
}

test("apply mirrors a nested link fan-out that takes 255 symlink expansions", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  const target = linkFanOut(dir, 7);
  symlinkSync(target, path("worktree/src/link"));

  await run(0, applyArgs(worktree, manifest, shared, receipt));
  assert.strictEqual(readlinkSync(path("shared/src/link")), target);
  assert.strictEqual(JSON.parse(readFileSync(receipt, "utf8")).verified, true);
});

test("apply refuses a nested link fan-out past 256 symlink expansions promptly and before writes", { timeout: 10_000 }, async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  const target = linkFanOut(dir, 20);
  write(path("worktree/src/app.ts"), "changed\n");
  symlinkSync(target, path("worktree/src/link"));

  const result = await run(1, applyArgs(worktree, manifest, shared, receipt));
  assert.ok(result.stderr.includes(`cannot resolve ${target} within 256 symlink expansions`), result.stderr);
  assert.strictEqual(readFileSync(path("shared/src/app.ts"), "utf8"), "export const app = 1;\n");
  assert.ok(!existsSync(path("shared/src/link")));
  assert.ok(!existsSync(receipt));
});

test("remove takes a worktree carrying a verified receipt", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  write(join(worktree, "src", "app.ts"), "changed\n");

  await run(0, ["apply", worktree, "--baseline", manifest, "--into", shared, "--surface", "src", "--receipt", receipt]);
  const result = await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.match(result.stdout, /^removed /m);
  assert.ok(!existsSync(worktree), "the worktree is gone");
  assert.strictEqual(readFileSync(join(shared, "src", "app.ts"), "utf8"), "changed\n");
});

test("remove refuses a worktree with no receipt — the ordering gate", async () => {
  const { dir } = newCase();
  const { worktree } = seededPair(dir);

  const result = await run(1, ["remove", worktree, "--receipt", join(dir, "absent.json")]);
  assert.match(result.stderr, /no readable receipt/);
  assert.ok(existsSync(worktree), "a worktree whose work is unproved stays on disk");
});

test("remove refuses an unverified receipt and one naming another worktree", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);

  const unverified = join(dir, "unverified.json");
  writeFileSync(
    unverified,
    JSON.stringify({ version: 2, worktree: realpathSync(worktree), into: shared, verified: false, applied: [] }),
  );
  assert.match((await run(1, ["remove", worktree, "--receipt", unverified])).stderr, /unverified incorporation/);

  const otherWorktree = join(dir, "other-worktree");
  const mismatched = join(dir, "mismatched.json");
  writeFileSync(
    mismatched,
    JSON.stringify({ version: 2, worktree: otherWorktree, into: shared, verified: true, applied: [] }),
  );
  assert.match((await run(1, ["remove", worktree, "--receipt", mismatched])).stderr, /receipt is for /);
  assert.ok(existsSync(worktree), "neither refusal removes anything");
});

test("remove refuses when an applied path is no longer as the receipt recorded it", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  write(join(worktree, "src", "added.ts"), "export const added = 1;\n");

  await run(0, ["apply", worktree, "--baseline", manifest, "--into", shared, "--surface", "src", "--receipt", receipt]);
  rmSync(join(shared, "src", "added.ts"));

  const result = await run(1, ["remove", worktree, "--receipt", receipt]);
  assert.match(result.stderr, /applied paths are no longer as recorded: src\/added\.ts/);
  assert.ok(existsSync(worktree), "the worktree survives to be re-applied from");
});

test("usage errors exit 2", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);

  assert.match((await run(2, [])).stderr, /usage: node scripts\/worktree-merge\.ts/);
  assert.match((await run(2, ["frobnicate", worktree])).stderr, /unknown command frobnicate/);
  assert.match((await run(2, ["check", worktree, "--baseline", manifest])).stderr, /requires at least one --surface/);
  assert.match((await run(2, ["check", worktree, "--surface", "src"])).stderr, /requires --baseline/);
  assert.match((await run(2, ["check", worktree, worktree, "--baseline", manifest])).stderr, /exactly one path argument/);
  assert.match((await run(2, ["check", worktree, "--baseline", manifest, "--jazz", "x"])).stderr, /unknown option --jazz/);
  assert.match((await run(2, ["discard", worktree, "--receipt", manifest])).stderr, /discard does not take --receipt/);
  assert.match((await run(2, ["supplement", worktree, "--out", manifest])).stderr, /supplement requires --baseline/);
  assert.match((await run(2, ["verify", shared, "--baseline", manifest])).stderr, /verify requires --supplement/);
  assert.match((await run(2, ["verify", shared, "--exclude", "dist"])).stderr, /verify does not take --exclude/);
  assert.match((await run(2, ["baseline", worktree, "--out"])).stderr, /--out takes a value/);
  assert.match(
    (await run(2, ["check", worktree, "--baseline", manifest, "--surface", ""])).stderr,
    /--surface takes a value/,
  );
  assert.match((await run(2, ["baseline", join(dir, "absent"), "--out", join(dir, "o.json")])).stderr, /not a directory/);
  assert.match(
    (await run(2, ["check", worktree, "--baseline", join(dir, "absent.json"), "--surface", "src"])).stderr,
    /cannot read manifest/,
  );

  for (const [field, value] of [
    ["version", 1],
    ["root", 42],
    ["gitignore", undefined],
    ["prunes", undefined],
    ["entries", undefined],
  ] as const) {
    const parsed = JSON.parse(readFileSync(manifest, "utf8"));
    if (value === undefined) delete parsed[field];
    else parsed[field] = value;
    const broken = join(dir, `broken-${field}.json`);
    writeFileSync(broken, JSON.stringify(parsed));
    assert.match(
      (await run(2, ["check", worktree, "--baseline", broken, "--surface", "src"])).stderr,
      /not a worktree-merge manifest/,
      `a manifest whose ${field} is wrong must be refused`,
    );
  }
});

test("apply rejects legacy and incomplete file modes before writing", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const saved = JSON.parse(readFileSync(manifest, "utf8"));
  write(path("worktree/src/util.ts"), "replacement\n");
  const receipt = path("receipt.json");
  for (const [version, mode] of [[2, undefined], [3, undefined], [3, 0o10000], [3, 1.5]]) {
    saved.version = version;
    saved.entries["src/app.ts"].mode = mode;
    saved.entries["src/app.ts"].x = false;
    write(manifest, JSON.stringify(saved));
    const refused = await run(2, applyArgs(worktree, manifest, shared, receipt));
    assert.match(refused.stderr, /recapture/);
    assert.strictEqual(readFileSync(path("shared/src/util.ts"), "utf8"), "export const util = 1;\n");
    assert.ok(!existsSync(receipt));
  }
});

test("check prunes .git and node_modules whatever their type, and remove takes a linked worktree", async () => {
  const { dir, path } = newCase();
  const shared = path("shared");
  write(join(shared, ".gitignore"), "node_modules\n");
  write(join(shared, "src", "app.ts"), "export const app = 1;\n");
  write(join(shared, "node_modules", "dep", "index.js"), "x\n");
  await git(shared, "init", "-q");
  await git(shared, "add", "-A");
  await commit(shared, "-qm", "seed");
  const worktree = path("worktree");
  await git(shared, "worktree", "add", "-q", worktree, "HEAD");

  assert.ok(lstatSync(join(worktree, ".git")).isFile());
  symlinkSync(join(shared, "node_modules"), join(worktree, "node_modules"));
  write(join(worktree, "src", "app.ts"), "export const app = 2;\n");

  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  const checked = await run(0, ["check", worktree, "--baseline", manifest, "--surface", "src"]);
  assert.match(checked.stdout, /^delta 1 · escapes 0$/m);
  await run(0, ["apply", worktree, "--baseline", manifest, "--into", shared, "--surface", "src", "--receipt", receipt]);
  assert.strictEqual(readFileSync(join(shared, "src", "app.ts"), "utf8"), "export const app = 2;\n");
  await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.ok(!existsSync(worktree), "the worktree is gone");
  assert.strictEqual((await git(shared, "worktree", "list")).trim().split("\n").length, 1, "Git no longer lists it");
});

test("check measures no git-ignored file on either side, and still measures a force-tracked one", async () => {
  const { dir, path } = newCase();
  const shared = path("shared");
  write(join(shared, ".gitignore"), ".DS_Store\ndist\nlocal.json\n");
  write(join(shared, "src", "app.ts"), "export const app = 1;\n");
  write(join(shared, "local.json"), "{}\n");
  write(join(shared, ".DS_Store"), "finder\n");
  await git(shared, "init", "-q");
  await git(shared, "add", "-A");
  await git(shared, "add", "-f", "local.json");
  await commit(shared, "-qm", "seed");

  assert.strictEqual((await git(shared, "check-ignore", "--no-index", "local.json")).trim(), "local.json");

  const worktree = path("worktree");
  await git(shared, "worktree", "add", "-q", worktree, "HEAD");
  write(join(worktree, "dist", "out.js"), "built\n");
  write(join(worktree, "local.json"), '{ "edited": true }\n');

  const manifest = await baseline(dir, shared);
  const parsed = JSON.parse(readFileSync(manifest, "utf8"));
  assert.strictEqual(parsed.gitignore, true);
  assert.deepStrictEqual(Object.keys(parsed.entries), [".gitignore", "local.json", "src/app.ts"]);

  const checked = await run(0, ["check", worktree, "--baseline", manifest, "--surface", "local.json"]);
  assert.match(checked.stdout, /^modified\s+local\.json$/m);
  assert.match(checked.stdout, /^delta 1 · escapes 0$/m);
});

test("check and apply refuse a tree that cannot reproduce the baseline's git-ignore filter", async () => {
  const { dir, path } = newCase();
  const shared = path("shared");
  write(join(shared, ".gitignore"), "dist\n");
  write(join(shared, "src", "app.ts"), "export const app = 1;\n");
  write(join(shared, "dist", "out.js"), "built\n");
  await git(shared, "init", "-q");
  await git(shared, "add", "-A");
  await commit(shared, "-qm", "seed");

  const manifest = await baseline(dir, shared);
  const parsed = JSON.parse(readFileSync(manifest, "utf8"));
  assert.strictEqual(parsed.gitignore, true);
  assert.deepStrictEqual(Object.keys(parsed.entries), [".gitignore", "src/app.ts"]);

  const copy = path("copy");
  cpSync(shared, copy, { recursive: true });
  rmSync(join(copy, ".git"), { recursive: true, force: true });
  assert.ok(existsSync(join(copy, "dist", "out.js")), "the copy carries the ignored path the baseline omitted");

  const refusal = /is not a Git checkout, and the baseline it is measured against excluded git-ignored paths/;
  assert.match((await run(2, ["check", copy, "--baseline", manifest, "--surface", "src"])).stderr, refusal);

  const receipt = join(dir, "receipt.json");
  assert.match(
    (await run(2, ["apply", copy, "--baseline", manifest, "--into", shared, "--surface", "src", "--receipt", receipt])).stderr,
    refusal,
  );
  assert.ok(!existsSync(receipt), "no receipt for a run that was never carried out");
});

test("baseline reads a git-ignore answer longer than the default reply buffer", async () => {
  const { dir, path } = newCase();
  const shared = path("shared");
  write(join(shared, ".gitignore"), "cache\n");
  write(join(shared, "src", "app.ts"), "export const app = 1;\n");
  await git(shared, "init", "-q");
  await git(shared, "add", "-A");
  await commit(shared, "-qm", "seed");
  const deep = join(shared, "cache", "a".repeat(100));
  mkdirSync(deep, { recursive: true });
  for (let i = 0; i < 12000; i++) writeFileSync(join(deep, `f${i}`), "");

  const parsed = JSON.parse(readFileSync(await baseline(dir, shared), "utf8"));
  assert.deepStrictEqual(Object.keys(parsed.entries), [".gitignore", "src/app.ts"]);
});

test("check keeps measuring a staged force-added ignored path the worktree holds untracked", async () => {
  const { dir, path } = newCase();
  const shared = path("shared");
  write(join(shared, ".gitignore"), "local.json\n");
  write(join(shared, "src", "app.ts"), "export const app = 1;\n");
  await git(shared, "init", "-q");
  await git(shared, "add", "-A");
  await commit(shared, "-qm", "seed");
  write(join(shared, "local.json"), "{}\n");
  await git(shared, "add", "-f", "local.json");

  const worktree = path("worktree");
  await git(shared, "worktree", "add", "-q", worktree, "HEAD");
  write(join(worktree, "local.json"), "{}\n");
  assert.strictEqual((await git(worktree, "check-ignore", "local.json")).trim(), "local.json", "untracked and ignored there");

  const manifest = await baseline(dir, shared);
  assert.ok("local.json" in JSON.parse(readFileSync(manifest, "utf8")).entries, "tracked in the shared index");
  assert.match(
    (await run(0, ["check", worktree, "--baseline", manifest, "--surface", "local.json"])).stdout,
    /^delta 0 · escapes 0$/m,
  );

  write(join(worktree, "local.json"), '{ "edited": true }\n');
  const receipt = join(dir, "receipt.json");
  const applied = await run(0, [
    "apply", worktree, "--baseline", manifest, "--into", shared, "--surface", "local.json", "--receipt", receipt,
  ]);
  assert.match(applied.stdout, /^modified\s+local\.json$/m);
  assert.match(applied.stdout, /^applied 1 · verified$/m);
  assert.strictEqual(readFileSync(join(shared, "local.json"), "utf8"), '{ "edited": true }\n');
});

test("check reports and apply refuses a git-ignored path that differs inside the declared surface", async () => {
  const { dir, path } = newCase();
  const shared = path("shared");
  write(join(shared, ".gitignore"), ".claude/settings.local.json\ndist\n");
  write(join(shared, "src", "app.ts"), "export const app = 1;\n");
  write(join(shared, ".claude", "settings.local.json"), '{ "allow": [] }\n');
  await git(shared, "init", "-q");
  await git(shared, "add", "-A");
  await commit(shared, "-qm", "seed");

  const manifest = await baseline(dir, shared);
  const parsed = JSON.parse(readFileSync(manifest, "utf8"));
  assert.ok(!(".claude/settings.local.json" in parsed.entries), "ignored, so the baseline never held it");

  const worktree = path("worktree");
  await git(shared, "worktree", "add", "-q", worktree, "HEAD");
  write(join(worktree, ".claude", "settings.local.json"), '{ "allow": ["Bash"] }\n');
  write(join(worktree, "dist", "out.js"), "built\n");

  const checked = await run(0, ["check", worktree, "--baseline", manifest, "--surface", ".claude"]);
  assert.match(checked.stdout, /^ignored {2}\.claude\/settings\.local\.json {2}NOT MEASURED$/m);
  assert.match(checked.stdout, /^delta 0 · escapes 0 · ignored-divergent 1$/m);
  assert.doesNotMatch(checked.stdout, /dist\/out\.js/, "build output sits outside the surface, unmeasured");

  const receipt = join(dir, "receipt.json");
  const refused = await run(1, [
    "apply", worktree, "--baseline", manifest, "--into", shared, "--surface", ".claude", "--receipt", receipt,
  ]);
  assert.match(refused.stderr, /git-ignored paths inside the surface differ .* nothing applied/);
  assert.ok(!existsSync(receipt), "no receipt for work that was never carried");
  assert.strictEqual(
    readFileSync(join(shared, ".claude", "settings.local.json"), "utf8"),
    '{ "allow": [] }\n',
    "the shared tree is untouched by the refusal",
  );
});

async function ignoredFolderPair() {
  const { dir, path } = newCase();
  const shared = path("shared");
  const worktree = path("worktree");
  write(join(shared, ".gitignore"), "gen\n");
  write(join(shared, "src/app.ts"), "export const app = 1;\n");
  write(join(shared, "src/util.ts"), "export const util = 1;\n");
  write(join(shared, "src/old/item.ts"), "export const item = 1;\n");
  write(join(shared, "src/gen/forced.txt"), "tracked\n");
  await git(shared, "init", "-q");
  await git(shared, "add", "-A");
  await git(shared, "add", "-f", "src/gen/forced.txt");
  await commit(shared, "-qm", "seed");
  await git(shared, "worktree", "add", "-q", worktree, "HEAD");
  for (const root of [shared, worktree]) write(join(root, "src/gen/cache.txt"), "ignored\n");
  const manifest = await baseline(dir, shared);
  return { dir, path, shared, worktree, manifest };
}

function sources(root: string): unknown[] {
  return readdirSync(join(root, "src"), { recursive: true }).map(String).sort().map((name) => {
    const full = join(root, "src", name);
    const stat = lstatSync(full);
    const bytes = stat.isSymbolicLink() ? readlinkSync(full, "hex") : stat.isFile() ? readFileSync(full, "hex") : "";
    return [name, stat.mode, bytes];
  });
}

for (const [place, bad, unitTarget] of [
  ["in the worktree", "worktree/src/link", "app.ts"],
  ["in the shared tree", "shared/src/link", "app.ts"],
  ["on the way of an absolute target", "outside/hop", undefined],
] as const) {
  test(`apply refuses a link target outside UTF-8 ${place} before writing`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    for (const root of [shared, worktree]) symlinkSync("\ufffd", join(root, "src/link"));
    const manifest = await baseline(dir, shared);
    write(join(worktree, "src/app.ts"), "changed\n");
    unlinkSync(join(worktree, "src/link"));
    symlinkSync(unitTarget ?? path("outside/hop/value"), join(worktree, "src/link"));
    mkdirSync(path("outside"));
    rmSync(path(bad), { force: true });
    symlinkSync(Buffer.from([0xff]), path(bad));
    const before = [sources(shared), sources(worktree)];

    const receipt = path("receipt.json");
    const refused = await run(2, applyArgs(worktree, manifest, shared, receipt));
    assert.strictEqual(refused.stderr, `cannot measure ${path(bad)}: its link target is not valid UTF-8\n`);
    assert.deepStrictEqual([sources(shared), sources(worktree)], before);
    assert.ok(!existsSync(receipt));
  });
}

for (const [place, folder] of [
  ["beside the name it decodes to", "worktree/src"],
  ["beside a force-added file in an ignored folder", "worktree/src/gen"],
  ["in a folder that a file replaces", "shared/src/old"],
] as const) {
  test(`apply refuses a name outside UTF-8 ${place} before writing`, async () => {
    const { dir, path, shared, worktree, manifest } = await ignoredFolderPair();
    write(join(worktree, "src/\ufffd.js"), "twin\n");
    rmSync(join(worktree, "src/old"), { recursive: true });
    write(join(worktree, "src/old"), "file\n");
    const before = [sources(shared), sources(worktree)];
    const undecoded = withFilesystemHook(dir, `
const { readdirSync } = fs;
const invalid = Buffer.from([0xff, 0x2e, 0x6a, 0x73]);
fs.readdirSync = (dir, options) => {
  const names = readdirSync(dir, options);
  if (dir !== ${JSON.stringify(path(folder))}) return names;
  return [...names, options?.encoding === "buffer" ? invalid : invalid.toString()];
};
`);

    const receipt = path("receipt.json");
    const refused = await run(2, applyArgs(worktree, manifest, shared, receipt), undecoded);
    assert.strictEqual(refused.stderr, `cannot measure ${path(folder)}/\ufffd.js: its name is not valid UTF-8\n`);
    assert.deepStrictEqual([sources(shared), sources(worktree)], before);
    assert.ok(!existsSync(receipt));
  });
}

function duringCopy(dir: string, action: string): NodeJS.ProcessEnv {
  return withFilesystemHook(dir, `
const { openSync } = fs;
let pending = true;
fs.openSync = (file, ...args) => {
  if (pending && file === ${JSON.stringify(join(dir, "shared/src/app.ts"))}) {
    pending = false;
    ${action}
  }
  return openSync(file, ...args);
};
`);
}

for (const [kind, changed, action] of [
  ["an unchanged file is saved", "src/util.ts", "save"],
  ["a deleted file is saved", "src/old/item.ts", "save"],
  ["a new ignored file is saved", "src/gen/new.txt", "save"],
  ["an existing ignored file is saved", "src/gen/cache.txt", "save"],
  ["an ignored file is deleted", "src/gen/cache.txt", "delete"],
] as const) {
  test(`apply withholds the receipt when ${kind} in the worktree during the copy`, async () => {
    const { dir, path, shared, worktree, manifest } = await ignoredFolderPair();
    write(join(worktree, "src/app.ts"), "changed\n");
    unlinkSync(join(worktree, "src/old/item.ts"));
    const target = join(worktree, changed);
    const race = duringCopy(dir, action === "save"
      ? `fs.writeFileSync(${JSON.stringify(target)}, "saved late\\n");`
      : `fs.unlinkSync(${JSON.stringify(target)});`);

    const receipt = path("receipt.json");
    const refused = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
    assert.ok(refused.stderr.includes(`(the worktree changed during the copy: ${changed}), no receipt written`), refused.stderr);
    assert.ok(!existsSync(receipt));
    assert.match((await run(1, ["remove", worktree, "--receipt", receipt])).stderr, /no readable receipt/);
    if (action === "save") assert.strictEqual(readFileSync(target, "utf8"), "saved late\n");
  });
}

test("apply verifies when only an ignored file of the shared tree changes during the copy", async () => {
  const { dir, path, shared, worktree, manifest } = await ignoredFolderPair();
  write(join(worktree, "src/app.ts"), "changed\n");
  const cache = join(shared, "src/gen/cache.txt");
  const race = duringCopy(dir, `fs.writeFileSync(${JSON.stringify(cache)}, "rebuilt\\n");`);

  const applied = await run(0, applyArgs(worktree, manifest, shared, path("receipt.json")), race);
  assert.match(applied.stdout, /^applied 1 · verified$/m);
  assert.strictEqual(readFileSync(cache, "utf8"), "rebuilt\n");
});

test("apply copies names and link targets in any script beside unchanged ignored files", async () => {
  const { path, shared, worktree, manifest } = await ignoredFolderPair();
  const names = ["\ufffd", "é", "日本"];
  for (const name of names) {
    write(join(worktree, "src", name), `${name}\n`);
    symlinkSync(name, join(worktree, "src", `link-${name}`));
  }

  const receipt = path("receipt.json");
  const applied = await run(0, applyArgs(worktree, manifest, shared, receipt));
  assert.match(applied.stdout, /^applied 6 · verified$/m);
  assert.deepStrictEqual(sources(shared), sources(worktree));
  await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.ok(!existsSync(worktree));
});

test("baseline tolerates an unreadable directory the repository ignores, and refuses one it does not", { skip: process.getuid?.() === 0 && "root ignores directory modes" }, async () => {
  const { dir, path } = newCase();
  const shared = path("shared");
  write(join(shared, ".gitignore"), "cache\n");
  write(join(shared, "src", "app.ts"), "export const app = 1;\n");
  write(join(shared, "cache", "blocked", "x"), "junk\n");
  write(join(shared, "vendor", "blocked", "y"), "kept\n");
  await git(shared, "init", "-q");
  await git(shared, "add", "-A");
  await commit(shared, "-qm", "seed");

  chmodSync(join(shared, "cache", "blocked"), 0o000);
  try {
    const parsed = JSON.parse(readFileSync(await baseline(dir, shared), "utf8"));
    assert.deepStrictEqual(Object.keys(parsed.entries), [".gitignore", "src/app.ts", "vendor/blocked/y"]);

    chmodSync(join(shared, "vendor", "blocked"), 0o000);
    assert.match((await run(2, ["baseline", shared, "--out", join(dir, "m2.json")])).stderr, /cannot read .*vendor\/blocked/);
  } finally {
    chmodSync(join(shared, "cache", "blocked"), 0o755);
    chmodSync(join(shared, "vendor", "blocked"), 0o755);
  }
});

test("check on the baseline's own tree never reports a divergent ignored path", async () => {
  const { dir, path } = newCase();
  const shared = path("shared");
  write(join(shared, ".gitignore"), "dist\n");
  write(join(shared, "src", "app.ts"), "export const app = 1;\n");
  write(join(shared, "dist", "out.js"), "built\n");
  await git(shared, "init", "-q");
  await git(shared, "add", "-A");
  await commit(shared, "-qm", "seed");

  const manifest = await baseline(dir, shared);
  write(join(shared, "dist", "out.js"), "rebuilt\n");
  assert.match((await run(0, ["check", shared, "--baseline", manifest, "--surface", "."])).stdout, /^delta 0 · escapes 0$/m);
});

test("apply replaces a symlink with the worktree's regular file instead of writing through it", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  symlinkSync("app.ts", join(shared, "src", "alias.ts"));
  symlinkSync("app.ts", join(worktree, "src", "alias.ts"));
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  rmSync(join(worktree, "src", "alias.ts"));
  write(join(worktree, "src", "alias.ts"), "export const alias = 1;\n");

  await run(0, ["apply", worktree, "--baseline", manifest, "--into", shared, "--surface", "src/alias.ts", "--receipt", receipt]);
  assert.ok(!lstatSync(join(shared, "src", "alias.ts")).isSymbolicLink(), "the path is now a regular file");
  assert.strictEqual(readFileSync(join(shared, "src", "alias.ts"), "utf8"), "export const alias = 1;\n");
  assert.strictEqual(readFileSync(join(shared, "src", "app.ts"), "utf8"), "export const app = 1;\n", "the link's target is untouched");
});

test("apply replaces a directory the worktree turned into a file", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  write(join(shared, "src", "zoo", "x.ts"), "x\n");
  write(join(worktree, "src", "zoo", "x.ts"), "x\n");
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  rmSync(join(worktree, "src", "zoo"), { recursive: true });
  write(join(worktree, "src", "zoo"), "now a file\n");

  const result = await run(0, ["apply", worktree, "--baseline", manifest, "--into", shared, "--surface", "src", "--receipt", receipt]);
  assert.match(result.stdout, /^applied 2 · verified$/m);
  assert.strictEqual(readFileSync(join(shared, "src", "zoo"), "utf8"), "now a file\n");
  assert.strictEqual(JSON.parse(readFileSync(receipt, "utf8")).verified, true);
});

test("apply refuses a directory replacement containing an empty subdirectory before any writes", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const child = join(shared, "src/demo/child.txt");
  const empty = join(shared, "src/demo/nested/empty");
  write(child, "original\n");
  mkdirSync(empty, { recursive: true });
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/app.ts"), "changed\n");
  unlinkSync(join(worktree, "src/util.ts"));
  write(join(worktree, "src/demo"), "replacement\n");
  const receipt = path("receipt.json");

  const result = await run(1, applyArgs(worktree, manifest, shared, receipt));
  assert.match(result.stderr, /src\/demo\/nested\/empty is an empty subdirectory, nothing applied/);
  assert.strictEqual(readFileSync(child, "utf8"), "original\n");
  assert.deepStrictEqual(readdirSync(empty), []);
  assert.strictEqual(readFileSync(join(shared, "src/app.ts"), "utf8"), "export const app = 1;\n");
  assert.strictEqual(readFileSync(join(shared, "src/util.ts"), "utf8"), "export const util = 1;\n");
  assert.ok(!existsSync(receipt));
});

for (const replacement of ["src/demo", "src/Demo"]) {
  test(`apply replaces nested directories emptied by deletions with a file at ${replacement}`, async (t) => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    write(join(shared, "src/demo/a/b/child.txt"), "first\n");
    write(join(shared, "src/demo/sibling/other.txt"), "second\n");
    const target = join(shared, replacement);
    if (!existsSync(target)) return t.skip("directory names do not alias");
    const manifest = await baseline(dir, shared);
    write(join(worktree, replacement), "replacement\n");
    const receipt = path("receipt.json");

    await run(0, applyArgs(worktree, manifest, shared, receipt));
    assert.ok(lstatSync(target).isFile());
    assert.strictEqual(readFileSync(target, "utf8"), "replacement\n");
    assert.strictEqual(JSON.parse(readFileSync(receipt, "utf8")).verified, true);
  });
}

for (const [original, replacement] of [
  ["src/demo/child.txt", "src/Demo"],
  ["src/zoo", "src/Zoo/child"],
  ["src/area/demo/child.txt", "src/Area/Demo"],
  ["src/area/zoo", "src/Area/Zoo/child"],
]) {
  for (const scope of ["broad", "exact"]) {
    test(`apply replaces ${original} with ${replacement} only under compatible parents (${scope} surfaces)`, async () => {
      const { dir, path } = newCase();
      const { shared, worktree } = seededPair(dir);
      write(join(shared, original), "original\n");
      const aliases = existsSync(join(shared, "src/Area"));
      const manifest = await baseline(dir, shared);
      write(join(worktree, replacement), "replacement\n");

      const receipt = path("receipt.json");
      const surfaces = scope === "broad" ? ["--surface", "src"] : ["--surface", original, "--surface", replacement];
      const result = await run(aliases ? 1 : 0, [
        "apply", worktree, "--baseline", manifest, "--into", shared, "--receipt", receipt, ...surfaces,
      ]);
      if (aliases) {
        assert.match(result.stderr, /src\/Area.*nothing applied/);
        assert.strictEqual(readFileSync(join(shared, original), "utf8"), "original\n");
        assert.ok(!existsSync(receipt));
        return;
      }
      assert.match(result.stdout, /^applied 2 · verified$/m);
      await run(0, ["check", shared, "--baseline", manifest, "--surface", original, "--surface", replacement]);
      assert.strictEqual(readFileSync(join(shared, replacement), "utf8"), "replacement\n");
      await run(0, ["remove", worktree, "--receipt", receipt]);
    });
  }
}

test("an empty directory with different spelling blocks a nested addition only when the names alias", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const parent = join(shared, "src/one");
  mkdirSync(join(parent, "Mid"), { recursive: true });
  const aliases = existsSync(join(parent, "mid"));
  const manifest = await baseline(dir, shared);
  unlinkSync(join(worktree, "src/util.ts"));
  write(join(worktree, "src/one/mid/more/item"), "item\n");

  const receipt = path("receipt.json");
  const result = await run(aliases ? 1 : 0, applyArgs(worktree, manifest, shared, receipt));
  if (aliases) {
    assert.match(result.stderr, /src\/one\/mid.*nothing applied/);
    assert.ok(existsSync(join(shared, "src/util.ts")));
    assert.deepStrictEqual(readdirSync(parent), ["Mid"]);
    assert.deepStrictEqual(readdirSync(join(parent, "Mid")), []);
    assert.ok(!existsSync(receipt));
  } else {
    assert.deepStrictEqual(readdirSync(parent).sort(), ["Mid", "mid"]);
    assert.strictEqual(readFileSync(join(parent, "mid/more/item"), "utf8"), "item\n");
    await run(0, ["remove", worktree, "--receipt", receipt]);
  }
});

test("remove rejects a symlinked ancestor but accepts rewritten bytes under the restored directory", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/dir/item"), "item\n");
  const receipt = path("receipt.json");
  await run(0, applyArgs(worktree, manifest, shared, receipt));

  const parent = join(shared, "src/dir");
  renameSync(parent, path("moved"));
  symlinkSync(path("moved"), parent);
  const refused = await run(1, ["remove", worktree, "--receipt", receipt]);
  assert.match(refused.stderr, /no longer as recorded: src\/dir\/item/);
  assert.ok(existsSync(worktree));

  unlinkSync(parent);
  renameSync(path("moved"), parent);
  write(join(parent, "item"), "later edit\n");
  await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.ok(!existsSync(worktree));
  assert.strictEqual(readFileSync(join(parent, "item"), "utf8"), "later edit\n");
});

test("apply refuses a case-only rename after a concurrent chmod before any writes", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const original = path("shared/src/app.ts");
  chmodSync(original, 0o644);
  const manifest = await baseline(dir, shared);
  renameSync(path("worktree/src/app.ts"), path("worktree/src/App.ts"));
  chmodSync(path("worktree/src/App.ts"), 0o644);
  write(path("worktree/src/util.ts"), "replacement\n");
  chmodSync(original, 0o600);
  const receipt = path("receipt.json");

  const refused = await run(1, applyArgs(worktree, manifest, shared, receipt));
  assert.match(refused.stderr, /conflict, nothing applied.*src\/app\.ts/);
  assert.deepStrictEqual(readdirSync(path("shared/src")).sort(), ["app.ts", "util.ts"]);
  assert.strictEqual(lstatSync(original).mode & 0o7777, 0o600);
  assert.strictEqual(readFileSync(original, "utf8"), "export const app = 1;\n");
  assert.strictEqual(readFileSync(path("shared/src/util.ts"), "utf8"), "export const util = 1;\n");
  assert.ok(!existsSync(receipt));
});

test("apply verifies both spellings of a case-only rename and remove accepts the receipt", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  write(join(shared, "src/name.txt"), "original\n");
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/Name.txt"), "original\n");
  const receipt = path("receipt.json");

  await run(0, applyArgs(worktree, manifest, shared, receipt));
  const entries = readdirSync(join(shared, "src"));
  assert.ok(entries.includes("Name.txt") && !entries.includes("name.txt"));
  assert.strictEqual(readFileSync(join(shared, "src/Name.txt"), "utf8"), "original\n");
  const recorded = JSON.parse(readFileSync(receipt, "utf8"));
  assert.strictEqual(recorded.version, 2);
  assert.strictEqual(recorded.verified, true);
  assert.deepStrictEqual(recorded.applied, [
    { op: "deleted", path: "src/name.txt" },
    { op: "added", path: "src/Name.txt" },
  ]);
  await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.ok(!existsSync(worktree));
});

function withRenameHook(dir: string, hook: string) {
  return withFilesystemHook(dir, `
const src = ${JSON.stringify(join(dir, "shared", "src"))};
const { lstatSync, realpathSync: { native }, renameSync } = fs;
const alias = file => {
  if (file !== src + "/Name.txt" && file !== src + "/Earlier.txt") return file;
  const original = src + file.slice(src.length).toLowerCase();
  return fs.existsSync(original) ? original : file;
};
fs.lstatSync = (file, ...args) => lstatSync(alias(file), ...args);
fs.realpathSync.native = (file, ...args) => native(alias(file), ...args);
${hook}
`);
}

test("interrupted case-only rename leaves verifiable evidence for exclusive restoration", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const original = path("shared/src/name.txt");
  const earlier = path("shared/src/earlier.txt");
  write(earlier, "earlier");
  write(original, "original\n");
  const manifest = await baseline(dir, shared);
  write(path("worktree/src/Earlier.txt"), "first");
  write(path("worktree/src/Name.txt"), "replacement\n");
  const receipt = path("receipt.json");
  const pending = receipt + ".pending";
  const args = applyArgs(worktree, manifest, shared, receipt);
  const env = withRenameHook(dir, `
fs.renameSync = (file, target) => {
  renameSync(file, target);
  if (file === src + "/name.txt") process.kill(process.pid, "SIGKILL");
};
`);
  const identity = (file: string) => {
    const { dev, ino } = lstatSync(file, { bigint: true });
    return `${dev}:${ino}`;
  };
  const source = identity(original);
  const interrupted = await exec(process.execPath, [SCRIPT, ...args], { env, encoding: "utf8" });
  assert.strictEqual(interrupted.signal, "SIGKILL", interrupted.stderr);
  assert.ok(!existsSync(earlier));
  assert.ok(!existsSync(original) && !existsSync(receipt));
  assert.ok(existsSync(pending), "the displaced entry needs a persistent recovery record");
  const evidence = readFileSync(pending, "utf8");
  const record = JSON.parse(evidence);
  assert.match(record.held, /^src\/\.worktree-merge-[a-zA-Z0-9]{6}\/name\.txt$/);
  const held = join(shared, record.held);
  const capture = JSON.parse(readFileSync(manifest, "utf8"));
  assert.deepStrictEqual(record, {
    receipt, worktree, into: shared, record: identity(pending),
    baseline: createHash("sha256").update(JSON.stringify(capture)).digest("hex"),
    original: "src/name.txt", replacement: "src/Name.txt", held: record.held,
    parent: identity(dirname(original)), directory: identity(dirname(held)),
    source, entry: capture.entries["src/name.txt"],
  });
  assert.strictEqual(identity(held), source);
  assert.strictEqual(lstatSync(held).mode & 0o7777, record.entry.mode);
  assert.strictEqual(readFileSync(held, "utf8"), "original\n");
  write(original, "newcomer");
  assert.throws(() => linkSync(held, original), { code: "EEXIST" });
  assert.strictEqual(readFileSync(original, "utf8"), "newcomer");
  unlinkSync(original);
  write(path("worktree/src/app.ts"), "another change");
  const retry = await run(1, args);
  assert.match(retry.stderr, /existing incorporation evidence.*\.pending/);
  assert.strictEqual(readFileSync(path("shared/src/app.ts"), "utf8"), "export const app = 1;\n");
  assert.strictEqual(readFileSync(pending, "utf8"), evidence);
  linkSync(held, original);
  assert.strictEqual(identity(original), source);
  assert.strictEqual(readFileSync(original, "utf8"), "original\n");
  unlinkSync(held);
  rmdirSync(dirname(held));
  assert.strictEqual(identity(pending), record.record);
  assert.strictEqual(readFileSync(pending, "utf8"), evidence);
  unlinkSync(pending);
  writeFileSync(earlier, "earlier", { flag: "wx" });
  const next = path("next.json");
  await run(0, applyArgs(worktree, manifest, shared, next), withRenameHook(dir, ""));
  assert.ok(!existsSync(next + ".pending"));
  assert.deepStrictEqual(readdirSync(path("shared/src")).sort(), ["Earlier.txt", "Name.txt", "app.ts", "util.ts"]);
  assert.strictEqual(JSON.parse(readFileSync(next, "utf8")).version, 2);
});

test("interrupted case-only rename records only the active move before displacement", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  write(path("shared/src/earlier.txt"), "earlier");
  write(path("shared/src/name.txt"), "original");
  const manifest = await baseline(dir, shared);
  write(path("worktree/src/Earlier.txt"), "first");
  write(path("worktree/src/Name.txt"), "second");
  const receipt = path("receipt.json");
  const args = applyArgs(worktree, manifest, shared, receipt);
  const env = withRenameHook(dir, `
fs.renameSync = (file, target) => {
  if (file === src + "/name.txt") process.kill(process.pid, "SIGKILL");
  renameSync(file, target);
};
`);
  const result = await exec(process.execPath, [SCRIPT, ...args], { env, encoding: "utf8" });
  assert.strictEqual(result.signal, "SIGKILL", result.stderr);
  assert.ok(!existsSync(receipt) && !existsSync(path("shared/src/earlier.txt")));
  const record = JSON.parse(readFileSync(receipt + ".pending", "utf8"));
  assert.strictEqual(record.original, "src/name.txt");
  assert.strictEqual(readFileSync(path("shared/src/name.txt"), "utf8"), "original");
  const directory = dirname(join(shared, record.held));
  assert.deepStrictEqual(readdirSync(directory), []);
  rmdirSync(directory);
  unlinkSync(receipt + ".pending");
  assert.deepStrictEqual(readdirSync(path("shared/src")).sort(), ["app.ts", "name.txt", "util.ts"]);
});

test("apply preserves unrelated receipt evidence before a case-only rename", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  write(path("shared/src/name.txt"), "original");
  const manifest = await baseline(dir, shared);
  write(path("worktree/src/Name.txt"), "new");
  const receipt = path("receipt.json");
  const pending = receipt + ".pending";
  const args = applyArgs(worktree, manifest, shared, receipt);
  for (const file of [receipt, pending]) {
    write(file, "unrelated");
    assert.match((await run(1, args)).stderr, /existing incorporation evidence/);
    assert.strictEqual(readFileSync(file, "utf8"), "unrelated");
    assert.strictEqual(readFileSync(path("shared/src/name.txt"), "utf8"), "original");
    unlinkSync(file);
  }
  symlinkSync("missing", pending);
  assert.match((await run(1, args)).stderr, /existing incorporation evidence/);
  assert.strictEqual(readlinkSync(pending), "missing");
  assert.strictEqual(readFileSync(path("shared/src/name.txt"), "utf8"), "original");
});

test("apply exits 2 before writes when --receipt or its .pending sibling resolves inside either tree or through a broken symlink", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src", "app.ts"), "export const app = 2;\n");

  const worktreeLink = path("worktree-link");
  const sharedLink = path("shared-link");
  const leafLink = path("leaf-link.json");
  const brokenLink = path("broken-link");
  const pendingTarget = path("outside-receipt.json");
  symlinkSync(worktree, worktreeLink);
  symlinkSync(shared, sharedLink);
  symlinkSync(join(worktree, "missing-leaf.json"), leafLink);
  symlinkSync(path("no-such-dir"), brokenLink);
  symlinkSync(join(worktree, "pending-target.json"), pendingTarget + ".pending");

  const cases: readonly { readonly receipt: string; readonly pattern: RegExp; readonly absent?: string }[] = [
    { receipt: join(worktree, "receipt.json"), pattern: /--receipt must be outside the worktree and --into trees/, absent: join(worktree, "receipt.json") },
    { receipt: join(worktree, "missing", "nested", "receipt.json"), pattern: /--receipt must be outside the worktree and --into trees/, absent: join(worktree, "missing") },
    { receipt: join(shared, "receipt.json"), pattern: /--receipt must be outside the worktree and --into trees/, absent: join(shared, "receipt.json") },
    { receipt: join(shared, "missing", "receipt.json"), pattern: /--receipt must be outside the worktree and --into trees/, absent: join(shared, "missing") },
    { receipt: worktree, pattern: /--receipt must be outside the worktree and --into trees/ },
    { receipt: shared, pattern: /--receipt must be outside the worktree and --into trees/ },
    { receipt: join(worktreeLink, "receipt.json"), pattern: /--receipt must be outside the worktree and --into trees/, absent: join(worktree, "receipt.json") },
    { receipt: join(worktreeLink, "missing", "receipt.json"), pattern: /--receipt must be outside the worktree and --into trees/, absent: join(worktree, "missing") },
    { receipt: join(sharedLink, "receipt.json"), pattern: /--receipt must be outside the worktree and --into trees/, absent: join(shared, "receipt.json") },
    { receipt: leafLink, pattern: /--receipt must be outside the worktree and --into trees/, absent: join(worktree, "missing-leaf.json") },
    { receipt: pendingTarget, pattern: /--receipt \.pending must be outside the worktree and --into trees/, absent: pendingTarget },
    { receipt: join(brokenLink, "receipt.json"), pattern: /cannot resolve symlink/ },
  ];

  for (const item of cases) {
    const refused = await run(2, applyArgs(worktree, manifest, shared, item.receipt));
    assert.match(refused.stderr, item.pattern);
    assert.strictEqual(readFileSync(join(shared, "src", "app.ts"), "utf8"), "export const app = 1;\n");
    if (item.absent) assert.ok(!existsSync(item.absent));
  }
});

test("apply exits 2 before writes when the receipt's parent is not a directory", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src", "app.ts"), "export const app = 2;\n");
  write(join(worktree, "src", "added.ts"), "export const added = 1;\n");
  const parent = path("evidence");
  write(parent, "not a directory");
  const receipt = join(parent, "receipt.json");

  const refused = await run(2, applyArgs(worktree, manifest, shared, receipt));
  assert.ok(refused.stderr.includes(`--receipt parent is not a writable directory: ${parent}`), refused.stderr);
  assert.strictEqual(readFileSync(join(shared, "src", "app.ts"), "utf8"), "export const app = 1;\n");
  assert.deepStrictEqual(readdirSync(join(shared, "src")).sort(), ["app.ts", "util.ts"]);
  assert.strictEqual(readFileSync(parent, "utf8"), "not a directory");
});

for (const change of ["identity", "contents"]) {
  test(`a case-only rename preserves displaced data after a change to the pending record's ${change}`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    write(path("shared/src/name.txt"), "original");
    const manifest = await baseline(dir, shared);
    write(path("worktree/src/Name.txt"), "new");
    const receipt = path("receipt.json");
    const pending = receipt + ".pending";
    const env = withRenameHook(dir, `
fs.renameSync = (file, target) => {
  renameSync(file, target);
  if (file !== src + "/name.txt") return;
  const pending = ${JSON.stringify(pending)};
  if (${JSON.stringify(change)} === "identity") {
    renameSync(pending, pending + ".saved");
    fs.copyFileSync(pending + ".saved", pending);
  } else {
    fs.copyFileSync(pending, pending + ".saved");
    fs.writeFileSync(pending, "unrelated");
  }
};
`);
    const result = await run(1, applyArgs(worktree, manifest, shared, receipt), env);
    assert.match(result.stderr, /displacement record changed/);
    const saved = readFileSync(pending + ".saved", "utf8");
    const held = join(shared, JSON.parse(saved).held);
    assert.strictEqual(result.stderr.match(/preserved at ([^)]+)/)?.[1], held);
    assert.strictEqual(readFileSync(pending, "utf8"), change === "identity" ? saved : "unrelated");
    assert.strictEqual(readFileSync(held, "utf8"), "original");
    assert.ok(!existsSync(receipt));
  });
}

test("a case-only rename reports the held path when disposing the displaced entry fails", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  write(path("shared/src/name.txt"), "original");
  const manifest = await baseline(dir, shared);
  write(path("worktree/src/Name.txt"), "new");
  const receipt = path("receipt.json");
  const pending = receipt + ".pending";
  const env = withRenameHook(dir, `
const { unlinkSync } = fs;
fs.unlinkSync = (file) => {
  if (String(file).includes("/.worktree-merge-") && String(file).endsWith("/name.txt")) {
    throw Object.assign(new Error("EPERM: operation not permitted, unlink"), { code: "EPERM" });
  }
  unlinkSync(file);
};
`);
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), env);
  assert.match(result.stderr, /EPERM: operation not permitted, unlink/);
  const held = join(shared, JSON.parse(readFileSync(pending, "utf8")).held);
  assert.strictEqual(result.stderr.match(/preserved at ([^)]+)/)?.[1], held);
  assert.strictEqual(readFileSync(held, "utf8"), "original");
  assert.ok(!existsSync(receipt));
});

for (const operation of ["writeFileSync", "fsyncSync"] as const) {
  test(`a case-only rename removes the pending record when ${operation} fails`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    write(path("shared/src/name.txt"), "original");
    const manifest = await baseline(dir, shared);
    write(path("worktree/src/Name.txt"), "new");
    const receipt = path("receipt.json");
    const pending = receipt + ".pending";
    const env = withRenameHook(dir, `
const pending = ${JSON.stringify(pending)};
let pendingFd;
const { openSync, closeSync, ${operation} } = fs;
fs.openSync = (file, ...args) => {
  const fd = openSync(file, ...args);
  if (file === pending) pendingFd = fd;
  return fd;
};
fs.closeSync = (fd) => {
  if (fd === pendingFd) pendingFd = undefined;
  return closeSync(fd);
};
fs.${operation} = (target, ...args) => {
  if (target === pendingFd) {
    throw Object.assign(new Error("ENOSPC: no space left on device, ${operation}"), { code: "ENOSPC" });
  }
  return ${operation}(target, ...args);
};
`);
    const result = await run(1, applyArgs(worktree, manifest, shared, receipt), env);
    assert.match(result.stderr, new RegExp(`ENOSPC: no space left on device, ${operation}`));
    assert.ok(!existsSync(receipt));
    assert.ok(!existsSync(pending));
    assert.strictEqual(readFileSync(path("shared/src/name.txt"), "utf8"), "original");
    assert.deepStrictEqual(readdirSync(path("shared/src")).sort(), ["app.ts", "name.txt", "util.ts"]);
  });
}

test("a case-only rename preserves a replaced pending record when its write fails", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  write(path("shared/src/name.txt"), "original");
  const manifest = await baseline(dir, shared);
  write(path("worktree/src/Name.txt"), "new");
  const receipt = path("receipt.json");
  const pending = receipt + ".pending";
  const env = withRenameHook(dir, `
const pending = ${JSON.stringify(pending)};
let pendingFd;
const { openSync, closeSync, writeFileSync } = fs;
fs.openSync = (file, ...args) => {
  const fd = openSync(file, ...args);
  if (file === pending) pendingFd = fd;
  return fd;
};
fs.closeSync = (fd) => {
  if (fd === pendingFd) pendingFd = undefined;
  return closeSync(fd);
};
fs.writeFileSync = (target, ...args) => {
  if (target === pendingFd) {
    const replacement = pending + ".replacement";
    writeFileSync(replacement, "replacement");
    renameSync(replacement, pending);
    throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
  }
  return writeFileSync(target, ...args);
};
`);
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), env);
  assert.match(result.stderr, /ENOSPC: no space left on device, write/);
  assert.ok(!existsSync(receipt));
  assert.strictEqual(readFileSync(pending, "utf8"), "replacement");
  assert.strictEqual(readFileSync(path("shared/src/name.txt"), "utf8"), "original");
  assert.deepStrictEqual(readdirSync(path("shared/src")).sort(), ["app.ts", "name.txt", "util.ts"]);
});

test("a case-only rename with edits preserves other hard links and a spelling reversal blocks removal", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const original = join(shared, "src/name.txt");
  const renamed = join(shared, "src/Name.txt");
  const other = join(shared, "src/other");
  write(original, "original\n");
  linkSync(original, other);
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/other"), "original\n");
  write(join(worktree, "src/Name.txt"), "replacement\n");
  const receipt = path("receipt.json");

  await run(0, applyArgs(worktree, manifest, shared, receipt));
  assert.strictEqual(readFileSync(renamed, "utf8"), "replacement\n");
  assert.strictEqual(readFileSync(other, "utf8"), "original\n");

  renameSync(renamed, original);
  const refused = await run(1, ["remove", worktree, "--receipt", receipt]);
  assert.match(refused.stderr, /no longer as recorded: src\/name\.txt, src\/Name\.txt/);
  assert.ok(existsSync(worktree));
});

for (const blocker of ["shared deletion", "concurrent edit", "concurrent rename"]) {
  test(`apply refuses a case-only rename over a ${blocker} before writes`, async (t) => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    const original = join(shared, "src/name.txt");
    write(original, "original\n");
    if (!existsSync(join(shared, "src/Name.txt"))) return t.skip("requires a case-insensitive destination");
    linkSync(original, join(shared, "src/other"));
    const manifest = await baseline(dir, shared);
    write(join(worktree, "src/Name.txt"), "replacement\n");
    if (blocker === "concurrent edit") write(original, "concurrent\n");
    if (blocker === "concurrent rename") renameSync(original, join(shared, "src/NAME.txt"));
    const receipt = path("receipt.json");
    const extra = blocker === "shared deletion" ? ["--shared", "src/name.txt"] : [];

    const refused = await run(1, applyArgs(worktree, manifest, shared, receipt, ...extra));
    assert.match(refused.stderr, /conflict, nothing applied.*src\/name\.txt/i);
    const entries = readdirSync(join(shared, "src"));
    assert.ok(entries.includes(blocker === "concurrent rename" ? "NAME.txt" : "name.txt"));
    assert.ok(entries.includes("other"));
    assert.strictEqual(readFileSync(original, "utf8"), blocker === "concurrent edit" ? "concurrent\n" : "original\n");
    assert.ok(!existsSync(receipt));
  });
}

test("a case-only rename preserves a concurrent save after preflight", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const original = join(shared, "src/name.txt");
  write(original, "original\n");
  const manifest = await baseline(dir, shared);
  unlinkSync(join(worktree, "src/app.ts"));
  write(join(worktree, "src/Name.txt"), "replacement\n");
  const race = withRenameHook(dir, `
afterDisplacing((file) => {
  if (file === src + "/app.ts") fs.writeFileSync(src + "/name.txt", "concurrent");
});
`);

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
  assert.match(result.stdout, /^landed   src\/app\.ts$/m);
  assert.match(result.stderr, /incorporation did not verify.*no receipt written/);
  assert.deepStrictEqual(readdirSync(join(shared, "src")).sort(), ["name.txt", "util.ts"]);
  assert.strictEqual(readFileSync(original, "utf8"), "concurrent");
  assert.ok(!existsSync(receipt));
  assert.ok(!existsSync(receipt + ".pending"));
});

test("a case-only rename preserves a concurrent rename after preflight", async (t) => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const original = join(shared, "src/name.txt");
  write(original, "original\n");
  if (!existsSync(join(shared, "src/Name.txt"))) return t.skip("requires a case-insensitive destination");
  const manifest = await baseline(dir, shared);
  unlinkSync(join(worktree, "src/app.ts"));
  write(join(worktree, "src/Name.txt"), "replacement\n");
  const race = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(join(shared, "src/app.ts"))}) {
    fs.renameSync(${JSON.stringify(original)}, ${JSON.stringify(join(shared, "src/NAME.txt"))});
  }
});
`);

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
  assert.match(result.stdout, /^landed   src\/app\.ts$/m);
  assert.match(result.stderr, /incorporation did not verify.*no receipt written/);
  assert.deepStrictEqual(readdirSync(join(shared, "src")).sort(), ["NAME.txt", "util.ts"]);
  assert.strictEqual(readFileSync(original, "utf8"), "original\n");
  assert.ok(!existsSync(receipt));
});

for (const operation of ["save", "chmod", "symlink", "save and recreate"]) {
  test(`a case-only rename preserves a concurrent ${operation} during removal`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    const original = join(shared, "src/name.txt");
    write(original, "original\n");
    chmodSync(original, 0o644);
    const manifest = await baseline(dir, shared);
    write(join(worktree, "src/Name.txt"), "replacement\n");
    const race = withRenameHook(dir, `
fs.renameSync = (file, target) => {
  if (file !== src + "/name.txt") return renameSync(file, target);
  const operation = ${JSON.stringify(operation)};
  if (operation === "chmod") fs.chmodSync(file, 0o600);
  else if (operation === "symlink") {
    fs.unlinkSync(file);
    fs.symlinkSync("app.ts", file);
  } else fs.writeFileSync(file, "concurrent");
  renameSync(file, target);
  if (operation === "save and recreate") fs.writeFileSync(file, "newcomer");
};
`);

    const receipt = path("receipt.json");
    const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
    assert.match(result.stderr, /incorporation did not verify.*no receipt written/);
    assert.ok(!existsSync(receipt));
    if (operation === "save and recreate") {
      assert.match(result.stderr, /shared entry changed during incorporation of src\/name\.txt; restoration failed: /);
      assert.strictEqual(readFileSync(original, "utf8"), "newcomer");
      const held = result.stderr.match(/preserved at ([^)]+)/)?.[1];
      assert.ok(held);
      assert.strictEqual(JSON.parse(readFileSync(receipt + ".pending", "utf8")).held, relative(shared, held));
      assert.strictEqual(readFileSync(held, "utf8"), "concurrent");
    } else {
      assert.ok(!existsSync(receipt + ".pending"));
      assert.deepStrictEqual(readdirSync(join(shared, "src")).sort(), ["app.ts", "name.txt", "util.ts"]);
      if (operation === "symlink") assert.strictEqual(readlinkSync(original), "app.ts");
      else if (operation === "chmod") assert.strictEqual(lstatSync(original).mode & 0o7777, 0o600);
      else assert.strictEqual(readFileSync(original, "utf8"), "concurrent");
    }
  });
}

test("apply reports a shared entry that vanishes just before its displacement as a conflict", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/util.ts"), "export const util = 2;\n");
  const race = withRenameHook(dir, `
fs.renameSync = (file, target) => {
  if (file === src + "/util.ts") fs.unlinkSync(file);
  renameSync(file, target);
};
`);

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
  assert.match(result.stderr, /shared entry changed during incorporation of src\/util\.ts/);
  assert.doesNotMatch(result.stderr, /ENOENT/);
  assert.deepStrictEqual(readdirSync(join(shared, "src")), ["app.ts"]);
  assert.ok(!existsSync(receipt));
  assert.ok(!existsSync(receipt + ".pending"));
});

test("apply preserves a concurrent addition after the deletion in a case-only rename", async (t) => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const original = join(shared, "src/name.txt");
  write(original, "original\n");
  if (!existsSync(join(shared, "src/Name.txt"))) return t.skip("requires a case-insensitive destination");
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/Name.txt"), "replacement\n");
  const race = withFilesystemHook(dir, `
const { renameSync } = fs;
fs.renameSync = (file, target) => {
  renameSync(file, target);
  if (file === ${JSON.stringify(original)}) fs.writeFileSync(file, "concurrent");
};
`);

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
  assert.match(result.stderr, /incorporation did not verify.*no receipt written/);
  assert.strictEqual(readFileSync(original, "utf8"), "concurrent");
  assert.ok(!existsSync(receipt));
});

for (const [original, renamed] of [["src/dir", "src/Dir"], ["src/dir/item", "src/dir/Item"]]) {
  for (const operation of ["modification", "deletion"]) {
    test(`apply refuses a ${operation} after a concurrent case-only rename of ${original}`, async () => {
      const { dir, path } = newCase();
      const { shared, worktree } = seededPair(dir);
      const item = "src/dir/item";
      for (const root of [shared, worktree]) write(join(root, item), "original\n");
      const manifest = await baseline(dir, shared);
      if (operation === "deletion") unlinkSync(join(worktree, item));
      else write(join(worktree, item), "modified\n");
      unlinkSync(join(worktree, "src/app.ts"));
      renameSync(join(shared, original), join(shared, renamed));

      const receipt = path("receipt.json");
      const result = await run(1, applyArgs(worktree, manifest, shared, receipt));
      assert.match(result.stderr, /conflict, nothing applied.*src\/dir\/item/);
      const current = item.replace(original, renamed);
      assert.ok(readdirSync(join(shared, dirname(renamed))).includes(basename(renamed)));
      assert.strictEqual(readFileSync(join(shared, current), "utf8"), "original\n");
      assert.ok(existsSync(join(shared, "src/app.ts")));
      assert.ok(!existsSync(receipt));
    });
  }

  test(`apply withholds the receipt when ${original} changes spelling after copy`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    await git(shared, "init", "-q");
    await git(worktree, "init", "-q");
    const manifest = await baseline(dir, shared);
    write(join(worktree, "src/dir/item"), "item\n");
    const receipt = path("receipt.json");
    const shim = path("bin/git");
    write(shim, `#!/bin/sh
PATH="${process.env.PATH}"
if [ -e "${join(shared, original)}" ]; then
  mv "${join(shared, original)}" "${path("temporary")}" && mv "${path("temporary")}" "${join(shared, renamed)}"
fi
exec git "$@"
`);
    chmodSync(shim, 0o755);

    const result = await run(1, applyArgs(worktree, manifest, shared, receipt), { ...process.env, PATH: dirname(shim) });
    assert.match(result.stderr, /did not land 1: src\/dir\/item/);
    assert.ok(!existsSync(receipt));
  });

  test(`remove refuses after ${original} changes spelling`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    const manifest = await baseline(dir, shared);
    write(join(worktree, "src/dir/item"), "item\n");
    const receipt = path("receipt.json");
    await run(0, applyArgs(worktree, manifest, shared, receipt));

    renameSync(join(shared, original), join(shared, renamed));
    const result = await run(1, ["remove", worktree, "--receipt", receipt]);
    assert.match(result.stderr, /no longer as recorded: src\/dir\/item/);
    assert.ok(existsSync(worktree));
  });
}

test("apply deletes only the original symlink when a concurrent case variant exists", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const original = join(shared, "src/link");
  const variant = join(shared, "src/Link");
  symlinkSync("app.ts", original);
  const manifest = await baseline(dir, shared);
  const aliases = existsSync(variant);
  if (aliases) renameSync(original, variant);
  else symlinkSync("app.ts", variant);

  const receipt = path("receipt.json");
  const result = await run(aliases ? 1 : 0, applyArgs(worktree, manifest, shared, receipt));
  assert.strictEqual(readlinkSync(variant), "app.ts");
  assert.strictEqual(readFileSync(join(shared, "src/app.ts"), "utf8"), "export const app = 1;\n");
  if (aliases) {
    assert.match(result.stderr, /conflict, nothing applied.*src\/link/);
    assert.ok(readdirSync(join(shared, "src")).includes("Link"));
    assert.ok(!existsSync(receipt));
  } else {
    assert.ok(!existsSync(original));
    await run(0, ["remove", worktree, "--receipt", receipt]);
  }
});

test("a concurrent leaf blocks only a replacement that occupies its directory", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const child = join(shared, "src/demo/child.txt");
  write(child, "original\n");
  const aliases = existsSync(join(shared, "src/Demo"));
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/Demo"), "replacement\n");
  const added = join(shared, "src/demo/deep/other.txt");
  write(added, "concurrent\n");

  const receipt = path("receipt.json");
  const result = await run(aliases ? 1 : 0, applyArgs(worktree, manifest, shared, receipt));
  assert.strictEqual(readFileSync(added, "utf8"), "concurrent\n");
  if (aliases) {
    assert.match(result.stderr, /conflict, nothing applied/);
    assert.strictEqual(readFileSync(child, "utf8"), "original\n");
    assert.ok(!existsSync(receipt));
  } else {
    assert.strictEqual(readFileSync(join(shared, "src/Demo"), "utf8"), "replacement\n");
    assert.ok(!existsSync(child));
  }
});

for (const [replacement, deleted, parent] of [
  ["src/demo", "src/demo/child.txt", "src/demo"],
  ["src/Demo", "src/demo/child.txt", "src/demo"],
  ["src/demo", "src/demo/deep/child.txt", "src/demo/deep"],
  ["src/Demo", "src/demo/deep/child.txt", "src/demo"],
]) {
  test(`apply preserves a concurrent write after deleting ${deleted} while replacing ${replacement}`, async (t) => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    const child = join(shared, deleted);
    write(child, "original\n");
    if (!existsSync(join(shared, replacement))) return t.skip("directory names do not alias");
    const manifest = await baseline(dir, shared);
    write(join(worktree, replacement), "replacement\n");
    const concurrent = join(shared, parent, "concurrent.txt");
    const race = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(child)}) fs.writeFileSync(${JSON.stringify(concurrent)}, "concurrent");
});
`);

    const receipt = path("receipt.json");
    const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
    assert.match(result.stderr, /incorporation did not verify.*no receipt written/);
    assert.strictEqual(readFileSync(concurrent, "utf8"), "concurrent");
    assert.ok(!existsSync(receipt));
  });
}

test("deleting src/demo/child.txt cannot authorize overwriting a concurrent src/Demo/child.txt", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const original = join(shared, "src/demo/child.txt");
  const concurrent = join(shared, "src/Demo/child.txt");
  write(original, "same bytes\n");
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/Demo"), "replacement\n");
  if (existsSync(concurrent)) rmSync(dirname(original), { recursive: true });
  write(concurrent, "same bytes\n");

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt));
  assert.match(result.stderr, /conflict, nothing applied/);
  assert.strictEqual(readFileSync(concurrent, "utf8"), "same bytes\n");
  assert.strictEqual(readFileSync(original, "utf8"), "same bytes\n");
  assert.ok(!existsSync(receipt));
});

test("a shared child blocks a case-changed replacement only when the directory names alias", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const child = "src/demo/child.txt";
  write(join(shared, child), "preserve\n");
  const aliases = existsSync(join(shared, "src/Demo"));
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/Demo"), "replacement\n");

  const receipt = path("receipt.json");
  const result = await run(aliases ? 1 : 0, applyArgs(worktree, manifest, shared, receipt, "--shared", child));
  assert.strictEqual(readFileSync(join(shared, child), "utf8"), "preserve\n");
  if (aliases) {
    assert.match(result.stderr, /conflict, nothing applied/);
    assert.ok(!existsSync(receipt));
  } else {
    assert.strictEqual(readFileSync(join(shared, "src/Demo"), "utf8"), "replacement\n");
    assert.deepStrictEqual(JSON.parse(readFileSync(receipt, "utf8")).applied, [{ op: "added", path: "src/Demo" }]);
  }
});

test("apply refuses a replacement symlink aliasing a planned parent before deleting its old child", async (t) => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const original = join(shared, "src/demo/a.ts");
  write(original, "original\n");
  if (!existsSync(join(shared, "src/Demo"))) return t.skip("requires a case-insensitive destination");
  const manifest = await baseline(dir, shared);
  write(path("outside/b.ts"), "preserve\n");
  write(join(worktree, "src/demo/b.ts"), "new\n");
  symlinkSync(path("outside"), join(worktree, "src/link"));
  const caseSensitiveSource = withFilesystemHook(dir, `
const src = ${JSON.stringify(join(worktree, "src"))};
const { readdirSync, lstatSync, readlinkSync } = fs;
const source = file => file === src + "/Demo" ? src + "/link" : file;
fs.readdirSync = (dir, ...args) => readdirSync(dir, ...args).map(name => dir === src && String(name) === "link" ? Buffer.from("Demo") : name);
fs.lstatSync = (file, ...args) => lstatSync(source(file), ...args);
fs.readlinkSync = (file, ...args) => readlinkSync(source(file), ...args);
`);

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), caseSensitiveSource);
  assert.strictEqual(readFileSync(path("outside/b.ts"), "utf8"), "preserve\n");
  assert.match(result.stderr, /nothing applied/);
  assert.strictEqual(readFileSync(original, "utf8"), "original\n");
  assert.ok(!existsSync(receipt));
});

for (const operation of ["added", "modified"]) {
  test(`apply refuses a file replacing an ancestor of a nested ${operation} path only when the names alias`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    const child = "src/demo/deep/item";
    mkdirSync(join(shared, "src/demo"));
    if (operation === "modified") write(join(shared, child), "original\n");
    const aliases = existsSync(join(shared, "src/Demo"));
    const manifest = await baseline(dir, shared);
    unlinkSync(join(worktree, "src/util.ts"));
    write(join(worktree, child), "changed\n");
    write(join(worktree, aliases ? "src/replacement" : "src/Demo"), "file\n");
    const source = aliases ? withFilesystemHook(dir, `
const src = ${JSON.stringify(join(worktree, "src"))};
const { readdirSync, lstatSync, readFileSync } = fs;
const resolve = file => file === src + "/Demo" ? src + "/replacement" : file;
fs.readdirSync = (dir, ...args) => readdirSync(dir, ...args).map(name => dir === src && String(name) === "replacement" ? Buffer.from("Demo") : name);
fs.lstatSync = (file, ...args) => lstatSync(resolve(file), ...args);
fs.readFileSync = (file, ...args) => readFileSync(resolve(file), ...args);
`) : undefined;

    const receipt = path("receipt.json");
    const result = await run(aliases ? 1 : 0, applyArgs(worktree, manifest, shared, receipt), source);
    if (aliases) {
      assert.match(result.stderr, /nothing applied/);
      assert.ok(existsSync(join(shared, "src/util.ts")));
      assert.ok(lstatSync(join(shared, "src/demo")).isDirectory());
      if (operation === "modified") assert.strictEqual(readFileSync(join(shared, child), "utf8"), "original\n");
      else assert.deepStrictEqual(readdirSync(join(shared, "src/demo")), []);
      assert.ok(!existsSync(receipt));
    } else {
      assert.strictEqual(readFileSync(join(shared, "src/Demo"), "utf8"), "file\n");
      assert.strictEqual(readFileSync(join(shared, child), "utf8"), "changed\n");
      assert.ok(JSON.parse(readFileSync(receipt, "utf8")).verified);
    }
  });
}

test("apply allows a replacement beside a new child whose parent only shares a name prefix", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  write(join(shared, "src/demo/a.ts"), "old\n");
  const manifest = await baseline(dir, shared);
  mkdirSync(path("outside"));
  symlinkSync(path("outside"), join(worktree, "src/demo"));
  write(join(worktree, "src/demo-next/b.ts"), "new\n");

  const receipt = path("receipt.json");
  await run(0, applyArgs(worktree, manifest, shared, receipt));
  assert.strictEqual(readlinkSync(join(shared, "src/demo")), path("outside"));
  assert.strictEqual(readFileSync(join(shared, "src/demo-next/b.ts"), "utf8"), "new\n");
  assert.deepStrictEqual(readdirSync(path("outside")), []);
  assert.ok(JSON.parse(readFileSync(receipt, "utf8")).verified);
});

test("apply stops when a parent becomes an outside symlink between clearing and copying", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  write(path("outside/app.ts"), "preserve\n");
  write(join(worktree, "src/app.ts"), "new\n");
  const swapParent = withFilesystemHook(dir, `
const src = ${JSON.stringify(join(shared, "src"))};
afterDisplacing((file) => {
  if (file === src + "/app.ts") {
    fs.renameSync(src, ${JSON.stringify(path("moved"))});
    fs.symlinkSync(${JSON.stringify(path("outside"))}, src);
  }
});
`);

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), swapParent);
  assert.strictEqual(readFileSync(path("outside/app.ts"), "utf8"), "preserve\n");
  assert.ok(lstatSync(join(shared, "src")).isSymbolicLink());
  assert.match(result.stderr, /incorporation did not verify.*no receipt written/);
  assert.ok(!existsSync(receipt));
});

for (const kind of ["modified", "added", "added symlink", "deleted"] as const) {
  test(`apply preserves a concurrent save during incorporation to a ${kind} path`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    const manifest = await baseline(dir, shared);
    unlinkSync(join(worktree, "src/app.ts"));
    const targetRel = kind === "added" ? "src/added.ts" : kind === "added symlink" ? "src/link.ts" : "src/util.ts";
    if (kind === "modified") write(join(worktree, targetRel), "worker edit\n");
    else if (kind === "added") write(join(worktree, targetRel), "worker added\n");
    else if (kind === "added symlink") symlinkSync("app.ts", join(worktree, targetRel));
    else unlinkSync(join(worktree, targetRel));
    const targetFull = join(shared, targetRel);
    const race = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(join(shared, "src/app.ts"))}) fs.writeFileSync(${JSON.stringify(targetFull)}, "concurrent save\\n");
});
`);

    const receipt = path("receipt.json");
    const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
    assert.match(result.stdout, /^landed   src\/app\.ts$/m);
    const expectedReason = kind === "added" || kind === "added symlink"
      ? /EEXIST/
      : new RegExp(`shared entry changed during incorporation of ${targetRel.replace(".", "\\.")}`);
    assert.match(result.stderr, /incorporation did not verify.*no receipt written/);
    assert.match(result.stderr, expectedReason);
    assert.match(result.stderr, new RegExp(`landed 1, did not land 1: ${targetRel.replace(".", "\\.")}`));
    assert.strictEqual(readFileSync(targetFull, "utf8"), "concurrent save\n");
    assert.ok(!existsSync(receipt));
  });
}

test("apply refuses a modified file renamed to another case during incorporation", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/app.ts"), "worker app\n");
  write(join(worktree, "src/util.ts"), "worker util\n");
  const recased = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(join(shared, "src/app.ts"))}) {
    fs.renameSync(${JSON.stringify(join(shared, "src/util.ts"))}, ${JSON.stringify(join(shared, "src/Util.ts"))});
  }
});
`);

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), recased);
  assert.match(result.stdout, /^landed   src\/app\.ts$/m);
  assert.match(result.stderr, /shared entry changed during incorporation of src\/util\.ts/);
  assert.match(result.stderr, /landed 1, did not land 1: src\/util\.ts/);
  assert.deepStrictEqual(readdirSync(join(shared, "src")).sort(), ["Util.ts", "app.ts"]);
  assert.strictEqual(readFileSync(join(shared, "src/Util.ts"), "utf8"), "export const util = 1;\n");
  assert.ok(!existsSync(receipt));
});

for (const kind of ["file", "symlink"] as const) {
  test(`apply refuses a modified ${kind} renamed to another case between its baseline recheck and its move`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    const [name, variant] = kind === "file" ? ["util.ts", "Util.ts"] : ["link", "Link"];
    if (kind === "symlink") {
      for (const root of [shared, worktree]) symlinkSync("app.ts", join(root, "src/link"));
    }
    const manifest = await baseline(dir, shared);
    if (kind === "file") write(join(worktree, "src/util.ts"), "worker util\n");
    else {
      unlinkSync(join(worktree, "src/link"));
      symlinkSync("util.ts", join(worktree, "src/link"));
    }
    const recased = withFilesystemHook(dir, `
const { mkdtempSync, renameSync } = fs;
let recased = false;
fs.mkdtempSync = (prefix, ...args) => {
  const made = mkdtempSync(prefix, ...args);
  if (!recased) {
    recased = true;
    renameSync(${JSON.stringify(join(shared, "src", name))}, ${JSON.stringify(join(shared, "src", variant))});
  }
  return made;
};
`);

    const receipt = path("receipt.json");
    const result = await run(1, applyArgs(worktree, manifest, shared, receipt), recased);
    assert.match(result.stderr, new RegExp(`shared entry changed during incorporation of src/${name.replace(".", "\\.")}`));
    assert.match(result.stderr, new RegExp(`did not land 1: src/${name.replace(".", "\\.")}`));
    const expected = kind === "file" ? ["Util.ts", "app.ts"] : ["Link", "app.ts", "util.ts"];
    assert.deepStrictEqual(readdirSync(join(shared, "src")).sort(), expected);
    if (kind === "file") assert.strictEqual(readFileSync(join(shared, "src/Util.ts"), "utf8"), "export const util = 1;\n");
    else assert.strictEqual(readlinkSync(join(shared, "src/Link")), "app.ts");
    assert.ok(!existsSync(receipt));
    assert.ok(!existsSync(receipt + ".pending"));
  });
}

test("apply refuses a modified file whose parent is renamed to another case during incorporation", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  for (const root of [shared, worktree]) write(join(root, "src/dir/item"), "original\n");
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/app.ts"), "worker app\n");
  write(join(worktree, "src/dir/item"), "worker item\n");
  const recased = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(join(shared, "src/app.ts"))}) {
    fs.renameSync(${JSON.stringify(join(shared, "src/dir"))}, ${JSON.stringify(join(shared, "src/Dir"))});
  }
});
`);

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), recased);
  assert.match(result.stdout, /^landed   src\/app\.ts$/m);
  assert.match(result.stderr, /shared entry changed during incorporation of src\/dir\/item/);
  assert.match(result.stderr, /landed 1, did not land 1: src\/dir\/item/);
  assert.deepStrictEqual(readdirSync(join(shared, "src")).sort(), ["Dir", "app.ts", "util.ts"]);
  assert.deepStrictEqual(readdirSync(join(shared, "src/Dir")), ["item"]);
  assert.strictEqual(readFileSync(join(shared, "src/Dir/item"), "utf8"), "original\n");
  assert.ok(!existsSync(receipt));
});

test("apply preserves a concurrent file created between clearing and copying a modified path", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/util.ts"), "worker edit\n");
  const targetFull = join(shared, "src/util.ts");
  const race = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(targetFull)}) fs.writeFileSync(file, "concurrent save\\n");
});
`);

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
  assert.match(result.stderr, /incorporation did not verify \(.*EEXIST.*\), no receipt written; landed 0, did not land 1: src\/util\.ts/);
  assert.strictEqual(readFileSync(targetFull, "utf8"), "concurrent save\n");
  assert.ok(!existsSync(receipt));
});

for (const kind of ["modified", "deleted"] as const) {
  for (const moment of ["before", "after"] as const) {
    test(`apply preserves a concurrent save landing ${moment} the removal of a ${kind} path`, async () => {
      const { dir, path } = newCase();
      const { shared, worktree } = seededPair(dir);
      const manifest = await baseline(dir, shared);
      if (kind === "modified") write(join(worktree, "src/util.ts"), "worker edit\n");
      else unlinkSync(join(worktree, "src/util.ts"));
      const targetFull = join(shared, "src/util.ts");
      const race = withFilesystemHook(dir, `
const target = ${JSON.stringify(targetFull)};
const { renameSync, writeFileSync } = fs;
const save = () => {
  writeFileSync(target + ".save", "concurrent save\\n");
  renameSync(target + ".save", target);
};
let raced = false;
for (const name of ["renameSync", "rmSync", "unlinkSync"]) {
  const remove = fs[name];
  fs[name] = (file, ...args) => {
    if (file !== target || raced) return remove(file, ...args);
    raced = true;
    if (${JSON.stringify(moment)} === "before") save();
    const result = remove(file, ...args);
    if (${JSON.stringify(moment)} === "after") save();
    return result;
  };
}
`);

      const receipt = path("receipt.json");
      const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
      assert.match(result.stderr, /incorporation did not verify.*no receipt written; landed 0, did not land 1: src\/util\.ts/);
      if (moment === "before") assert.match(result.stderr, /shared entry changed during incorporation of src\/util\.ts/);
      else if (kind === "modified") assert.match(result.stderr, /EEXIST/);
      assert.strictEqual(readFileSync(targetFull, "utf8"), "concurrent save\n");
      assert.deepStrictEqual(readdirSync(join(shared, "src")).sort(), ["app.ts", "util.ts"]);
      assert.ok(!existsSync(receipt));
      assert.ok(!existsSync(receipt + ".pending"));
    });
  }
}

for (const kind of ["modified", "deleted"] as const) {
  for (const moment of ["before", "after"] as const) {
    test(`apply preserves a concurrent dangling link landing ${moment} the move of a ${kind} symlink`, async () => {
      const { dir, path } = newCase();
      const { shared, worktree } = seededPair(dir);
      for (const root of [shared, worktree]) symlinkSync("app.ts", join(root, "src/link"));
      const manifest = await baseline(dir, shared);
      unlinkSync(join(worktree, "src/link"));
      if (kind === "modified") symlinkSync("util.ts", join(worktree, "src/link"));
      const targetFull = join(shared, "src/link");
      const race = withFilesystemHook(dir, `
const target = ${JSON.stringify(targetFull)};
const { renameSync, symlinkSync, unlinkSync } = fs;
let raced = false;
fs.renameSync = (file, ...args) => {
  if (file !== target || raced) return renameSync(file, ...args);
  raced = true;
  if (${JSON.stringify(moment)} === "before") {
    unlinkSync(target);
    symlinkSync("missing-target", target);
  }
  renameSync(file, ...args);
  if (${JSON.stringify(moment)} === "after") symlinkSync("missing-target", target);
};
`);

      const receipt = path("receipt.json");
      const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
      assert.match(result.stderr, /incorporation did not verify.*no receipt written; landed 0, did not land 1: src\/link$/m);
      if (moment === "before") assert.match(result.stderr, /shared entry changed during incorporation of src\/link/);
      else if (kind === "modified") assert.match(result.stderr, /EEXIST/);
      assert.doesNotMatch(result.stderr, /preserved at/);
      assert.ok(lstatSync(targetFull).isSymbolicLink());
      assert.strictEqual(readlinkSync(targetFull), "missing-target");
      assert.deepStrictEqual(readdirSync(join(shared, "src")).sort(), ["app.ts", "link", "util.ts"]);
      assert.ok(!existsSync(receipt));
      assert.ok(!existsSync(receipt + ".pending"));
    });
  }
}

for (const moment of ["before", "after"] as const) {
  test(`apply keeps a shared link outside UTF-8 landing ${moment} the move and still reports what landed`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    const link = join(shared, "src/link");
    for (const root of [shared, worktree]) symlinkSync("app.ts", join(root, "src/link"));
    const manifest = await baseline(dir, shared);
    unlinkSync(join(worktree, "src/link"));
    symlinkSync("util.ts", join(worktree, "src/link"));
    const race = withRenameHook(dir, `
const land = () => {
  fs.rmSync(src + "/link", { force: true });
  fs.symlinkSync(Buffer.from([0xff]), src + "/link");
};
fs.renameSync = (file, target) => {
  if (file !== src + "/link") return renameSync(file, target);
  if (${JSON.stringify(moment)} === "before") land();
  renameSync(file, target);
  if (${JSON.stringify(moment)} === "after") land();
};
`);

    const receipt = path("receipt.json");
    const refused = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
    assert.match(refused.stderr, /no receipt written; landed 0, did not land 1: src\/link$/m);
    const kept = moment === "after" ? link : join(shared, JSON.parse(readFileSync(receipt + ".pending", "utf8")).held);
    assert.strictEqual(refused.stderr.includes(`preserved at ${kept}`), moment === "before");
    assert.strictEqual(readlinkSync(kept, "hex"), "ff");
    assert.ok(!existsSync(receipt));
  });
}

test("apply displaces nested files and symlinks without leaving holding directories or a pending record", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  for (const root of [shared, worktree]) {
    write(join(root, "src/nested/deep/file.txt"), "original\n");
    write(join(root, "src/name.txt"), "name\n");
    symlinkSync("app.ts", join(root, "src/link"));
    symlinkSync("util.ts", join(root, "src/nested/gone-link"));
  }
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/nested/deep/file.txt"), "worker edit\n");
  unlinkSync(join(worktree, "src/link"));
  symlinkSync("util.ts", join(worktree, "src/link"));
  unlinkSync(join(worktree, "src/nested/gone-link"));
  write(join(worktree, "src/added.ts"), "worker added\n");
  renameSync(join(worktree, "src/name.txt"), join(worktree, "src/Name.txt"));
  const receipt = path("receipt.json");

  const result = await run(0, applyArgs(worktree, manifest, shared, receipt));
  assert.match(result.stdout, /^applied 6 · verified$/m);
  assert.ok(!existsSync(receipt + ".pending"));
  const listing = readdirSync(shared, { recursive: true }).map(String);
  assert.deepStrictEqual(listing.filter((entry) => basename(entry).startsWith(".worktree-merge-")), []);
  assert.strictEqual(readFileSync(join(shared, "src/nested/deep/file.txt"), "utf8"), "worker edit\n");
  assert.strictEqual(readlinkSync(join(shared, "src/link")), "util.ts");
  assert.ok(!readdirSync(join(shared, "src/nested")).includes("gone-link"));
  assert.strictEqual(readFileSync(join(shared, "src/added.ts"), "utf8"), "worker added\n");
  const names = readdirSync(join(shared, "src"));
  assert.ok(names.includes("Name.txt") && !names.includes("name.txt"));
  assert.strictEqual(JSON.parse(readFileSync(receipt, "utf8")).verified, true);
  await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.ok(!existsSync(worktree));
});

test("apply preserves a concurrent file replacing a planned directory replacement", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const child = join(shared, "src/demo/child.txt");
  write(child, "original\n");
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/demo"), "worker replacement\n");
  const targetDir = join(shared, "src/demo");
  const race = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(child)}) {
    fs.rmdirSync(${JSON.stringify(targetDir)});
    fs.writeFileSync(${JSON.stringify(targetDir)}, "concurrent file\\n");
  }
});
`);

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
  assert.match(result.stderr, /incorporation did not verify \(.*EEXIST.*\), no receipt written; landed 1, did not land 1: src\/demo/);
  assert.strictEqual(readFileSync(targetDir, "utf8"), "concurrent file\n");
  assert.ok(!existsSync(receipt));
});

for (const kind of ["modified", "deleted"] as const) {
  test(`apply preserves a concurrent chmod during incorporation to a ${kind} path`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    const targetFull = join(shared, "src/util.ts");
    chmodSync(targetFull, 0o644);
    chmodSync(join(worktree, "src/util.ts"), 0o644);
    const manifest = await baseline(dir, shared);
    unlinkSync(join(worktree, "src/app.ts"));
    if (kind === "modified") write(join(worktree, "src/util.ts"), "worker edit\n");
    else unlinkSync(join(worktree, "src/util.ts"));
    const race = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(join(shared, "src/app.ts"))}) fs.chmodSync(${JSON.stringify(targetFull)}, 0o755);
});
`);

    const receipt = path("receipt.json");
    const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
    assert.match(result.stdout, /^landed   src\/app\.ts$/m);
    assert.match(
      result.stderr,
      /incorporation did not verify \(shared entry changed during incorporation of src\/util\.ts\), no receipt written; landed 1, did not land 1: src\/util\.ts/,
    );
    assert.strictEqual(lstatSync(targetFull).mode & 0o7777, 0o755);
    assert.strictEqual(readFileSync(targetFull, "utf8"), "export const util = 1;\n");
    assert.ok(!existsSync(receipt));
  });
}

test("apply preserves a concurrent save during incorporation to a mode-only modified path", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const targetFull = join(shared, "src/util.ts");
  chmodSync(targetFull, 0o644);
  chmodSync(join(worktree, "src/util.ts"), 0o644);
  const manifest = await baseline(dir, shared);
  unlinkSync(join(worktree, "src/app.ts"));
  chmodSync(join(worktree, "src/util.ts"), 0o755);
  const race = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(join(shared, "src/app.ts"))}) fs.writeFileSync(${JSON.stringify(targetFull)}, "concurrent edit\\n");
});
`);

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
  assert.match(result.stdout, /^landed   src\/app\.ts$/m);
  assert.match(
    result.stderr,
    /incorporation did not verify \(shared entry changed during incorporation of src\/util\.ts\), no receipt written; landed 1, did not land 1: src\/util\.ts/,
  );
  assert.strictEqual(readFileSync(targetFull, "utf8"), "concurrent edit\n");
  assert.strictEqual(lstatSync(targetFull).mode & 0o7777, 0o644);
  assert.ok(!existsSync(receipt));
});

for (const kind of ["modified", "deleted"] as const) {
  for (const replacement of ["repointed symlink", "regular file"] as const) {
    test(`apply preserves a concurrent ${replacement} during incorporation to a ${kind} symlink`, async () => {
      const { dir, path } = newCase();
      const { shared, worktree } = seededPair(dir);
      for (const root of [shared, worktree]) symlinkSync("app.ts", join(root, "src/link"));
      const manifest = await baseline(dir, shared);
      unlinkSync(join(worktree, "src/app.ts"));
      unlinkSync(join(worktree, "src/link"));
      if (kind === "modified") symlinkSync("util.ts", join(worktree, "src/link"));
      const targetFull = join(shared, "src/link");
      const raceBody = replacement === "repointed symlink"
        ? `fs.unlinkSync(${JSON.stringify(targetFull)}); fs.symlinkSync("../docs/readme.md", ${JSON.stringify(targetFull)});`
        : `fs.unlinkSync(${JSON.stringify(targetFull)}); fs.writeFileSync(${JSON.stringify(targetFull)}, "concurrent file\\n");`;
      const race = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(join(shared, "src/app.ts"))}) { ${raceBody} }
});
`);

      const receipt = path("receipt.json");
      const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
      assert.match(result.stdout, /^landed   src\/app\.ts$/m);
      assert.match(
        result.stderr,
        /incorporation did not verify \(shared entry changed during incorporation of src\/link\), no receipt written; landed 1, did not land 1: src\/link/,
      );
      if (replacement === "repointed symlink") {
        assert.ok(lstatSync(targetFull).isSymbolicLink());
        assert.strictEqual(readlinkSync(targetFull), "../docs/readme.md");
      } else {
        assert.ok(lstatSync(targetFull).isFile());
        assert.strictEqual(readFileSync(targetFull, "utf8"), "concurrent file\n");
      }
      assert.ok(!existsSync(receipt));
    });
  }
}

for (const kind of ["modified", "deleted"] as const) {
  for (const replacement of ["symlink", "directory"] as const) {
    test(`apply preserves a concurrent ${replacement} replacing a ${kind} file during incorporation`, async () => {
      const { dir, path } = newCase();
      const { shared, worktree } = seededPair(dir);
      const manifest = await baseline(dir, shared);
      unlinkSync(join(worktree, "src/app.ts"));
      if (kind === "modified") write(join(worktree, "src/util.ts"), "worker edit\n");
      else unlinkSync(join(worktree, "src/util.ts"));
      const targetFull = join(shared, "src/util.ts");
      const raceBody = replacement === "symlink"
        ? `fs.unlinkSync(${JSON.stringify(targetFull)}); fs.symlinkSync("app.ts", ${JSON.stringify(targetFull)});`
        : `fs.unlinkSync(${JSON.stringify(targetFull)}); fs.mkdirSync(${JSON.stringify(targetFull)}); fs.writeFileSync(${JSON.stringify(join(targetFull, "keep.txt"))}, "keep\\n");`;
      const race = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(join(shared, "src/app.ts"))}) { ${raceBody} }
});
`);

      const receipt = path("receipt.json");
      const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
      assert.match(result.stdout, /^landed   src\/app\.ts$/m);
      assert.match(
        result.stderr,
        /incorporation did not verify \(shared entry changed during incorporation of src\/util\.ts\), no receipt written/,
      );
      if (!(kind === "deleted" && replacement === "directory")) {
        assert.match(result.stderr, /landed 1, did not land 1: src\/util\.ts/);
      }
      if (replacement === "symlink") {
        assert.ok(lstatSync(targetFull).isSymbolicLink());
        assert.strictEqual(readlinkSync(targetFull), "app.ts");
      } else {
        assert.ok(lstatSync(targetFull).isDirectory());
        assert.strictEqual(readFileSync(join(targetFull, "keep.txt"), "utf8"), "keep\n");
      }
      assert.ok(!existsSync(receipt));
    });
  }
}

for (const kind of ["modified", "deleted"] as const) {
  test(`apply detects a concurrent deletion during incorporation to a ${kind} path`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    const manifest = await baseline(dir, shared);
    unlinkSync(join(worktree, "src/app.ts"));
    if (kind === "modified") write(join(worktree, "src/util.ts"), "worker edit\n");
    else unlinkSync(join(worktree, "src/util.ts"));
    const targetFull = join(shared, "src/util.ts");
    const race = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(join(shared, "src/app.ts"))}) fs.unlinkSync(${JSON.stringify(targetFull)});
});
`);

    const receipt = path("receipt.json");
    const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
    assert.match(result.stdout, /^landed   src\/app\.ts$/m);
    assert.match(
      result.stderr,
      /incorporation did not verify \(shared entry changed during incorporation of src\/util\.ts\), no receipt written/,
    );
    if (kind === "modified") {
      assert.match(result.stderr, /landed 1, did not land 1: src\/util\.ts/);
    }
    assert.ok(!existsSync(targetFull));
    assert.ok(!existsSync(receipt));
  });
}

for (const planned of ["file", "symlink"] as const) {
  for (const concurrent of ["live symlink", "dangling symlink", "directory"] as const) {
    test(`apply preserves a concurrent ${concurrent} during incorporation to an added ${planned}`, async () => {
      const { dir, path } = newCase();
      const { shared, worktree } = seededPair(dir);
      const manifest = await baseline(dir, shared);
      unlinkSync(join(worktree, "src/app.ts"));
      if (planned === "file") write(join(worktree, "src/added"), "worker added\n");
      else symlinkSync("app.ts", join(worktree, "src/added"));
      const outsideLive = path("outside/target.txt");
      const outsideMissing = path("outside/missing.txt");
      write(outsideLive, "outside\n");
      const targetFull = join(shared, "src/added");
      const raceBody = concurrent === "live symlink"
        ? `fs.symlinkSync(${JSON.stringify(outsideLive)}, ${JSON.stringify(targetFull)});`
        : concurrent === "dangling symlink"
          ? `fs.symlinkSync(${JSON.stringify(outsideMissing)}, ${JSON.stringify(targetFull)});`
          : `fs.mkdirSync(${JSON.stringify(targetFull)}); fs.writeFileSync(${JSON.stringify(join(targetFull, "keep.txt"))}, "keep\\n");`;
      const race = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(join(shared, "src/app.ts"))}) { ${raceBody} }
});
`);

      const receipt = path("receipt.json");
      const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
      assert.match(result.stdout, /^landed   src\/app\.ts$/m);
      assert.match(result.stderr, /incorporation did not verify.*no receipt written; landed 1, did not land 1: src\/added/);
      if (concurrent === "live symlink") {
        assert.ok(lstatSync(targetFull).isSymbolicLink());
        assert.strictEqual(readlinkSync(targetFull), outsideLive);
        assert.strictEqual(readFileSync(outsideLive, "utf8"), "outside\n");
      } else if (concurrent === "dangling symlink") {
        assert.ok(lstatSync(targetFull).isSymbolicLink());
        assert.strictEqual(readlinkSync(targetFull), outsideMissing);
        assert.ok(!existsSync(outsideMissing));
      } else {
        assert.ok(lstatSync(targetFull).isDirectory());
        assert.strictEqual(readFileSync(join(targetFull, "keep.txt"), "utf8"), "keep\n");
      }
      assert.ok(!existsSync(receipt));
    });
  }
}

test("apply skips emptied-directory cleanup and reports unapplied paths after a concurrent save", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  for (const root of [shared, worktree]) write(join(root, "src/old/a.ts"), "old\n");
  const manifest = await baseline(dir, shared);
  unlinkSync(join(worktree, "src/old/a.ts"));
  write(join(worktree, "src/util.ts"), "worker edit\n");
  write(join(worktree, "src/z.ts"), "worker added\n");
  const targetFull = join(shared, "src/util.ts");
  const race = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(join(shared, "src/old/a.ts"))}) fs.writeFileSync(${JSON.stringify(targetFull)}, "concurrent save\\n");
});
`);

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
  assert.match(result.stdout, /^landed   src\/old\/a\.ts$/m);
  assert.match(
    result.stderr,
    /incorporation did not verify \(shared entry changed during incorporation of src\/util\.ts\), no receipt written; landed 1, did not land 2: src\/util\.ts, src\/z\.ts/,
  );
  assert.ok(lstatSync(join(shared, "src/old")).isDirectory());
  assert.strictEqual(readFileSync(targetFull, "utf8"), "concurrent save\n");
  assert.ok(!existsSync(join(shared, "src/z.ts")));
  assert.ok(!existsSync(receipt));
});

test("apply preserves a concurrent save to a file slated for file-to-directory replacement", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  for (const root of [shared, worktree]) write(join(root, "src/zoo"), "original\n");
  const manifest = await baseline(dir, shared);
  unlinkSync(join(worktree, "src/app.ts"));
  unlinkSync(join(worktree, "src/zoo"));
  write(join(worktree, "src/zoo/child.txt"), "worker child\n");
  const targetFull = join(shared, "src/zoo");
  const race = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(join(shared, "src/app.ts"))}) fs.writeFileSync(${JSON.stringify(targetFull)}, "concurrent zoo\\n");
});
`);

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
  assert.match(result.stdout, /^landed   src\/app\.ts$/m);
  assert.match(
    result.stderr,
    /incorporation did not verify \(shared entry changed during incorporation of src\/zoo\), no receipt written; landed 1, did not land 2: src\/zoo, src\/zoo\/child\.txt/,
  );
  assert.ok(lstatSync(targetFull).isFile());
  assert.strictEqual(readFileSync(targetFull, "utf8"), "concurrent zoo\n");
  assert.ok(!existsSync(receipt));
});

test("apply preserves a concurrent save to a child inside a planned directory-to-file replacement", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  for (const root of [shared, worktree]) write(join(root, "src/demo/child.txt"), "original\n");
  const manifest = await baseline(dir, shared);
  unlinkSync(join(worktree, "src/app.ts"));
  rmSync(join(worktree, "src/demo"), { recursive: true });
  write(join(worktree, "src/demo"), "worker file\n");
  const childFull = join(shared, "src/demo/child.txt");
  const race = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(join(shared, "src/app.ts"))}) fs.writeFileSync(${JSON.stringify(childFull)}, "concurrent child\\n");
});
`);

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
  assert.match(result.stdout, /^landed   src\/app\.ts$/m);
  assert.match(
    result.stderr,
    /incorporation did not verify \(shared entry changed during incorporation of src\/demo\/child\.txt\), no receipt written; landed 1, did not land 2: src\/demo, src\/demo\/child\.txt/,
  );
  assert.ok(lstatSync(join(shared, "src/demo")).isDirectory());
  assert.strictEqual(readFileSync(childFull, "utf8"), "concurrent child\n");
  assert.ok(!existsSync(receipt));
});

test("apply ignores a concurrent save to a declared --shared path during incorporation", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  for (const root of [shared, worktree]) write(join(root, "src/shared.ts"), "original\n");
  const manifest = await baseline(dir, shared);
  unlinkSync(join(worktree, "src/app.ts"));
  write(join(worktree, "src/util.ts"), "worker edit\n");
  write(join(worktree, "src/shared.ts"), "worker shared\n");
  const sharedFull = join(shared, "src/shared.ts");
  const race = withFilesystemHook(dir, `
afterDisplacing((file) => {
  if (file === ${JSON.stringify(join(shared, "src/app.ts"))}) fs.writeFileSync(${JSON.stringify(sharedFull)}, "concurrent shared\\n");
});
`);

  const receipt = path("receipt.json");
  const result = await run(0, applyArgs(worktree, manifest, shared, receipt, "--shared", "src/shared.ts"), race);
  assert.match(result.stdout, /^shared   src\/shared\.ts$/m);
  assert.match(result.stdout, /^applied 2 · verified$/m);
  assert.strictEqual(readFileSync(sharedFull, "utf8"), "concurrent shared\n");
  assert.strictEqual(readFileSync(join(shared, "src/util.ts"), "utf8"), "worker edit\n");
  assert.ok(!existsSync(join(shared, "src/app.ts")));
  const parsed = JSON.parse(readFileSync(receipt, "utf8"));
  assert.strictEqual(parsed.verified, true);
  assert.deepStrictEqual(parsed.applied, [
    { op: "deleted", path: "src/app.ts" },
    { op: "modified", path: "src/util.ts" },
  ]);
});

function withParentSwap(dir: string, hook: string): NodeJS.ProcessEnv {
  return withFilesystemHook(dir, `
const src = ${JSON.stringify(join(dir, "shared/src"))};
function redirect() {
  fs.renameSync(src, ${JSON.stringify(join(dir, "moved"))});
  fs.symlinkSync(${JSON.stringify(join(dir, "outside"))}, src);
}
${hook}
`);
}

for (const operation of ["deleting a file", "creating a directory"]) {
  test(`apply stops before ${operation} through a parent redirected after a deletion`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    const manifest = await baseline(dir, shared);
    write(path("outside/util.ts"), "preserve\n");
    unlinkSync(join(worktree, "src/app.ts"));
    if (operation === "deleting a file") unlinkSync(join(worktree, "src/util.ts"));
    else write(join(worktree, "src/new/item"), "new\n");
    const swap = withParentSwap(dir, `
afterDisplacing((file) => {
  if (file === src + "/app.ts") redirect();
});
`);

    const receipt = path("receipt.json");
    await run(1, applyArgs(worktree, manifest, shared, receipt), swap);
    assert.strictEqual(readlinkSync(join(shared, "src")), path("outside"));
    assert.strictEqual(readFileSync(path("outside/util.ts"), "utf8"), "preserve\n");
    assert.deepStrictEqual(readdirSync(path("outside")), ["util.ts"]);
    assert.ok(!existsSync(receipt));
  });
}

test("apply leaves outside permissions intact when the parent changes after creating the file", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  chmodSync(join(worktree, "src/app.ts"), 0o755);
  write(path("outside/app.ts"), "preserve\n");
  chmodSync(path("outside/app.ts"), 0o600);
  const swap = withParentSwap(dir, `
const { openSync } = fs;
fs.openSync = (file, ...args) => {
  const fd = openSync(file, ...args);
  if (file === src + "/app.ts") redirect();
  return fd;
};
`);

  const receipt = path("receipt.json");
  await run(1, applyArgs(worktree, manifest, shared, receipt), swap);
  assert.strictEqual(readlinkSync(join(shared, "src")), path("outside"));
  assert.strictEqual(lstatSync(path("outside/app.ts")).mode & 0o777, 0o600);
  assert.strictEqual(readFileSync(path("outside/app.ts"), "utf8"), "preserve\n");
  assert.ok(!existsSync(receipt));
});

test("apply sets a created file's mode without following a symlink swapped into its place", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const target = join(shared, "src/new.ts");
  const outside = path("outside.txt");
  write(join(worktree, "src/new.ts"), "new\n");
  chmodSync(join(worktree, "src/new.ts"), 0o755);
  write(outside, "preserve\n");
  chmodSync(outside, 0o600);
  const race = withFilesystemHook(dir, `
const target = ${JSON.stringify(target)};
const { chmodSync, fchmodSync, symlinkSync, unlinkSync } = fs;
const swap = () => {
  unlinkSync(target);
  symlinkSync(${JSON.stringify(outside)}, target);
};
fs.chmodSync = (file, mode) => {
  if (file === target) swap();
  chmodSync(file, mode);
};
fs.fchmodSync = (fd, mode) => {
  swap();
  fchmodSync(fd, mode);
};
`);

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), race);
  assert.match(result.stderr, /landed 0, did not land 1: src\/new\.ts/);
  assert.strictEqual(readlinkSync(target), outside);
  assert.strictEqual(lstatSync(outside).mode & 0o7777, 0o600);
  assert.strictEqual(readFileSync(outside, "utf8"), "preserve\n");
  assert.ok(!existsSync(receipt));
});

test("apply preserves an outside empty directory when its parent changes after the cleanup listing", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  write(join(shared, "src/old/item"), "deleted\n");
  const manifest = await baseline(dir, shared);
  mkdirSync(path("outside/old"), { recursive: true });
  const swap = withParentSwap(dir, `
const { readdirSync } = fs;
fs.readdirSync = (dir, ...args) => {
  const names = readdirSync(dir, ...args);
  if (dir === src + "/old" && names.length === 0) redirect();
  return names;
};
`);

  const receipt = path("receipt.json");
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt), swap);
  assert.match(result.stderr, /cleanup refused at src\/old \(unsafe parent\), no receipt written; landed 1$/m);
  assert.doesNotMatch(result.stderr, /did not verify|did not land/);
  assert.match(result.stdout, /^landed   src\/old\/item$/m);
  assert.strictEqual(readlinkSync(join(shared, "src")), path("outside"));
  assert.ok(lstatSync(path("outside/old")).isDirectory());
  assert.ok(!existsSync(receipt));
});

test("cleanup after a case-changed directory replacement leaves a symlink target intact", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  write(join(shared, "src/demo/deep/child.txt"), "original\n");
  const manifest = await baseline(dir, shared);
  mkdirSync(path("target/deep"), { recursive: true });
  symlinkSync(path("target"), join(worktree, "src/Demo"));

  await run(0, applyArgs(worktree, manifest, shared, path("receipt.json")));
  assert.strictEqual(readlinkSync(join(shared, "src/Demo")), path("target"));
  assert.ok(existsSync(path("target/deep")));
});

test("apply reports verified landed paths when the receipt cannot be written", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  write(join(worktree, "src/added.ts"), "added\n");
  write(join(worktree, "src/util.ts"), "handed off\n");
  const env = withFilesystemHook(dir, `
const { openSync } = fs;
fs.openSync = (file, ...args) => {
  if (file === ${JSON.stringify(receipt)}) {
    throw Object.assign(new Error("EACCES: permission denied, open receipt"), { code: "EACCES" });
  }
  return openSync(file, ...args);
};
`);

  const result = await run(1, applyArgs(worktree, manifest, shared, receipt, "--shared", "src/util.ts"), env);
  assert.match(result.stderr, /incorporation verified, receipt not written: EACCES: permission denied, open receipt/);
  assert.match(result.stdout, /^added    src\/added\.ts$/m);
  assert.match(result.stdout, /^delta 2 · escapes 0$/m);
  assert.match(result.stdout, /^shared   src\/util\.ts$/m);
  assert.match(result.stdout, /^landed   src\/added\.ts$/m);
  assert.doesNotMatch(result.stdout, /^(landed   src\/util\.ts|receipt )/m);
  assert.strictEqual(readFileSync(join(shared, "src/added.ts"), "utf8"), "added\n");
  assert.ok(!existsSync(receipt));
});

for (const [operation, syscall] of [["writeFileSync", "write"], ["fsyncSync", "fsync"]] as const) {
  test(`apply removes the receipt it created when ${operation} fails part-way`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    const manifest = await baseline(dir, shared);
    const receipt = path("receipt.json");
    write(join(worktree, "src/added.ts"), "added\n");
    const env = withFilesystemHook(dir, `
const receipt = ${JSON.stringify(receipt)};
let receiptFd;
const { openSync, closeSync, writeFileSync, ${operation}: original } = fs;
fs.openSync = (file, ...args) => {
  const fd = openSync(file, ...args);
  if (file === receipt) receiptFd = fd;
  return fd;
};
fs.closeSync = (fd) => {
  if (fd === receiptFd) receiptFd = undefined;
  return closeSync(fd);
};
fs.${operation} = (target, ...args) => {
  if (target === receiptFd) {
    writeFileSync(target, "{\\n  \\"version\\"");
    throw Object.assign(new Error("ENOSPC: no space left on device, ${syscall}"), { code: "ENOSPC" });
  }
  return original(target, ...args);
};
`);

    const result = await run(1, applyArgs(worktree, manifest, shared, receipt), env);
    assert.match(result.stderr, new RegExp(`incorporation verified, receipt not written: ENOSPC: no space left on device, ${syscall}`));
    assert.match(result.stdout, /^added    src\/added\.ts$/m);
    assert.match(result.stdout, /^landed   src\/added\.ts$/m);
    assert.doesNotMatch(result.stdout, /^receipt /m);
    assert.ok(!existsSync(receipt));
    assert.ok(!existsSync(receipt + ".pending"));
    assert.strictEqual(readFileSync(join(shared, "src/added.ts"), "utf8"), "added\n");
  });
}

test("apply reports the landed/missed split and writes no receipt when a copy fails part-way", { skip: process.getuid?.() === 0 && "root ignores directory modes" }, async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  write(join(worktree, "src", "app.ts"), "landed\n");
  write(join(worktree, "src", "locked", "new.ts"), "never lands\n");
  mkdirSync(join(shared, "src", "locked"));
  chmodSync(join(shared, "src", "locked"), 0o555);
  try {
    const result = await run(1, ["apply", worktree, "--baseline", manifest, "--into", shared, "--surface", "src", "--receipt", receipt]);
    assert.match(result.stdout, /^landed   src\/app\.ts$/m);
    assert.match(result.stderr, /incorporation did not verify \(.*EACCES.*\)/);
    assert.match(result.stderr, /did not land 1: src\/locked\/new\.ts/);
    assert.ok(!existsSync(receipt), "no receipt for work that only partly landed");
    assert.strictEqual(readFileSync(join(shared, "src", "app.ts"), "utf8"), "landed\n", "what landed stays reported as landed");
  } finally {
    chmodSync(join(shared, "src", "locked"), 0o755);
  }
});

test("apply writes no landed list when nothing landed at all", { skip: process.getuid?.() === 0 && "root ignores directory modes" }, async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  write(join(worktree, "src", "locked", "new.ts"), "never lands\n");
  mkdirSync(join(shared, "src", "locked"));
  chmodSync(join(shared, "src", "locked"), 0o555);
  try {
    const result = await run(1, ["apply", worktree, "--baseline", manifest, "--into", shared, "--surface", "src", "--receipt", receipt]);
    assert.match(result.stdout, /^added\s+src\/locked\/new\.ts\ndelta 1 · escapes 0\n$/);
    assert.match(result.stderr, /landed 0, did not land 1/);
  } finally {
    chmodSync(join(shared, "src", "locked"), 0o755);
  }
});

test("apply names the split uncomputable when the post-copy verification cannot walk", async () => {
  const { dir, path } = newCase();
  const shared = path("shared");
  write(join(shared, ".gitignore"), "dist\n");
  write(join(shared, "src", "app.ts"), "export const app = 1;\n");
  await git(shared, "init", "-q");
  await git(shared, "add", "-A");
  await commit(shared, "-qm", "seed");

  const worktree = path("worktree");
  await git(shared, "worktree", "add", "-q", worktree, "HEAD");
  write(join(worktree, "src", "app.ts"), "changed\n");

  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");

  const shim = join(dir, "bin");
  const spent = join(dir, "first-call-spent");
  write(
    join(shim, "git"),
    `#!/bin/sh\nif [ -e "${spent}" ]; then\n` +
      '  echo "fatal: detected dubious ownership in repository" >&2\n  exit 128\nfi\n' +
      `: > "${spent}"\nPATH="${process.env.PATH ?? ""}"\nexport PATH\nexec git "$@"\n`,
  );
  chmodSync(join(shim, "git"), 0o755);

  const result = await run(
    1,
    ["apply", worktree, "--baseline", manifest, "--into", shared, "--surface", "src", "--receipt", receipt],
    { ...process.env, PATH: shim },
  );
  assert.match(result.stderr, /cannot verify the incorporation: .*dubious ownership/);
  assert.match(result.stderr, /which paths landed cannot be computed/);
  assert.doesNotMatch(result.stderr, /landed \d/, "a branch that cannot measure reports no count");
  assert.ok(!existsSync(receipt), "no receipt for an incorporation that could not be verified");
  assert.strictEqual(readFileSync(join(shared, "src", "app.ts"), "utf8"), "changed\n", "the copy did land");
});

test("a surface of the root itself covers every path", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src", "app.ts"), "changed\n");
  write(join(worktree, "docs", "readme.md"), "changed\n");

  assert.match((await run(0, ["check", worktree, "--baseline", manifest, "--surface", "."])).stdout, /^delta 2 · escapes 0$/m);
  assert.match((await run(0, ["check", worktree, "--baseline", manifest, "--surface", shared])).stdout, /^delta 2 · escapes 0$/m);
});

function linkedTree() {
  const { dir, path } = newCase();
  mkdirSync(path("beta/deep"), { recursive: true });
  write(path("alpha/src/app.ts"), "alpha\n");
  write(path("beta/src/app.ts"), "beta\n");
  symlinkSync("../beta/deep", path("alpha/alias"));
  return { dir, path, tree: `${path("alpha/alias")}/..` };
}

test("baseline and --into follow a tree symlink before stepping up to its parent", async () => {
  const { dir, path, tree } = linkedTree();
  const manifest = await baseline(dir, tree);
  assert.strictEqual(JSON.parse(readFileSync(manifest, "utf8")).root, path("beta"));

  write(path("worktree/src/app.ts"), "changed\n");
  const receipt = path("receipt.json");
  await run(0, applyArgs(path("worktree"), manifest, tree, receipt));
  assert.strictEqual(readFileSync(path("beta/src/app.ts"), "utf8"), "changed\n");
  assert.strictEqual(readFileSync(path("alpha/src/app.ts"), "utf8"), "alpha\n");
  assert.strictEqual(JSON.parse(readFileSync(receipt, "utf8")).into, path("beta"));
});

test("apply and remove use the physical worktree after stepping up from a tree symlink", async () => {
  const { dir, path, tree: worktree } = linkedTree();
  symlinkSync("../deep", path("beta/src/step"));
  symlinkSync(`${path("beta/src/step")}/../src/app.ts`, path("beta/src/link"));
  write(path("shared/src/app.ts"), "before\n");
  const manifest = await baseline(dir, path("shared"));
  const receipt = path("receipt.json");

  await run(0, applyArgs(worktree, manifest, path("shared"), receipt));
  assert.strictEqual(readFileSync(path("shared/src/app.ts"), "utf8"), "beta\n");
  assert.strictEqual(JSON.parse(readFileSync(receipt, "utf8")).worktree, path("beta"));
  await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.ok(!existsSync(path("beta")));
  assert.ok(existsSync(path("alpha")));
  assert.strictEqual(readFileSync(path("shared/src/link"), "utf8"), "beta\n");
});

for (const spelling of ["symlink followed by ..", "case alias"]) {
  test(`apply redirects absolute links through a ${spelling} before worktree removal`, async (t) => {
    const { dir, path, tree } = linkedTree();
    const worktree = spelling === "case alias" ? path("BETA") : tree;
    if (spelling === "case alias" && !existsSync(worktree)) return t.skip("requires a case-insensitive worktree");
    const target = spelling === "case alias" ? path("beta") : tree;
    symlinkSync(`${target}/src/app.ts`, path("beta/src/link"));
    symlinkSync(`${target}/src/missing/file`, path("beta/src/dangling"));
    mkdirSync(path("shared"));
    const manifest = await baseline(dir, path("shared"));
    const receipt = path("receipt.json");

    await run(0, applyArgs(worktree, manifest, path("shared"), receipt));
    await run(0, ["remove", worktree, "--receipt", receipt]);
    assert.ok(!existsSync(path("beta")));
    assert.strictEqual(readlinkSync(path("shared/src/link")), path("shared/src/app.ts"));
    assert.strictEqual(readFileSync(path("shared/src/link"), "utf8"), "beta\n");
    assert.strictEqual(readlinkSync(path("shared/src/dangling")), path("shared/src/missing/file"));
  });
}

test("relative tree arguments follow a symlink before .. and resolve the remaining path", async () => {
  const { dir, path } = linkedTree();
  const { shared, worktree } = seededPair(path("beta"));
  const decoy = seededPair(path("alpha"));
  const parent = `${relative(process.cwd(), path("alpha/alias"))}/..`;
  const manifest = await baseline(dir, `${parent}/shared`);
  assert.strictEqual(JSON.parse(readFileSync(manifest, "utf8")).root, shared);

  write(join(worktree, "src/new.ts"), "physical\n");
  write(join(decoy.worktree, "src/new.ts"), "lexical\n");
  const receipt = path("receipt.json");
  await run(0, applyArgs(`${parent}/worktree`, manifest, `${parent}/shared`, receipt));
  assert.strictEqual(readFileSync(join(shared, "src/new.ts"), "utf8"), "physical\n");
  assert.ok(!existsSync(join(decoy.shared, "src/new.ts")));
  const recorded = JSON.parse(readFileSync(receipt, "utf8"));
  assert.strictEqual(recorded.worktree, worktree);
  assert.strictEqual(recorded.into, shared);
});

test("baseline and apply refuse a broken link before .. without writing to the lexical destination", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  symlinkSync("missing", path("broken"));
  const tree = `${path("broken")}/../shared`;
  const out = path("invalid.json");
  await run(2, ["baseline", tree, "--out", out]);
  assert.ok(!existsSync(out));

  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/new.ts"), "pending\n");
  const receipt = path("receipt.json");
  await run(2, applyArgs(worktree, manifest, tree, receipt));
  assert.ok(!existsSync(receipt));
  assert.ok(!existsSync(join(shared, "src/new.ts")));
});

test("discard refuses a missing tree component before .. without deleting its parent", async () => {
  const { path } = newCase();
  write(path("alpha/keep"), "keep\n");
  const refused = await run(2, ["discard", `${path("alpha/missing")}/..`]);
  assert.match(refused.stderr, /not a directory/);
  assert.strictEqual(readFileSync(path("alpha/keep"), "utf8"), "keep\n");
});

test("remove matches a receipt through a symlinked spelling of the worktree path", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  write(join(worktree, "src", "app.ts"), "changed\n");
  const alias = path("worktree-alias");
  symlinkSync(worktree, alias);

  await run(0, ["apply", alias, "--baseline", manifest, "--into", shared, "--surface", "src", "--receipt", receipt]);
  await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.ok(!existsSync(worktree), "the worktree is gone");
});

test("apply never deletes through a symlink the worktree put in a directory's place", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const outside = path("outside");
  write(join(outside, "child"), "victim\n");
  write(join(shared, "dir", "child"), "child\n");
  write(join(worktree, "dir", "child"), "child\n");
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  rmSync(join(worktree, "dir"), { recursive: true });
  symlinkSync(outside, join(worktree, "dir"));

  const result = await run(0, ["apply", worktree, "--baseline", manifest, "--into", shared, "--surface", ".", "--receipt", receipt]);
  assert.match(result.stdout, /^applied 2 · verified$/m);
  assert.strictEqual(readFileSync(join(outside, "child"), "utf8"), "victim\n", "nothing outside the tree is touched");
  assert.ok(lstatSync(join(shared, "dir")).isSymbolicLink());
});

test("apply refuses a shared tree that is not the baseline's root or overlaps the worktree", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  const other = path("other");
  write(join(other, "src", "app.ts"), "export const app = 1;\n");

  assert.match(
    (await run(2, ["apply", shared, "--baseline", manifest, "--into", shared, "--surface", "src", "--receipt", receipt])).stderr,
    /must be disjoint trees/,
  );
  assert.match(
    (await run(2, ["apply", worktree, "--baseline", manifest, "--into", other, "--surface", "src", "--receipt", receipt])).stderr,
    /is not the baseline's root/,
  );

  write(join(worktree, "docs", "readme.md"), "escaped\n");
  assert.match(
    (await run(2, ["apply", worktree, "--baseline", manifest, "--into", other, "--surface", "src", "--receipt", receipt])).stderr,
    /is not the baseline's root/,
  );
  assert.ok(!existsSync(receipt));
});

for (const [source, destination] of [["SHARED", "shared"], ["shared/wt", "SHARED"]]) {
  test(`apply refuses overlapping trees through a case alias from ${source} into ${destination}`, async (t) => {
    const { dir, path } = newCase();
    mkdirSync(path("shared"));
    if (!existsSync(path("SHARED"))) return t.skip("requires a case-insensitive destination");
    const manifest = await baseline(dir, path(destination));
    if (source === "shared/wt") write(path("shared/wt/src/app.ts"), "new\n");
    const receipt = path("receipt.json");
    const result = await run(2, applyArgs(path(source), manifest, path(destination), receipt));
    assert.match(result.stderr, /must be disjoint trees/);
    assert.ok(!existsSync(receipt));
    assert.ok(!existsSync(path("shared/src/app.ts")));
  });
}

for (const [source, destination] of [
  ["SHARED", "shared/deep/into"],
  ["alias", "shared"],
  ["shared/deep/wt", "alias"],
  ["alias", "shared/deep/into"],
]) {
  test(`apply refuses overlap from ${source} into ${destination} before changing either tree`, async (t) => {
    const { dir, path } = newCase();
    mkdirSync(path("shared"));
    if (source === "SHARED" && !existsSync(path(source))) return t.skip("requires a case-insensitive destination");
    symlinkSync(path("shared"), path("alias"));
    const original = path(`${destination}/src/app.ts`);
    write(original, "original\n");
    const manifest = await baseline(dir, path(destination));
    const added = path(`${source}/src/new.ts`);
    write(added, "new\n");
    const receipt = path("receipt.json");

    const result = await run(2, applyArgs(path(source), manifest, path(destination), receipt));
    assert.match(result.stderr, /must be disjoint trees/);
    assert.ok(!existsSync(receipt));
    assert.strictEqual(readFileSync(original, "utf8"), "original\n");
    assert.strictEqual(readFileSync(added, "utf8"), "new\n");
    if (destination !== "shared") assert.ok(!existsSync(path(`${destination}/src/new.ts`)));
  });
}

test("apply and remove accept distinct sibling trees with similar names", async () => {
  const { dir, path } = newCase();
  const shared = path("shared");
  mkdirSync(shared);
  const worktree = existsSync(path("SHARED")) ? path("shared-wt") : path("SHARED");
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/app.ts"), "new\n");
  const receipt = path("receipt.json");

  await run(0, applyArgs(worktree, manifest, shared, receipt));
  await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.ok(!existsSync(worktree));
  assert.strictEqual(readFileSync(join(shared, "src/app.ts"), "utf8"), "new\n");
});

function verifiedReceipt(dir: string, worktree: string, into: string): string {
  const receipt = join(dir, "receipt.json");
  writeFileSync(receipt, JSON.stringify({ version: 2, worktree: realpathSync(worktree), into, verified: true, applied: [] }));
  return receipt;
}

for (const [target, destination] of [
  ["shared", "shared"],
  ["shared/wt", "shared"],
  ["shared", "shared/sub"],
  ["SHARED", "shared"],
  ["SHARED/deep/wt", "shared"],
  ["SHARED", "shared/deep/into"],
]) {
  test(`remove refuses overlapping trees for target ${target} and receipt destination ${destination}`, async (t) => {
    const { dir, path } = newCase();
    mkdirSync(path("shared"));
    if (target.startsWith("SHARED") && !existsSync(path("SHARED"))) return t.skip("requires a case-insensitive destination");
    write(path(`${target}/file`), "preserve\n");
    write(path(`${destination}/marker`), "intact\n");
    const receipt = verifiedReceipt(dir, path(target), path(destination));
    const result = await run(1, ["remove", path(target), "--receipt", receipt]);
    assert.match(result.stderr, /must be disjoint trees/);
    assert.strictEqual(readFileSync(path(`${target}/file`), "utf8"), "preserve\n");
    assert.strictEqual(readFileSync(path(`${destination}/marker`), "utf8"), "intact\n");
  });
}

for (const destination of ["outer", "outer/wt", "outer/wt/deep/into"]) {
  test(`remove refuses a verified destination redirected to ${destination} after apply`, async () => {
    const { dir, path } = newCase();
    const worktree = path("outer/wt");
    const shared = path("shared");
    mkdirSync(worktree, { recursive: true });
    mkdirSync(shared);
    const manifest = await baseline(dir, shared);
    const receipt = path("receipt.json");
    await run(0, applyArgs(worktree, manifest, shared, receipt));
    renameSync(shared, path("previous"));
    symlinkSync(path(destination), shared);
    write(path("outer/wt/file"), "preserve\n");
    write(path(`${destination}/marker`), "intact\n");

    const result = await run(1, ["remove", worktree, "--receipt", receipt]);
    assert.match(result.stderr, /must be disjoint trees/);
    assert.strictEqual(readFileSync(path("outer/wt/file"), "utf8"), "preserve\n");
    assert.strictEqual(readFileSync(path("shared/marker"), "utf8"), "intact\n");
  });
}

test("remove preserves a linked worktree when the receipt points inside it through a symlink", async () => {
  const { dir, path } = newCase();
  const repo = path("repo");
  await seededRepo(repo);
  const worktree = path("wt");
  await git(repo, "worktree", "add", "-q", "--detach", worktree, "HEAD");
  symlinkSync(path("wt/src"), path("shared"));
  const receipt = verifiedReceipt(dir, worktree, path("shared"));
  const registered = await git(repo, "worktree", "list", "--porcelain");

  const result = await run(1, ["remove", worktree, "--receipt", receipt]);
  assert.match(result.stderr, /must be disjoint trees/);
  assert.strictEqual(await git(repo, "worktree", "list", "--porcelain"), registered);
  assert.strictEqual(readFileSync(path("shared/app.ts"), "utf8"), "export const app = 1;\n");
});

test("remove still checks applied additions when the entire destination is gone", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  write(path("worktree/src/added.ts"), "preserve\n");
  await run(0, applyArgs(worktree, manifest, shared, receipt));
  rmSync(shared, { recursive: true });

  const result = await run(1, ["remove", worktree, "--receipt", receipt]);
  assert.match(result.stderr, /applied paths are no longer as recorded: src\/added\.ts/);
  assert.strictEqual(readFileSync(path("worktree/src/added.ts"), "utf8"), "preserve\n");
});

test("remove still accepts an empty verified receipt when its destination is gone", async () => {
  const { dir, path } = newCase();
  mkdirSync(path("worktree"));
  const receipt = verifiedReceipt(dir, path("worktree"), path("missing"));
  await run(0, ["remove", path("worktree"), "--receipt", receipt]);
  assert.ok(!existsSync(path("worktree")));
});

test("remove and discard refuse a checkout and never fall back to deleting one", async () => {
  const { dir, path } = newCase();
  const checkout = path("checkout");
  write(join(checkout, "src", "app.ts"), "a\n");
  await git(checkout, "init", "-q");
  mkdirSync(path("shared"));
  const receipt = verifiedReceipt(dir, checkout, path("shared"));

  assert.match((await run(1, ["remove", checkout, "--receipt", receipt])).stderr, /refusing to remove .*: it holds a \.git directory/);
  assert.match((await run(1, ["discard", checkout])).stderr, /refusing to remove .*: it holds a \.git directory/);
  assert.ok(existsSync(join(checkout, "src", "app.ts")), "the checkout is intact");
});

test("remove and discard refuse repository content that carries no worktree pointer", async () => {
  const { dir, path } = newCase();
  const checkout = path("checkout");
  write(join(checkout, "src", "app.ts"), "a\n");
  await git(checkout, "init", "-q");
  const inside = join(checkout, "src");

  assert.match((await run(1, ["discard", inside])).stderr, /sits inside the .* checkout and carries no worktree pointer/);
  mkdirSync(path("shared"));
  const receipt = verifiedReceipt(dir, inside, path("shared"));
  assert.match((await run(1, ["remove", inside, "--receipt", receipt])).stderr, /sits inside the .* checkout/);
  assert.ok(existsSync(join(inside, "app.ts")), "repository content survives both");
});

test("remove and discard refuse when git cannot say whether the path is repository content", async () => {
  const { dir, path } = newCase();
  const checkout = path("checkout");
  write(join(checkout, "src", "app.ts"), "a\n");
  await git(checkout, "init", "-q");
  const inside = join(checkout, "src");

  const shim = join(dir, "bin");
  write(join(shim, "git"), `#!/bin/sh\necho "fatal: detected dubious ownership in repository" >&2\nexit 128\n`);
  chmodSync(join(shim, "git"), 0o755);
  const blinded = { ...process.env, PATH: shim };

  assert.match((await run(2, ["discard", inside], blinded)).stderr, /cannot tell whether .* sits inside a checkout/);
  mkdirSync(path("shared"));
  const receipt = verifiedReceipt(dir, inside, path("shared"));
  assert.match((await run(2, ["remove", inside, "--receipt", receipt], blinded)).stderr, /cannot tell whether .* sits inside a checkout/);
  assert.ok(existsSync(join(inside, "app.ts")), "repository content survives a guard that cannot read");
});

test("apply refuses a path the shared tree changed since the baseline, before writing anything", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  write(join(shared, "src", "app.ts"), "earlier unit\n");
  write(join(worktree, "src", "app.ts"), "this unit\n");
  write(join(worktree, "src", "added.ts"), "new\n");

  const result = await run(1, ["apply", worktree, "--baseline", manifest, "--into", shared, "--surface", "src", "--receipt", receipt]);
  assert.match(result.stderr, /conflict, nothing applied .*: src\/app\.ts/);
  assert.strictEqual(readFileSync(join(shared, "src", "app.ts"), "utf8"), "earlier unit\n");
  assert.ok(!existsSync(join(shared, "src", "added.ts")), "no change lands beside a conflict");
  assert.ok(!existsSync(receipt));
});

for (const blocker of ["shared file", "concurrent file", "concurrent symlink"]) {
  test(`apply refuses a ${blocker} blocking a parent directory before writing anything`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    const parent = join(shared, "src/zoo");
    if (blocker === "shared file") write(parent, "original\n");
    const manifest = await baseline(dir, shared);
    if (blocker === "concurrent file") write(parent, "concurrent\n");
    if (blocker === "concurrent symlink") symlinkSync("../docs", parent);
    write(join(worktree, "src/app.ts"), "new\n");
    unlinkSync(join(worktree, "src/util.ts"));
    write(join(worktree, "src/zoo/deep/x.ts"), "child\n");

    const receipt = path("receipt.json");
    const extra = blocker === "shared file" ? ["--shared", "src/zoo"] : [];
    const refused = await run(1, applyArgs(worktree, manifest, shared, receipt, ...extra));
    assert.strictEqual(readFileSync(join(shared, "src/app.ts"), "utf8"), "export const app = 1;\n");
    assert.strictEqual(readFileSync(join(shared, "src/util.ts"), "utf8"), "export const util = 1;\n");
    assert.match(refused.stderr, /src\/zoo .*nothing applied/);
    if (blocker === "concurrent symlink") {
      assert.strictEqual(readlinkSync(parent), "../docs");
      assert.ok(!existsSync(join(shared, "docs/deep")));
    } else {
      assert.strictEqual(readFileSync(parent, "utf8"), blocker === "shared file" ? "original\n" : "concurrent\n");
    }
    assert.ok(!existsSync(receipt));
  });
}

test("a shared symlink blocks a child write until that child is also shared", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const link = join(shared, "src/zoo");
  const target = path("elsewhere");
  write(join(target, "child"), "outside\n");
  symlinkSync(target, link);
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/zoo/child"), "replacement\n");
  unlinkSync(join(worktree, "src/util.ts"));

  const receipt = path("receipt.json");
  const args = applyArgs(worktree, manifest, shared, receipt, "--shared", "./src//zoo");
  const refused = await run(1, args);
  assert.match(refused.stderr, /src\/zoo.*nothing applied/);
  assert.strictEqual(readFileSync(join(shared, "src/util.ts"), "utf8"), "export const util = 1;\n");
  assert.strictEqual(readlinkSync(link), target);
  assert.strictEqual(readFileSync(join(target, "child"), "utf8"), "outside\n");
  assert.ok(!existsSync(receipt));

  await run(0, [...args, "--shared", "src/zoo/child"]);
  assert.deepStrictEqual(JSON.parse(readFileSync(receipt, "utf8")).applied, [{ op: "deleted", path: "src/util.ts" }]);
  assert.ok(!existsSync(join(shared, "src/util.ts")));
  assert.strictEqual(readlinkSync(link), target);
  assert.strictEqual(readFileSync(join(target, "child"), "utf8"), "outside\n");
});

test("apply replaces a case-changed blocker while preserving its other hard link", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  write(join(shared, "src/zoo"), "original\n");
  linkSync(join(shared, "src/zoo"), join(shared, "src/other"));
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/other"), "original\n");
  write(join(worktree, "src/Zoo/child"), "child\n");

  const receipt = path("receipt.json");
  await run(0, applyArgs(worktree, manifest, shared, receipt));
  const entries = readdirSync(join(shared, "src"));
  assert.ok(entries.includes("Zoo") && !entries.includes("zoo"));
  assert.strictEqual(readFileSync(join(shared, "src/Zoo/child"), "utf8"), "child\n");
  assert.strictEqual(readFileSync(join(shared, "src/other"), "utf8"), "original\n");
});

test("sharing the original file blocks a case-changed child only when the names alias", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  write(join(shared, "src/zoo"), "original\n");
  const aliases = existsSync(join(shared, "src/Zoo"));
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/Zoo/child"), "child\n");

  const receipt = path("receipt.json");
  const result = await run(aliases ? 1 : 0, applyArgs(worktree, manifest, shared, receipt, "--shared", "src/zoo"));
  assert.strictEqual(readFileSync(join(shared, "src/zoo"), "utf8"), "original\n");
  if (aliases) {
    assert.match(result.stderr, /not a directory.*nothing applied/);
    assert.ok(!existsSync(receipt));
  } else {
    assert.strictEqual(readFileSync(join(shared, "src/Zoo/child"), "utf8"), "child\n");
    assert.deepStrictEqual(JSON.parse(readFileSync(receipt, "utf8")).applied, [{ op: "added", path: "src/Zoo/child" }]);
  }
});

test("deleting a different hard link cannot authorize replacement of a shared blocker", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const original = join(shared, "src/zoo");
  write(original, "original\n");
  const aliases = existsSync(join(shared, "src/Zoo"));
  const other = join(shared, aliases ? "src/other" : "src/Zoo");
  linkSync(original, other);
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/Zoo/child"), "child\n");

  const receipt = path("receipt.json");
  const blocker = aliases ? "src/zoo" : "src/Zoo";
  const result = await run(1, applyArgs(worktree, manifest, shared, receipt, "--shared", blocker));
  assert.match(result.stderr, /not a directory.*nothing applied/);
  assert.strictEqual(readFileSync(original, "utf8"), "original\n");
  assert.strictEqual(readFileSync(other, "utf8"), "original\n");
  assert.ok(!existsSync(receipt));
});

for (const spelling of ["relative", "absolute"]) {
  test(`apply replaces a file with a directory using ${spelling} paths, and remove takes it`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    for (const root of [shared, worktree]) write(join(root, "src/zoo"), "a file\n");
    const manifest = await baseline(dir, shared);
    rmSync(join(worktree, "src/zoo"));
    for (const file of ["x.ts", "index.ts", "cache"]) write(join(worktree, "src/zoo/deep", file), file);

    const nested = join(spelling === "relative" ? "." : shared, "src/zoo/deep");
    const index = join(nested, "index.ts");
    const prune = ["--prune", join(nested, "cache")];
    const check = await run(1, [
      "check", worktree, "--baseline", manifest, "--surface", join(nested, "x.ts"), "--surface", index, ...prune,
    ]);
    assert.match(check.stderr, /^surface escape: src\/zoo$/m);

    const receipt = path("receipt.json");
    const result = await run(0, applyArgs(worktree, manifest, shared, receipt, "--shared", index, ...prune));
    assert.match(result.stdout, /^shared   src\/zoo\/deep\/index\.ts$/m);
    assert.match(result.stdout, /^applied 2 · verified$/m);
    assert.strictEqual(readFileSync(join(shared, "src/zoo/deep/x.ts"), "utf8"), "x.ts");
    assert.ok(!existsSync(join(shared, "src/zoo/deep/index.ts")));
    assert.ok(!existsSync(join(shared, "src/zoo/deep/cache")));
    await run(0, ["remove", worktree, "--receipt", receipt]);
    assert.ok(!existsSync(worktree));
  });
}

test("apply removes the directories a deletion emptied, stopping at the declared surface", async () => {
  const { dir, path } = newCase();
  const shared = path("shared");
  const worktree = path("worktree");
  for (const root of [shared, worktree]) write(join(root, "src", "zoo", "x.ts"), "x\n");
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  rmSync(join(worktree, "src", "zoo"), { recursive: true });

  await run(0, ["apply", worktree, "--baseline", manifest, "--into", shared, "--surface", "src/zoo", "--receipt", receipt]);
  assert.ok(!existsSync(join(shared, "src", "zoo")), "the emptied directory goes with its contents");
  assert.ok(existsSync(join(shared, "src")), "the walk stops at the surface, leaving src standing");
});

test("apply removes a parent emptied by sibling deletions and preserves unrelated directories", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  for (const file of ["group/a/item", "group/b/item", "src/old/item"]) write(join(shared, file), "deleted\n");
  mkdirSync(join(shared, "src/unrelated"));
  const manifest = await baseline(dir, shared);

  await run(0, applyArgs(worktree, manifest, shared, path("receipt.json"), "--surface", "group"));
  assert.ok(!existsSync(join(shared, "group")));
  assert.deepStrictEqual(readdirSync(join(shared, "src")).sort(), ["app.ts", "unrelated", "util.ts"]);
});

test("a prune given at check time filters the baseline too", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");

  assert.match(
    (await run(0, ["check", worktree, "--baseline", manifest, "--surface", ".", "--prune", "src"])).stdout,
    /^delta 0 · escapes 0$/m,
  );

  assert.match(
    (await run(0, ["check", worktree, "--baseline", manifest, "--surface", ".", "--prune", join(shared, "src")])).stdout,
    /^delta 0 · escapes 0$/m,
  );
  await run(0, ["apply", worktree, "--baseline", manifest, "--into", shared, "--surface", ".", "--receipt", receipt, "--prune", "src/"]);
  assert.strictEqual(readFileSync(join(shared, "src", "app.ts"), "utf8"), "export const app = 1;\n", "the pruned seed files stay");
});

test("discard removes a linked worktree or a plain scratch directory that earned no receipt", async () => {
  const { dir, path } = newCase();
  const shared = path("shared");
  write(join(shared, "src", "app.ts"), "a\n");
  await git(shared, "init", "-q");
  await git(shared, "add", "-A");
  await commit(shared, "-qm", "seed");
  const worktree = path("worktree");
  await git(shared, "worktree", "add", "-q", worktree, "HEAD");
  write(join(worktree, "src", "escaped.ts"), "never merged\n");
  const plain = path("plain");
  write(join(plain, "x"), "x\n");

  assert.match((await run(0, ["discard", worktree])).stdout, /^discarded /m);
  assert.ok(!existsSync(worktree));
  assert.strictEqual((await git(shared, "worktree", "list")).trim().split("\n").length, 1, "Git no longer lists it");
  await run(0, ["discard", plain]);
  assert.ok(!existsSync(plain));
  assert.match((await run(2, ["discard", worktree])).stderr, /not a directory/);
  assert.match((await run(2, ["discard", dir, dir])).stderr, /exactly one path argument/);
});

test("discard removes a linked worktree whose .git pointer is relative", async () => {
  const { path } = newCase();
  const shared = path("shared");
  write(join(shared, "src", "app.ts"), "a\n");
  await git(shared, "init", "-q");
  await git(shared, "add", "-A");
  await commit(shared, "-qm", "seed");
  const worktree = path("worktree");
  await git(shared, "-c", "worktree.useRelativePaths=true", "worktree", "add", "-q", worktree, "HEAD");
  const gitFile = join(worktree, ".git");
  const target = /^gitdir: (.+)\s*$/m.exec(readFileSync(gitFile, "utf8"))?.[1];
  assert.ok(target);
  if (isAbsolute(target)) writeFileSync(gitFile, `gitdir: ${relative(worktree, target)}\n`);
  const pointer = /^gitdir: (.+)\s*$/m.exec(readFileSync(gitFile, "utf8"))?.[1];
  assert.ok(pointer && !isAbsolute(pointer), "the worktree .git file must carry a relative gitdir pointer");

  const elsewhere = path("elsewhere/nested");
  mkdirSync(elsewhere, { recursive: true });
  const result = await run(0, ["discard", worktree], undefined, elsewhere);
  assert.match(result.stdout, /^discarded /m);
  assert.ok(!existsSync(worktree));
  assert.strictEqual((await git(shared, "worktree", "list")).trim().split("\n").length, 1, "Git no longer lists it");
});

test("apply replaces a symlinked directory with the real one the worktree put there", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const elsewhere = path("elsewhere");
  write(join(elsewhere, "child"), "linked\n");
  symlinkSync(elsewhere, join(shared, "dir"));
  symlinkSync(elsewhere, join(worktree, "dir"));
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  unlinkSync(join(worktree, "dir"));
  write(join(worktree, "dir", "child"), "real\n");

  const result = await run(0, ["apply", worktree, "--baseline", manifest, "--into", shared, "--surface", ".", "--receipt", receipt]);
  assert.match(result.stdout, /^applied 2 · verified$/m);
  assert.ok(lstatSync(join(shared, "dir")).isDirectory(), "the link gave way to a directory");
  assert.strictEqual(readFileSync(join(shared, "dir", "child"), "utf8"), "real\n");
  assert.strictEqual(readFileSync(join(elsewhere, "child"), "utf8"), "linked\n", "the old target is untouched");
  await run(0, ["remove", worktree, "--receipt", receipt]);
});

test("apply refuses an occupied directory and accepts the empty target on retry", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  write(join(worktree, "src", "gen"), "generated\n");

  write(join(shared, "src", "gen", "keep.txt"), "unrelated\n");

  const refused = await run(1, ["apply", worktree, "--baseline", manifest, "--into", shared, "--surface", "src", "--receipt", receipt]);
  assert.match(refused.stderr, /conflict, nothing applied/);
  assert.match(refused.stderr, /src\/gen/);
  assert.strictEqual(readFileSync(join(shared, "src", "gen", "keep.txt"), "utf8"), "unrelated\n");
  assert.ok(!existsSync(receipt), "no receipt for a refused apply");

  rmSync(join(shared, "src", "gen"), { recursive: true });
  mkdirSync(join(shared, "src", "gen"));
  await run(0, ["apply", worktree, "--baseline", manifest, "--into", shared, "--surface", "src", "--receipt", receipt]);
  assert.strictEqual(readFileSync(join(shared, "src", "gen"), "utf8"), "generated\n");
  assert.strictEqual(JSON.parse(readFileSync(receipt, "utf8")).verified, true);
});

async function sharedUnits(dir: string): Promise<{ readonly shared: string; readonly units: readonly string[]; readonly manifest: string }> {
  const shared = join(dir, "shared");
  write(join(shared, "src", "index.ts"), "export * from './app';\n");
  write(join(shared, "src", "app.ts"), "export const app = 1;\n");
  const manifest = await baseline(dir, shared);
  const units = ["a", "b"].map((name) => {
    const unit = join(dir, `unit-${name}`);
    cpSync(shared, unit, { recursive: true });
    write(join(unit, "src", "index.ts"), `export * from './app';\nexport * from './${name}';\n`);
    write(join(unit, "src", `${name}.ts`), `export const ${name} = 1;\n`);
    return unit;
  });
  return { shared, units, manifest };
}

function applyArgs(unit: string, manifest: string, shared: string, receipt: string, ...extra: readonly string[]): string[] {
  return ["apply", unit, "--baseline", manifest, "--into", shared, "--surface", "src", "--receipt", receipt, ...extra];
}

test("apply lists a declared shared path without copying it, so two units editing it both apply", async () => {
  const { dir } = newCase();
  const { shared, units, manifest } = await sharedUnits(dir);
  const merged = "export * from './app';\nexport * from './a';\nexport * from './b';\n";

  const first = await run(0, applyArgs(units[0], manifest, shared, join(dir, "a.json"), "--shared", "src/index.ts"));
  assert.match(first.stdout, /^shared   src\/index\.ts$/m);
  assert.match(first.stdout, /^applied 1 · verified$/m);
  assert.strictEqual(readFileSync(join(shared, "src", "index.ts"), "utf8"), "export * from './app';\n");
  assert.strictEqual(readFileSync(join(shared, "src", "a.ts"), "utf8"), "export const a = 1;\n");

  write(join(shared, "src", "index.ts"), "export * from './app';\nexport * from './a';\n");
  const second = await run(0, applyArgs(units[1], manifest, shared, join(dir, "b.json"), "--shared", "./src/index.ts"));
  assert.match(second.stdout, /^shared   src\/index\.ts$/m);
  assert.strictEqual(
    readFileSync(join(shared, "src", "index.ts"), "utf8"),
    "export * from './app';\nexport * from './a';\n",
    "the coordinator's merge survives the later unit's apply",
  );
  assert.strictEqual(readFileSync(join(shared, "src", "b.ts"), "utf8"), "export const b = 1;\n");

  write(join(shared, "src", "index.ts"), merged);
  for (const [unit, receipt] of [[units[0], "a.json"], [units[1], "b.json"]]) {
    const parsed = JSON.parse(readFileSync(join(dir, receipt), "utf8"));
    assert.ok(
      parsed.applied.every((change: { path: string }) => change.path !== "src/index.ts"),
      "the receipt omits the shared path",
    );
    await run(0, ["remove", unit, "--receipt", join(dir, receipt)]);
  }
  assert.strictEqual(readFileSync(join(shared, "src", "index.ts"), "utf8"), merged);
});

test("apply without --shared still refuses the same overlap, before writing anything", async () => {
  const { dir } = newCase();
  const { shared, units, manifest } = await sharedUnits(dir);
  await run(0, applyArgs(units[0], manifest, shared, join(dir, "a.json"), "--shared", "src/index.ts"));
  write(join(shared, "src", "index.ts"), "export * from './app';\nexport * from './a';\n");

  const receipt = join(dir, "b.json");
  const refused = await run(1, applyArgs(units[1], manifest, shared, receipt));
  assert.match(refused.stderr, /conflict, nothing applied .*: src\/index\.ts/);
  assert.ok(!existsSync(join(shared, "src", "b.ts")), "no change lands beside a conflict");
  assert.ok(!existsSync(receipt));

  const prefix = await run(1, applyArgs(units[1], manifest, shared, receipt, "--shared", "src"));
  assert.match(prefix.stderr, /conflict, nothing applied .*: src\/index\.ts/, "a shared path matches exactly, not as a prefix");
});

test("receipts and remove skip a shared path the unit added or deleted", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  write(join(worktree, "src", "COMPONENTS.md"), "generated\n");
  rmSync(join(worktree, "src", "util.ts"));
  write(join(worktree, "src", "app.ts"), "export const app = 2;\n");

  const result = await run(
    0,
    applyArgs(worktree, manifest, shared, receipt, "--shared", "src/COMPONENTS.md", "--shared", "src/util.ts"),
  );
  assert.match(result.stdout, /^shared   src\/COMPONENTS\.md\nshared   src\/util\.ts\napplied 1 · verified$/m);
  assert.ok(!existsSync(join(shared, "src", "COMPONENTS.md")), "a shared addition is left to the coordinator");
  assert.ok(existsSync(join(shared, "src", "util.ts")), "a shared deletion is left to the coordinator");
  assert.deepStrictEqual(
    JSON.parse(readFileSync(receipt, "utf8")).applied.map((change: { path: string; op: string }) => `${change.op} ${change.path}`),
    ["modified src/app.ts"],
  );

  await run(0, ["remove", worktree, "--receipt", receipt]);
  assert.ok(!existsSync(worktree));
});

test("a shared path outside the surface still escapes, and a malformed one is a usage error", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  write(join(worktree, "docs", "readme.md"), "# changed\n");

  const escaped = await run(1, applyArgs(worktree, manifest, shared, receipt, "--shared", "docs/readme.md"));
  assert.match(escaped.stderr, /surface escape, nothing applied: docs\/readme\.md/);
  assert.strictEqual(readFileSync(join(shared, "docs", "readme.md"), "utf8"), "# readme\n");

  assert.match((await run(2, applyArgs(worktree, manifest, shared, receipt, "--shared", "."))).stderr, /shared path covers the whole tree/);
  assert.match(
    (await run(2, applyArgs(worktree, manifest, shared, receipt, "--shared", join(dir, "elsewhere")))).stderr,
    /shared path outside the baseline root/,
  );
  assert.match(
    (await run(2, ["check", worktree, "--baseline", manifest, "--surface", "src", "--shared", "src/app.ts"])).stderr,
    /check does not take --shared/,
  );
  assert.match((await run(2, applyArgs(worktree, manifest, shared, receipt, "--shared"))).stderr, /--shared takes a value/);
  assert.ok(!existsSync(receipt));
});

test("relative path normalization rejects root prunes and escapes before writing a manifest", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const out = path("result.json");
  const baselineArgs = ["baseline", shared, "--out", out, "--prune"];
  await run(2, [...baselineArgs, "src/.."]);
  await run(2, [...baselineArgs, "src/../../outside"]);
  await run(2, ["check", worktree, "--baseline", manifest, "--surface", "src/../../outside", "--out", out]);
  assert.ok(!existsSync(out));
});

test("relative path normalization accepts nested and root surfaces and preserves stored prunes", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const legacy = JSON.parse(readFileSync(manifest, "utf8"));
  legacy.prunes = ["src/../src"];
  write(manifest, JSON.stringify(legacy));
  write(join(worktree, "src/app.ts"), "changed\n");
  const args = ["check", worktree, "--baseline", manifest, "--surface"];
  const checked = await run(0, [...args, "src/../src"]);
  assert.match(checked.stdout, /^modified src\/app\.ts$/m);

  write(join(worktree, "docs/readme.md"), "changed\n");
  const out = path("result.json");
  const root = await run(0, [...args, "src/..", "--prune", "docs/..//src/./", "--out", out]);
  assert.match(root.stdout, /^modified docs\/readme\.md\ndelta 1 · escapes 0$/m);
  assert.deepStrictEqual(JSON.parse(readFileSync(out, "utf8")).prunes, ["src/../src", "src"]);
});

test("a normalized surface still reports sibling escapes after reloading a normalized baseline prune", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  write(join(shared, "cache/state"), "old\n");
  const manifest = await baseline(dir, shared, ["--prune", "tmp//./../cache/"]);
  const saved = JSON.parse(readFileSync(manifest, "utf8"));
  assert.deepStrictEqual(saved.prunes, ["cache"]);
  assert.ok(!Object.hasOwn(saved.entries, "cache/state"));

  write(join(worktree, "cache/state"), "new\n");
  write(join(worktree, "src/cache/state"), "nested\n");
  write(join(worktree, "docs/readme.md"), "changed\n");
  const result = await run(1, ["check", worktree, "--baseline", manifest, "--surface", "docs/../src"]);
  assert.match(result.stdout, /^added\s+src\/cache\/state$/m);
  assert.match(result.stdout, /^delta 2 · escapes 1$/m);
  assert.match(result.stderr, /surface escape: docs\/readme\.md$/m);
});

test("apply refuses a shared path that leaves or names the root through a dot-dot segment, before writing", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  write(join(worktree, "src", "app.ts"), "export const app = 2;\n");

  for (const spelling of ["src/../../elsewhere", "src/.."]) {
    await run(2, applyArgs(worktree, manifest, shared, receipt, "--shared", spelling));
    assert.strictEqual(readFileSync(join(shared, "src", "app.ts"), "utf8"), "export const app = 1;\n", spelling);
    assert.ok(!existsSync(receipt), spelling);
  }
});

test("a name inside the root that starts with two dots is a valid shared path, surface, and prune", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  for (const root of [shared, worktree]) write(join(root, "..config", "x"), "1\n");
  const manifest = await baseline(dir, shared, ["--prune", join(shared, "..cache")]);
  assert.deepStrictEqual(JSON.parse(readFileSync(manifest, "utf8")).prunes, ["..cache"]);
  write(join(worktree, "..config", "x"), "2\n");

  await run(0, ["check", worktree, "--baseline", manifest, "--surface", "..config"]);
  const receipt = join(dir, "receipt.json");
  const applied = await run(0, [
    "apply",
    worktree,
    "--baseline",
    manifest,
    "--into",
    shared,
    "--surface",
    "..config",
    "--receipt",
    receipt,
    "--shared",
    "..config/x",
  ]);
  assert.match(applied.stdout, /^shared   \.\.config\/x$/m);
  assert.strictEqual(readFileSync(join(shared, "..config", "x"), "utf8"), "1\n");
});

test("apply declares the canonical path for a shared spelling with dot or repeated-slash segments", async () => {
  for (const spelling of ["src//app.ts", "src/./app.ts", "src/../src/app.ts"]) {
    const { dir } = newCase();
    const { shared, worktree } = seededPair(dir);
    const manifest = await baseline(dir, shared);
    const receipt = join(dir, "receipt.json");
    write(join(worktree, "src", "app.ts"), "export const app = 2;\n");
    write(join(worktree, "src", "added.ts"), "export const added = 1;\n");

    const result = await run(0, applyArgs(worktree, manifest, shared, receipt, "--shared", spelling));
    assert.match(result.stdout, /^shared   src\/app\.ts$/m, spelling);
    assert.strictEqual(readFileSync(join(shared, "src", "app.ts"), "utf8"), "export const app = 1;\n", spelling);
    assert.strictEqual(readFileSync(join(shared, "src", "added.ts"), "utf8"), "export const added = 1;\n", spelling);
    assert.deepStrictEqual(
      JSON.parse(readFileSync(receipt, "utf8")).applied.map((change: { path: string }) => change.path),
      ["src/added.ts"],
      spelling,
    );
  }
});

test("absolute filters follow a symlink before stepping up to its parent", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  for (const root of [shared, worktree]) {
    write(join(root, "alpha/index.ts"), "alpha\n");
    write(join(root, "beta/index.ts"), "beta\n");
    mkdirSync(join(root, "beta/deep"));
    symlinkSync("../beta/deep", join(root, "alpha/alias"));
  }
  const manifest = await baseline(dir, shared);
  const parent = `${shared}/alpha/alias/..`;
  const receipt = path("receipt.json");
  write(join(worktree, "alpha/index.ts"), "updated\n");
  write(join(worktree, "beta/index.ts"), "pending\n");

  const applied = await run(0, [
    "apply", worktree, "--baseline", manifest, "--into", shared, "--surface", ".", "--receipt", receipt,
    "--shared", `${parent}/index.ts`,
  ]);
  assert.strictEqual(readFileSync(join(shared, "beta/index.ts"), "utf8"), "beta\n");
  assert.strictEqual(readFileSync(join(shared, "alpha/index.ts"), "utf8"), "updated\n");
  assert.match(applied.stdout, /^shared   beta\/index\.ts$/m);
  assert.deepStrictEqual(JSON.parse(readFileSync(receipt, "utf8")).applied, [{ op: "modified", path: "alpha/index.ts" }]);

  write(join(worktree, "beta/new/cache"), "ignored\n");
  const out = path("checked.json");
  const checked = await run(0, [
    "check", worktree, "--baseline", manifest, "--surface", "alpha", "--surface", `${parent}/.`,
    "--prune", `${parent}/new/cache`, "--out", out,
  ]);
  assert.match(checked.stdout, /^delta 2 · escapes 0$/m);
  assert.deepStrictEqual(JSON.parse(readFileSync(out, "utf8")).prunes, ["beta/new/cache"]);
});

test("absolute filters refuse a dangling symlink before .. but allow a missing directory", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  for (const root of [shared, worktree]) symlinkSync("missing/deep", join(root, "broken"));
  const manifest = await baseline(dir, shared);
  write(join(worktree, "docs/readme.md"), "changed\n");
  const check = ["check", worktree, "--baseline", manifest];
  const broken = join(shared, "broken");
  const receipt = path("receipt.json");
  const apply = applyArgs(worktree, manifest, shared, receipt, "--surface", "docs");

  for (const args of [
    [...check, "--surface", `${broken}/../docs`],
    [...check, "--surface", ".", "--prune", `${broken}//../docs`],
    [...apply, "--shared", `${broken}/../docs/readme.md`],
  ]) {
    assert.strictEqual((await run(2, args)).stderr, `cannot resolve symlink: ${broken}\n`);
  }
  assert.ok(!existsSync(receipt));
  const allowed = await run(0, [...check, "--surface", `${shared}/missing/../docs`]);
  assert.match(allowed.stdout, /^modified docs\/readme\.md\ndelta 1 · escapes 0$/m);
});

test("missing paths in a surface and stored prune stay under the symlink target's parent", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  for (const root of [shared, worktree]) {
    mkdirSync(join(root, "src/deep"));
    symlinkSync("../src/deep", join(root, "docs/alias"));
  }
  const parent = `${shared}/docs/alias/..`;
  const manifest = await baseline(dir, shared, ["--prune", `${parent}/new/cache`]);
  assert.deepStrictEqual(JSON.parse(readFileSync(manifest, "utf8")).prunes, ["src/new/cache"]);
  write(join(worktree, "src/new/app.ts"), "new\n");
  write(join(worktree, "src/new/cache"), "ignored\n");
  const args = ["check", worktree, "--baseline", manifest, "--surface", `${parent}/new/app.ts`];
  assert.match((await run(0, args)).stdout, /^added\s+src\/new\/app\.ts\ndelta 1 · escapes 0$/m);

  write(join(worktree, "docs/new/app.ts"), "outside\n");
  write(join(worktree, "docs/new/cache"), "measured\n");
  const escaped = await run(1, args);
  assert.strictEqual(escaped.stderr, "surface escape: docs/new/app.ts, docs/new/cache\n");
});

test("absolute filters enforce the root boundary after stepping up from a symlink target", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  mkdirSync(path("outside"));
  for (const tree of [shared, worktree]) {
    symlinkSync("../docs", join(tree, "src/inside"));
    symlinkSync(path("outside"), join(tree, "src/outside"));
  }
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  const root = `${shared}/src/inside/..`;
  const outside = `${shared}/src/outside/../new.ts`;
  write(join(worktree, "docs/readme.md"), "changed\n");
  await run(0, ["check", worktree, "--baseline", manifest, "--surface", root]);

  const args = ["apply", worktree, "--baseline", manifest, "--into", shared, "--surface", ".", "--receipt", receipt];
  for (const flag of ["--shared", "--prune", "--surface"]) {
    assert.match((await run(2, [...args, flag, outside])).stderr, /outside the (baseline )?root/);
    if (flag !== "--surface") assert.match((await run(2, [...args, flag, root])).stderr, /covers the whole tree/);
  }
  assert.strictEqual(readFileSync(join(shared, "docs/readme.md"), "utf8"), "# readme\n");
  assert.ok(!existsSync(receipt));
});

test("apply resolves the case of a symlinked shared ancestor but keeps the leaf literal", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const source = existsSync(join(shared, "SRC")) ? "SRC" : "src";
  symlinkSync(join(shared, source), path("via"));
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  write(join(worktree, "src/app.ts"), "pending\n");
  write(join(worktree, "src/util.ts"), "updated\n");

  const result = await run(0, applyArgs(worktree, manifest, shared, receipt,
    "--shared", path("via/app.ts"), "--shared", path("via/UTIL.ts")));
  assert.strictEqual(readFileSync(join(shared, "src/app.ts"), "utf8"), "export const app = 1;\n");
  assert.match(result.stdout, /^shared   src\/app\.ts$/m);
  assert.strictEqual(readFileSync(join(shared, "src/util.ts"), "utf8"), "updated\n");
  assert.deepStrictEqual(JSON.parse(readFileSync(receipt, "utf8")).applied, [{ op: "modified", path: "src/util.ts" }]);
});

test("a symlinked parent uses physical case for prunes and surfaces without admitting a shared sibling", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const source = existsSync(join(shared, "SRC")) ? "SRC" : "src";
  symlinkSync(join(shared, source), path("via"));
  const manifest = await baseline(dir, shared, ["--prune", path("via/util.ts")]);
  assert.deepStrictEqual(JSON.parse(readFileSync(manifest, "utf8")).prunes, ["src/util.ts"]);
  write(join(worktree, "src/util.ts"), "ignored\n");
  write(join(worktree, "src/app.ts"), "updated\n");
  const surface = path("via/app.ts");
  const checked = await run(0, ["check", worktree, "--baseline", manifest, "--surface", surface]);
  assert.match(checked.stdout, /^modified src\/app\.ts\ndelta 1 · escapes 0$/m);

  write(join(worktree, "src/index.ts"), "pending\n");
  const receipt = path("receipt.json");
  const refused = await run(1, [
    "apply", worktree, "--baseline", manifest, "--into", shared, "--receipt", receipt,
    "--surface", surface, "--shared", path("via/index.ts"),
  ]);
  assert.match(refused.stderr, /surface escape, nothing applied: src\/index\.ts$/m);
  assert.strictEqual(readFileSync(join(shared, "src/app.ts"), "utf8"), "export const app = 1;\n");
  assert.ok(!existsSync(receipt));
});

test("absolute declarations compare the physical baseline root while preserving its stored spelling", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const root = existsSync(path("SHARED")) ? path("SHARED") : shared;
  symlinkSync(root, path("alias"));
  const manifest = await baseline(dir, root);
  write(join(worktree, "src/app.ts"), "pending\n");

  assert.strictEqual(JSON.parse(readFileSync(manifest, "utf8")).root, root);
  await run(0, ["check", worktree, "--baseline", manifest, "--surface", path("alias")]);
  const result = await run(0, applyArgs(worktree, manifest, root, path("receipt.json"), "--shared", join(shared, "src/app.ts")));
  assert.match(result.stdout, /^shared   src\/app\.ts$/m);
  assert.strictEqual(readFileSync(join(shared, "src/app.ts"), "utf8"), "export const app = 1;\n");
});

test("apply declares an absolute shared path that names a symlink as the link, not its target", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  for (const root of [shared, worktree]) symlinkSync("app.ts", join(root, "src", "index.ts"));
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  unlinkSync(join(worktree, "src", "index.ts"));
  symlinkSync("util.ts", join(worktree, "src", "index.ts"));
  write(join(worktree, "src", "app.ts"), "export const app = 2;\n");

  const result = await run(0, applyArgs(worktree, manifest, shared, receipt, "--shared", join(shared, "src", "index.ts")));
  assert.match(result.stdout, /^shared   src\/index\.ts$/m);
  assert.strictEqual(readlinkSync(join(shared, "src", "index.ts")), "app.ts");
  assert.strictEqual(readFileSync(join(shared, "src", "app.ts"), "utf8"), "export const app = 2;\n");
});

test("check takes an absolute surface or prune that names a symlink as the link, not its target", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  for (const root of [shared, worktree]) symlinkSync("app.ts", join(root, "src", "index.ts"));
  const manifest = await baseline(dir, shared);
  unlinkSync(join(worktree, "src", "index.ts"));
  symlinkSync("util.ts", join(worktree, "src", "index.ts"));
  write(join(worktree, "src", "app.ts"), "export const app = 2;\n");
  const link = join(shared, "src", "index.ts");

  const surfaced = await run(1, ["check", worktree, "--baseline", manifest, "--surface", link]);
  assert.match(surfaced.stdout, /^modified\s+src\/index\.ts$/m);
  assert.match(surfaced.stderr, /surface escape: src\/app\.ts$/m);

  const out = join(dir, "checked.json");
  const pruned = await run(0, ["check", worktree, "--baseline", manifest, "--surface", "src", "--prune", link, "--out", out]);
  assert.match(pruned.stdout, /^modified\s+src\/app\.ts$/m);
  assert.match(pruned.stdout, /^delta 1 · escapes 0$/m);
  assert.deepStrictEqual(JSON.parse(readFileSync(out, "utf8")).prunes, ["src/index.ts"]);
});

test("a direct external symlink to the baseline root covers the whole tree", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const alias = path("alias");
  symlinkSync(shared, alias);
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/added.ts"), "new\n");

  const check = await run(0, ["check", worktree, "--baseline", manifest, "--surface", alias]);
  assert.match(check.stdout, /^added\s+src\/added\.ts\ndelta 1 · escapes 0$/m);

  const receipt = path("receipt.json");
  const refused = await run(2, applyArgs(worktree, manifest, shared, receipt, "--shared", alias));
  assert.match(refused.stderr, /shared path covers the whole tree/);
  assert.ok(!existsSync(receipt));
  assert.ok(!existsSync(join(shared, "src/added.ts")));
  const out = path("pruned.json");
  const pruned = await run(2, ["baseline", shared, "--out", out, "--prune", alias]);
  assert.match(pruned.stderr, /prune covers the whole tree/);
  assert.ok(!existsSync(out));
});

test("an in-tree symlink to the baseline root selects only the link", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const link = join(shared, "src/root");
  symlinkSync("..", link);
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/added.ts"), "new\n");

  const check = ["check", worktree, "--baseline", manifest, "--surface"];
  const escaped = await run(1, [...check, link]);
  assert.match(escaped.stderr, /surface escape: src\/added\.ts$/m);
  assert.match(escaped.stdout, /^deleted\s+src\/root$/m);
  const pruned = await run(0, [...check, "src", "--prune", link]);
  assert.match(pruned.stdout, /^added\s+src\/added\.ts\ndelta 1 · escapes 0$/m);

  const applied = await run(0, applyArgs(worktree, manifest, shared, path("receipt.json"), "--shared", link));
  assert.match(applied.stdout, /^shared   src\/root$/m);
  assert.strictEqual(readlinkSync(link), "..");
  assert.strictEqual(readFileSync(join(shared, "src/added.ts"), "utf8"), "new\n");
});

test("absolute filters follow a symlink before a terminal dot", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  symlinkSync(join(shared, "src"), path("source"));
  symlinkSync(join(shared, "docs"), path("manual"));
  const source = `${path("source")}/.`;
  const manifest = await baseline(dir, shared);
  write(join(worktree, "src/app.ts"), "updated\n");
  write(join(worktree, "docs/readme.md"), "outside\n");

  const checked = await run(1, ["check", worktree, "--baseline", manifest, "--surface", source]);
  assert.match(checked.stdout, /^modified\s+src\/app\.ts$/m);
  assert.match(checked.stdout, /^delta 2 · escapes 1$/m);
  assert.match(checked.stderr, /surface escape: docs\/readme\.md$/m);

  const applied = await run(0, applyArgs(
    worktree, manifest, shared, path("receipt.json"), "--prune", `${path("manual")}/.`, "--shared", source,
  ));
  assert.match(applied.stdout, /^delta 1 · escapes 0$/m);
  assert.strictEqual(readFileSync(join(shared, "src/app.ts"), "utf8"), "updated\n");
  assert.strictEqual(readFileSync(join(shared, "docs/readme.md"), "utf8"), "# readme\n");
});

test("absolute filters reject a terminal dot after a file alias before writing but allow missing directories", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const file = join(shared, "src/app.ts");
  symlinkSync(file, path("alias"));
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  write(join(worktree, "src/app.ts"), "changed\n");
  write(join(worktree, "src/new/added.ts"), "added\n");
  const apply = ["apply", worktree, "--baseline", manifest, "--into", shared, "--receipt", receipt];
  const missing = `${shared}/src/new/.`;

  for (const flag of ["--surface", "--shared", "--prune"]) {
    const surface = flag === "--surface" ? missing : "src";
    const refused = await run(2, [...apply, "--surface", surface, flag, `${path("alias")}/.`]);
    assert.match(refused.stderr, /not a directory/);
    assert.strictEqual(readFileSync(file, "utf8"), "export const app = 1;\n");
    assert.ok(!existsSync(join(shared, "src/new")));
    assert.ok(!existsSync(receipt));
  }

  await run(0, [...apply, "--surface", missing, "--prune", "src/app.ts"]);
  assert.strictEqual(readFileSync(join(shared, "src/new/added.ts"), "utf8"), "added\n");
});

test("absolute filters reject terminal and embedded dot segments after files but allow missing directories", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const file = join(shared, "src/app.ts");
  symlinkSync(file, path("alias"));
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  write(join(worktree, "src/util.ts"), "changed\n");
  const check = ["check", worktree, "--baseline", manifest];
  const out = path("refused.json");

  const allowed = await run(0, [...check, "--surface", `${shared}/src/missing/..`]);
  assert.match(allowed.stdout, /^modified src\/util\.ts\ndelta 1 · escapes 0$/m);

  for (const args of [
    [...check, "--surface", `${shared}/src/missing/../app.ts/..`, "--out", out],
    ["baseline", shared, "--prune", `${file}/./child`, "--out", out],
    [...check, "--surface", `${path("alias")}/..`],
    [...check, "--surface", ".", "--prune", `${file}/..`],
    applyArgs(worktree, manifest, shared, receipt, "--shared", `${path("alias")}/..`),
    [...check, "--surface", `${file}/../util.ts`],
    [...check, "--surface", ".", "--prune", `${path("alias")}//./cache`],
    applyArgs(worktree, manifest, shared, receipt, "--shared", `${path("alias")}/../util.ts`),
    applyArgs(worktree, manifest, shared, receipt, "--shared", `${file}/./child`),
  ]) {
    assert.match((await run(2, args)).stderr, /not a directory/);
    assert.ok(!existsSync(out));
  }
  assert.strictEqual(readFileSync(join(shared, "src/util.ts"), "utf8"), "export const util = 1;\n");
  assert.ok(!existsSync(receipt));
});

test("a direct external symlink to a subdirectory stays outside the baseline root", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const alias = path("alias");
  symlinkSync(join(shared, "src"), alias);
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  write(join(worktree, "src/added.ts"), "new\n");

  for (const flag of ["--surface", "--shared", "--prune"]) {
    const refused = await run(2, applyArgs(worktree, manifest, shared, receipt, flag, alias));
    assert.match(refused.stderr, /outside the (baseline )?root/);
    assert.ok(!existsSync(receipt));
    assert.ok(!existsSync(join(shared, "src/added.ts")));
  }
});

test("absolute shared, surface, and prune paths resolve a symlinked ancestor of the root", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  const receipt = join(dir, "receipt.json");
  const via = path("via");
  symlinkSync(dir, via);
  const alias = join(via, "shared");
  write(join(worktree, "src", "app.ts"), "export const app = 2;\n");
  write(join(worktree, "src", "added.ts"), "export const added = 1;\n");

  assert.match(
    (await run(0, ["check", worktree, "--baseline", manifest, "--surface", join(alias, "src")])).stdout,
    /^delta 2 · escapes 0$/m,
  );
  assert.match(
    (await run(0, ["check", worktree, "--baseline", manifest, "--surface", ".", "--prune", join(alias, "src")])).stdout,
    /^delta 0 · escapes 0$/m,
  );
  assert.match(
    (await run(2, ["check", worktree, "--baseline", manifest, "--surface", ".", "--prune", alias])).stderr,
    /prune covers the whole tree/,
  );
  assert.match((await run(2, applyArgs(worktree, manifest, shared, receipt, "--shared", alias))).stderr, /shared path covers the whole tree/);
  assert.ok(!existsSync(receipt));

  const result = await run(0, [
    "apply",
    worktree,
    "--baseline",
    manifest,
    "--into",
    shared,
    "--surface",
    join(alias, "src"),
    "--receipt",
    receipt,
    "--shared",
    join(alias, "src", "added.ts"),
  ]);
  assert.match(result.stdout, /^shared   src\/added\.ts$/m);
  assert.ok(!existsSync(join(shared, "src", "added.ts")), "the shared addition is left to the coordinator");
  assert.strictEqual(readFileSync(join(shared, "src", "app.ts"), "utf8"), "export const app = 2;\n");
});

for (const spelling of ["relative", "absolute through a symlinked ancestor"]) {
  test(`surface, shared and prune preserve missing parent directories when ${spelling}`, async () => {
    const { dir, path } = newCase();
    const { shared, worktree } = seededPair(dir);
    symlinkSync(dir, path("via"));
    const root = spelling === "relative" ? "." : path("via/shared");
    const nested = join(root, "new/deep");
    const manifest = await baseline(dir, shared, ["--prune", join(nested, "cache")]);
    assert.deepStrictEqual(JSON.parse(readFileSync(manifest, "utf8")).prunes, ["new/deep/cache"]);
    for (const file of ["app.ts", "index.ts", "cache", "temp"]) write(join(worktree, "new/deep", file), file);

    const receipt = path("receipt.json");
    const args = [
      "apply", worktree, "--baseline", manifest, "--into", shared, "--receipt", receipt,
      "--surface", join(nested, "app.ts"), "--prune", join(nested, "temp"),
    ];
    const escaped = await run(1, args);
    assert.match(escaped.stderr, /surface escape, nothing applied: new\/deep\/index\.ts$/m);
    assert.ok(!existsSync(join(shared, "new")));
    assert.ok(!existsSync(receipt));

    const index = join(nested, "index.ts");
    const result = await run(0, [...args, "--surface", index, "--shared", index]);
    assert.match(result.stdout, /^shared   new\/deep\/index\.ts$/m);
    assert.strictEqual(readFileSync(join(shared, "new/deep/app.ts"), "utf8"), "app.ts");
    assert.ok(!existsSync(join(shared, "new/deep/index.ts")));
    assert.deepStrictEqual(JSON.parse(readFileSync(receipt, "utf8")).applied, [{ path: "new/deep/app.ts", op: "added" }]);
  });
}

test("an absolute symlink can be shared as a leaf but cannot lead missing paths outside the root", async () => {
  const { dir, path } = newCase();
  const { shared, worktree } = seededPair(dir);
  const link = join(shared, "src/link");
  mkdirSync(path("outside"));
  symlinkSync(path("outside"), link);
  symlinkSync("app.ts", join(worktree, "src/link"));
  const manifest = await baseline(dir, shared);
  const receipt = path("receipt.json");
  const args = applyArgs(worktree, manifest, shared, receipt);

  for (const flag of ["--shared", "--surface", "--prune"]) {
    const refused = await run(2, [...args, flag, join(link, "new/deep/file")]);
    assert.match(refused.stderr, /outside the (baseline )?root/);
    assert.ok(!existsSync(receipt));
  }
  const result = await run(0, [...args, "--shared", link]);
  assert.match(result.stdout, /^shared   src\/link$/m);
  assert.strictEqual(readlinkSync(link), path("outside"));
});

async function seededRepo(root: string, ...init: readonly string[]): Promise<void> {
  write(join(root, ".gitignore"), "local.env\n");
  write(join(root, "src", "app.ts"), "export const app = 1;\n");
  write(join(root, "local.env"), "SECRET=1\n");
  await git(root, "init", "-q", ...init);
  await git(root, "add", "-A");
  await git(root, "add", "-f", "local.env");
  await commit(root, "-qm", "seed");
}

test("index accepts an index holding exactly the measured bytes", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  await seededRepo(tree);
  write(join(tree, "src", "app.ts"), "export const app = 2;\n");
  write(join(tree, "src", "new.ts"), "export const fresh = 1;\n");
  symlinkSync("app.ts", join(tree, "src", "link.ts"));
  await git(tree, "add", "-A");
  const manifest = await baseline(dir, tree);

  const result = await run(0, ["index", tree, "--baseline", manifest, "--base", "HEAD"]);
  assert.match(result.stdout, /^paths 5 · matches /m);
});

test("index accepts a SHA-256 repository's index holding exactly the measured bytes", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  await seededRepo(tree, "--object-format=sha256");
  assert.strictEqual((await git(tree, "rev-parse", "--show-object-format")).trim(), "sha256");
  write(join(tree, "src", "app.ts"), "export const app = 2;\n");
  symlinkSync("app.ts", join(tree, "src", "link.ts"));
  await git(tree, "add", "-A");
  const manifest = await baseline(dir, tree);

  const result = await run(0, ["index", tree, "--baseline", manifest, "--base", "HEAD"]);
  assert.match(result.stdout, /^paths 4 · matches /m);
});

test("index refuses an index that differs from the tree the manifest measured", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  await seededRepo(tree);
  write(join(tree, "src", "app.ts"), "export const app = 2;\n");
  write(join(tree, "src", "untracked.ts"), "u\n");
  write(join(tree, "tool.sh"), "#!/bin/sh\n");
  chmodSync(join(tree, "tool.sh"), 0o755);
  await git(tree, "-c", "core.fileMode=false", "add", "tool.sh");
  await git(tree, "update-index", "--skip-worktree", "src/app.ts");
  const manifest = await baseline(dir, tree);

  const { stderr } = await run(1, ["index", tree, "--baseline", manifest]);
  assert.match(stderr, /^index differs from the measured bytes: src\/app\.ts$/m, "skip-worktree hides the edit from status");
  assert.match(stderr, /^index differs from the measured bytes: tool\.sh$/m, "the executable bit was staged off");
  assert.match(stderr, /^measured path absent from the index: src\/untracked\.ts$/m);

  await git(tree, "update-index", "--no-skip-worktree", "src/app.ts");
  await git(tree, "add", "-A");
  write(join(tree, "src", "app.ts"), "export const app = 3;\n");
  assert.match((await run(1, ["index", tree, "--baseline", manifest])).stderr, /^tree changed since the manifest: src\/app\.ts$/m);
});

test("index refuses an index path the tree no longer holds", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  await seededRepo(tree);
  const manifest = await baseline(dir, tree);
  rmSync(join(tree, "src", "app.ts"));

  assert.strictEqual((await run(1, ["index", tree, "--baseline", manifest])).stderr, "index path missing from the tree: src/app.ts\n");
});

test("index refuses a deletion the tree still holds, against every base it is given", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  await seededRepo(tree);
  await git(tree, "rm", "-q", "--cached", "local.env");
  await commit(tree, "-qm", "untrack local.env");
  write(join(tree, "src", "app.ts"), "export const app = 2;\n");
  await git(tree, "add", "src/app.ts");
  const manifest = await baseline(dir, tree);

  await run(0, ["index", tree, "--baseline", manifest, "--base", "HEAD"]);
  assert.match(
    (await run(1, ["index", tree, "--baseline", manifest, "--base", "HEAD", "--base", "HEAD^1"])).stderr,
    /^deleted from the index but present in the tree: local\.env$/m,
    "an amendment replaces HEAD, so its original parent is a base too",
  );
});

test("index accepts a base-tracked file the index replaced with a directory", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  await seededRepo(tree);
  write(join(tree, "cfg"), "flat\n");
  await git(tree, "add", "cfg");
  await commit(tree, "-qm", "track cfg");
  unlinkSync(join(tree, "cfg"));
  write(join(tree, "cfg", "x"), "nested\n");
  await git(tree, "add", "-A");
  const manifest = await baseline(dir, tree);

  const result = await run(0, ["index", tree, "--baseline", manifest, "--base", "HEAD"]);
  assert.match(result.stdout, /^paths 4 · matches /m);
});

test("index refuses a pruned or unmeasured path and a manifest of another tree", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  await seededRepo(tree);
  write(join(tree, "dist", "out.js"), "built\n");
  await git(tree, "add", "-f", "dist/out.js");
  const pruned = join(dir, "pruned.json");
  await run(0, ["baseline", tree, "--out", pruned, "--prune", "dist"]);
  assert.match((await run(1, ["index", tree, "--baseline", pruned])).stderr, /^pruned path in the index: dist\/out\.js$/m);

  await commit(tree, "-qm", "track dist");
  await git(tree, "rm", "-q", "dist/out.js");
  await run(0, ["baseline", tree, "--out", pruned, "--prune", "dist"]);
  assert.strictEqual(
    (await run(1, ["index", tree, "--baseline", pruned, "--base", "HEAD"])).stderr,
    "pruned path tracked in HEAD: dist/out.js\n",
  );

  write(join(tree, "src", "late.ts"), "export const late = 1;\n");
  await git(tree, "add", "src/late.ts");
  assert.strictEqual(
    (await run(1, ["index", tree, "--baseline", pruned])).stderr,
    "index path the manifest never measured: src/late.ts\n",
  );

  const other = path("other");
  await seededRepo(other);
  const foreign = await baseline(dir, other);
  assert.match((await run(2, ["index", tree, "--baseline", foreign])).stderr, /^the manifest measured .*other, not .*tree$/m);

  const loose = path("loose");
  write(join(loose, "a.txt"), "a\n");
  assert.match((await run(2, ["index", loose, "--baseline", pruned])).stderr, /is not the top level of a Git checkout/);
  assert.match((await run(2, ["index", join(tree, "src"), "--baseline", pruned])).stderr, /is not the top level of a Git checkout/);
  assert.match((await run(2, ["index", tree, "--baseline", pruned, "--base", "nope"])).stderr, /git ls-tree .* failed/);
  assert.match((await run(2, ["index", tree, "--baseline", pruned, "--surface", "src"])).stderr, /index does not take --surface/);
});

test("index refuses a manifest of its tree measured without the git-ignore filter", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  write(join(tree, "src", "app.ts"), "export const app = 1;\n");
  const manifest = await baseline(dir, tree);
  await git(tree, "init", "-q");
  await git(tree, "add", "-A");

  assert.strictEqual(
    (await run(2, ["index", tree, "--baseline", manifest])).stderr,
    `the manifest measured ${tree} without its git-ignore filter\n`,
  );
});

test("index refuses an index holding an unmerged path", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  await seededRepo(tree);
  write(join(tree, "src", "app.ts"), "export const app = 2;\n");
  await commit(tree, "-qam", "theirs");
  write(join(tree, "src", "app.ts"), "export const app = 3;\n");
  await commit(tree, "-qam", "ours");
  await git(tree, "read-tree", "-m", "HEAD~2", "HEAD", "HEAD~1");
  const manifest = await baseline(dir, tree);

  assert.strictEqual((await run(1, ["index", tree, "--baseline", manifest])).stderr, "the index holds an unmerged path: src/app.ts\n");
});

test("index refuses an intent-to-add path the commit would omit", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  await seededRepo(tree);
  write(join(tree, "src", "__init__.py"), "");
  await git(tree, "add", "-N", "src/__init__.py");
  const manifest = await baseline(dir, tree);

  assert.strictEqual(
    (await run(1, ["index", tree, "--baseline", manifest, "--base", "HEAD"])).stderr,
    "intent-to-add path the commit would omit: src/__init__.py\n",
  );
});

test("index accepts a case-only rename and a base path under a symlinked directory", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  await seededRepo(tree);
  write(join(tree, "lib", "a.txt"), "a\n");
  await git(tree, "add", "lib/a.txt");
  await commit(tree, "-qm", "track lib");
  await git(tree, "mv", "src/app.ts", "src/App.ts");
  rmSync(join(tree, "lib"), { recursive: true });
  write(join(tree, "vendor", "a.txt"), "a\n");
  symlinkSync("vendor", join(tree, "lib"));
  await git(tree, "add", "-A");
  const manifest = await baseline(dir, tree);

  const result = await run(0, ["index", tree, "--baseline", manifest, "--base", "HEAD"]);
  assert.match(result.stdout, /^paths 5 · matches /m);
});

test("index takes the staged executable bit from the owner's permission, as Git does", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  await seededRepo(tree);
  write(join(tree, "tool.sh"), "#!/bin/sh\n");
  chmodSync(join(tree, "tool.sh"), 0o654);
  await git(tree, "add", "tool.sh");
  assert.match(await git(tree, "ls-files", "-s", "tool.sh"), /^100644 /);
  const manifest = await baseline(dir, tree);

  await run(0, ["index", tree, "--baseline", manifest, "--base", "HEAD"]);
  chmodSync(join(tree, "tool.sh"), 0o650);
  const refused = await run(1, ["index", tree, "--baseline", manifest, "--base", "HEAD"]);
  assert.strictEqual(refused.stderr, "tree changed since the manifest: tool.sh\n");
});

test("check --out writes the manifest baseline would write for the tree it measured", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  await seededRepo(tree);
  const reference = await baseline(dir, tree);
  write(join(tree, "src", "app.ts"), "export const app = 2;\n");
  await git(tree, "rm", "-q", "--cached", "local.env");
  const next = join(dir, "next.json");

  const result = await run(0, ["check", tree, "--baseline", reference, "--surface", ".", "--prune", "dist", "--out", next]);
  assert.match(result.stdout, /^modified src\/app\.ts$/m);
  assert.match(result.stdout, /^delta 1 · escapes 0$/m, "the kept measure of local.env reads no delta");
  assert.match(result.stdout, /^paths 2$/m, "the written manifest drops local.env, now ignored and untracked");
  const fresh = join(dir, "fresh.json");
  await run(0, ["baseline", tree, "--out", fresh, "--prune", "dist"]);
  assert.deepStrictEqual(JSON.parse(readFileSync(next, "utf8")), JSON.parse(readFileSync(fresh, "utf8")));

  write(join(tree, "notes.md"), "outside the surface\n");
  const refused = join(dir, "refused.json");
  await run(1, ["check", tree, "--baseline", next, "--surface", "src", "--out", refused]);
  assert.ok(!existsSync(refused), "a refused check writes no manifest");
  assert.match((await run(2, ["baseline", tree, "--out", refused, "--surface", "src"])).stderr, /baseline does not take --surface/);
});

async function supplementCase(...excludes: readonly string[]) {
  const { dir, path } = newCase();
  const tree = path("tree");
  write(join(tree, ".gitignore"), "local.env\ncache\n");
  write(join(tree, "src", "app.ts"), "export const app = 1;\n");
  symlinkSync("app.ts", join(tree, "src", "link.ts"));
  await git(tree, "init", "-q");
  await git(tree, "add", "-A");
  await commit(tree, "-qm", "seed");
  write(join(tree, "local.env"), "SECRET=1\n");
  symlinkSync("local.env", join(tree, "cache"));
  write(join(tree, "node_modules", "dep", "index.js"), "x\n");
  write(join(tree, "out", "report.txt"), "pruned\n");
  for (const file of ["local.env", "node_modules/dep/index.js", "out/report.txt"]) chmodSync(join(tree, file), 0o644);
  chmodSync(join(tree, "node_modules/dep"), 0o755);
  const manifest = await baseline(dir, tree, ["--prune", "out"]);
  const supplement = path("supplement.json");
  const written = await run(0, [
    "supplement", tree, "--baseline", manifest, "--out", supplement,
    ...[".git", ...excludes].flatMap((exclude) => ["--exclude", exclude]),
  ]);
  const verify = (status: number) => run(status, ["verify", tree, "--baseline", manifest, "--supplement", supplement]);
  return { dir, tree, manifest, supplement, written, verify };
}

test("supplement records every path and mode the manifest omits, and verify accepts the unchanged tree", async () => {
  const { tree, manifest, supplement, written, verify } = await supplementCase();
  const { entries } = JSON.parse(readFileSync(supplement, "utf8"));
  const mode = (path: string) => lstatSync(join(tree, path)).mode & 0o7777;
  const hash = (body: string) => createHash("sha256").update(body).digest("hex");
  assert.deepStrictEqual(entries, {
    cache: { t: "l", h: hash("local.env"), mode: mode("cache") },
    "local.env": { t: "f", h: hash("SECRET=1\n"), mode: 0o644 },
    node_modules: { t: "d", mode: mode("node_modules") },
    "node_modules/dep": { t: "d", mode: mode("node_modules/dep") },
    "node_modules/dep/index.js": { t: "f", h: hash("x\n"), mode: 0o644 },
    out: { t: "d", mode: mode("out") },
    "out/report.txt": { t: "f", h: hash("pruned\n"), mode: 0o644 },
    src: { t: "d", mode: mode("src") },
    "src/link.ts": { t: "l", h: hash("app.ts"), mode: mode("src/link.ts") },
  });
  assert.deepStrictEqual(Object.keys(JSON.parse(readFileSync(manifest, "utf8")).entries), [
    ".gitignore", "src/app.ts", "src/link.ts",
  ]);
  assert.strictEqual(written.stdout, `supplement ${tree} -> ${supplement}\npaths 9\n`);
  const verified = await verify(0);
  assert.strictEqual(verified.stdout, "delta 0\n");
  assert.strictEqual(verified.stderr, "");
});

for (const [change, expected, edit] of [
  ["a changed ignored file", ["modified local.env"], (tree: string) => writeFileSync(join(tree, "local.env"), "SECRET=2\n")],
  ["a changed node_modules file", ["modified node_modules/dep/index.js"], (tree: string) =>
    writeFileSync(join(tree, "node_modules/dep/index.js"), "y\n")],
  ["a changed --prune path", ["modified out/report.txt"], (tree: string) => writeFileSync(join(tree, "out/report.txt"), "later\n")],
  ["a permission-only change to an ignored file", ["modified local.env"], (tree: string) => chmodSync(join(tree, "local.env"), 0o600)],
  ["a permission-only change to a directory", ["modified node_modules/dep"], (tree: string) =>
    chmodSync(join(tree, "node_modules/dep"), 0o700)],
  ["a changed ignored symlink target", ["modified cache"], (tree: string) => {
    unlinkSync(join(tree, "cache"));
    symlinkSync("src", join(tree, "cache"));
  }],
  ["an ignored file replaced by a symlink to the same bytes", ["modified local.env", "added    node_modules/env"], (tree: string) => {
    renameSync(join(tree, "local.env"), join(tree, "node_modules/env"));
    symlinkSync("node_modules/env", join(tree, "local.env"));
  }],
  ["an appeared pruned path", ["added    node_modules/dep/extra.js"], (tree: string) =>
    write(join(tree, "node_modules/dep/extra.js"), "z\n")],
  ["an appeared path holding a newline", ["added    node_modules/a\nb"], (tree: string) =>
    write(join(tree, "node_modules/a\nb"), "z\n")],
  ["an appeared empty directory", ["added    out/empty"], (tree: string) => mkdirSync(join(tree, "out/empty"))],
  ["an appeared path the manifest would measure", ["added    src/new.ts"], (tree: string) => write(join(tree, "src/new.ts"), "n\n")],
  ["a disappeared ignored file", ["deleted  local.env"], (tree: string) => unlinkSync(join(tree, "local.env"))],
  ["a set-user-ID bit on an ignored file", ["modified local.env"], (tree: string) => chmodSync(join(tree, "local.env"), 0o4644)],
  ["a measured file replaced by a directory", ["added    src/app.ts"], (tree: string) => {
    unlinkSync(join(tree, "src/app.ts"));
    mkdirSync(join(tree, "src/app.ts"));
  }],
  ["a measured symlink replaced by a file", ["modified src/link.ts"], (tree: string) => {
    unlinkSync(join(tree, "src/link.ts"));
    writeFileSync(join(tree, "src/link.ts"), "app.ts");
  }],
] as const) {
  test(`verify refuses ${change}`, async () => {
    const { tree, supplement, verify } = await supplementCase();
    edit(tree);
    const refused = await verify(1);
    assert.strictEqual(refused.stdout, `${[...expected, `delta ${expected.length}`].join("\n")}\n`);
    assert.strictEqual(refused.stderr, `paths the manifest omits changed since ${supplement}: ${expected.length}\n`);
  });
}

test("index refuses a link target outside UTF-8 that decodes to the measured one", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  const link = join(tree, "link");
  write(join(tree, "app.ts"), "a\n");
  symlinkSync("\ufffd", link);
  await git(tree, "init", "-q");
  const manifest = await baseline(dir, tree);
  unlinkSync(link);
  symlinkSync(Buffer.from([0xff]), link);
  await git(tree, "add", "-A");
  const refused = await run(2, ["index", tree, "--baseline", manifest]);
  assert.strictEqual(refused.stderr, `cannot measure ${link}: its link target is not valid UTF-8\n`);
});

test("verify refuses an ignored symlink target that differs only in bytes outside UTF-8", async () => {
  const { tree, manifest, supplement, verify } = await supplementCase();
  const link = join(tree, "cache");
  const retarget = (byte: number) => {
    unlinkSync(link);
    symlinkSync(Buffer.from([0x74, byte]), link);
  };
  retarget(0xff);
  await run(0, ["supplement", tree, "--baseline", manifest, "--out", supplement, "--exclude", ".git"]);
  retarget(0xfe);
  assert.strictEqual((await verify(1)).stdout, "modified cache\ndelta 1\n");
});

test("supplement without exclusions covers Git state, a FIFO and a socket", async () => {
  const { tree, manifest, supplement, verify } = await supplementCase();
  const nodeModules = join(tree, "node_modules");
  assert.strictEqual((await exec("mkfifo", [join(nodeModules, "pipe")], { encoding: "utf8" })).status, 0);
  const listen = 'require("node:net").createServer().listen("socket", () => process.exit(0))';
  assert.strictEqual((await exec(process.execPath, ["-e", listen], { cwd: nodeModules, encoding: "utf8" })).status, 0);
  await run(0, ["supplement", tree, "--baseline", manifest, "--out", supplement]);
  const { excludes, entries } = JSON.parse(readFileSync(supplement, "utf8"));
  assert.deepStrictEqual(excludes, []);
  for (const [name, t] of [["pipe", "p"], ["socket", "s"]]) {
    const mode = lstatSync(join(nodeModules, name)).mode & 0o7777;
    assert.deepStrictEqual(entries[`node_modules/${name}`], { t, mode });
  }
  await verify(0);

  const config = join(tree, ".git", "config");
  writeFileSync(config, `${readFileSync(config, "utf8")}# later\n`);
  unlinkSync(join(nodeModules, "pipe"));
  writeFileSync(join(nodeModules, "pipe"), "");
  unlinkSync(join(nodeModules, "socket"));
  assert.strictEqual(
    (await verify(1)).stdout,
    "modified .git/config\nmodified node_modules/pipe\ndeleted  node_modules/socket\ndelta 3\n",
  );
});

test("verify exits 2 when a file cannot take its whole result, even one that also takes stderr", async () => {
  const { dir, tree, manifest, supplement, verify } = await supplementCase();
  const file = join(dir, "result");
  const limited = async (script: string) => {
    const result = await exec(
      "bash",
      [
        "--norc", "-c", script, file,
        process.execPath, SCRIPT, "verify", tree, "--baseline", manifest, "--supplement", supplement,
      ],
      { env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: "1" }, encoding: "utf8", timeout: 60_000 },
    );
    assert.strictEqual(result.status, 2, result.stderr);
    return result;
  };
  const refused = /^worktree-merge failed: EFBIG: /;
  assert.match((await limited('ulimit -f 0; "$@" >"$0"')).stderr, refused);
  assert.strictEqual(readFileSync(file, "utf8"), "");

  for (let index = 0; index < 100; index++) write(join(tree, "node_modules", "dep", `added-${index}.js`), "");
  const { stdout } = await verify(1);
  assert.match((await limited('ulimit -f 1; "$@" >"$0"')).stderr, refused);
  assert.strictEqual(readFileSync(file, "utf8"), stdout.slice(0, 1024));
  await limited('ulimit -f 1; "$@" >"$0" 2>&1');
  assert.strictEqual(readFileSync(file, "utf8"), stdout.slice(0, 1024));
});

test("verify keeps its exit status when its reader closes early", async () => {
  const { tree, manifest, supplement } = await supplementCase();
  const unread = async (status: number) => {
    const result = await exec(
      "bash",
      [
        "--norc", "-c", '"$@" | true; exit "${PIPESTATUS[0]}"', "bash",
        process.execPath, SCRIPT, "verify", tree, "--baseline", manifest, "--supplement", supplement,
      ],
      { encoding: "utf8", timeout: 60_000 },
    );
    assert.strictEqual(result.status, status, result.stderr);
    return result.stderr;
  };
  assert.strictEqual(await unread(0), "");
  writeFileSync(join(tree, "local.env"), "SECRET=2\n");
  assert.strictEqual(await unread(1), `paths the manifest omits changed since ${supplement}: 1\n`);
});

test("a result that cannot be written exits 2, or 1 after a surface escape or once the command changed files", async () => {
  const { dir, tree, manifest, supplement } = await supplementCase();
  const discarded = join(dir, "discarded");
  mkdirSync(discarded);
  write(join(tree, "new.ts"), "");
  const out = join(dir, "out.json");
  const cases: readonly (readonly [number, ...string[]])[] = [
    [2, "baseline", tree, "--out", out],
    [2, "check", tree, "--baseline", manifest, "--surface", "."],
    [1, "check", tree, "--baseline", manifest, "--surface", "src"],
    [2, "supplement", tree, "--baseline", manifest, "--out", out],
    [2, "verify", tree, "--baseline", manifest, "--supplement", supplement],
    [1, "discard", discarded],
  ];
  for (const [status, ...args] of cases) {
    const result = await exec(
      "bash",
      ["--norc", "-c", '"$@" 1</dev/null', "bash", process.execPath, SCRIPT, ...args],
      { encoding: "utf8", timeout: 60_000 },
    );
    assert.strictEqual(result.status, status, `${args[0]}: ${result.stderr}`);
    assert.match(result.stderr, /^worktree-merge failed: EBADF: [^\n]*\n$/m, args[0]);
  }
});

test("index and verify name a proof file as it was given", async () => {
  const { tree, manifest, supplement } = await supplementCase();
  const [givenManifest, givenSupplement] = [manifest, supplement].map((file) => relative(process.cwd(), file));
  const { stdout } = await run(0, ["index", tree, "--baseline", givenManifest]);
  assert.ok(stdout.endsWith(` · matches ${givenManifest}\n`), stdout);
  writeFileSync(join(tree, "local.env"), "SECRET=2\n");
  const { stderr } = await run(1, ["verify", tree, "--baseline", manifest, "--supplement", givenSupplement]);
  assert.strictEqual(stderr, `paths the manifest omits changed since ${givenSupplement}: 1\n`);
});

test("--out follows symlinks before .. in every command that writes one", async () => {
  const { dir, tree, manifest } = await supplementCase();
  const child = join(dir, "far", "child");
  mkdirSync(child, { recursive: true });
  symlinkSync(child, join(dir, "link"));
  const unrelated = join(dir, "proof.json");
  writeFileSync(unrelated, "unrelated\n");
  const out = `${dir}/link/../proof.json`;
  const cases: readonly (readonly string[])[] = [
    ["baseline", tree],
    ["check", tree, "--baseline", manifest, "--surface", "."],
    ["supplement", tree, "--baseline", manifest],
  ];
  for (const args of cases) {
    const { stdout } = await run(0, [...args, "--out", out]);
    assert.ok(stdout.includes(` -> ${out}\n`), stdout);
    assert.strictEqual(readFileSync(unrelated, "utf8"), "unrelated\n");
    JSON.parse(readFileSync(join(dir, "far", "proof.json"), "utf8"));
    unlinkSync(join(dir, "far", "proof.json"));
  }
});

test("verify refuses a manifest whose bytes changed while its content did not", async () => {
  const { manifest, verify } = await supplementCase();
  writeFileSync(manifest, `${readFileSync(manifest, "utf8")}\n`);
  assert.match((await verify(2)).stderr, /not written for these manifest bytes/);
});

test("supplement and verify take the manifest's digest from the bytes they parsed", async () => {
  const { dir, tree, manifest, supplement } = await supplementCase();
  const saved = readFileSync(manifest);
  const replacing = withFilesystemHook(dir, `
const { readFileSync, writeFileSync } = fs;
fs.readFileSync = (path, ...args) => {
  const read = readFileSync(path, ...args);
  if (path === ${JSON.stringify(manifest)}) writeFileSync(path, ${JSON.stringify(`${saved}\n`)});
  return read;
};
`);
  const out = join(dir, "replaced.json");
  await run(0, ["supplement", tree, "--baseline", manifest, "--out", out, "--exclude", ".git"], replacing);
  assert.strictEqual(JSON.parse(readFileSync(out, "utf8")).manifest, createHash("sha256").update(saved).digest("hex"));
  writeFileSync(manifest, saved);
  await run(0, ["verify", tree, "--baseline", manifest, "--supplement", supplement], replacing);
});

test("supplement refuses to write over its manifest, even through a link that appears right before the write", async () => {
  const { dir, tree, manifest } = await supplementCase();
  const saved = readFileSync(manifest);
  const alias = join(dir, "alias.json");
  symlinkSync(manifest, alias);
  const late = join(dir, "late.json");
  const linking = withFilesystemHook(dir, `
const { openSync, symlinkSync } = fs;
fs.openSync = (path, ...args) => {
  if (path === ${JSON.stringify(late)}) symlinkSync(${JSON.stringify(manifest)}, path);
  return openSync(path, ...args);
};
`);
  for (const [out, env] of [[manifest], [alias], [late, linking]] as const) {
    const refused = await run(2, ["supplement", tree, "--baseline", manifest, "--out", out, "--exclude", ".git"], env);
    assert.strictEqual(refused.stderr, `--out is the manifest: ${out}\n`);
    assert.deepStrictEqual(readFileSync(manifest), saved);
  }
});

test("verify applies the exclusions the supplement recorded, including output that did not exist yet", async () => {
  const { dir, tree, manifest, verify } = await supplementCase("./node_modules/.cache/", "dist");
  write(join(tree, "node_modules", ".cache", "state"), "tool output\n");
  mkdirSync(join(tree, "dist"));
  write(join(tree, "dist", "app.js"), "built\n");
  await verify(0);

  write(join(tree, "src", "dist", "app.js"), "nested\n");
  assert.match((await verify(1)).stdout, /^added {4}src\/dist\/app\.js$/m);

  const args = ["supplement", tree, "--baseline", manifest, "--out", join(dir, "refused.json"), "--exclude"];
  assert.match((await run(2, [...args, "."])).stderr, /exclude covers the whole tree/);
  assert.match((await run(2, [...args, "../elsewhere"])).stderr, /exclude outside the root/);
  assert.ok(!existsSync(join(dir, "refused.json")));
});

test("verify ignores a new directory only while it holds nothing but the way to an exclusion", async () => {
  const { tree, verify } = await supplementCase("packages/app/build/reports", "src/app.ts/out");
  write(join(tree, "packages", "app", "build", "reports", "index.html"), "report\n");
  assert.match((await verify(0)).stdout, /^delta 0$/m);

  write(join(tree, "packages", "app", "stray.txt"), "stray\n");
  assert.strictEqual(
    (await verify(1)).stdout,
    "added    packages\nadded    packages/app\nadded    packages/app/stray.txt\ndelta 3\n",
  );
  unlinkSync(join(tree, "packages", "app", "stray.txt"));
  await verify(0);

  unlinkSync(join(tree, "src", "app.ts"));
  write(join(tree, "src", "app.ts", "out", "log"), "output\n");
  assert.strictEqual((await verify(1)).stdout, "added    src/app.ts\ndelta 1\n");
});

test("supplement and verify refuse an unreadable ignored path", { skip: process.getuid?.() === 0 && "root ignores file modes" }, async () => {
  const { dir, tree, manifest, verify } = await supplementCase();
  for (const target of ["local.env", "node_modules/dep"]) {
    const { mode } = lstatSync(join(tree, target));
    chmodSync(join(tree, target), 0o000);
    try {
      const out = join(dir, "unreadable.json");
      const refused = await run(2, ["supplement", tree, "--baseline", manifest, "--out", out, "--exclude", ".git"]);
      assert.ok(refused.stderr.startsWith(`cannot measure ${join(tree, target)}: `), refused.stderr);
      assert.ok(!existsSync(out));
      assert.ok((await verify(2)).stderr.startsWith(`cannot measure ${join(tree, target)}: `));
    } finally {
      chmodSync(join(tree, target), mode & 0o7777);
    }
  }
  await verify(0);
});

test("supplement and verify count a path that disappears during the walk as absent", async () => {
  for (const [reader, call, target, lost] of [
    ["lstatSync", 1, "local.env", ["local.env"]],
    ["openSync", 1, "local.env", ["local.env"]],
    ["readlinkSync", 1, "cache", ["cache"]],
    ["readdirSync", 1, "node_modules/dep", ["node_modules/dep", "node_modules/dep/index.js"]],
    ["lstatSync", 2, "local.env", ["local.env"]],
    ["lstatSync", 2, "node_modules/dep", ["node_modules/dep", "node_modules/dep/index.js"]],
  ] as const) {
    const { dir, tree, manifest, supplement } = await supplementCase();
    const recorded = Object.keys(JSON.parse(readFileSync(supplement, "utf8")).entries);
    const full = join(tree, target);
    const aside = join(dir, "aside");
    const vanishing = withFilesystemHook(dir, `
const { ${reader}: read, renameSync } = fs;
let calls = 0;
fs.${reader} = (path, ...args) => {
  if (path === ${JSON.stringify(full)} && ++calls === ${call}) renameSync(path, ${JSON.stringify(aside)});
  return read(path, ...args);
};
`);
    const verified = await run(1, ["verify", tree, "--baseline", manifest, "--supplement", supplement], vanishing);
    assert.strictEqual(
      verified.stdout, [...lost.map((path) => `deleted  ${path}`), `delta ${lost.length}`, ""].join("\n"), `${reader} ${call}`,
    );
    renameSync(aside, full);
    const out = join(dir, "vanishing.json");
    await run(0, ["supplement", tree, "--baseline", manifest, "--out", out, "--exclude", ".git"], vanishing);
    assert.deepStrictEqual(
      Object.keys(JSON.parse(readFileSync(out, "utf8")).entries),
      recorded.filter((path) => !(lost as readonly string[]).includes(path)),
      `${reader} ${call}`,
    );
  }
});

test("verify refuses a path whose type or mode changed during the walk", async () => {
  const changed = "its type or mode changed during the walk\n";
  for (const [reader, read, target, replace, reason] of [
    ["openSync", "local.env", "local.env", "symlinkSync(aside, target)", "ELOOP: "],
    ["readdirSync", "node_modules/dep", "node_modules/dep", "symlinkSync(aside, target)", changed],
    ["openSync", "local.env", "local.env", 'execFileSync("mkfifo", [target])', changed],
    ["openSync", "local.env", "local.env", 'writeFileSync(target, "SECRET=1\\n", { mode: 0o600 })', changed],
    ["lstatSync", "node_modules/dep/index.js", "node_modules/dep", 'writeFileSync(target, "")', changed],
  ] as const) {
    const { dir, tree, manifest, supplement } = await supplementCase();
    const full = join(tree, target);
    const swapped = withFilesystemHook(dir, `
import { execFileSync } from "node:child_process";
const { ${reader}: read, renameSync, symlinkSync, writeFileSync } = fs;
const target = ${JSON.stringify(full)};
const aside = ${JSON.stringify(join(dir, "aside"))};
let original = true;
fs.${reader} = (path, ...args) => {
  if (original && path === ${JSON.stringify(join(tree, read))}) {
    original = false;
    renameSync(target, aside);
    ${replace};
  }
  return read(path, ...args);
};
`);
    const refused = await run(2, ["verify", tree, "--baseline", manifest, "--supplement", supplement], swapped);
    assert.ok(refused.stderr.startsWith(`cannot measure ${full}: ${reason}`), refused.stderr);
  }
});

test("supplement and verify refuse a listed name outside UTF-8, even beside the name it decodes to", async () => {
  const { dir, tree, manifest } = await supplementCase();
  const parent = join(tree, "node_modules", "dep");
  write(join(parent, "\ufffd.js"), "twin\n");
  const supplement = join(dir, "twin.json");
  await run(0, ["supplement", tree, "--baseline", manifest, "--out", supplement, "--exclude", ".git"]);
  const undecoded = withFilesystemHook(dir, `
const { readdirSync } = fs;
const invalid = Buffer.from([0xff, 0x2e, 0x6a, 0x73]);
fs.readdirSync = (path, ...args) =>
  path === ${JSON.stringify(parent)} ? [...readdirSync(path, ...args), invalid] : readdirSync(path, ...args);
`);
  const out = join(dir, "undecoded.json");
  for (const args of [
    ["supplement", tree, "--baseline", manifest, "--out", out, "--exclude", ".git", "--exclude", "node_modules/dep/\ufffd.js"],
    ["verify", tree, "--baseline", manifest, "--supplement", supplement],
  ]) {
    const refused = await run(2, args, undecoded);
    assert.strictEqual(refused.stderr, `cannot measure ${join(parent, "\ufffd.js")}: its name is not valid UTF-8\n`);
  }
  assert.ok(!existsSync(out));
});

test("verify refuses a malformed supplement and one written for another manifest or tree", async () => {
  const { dir, tree, manifest, supplement, verify } = await supplementCase();
  const saved = readFileSync(supplement, "utf8");
  for (const breakIt of [
    (parsed: any) => { parsed.version = 2; },
    (parsed: any) => { delete parsed.manifest; },
    ...["", ".", "../outside", "/outside", "dist/"].map((exclude) => (parsed: any) => { parsed.excludes = [exclude]; }),
    (parsed: any) => { delete parsed.excludes; },
    (parsed: any) => { parsed.entries = []; },
    ...["", ".", "../outside", "/outside", "dist/"].map((path) => (parsed: any) => {
      parsed.entries[path] = parsed.entries["local.env"];
    }),
    (parsed: any) => { delete parsed.entries["local.env"].h; },
    (parsed: any) => { parsed.entries["local.env"].h = ""; },
    (parsed: any) => { parsed.entries["local.env"].h = [parsed.entries["local.env"].h]; },
    (parsed: any) => { delete parsed.entries.cache.h; },
    (parsed: any) => { delete parsed.entries["node_modules/dep"].mode; },
    (parsed: any) => { parsed.entries["local.env"].t = "x"; },
  ]) {
    const parsed = JSON.parse(saved);
    breakIt(parsed);
    writeFileSync(supplement, JSON.stringify(parsed));
    assert.match((await verify(2)).stderr, /not a worktree-merge supplement/, String(breakIt));
  }
  writeFileSync(supplement, saved.slice(0, -10));
  assert.match((await verify(2)).stderr, /cannot read supplement/);
  writeFileSync(supplement, readFileSync(manifest));
  assert.match((await verify(2)).stderr, /not a worktree-merge supplement/);
  writeFileSync(supplement, saved);

  const other = join(dir, "other.json");
  await run(0, ["baseline", tree, "--out", other]);
  const verifyArgs = (root: string, file: string) => ["verify", root, "--baseline", file, "--supplement", supplement];
  assert.match((await run(2, verifyArgs(tree, other))).stderr, /not written for these manifest bytes/);

  const copy = join(dir, "copy");
  cpSync(tree, copy, { recursive: true, verbatimSymlinks: true });
  assert.match((await run(2, verifyArgs(copy, manifest))).stderr, /the manifest measured/);
  assert.match(
    (await run(2, ["supplement", copy, "--baseline", manifest, "--out", join(dir, "copy.json")])).stderr,
    /the manifest measured/,
  );
  await verify(0);
});

test("supplement hashes a file spanning several read chunks and keeps collision filenames", async () => {
  const { tree, manifest, supplement } = await supplementCase();
  const body = "0123456789abcdef".repeat(20_000);
  writeFileSync(join(tree, "local.env"), body);
  write(join(tree, "__proto__"), "own\n");
  await run(0, ["supplement", tree, "--baseline", manifest, "--out", supplement, "--exclude", ".git"]);
  const { entries } = JSON.parse(readFileSync(supplement, "utf8"));
  assert.strictEqual(entries["local.env"].h, createHash("sha256").update(body).digest("hex"));
  assert.ok(Object.hasOwn(entries, "__proto__"));
  await run(0, ["verify", tree, "--baseline", manifest, "--supplement", supplement]);
  writeFileSync(join(tree, "local.env"), `${body.slice(0, -1)}X`);
  assert.match((await run(1, ["verify", tree, "--baseline", manifest, "--supplement", supplement])).stdout, /^modified local\.env$/m);
});

test("baseline saves a root __proto__ file as an own entry with its content hash", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  const bytes = Buffer.from([0, 255, 10, 128, 65]);
  mkdirSync(tree);
  writeFileSync(join(tree, "__proto__"), bytes);
  chmodSync(join(tree, "__proto__"), 0o1640);

  const manifest = JSON.parse(readFileSync(await baseline(dir, tree), "utf8"));
  assert.strictEqual(manifest.version, 3);
  assert.ok(Object.hasOwn(manifest.entries, "__proto__"));
  assert.deepStrictEqual(manifest.entries["__proto__"], {
    t: "f",
    h: createHash("sha256").update(bytes).digest("hex"),
    mode: 0o1640,
  });
});

for (const producer of ["baseline", "check --out"]) {
  for (const name of ["__proto__", "constructor"]) {
    for (const operation of ["added", "deleted"]) {
      test(`${producer} reload classifies a root ${name} file as ${operation}`, async () => {
        const { dir } = newCase();
        const { shared, worktree } = seededPair(dir);
        if (operation === "deleted") write(join(shared, name), "baseline bytes\n");
        let manifest = await baseline(dir, shared);
        if (producer === "check --out") {
          const next = join(dir, "next.json");
          await run(0, ["check", shared, "--baseline", manifest, "--surface", ".", "--out", next]);
          manifest = next;
        }
        if (operation === "added") write(join(worktree, name), "worker bytes\n");

        const result = await run(0, ["check", worktree, "--baseline", manifest, "--surface", "."]);
        assert.strictEqual(result.stdout, `${operation.padEnd(8)} ${name}\ndelta 1 · escapes 0\n`);
      });
    }
  }
}

test("check reports a worker-only root __proto__ file outside src as an escape", async () => {
  const { dir } = newCase();
  const { shared, worktree } = seededPair(dir);
  const manifest = await baseline(dir, shared);
  write(join(worktree, "__proto__"), "worker output\n");

  const result = await run(1, ["check", worktree, "--baseline", manifest, "--surface", "src"]);
  assert.strictEqual(result.stdout, "added    __proto__  ESCAPE\ndelta 1 · escapes 1\n");
  assert.strictEqual(result.stderr, "surface escape: __proto__\n");
});

test("check --out preserves collision filenames and matches a fresh baseline with identical prunes", async () => {
  const { dir, path } = newCase();
  const tree = path("tree");
  write(join(tree, "__proto__"), "prototype bytes\n");
  write(join(tree, "constructor"), "constructor bytes\n");
  write(join(tree, "cache", "state"), "pruned\n");
  const reference = await baseline(dir, tree, ["--prune", "cache"]);
  const next = path("next.json");
  await run(0, ["check", tree, "--baseline", reference, "--surface", ".", "--out", next]);
  const fresh = path("fresh.json");
  await run(0, ["baseline", tree, "--out", fresh, "--prune", "cache"]);
  const parsed = JSON.parse(readFileSync(next, "utf8"));
  assert.deepStrictEqual(parsed, JSON.parse(readFileSync(fresh, "utf8")));
  assert.deepStrictEqual(Object.keys(parsed.entries).sort(), ["__proto__", "constructor"]);
  assert.ok(Object.hasOwn(parsed.entries, "__proto__"));
  assert.ok(Object.hasOwn(parsed.entries, "constructor"));
  assert.strictEqual(
    (await run(0, ["check", tree, "--baseline", next, "--surface", "."])).stdout,
    "delta 0 · escapes 0\n",
  );
});

for (const producer of ["baseline", "check --out"]) {
  test(`apply from ${producer} incorporates collision additions before receipt-gated removal`, async () => {
    const { dir } = newCase();
    const { shared, worktree } = seededPair(dir);
    const manifest = producer === "baseline" ? await baseline(dir, shared) : await checkedManifest(dir, shared);
    const receipt = join(dir, "receipt.json");
    const prototypeBytes = Buffer.from([0, 255, 10, 128, 65]);
    const constructorBytes = Buffer.from([255, 0, 66, 13, 10]);
    writeFileSync(join(worktree, "__proto__"), prototypeBytes);
    writeFileSync(join(worktree, "constructor"), constructorBytes);

    const result = await run(0, [
      "apply", worktree, "--baseline", manifest, "--into", shared,
      "--surface", "__proto__", "--surface", "constructor", "--receipt", receipt,
    ]);
    assert.deepStrictEqual(result.stdout.split("\n").slice(0, 4), [
      "added    __proto__", "added    constructor", "delta 2 · escapes 0", "applied 2 · verified",
    ]);
    assert.deepStrictEqual(readFileSync(join(shared, "__proto__")), prototypeBytes);
    assert.deepStrictEqual(readFileSync(join(shared, "constructor")), constructorBytes);
    assert.deepStrictEqual(JSON.parse(readFileSync(receipt, "utf8")), {
      version: 2,
      worktree,
      into: shared,
      verified: true,
      applied: [{ path: "__proto__", op: "added" }, { path: "constructor", op: "added" }],
    });

    unlinkSync(join(shared, "__proto__"));
    assert.strictEqual(
      (await run(1, ["remove", worktree, "--receipt", receipt])).stderr,
      "applied paths are no longer as recorded: __proto__\n",
    );
    assert.ok(existsSync(worktree));
    assert.deepStrictEqual(readFileSync(join(worktree, "__proto__")), prototypeBytes);
    writeFileSync(join(shared, "__proto__"), prototypeBytes);
    await run(0, ["remove", worktree, "--receipt", receipt]);
    assert.ok(!existsSync(worktree));
    assert.deepStrictEqual(readFileSync(join(shared, "__proto__")), prototypeBytes);
    assert.deepStrictEqual(readFileSync(join(shared, "constructor")), constructorBytes);
  });

  test(`apply from ${producer} records and incorporates a baseline constructor deletion`, async () => {
    const { dir } = newCase();
    const { shared, worktree } = seededPair(dir);
    write(join(shared, "constructor"), "baseline bytes\n");
    const manifest = producer === "baseline" ? await baseline(dir, shared) : await checkedManifest(dir, shared);
    const receipt = join(dir, "receipt.json");

    const result = await run(0, [
      "apply", worktree, "--baseline", manifest, "--into", shared,
      "--surface", "constructor", "--receipt", receipt,
    ]);
    assert.deepStrictEqual(result.stdout.split("\n").slice(0, 3), [
      "deleted  constructor", "delta 1 · escapes 0", "applied 1 · verified",
    ]);
    assert.ok(!existsSync(join(shared, "constructor")));
    const parsed = JSON.parse(readFileSync(receipt, "utf8"));
    assert.strictEqual(parsed.verified, true);
    assert.deepStrictEqual(parsed.applied, [{ path: "constructor", op: "deleted" }]);
    await run(0, ["remove", worktree, "--receipt", receipt]);
    assert.ok(!existsSync(worktree));
  });

  for (const name of ["__proto__", "constructor"]) {
    for (const refusal of ["escape", "added conflict", "modified conflict"]) {
      test(`apply from ${producer} refuses a ${name} ${refusal} before writes or a receipt`, async () => {
        const { dir } = newCase();
        const { shared, worktree } = seededPair(dir);
        if (refusal === "modified conflict") {
          for (const root of [shared, worktree]) write(join(root, name), "baseline bytes\n");
        }
        const manifest = producer === "baseline" ? await baseline(dir, shared) : await checkedManifest(dir, shared);
        const receipt = join(dir, "receipt.json");
        write(join(worktree, name), "worker bytes\n");
        write(join(worktree, "src", "app.ts"), "worker source\n");
        if (refusal !== "escape") write(join(shared, name), "concurrent bytes\n");

        const result = await run(1, [
          "apply", worktree, "--baseline", manifest, "--into", shared,
          "--surface", refusal === "escape" ? "src" : ".", "--receipt", receipt,
        ]);
        const op = refusal === "modified conflict" ? "modified" : "added";
        assert.ok(result.stdout.split("\n").includes(
          `${op.padEnd(8)} ${name}${refusal === "escape" ? "  ESCAPE" : ""}`,
        ));
        assert.match(result.stderr, refusal === "escape" ? /surface escape, nothing applied/ : /conflict, nothing applied/);
        assert.ok(!existsSync(receipt));
        assert.strictEqual(readFileSync(join(shared, "src", "app.ts"), "utf8"), "export const app = 1;\n");
        if (refusal === "escape") assert.ok(!existsSync(join(shared, name)));
        else assert.strictEqual(readFileSync(join(shared, name), "utf8"), "concurrent bytes\n");
        assert.strictEqual(readFileSync(join(worktree, name), "utf8"), "worker bytes\n");
      });
    }
  }
}

for (const producer of ["baseline", "check --out"]) {
  test(`index from ${producer} accepts exact measured collision filenames`, async () => {
    const { dir, path } = newCase();
    const tree = path("tree");
    await seededRepo(tree);
    for (const name of ["__proto__", "constructor"]) {
      writeFileSync(join(tree, name), Buffer.from([0, 255, 10, 128, 65]));
    }
    await git(tree, "add", "__proto__", "constructor");
    const manifest = producer === "baseline" ? await baseline(dir, tree) : await checkedManifest(dir, tree);

    const result = await run(0, ["index", tree, "--baseline", manifest, "--base", "HEAD"]);
    assert.strictEqual(result.stdout, `index ${tree}\npaths 5 · matches ${manifest}\n`);
    assert.strictEqual(result.stderr, "");
  });

  for (const name of ["__proto__", "constructor"]) {
    test(`index from ${producer} refuses an unmeasured collision filename ${name}`, async () => {
      const { dir, path } = newCase();
      const tree = path("tree");
      await seededRepo(tree);
      const manifest = producer === "baseline" ? await baseline(dir, tree) : await checkedManifest(dir, tree);
      write(join(tree, name), "added after measurement\n");
      await git(tree, "add", name);

      assert.strictEqual(
        (await run(1, ["index", tree, "--baseline", manifest])).stderr,
        `index path the manifest never measured: ${name}\n`,
      );
    });

    test(`index from ${producer} refuses changed bytes and a missing index entry for ${name}`, async () => {
      const { dir, path } = newCase();
      const tree = path("tree");
      await seededRepo(tree);
      write(join(tree, name), "measured bytes\n");
      await git(tree, "add", name);
      const manifest = producer === "baseline" ? await baseline(dir, tree) : await checkedManifest(dir, tree);
      write(join(tree, name), "later bytes\n");
      assert.strictEqual(
        (await run(1, ["index", tree, "--baseline", manifest])).stderr,
        `tree changed since the manifest: ${name}\n`,
      );

      write(join(tree, name), "measured bytes\n");
      await git(tree, "rm", "--cached", name);
      assert.strictEqual(
        (await run(1, ["index", tree, "--baseline", manifest])).stderr,
        `measured path absent from the index: ${name}\n`,
      );
    });
  }
}

});
