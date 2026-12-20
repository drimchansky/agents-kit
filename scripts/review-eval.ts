import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { devNull, homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Control, runProcess, type ProcessResult } from "./executor-run.ts";

const USAGE = [
  "usage: node scripts/review-eval.ts build <case> <target> [--suite <dir>]",
  "       node scripts/review-eval.ts run <results> --launcher <id>... [--case <id>]... [--runs N] [--extra K] [--suite <dir>] [--kit <dir>]",
].join("\n");
const HELPER_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_SUITE = join(HELPER_ROOT, "tests", "evals", "review-code");
const BASE_BRANCH = "main";
const CHANGE_BRANCH = "change";
const CASE_ID = /^[a-z0-9][a-z0-9-]*$/;
const ORIGINS = ["planted", "harvested"] as const;
const VERDICTS = ["must-catch", "noise"] as const;
const ZONED_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/;
const CLASSES = ["counted", "plain", "harvest"] as const;
const LAUNCHER_FIELDS = ["class", "home", "pin", "passes", "command", "args", "prompt", "version", "timeoutSeconds", "reply", "usage", "findings", "reviewerRecord", "reviewerFiles"];
const RECORD_FIELDS = ["model", "effort", "fallback"] as const;
const FILE_FIELDS = ["ids", "path", "model", "effort", "usage"] as const;
const REVIEWER_ID = "{id}";
const SESSION_ID = /^[A-Za-z0-9_-]+$/;
const RUNTIME_PATHS = ["CORE_RULES.md", "skills", "agents", "antigravity/agents", "references", ":(exclude)references/maintenance"];
const MAINTENANCE_PATH = /(^|\/)references\/maintenance(\/|$)/;
const USER_HOOK_ENTRY = /^hooks\.\w+\[\d+\] is not a kit entry\b/;
const REVIEW_PASS_LINE = /^\s*(?:[-*+>]\s+)?[*_`]*Review pass[*_`]*:[*_`]*\s*(.*?)[`\s]*$/;
const PROMPT = "{prompt}";
const PATH_WORDS = ["case", "run", "host", "eval", "review"];
const PARENT_SESSION_VARIABLES = [
  "CLAUDE_CODE_SESSION_ID",
  "CODEX_SESSION_ID",
  "CODEX_THREAD_ID",
  "CLAUDE_CODE_EFFORT_LEVEL",
  "CLAUDE_EFFORT",
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_CODE_CHILD_NOTES_DIR",
  "CLAUDE_PID",
];
const SIGNALS: readonly NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"];
const VERSION_TIMEOUT_SECONDS = 60;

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

type Scalar = string | number | boolean | null;
type Step = string | Readonly<Record<string, Scalar | readonly Scalar[]>>;
type Selector = readonly Step[];

interface ReviewerFiles {
  readonly ids: Selector;
  readonly path: string;
  readonly model: Selector | undefined;
  readonly effort: Selector | undefined;
  readonly usage: Selector | undefined;
}

export interface ReviewerSession {
  readonly id: string;
  readonly files: readonly string[];
  readonly events: readonly unknown[];
}

export interface Launcher {
  readonly id: string;
  readonly class: (typeof CLASSES)[number];
  readonly command: string;
  readonly args: readonly string[];
  readonly prompt: string;
  readonly version: readonly string[];
  readonly timeoutSeconds: number;
  readonly reply: Selector;
  readonly usage: Readonly<Record<string, Selector>>;
  readonly findings: Selector | undefined;
  readonly home: string | undefined;
  readonly pin: string | undefined;
  readonly passes: number;
  readonly reviewerRecord: Readonly<Partial<Record<(typeof RECORD_FIELDS)[number], Selector>>> | undefined;
  readonly reviewerFiles: ReviewerFiles | undefined;
  readonly entry: Record<string, unknown>;
  readonly digest: string;
}

export interface RunRequest {
  readonly suite: string;
  readonly results: string;
  readonly cases: readonly string[];
  readonly launchers: readonly string[];
  readonly runs: number;
  readonly extra: number;
  readonly kit: string;
}

export interface Pins {
  readonly model: string;
  readonly effort: string | null;
}

type RunClass = "counted" | "not-counted" | "harvest" | "failed";

interface KitState {
  readonly commit: string;
  readonly differences: readonly string[];
}

interface SavedSuite {
  readonly kitCommit: string | null;
  readonly homes: Readonly<Record<string, string>>;
}

interface AttemptRecord {
  case: string;
  launcher: string;
  attempt: number;
  casePath: string;
  base: string;
  head: string;
  launcherEntry: Record<string, unknown>;
  launcherDigest: string;
  command: { command: string; args: string[]; input: string | null };
  startedAt: string;
  finishedAt: string | null;
  version: string | null;
  outcome: "running" | "completed" | "failed" | "cancelled";
  reason: string | null;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  unreadableEvents: number;
  usage: Record<string, unknown>;
  reviewers: Array<{ id: string; files: string[]; model: string[]; effort: string[]; usage: unknown }>;
  findings: number | null;
  kitCommit: string | null;
  class: RunClass | null;
  classReason: string | null;
  kitChanges: string[];
}

