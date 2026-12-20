import { execFileSync } from "node:child_process";
import { cpSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { devNull } from "node:os";
import { dirname, isAbsolute, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const USAGE = "usage: node scripts/review-eval.ts build <case> <target> [--suite <dir>]";
const DEFAULT_SUITE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "tests", "evals", "review-code");
const BASE_BRANCH = "main";
const CHANGE_BRANCH = "change";
const CASE_ID = /^[a-z0-9][a-z0-9-]*$/;
const ORIGINS = ["planted", "harvested"] as const;
const VERDICTS = ["must-catch", "noise"] as const;
const ZONED_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/;

class Refused extends Error {}
class Unrunnable extends Error {}

interface Identity {
  readonly name: string;
  readonly email: string;
}

interface Suite {
  readonly author: Identity;
  readonly subject: string;
  readonly date: string;
}

interface Case {
  readonly subject: string;
  readonly body: string;
  readonly date: string;
  readonly deleted: readonly string[];
}

export interface RegistryEntry {
  readonly id: string;
  readonly file: string;
  readonly line: number;
  readonly problem: string;
  readonly breaks: string;
  readonly origin: (typeof ORIGINS)[number];
  readonly verdict: (typeof VERDICTS)[number];
}

export interface BuildRequest {
  readonly suite: string;
  readonly caseId: string;
  readonly target: string;
}

export interface BuildResult {
  readonly case: string;
  readonly target: string;
  readonly base: string;
  readonly head: string;
  readonly changedLines: number;
}

function errorCode(error: unknown): string {
  const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
  return code ?? (error instanceof Error ? error.message : String(error));
}

function readRecord(path: string): Record<string, unknown> {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new Unrunnable(`cannot read ${path}: ${errorCode(error)}`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Unrunnable(`${path} is not valid JSON`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Unrunnable(`${path} must hold a JSON object`);
  }
  return value as Record<string, unknown>;
}

function requiredText(source: Record<string, unknown>, key: string, path: string): string {
  const value = source[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new Unrunnable(`${path}: "${key}" must be a non-empty string`);
  }
  return value;
}

function requiredDate(source: Record<string, unknown>, path: string): string {
  const value = requiredText(source, "date", path);
  if (!ZONED_DATE.test(value) || Number.isNaN(Date.parse(value))) {
    throw new Unrunnable(`${path}: "date" must be an ISO date and time with a zone: ${value}`);
  }
  return value;
}

function readSuite(suiteDir: string): Suite {
  const path = join(suiteDir, "suite.json");
  const source = readRecord(path);
  const author = source.author;
  if (typeof author !== "object" || author === null || Array.isArray(author)) {
    throw new Unrunnable(`${path}: "author" must be an object`);
  }
  const identity = author as Record<string, unknown>;
  return {
    author: { name: requiredText(identity, "name", path), email: requiredText(identity, "email", path) },
    subject: requiredText(source, "subject", path),
    date: requiredDate(source, path),
  };
}

function treePath(value: unknown, path: string, field: string): string {
  if (typeof value !== "string" || value === "") throw new Unrunnable(`${path}: each ${field} must be a non-empty string`);
  const normalized = normalize(value);
  const segments = normalized.split(sep);
  if (isAbsolute(value) || normalized !== value || segments.includes("..") || segments[0] === "." || segments[0] === ".git") {
    throw new Unrunnable(`${path}: ${field} must be a plain path inside the tree: ${value}`);
  }
  return value;
}

function oneOf<T extends string>(source: Record<string, unknown>, key: string, allowed: readonly T[], path: string): T {
  const value = source[key];
  if (!allowed.includes(value as T)) throw new Unrunnable(`${path}: "${key}" must be one of ${allowed.join(", ")}`);
  return value as T;
}

export function readRegistry(suite: string, caseId: string): RegistryEntry[] {
  const path = join(resolve(suite), "cases", caseId, "registry.json");
  const entries = readRecord(path).entries;
  if (!Array.isArray(entries)) throw new Unrunnable(`${path}: "entries" must be an array`);
  const ids = new Set<string>();
  return entries.map(value => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Unrunnable(`${path}: each entry must be an object`);
    const source = value as Record<string, unknown>;
    const id = requiredText(source, "id", path);
    if (!CASE_ID.test(id) || ids.has(id)) throw new Unrunnable(`${path}: entry id must be unique lowercase letters, digits, and hyphens: ${id}`);
    ids.add(id);
    const line = source.line;
    if (typeof line !== "number" || !Number.isInteger(line) || line < 1) throw new Unrunnable(`${path}: entry ${id} needs a positive whole "line"`);
    return {
      id,
      file: treePath(source.file, path, `entry "file"`),
      line,
      problem: requiredText(source, "problem", path),
      breaks: requiredText(source, "breaks", path),
      origin: oneOf(source, "origin", ORIGINS, path),
      verdict: oneOf(source, "verdict", VERDICTS, path),
    };
  });
}

function readCase(caseDir: string): Case {
  const path = join(caseDir, "case.json");
  const source = readRecord(path);
  const body = source.body ?? "";
  if (typeof body !== "string") throw new Unrunnable(`${path}: "body" must be a string`);
  const deleted = source.delete ?? [];
  if (!Array.isArray(deleted)) throw new Unrunnable(`${path}: "delete" must be an array`);
  return {
    subject: requiredText(source, "subject", path),
    body,
    date: requiredDate(source, path),
    deleted: deleted.map(entry => treePath(entry, path, `"delete" entry`)),
  };
}

function isDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

function listFiles(root: string, prefix = ""): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
    const path = prefix === "" ? entry.name : join(prefix, entry.name);
    if (path === ".git") throw new Unrunnable(`${root} must not hold .git`);
    if (entry.isDirectory()) found.push(...listFiles(root, path));
    else if (entry.isFile()) found.push(path);
    else throw new Unrunnable(`unsupported entry in ${root}: ${path}`);
  }
  return found.sort();
}

