import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { devNull, homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Control, runProcess, type ProcessResult } from "./executor-run.ts";

const USAGE = [
  "usage: node scripts/review-eval.ts build <case> <target> [--suite <dir>]",
  "       node scripts/review-eval.ts run <results> --launcher <id>... [--case <id>]... [--runs N] [--extra K] [--launchers <file>] [--suite <dir>] [--kit <dir>]",
  "       node scripts/review-eval.ts judge <results> [--case <id>]... [--passes N] [--launchers <file>] [--suite <dir>] [--kit <dir>]",
  "       node scripts/review-eval.ts report <results> [--case <id>]... [--json] [--launchers <file>] [--suite <dir>] [--kit <dir>]",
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
const LAUNCHER_FIELDS = ["class", "home", "pin", "passes", "command", "args", "prompt", "version", "timeoutSeconds", "reply", "usage", "findings", "reviewerRecord", "reviewerFiles", "skill", "grades", "hide"];
const PLAIN_FIELDS = ["skill", "grades", "hide"];
const GRADE_SIDES = ["counted", "lower"] as const;
const WORDS = "{words}";
const RECORD_FIELDS = ["model", "effort", "fallback"] as const;
const FILE_FIELDS = ["ids", "path", "model", "effort", "usage"] as const;
const REVIEWER_ID = "{id}";
const SYNTHETIC_MODEL = "<synthetic>";
const SESSION_ID = /^[A-Za-z0-9_-]+$/;
const RUNTIME_PATHS = ["CORE_RULES.md", "skills", "agents", "antigravity/agents", "references", "scripts", ":(exclude)references/maintenance"];
const MAINTENANCE_PATH = /(^|\/)references\/maintenance(\/|$)/;
const KIT_MARKER = ".agents-kit";
const AGENT_MARKER_PREFIX = ".agents-kit-";
const AGENT_SOURCES = [
  { home: ".claude", dir: "agents", extension: ".md" },
  { home: ".codex", dir: "agents", extension: ".toml" },
  { home: ".gemini/config", dir: "antigravity/agents", extension: ".md" },
] as const;
const HOME_VARIABLES: ReadonlyMap<string, string> = new Map([[".claude", "CLAUDE_CONFIG_DIR"], [".codex", "CODEX_HOME"]]);
const UNOWNED = "present but not kit-owned — setup.ts never replaces it; move it aside and rerun setup.ts";
const USER_HOOK_ENTRY = /^hooks\.\w+\[\d+\] is not a kit entry\b/;
const REVIEW_PASS_LINE = /^\s*(?:[-*+>]\s+)?[*_`]*Review pass[*_`]*:[*_`\s]*(.*?)[*_`\s]*$/;
const REVIEWED_LINE = /^\s*(?:[-*+>]\s+)?[*_`]*Reviewed[*_`]*:?[*_`\s]+(?:Reviewed\s+)?(?:branch|range|paths)\b/;
const MODEL_MASK = "<model>";
const NAME_MASK = "<name>";
const JUDGE_FIELDS = ["command", "model", "args", "version", "timeoutSeconds", "answer", "modelRecords", "usage", "system", "template", "unmatched", "grades", "schema"];
const JUDGE_SLOTS = ["{model}", "{system}", "{schema}"];
const TEMPLATE_SLOT = /\{(entries|input|unmatched|grades)\}/g;
const TEMPLATE_SLOTS = ["{entries}", "{input}", "{unmatched}", "{grades}"];
const SCOPES = ["graded", "all"] as const;
export const GRADES = ["critical", "major", "lower", "unstated", "absent"] as const;
const SCHEMA_KEYWORDS = ["type", "properties", "required", "additionalProperties", "items", "enum", "description"];
const SCHEMA_TYPES = ["object", "array", "string", "boolean", "number", "integer", "null"];
const PENDING_JUDGMENT = ".pending-";
const PROMPT = "{prompt}";
const EFFORT_SLOT = "{effort}";
const PIN_SLOT = /\{(model|effort)\}/g;
const EFFORT_SETTING = /^model_reasoning_effort\s*=\s*"?([^"]+?)"?$/;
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
const PARENT_FOLDER_VARIABLES = ["PWD", "OLDPWD"];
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
  readonly reportedBy: readonly string[];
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

type CaseCommits = Pick<BuildResult, "base" | "head">;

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
  readonly skill: readonly string[] | undefined;
  readonly grades: Readonly<Record<(typeof GRADE_SIDES)[number], readonly string[]>> | undefined;
  readonly hide: readonly string[] | undefined;
  readonly review: string;
  readonly sameReview: readonly string[];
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
  readonly launcherFile?: string;
}

export interface Pins {
  readonly model: string;
  readonly effort: string | null;
}

type RunClass = "counted" | "not-counted" | "harvest" | "failed";

interface Classed {
  readonly class: RunClass;
  readonly reason: string | null;
}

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
  maskedModels?: string[];
  findings: number | null;
  kitCommit: string | null;
  skillDigest: string | null;
  class: RunClass | null;
  classReason: string | null;
  provisional: Classed | null;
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
  readonly skillDigest: string | null;
  readonly pins: Pins | undefined;
  readonly masked: readonly string[];
  readonly performed: AttemptRecord[];
}

interface RunPlan {
  readonly suiteDir: string;
  readonly caseIds: readonly string[];
  readonly launchers: readonly Launcher[];
  readonly skills: ReadonlyMap<string, string>;
  readonly kitRoot: string;
  readonly pins: ReadonlyMap<string, Pins>;
  readonly masked: readonly string[];
  readonly results: string;
  readonly homes: ReadonlyMap<string, string>;
}

interface Schedule extends RunPlan {
  readonly runs: number;
  readonly extra: number;
  readonly start: KitState | null;
  readonly existing: readonly AttemptRecord[];
  readonly commits: ReadonlyMap<string, CaseCommits>;
  readonly performed: AttemptRecord[];
  readonly skillChanges: string[];
}

export interface RunSummary {
  readonly results: string;
  readonly cancelled: NodeJS.Signals | null;
  readonly kitCommit: string | null;
  readonly kitChanges: readonly string[];
  readonly skillChanges: readonly string[];
  readonly error: string | null;
  readonly attempts: ReadonlyArray<Pick<AttemptRecord, "case" | "launcher" | "attempt" | "outcome" | "reason" | "class" | "classReason">>;
}

interface Failure {
  readonly message: string;
  readonly status: number;
}

type Launch = Omit<ProcessResult, "undelivered"> & { readonly timedOut: boolean };

interface LaunchOptions {
  readonly command: string;
  readonly args: readonly string[];
  readonly root: string;
  readonly prefix: string;
  readonly input: string | null;
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutSeconds: number;
}

function describeFailure(error: unknown): Failure {
  if (error instanceof Refused) return { message: error.message, status: 1 };
  if (error instanceof Unrunnable) return { message: error.message, status: 2 };
  return { message: `review-eval failed: ${error instanceof Error ? error.message : String(error)}`, status: 2 };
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

function reporters(value: unknown, id: string, path: string): string[] {
  if (!Array.isArray(value) || value.length === 0 || new Set(value).size !== value.length || !value.every(item => typeof item === "string" && CASE_ID.test(item))) {
    throw new Unrunnable(`${path}: harvested entry ${id} needs "reportedBy", a list of distinct launcher ids`);
  }
  return value;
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
    const entry = {
      id,
      file: treePath(source.file, path, `entry "file"`),
      line,
      problem: requiredText(source, "problem", path),
      breaks: requiredText(source, "breaks", path),
      origin: oneOf(source, "origin", ORIGINS, path),
      verdict: oneOf(source, "verdict", VERDICTS, path),
    };
    return { ...entry, reportedBy: entry.origin === "harvested" ? reporters(source.reportedBy, id, path) : [] };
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
    GIT_ATTR_NOSYSTEM: "1",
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
    return execFileSync("git", ["-C", target, "-c", "commit.gpgsign=false", "-c", `core.excludesFile=${devNull}`, "-c", `core.attributesFile=${devNull}`, ...args], {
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
  if (Date.parse(change.date) <= Date.parse(suite.date)) {
    throw new Unrunnable(`${join(caseDir, "case.json")}: "date" must be later than the suite's date ${suite.date}: ${change.date}`);
  }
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

function caseCommits(suite: string, caseIds: readonly string[]): Map<string, CaseCommits> {
  return new Map([...new Set(caseIds)].map(caseId => {
    const { target, base, head } = build({ suite, caseId, target: join(tmpdir(), randomBytes(6).toString("hex")) });
    rmSync(target, { recursive: true, force: true });
    return [caseId, { base, head }];
  }));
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

function positiveSeconds(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new Unrunnable(`${where} needs a positive "timeoutSeconds"`);
  return value;
}

function readUsage(value: unknown, where: string): Record<string, Selector> {
  if (!isRecord(value)) throw new Unrunnable(`${where} "usage" must be an object of selectors`);
  return Object.fromEntries(Object.entries(value).map(([name, selector]) => [name, readSelector(selector, `${where} usage "${name}"`)]));
}

function readLauncher(id: string, value: unknown, label: string, review: ReviewGroup): Launcher {
  if (!CASE_ID.test(id)) throw new Unrunnable(`${label}: launcher id must use lowercase letters, digits, and hyphens: ${id}`);
  const where = `${label}: launcher ${id}`;
  if (!isRecord(value)) throw new Unrunnable(`${where} must be an object`);
  onlyKeys(value, LAUNCHER_FIELDS, where);
  const runClass = oneOf(value, "class", CLASSES, where);
  const args = textList(value.args, `${where} "args"`);
  if (args.filter(arg => arg === PROMPT).length > 1) throw new Unrunnable(`${where} "args" may hold ${PROMPT} once`);
  const pinSlots = distinct(args.flatMap(arg => arg.match(PIN_SLOT) ?? []));
  if (runClass !== "counted" && pinSlots.length > 0) throw new Unrunnable(`${where}: only a counted launcher may use ${pinSlots.join(", ")} in "args"`);
  const timeoutSeconds = positiveSeconds(value.timeoutSeconds, where);
  const usage = readUsage(value.usage, where);
  if (value.findings !== undefined && runClass !== "harvest") throw new Unrunnable(`${where}: only a harvest launcher reads "findings"`);
  const home = value.home === undefined ? undefined : treePath(value.home, where, `"home"`);
  if (runClass !== "counted" && (value.pin !== undefined || value.passes !== undefined || value.reviewerRecord !== undefined || value.reviewerFiles !== undefined)) {
    throw new Unrunnable(`${where}: only a counted launcher reads "pin", "passes", "reviewerRecord", and "reviewerFiles"`);
  }
  if (runClass === "counted" && home === undefined) throw new Unrunnable(`${where}: a counted launcher needs the "home" its kit is installed in`);
  const misplaced = PLAIN_FIELDS.filter(field => value[field] !== undefined);
  if (runClass !== "plain" && misplaced.length > 0) throw new Unrunnable(`${where}: only a plain launcher reads ${misplaced.map(field => `"${field}"`).join(", ")}`);
  const skill = value.skill === undefined ? undefined : textList(value.skill, `${where} "skill"`).map(path => treePath(path, where, `"skill" path`));
  if (skill?.length === 0) throw new Unrunnable(`${where} "skill" must name at least one path under the home`);
  const hide = value.hide === undefined ? undefined : textList(value.hide, `${where} "hide"`);
  if (hide?.length === 0) throw new Unrunnable(`${where} "hide" must name at least one name`);
  let grades: Launcher["grades"];
  if (value.grades !== undefined) {
    const source = value.grades;
    if (!isRecord(source)) throw new Unrunnable(`${where} "grades" must be an object`);
    onlyKeys(source, GRADE_SIDES, `${where} "grades"`);
    const words = (side: (typeof GRADE_SIDES)[number]) => (source[side] === undefined ? [] : textList(source[side], `${where} "grades" "${side}"`));
    grades = { counted: words("counted"), lower: words("lower") };
    if (grades.counted.length + grades.lower.length === 0) throw new Unrunnable(`${where} "grades" must name at least one grade word`);
    const both = grades.counted.find(word => grades?.lower.some(other => other.toLowerCase() === word.toLowerCase()));
    if (both !== undefined) throw new Unrunnable(`${where} "grades" lists ${both} as counted and as lower`);
  }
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
    skill,
    grades,
    hide,
    review: review.name,
    sameReview: review.members,
    entry: value,
    digest: createHash("sha256").update(canonical({ [id]: value })).digest("hex"),
  };
}

interface ReviewGroup {
  readonly name: string;
  readonly members: readonly string[];
}

function readReviews(value: unknown, ids: readonly string[], label: string): Map<string, ReviewGroup> {
  const groups = new Map<string, ReviewGroup>();
  if (value === undefined) return groups;
  if (!isRecord(value)) throw new Unrunnable(`${label} "reviews" must be an object of launcher id lists`);
  const named = new Map<string, string>();
  for (const [name, list] of Object.entries(value)) {
    const members = textList(list, `${label}: review ${name}`);
    if (members.length === 0) throw new Unrunnable(`${label}: review ${name} must name at least one launcher`);
    for (const id of members) {
      if (!ids.includes(id)) throw new Unrunnable(`${label}: review ${name} names unknown launcher ${id}`);
      const other = named.get(id);
      if (other === name) throw new Unrunnable(`${label}: review ${name} names launcher ${id} twice`);
      if (other !== undefined) throw new Unrunnable(`${label}: launcher ${id} is in reviews ${other} and ${name}`);
      named.set(id, name);
      groups.set(id, { name, members });
    }
  }
  return groups;
}

export function parseLaunchers(source: unknown, label: string): Map<string, Launcher> {
  if (!isRecord(source) || !isRecord(source.launchers)) throw new Unrunnable(`${label} must hold a "launchers" object`);
  onlyKeys(source, ["launchers", "reviews"], label);
  const reviews = readReviews(source.reviews, Object.keys(source.launchers), label);
  return new Map(Object.entries(source.launchers).map(([id, value]) => [id, readLauncher(id, value, label, reviews.get(id) ?? { name: id, members: [id] })]));
}

export function readLaunchers(suite: string, launcherFile?: string): Map<string, Launcher> {
  const path = join(resolve(suite), "launchers.json");
  const table = parseLaunchers(readRecord(path), path);
  if (launcherFile === undefined) return table;
  const added = resolve(launcherFile);
  for (const [id, launcher] of parseLaunchers(readRecord(added), added)) {
    if (table.has(id)) throw new Unrunnable(`${added}: launcher ${id} is already in ${path}`);
    table.set(id, launcher);
  }
  return table;
}

function skillFiles(path: string, name: string, above: readonly string[]): Array<readonly [string, string]> {
  let folder = false;
  try {
    const found = statSync(path);
    if (found.isFile()) return [[name, createHash("sha256").update(readFileSync(path)).digest("hex")]];
    folder = found.isDirectory();
  } catch (error) {
    throw new Unrunnable(`cannot read the skill path ${path}: ${errorCode(error)}`);
  }
  const real = physical(path);
  if (!folder || above.includes(real)) return [];
  return readdirSync(path).filter(entry => entry !== ".git").sort().flatMap(entry => skillFiles(join(path, entry), `${name}/${entry}`, [...above, real]));
}

export function skillDigest(home: string, paths: readonly string[]): string {
  return sha256([...paths].sort().flatMap(path => skillFiles(join(home, path), path, [])));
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

function numberedDirs(folder: string): number[] {
  if (!isDirectory(folder)) return [];
  return readdirSync(folder).filter(name => /^[1-9]\d*$/.test(name)).map(Number).sort((left, right) => left - right);
}

function readAttempts(results: string): AttemptRecord[] {
  const runs = join(results, "runs");
  const records: AttemptRecord[] = [];
  for (const caseId of isDirectory(runs) ? readdirSync(runs).sort() : []) {
    for (const launcherId of isDirectory(join(runs, caseId)) ? readdirSync(join(runs, caseId)).sort() : []) {
      for (const attempt of numberedDirs(join(runs, caseId, launcherId))) {
        const path = join(runs, caseId, launcherId, String(attempt), "attempt.json");
        if (isFile(path)) records.push(readRecord(path) as unknown as AttemptRecord);
      }
    }
  }
  return records;
}

function childEnv(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const dropped = [...PARENT_SESSION_VARIABLES, ...PARENT_FOLDER_VARIABLES];
  return Object.fromEntries(Object.entries(withoutGitVariables(parent)).filter(([key]) => !dropped.includes(key)));
}

function normalModel(model: string): string {
  return model.trim().replace(/\[1m\]$/, "");
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isAlias(model: string): boolean {
  return !/\d/.test(model);
}

function sameModel(pinned: string, found: string): boolean {
  const [pin, model] = [normalModel(pinned), normalModel(found)];
  return model === pin || (isAlias(pin) && new RegExp(`^claude-${escaped(pin)}(?:-\\d+)+$`, "i").test(model));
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

function passForm(line: string, word: string): string | null {
  const open = `${word} (`;
  if (!line.startsWith(open)) return null;
  let depth = 1;
  for (let index = open.length; index < line.length; index += 1) {
    if (line[index] === "(") depth += 1;
    else if (line[index] === ")") depth -= 1;
    if (depth === 0) return /^[*_`]*(?:[.:](?:\s.*)?)?$/.test(line.slice(index + 1)) ? line.slice(open.length, index) : null;
  }
  return null;
}

function reviewPass(reply: string, passes: number, pinned: string): string | number {
  const lines = reply.split(/\r?\n/).flatMap(line => {
    const match = REVIEW_PASS_LINE.exec(line);
    return match === null ? [] : [match[1]];
  });
  if (lines.length === 0) return "the reply has no Review pass line";
  if (lines.length > 1) return `the reply has ${lines.length} Review pass lines`;
  const line = lines[0];
  const inline = passForm(line, "inline");
  if (inline !== null) return `inline pass (${inline})`;
  if (/^blocked\b/.test(line)) return `blocked pass: ${line}`;
  const delegated = passForm(line, "delegated");
  const [head, ...entries] = delegated === null ? [""] : delegated.split("; ");
  const named = /^(.+?)(?: ×(\d+))?$/.exec(head);
  if (named === null) return `unreadable Review pass line: ${line}`;
  if (!sameModel(pinned, named[1])) return `reviewer model ${named[1]}, pinned ${pinned}`;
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
  return requested;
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
    const found = texts(select(events, selector)).filter(value => field !== "model" || value !== SYNTHETIC_MODEL);
    if (found.length === 0) return `${missing} ${field} record`;
    const other = found.find(value => (field === "model" ? !sameModel(pins.model, value) : value !== pinned));
    if (other !== undefined) return `${shown} ${field} ${other}, pinned ${pinned}`;
  }
  return null;
}

function recordReason(record: NonNullable<Launcher["reviewerRecord"]>, pins: Pins, events: readonly unknown[]): string | null {
  if (record.fallback !== undefined && select(events, record.fallback).length > 0) return "the event log shows a model fallback";
  return pinReason(record, pins, events, "the event log holds no reviewer", "the reviewer record shows");
}

function filesReason(files: ReviewerFiles, pins: Pins, reviewers: readonly ReviewerSession[], requested: number): string | null {
  if (reviewers.length === 0) return "the event log names no reviewer session";
  if (reviewers.length < requested) {
    return `the event log names ${reviewers.length} reviewer session${reviewers.length === 1 ? "" : "s"}, the Review pass line claims ${requested}`;
  }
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
): Classed {
  const completed = attempt.outcome === "completed";
  if (launcher.class === "harvest") return completed ? { class: "harvest", reason: null } : { class: "failed", reason: attempt.reason ?? attempt.outcome };
  if (!completed) return { class: "not-counted", reason: attempt.reason ?? attempt.outcome };
  if (launcher.class === "plain") return { class: "counted", reason: null };
  if (pins === undefined) throw new Unrunnable(`launcher ${launcher.id} has no reviewer pins`);
  const pass = reviewPass(reply ?? "", launcher.passes, pins.model);
  const reason = typeof pass === "string" ? pass :
    (launcher.reviewerRecord === undefined ? null : recordReason(launcher.reviewerRecord, pins, events)) ??
    (launcher.reviewerFiles === undefined ? null : filesReason(launcher.reviewerFiles, pins, reviewers, pass));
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

function unownedItems(kitRoot: string, home: string): string[] {
  const source = AGENT_SOURCES.find(entry => home.endsWith(sep + normalize(entry.home)));
  const isPresent = (path: string) => lstatSync(join(home, path), { throwIfNoEntry: false }) !== undefined;
  const skills = readdirSync(join(kitRoot, "skills"), { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => join("skills", entry.name))
    .filter(path => isPresent(path) && !(isDirectory(join(home, path)) && isFile(join(home, path, KIT_MARKER))));
  const agents = source === undefined ? [] : readdirSync(join(kitRoot, source.dir))
    .filter(name => name.endsWith(source.extension))
    .filter(name => isPresent(join("agents", name)) && !isFile(join(home, "agents", AGENT_MARKER_PREFIX + basename(name, source.extension))))
    .map(name => join("agents", name));
  return [...skills.sort(), ...agents.sort()].map(path => `${join(source?.home ?? basename(home), path)}: ${UNOWNED}`);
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
  differences.push(...homes.flatMap(home => unownedItems(kitRoot, home)));
  return { commit, differences };
}

function kitRootDifference(kitRoot: string): string | null {
  const config = join(homedir(), ".config", "agents-kit", "config.json");
  const value = existsSync(config) ? readRecord(config).kitRoot : undefined;
  if (value === undefined) return `${config} sets no kitRoot, so sessions do not take their scripts from the --kit checkout ${kitRoot}`;
  const path = typeof value === "string" ? value.replace(/^~(?=\/|$)/, () => homedir()) : "";
  if (!isAbsolute(path)) throw new Unrunnable(`kitRoot in ${config} must be an absolute or ~/ path`);
  const configured = physical(path);
  return configured === kitRoot ? null : `kitRoot in ${config} resolves to ${configured}, not to the --kit checkout ${kitRoot}`;
}

function homeDifference(launcher: Launcher): string | null {
  if (launcher.home === undefined) return null;
  const home = join(homedir(), launcher.home);
  const variable = HOME_VARIABLES.get(relative(homedir(), home));
  const value = variable === undefined ? "" : process.env[variable] ?? "";
  if (value === "" || (isAbsolute(value) && physical(value) === physical(home))) return null;
  const place = isAbsolute(value) ? `resolves to ${physical(value)}` : `holds ${value}, which each session resolves in its case folder`;
  return `${variable} ${place}, not to ${home}, the home launcher ${launcher.id} runs on`;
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

  async launch({ command, args, root, prefix, input, env, timeoutSeconds }: LaunchOptions): Promise<Launch> {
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

async function withSignals(session: Session, work: () => Promise<void>): Promise<void> {
  const cancel = (signal: NodeJS.Signals) => session.cancel(signal);
  for (const signal of SIGNALS) process.on(signal, cancel);
  try {
    await work();
  } finally {
    for (const signal of SIGNALS) process.removeListener(signal, cancel);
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

function launchArgs(launcher: Launcher, pins: Pins | undefined): string[] {
  return launcher.args.map(arg => (arg === PROMPT ? launcher.prompt : arg.replace(PIN_SLOT, (slot, field: keyof Pins) => pins?.[field] ?? slot)));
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
  const args = launchArgs(launcher, plan.pins);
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
    maskedModels: [...plan.masked],
    findings: null,
    kitCommit: plan.kitCommit,
    skillDigest: plan.skillDigest,
    class: null,
    classReason: null,
    provisional: null,
    kitChanges: [],
  };
  writeJson(join(dir, "attempt.json"), record);
  plan.performed.push(record);
  const env = childEnv(process.env);
  let reply: string | undefined;
  let events: unknown[] = [];
  let reviewers: ReviewerSession[] = [];
  try {
    const probe = await session.launch({
      command: launcher.command, args: launcher.version, root: built.target, prefix: join(dir, "version"), input: null, env, timeoutSeconds: VERSION_TIMEOUT_SECONDS,
    });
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
      const result = await session.launch({
        command: launcher.command, args, root: built.target, prefix: join(dir, "session"), input: record.command.input, env, timeoutSeconds: launcher.timeoutSeconds,
      });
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
        record.maskedModels = [...new Set([...plan.masked, ...record.reviewers.flatMap(reviewer => reviewer.model)])];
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
    record.provisional = classify(launcher, plan.pins, record, reply ?? null, events, reviewers);
  } finally {
    record.finishedAt = new Date().toISOString();
    writeJson(join(dir, "attempt.json"), record);
    rmSync(built.target, { recursive: true, force: true });
  }
  return record;
}

function isUsable(runClass: RunClass | null): boolean {
  return runClass === "counted" || runClass === "harvest";
}

function promote(results: string, record: AttemptRecord, kitChanges: string[]): void {
  const classed = record.provisional;
  const downgraded = kitChanges.length > 0 && classed?.class === "counted";
  const final = {
    class: downgraded ? "not-counted" as const : classed?.class ?? null,
    classReason: downgraded ? `the kit changed during the suite: ${kitChanges.join("; ")}` : classed?.reason ?? null,
    provisional: null,
    kitChanges,
  };
  writeJson(join(attemptDir(results, record), "attempt.json"), { ...record, ...final });
  Object.assign(record, final);
}

function isCurrentCase(commits: ReadonlyMap<string, CaseCommits>, record: AttemptRecord): boolean {
  const now = commits.get(record.case);
  return record.base === now?.base && record.head === now?.head;
}

function changeReason(launchers: ReadonlyMap<string, Launcher>, commits: ReadonlyMap<string, CaseCommits>, record: AttemptRecord): string | null {
  const launcher = launchers.get(record.launcher);
  if (launcher === undefined) return `launcher ${record.launcher} is not in the table`;
  if (record.launcherDigest !== launcher.digest) return "the launcher entry changed since this run";
  return isCurrentCase(commits, record) ? null : "the case changed since this run";
}

function listCases(suiteDir: string): string[] {
  const casesDir = join(suiteDir, "cases");
  if (!isDirectory(casesDir)) throw new Unrunnable(`${casesDir} is not a directory`);
  return readdirSync(casesDir).filter(name => isDirectory(join(casesDir, name))).sort();
}

function planRun(request: RunRequest): RunPlan {
  const suiteDir = resolve(request.suite);
  const caseIds = selectCases(suiteDir, request.cases);
  for (const caseId of caseIds) prepareCase(suiteDir, caseId);
  const table = readLaunchers(suiteDir, request.launcherFile);
  if (request.launchers.length === 0) throw new Unrunnable(`run needs at least one --launcher\n${USAGE}`);
  const launchers = [...new Set(request.launchers)].map(id => {
    const launcher = table.get(id);
    if (launcher === undefined) throw new Unrunnable(`unknown launcher ${id}; the table holds ${[...table.keys()].join(", ")}`);
    return launcher;
  });
  const skills = new Map(launchers.flatMap(launcher => (launcher.skill === undefined ? [] : [[launcher.id, skillDigest(homedir(), launcher.skill)] as const])));
  const kitRoot = physical(resolve(request.kit));
  const pins = new Map<string, Pins>();
  for (const launcher of launchers) {
    if (launcher.pin === undefined) continue;
    const pinned = readPins(kitRoot, launcher.pin);
    if ((launcher.reviewerRecord?.effort ?? launcher.reviewerFiles?.effort) !== undefined && pinned.effort === null) {
      throw new Unrunnable(`launcher ${launcher.id} reads the reviewer's effort, but ${launcher.pin} pins none`);
    }
    if (pinned.effort === null && launcher.args.some(arg => arg.includes(EFFORT_SLOT))) {
      throw new Unrunnable(`launcher ${launcher.id} uses ${EFFORT_SLOT} in its "args", but ${launcher.pin} pins none`);
    }
    pins.set(launcher.id, pinned);
  }
  const masked = pinnedModels(table.values(), kitRoot);
  const results = physical(resolve(request.results));
  for (const folder of [HELPER_ROOT, kitRoot, suiteDir]) {
    if (isInside(results, folder)) throw new Unrunnable(`the results folder must lie outside ${folder}: ${results}`);
  }
  const homes = new Map(launchers.flatMap(launcher => (launcher.home === undefined ? [] : [[launcher.home, join(homedir(), launcher.home)] as const])));
  return { suiteDir, caseIds, launchers, skills, kitRoot, pins, masked, results, homes };
}

function checkKit({ launchers, kitRoot, homes }: RunPlan): KitState | null {
  for (const launcher of launchers) {
    const elsewhere = homeDifference(launcher);
    if (elsewhere !== null) throw new Refused(`run refused: ${elsewhere}`);
  }
  const misplaced = homes.size === 0 ? null : kitRootDifference(kitRoot);
  if (misplaced !== null) throw new Refused(`run refused: ${misplaced}`);
  const start = homes.size === 0 ? null : kitState(kitRoot, [...homes.values()]);
  if (start !== null && start.differences.length > 0) {
    throw new Refused(`run refused: the checkout or an installed kit differs in runtime files:\n${start.differences.map(line => `  ${line}`).join("\n")}`);
  }
  return start;
}

function checkSaved({ launchers, skills, results, homes }: RunPlan, start: KitState | null): { readonly saved: SavedSuite | null; readonly existing: readonly AttemptRecord[] } {
  const saved = readSaved(results);
  if (start !== null && saved !== null && saved.kitCommit !== null && saved.kitCommit !== start.commit) {
    throw new Refused(`run refused: the kit commit differs from the saved results: saved ${saved.kitCommit}, now ${start.commit}`);
  }
  for (const [name, path] of homes) {
    const before = saved?.homes[name];
    if (before !== undefined && before !== path) throw new Refused(`run refused: the install differs from the saved results: ${name} was ${before}, now ${path}`);
  }
  const existing = readAttempts(results);
  for (const launcher of launchers) {
    const now = skills.get(launcher.id);
    const before = distinct(existing.filter(record => record.launcher === launcher.id && record.launcherDigest === launcher.digest).map(record => record.skillDigest));
    if (now !== undefined && before.some(digest => digest !== now)) {
      throw new Refused(`run refused: the skill files of launcher ${launcher.id} differ from its saved runs: saved ${before.join(", ")}, now ${now}`);
    }
  }
  return { saved, existing };
}

function saveSuite({ results, homes }: RunPlan, start: KitState | null, saved: SavedSuite | null): string | null {
  try {
    mkdirSync(results, { recursive: true });
  } catch (error) {
    throw new Unrunnable(`cannot create ${results}: ${errorCode(error)}`);
  }
  const kitCommit = start?.commit ?? saved?.kitCommit ?? null;
  writeJson(join(results, "suite.json"), { kitCommit, homes: { ...saved?.homes, ...Object.fromEntries(homes) } });
  return kitCommit;
}

async function runAttempts(schedule: Schedule, session: Session): Promise<void> {
  const { suiteDir, caseIds, launchers, skills, kitRoot, pins, masked, results, homes, runs, extra, start, existing, commits, performed, skillChanges } = schedule;
  const taken = new Set(existing.map(record => record.casePath));
  const names = [...new Set([
    ...caseIds,
    ...launchers.flatMap(launcher => [launcher.id, basename(launcher.command)]),
    ...[...homes.keys()].flatMap(home => home.split("/").map(part => part.replace(/^\.+/, ""))).filter(part => part !== ""),
  ].map(name => name.toLowerCase()))];
  await withSignals(session, async () => {
    for (const caseId of caseIds) {
      for (const launcher of launchers) {
        const folder = join(results, "runs", caseId, launcher.id);
        const current = existing.filter(record => record.case === caseId && record.launcher === launcher.id && record.launcherDigest === launcher.digest && isCurrentCase(commits, record));
        let tried = current.filter(record => record.outcome === "completed" || record.outcome === "failed").length;
        let usable = current.filter(record => isUsable(record.class)).length;
        while (usable < runs && tried < runs + extra && session.cancelled === null && skillChanges.length === 0) {
          const number = (numberedDirs(folder).at(-1) ?? 0) + 1;
          mkdirSync(folder, { recursive: true });
          const record = await attempt({
            suite: suiteDir, caseId, launcher, attempt: number, dir: join(folder, String(number)), taken, names,
            outside: [results, HELPER_ROOT, kitRoot, suiteDir], kitCommit: start?.commit ?? null, skillDigest: skills.get(launcher.id) ?? null, pins: pins.get(launcher.id),
            masked, performed,
          }, session);
          const skillNow = launcher.skill === undefined ? null : skillDigest(homedir(), launcher.skill);
          if (skillNow !== record.skillDigest) {
            const change = `the skill files of launcher ${launcher.id} changed during the suite: ${record.skillDigest} -> ${skillNow}`;
            skillChanges.push(change);
            if (record.provisional?.class === "counted") record.provisional = { class: "not-counted", reason: change };
            writeJson(join(attemptDir(results, record), "attempt.json"), record);
          }
          if (record.outcome === "completed" || record.outcome === "failed") tried += 1;
          if (isUsable(record.provisional?.class ?? null)) usable += 1;
        }
      }
    }
  });
}

export async function run(request: RunRequest): Promise<{ readonly summary: RunSummary; readonly stopped: Failure | null }> {
  const plan = planRun(request);
  const { results, kitRoot, homes } = plan;
  const start = checkKit(plan);
  const { saved, existing } = checkSaved(plan, start);
  const commits = caseCommits(plan.suiteDir, plan.caseIds);
  const kitCommit = saveSuite(plan, start, saved);
  const session = new Session();
  const performed: AttemptRecord[] = [];
  const skillChanges: string[] = [];
  const kitChanges: string[] = [];
  let stopped: Failure | null = null;
  try {
    await runAttempts({ ...plan, runs: request.runs, extra: request.extra, start, existing, commits, performed, skillChanges }, session);
    if (start !== null && performed.length > 0) {
      const end = kitState(kitRoot, [...homes.values()]);
      const moved = kitRootDifference(kitRoot);
      if (end.commit !== start.commit) kitChanges.push(`kit commit changed during the suite: ${start.commit} -> ${end.commit}`);
      kitChanges.push(...end.differences);
      if (moved !== null) kitChanges.push(moved);
    }
    for (const record of performed) promote(results, record, kitChanges);
  } catch (error) {
    if (performed.length === 0) throw error;
    stopped = describeFailure(error);
  }
  const summary = {
    results,
    cancelled: session.cancelled,
    kitCommit,
    kitChanges,
    skillChanges,
    error: stopped?.message ?? null,
    attempts: performed.map(record => ({
      case: record.case, launcher: record.launcher, attempt: record.attempt, outcome: record.outcome, reason: record.reason,
      class: record.class, classReason: record.classReason,
    })),
  };
  return { summary, stopped };
}

type Scope = (typeof SCOPES)[number];
export type Grade = (typeof GRADES)[number];
export type Standing = "reported" | "lower" | "absent";
type Source = "reply" | "findings";
type AttemptKey = Pick<AttemptRecord, "case" | "launcher" | "attempt" | "class">;

export interface Judge {
  readonly command: string;
  readonly model: string;
  readonly args: readonly string[];
  readonly version: readonly string[];
  readonly timeoutSeconds: number;
  readonly answer: Selector;
  readonly modelRecords: readonly Selector[];
  readonly usage: Readonly<Record<string, Selector>>;
  readonly system: string;
  readonly template: string;
  readonly unmatched: Readonly<Record<Scope, string>>;
  readonly grades: Readonly<Record<(typeof GRADE_SIDES)[number], string>>;
  readonly schema: Readonly<Record<string, unknown>>;
  readonly entry: Readonly<Record<string, unknown>>;
}

export interface EntryVerdict {
  readonly id: string;
  readonly grade: Grade;
  readonly evidence: string;
}

export interface UnmatchedFinding {
  readonly severity: string;
  readonly location: string;
  readonly summary: string;
}

export interface Answer {
  readonly entries: readonly EntryVerdict[];
  readonly unmatched: readonly UnmatchedFinding[];
}

export type Checked = { readonly answer: Answer; readonly reason: null } | { readonly answer: null; readonly reason: string };

export interface JudgeContext {
  readonly judge: Judge;
  readonly models: readonly string[];
  readonly registries: ReadonlyMap<string, readonly RegistryEntry[]>;
  readonly launchers: ReadonlyMap<string, Launcher>;
}

export interface JudgeView {
  readonly prompt: string;
  readonly digest: string;
  readonly source: Source;
  readonly scope: Scope;
}

interface Judgment {
  case: string;
  launcher: string;
  attempt: number;
  pass: number;
  outcome: "judged" | "failed";
  reason: string | null;
  source: Source;
  scope: Scope;
  digest: string;
  model: string;
  command: { command: string; args: string[] };
  startedAt: string;
  finishedAt: string | null;
  version: string | null;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  unreadableEvents: number;
  usage: Record<string, unknown>;
  entries: EntryVerdict[] | null;
  unmatched: UnmatchedFinding[] | null;
}

export interface JudgeRequest {
  readonly suite: string;
  readonly results: string;
  readonly cases: readonly string[];
  readonly passes: number;
  readonly kit: string;
  readonly launcherFile?: string;
}

export interface JudgeSummary {
  readonly results: string;
  readonly cancelled: NodeJS.Signals | null;
  readonly current: number;
  readonly judgments: ReadonlyArray<Pick<Judgment, "case" | "launcher" | "attempt" | "pass" | "outcome" | "reason">>;
}

function sha256(value: unknown): string {
  return createHash("sha256").update(canonical(value)).digest("hex");
}

function selectCases(suiteDir: string, requested: readonly string[]): string[] {
  if (requested.length === 0) return listCases(suiteDir);
  for (const caseId of requested) {
    if (!CASE_ID.test(caseId)) throw new Unrunnable(`case id must use lowercase letters, digits, and hyphens: ${caseId}`);
  }
  return [...new Set(requested)];
}

function attemptDir(results: string, record: AttemptKey): string {
  return join(results, "runs", record.case, record.launcher, String(record.attempt));
}

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new Unrunnable(`cannot read ${path}: ${errorCode(error)}`);
  }
}

function checkSchema(schema: unknown, at: string): void {
  if (!isRecord(schema)) throw new Unrunnable(`${at} must be an object`);
  onlyKeys(schema, SCHEMA_KEYWORDS, at);
  const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.some(type => !SCHEMA_TYPES.includes(type as string))) throw new Unrunnable(`${at} "type" must name JSON types`);
  if (schema.required !== undefined) textList(schema.required, `${at} "required"`);
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== "boolean") throw new Unrunnable(`${at} "additionalProperties" must be true or false`);
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || schema.enum.length === 0)) throw new Unrunnable(`${at} "enum" must be a non-empty list`);
  if (schema.items !== undefined) checkSchema(schema.items, `${at} items`);
  if (schema.properties !== undefined) {
    if (!isRecord(schema.properties)) throw new Unrunnable(`${at} "properties" must be an object`);
    for (const [key, value] of Object.entries(schema.properties)) checkSchema(value, `${at} property "${key}"`);
  }
}