interface AttemptPlan {
  readonly suite: string;
  readonly caseId: string;
  readonly launcher: Launcher;
  readonly attempt: number;
  readonly dir: string;
  readonly taken: Set<string>;
  readonly names: readonly string[];
  readonly outside: readonly string[];
  readonly kitCommit: string | null;
  readonly pins: Pins | undefined;
}

export interface RunSummary {
  readonly results: string;
  readonly cancelled: NodeJS.Signals | null;
  readonly kitCommit: string | null;
  readonly kitChanges: readonly string[];
  readonly attempts: ReadonlyArray<Pick<AttemptRecord, "case" | "launcher" | "attempt" | "outcome" | "reason" | "class" | "classReason">>;
}

type Launch = Omit<ProcessResult, "undelivered"> & { readonly timedOut: boolean };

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

function withoutGitVariables(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(source).filter(([key]) => !key.startsWith("GIT_")));
}

function commitEnv(author: Identity, date: string): NodeJS.ProcessEnv {
  const env = withoutGitVariables(process.env);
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

interface PreparedCase {
  readonly suite: Suite;
  readonly change: Case;
  readonly baseDir: string;
  readonly overlayDir: string;
  readonly overlay: readonly string[];
}

function prepareCase(suiteDir: string, caseId: string): PreparedCase {
  if (!CASE_ID.test(caseId)) {
    throw new Unrunnable(`case id must use lowercase letters, digits, and hyphens: ${caseId}`);
  }
  const suite = readSuite(suiteDir);
  const caseDir = join(suiteDir, "cases", caseId);
  const change = readCase(caseDir);
  const baseDir = join(suiteDir, "base");
  if (!isDirectory(baseDir)) throw new Unrunnable(`${baseDir} is not a directory`);
  listFiles(baseDir);
  const overlayDir = join(caseDir, "overlay");
  const overlay = isDirectory(overlayDir) ? listFiles(overlayDir) : [];
  checkChange(baseDir, overlayDir, overlay, change.deleted);
  checkRegistry(readRegistry(suiteDir, caseId), baseDir, overlayDir, change.deleted);
  return { suite, change, baseDir, overlayDir, overlay };
}

export function build(request: BuildRequest): BuildResult {
  const { suite, change, baseDir, overlayDir, overlay } = prepareCase(resolve(request.suite), request.caseId);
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function onlyKeys(source: Record<string, unknown>, allowed: readonly string[], label: string): void {
  const unknown = Object.keys(source).filter(key => !allowed.includes(key));
  if (unknown.length > 0) throw new Unrunnable(`${label} has unsupported fields: ${unknown.join(", ")}`);
}

function textList(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== "string" || item === "" || item.includes("\0"))) {
    throw new Unrunnable(`${label} must be a list of non-empty strings`);
  }
  return value as string[];
}

function isScalar(value: unknown): boolean {
  return value === null || ["string", "number", "boolean"].includes(typeof value);
}