function sameFile(left: string, right: string): boolean {
  return (lstatSync(left).mode & 0o111) === (lstatSync(right).mode & 0o111) && readFileSync(left).equals(readFileSync(right));
}

function checkChange(baseDir: string, overlayDir: string, overlay: readonly string[], deleted: readonly string[]): void {
  if (overlay.length === 0 && deleted.length === 0) throw new Unrunnable("case changes nothing");
  for (const path of deleted) {
    if (!isFile(join(baseDir, path)) && !isDirectory(join(baseDir, path))) {
      throw new Unrunnable(`"delete" path is missing from the base: ${path}`);
    }
  }
  for (const path of overlay) {
    const removed = deleted.find(entry => path === entry || path.startsWith(`${entry}${sep}`));
    if (removed !== undefined) throw new Unrunnable(`overlay file sits under a deleted path: ${path}`);
    if (isFile(join(baseDir, path)) && sameFile(join(baseDir, path), join(overlayDir, path))) {
      throw new Unrunnable(`overlay file equals its base file: ${path}`);
    }
  }
}

function checkRegistry(entries: readonly RegistryEntry[], baseDir: string, overlayDir: string, deleted: readonly string[]): void {
  for (const entry of entries) {
    const removed = deleted.some(path => entry.file === path || entry.file.startsWith(`${path}${sep}`));
    const source = [join(overlayDir, entry.file), ...(removed ? [] : [join(baseDir, entry.file)])].find(isFile);
    if (source === undefined) throw new Unrunnable(`registry entry ${entry.id} names a file the case head lacks: ${entry.file}`);
    const lines = readFileSync(source, "utf8").replace(/\n$/, "").split("\n").length;
    if (entry.line > lines) throw new Unrunnable(`registry entry ${entry.id} names line ${entry.line} of ${entry.file}, which has ${lines}`);
  }
}

function commitEnv(author: Identity, date: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("GIT_")) env[key] = value;
  }
  const stamp = `@${Math.floor(Date.parse(date) / 1000)} +0000`;
  return {
    ...env,
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_SYSTEM: devNull,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: author.name,
    GIT_AUTHOR_EMAIL: author.email,
    GIT_AUTHOR_DATE: stamp,
    GIT_COMMITTER_NAME: author.name,
    GIT_COMMITTER_EMAIL: author.email,
    GIT_COMMITTER_DATE: stamp,
  };
}

function git(target: string, env: NodeJS.ProcessEnv, args: readonly string[]): string {
  try {
    return execFileSync("git", ["-C", target, "-c", "commit.gpgsign=false", ...args], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      maxBuffer: Infinity,
    }).trim();
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr?.trim().split("\n")[0];
    throw new Unrunnable(`git ${args[0]} failed: ${stderr || errorCode(error)}`);
  }
}