function hasType(value: unknown, type: unknown): boolean {
  switch (type) {
    case "object": return isRecord(value);
    case "array": return Array.isArray(value);
    case "string": return typeof value === "string";
    case "boolean": return typeof value === "boolean";
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "integer": return Number.isInteger(value);
    default: return value === null;
  }
}

function conforms(value: unknown, schema: Readonly<Record<string, unknown>>, at: string): string | null {
  const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.length > 0 && !types.some(type => hasType(value, type))) return `${at} must be ${types.join(" or ")}`;
  if (Array.isArray(schema.enum) && !schema.enum.some(allowed => canonical(allowed) === canonical(value))) return `${at} must be one of the listed values`;
  if (isRecord(value)) {
    const properties = isRecord(schema.properties) ? schema.properties : {};
    const missing = (Array.isArray(schema.required) ? schema.required : []).find(key => !Object.hasOwn(value, key));
    if (missing !== undefined) return `${at} lacks "${missing}"`;
    for (const [key, item] of Object.entries(value)) {
      if (!Object.hasOwn(properties, key)) {
        if (schema.additionalProperties === false) return `${at} holds an unexpected "${key}"`;
        continue;
      }
      const problem = conforms(item, properties[key] as Record<string, unknown>, `${at}.${key}`);
      if (problem !== null) return problem;
    }
  }
  if (Array.isArray(value) && isRecord(schema.items)) {
    for (const [index, item] of value.entries()) {
      const problem = conforms(item, schema.items, `${at}[${index}]`);
      if (problem !== null) return problem;
    }
  }
  return null;
}