function readSelector(value: unknown, label: string): Selector {
  if (!Array.isArray(value) || value.length === 0) throw new Unrunnable(`${label} must be a non-empty list of steps`);
  for (const step of value) {
    if (typeof step === "string" && step !== "") continue;
    const valid = isRecord(step) && Object.keys(step).length > 0 &&
      Object.values(step).every(expected => isScalar(expected) || (Array.isArray(expected) && expected.length > 0 && expected.every(isScalar)));
    if (!valid) throw new Unrunnable(`${label}: each step must be a key or an object of values to match`);
  }
  return value as Selector;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function readLauncher(id: string, value: unknown, label: string): Launcher {
  if (!CASE_ID.test(id)) throw new Unrunnable(`${label}: launcher id must use lowercase letters, digits, and hyphens: ${id}`);
  const where = `${label}: launcher ${id}`;
  if (!isRecord(value)) throw new Unrunnable(`${where} must be an object`);
  onlyKeys(value, LAUNCHER_FIELDS, where);
  const runClass = oneOf(value, "class", CLASSES, where);
  const args = textList(value.args, `${where} "args"`);
  if (args.filter(arg => arg === PROMPT).length > 1) throw new Unrunnable(`${where} "args" may hold ${PROMPT} once`);
  const timeoutSeconds = value.timeoutSeconds;
  if (typeof timeoutSeconds !== "number" || !Number.isFinite(timeoutSeconds) || timeoutSeconds <= 0) {
    throw new Unrunnable(`${where} needs a positive "timeoutSeconds"`);
  }
  if (!isRecord(value.usage)) throw new Unrunnable(`${where} "usage" must be an object of selectors`);
  const usage = Object.fromEntries(Object.entries(value.usage).map(([name, selector]) => [name, readSelector(selector, `${where} usage "${name}"`)]));
  if (value.findings !== undefined && runClass !== "harvest") throw new Unrunnable(`${where}: only a harvest launcher reads "findings"`);
  const home = value.home === undefined ? undefined : treePath(value.home, where, `"home"`);
  if (runClass !== "counted" && (value.pin !== undefined || value.passes !== undefined || value.reviewerRecord !== undefined || value.reviewerFiles !== undefined)) {
    throw new Unrunnable(`${where}: only a counted launcher reads "pin", "passes", "reviewerRecord", and "reviewerFiles"`);
  }
  if (runClass === "counted" && home === undefined) throw new Unrunnable(`${where}: a counted launcher needs the "home" its kit is installed in`);
  const passes = runClass === "counted" ? value.passes : 1;
  if (typeof passes !== "number" || !Number.isInteger(passes) || passes < 1) throw new Unrunnable(`${where} needs a positive whole "passes"`);
  let reviewerRecord: Launcher["reviewerRecord"];
  if (value.reviewerRecord !== undefined) {
    const source = value.reviewerRecord;
    if (!isRecord(source) || Object.keys(source).length === 0) throw new Unrunnable(`${where} "reviewerRecord" must be an object of selectors`);
    onlyKeys(source, RECORD_FIELDS, `${where} "reviewerRecord"`);
    reviewerRecord = Object.fromEntries(Object.entries(source).map(([field, selector]) => [field, readSelector(selector, `${where} reviewerRecord "${field}"`)]));
  }
  let reviewerFiles: Launcher["reviewerFiles"];
  if (value.reviewerFiles !== undefined) {
    const source = value.reviewerFiles;
    const label = `${where} "reviewerFiles"`;
    if (!isRecord(source)) throw new Unrunnable(`${label} must be an object`);
    onlyKeys(source, FILE_FIELDS, label);
    const path = treePath(source.path, label, `"path"`);
    if (path.split(REVIEWER_ID).length !== 2) throw new Unrunnable(`${label}: "path" must hold ${REVIEWER_ID} once`);
    const optional = (field: "model" | "effort" | "usage") => (source[field] === undefined ? undefined : readSelector(source[field], `${label} "${field}"`));
    reviewerFiles = { ids: readSelector(source.ids, `${label} "ids"`), path, model: optional("model"), effort: optional("effort"), usage: optional("usage") };
  }
  const version = textList(value.version, `${where} "version"`);
  if (version.length === 0) throw new Unrunnable(`${where} "version" must name the arguments that print the CLI version`);
  return {
    id,
    class: runClass,
    command: requiredText(value, "command", where),
    args,
    prompt: requiredText(value, "prompt", where),
    version,
    timeoutSeconds,
    reply: readSelector(value.reply, `${where} "reply"`),
    usage,
    findings: value.findings === undefined ? undefined : readSelector(value.findings, `${where} "findings"`),
    home,
    pin: runClass === "counted" ? treePath(value.pin, where, `"pin"`) : undefined,
    passes,
    reviewerRecord,
    reviewerFiles,
    entry: value,
    digest: createHash("sha256").update(canonical({ [id]: value })).digest("hex"),
  };
}

export function parseLaunchers(source: unknown, label: string): Map<string, Launcher> {
  if (!isRecord(source) || !isRecord(source.launchers)) throw new Unrunnable(`${label} must hold a "launchers" object`);
  onlyKeys(source, ["launchers"], label);
  return new Map(Object.entries(source.launchers).map(([id, value]) => [id, readLauncher(id, value, label)]));
}

export function readLaunchers(suite: string): Map<string, Launcher> {
  const path = join(resolve(suite), "launchers.json");
  return parseLaunchers(readRecord(path), path);
}

export function select(events: readonly unknown[], selector: Selector): unknown[] {
  let values: unknown[] = [events];
  for (const step of selector) {
    const next: unknown[] = [];
    for (const value of values) {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (!isRecord(item)) continue;
        if (typeof step === "string") {
          if (Object.hasOwn(item, step)) next.push(item[step]);
        } else if (Object.entries(step).every(([key, expected]) => Array.isArray(expected) ? expected.includes(item[key] as Scalar) : item[key] === expected)) {
          next.push(item);
        }
      }
    }
    values = next;
  }
  return values;
}

function physical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(physical(parent), basename(path));
  }
}

function isInside(path: string, folder: string): boolean {
  const rel = relative(physical(folder), physical(path));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function namesSomething(component: string, names: readonly string[]): boolean {
  const lower = component.toLowerCase();
  return lower.split(/[^a-z0-9]+/).some(token => PATH_WORDS.some(word => token.startsWith(word))) ||
    names.some(name => lower.includes(name));
}

function writeJson(path: string, value: unknown): void {
  const pending = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(pending, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(pending, path);
}

function attemptDirs(folder: string): number[] {
  if (!isDirectory(folder)) return [];
  return readdirSync(folder).filter(name => /^[1-9]\d*$/.test(name)).map(Number).sort((left, right) => left - right);
}

function readAttempts(results: string): AttemptRecord[] {
  const runs = join(results, "runs");
  const records: AttemptRecord[] = [];
  for (const caseId of isDirectory(runs) ? readdirSync(runs).sort() : []) {
    for (const launcherId of isDirectory(join(runs, caseId)) ? readdirSync(join(runs, caseId)).sort() : []) {
      for (const attempt of attemptDirs(join(runs, caseId, launcherId))) {
        const path = join(runs, caseId, launcherId, String(attempt), "attempt.json");
        if (isFile(path)) records.push(readRecord(path) as unknown as AttemptRecord);
      }
    }
  }
  return records;
}

function childEnv(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(withoutGitVariables(parent)).filter(([key]) => !PARENT_SESSION_VARIABLES.includes(key)));
}

function normalModel(model: string): string {
  return model.trim().replace(/\[1m\]$/, "");
}

export function readPins(kitRoot: string, pin: string): Pins {
  const path = join(kitRoot, pin);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new Unrunnable(`cannot read the reviewer pins in ${path}: ${errorCode(error)}`);
  }
  const field = (keys: string) => new RegExp(`^(?:${keys})\\s*[:=]\\s*"?([^"\\r\\n]*?)"?\\s*$`, "m").exec(text)?.[1].trim() || null;
  const model = field("model");
  if (model === null) throw new Unrunnable(`${path} pins no reviewer model`);
  return { model: normalModel(model), effort: field("effort|model_reasoning_effort") };
}