function commit(target: string, env: NodeJS.ProcessEnv, subject: string, body: string): string {
  git(target, env, ["add", "--all"]);
  git(target, env, ["commit", "--quiet", "-m", subject, ...(body.trim() === "" ? [] : ["-m", body])]);
  const left = git(target, env, ["status", "--porcelain", "--untracked-files=all", "--ignored"]);
  if (left !== "") throw new Unrunnable(`the tree ignores a file it should commit: ${left.split("\n")[0].slice(3)}`);
  return git(target, env, ["rev-parse", "HEAD"]);
}

function changedLines(target: string, env: NodeJS.ProcessEnv): number {
  const numstat = git(target, env, ["diff", "--find-renames", "--numstat", `${BASE_BRANCH}...${CHANGE_BRANCH}`]);
  let total = 0;
  for (const line of numstat.split("\n")) {
    const [added, removed] = line.split("\t");
    total += (Number.parseInt(added, 10) || 0) + (Number.parseInt(removed, 10) || 0);
  }
  return total;
}

export function build(request: BuildRequest): BuildResult {
  if (!CASE_ID.test(request.caseId)) {
    throw new Unrunnable(`case id must use lowercase letters, digits, and hyphens: ${request.caseId}`);
  }
  const suiteDir = resolve(request.suite);
  const suite = readSuite(suiteDir);
  const caseDir = join(suiteDir, "cases", request.caseId);
  const change = readCase(caseDir);
  const baseDir = join(suiteDir, "base");
  if (!isDirectory(baseDir)) throw new Unrunnable(`${baseDir} is not a directory`);
  listFiles(baseDir);
  const overlayDir = join(caseDir, "overlay");
  const overlay = isDirectory(overlayDir) ? listFiles(overlayDir) : [];
  checkChange(baseDir, overlayDir, overlay, change.deleted);
  checkRegistry(readRegistry(suiteDir, request.caseId), baseDir, overlayDir, change.deleted);

  const target = resolve(request.target);
  try {
    mkdirSync(dirname(target), { recursive: true });
  } catch (error) {
    throw new Unrunnable(`cannot create ${dirname(target)}: ${errorCode(error)}`);
  }
  try {
    mkdirSync(target);
  } catch (error) {
    if (errorCode(error) === "EEXIST") throw new Refused(`target exists: ${target}`);
    throw new Unrunnable(`cannot create ${target}: ${errorCode(error)}`);
  }
  try {
    cpSync(baseDir, target, { recursive: true, verbatimSymlinks: true });
    const baseEnv = commitEnv(suite.author, suite.date);
    git(target, baseEnv, ["init", "--quiet", `--initial-branch=${BASE_BRANCH}`, "--object-format=sha1"]);
    const base = commit(target, baseEnv, suite.subject, "");

    const changeEnv = commitEnv(suite.author, change.date);
    git(target, changeEnv, ["checkout", "--quiet", "-b", CHANGE_BRANCH]);
    for (const path of change.deleted) rmSync(join(target, path), { recursive: true });
    if (overlay.length > 0) cpSync(overlayDir, target, { recursive: true, verbatimSymlinks: true });
    const head = commit(target, changeEnv, change.subject, change.body);
    return { case: request.caseId, target, base, head, changedLines: changedLines(target, changeEnv) };
  } catch (error) {
    rmSync(target, { recursive: true, force: true });
    throw error instanceof Unrunnable ? error : new Unrunnable(`build failed: ${errorCode(error)}`);
  }
}

function main(argv: readonly string[]): BuildResult {
  const [command, ...rest] = argv;
  if (command !== "build") throw new Unrunnable(USAGE);
  const positional: string[] = [];
  let suite = DEFAULT_SUITE;
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === "--suite") {
      const value = rest[index + 1];
      if (value === undefined) throw new Unrunnable(USAGE);
      suite = value;
      index += 1;
    } else if (arg.startsWith("--")) {
      throw new Unrunnable(`unknown option ${arg}\n${USAGE}`);
    } else {
      positional.push(arg);
    }
  }
  if (positional.length !== 2) throw new Unrunnable(USAGE);
  return build({ suite, caseId: positional[0], target: positional[1] });
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE" && error.code !== "ENOTCONN") throw error;
  });
  try {
    process.stdout.write(`${JSON.stringify(main(process.argv.slice(2)))}\n`);
  } catch (error) {
    if (error instanceof Refused) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    } else if (error instanceof Unrunnable) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 2;
    } else {
      process.stderr.write(`review-eval failed: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 2;
    }
  }
}