export function parseJudge(source: unknown, template: (name: string) => string, label: string): Judge {
  if (!isRecord(source)) throw new Unrunnable(`${label} must hold a JSON object`);
  onlyKeys(source, JUDGE_FIELDS, label);
  const args = source.args;
  if (!Array.isArray(args) || args.some(arg => typeof arg !== "string" || arg.includes("\0"))) throw new Unrunnable(`${label} "args" must be a list of strings`);
  for (const slot of [...JUDGE_SLOTS, PROMPT]) {
    const uses = args.filter(arg => arg === slot).length;
    if (uses > 1 || (uses === 0 && slot !== PROMPT)) throw new Unrunnable(`${label} "args" must hold ${slot} ${slot === PROMPT ? "at most " : ""}once`);
  }
  const version = textList(source.version, `${label} "version"`);
  if (version.length === 0) throw new Unrunnable(`${label} "version" must name the arguments that print the CLI version`);
  if (!Array.isArray(source.modelRecords) || source.modelRecords.length === 0) throw new Unrunnable(`${label} "modelRecords" must be a non-empty list of selectors`);
  const unmatched = source.unmatched;
  if (!isRecord(unmatched)) throw new Unrunnable(`${label} "unmatched" must be an object`);
  onlyKeys(unmatched, SCOPES, `${label} "unmatched"`);
  const grades = source.grades;
  if (!isRecord(grades)) throw new Unrunnable(`${label} "grades" must be an object`);
  onlyKeys(grades, GRADE_SIDES, `${label} "grades"`);
  const gradeSentence = (side: (typeof GRADE_SIDES)[number]) => {
    const sentence = requiredText(grades, side, `${label} "grades"`);
    if (sentence.split(WORDS).length !== 2) throw new Unrunnable(`${label} "grades" "${side}" must hold ${WORDS} once`);
    return sentence;
  };
  const name = treePath(source.template, label, `"template"`);
  const text = template(name);
  for (const slot of TEMPLATE_SLOTS) {
    if (text.split(slot).length !== 2) throw new Unrunnable(`${label}: the template ${name} must hold ${slot} once`);
  }
  checkSchema(source.schema, `${label} "schema"`);
  return {
    command: requiredText(source, "command", label),
    model: requiredText(source, "model", label),
    args: args as string[],
    version,
    timeoutSeconds: positiveSeconds(source.timeoutSeconds, label),
    answer: readSelector(source.answer, `${label} "answer"`),
    modelRecords: source.modelRecords.map((selector, index) => readSelector(selector, `${label} "modelRecords" ${index + 1}`)),
    usage: readUsage(source.usage, label),
    system: requiredText(source, "system", label),
    template: text,
    unmatched: { graded: requiredText(unmatched, "graded", `${label} "unmatched"`), all: requiredText(unmatched, "all", `${label} "unmatched"`) },
    grades: { counted: gradeSentence("counted"), lower: gradeSentence("lower") },
    schema: source.schema as Record<string, unknown>,
    entry: { ...source, template: text },
  };
}