function reviewPassReason(reply: string, passes: number, pinned: string): string | null {
  const lines = reply.split(/\r?\n/).flatMap(line => {
    const match = REVIEW_PASS_LINE.exec(line);
    return match === null ? [] : [match[1]];
  });
  if (lines.length === 0) return "the reply has no Review pass line";
  if (lines.length > 1) return `the reply has ${lines.length} Review pass lines`;
  const line = lines[0];
  const inline = /^inline \((.*)\)$/.exec(line);
  if (inline !== null) return `inline pass (${inline[1]})`;
  if (/^blocked\b/.test(line)) return `blocked pass: ${line}`;
  const delegated = /^delegated \((.*)\)$/.exec(line);
  const [head, ...entries] = delegated === null ? [""] : delegated[1].split("; ");
  const named = /^(.+?)(?: ×(\d+))?$/.exec(head);
  if (named === null) return `unreadable Review pass line: ${line}`;
  if (normalModel(named[1]) !== normalModel(pinned)) return `reviewer model ${named[1]}, pinned ${pinned}`;
  const slices = Number(entries.map(entry => /^(\d+) slices$/.exec(entry)?.[1]).find(found => found !== undefined) ?? 1);
  const completion = entries.map(entry => /^completed (\d+)\/(\d+)$/.exec(entry)).find(found => found !== null);
  const inlineSlices = entries.filter(entry => /^slice \d+ inline\b/.test(entry));
  const dropped = entries.filter(entry => /^reviewer \d+ (?:\(slice \d+\) )?dropped\b/.test(entry));
  if (inlineSlices.length > 0) return `recovered inline: ${inlineSlices.join("; ")}`;
  if (completion === undefined && (named[2] !== undefined || slices > 1)) return `unreadable Review pass line: ${line}`;
  const completed = completion === undefined ? 1 : Number(completion[1]);
  const requested = completion === undefined ? 1 : Number(completion[2]);
  if (completed > requested || (named[2] !== undefined && Number(named[2]) !== completed)) return `unreadable Review pass line: ${line}`;
  if (dropped.length > 0 || completed < requested) {
    return `completed ${completed}/${requested}${dropped.length > 0 ? `: ${dropped.join("; ")}` : ""}`;
  }
  if (requested !== passes * slices) {
    return `${requested} requested, ${passes * slices} expected (${passes} per slice over ${slices} slice${slices === 1 ? "" : "s"})`;
  }
  return null;
}

function texts(values: readonly unknown[]): string[] {
  return values.filter((value): value is string => typeof value === "string" && value !== "");
}

function pinReason(
  source: Readonly<Partial<Record<"model" | "effort", Selector>>>,
  pins: Pins,
  events: readonly unknown[],
  missing: string,
  shown: string,
): string | null {
  for (const field of ["model", "effort"] as const) {
    const selector = source[field];
    if (selector === undefined) continue;
    const pinned = field === "model" ? normalModel(pins.model) : pins.effort;
    const found = texts(select(events, selector));
    if (found.length === 0) return `${missing} ${field} record`;
    const other = found.find(value => (field === "model" ? normalModel(value) : value) !== pinned);
    if (other !== undefined) return `${shown} ${field} ${other}, pinned ${pinned}`;
  }
  return null;
}

function recordReason(record: NonNullable<Launcher["reviewerRecord"]>, pins: Pins, events: readonly unknown[]): string | null {
  if (record.fallback !== undefined && select(events, record.fallback).length > 0) return "the event log shows a model fallback";
  return pinReason(record, pins, events, "the event log holds no reviewer", "the reviewer record shows");
}

function filesReason(files: ReviewerFiles, pins: Pins, reviewers: readonly ReviewerSession[]): string | null {
  if (reviewers.length === 0) return "the event log names no reviewer session";
  for (const reviewer of reviewers) {
    if (reviewer.files.length === 0) return `reviewer ${reviewer.id} has no saved session`;
    const reason = pinReason(files, pins, reviewer.events, `reviewer ${reviewer.id}'s saved session holds no`, `reviewer ${reviewer.id}'s saved session shows`);
    if (reason !== null) return reason;
  }
  return null;
}