export function readJudge(suite: string): Judge {
  const path = join(resolve(suite), "judge.json");
  return parseJudge(readRecord(path), name => readText(join(resolve(suite), name)), path);
}

function masked(text: string, patterns: readonly string[], mask: string): string {
  return [...new Set(patterns)].sort((left, right) => right.length - left.length)
    .reduce((kept, pattern) => kept.replace(new RegExp(pattern, "gi"), () => mask), text);
}

function modelPattern(model: string): string {
  const name = escaped(normalModel(model));
  return isAlias(model) ? `(?<![a-z0-9])(?:claude-)?${name}(?:-\\d+)*(?:\\[1m\\])?(?![a-z0-9])` : `${name}(?:\\[1m\\])?`;
}

export function judgeInput(text: string, models: readonly string[], hide: readonly string[] = []): string {
  const kept = text.split(/\r?\n/).filter(line => !REVIEW_PASS_LINE.test(line) && !REVIEWED_LINE.test(line)).join("\n").trim();
  return masked(masked(kept, models.map(modelPattern), MODEL_MASK), hide.map(escaped), NAME_MASK);
}

function wordList(words: readonly string[]): string {
  const quoted = words.map(word => `"${word}"`);
  return quoted.length < 3 ? quoted.join(" or ") : `${quoted.slice(0, -1).join(", ")}, or ${quoted.at(-1)}`;
}

export function judgePrompt(judge: Judge, entries: readonly RegistryEntry[], input: string, scope: Scope, grades?: Launcher["grades"]): string {
  const sentences = GRADE_SIDES.flatMap(side => (grades === undefined || grades[side].length === 0 ? [] : [judge.grades[side].replace(WORDS, () => wordList(grades[side]))]));
  const values: Readonly<Record<string, string>> = {
    entries: entries.length === 0 ? "(none)" : entries.map(entry => `- id: ${entry.id}\n  location: ${entry.file}:${entry.line}\n  problem: ${entry.problem}`).join("\n"),
    input,
    unmatched: judge.unmatched[scope],
    grades: sentences.length === 0 ? "" : `\n${sentences.join(" ")}\n`,
  };
  return judge.template.replace(TEMPLATE_SLOT, (_slot, key: string) => values[key]);
}

export function checkAnswer(judge: Judge, ids: readonly string[], value: unknown): Checked {
  const failed = (reason: string): Checked => ({ answer: null, reason });
  const problem = conforms(value, judge.schema, "the answer");
  if (problem !== null) return failed(problem);
  if (!isRecord(value) || !Array.isArray(value.entries) || !Array.isArray(value.unmatched)) return failed(`the answer needs "entries" and "unmatched" lists`);
  const verdicts = new Map<string, EntryVerdict>();
  for (const item of value.entries) {
    const grade = isRecord(item) ? GRADES.find(known => known === item.grade) : undefined;
    if (!isRecord(item) || typeof item.id !== "string" || grade === undefined || typeof item.evidence !== "string") {
      return failed(`each entry verdict needs a string "id", a "grade" among ${GRADES.join(", ")}, and a string "evidence"`);
    }
    if (!ids.includes(item.id)) return failed(`the answer names an unknown entry: ${item.id}`);
    if (verdicts.has(item.id)) return failed(`the answer names entry ${item.id} twice`);
    if (grade !== "absent" && item.evidence.trim() === "") return failed(`the answer reports entry ${item.id} without evidence`);
    verdicts.set(item.id, { id: item.id, grade, evidence: item.evidence });
  }
  const missing = ids.filter(id => !verdicts.has(id));
  if (missing.length > 0) return failed(`the answer leaves out ${missing.join(", ")}`);
  const unmatched: UnmatchedFinding[] = [];
  for (const item of value.unmatched) {
    if (!isRecord(item) || typeof item.severity !== "string" || typeof item.location !== "string" || typeof item.summary !== "string") {
      return failed(`each unmatched finding needs a string "severity", "location", and "summary"`);
    }
    unmatched.push({ severity: item.severity, location: item.location, summary: item.summary });
  }
  return { answer: { entries: ids.flatMap(id => verdicts.get(id) ?? []), unmatched }, reason: null };
}

function pinnedModels(launchers: Iterable<Launcher>, kitRoot: string): string[] {
  return [...launchers].flatMap(launcher => (launcher.class === "counted" && launcher.pin !== undefined ? [readPins(kitRoot, launcher.pin).model] : []));
}

export function judgeContext(suite: string, kit: string, caseIds: readonly string[], launcherFile?: string): JudgeContext {
  const launchers = readLaunchers(suite, launcherFile);
  return {
    judge: readJudge(suite),
    models: pinnedModels(launchers.values(), physical(resolve(kit))),
    registries: new Map(caseIds.map(caseId => [caseId, readRegistry(suite, caseId)])),
    launchers,
  };
}

export function judgeView(context: JudgeContext, results: string, record: AttemptKey & Partial<Pick<AttemptRecord, "maskedModels" | "reviewers">>): JudgeView {
  const dir = attemptDir(results, record);
  const entries = context.registries.get(record.case);
  if (entries === undefined) throw new Unrunnable(`case ${record.case} is not selected`);
  const source: Source = record.class === "harvest" && isFile(join(dir, "findings.json")) ? "findings" : "reply";
  const scope: Scope = record.class === "harvest" ? "all" : "graded";
  const text = readText(join(dir, source === "findings" ? "findings.json" : "reply.md"));
  const launcher = context.launchers.get(record.launcher);
  const models = record.maskedModels ?? [...context.models, ...(record.reviewers ?? []).flatMap(reviewer => reviewer.model)];
  const prompt = judgePrompt(context.judge, entries, judgeInput(text, models, launcher?.hide), scope, launcher?.grades);
  return { prompt, digest: sha256({ judge: context.judge.entry, prompt }), source, scope };
}

function readJudgments(dir: string): Map<number, Judgment> {
  const folder = join(dir, "judgments");
  const found = new Map<number, Judgment>();
  for (const pass of numberedDirs(folder)) {
    const path = join(folder, String(pass), "judgment.json");
    if (isFile(path)) found.set(pass, readRecord(path) as unknown as Judgment);
  }
  return found;
}

function isCurrent(judgment: Judgment | undefined, digest: string): judgment is Judgment {
  return judgment !== undefined && judgment.outcome === "judged" && judgment.digest === digest;
}

function shownModels(judge: Judge, events: readonly unknown[]): string[] {
  return [...new Set(judge.modelRecords.flatMap(selector => texts(select(events, selector))).map(normalModel))];
}

function modelReason(judge: Judge, events: readonly unknown[]): string | null {
  const found = shownModels(judge, events);
  if (found.length === 0) return "the event log names no judge model";
  const other = found.find(model => !sameModel(judge.model, model));
  return other === undefined ? null : `the event log shows model ${other}, judge.json names ${judge.model}`;
}

function readAnswer(judge: Judge, ids: readonly string[], events: readonly unknown[]): Checked {
  const value = select(events, judge.answer).at(-1);
  if (value === undefined) return { answer: null, reason: "the event log holds no answer" };
  if (typeof value !== "string") return checkAnswer(judge, ids, value);
  try {
    return checkAnswer(judge, ids, JSON.parse(value));
  } catch {
    return { answer: null, reason: "the answer is not JSON" };
  }
}

interface JudgmentPlan {
  readonly context: JudgeContext;
  readonly record: AttemptKey;
  readonly view: JudgeView;
  readonly dir: string;
  readonly pass: number;
  readonly taken: Set<string>;
  readonly names: readonly string[];
  readonly outside: readonly string[];
}

async function judgeOnce(plan: JudgmentPlan, session: Session): Promise<Judgment | null> {
  const { judge } = plan.context;
  const { view } = plan;
  const folder = join(plan.dir, "judgments");
  mkdirSync(folder, { recursive: true });
  const pending = join(folder, `${PENDING_JUDGMENT}${plan.pass}-${randomBytes(4).toString("hex")}`);
  mkdirSync(pending);
  writeFileSync(join(pending, "prompt.md"), view.prompt);
  const cwd = newCasePath(plan.taken, plan.names, plan.outside);
  mkdirSync(cwd);
  plan.taken.add(cwd);
  const filled: Readonly<Record<string, string>> = { [PROMPT]: view.prompt, "{model}": judge.model, "{system}": judge.system, "{schema}": JSON.stringify(judge.schema) };
  const judgment: Judgment = {
    case: plan.record.case,
    launcher: plan.record.launcher,
    attempt: plan.record.attempt,
    pass: plan.pass,
    outcome: "failed",
    reason: null,
    source: view.source,
    scope: view.scope,
    digest: view.digest,
    model: judge.model,
    command: { command: judge.command, args: judge.args.map(arg => filled[arg] ?? arg) },
    startedAt: new Date().toISOString(),
    finishedAt: null,
    version: null,
    exitCode: null,
    signal: null,
    timedOut: false,
    unreadableEvents: 0,
    usage: {},
    entries: null,
    unmatched: null,
  };
  try {
    const env = childEnv(process.env);
    const probe = await session.launch({
      command: judge.command, args: judge.version, root: cwd, prefix: join(pending, "version"), input: null, env, timeoutSeconds: VERSION_TIMEOUT_SECONDS,
    });
    const version = readFileSync(join(pending, "version.stdout"), "utf8").trim();
    const probeFailure = failure(probe, VERSION_TIMEOUT_SECONDS) ?? (version === "" ? "printed no version" : null);
    if (probeFailure !== null) {
      judgment.reason = `version probe ${probeFailure}`;
    } else if (session.cancelled === null) {
      judgment.version = version;
      const input = judge.args.includes(PROMPT) ? null : view.prompt;
      const result = await session.launch({
        command: judge.command, args: judgment.command.args, root: cwd, prefix: join(pending, "session"), input, env, timeoutSeconds: judge.timeoutSeconds,
      });
      Object.assign(judgment, { exitCode: result.exitCode, signal: result.signal, timedOut: result.timedOut });
      const read = readEvents(join(pending, "session.stdout"));
      judgment.unreadableEvents = read.unreadable;
      judgment.usage = Object.fromEntries(Object.entries(judge.usage).map(([name, selector]) => [name, select(read.events, selector).at(-1) ?? null]));
      const sessionFailure = failure(result, judge.timeoutSeconds);
      if (sessionFailure !== null) {
        judgment.reason = `session ${sessionFailure}`;
      } else {
        const ids = (plan.context.registries.get(plan.record.case) ?? []).map(entry => entry.id);
        const checked = readAnswer(judge, ids, read.events);
        judgment.reason = modelReason(judge, read.events) ?? checked.reason;
        if (judgment.reason === null && checked.answer !== null) {
          judgment.outcome = "judged";
          judgment.model = shownModels(judge, read.events).join(", ");
          judgment.entries = [...checked.answer.entries];
          judgment.unmatched = [...checked.answer.unmatched];
        }
      }
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
  if (session.cancelled !== null) {
    rmSync(pending, { recursive: true, force: true });
    return null;
  }
  judgment.finishedAt = new Date().toISOString();
  writeJson(join(pending, "judgment.json"), judgment);
  const target = join(folder, String(plan.pass));
  rmSync(target, { recursive: true, force: true });
  renameSync(pending, target);
  return judgment;
}

function resultsFolder(path: string): string {
  const results = physical(resolve(path));
  if (!isDirectory(results)) throw new Unrunnable(`${results} is not a results folder`);
  return results;
}

export async function judge(request: JudgeRequest): Promise<JudgeSummary> {
  const suiteDir = resolve(request.suite);
  const caseIds = selectCases(suiteDir, request.cases);
  const context = judgeContext(suiteDir, request.kit, caseIds, request.launcherFile);
  const results = resultsFolder(request.results);
  const commits = caseCommits(suiteDir, caseIds);
  const attempts = readAttempts(results).filter(record => caseIds.includes(record.case) && isUsable(record.class) && changeReason(context.launchers, commits, record) === null);
  const views = attempts.map(record => judgeView(context, results, record));
  const names = [...new Set([
    ...caseIds,
    ...[...context.launchers.values()].flatMap(launcher => [launcher.id, basename(launcher.command)]),
    ...attempts.map(record => record.launcher),
    basename(context.judge.command),
  ].map(name => name.toLowerCase()))];
  const outside = [results, HELPER_ROOT, physical(resolve(request.kit)), suiteDir];
  const taken = new Set<string>();
  const session = new Session();
  const judged: Judgment[] = [];
  let current = 0;
  await withSignals(session, async () => {
    for (const [index, record] of attempts.entries()) {
      const dir = attemptDir(results, record);
      const saved = readJudgments(dir);
      for (let pass = 1; pass <= request.passes && session.cancelled === null; pass += 1) {
        if (isCurrent(saved.get(pass), views[index].digest)) {
          current += 1;
          continue;
        }
        const judgment = await judgeOnce({ context, record, view: views[index], dir, pass, taken, names, outside }, session);
        if (judgment !== null) judged.push(judgment);
      }
    }
  });
  return {
    results,
    cancelled: session.cancelled,
    current,
    judgments: judged.map(judgment => ({
      case: judgment.case, launcher: judgment.launcher, attempt: judgment.attempt, pass: judgment.pass, outcome: judgment.outcome, reason: judgment.reason,
    })),
  };
}

export interface Rate {
  readonly reported: number;
  readonly of: number;
  readonly rate: number | null;
}

export interface Range {
  readonly lowest: number;
  readonly highest: number;
}

type Tokens = Readonly<Record<string, number>>;

export interface RunScore {
  readonly case: string;
  readonly attempt: number;
  readonly planted: Rate;
  readonly harvested: Rate;
  readonly noise: number | null;
  readonly costUsd: number | null;
  readonly tokens: Tokens | null;
}

export interface CaseScore {
  readonly case: string;
  readonly runs: number;
  readonly planted: Rate;
  readonly harvested: Rate;
  readonly plantedPerRun: Range | null;
  readonly noisePerRun: Range | null;
}

export interface EntryScore extends Rate {
  readonly case: string;
  readonly id: string;
  readonly origin: RegistryEntry["origin"];
  readonly verdict: RegistryEntry["verdict"];
  readonly lower: number;
  readonly suppliedByOwnReview: boolean | null;
}

export interface LauncherScore {
  readonly launcher: string;
  readonly class: Launcher["class"];
  readonly skillVersions: readonly string[];
  readonly runs: number;
  readonly planted: Rate;
  readonly plantedAnyGrade: Rate;
  readonly harvested: Rate;
  readonly harvestedAnyGrade: Rate;
  readonly harvestedOthers: Rate;
  readonly cases: readonly CaseScore[];
  readonly entries: readonly EntryScore[];
  readonly perRun: readonly RunScore[];
  readonly meanCostUsd: number | null;
  readonly meanTokens: Tokens | null;
}

export interface SummaryRow {
  readonly review: string;
  readonly launcher: string;
  readonly outside: boolean;
  readonly models: readonly string[];
  readonly efforts: readonly string[];
  readonly runs: number;
  readonly planted: Rate;
  readonly plantedMissed: number;
  readonly plantedMissedRuns: number;
  readonly harvested: Rate;
  readonly harvestedOthers: Rate;
  readonly supplied: number;
  readonly suppliedOf: number;
  readonly meanNoise: number | null;
  readonly meanCostUsd: number | null;
  readonly missingCases: readonly string[];
}

export interface Summary {
  readonly cases: number;
  readonly planted: number;
  readonly harvested: number;
  readonly reviews: readonly SummaryRow[];
}

export interface Listed {
  readonly case: string;
  readonly launcher: string;
  readonly attempt: number;
  readonly class: RunClass | null;
  readonly reason: string;
}

export interface ListedFinding extends UnmatchedFinding {
  readonly case: string;
  readonly launcher: string;
  readonly attempt: number;
  readonly class: RunClass | null;
}

export interface Disagreement {
  readonly case: string;
  readonly launcher: string;
  readonly attempt: number;
  readonly entry: string;
  readonly first: Standing;
  readonly later: Standing;
}

export interface PassAgreement {
  readonly pass: number;
  readonly compared: number;
  readonly agreed: number;
  readonly share: number | null;
  readonly disagreements: readonly Disagreement[];
}

export interface Report {
  readonly results: string;
  readonly kitCommits: readonly string[];
  readonly mixedKitCommits: boolean;
  readonly kitChanged: boolean;
  readonly kitChanges: readonly string[];
  readonly versions: Readonly<Record<string, readonly string[]>>;
  readonly mixedVersions: readonly string[];
  readonly judgeModels: readonly string[];
  readonly mixedJudgeModels: boolean;
  readonly launchers: readonly LauncherScore[];
  readonly summary: Summary;
  readonly agreement: readonly PassAgreement[];
  readonly awaiting: readonly Listed[];
  readonly notCounted: readonly Listed[];
  readonly unmatched: readonly ListedFinding[];
}

export interface ReportRequest {
  readonly suite: string;
  readonly results: string;
  readonly cases: readonly string[];
  readonly kit: string;
  readonly launcherFile?: string;
}

interface ScoredRun {
  readonly record: AttemptRecord;
  readonly reported: ReadonlySet<string>;
  readonly lower: ReadonlySet<string>;
}

function standing(grade: Grade): Standing {
  return grade === "absent" || grade === "lower" ? grade : "reported";
}

function rate(reported: number, of: number): Rate {
  return { reported, of, rate: of === 0 ? null : reported / of };
}

function sumRates(rates: readonly Rate[]): Rate {
  return rate(rates.reduce((sum, item) => sum + item.reported, 0), rates.reduce((sum, item) => sum + item.of, 0));
}

function range(values: ReadonlyArray<number | null>): Range | null {
  const known = values.filter((value): value is number => value !== null);
  return known.length === 0 ? null : { lowest: Math.min(...known), highest: Math.max(...known) };
}

function distinct(values: ReadonlyArray<string | null | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => typeof value === "string" && value !== ""))].sort();
}