function expand(root: string, pattern: string): string[] {
  let paths = [root];
  for (const segment of pattern.split("/")) {
    if (!segment.includes("*")) {
      paths = paths.map(path => join(path, segment));
      continue;
    }
    const match = new RegExp(`^${segment.split("*").map(part => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
    paths = paths.flatMap(path => (isDirectory(path) ? readdirSync(path).filter(name => match.test(name)).sort().map(name => join(path, name)) : []));
  }
  return paths.filter(isFile);
}

export function readReviewers(files: ReviewerFiles, home: string, events: readonly unknown[]): ReviewerSession[] {
  return [...new Set(texts(select(events, files.ids).flat()))].map(id => {
    const paths = SESSION_ID.test(id) ? expand(home, files.path.replace(REVIEWER_ID, id)) : [];
    return { id, files: paths, events: paths.flatMap(path => readEvents(path).events) };
  });
}

export function classify(
  launcher: Launcher,
  pins: Pins | undefined,
  attempt: Pick<AttemptRecord, "outcome" | "reason">,
  reply: string | null,
  events: readonly unknown[],
  reviewers: readonly ReviewerSession[] = [],
): { readonly class: RunClass; readonly reason: string | null } {
  const completed = attempt.outcome === "completed";
  if (launcher.class === "harvest") return completed ? { class: "harvest", reason: null } : { class: "failed", reason: attempt.reason ?? attempt.outcome };
  if (!completed) return { class: "not-counted", reason: attempt.reason ?? attempt.outcome };
  if (launcher.class === "plain") return { class: "counted", reason: null };
  if (pins === undefined) throw new Unrunnable(`launcher ${launcher.id} has no reviewer pins`);
  const reason = reviewPassReason(reply ?? "", launcher.passes, pins.model) ??
    (launcher.reviewerRecord === undefined ? null : recordReason(launcher.reviewerRecord, pins, events)) ??
    (launcher.reviewerFiles === undefined ? null : filesReason(launcher.reviewerFiles, pins, reviewers));
  return reason === null ? { class: "counted", reason: null } : { class: "not-counted", reason };
}

function kitGit(kitRoot: string, args: readonly string[]): string {
  try {
    return execFileSync("git", ["-C", kitRoot, "--no-optional-locks", "-c", `core.excludesFile=${devNull}`, ...args], {
      env: withoutGitVariables(process.env),
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      maxBuffer: Infinity,
    });
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr?.trim().split("\n")[0];
    throw new Unrunnable(`git ${args[0]} in ${kitRoot} failed: ${stderr || errorCode(error)}`);
  }
}

function kitState(kitRoot: string, homes: readonly string[]): KitState {
  if (physical(kitGit(kitRoot, ["rev-parse", "--show-toplevel"]).trim()) !== physical(kitRoot)) {
    throw new Unrunnable(`${kitRoot} is not the top folder of a Git checkout`);
  }
  const differences: string[] = [];
  const status = kitGit(kitRoot, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ...RUNTIME_PATHS]).split("\0");
  for (let index = 0; index < status.length; index += 1) {
    if (status[index] === "") continue;
    differences.push(`${status[index].slice(3)}: uncommitted change in the checkout`);
    if (/^[RC]/.test(status[index])) index += 1;
  }
  const commit = kitGit(kitRoot, ["log", "-1", "--format=%H", "--", ...RUNTIME_PATHS]).trim();
  if (commit === "") throw new Unrunnable(`${kitRoot} has no commit that changed runtime files`);
  let report: unknown;
  try {
    report = JSON.parse(execFileSync(process.execPath, [join(HELPER_ROOT, "scripts", "health-check.ts"), "--installs", kitRoot, ...homes], {
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      maxBuffer: Infinity,
    }));
  } catch (error) {
    throw new Unrunnable(`the install check failed: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
  }
  if (!isRecord(report) || !Array.isArray(report.findings) || !Array.isArray(report.unreadablePaths)) {
    throw new Unrunnable("the install check printed an unexpected report");
  }
  if (report.unreadablePaths.length > 0) throw new Unrunnable(`the install check could not read ${report.unreadablePaths.join(", ")}`);
  for (const finding of report.findings) {
    if (!isRecord(finding) || typeof finding.path !== "string" || typeof finding.detail !== "string") {
      throw new Unrunnable("the install check printed an unexpected finding");
    }
    if (MAINTENANCE_PATH.test(finding.path) || USER_HOOK_ENTRY.test(finding.detail)) continue;
    differences.push(`${finding.path}: ${finding.detail}`);
  }
  return { commit, differences };
}

function readSaved(results: string): SavedSuite | null {
  const path = join(results, "suite.json");
  if (!existsSync(path)) return null;
  const source = readRecord(path);
  const homes = source.homes;
  if ((source.kitCommit !== null && typeof source.kitCommit !== "string") || !isRecord(homes) || Object.values(homes).some(home => typeof home !== "string")) {
    throw new Unrunnable(`${path} is not a saved suite record`);
  }
  return { kitCommit: source.kitCommit, homes: homes as Record<string, string> };
}

function readEvents(path: string): { events: unknown[]; unreadable: number } {
  const events: unknown[] = [];
  let unreadable = 0;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      unreadable += 1;
    }
  }
  return { events, unreadable };
}