function tokenTotals(record: AttemptRecord): Tokens | null {
  const parts = [record.usage?.tokens, ...(record.reviewers ?? []).map(reviewer => reviewer.usage)].filter(isRecord);
  if (parts.length === 0) return null;
  const totals: Record<string, number> = {};
  for (const part of parts) {
    for (const [key, value] of Object.entries(part)) {
      if (typeof value === "number" && Number.isFinite(value)) totals[key] = (totals[key] ?? 0) + value;
    }
  }
  return totals;
}

function meanTokens(runs: readonly RunScore[]): Tokens | null {
  const recorded = runs.flatMap(run => (run.tokens === null ? [] : [run.tokens]));
  if (recorded.length === 0) return null;
  const keys = [...new Set(recorded.flatMap(tokens => Object.keys(tokens)))];
  return Object.fromEntries(keys.map(key => {
    const values = recorded.flatMap(tokens => (key in tokens ? [tokens[key]] : []));
    return [key, values.reduce((sum, value) => sum + value, 0) / values.length];
  }));
}

function entryIds(entries: readonly RegistryEntry[], test: (entry: RegistryEntry) => boolean): string[] {
  return entries.filter(test).map(entry => entry.id);
}

function launcherScore(launcher: Launcher, skillVersions: readonly string[], caseIds: readonly string[], registries: JudgeContext["registries"], scored: readonly ScoredRun[]): LauncherScore {
  const cases: CaseScore[] = [];
  const entries: EntryScore[] = [];
  const perRun: RunScore[] = [];
  const plantedAnyGrade: Rate[] = [];
  const harvestedAnyGrade: Rate[] = [];
  const harvestedOthers: Rate[] = [];
  const supplied = (entry: RegistryEntry) => entry.reportedBy.some(id => launcher.sameReview.includes(id));
  for (const caseId of caseIds) {
    const registry = registries.get(caseId) ?? [];
    const planted = entryIds(registry, entry => entry.origin === "planted" && entry.verdict === "must-catch");
    const harvested = entryIds(registry, entry => entry.origin === "harvested" && entry.verdict === "must-catch");
    const others = entryIds(registry, entry => entry.origin === "harvested" && entry.verdict === "must-catch" && !supplied(entry));
    const noise = entryIds(registry, entry => entry.verdict === "noise");
    const runs = scored.filter(run => run.record.launcher === launcher.id && run.record.case === caseId);
    const reported = (run: ScoredRun, ids: readonly string[]) => ids.filter(id => run.reported.has(id)).length;
    const anyGrade = (ids: readonly string[]) => sumRates(runs.map(run => rate(ids.filter(id => run.reported.has(id) || run.lower.has(id)).length, ids.length)));
    plantedAnyGrade.push(anyGrade(planted));
    harvestedAnyGrade.push(anyGrade(harvested));
    harvestedOthers.push(sumRates(runs.map(run => rate(reported(run, others), others.length))));
    const caseRuns = runs.map(run => {
      const costUsd = run.record.usage?.costUsd;
      return {
        case: caseId,
        attempt: run.record.attempt,
        planted: rate(reported(run, planted), planted.length),
        harvested: rate(reported(run, harvested), harvested.length),
        noise: noise.length === 0 ? null : reported(run, noise),
        costUsd: typeof costUsd === "number" && Number.isFinite(costUsd) ? costUsd : null,
        tokens: tokenTotals(run.record),
      };
    });
    perRun.push(...caseRuns);
    cases.push({
      case: caseId,
      runs: runs.length,
      planted: sumRates(caseRuns.map(run => run.planted)),
      harvested: sumRates(caseRuns.map(run => run.harvested)),
      plantedPerRun: range(caseRuns.map(run => run.planted.rate)),
      noisePerRun: range(caseRuns.map(run => run.noise)),
    });
    entries.push(...registry.map(entry => ({
      case: caseId, id: entry.id, origin: entry.origin, verdict: entry.verdict, ...rate(runs.filter(run => run.reported.has(entry.id)).length, runs.length),
      lower: runs.filter(run => run.lower.has(entry.id)).length,
      suppliedByOwnReview: entry.origin === "harvested" ? supplied(entry) : null,
    })));
  }
  const costs = perRun.flatMap(run => (run.costUsd === null ? [] : [run.costUsd]));
  return {
    launcher: launcher.id,
    class: launcher.class,
    skillVersions,
    runs: perRun.length,
    planted: sumRates(cases.map(item => item.planted)),
    plantedAnyGrade: sumRates(plantedAnyGrade),
    harvested: sumRates(cases.map(item => item.harvested)),
    harvestedAnyGrade: sumRates(harvestedAnyGrade),
    harvestedOthers: sumRates(harvestedOthers),
    cases,
    entries,
    perRun,
    meanCostUsd: costs.length === 0 ? null : costs.reduce((sum, cost) => sum + cost, 0) / costs.length,
    meanTokens: meanTokens(perRun),
  };
}

function flagValue(args: readonly string[], flag: string): string | null {
  const value = args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  return typeof value === "string" && value !== "" ? value : null;
}

function reviewedWith(record: AttemptRecord): { models: string[]; efforts: string[] } {
  const args = record.command?.args ?? [];
  const reviewers = record.reviewers ?? [];
  const named = (values: ReadonlyArray<string | null>) => distinct(values.map(value => (value === null ? null : normalModel(value))).filter(value => value !== SYNTHETIC_MODEL));
  const session = isRecord(record.usage?.models) ? Object.keys(record.usage.models) : [];
  const setting = args.map(arg => EFFORT_SETTING.exec(arg)?.[1] ?? null).find(value => value !== null) ?? null;
  const recorded = distinct(reviewers.flatMap(reviewer => reviewer.effort ?? []));
  return {
    models: [reviewers.flatMap(reviewer => reviewer.model ?? []), session, [flagValue(args, "--model")]].map(named).find(found => found.length > 0) ?? [],
    efforts: recorded.length > 0 ? recorded : distinct([flagValue(args, "--effort") ?? setting]),
  };
}

function summarize(table: ReadonlyMap<string, Launcher>, caseIds: readonly string[], scores: readonly LauncherScore[], registries: JudgeContext["registries"], runs: readonly ScoredRun[]): Summary {
  const order = [...table.keys()];
  const byTable = (left: LauncherScore, right: LauncherScore) => order.indexOf(left.launcher) - order.indexOf(right.launcher);
  const judgedCases = (item: LauncherScore) => item.cases.filter(entry => entry.runs > 0).map(entry => entry.case);
  const read = new Map<string, LauncherScore>();
  for (const item of [...scores].sort(byTable)) {
    const launcher = table.get(item.launcher);
    if (launcher === undefined || item.runs === 0) continue;
    const held = read.get(launcher.sameReview[0]);
    if (held === undefined || item.runs > held.runs) read.set(launcher.sameReview[0], item);
  }
  const chosen = [...read.values()].sort(byTable);
  const covered = caseIds.filter(caseId => chosen.some(item => judgedCases(item).includes(caseId)));
  const known = (origin: RegistryEntry["origin"]) =>
    covered.reduce((sum, caseId) => sum + entryIds(registries.get(caseId) ?? [], entry => entry.origin === origin && entry.verdict === "must-catch").length, 0);
  const reviews: SummaryRow[] = chosen.map(item => {
    const own = judgedCases(item);
    const harvested = item.entries.filter(entry => own.includes(entry.case) && entry.origin === "harvested" && entry.verdict === "must-catch");
    const noise = item.perRun.flatMap(run => (run.noise === null ? [] : [run.noise]));
    const ran = runs.filter(run => run.record.launcher === item.launcher).map(run => reviewedWith(run.record));
    return {
      review: table.get(item.launcher)?.review ?? item.launcher,
      launcher: item.launcher,
      outside: item.class === "plain",
      models: distinct(ran.flatMap(run => run.models)),
      efforts: distinct(ran.flatMap(run => run.efforts)),
      runs: item.runs,
      planted: item.planted,
      plantedMissed: item.entries.filter(entry => entry.origin === "planted" && entry.verdict === "must-catch" && entry.reported < entry.of).length,
      plantedMissedRuns: item.perRun.filter(run => run.planted.reported < run.planted.of).length,
      harvested: item.harvested,
      harvestedOthers: item.harvestedOthers,
      supplied: harvested.filter(entry => entry.suppliedByOwnReview === true).length,
      suppliedOf: harvested.length,
      meanNoise: noise.length === 0 ? null : noise.reduce((sum, count) => sum + count, 0) / noise.length,
      meanCostUsd: item.meanCostUsd,
      missingCases: covered.filter(caseId => !own.includes(caseId)),
    };
  });
  const rank = (row: SummaryRow) => row.harvested.rate ?? -1;
  return { cases: covered.length, planted: known("planted"), harvested: known("harvested"), reviews: reviews.sort((left, right) => rank(right) - rank(left)) };
}

export function report(request: ReportRequest): Report {
  const suiteDir = resolve(request.suite);
  const caseIds = selectCases(suiteDir, request.cases);
  const context = judgeContext(suiteDir, request.kit, caseIds, request.launcherFile);
  const results = resultsFolder(request.results);
  const commits = caseCommits(suiteDir, caseIds);
  const selected = readAttempts(results).filter(record => caseIds.includes(record.case));
  const records = selected.filter(record => changeReason(context.launchers, commits, record) === null);
  const scored: ScoredRun[] = [];
  const awaiting: Listed[] = [];
  const notCounted: Listed[] = [];
  const unmatched: ListedFinding[] = [];
  const tallies = new Map<number, { compared: number; agreed: number; disagreements: Disagreement[] }>();
  const judges: string[] = [];
  for (const record of selected) {
    const named = { case: record.case, launcher: record.launcher, attempt: record.attempt };
    const changed = changeReason(context.launchers, commits, record);
    if (changed !== null || !isUsable(record.class)) {
      const unchecked = record.class === null && record.provisional ? "the suite ended before its end checks" : null;
      notCounted.push({ ...named, class: record.class, reason: changed ?? unchecked ?? record.classReason ?? record.reason ?? record.outcome });
      continue;
    }
    const { digest } = judgeView(context, results, record);
    const saved = readJudgments(attemptDir(results, record));
    const first = saved.get(1);
    if (!isCurrent(first, digest)) {
      const reason = first === undefined ? "no judgment" : first.outcome === "judged" ? "the judgment is stale" : `the judgment failed: ${first.reason}`;
      awaiting.push({ ...named, class: record.class, reason });
      continue;
    }
    unmatched.push(...(first.unmatched ?? []).map(finding => ({ ...named, class: record.class, ...finding })));
    judges.push(...[...saved.values()].filter(judgment => isCurrent(judgment, digest)).map(judgment => judgment.model));
    if (record.class !== "counted") continue;
    const verdicts = new Map((first.entries ?? []).map(entry => [entry.id, standing(entry.grade)]));
    const standingAt = (wanted: Standing) => new Set([...verdicts].filter(([, held]) => held === wanted).map(([id]) => id));
    scored.push({ record, reported: standingAt("reported"), lower: standingAt("lower") });
    for (const [pass, later] of saved) {
      if (pass < 2 || !isCurrent(later, digest)) continue;
      const tally = tallies.get(pass) ?? { compared: 0, agreed: 0, disagreements: [] };
      for (const entry of later.entries ?? []) {
        const firstStanding = verdicts.get(entry.id);
        if (firstStanding === undefined) continue;
        const laterStanding = standing(entry.grade);
        tally.compared += 1;
        if (firstStanding === laterStanding) tally.agreed += 1;
        else tally.disagreements.push({ ...named, entry: entry.id, first: firstStanding, later: laterStanding });
      }
      tallies.set(pass, tally);
    }
  }
  const launcherIds = distinct(records.map(record => record.launcher));
  const versions = Object.fromEntries(launcherIds.map(id => [id, distinct(records.filter(record => record.launcher === id).map(record => record.version))]));
  const kitCommits = distinct(records.map(record => record.kitCommit));
  const kitChanges = distinct(records.flatMap(record => record.kitChanges ?? []));
  const judgeModels = distinct(judges);
  const launchers = distinct(records.filter(record => record.class === "counted").map(record => record.launcher)).flatMap(id => {
    const launcher = context.launchers.get(id);
    const own = records.filter(record => record.launcher === id);
    const counted = caseIds.filter(caseId => own.some(record => record.case === caseId && record.class === "counted"));
    return launcher === undefined ? [] : [launcherScore(launcher, distinct(own.map(record => record.skillDigest)), counted, context.registries, scored)];
  });
  return {
    results,
    kitCommits,
    mixedKitCommits: kitCommits.length > 1,
    kitChanged: kitChanges.length > 0,
    kitChanges,
    versions,
    mixedVersions: launcherIds.filter(id => versions[id].length > 1),
    judgeModels,
    mixedJudgeModels: judgeModels.length > 1,
    launchers,
    summary: summarize(context.launchers, caseIds, launchers, context.registries, scored),
    agreement: [...tallies].sort(([left], [right]) => left - right).map(([pass, tally]) => ({ pass, ...tally, share: tally.compared === 0 ? null : tally.agreed / tally.compared })),
    awaiting,
    notCounted,
    unmatched,
  };
}

function percent(value: number): string {
  return `${Number((value * 100).toFixed(1))}%`;
}

function showRate(value: Rate): string {
  return value.rate === null ? "not available" : `${percent(value.rate)} (${value.reported}/${value.of})`;
}

function showRange(value: Range | null, show: (number: number) => string): string {
  return value === null ? "not available" : `${show(value.lowest)} to ${show(value.highest)}`;
}

function showCost(value: number | null): string {
  return value === null ? "not recorded" : `$${value.toFixed(4)}`;
}

function showTokens(value: Tokens | null): string {
  return value === null ? "not recorded" : Object.entries(value).map(([key, total]) => `${key} ${Number(total.toFixed(1))}`).join(", ");
}

function table(headers: readonly string[], rows: ReadonlyArray<readonly (string | number)[]>): string[] {
  const cell = (value: string | number) => String(value).replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");
  return [`| ${headers.join(" | ")} |`, `|${headers.map(() => " --- |").join("")}`, ...rows.map(row => `| ${row.map(cell).join(" | ")} |`)];
}

function showSupplied(value: boolean | null): string {
  if (value === null) return "not harvested";
  return value ? "yes" : "no";
}

function showSkill(versions: readonly string[]): string {
  if (versions.length === 0) return "not declared";
  return `${versions.map(version => version.slice(0, 12)).join(", ")}${versions.length > 1 ? " (**mixed skill versions**)" : ""}`;
}

const SCORE_HEADERS = [
  "Judged runs", "Planted catch rate", "Planted, any grade", "Harvested catch rate", "Harvested, any grade", "Harvested, other reviews' entries",
  "Mean cost (USD)", "Mean tokens",
];

function scoreRow(item: LauncherScore): Array<string | number> {
  return [
    item.runs, showRate(item.planted), showRate(item.plantedAnyGrade), showRate(item.harvested), showRate(item.harvestedAnyGrade), showRate(item.harvestedOthers),
    showCost(item.meanCostUsd), showTokens(item.meanTokens),
  ];
}

function listing(items: readonly Listed[]): string[] {
  return items.length === 0 ? ["None."] : items.map(item => `- ${item.case} · ${item.launcher} · attempt ${item.attempt} (${item.class ?? "no class"}): ${item.reason}`);
}

const SUMMARY_BAR = 20;