function failure(result: Launch, timeoutSeconds: number): string | null {
  if (result.timedOut) return `timed out after ${timeoutSeconds} s`;
  if (!result.started) return `did not start: ${result.error ?? "unknown error"}`;
  if (result.error) return result.error;
  if (result.signal) return `ended by ${result.signal}`;
  if (result.exitCode !== 0) return `exit status ${result.exitCode}`;
  return null;
}

class Session {
  cancelled: NodeJS.Signals | null = null;
  control: Control | null = null;

  cancel(signal: NodeJS.Signals): void {
    this.cancelled ??= signal;
    this.control?.cancel(signal);
  }

  async launch(command: string, args: readonly string[], root: string, prefix: string, input: string | null, env: NodeJS.ProcessEnv, timeoutSeconds: number): Promise<Launch> {
    const control = new Control();
    this.control = control;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      control.stop("SIGTERM");
    }, timeoutSeconds * 1000);
    try {
      const { undelivered: _undelivered, ...result } = await runProcess({
        command, args: [...args], root, prefix, control, env, input: input === null ? undefined : Buffer.from(input),
      });
      return { ...result, timedOut };
    } finally {
      clearTimeout(timer);
      this.control = null;
    }
  }
}

function newCasePath(taken: ReadonlySet<string>, names: readonly string[], outside: readonly string[]): string {
  const root = physical(tmpdir());
  const named = root.split(sep).find(component => component !== "" && namesSomething(component, names));
  if (named !== undefined) {
    throw new Unrunnable(`the temporary folder ${root} has a component that names a case, run, host, eval, or review: ${named}; set TMPDIR to another folder`);
  }
  for (const folder of outside) {
    if (isInside(root, folder)) throw new Unrunnable(`the temporary folder ${root} lies inside ${folder}; set TMPDIR to another folder`);
  }
  for (;;) {
    const path = join(root, randomBytes(6).toString("hex"));
    if (!taken.has(path) && !existsSync(path) && !namesSomething(basename(path), names)) return path;
  }
}

async function attempt(plan: AttemptPlan, session: Session): Promise<AttemptRecord> {
  const { launcher, caseId, dir } = plan;
  mkdirSync(dir);
  let built: BuildResult | undefined;
  while (built === undefined) {
    const target = newCasePath(plan.taken, plan.names, plan.outside);
    try {
      built = build({ suite: plan.suite, caseId, target });
    } catch (error) {
      if (error instanceof Refused) continue;
      rmSync(dir, { recursive: true, force: true });
      throw error;
    }
  }
  plan.taken.add(built.target);
  const usePrompt = launcher.args.includes(PROMPT);
  const args = launcher.args.map(arg => (arg === PROMPT ? launcher.prompt : arg));
  const record: AttemptRecord = {
    case: caseId,
    launcher: launcher.id,
    attempt: plan.attempt,
    casePath: built.target,
    base: built.base,
    head: built.head,
    launcherEntry: launcher.entry,
    launcherDigest: launcher.digest,
    command: { command: launcher.command, args, input: usePrompt ? null : launcher.prompt },
    startedAt: new Date().toISOString(),
    finishedAt: null,
    version: null,
    outcome: "running",
    reason: null,
    exitCode: null,
    signal: null,
    timedOut: false,
    unreadableEvents: 0,
    usage: {},
    reviewers: [],
    findings: null,
    kitCommit: plan.kitCommit,
    class: null,
    classReason: null,
    kitChanges: [],
  };
  writeJson(join(dir, "attempt.json"), record);
  const env = childEnv(process.env);
  let reply: string | undefined;
  let events: unknown[] = [];
  let reviewers: ReviewerSession[] = [];
  try {
    const probe = await session.launch(launcher.command, launcher.version, built.target, join(dir, "version"), null, env, VERSION_TIMEOUT_SECONDS);
    const version = readFileSync(join(dir, "version.stdout"), "utf8").trim();
    const probeFailure = failure(probe, VERSION_TIMEOUT_SECONDS) ?? (version === "" ? "printed no version" : null);
    if (session.cancelled) {
      record.outcome = "cancelled";
      record.reason = `cancelled by ${session.cancelled}`;
    } else if (probeFailure !== null) {
      record.outcome = "failed";
      record.reason = `version probe ${probeFailure}`;
    } else {
      record.version = version;
      const result = await session.launch(launcher.command, args, built.target, join(dir, "session"), record.command.input, env, launcher.timeoutSeconds);
      Object.assign(record, { exitCode: result.exitCode, signal: result.signal, timedOut: result.timedOut });
      const read = readEvents(join(dir, "session.stdout"));
      events = read.events;
      record.unreadableEvents = read.unreadable;
      record.usage = Object.fromEntries(Object.entries(launcher.usage).map(([name, selector]) => [name, select(events, selector).at(-1) ?? null]));
      reply = select(events, launcher.reply).filter((value): value is string => typeof value === "string" && value.trim() !== "").at(-1);
      if (reply !== undefined) writeFileSync(join(dir, "reply.md"), reply);
      const files = launcher.reviewerFiles;
      if (files !== undefined && launcher.home !== undefined) {
        reviewers = readReviewers(files, join(homedir(), launcher.home), events);
        const found = (reviewer: ReviewerSession, selector: Selector | undefined) => (selector === undefined ? [] : select(reviewer.events, selector));
        record.reviewers = reviewers.map(reviewer => ({
          id: reviewer.id,
          files: [...reviewer.files],
          model: [...new Set(texts(found(reviewer, files.model)))],
          effort: [...new Set(texts(found(reviewer, files.effort)))],
          usage: found(reviewer, files.usage).at(-1) ?? null,
        }));
      }
      if (launcher.findings !== undefined) {
        const findings = select(events, launcher.findings);
        if (findings.length > 0) {
          writeJson(join(dir, "findings.json"), findings);
          record.findings = findings.length;
        }
      }
      const sessionFailure = failure(result, launcher.timeoutSeconds) ?? (reply === undefined ? "returned no final reply" : null);
      if (session.cancelled) {
        record.outcome = "cancelled";
        record.reason = `cancelled by ${session.cancelled}`;
      } else {
        record.outcome = sessionFailure === null ? "completed" : "failed";
        record.reason = sessionFailure === null ? null : `session ${sessionFailure}`;
      }
    }
    const classed = classify(launcher, plan.pins, record, reply ?? null, events, reviewers);
    record.class = classed.class;
    record.classReason = classed.reason;
  } finally {
    record.finishedAt = new Date().toISOString();
    writeJson(join(dir, "attempt.json"), record);
    rmSync(built.target, { recursive: true, force: true });
  }
  return record;
}