function named(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function wholePercent(value: Rate): string {
  return value.rate === null ? "n/a" : `${Math.round(value.rate * 100)}%`;
}

function aligned(cells: readonly string[], side: "start" | "end"): string[] {
  const width = Math.max(...cells.map(cell => cell.length));
  return cells.map(cell => (side === "start" ? cell.padEnd(width) : cell.padStart(width)));
}

function plantedLines(summary: Summary): string[] {
  if (summary.planted === 0) return ["Planted bugs: none in these cases."];
  const rows = summary.reviews;
  const opening = `Planted bugs (${summary.planted} known): `;
  const full = rows.filter(row => row.planted.of > 0 && row.plantedMissed === 0).map(row => row.review);
  if (rows.length > 1 && full.length === rows.length) return [`${opening}tie. Every review caught all in every run.`];
  const without = rows.filter(row => row.planted.of === 0).map(row => row.review);
  const clauses = [
    ...(full.length === 0 ? [] : [`${named(full)} caught all in every run`]),
    ...rows.filter(row => row.plantedMissed > 0).map(row => `${row.review} missed ${row.plantedMissed}, in ${row.plantedMissedRuns} of ${row.runs} ${row.runs === 1 ? "run" : "runs"}`),
    ...(without.length === 0 ? [] : [`${named(without)} ran on no case with a planted bug`]),
  ];
  return clauses.map((clause, index) => `${index === 0 ? opening : ""}${clause}${index === clauses.length - 1 ? "." : ";"}`);
}

function summaryBlock(scored: Report): string[] {
  const { summary } = scored;
  const rows = summary.reviews;
  const commits = scored.kitCommits.map(commit => commit.slice(0, 8)).join(", ");
  const kit = commits === "" ? "kit not recorded" : `kit ${commits}${scored.mixedKitCommits ? " (mixed)" : ""}`;
  const lines = [`Review eval · ${summary.cases} ${summary.cases === 1 ? "case" : "cases"} · ${kit}`, ""];
  if (rows.length === 0) return [...lines, "No review has a judged run."];
  lines.push(...plantedLines(summary), "");
  const rank = aligned(rows.map((_, index) => String(index + 1)), "end");
  const name = aligned(rows.map(row => `${row.review}${row.outside ? " *" : ""}`), "start");
  const bar = rows.map(row => {
    if (row.harvested.rate === null) return " ".repeat(SUMMARY_BAR);
    const filled = Math.round(row.harvested.rate * SUMMARY_BAR);
    return `${"█".repeat(filled)}${"░".repeat(SUMMARY_BAR - filled)}`;
  });
  const share = aligned(rows.map(row => wholePercent(row.harvested)), "end");
  const known = summary.harvested === 0 ? "none known" : `${summary.harvested} known`;
  const left = aligned([`Other real bugs caught (${known})`, ...rows.map((_, index) => ` ${rank[index]}  ${name[index]}  ${bar[index]}  ${share[index]}`)], "start");
  const noise = aligned(["noise/run", ...rows.map(row => (row.meanNoise === null ? "n/a" : row.meanNoise.toFixed(1)))], "end");
  const cost = aligned(["cost/run", ...rows.map(row => (row.meanCostUsd === null ? "n/a" : `$${row.meanCostUsd.toFixed(2)}`))], "end");
  const runs = aligned(["runs", ...rows.map(row => String(row.runs))], "end");
  const listed = (values: readonly string[]) => (values.length === 0 ? "n/a" : values.join(", "));
  const model = aligned(["model", ...rows.map(row => listed(row.models))], "start");
  const effort = ["effort", ...rows.map(row => listed(row.efforts))];
  lines.push(...left.map((cell, index) => `${cell}  ${noise[index]}  ${cost[index]}  ${runs[index]}  ${model[index]}  ${effort[index]}`));
  if (rows.some(row => row.outside)) lines.push(" * a review skill from outside the kit");
  lines.push(`Launchers read: ${rows.map(row => row.launcher).join(", ")}.`);
  for (const row of rows) {
    if (row.missingCases.length > 0) lines.push(`Not every case: ${row.review} has no judged run on ${named(row.missingCases)}.`);
  }
  if (summary.harvested === 0) return lines;
  const others = [...rows.filter(row => row.harvestedOthers.rate !== null), ...rows.filter(row => row.harvestedOthers.rate === null)];
  lines.push("", "Caveat: a review has a head start on bugs it supplied at harvest.");
  lines.push(`Supplied: ${rows.map(row => `${row.review} ${row.suppliedOf === 0 ? "n/a" : `${row.supplied} of ${row.suppliedOf}`}`).join(", ")}.`);
  lines.push(`Caught of the bugs other reviews supplied: ${others.map(row => `${row.review} ${wholePercent(row.harvestedOthers)}`).join(", ")}.`);
  return lines;
}

export function renderReport(scored: Report): string {
  const lines = ["# Review eval report", "", `Results: \`${scored.results}\``, "", "```text", ...summaryBlock(scored), "```", ""];
  const commits = scored.kitCommits.length === 0 ? "not recorded" : scored.kitCommits.join(", ");
  lines.push(`- Kit commit: ${commits}${scored.mixedKitCommits ? " (**mixed kit commits**)" : ""}`);
  for (const [launcher, versions] of Object.entries(scored.versions)) {
    lines.push(`- CLI version, ${launcher}: ${versions.length === 0 ? "not recorded" : versions.join(", ")}${versions.length > 1 ? " (**mixed CLI versions**)" : ""}`);
  }
  lines.push(`- Judge model: ${scored.judgeModels.length === 0 ? "not recorded" : scored.judgeModels.join(", ")}${scored.mixedJudgeModels ? " (**mixed judge models**)" : ""}`);
  const kit = scored.launchers.filter(item => item.class !== "plain");
  const outside = scored.launchers.filter(item => item.class === "plain");
  for (const item of outside) {
    const versions = item.skillVersions.length === 0 ? "not declared" : item.skillVersions.join(", ");
    lines.push(`- Skill version, ${item.launcher}: ${versions}${item.skillVersions.length > 1 ? " (**mixed skill versions**)" : ""}`);
  }
  lines.push(scored.kitChanged
    ? `- End-of-suite install check: **the kit changed during a suite**: ${scored.kitChanges.join("; ")}`
    : "- End-of-suite install check: no change found");
  lines.push("", "## Scores", "", "Scores count each counted run's first judgment against the registry as it stands now.");
  lines.push("A run reports an entry when its review gives the finding as Critical or Major, or states no grades. A mention at a lower grade adds to no catch rate and no noise count.");
  lines.push("The any-grade columns count those mentions with the reports, over the same runs and entries as the catch rate beside them.");
  lines.push("The last harvested column leaves out the entries that a launcher of the same review reported at harvest.", "");
  lines.push(...(kit.length === 0 ? ["No kit launcher has a counted run."] : table(
    ["Launcher", ...SCORE_HEADERS],
    kit.map(item => [item.launcher, ...scoreRow(item)]),
  )));
  if (outside.length > 0) {
    lines.push("", "## Skills from outside the kit", "", "These launchers run a review skill the kit does not own, on the same cases, judge, and registry.", "");
    lines.push(...table(
      ["Launcher", "Skill version", ...SCORE_HEADERS],
      outside.map(item => [item.launcher, showSkill(item.skillVersions), ...scoreRow(item)]),
    ));
  }
  for (const item of [...kit, ...outside]) {
    lines.push("", `## ${item.launcher}`, "", "### Cases", "");
    lines.push(...table(
      ["Case", "Judged runs", "Planted catch rate", "Harvested catch rate", "Planted per run, lowest to highest", "Noise per run, lowest to highest"],
      item.cases.map(entry => [entry.case, entry.runs, showRate(entry.planted), showRate(entry.harvested), showRange(entry.plantedPerRun, percent), showRange(entry.noisePerRun, String)]),
    ));
    lines.push("", "### Entries", "");
    lines.push(...table(
      ["Case", "Entry", "Origin", "Verdict", "Reported", "Runs with a lower-grade mention", "Supplied by this review"],
      item.entries.map(entry => [entry.case, entry.id, entry.origin, entry.verdict, showRate(entry), entry.lower, showSupplied(entry.suppliedByOwnReview)]),
    ));
    lines.push("", "### Runs", "");
    lines.push(...table(
      ["Case", "Attempt", "Planted", "Harvested", "Noise", "Cost (USD)", "Tokens"],
      item.perRun.map(run => [run.case, run.attempt, showRate(run.planted), showRate(run.harvested), run.noise ?? "not available", showCost(run.costUsd), showTokens(run.tokens)]),
    ));
  }
  lines.push("", "## Pass agreement", "");
  if (scored.agreement.length === 0) lines.push("No counted run has a current later pass.");
  for (const pass of scored.agreement) {
    lines.push(`- Pass 1 and pass ${pass.pass}: ${showRate({ reported: pass.agreed, of: pass.compared, rate: pass.share })} of entry verdicts agree`);
    for (const item of pass.disagreements) {
      const shown: Readonly<Record<Standing, string>> = { reported: "reported", lower: "reported at a lower grade", absent: "not reported" };
      lines.push(`  - ${item.case} · ${item.launcher} · attempt ${item.attempt} · ${item.entry}: pass 1 ${shown[item.first]}, pass ${pass.pass} ${shown[item.later]}`);
    }
  }
  lines.push("", "## Awaiting judge", "", ...listing(scored.awaiting));
  lines.push("", "## Not counted or failed", "", ...listing(scored.notCounted));
  lines.push("", "## Unmatched findings", "", "These need a verdict before they count as noise. They are not scored.", "");
  lines.push(...(scored.unmatched.length === 0 ? ["None."] : table(
    ["Case", "Launcher", "Attempt", "Class", "Severity", "Location", "Summary"],
    scored.unmatched.map(item => [item.case, item.launcher, item.attempt, item.class ?? "no class", item.severity, item.location, item.summary]),
  )));
  return `${lines.join("\n")}\n`;
}

type OptionKind = "once" | "many" | "switch";

function parseOptions(rest: readonly string[], flags: Readonly<Record<string, OptionKind>>): { positional: string[]; values: Map<string, string[]> } {
  const positional: string[] = [];
  const values = new Map<string, string[]>();
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg.startsWith("--")) {
      const kind = flags[arg];
      if (!Object.hasOwn(flags, arg)) throw new Unrunnable(`unknown option ${arg}\n${USAGE}`);
      const list = values.get(arg) ?? [];
      if (list.length > 0 && kind !== "many") throw new Unrunnable(`${arg} may appear once\n${USAGE}`);
      if (kind === "switch") {
        values.set(arg, [""]);
        continue;
      }
      const value = rest[index + 1];
      if (value === undefined) throw new Unrunnable(USAGE);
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

async function main(argv: readonly string[]): Promise<{ output: unknown; status: number; text?: string }> {
  const [command, ...rest] = argv;
  if (command === "build") {
    const { positional, values } = parseOptions(rest, { "--suite": "once" });
    if (positional.length !== 2) throw new Unrunnable(USAGE);
    return { output: build({ suite: values.get("--suite")?.[0] ?? DEFAULT_SUITE, caseId: positional[0], target: positional[1] }), status: 0 };
  }
  if (command === "run") {
    const { positional, values } = parseOptions(rest, { "--suite": "once", "--case": "many", "--launcher": "many", "--runs": "once", "--extra": "once", "--kit": "once", "--launchers": "once" });
    if (positional.length !== 1) throw new Unrunnable(USAGE);
    const { summary, stopped } = await run({
      suite: values.get("--suite")?.[0] ?? DEFAULT_SUITE,
      results: positional[0],
      cases: values.get("--case") ?? [],
      launchers: values.get("--launcher") ?? [],
      runs: count(values, "--runs", 1, 1),
      extra: count(values, "--extra", 0, 0),
      kit: values.get("--kit")?.[0] ?? HELPER_ROOT,
      launcherFile: values.get("--launchers")?.[0],
    });
    if (summary.kitChanges.length > 0) {
      process.stderr.write(`the checkout or an installed kit changed during the suite; its runs are marked:\n${summary.kitChanges.map(line => `  ${line}`).join("\n")}\n`);
    }
    if (summary.skillChanges.length > 0) {
      process.stderr.write(`a skill's files changed during the suite, so no further run was started:\n${summary.skillChanges.map(line => `  ${line}`).join("\n")}\n`);
    }
    if (summary.cancelled !== null) process.stderr.write(`run cancelled by ${summary.cancelled}\n`);
    if (stopped !== null) process.stderr.write(`${stopped.message}\n`);
    return { output: summary, status: stopped !== null ? stopped.status : summary.cancelled !== null ? 2 : summary.kitChanges.length + summary.skillChanges.length > 0 ? 1 : 0 };
  }
  if (command === "judge") {
    const { positional, values } = parseOptions(rest, { "--suite": "once", "--case": "many", "--passes": "once", "--kit": "once", "--launchers": "once" });
    if (positional.length !== 1) throw new Unrunnable(USAGE);
    const summary = await judge({
      suite: values.get("--suite")?.[0] ?? DEFAULT_SUITE,
      results: positional[0],
      cases: values.get("--case") ?? [],
      passes: count(values, "--passes", 1, 1),
      kit: values.get("--kit")?.[0] ?? HELPER_ROOT,
      launcherFile: values.get("--launchers")?.[0],
    });
    const failed = summary.judgments.filter(judgment => judgment.outcome === "failed");
    for (const judgment of failed) {
      process.stderr.write(`judgment failed: ${judgment.case} ${judgment.launcher} ${judgment.attempt} pass ${judgment.pass}: ${judgment.reason}\n`);
    }
    if (summary.cancelled !== null) process.stderr.write(`judge cancelled by ${summary.cancelled}\n`);
    return { output: summary, status: summary.cancelled !== null ? 2 : failed.length > 0 ? 1 : 0 };
  }
  if (command === "report") {
    const { positional, values } = parseOptions(rest, { "--suite": "once", "--case": "many", "--kit": "once", "--json": "switch", "--launchers": "once" });
    if (positional.length !== 1) throw new Unrunnable(USAGE);
    const scored = report({
      suite: values.get("--suite")?.[0] ?? DEFAULT_SUITE,
      results: positional[0],
      cases: values.get("--case") ?? [],
      kit: values.get("--kit")?.[0] ?? HELPER_ROOT,
      launcherFile: values.get("--launchers")?.[0],
    });
    return values.has("--json") ? { output: scored, status: 0 } : { output: scored, status: 0, text: renderReport(scored) };
  }
  throw new Unrunnable(USAGE);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE" && error.code !== "ENOTCONN") throw error;
  });
  try {
    const { output, status, text } = await main(process.argv.slice(2));
    process.stdout.write(text ?? `${JSON.stringify(output)}\n`);
    process.exitCode = status;
  } catch (error) {
    const { message, status } = describeFailure(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = status;
  }
}