function isUsable(record: AttemptRecord): boolean {
  return record.class === "counted" || record.class === "harvest";
}

function listCases(suiteDir: string): string[] {
  const casesDir = join(suiteDir, "cases");
  if (!isDirectory(casesDir)) throw new Unrunnable(`${casesDir} is not a directory`);
  return readdirSync(casesDir).filter(name => isDirectory(join(casesDir, name))).sort();
}

export async function run(request: RunRequest): Promise<RunSummary> {
  const suiteDir = resolve(request.suite);
  const caseIds = request.cases.length > 0 ? [...request.cases] : listCases(suiteDir);
  for (const caseId of caseIds) prepareCase(suiteDir, caseId);
  const table = readLaunchers(suiteDir);
  if (request.launchers.length === 0) throw new Unrunnable(`run needs at least one --launcher\n${USAGE}`);
  const launchers = request.launchers.map(id => {
    const launcher = table.get(id);
    if (launcher === undefined) throw new Unrunnable(`unknown launcher ${id}; the table holds ${[...table.keys()].join(", ")}`);
    return launcher;
  });
  const kitRoot = physical(resolve(request.kit));
  const pins = new Map<string, Pins>();
  for (const launcher of launchers) {
    if (launcher.pin === undefined) continue;
    const pinned = readPins(kitRoot, launcher.pin);
    if ((launcher.reviewerRecord?.effort ?? launcher.reviewerFiles?.effort) !== undefined && pinned.effort === null) {
      throw new Unrunnable(`launcher ${launcher.id} reads the reviewer's effort, but ${launcher.pin} pins none`);
    }
    pins.set(launcher.id, pinned);
  }
  const results = physical(resolve(request.results));
  for (const folder of [HELPER_ROOT, kitRoot, suiteDir]) {
    if (isInside(results, folder)) throw new Unrunnable(`the results folder must lie outside ${folder}: ${results}`);
  }
  const homes = new Map(launchers.flatMap(launcher => (launcher.home === undefined ? [] : [[launcher.home, join(homedir(), launcher.home)] as const])));
  const start = homes.size === 0 ? null : kitState(kitRoot, [...homes.values()]);
  if (start !== null && start.differences.length > 0) {
    throw new Refused(`run refused: the checkout or an installed kit differs in runtime files:\n${start.differences.map(line => `  ${line}`).join("\n")}`);
  }
  const saved = readSaved(results);
  if (start !== null && saved !== null && saved.kitCommit !== null && saved.kitCommit !== start.commit) {
    throw new Refused(`run refused: the kit commit differs from the saved results: saved ${saved.kitCommit}, now ${start.commit}`);
  }
  for (const [name, path] of homes) {
    const before = saved?.homes[name];
    if (before !== undefined && before !== path) throw new Refused(`run refused: the install differs from the saved results: ${name} was ${before}, now ${path}`);
  }
  try {
    mkdirSync(results, { recursive: true });
  } catch (error) {
    throw new Unrunnable(`cannot create ${results}: ${errorCode(error)}`);
  }
  const kitCommit = start?.commit ?? saved?.kitCommit ?? null;
  writeJson(join(results, "suite.json"), { kitCommit, homes: { ...saved?.homes, ...Object.fromEntries(homes) } });
  const existing = readAttempts(results);
  const taken = new Set(existing.map(record => record.casePath));
  const names = [...new Set([
    ...caseIds,
    ...launchers.flatMap(launcher => [launcher.id, basename(launcher.command)]),
    ...[...homes.keys()].flatMap(home => home.split("/").map(part => part.replace(/^\.+/, ""))).filter(part => part !== ""),
  ].map(name => name.toLowerCase()))];
  const session = new Session();
  const cancel = (signal: NodeJS.Signals) => session.cancel(signal);
  for (const signal of SIGNALS) process.on(signal, cancel);
  const performed: AttemptRecord[] = [];
  try {
    for (const caseId of caseIds) {
      for (const launcher of launchers) {
        const folder = join(results, "runs", caseId, launcher.id);
        const current = existing.filter(record => record.case === caseId && record.launcher === launcher.id && record.launcherDigest === launcher.digest);
        let tried = current.filter(record => record.outcome === "completed" || record.outcome === "failed").length;
        let usable = current.filter(isUsable).length;
        while (usable < request.runs && tried < request.runs + request.extra && session.cancelled === null) {
          const number = (attemptDirs(folder).at(-1) ?? 0) + 1;
          mkdirSync(folder, { recursive: true });
          const record = await attempt({
            suite: suiteDir, caseId, launcher, attempt: number, dir: join(folder, String(number)), taken, names,
            outside: [results, HELPER_ROOT, kitRoot, suiteDir], kitCommit: start?.commit ?? null, pins: pins.get(launcher.id),
          }, session);
          performed.push(record);
          if (record.outcome === "completed" || record.outcome === "failed") tried += 1;
          if (isUsable(record)) usable += 1;
        }
      }
    }
  } finally {
    for (const signal of SIGNALS) process.removeListener(signal, cancel);
  }
  const kitChanges: string[] = [];
  if (start !== null && performed.length > 0) {
    const end = kitState(kitRoot, [...homes.values()]);
    if (end.commit !== start.commit) kitChanges.push(`kit commit changed during the suite: ${start.commit} -> ${end.commit}`);
    kitChanges.push(...end.differences);
  }
  if (kitChanges.length > 0) {
    for (const record of performed) {
      record.kitChanges = kitChanges;
      if (record.class === "counted") {
        record.class = "not-counted";
        record.classReason = `the kit changed during the suite: ${kitChanges.join("; ")}`;
      }
      writeJson(join(results, "runs", record.case, record.launcher, String(record.attempt), "attempt.json"), record);
    }
  }
  return {
    results,
    cancelled: session.cancelled,
    kitCommit,
    kitChanges,
    attempts: performed.map(record => ({
      case: record.case, launcher: record.launcher, attempt: record.attempt, outcome: record.outcome, reason: record.reason,
      class: record.class, classReason: record.classReason,
    })),
  };
}

function parseOptions(rest: readonly string[], flags: Readonly<Record<string, boolean>>): { positional: string[]; values: Map<string, string[]> } {
  const positional: string[] = [];
  const values = new Map<string, string[]>();
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg.startsWith("--")) {
      if (!(arg in flags)) throw new Unrunnable(`unknown option ${arg}\n${USAGE}`);
      const value = rest[index + 1];
      if (value === undefined) throw new Unrunnable(USAGE);
      const list = values.get(arg) ?? [];
      if (list.length > 0 && !flags[arg]) throw new Unrunnable(`${arg} may appear once\n${USAGE}`);
      values.set(arg, [...list, value]);
      index += 1;
    } else {
      positional.push(arg);
    }
  }
  return { positional, values };
}

function count(values: Map<string, string[]>, flag: string, fallback: number, least: number): number {
  const text = values.get(flag)?.[0];
  if (text === undefined) return fallback;
  const value = Number(text);
  if (!/^\d+$/.test(text) || value < least) throw new Unrunnable(`${flag} needs a whole number of at least ${least}: ${text}`);
  return value;
}

async function main(argv: readonly string[]): Promise<{ output: unknown; status: number }> {
  const [command, ...rest] = argv;
  if (command === "build") {
    const { positional, values } = parseOptions(rest, { "--suite": false });
    if (positional.length !== 2) throw new Unrunnable(USAGE);
    return { output: build({ suite: values.get("--suite")?.[0] ?? DEFAULT_SUITE, caseId: positional[0], target: positional[1] }), status: 0 };
  }
  if (command === "run") {
    const { positional, values } = parseOptions(rest, { "--suite": false, "--case": true, "--launcher": true, "--runs": false, "--extra": false, "--kit": false });
    if (positional.length !== 1) throw new Unrunnable(USAGE);
    const summary = await run({
      suite: values.get("--suite")?.[0] ?? DEFAULT_SUITE,
      results: positional[0],
      cases: values.get("--case") ?? [],
      launchers: values.get("--launcher") ?? [],
      runs: count(values, "--runs", 1, 1),
      extra: count(values, "--extra", 0, 0),
      kit: values.get("--kit")?.[0] ?? HELPER_ROOT,
    });
    if (summary.kitChanges.length > 0) {
      process.stderr.write(`the checkout or an installed kit changed during the suite; its runs are marked:\n${summary.kitChanges.map(line => `  ${line}`).join("\n")}\n`);
    }
    if (summary.cancelled !== null) process.stderr.write(`run cancelled by ${summary.cancelled}\n`);
    return { output: summary, status: summary.cancelled !== null ? 2 : summary.kitChanges.length > 0 ? 1 : 0 };
  }
  throw new Unrunnable(USAGE);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE" && error.code !== "ENOTCONN") throw error;
  });
  try {
    const { output, status } = await main(process.argv.slice(2));
    process.stdout.write(`${JSON.stringify(output)}\n`);
    process.exitCode = status;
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
