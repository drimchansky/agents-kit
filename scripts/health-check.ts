#!/usr/bin/env node
import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import type { Dirent, Stats } from "node:fs";
import { join, resolve, basename, dirname, relative, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  ARCHIVE_DIR,
  BACKLOG_DIR,
  COMPLETED_LINE,
  angledTargetText,
  classifyWalkEntry,
  holdsRoleFile,
  LIVE_STATUSES,
  NON_DELIVERABLE_FILES,
  PLAN_VOCAB,
  TASK_MAX_KB as DEFAULT_TASK_MAX_KB,
  TASK_HISTORY_FILE,
  skipsTaskMarkdown,
  TERMINAL_STATUSES,
  UNSTARTED_STATUS,
} from "./lifecycle-constants.ts";
import { lastResultLink, resultShapeDiagnostics, resultStepByAnchor, taskState } from "./task-state.ts";
import { markdownLines, sameDiagnostic, validateGoalStructure, withoutCodeSpans, type StructureDiagnostic } from "./goal-structure.ts";
import { readTaskMarkdown, type TaskMarkdown } from "./task-repair.ts";
import { rootHolding } from "./task-move.ts";

process.stdout.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code !== "EPIPE" && err.code !== "ENOTCONN") throw err;
});

const DEFAULT_STALE_DAYS = 30;
const DAY_MS = 86_400_000;
const CURRENT_STATE = /^##[ \t]+Current state\b/im;
const STEP_HEADING = /^#{2,6}[ \t]+Step\b/i;
const TICKET_FILE = "ticket.md";
const HEADING = /^#{1,6}[ \t]+(.+?)[ \t]*#*$/;
const CHECKED_STEP = /^[ \t]*-[ \t]+\[[xX]\]/;
const LINK_TARGET = /\]\([ \t]*(?:<([^<>\n]*)>|((?:[^()\s>]|\([^()\s]*\))+))/g;
const TRAILING_NOISE = /[>\].,;:!?]+$/;
const TARGET_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const STORE_LEVEL_DOCS = new Set<string>(["DECISIONS.md", "DOC_CONVENTIONS.md", "GROUP_CONTEXT.md"]);
const STORE_LEVEL_CITATION = /(?<![A-Za-z0-9_.-])(?:DECISIONS|DOC_CONVENTIONS|GROUP_CONTEXT)\.md(?![A-Za-z0-9])/g;
const PATH_RUN_CHAR = /[A-Za-z0-9._~\/-]/;
const HTML_COMMENT = /<!--[\s\S]*?-->/g;
const BLOCKQUOTE = /^[ \t]*>/;
const LIST_START = /^[ \t]*(?:[-*+]|1[.)])[ \t]/;
const THEMATIC_BREAK = /^[ \t]*(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const MARKER = ".agents-kit";
const CORE_RULES_MARKER = ".agents-kit-core-rules";
const AGENT_MARKER_PREFIX = ".agents-kit-";
const SKILL_NAME = /^[\w-]+$/;
const CLAUDE_HOME_NAME = ".claude";
const CODEX_HOME_NAME = ".codex";
const ANTIGRAVITY_PARENT_NAME = ".gemini";
const ANTIGRAVITY_HOME_NAME = "config";
const ANTIGRAVITY_DISPLAY_NAME = join(ANTIGRAVITY_PARENT_NAME, ANTIGRAVITY_HOME_NAME);
const ANTIGRAVITY_SHARED_SEGMENTS: readonly string[] = [".local", "share", "agents-kit"];
const ANTIGRAVITY_SHARED_DISPLAY = join(...ANTIGRAVITY_SHARED_SEGMENTS);
const REPO_REFERENCES_TARGET = "../../references";
const ANTIGRAVITY_RULE_FRONTMATTER =
  "---\ntrigger: always_on\ndescription: \"Always-on core rules for agents-kit.\"\n---\n\n";
const CODEX_BLOCK_NOTE =
  "The rules below are agents-kit's `CORE_RULES.md`. When a file cites `CORE_RULES.md`, use them, and read the file only to edit, review, or compare it. A `<skill>` block whose path is under `~/.codex/skills/` holds that skill's full `SKILL.md`. Follow it without reading the file again, until a compaction removes it. When `spawn_agent` offers `fork_turns`, pass `\"none\"` in every call for an agent that agents-kit installs in `~/.codex/agents/`. The default, `\"all\"`, copies the whole conversation into the agent.\n\n";
type HomeKind = "claude" | "codex" | "antigravity";
interface AgentSpec {
  readonly dir: readonly string[];
  readonly extension: string;
}
const AGENT_SPECS: Readonly<Record<HomeKind, AgentSpec>> = {
  claude: { dir: ["agents"], extension: "md" },
  codex: { dir: ["agents"], extension: "toml" },
  antigravity: { dir: ["antigravity", "agents"], extension: "md" },
};
const RULE_NAME = "agents-kit-core-rules";
const RULE_FILE = join("rules", `${RULE_NAME}.md`);
const RULE_MARKER = join("rules", CORE_RULES_MARKER);
const SUBAGENT_HOOK_SCRIPT = `const p=require("path").join(require("os").homedir(),".claude","rules","${RULE_NAME}.md");process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"SubagentStart",additionalContext:require("fs").readFileSync(p,"utf8")}}))`;
const PRE_COMPACT_HOOK_SCRIPT = `try{process.stdout.write(require("fs").readFileSync(require("path").join(require("os").homedir(),".claude","references","workflow","compaction-summary.md")))}catch{}`;
interface HookCommand {
  readonly type: string;
  readonly command: string;
  readonly asyncRewake?: boolean;
  readonly timeout?: number;
  readonly if?: string;
}
interface KitHook {
  readonly event: string;
  readonly entry: { readonly matcher?: string; readonly hooks: readonly HookCommand[] };
}
interface HookFile {
  readonly file: string;
  readonly entries: readonly KitHook[];
}

const WATCHDOG_ENV = "env -u NODE_OPTIONS -u NODE_V8_COVERAGE ";

function moduleHook(host: "claude" | "codex", name: "compact" | "watchdog" | "listings"): HookCommand {
  const command = `node -e 'try{require(require("path").join(require("os").homedir(),".${host}","references","hooks","${host}-${name}.mts"))}catch{}'`;
  return { type: "command", command: name === "watchdog" ? WATCHDOG_ENV + command : command };
}

function sessionStartHook(host: "claude" | "codex"): KitHook {
  return {
    event: "SessionStart",
    entry: { matcher: host === "claude" ? "compact" : "^compact$", hooks: [moduleHook(host, "compact")] },
  };
}

const CLAUDE_WATCHDOG = moduleHook("claude", "watchdog");
const CODEX_WATCHDOG = { ...moduleHook("codex", "watchdog"), timeout: 3 };
const CLAUDE_LISTINGS = ["pgrep", "ps", "env", "printenv"].map((program) => ({
  ...moduleHook("claude", "listings"),
  timeout: 5,
  if: `Bash(${program} *)`,
}));
const KIT_HOOKS = {
  claude: {
    file: "settings.json",
    entries: [
      {
        event: "SubagentStart",
        entry: { matcher: "^(Explore|Plan)$", hooks: [{ type: "command", command: `node -e '${SUBAGENT_HOOK_SCRIPT}'` }] },
      },
      { event: "PreCompact", entry: { hooks: [{ type: "command", command: `node -e '${PRE_COMPACT_HOOK_SCRIPT}'` }] } },
      sessionStartHook("claude"),
      { event: "SessionStart", entry: { hooks: [CLAUDE_WATCHDOG] } },
      { event: "CwdChanged", entry: { hooks: [CLAUDE_WATCHDOG] } },
      { event: "FileChanged", entry: { hooks: [{ ...CLAUDE_WATCHDOG, asyncRewake: true }] } },
      { event: "SessionEnd", entry: { hooks: [CLAUDE_WATCHDOG] } },
      { event: "PreToolUse", entry: { matcher: "Bash", hooks: CLAUDE_LISTINGS } },
    ],
  },
  codex: {
    file: "hooks.json",
    entries: [
      sessionStartHook("codex"),
      { event: "UserPromptSubmit", entry: { hooks: [CODEX_WATCHDOG] } },
      { event: "SessionEnd", entry: { hooks: [CODEX_WATCHDOG] } },
    ],
  },
} satisfies Record<"claude" | "codex", HookFile>;
const CLAUDE_WATCH_LIST_EVENTS = ["FileChanged"];

function hookName({ event, entry }: KitHook): string {
  return event === "SessionStart" && entry.hooks[0].command === CLAUDE_WATCHDOG.command ? "SessionStart watchdog" : event;
}

const CODEX_AGENTS_FILE = "AGENTS.md";
const CODEX_OVERRIDE_FILE = "AGENTS.override.md";
const BLOCK_START = "<!-- agents-kit:core-rules:start -->";
const BLOCK_END = "<!-- agents-kit:core-rules:end -->";
const OS_ARTIFACTS = new Set<string>([".DS_Store", ".localized", "Thumbs.db"]);
const STAGING_PREFIX = ".agents-kit-staging.";
const SCRIPTS_DIR = "agents-kit";
const SCRIPTS_SOURCES: readonly string[] = ["scripts", "agents", join("references", "hooks")];
const skipInInstalls = (name: string): boolean => name === MARKER || OS_ARTIFACTS.has(name) || name.startsWith("._");

type TaskCheck =
  | "stale"
  | "done-unarchived"
  | "started-in-backlog"
  | "unknown-status"
  | "legacy-result-status"
  | "dead-anchor"
  | "dead-citation"
  | "citation-form"
  | "goal-id"
  | "result-shape"
  | "no-current-state"
  | "oversized-task"
  | "duplicate-slug"
  | "nested-task";

interface TaskFinding {
  readonly check: TaskCheck;
  readonly path: string;
  readonly detail: string;
  readonly root: string;
}

type UnrootedFinding = Omit<TaskFinding, "root">;

interface InstallFinding {
  readonly check: "install-drift";
  readonly path: string;
  readonly detail: string;
}

type Finding = TaskFinding | InstallFinding;

interface Report {
  readonly findings: readonly Finding[];
  readonly scanned: number;
  readonly unreadable: number;
  readonly unreadablePaths: readonly string[];
}

const warnings: string[] = [];
const unreadableSeen = new Set<string>();

interface ErrorLike {
  readonly code?: string;
  readonly message?: string;
}

function unreachable(kind: string, abs: string, display: string, err: ErrorLike): void {
  if (unreadableSeen.has(abs)) return;
  unreadableSeen.add(abs);
  warnings.push(`unreadable ${kind} ${display}: ${err.code ?? err.message}`);
}

function sortedEntries(dir: string): Dirent[] {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"));
}

function listEntries(dir: string, display: string): Dirent[] {
  try {
    return sortedEntries(dir);
  } catch (err) {
    unreachable("dir", dir, display, err);
    return [];
  }
}

function listEntriesIfPresent(dir: string, display: string): Dirent[] {
  try {
    return sortedEntries(dir);
  } catch (err) {
    if (err.code !== "ENOENT") unreachable("dir", dir, display, err);
    return [];
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function pathExists(path: string): boolean {
  try {
    statSync(resolve(path));
    return true;
  } catch {
    return false;
  }
}

type MarkerState = "owned" | "unowned" | "unreadable";

function markerState(markerPath: string, display: string): MarkerState {
  try {
    return lstatSync(markerPath).isFile() ? "owned" : "unowned";
  } catch (err) {
    if (err.code === "ENOENT") return "unowned";
    unreachable("marker", markerPath, display, err);
    return "unreadable";
  }
}

function physicalPath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

function isDirectory(pathArg: string, label: string): boolean {
  try {
    if (statSync(resolve(pathArg)).isDirectory()) return true;

    unreachable(label, resolve(pathArg), pathArg, { code: "not a directory" });
  } catch (err) {
    unreachable(label, resolve(pathArg), pathArg, err);
  }
  return false;
}

function isAbsent(pathArg: string): boolean {
  try {
    statSync(resolve(pathArg));
    return false;
  } catch (err) {
    return err.code === "ENOENT";
  }
}

function fileText(path: string, display: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    unreachable("file", path, display, err);
    return null;
  }
}

function clip(text: string, max = 60): string {
  const line = text.trim();
  return line.length > max ? line.slice(0, max - 1) + "…" : line;
}

const STATUS_PATTERNS = [
  /^\*\*Status\b[^:*\n]*:?\*\*:?[ \t]*(.+)$/im,
  /^\*\*Status\b[^:\n]*:[ \t]*(.+)$/im,
  /^Status:[ \t]*(.+)$/im,
];

function* liveLines(text: string): Generator<string> {
  for (const line of markdownLines(text)) if (line.live) yield line.visible;
}

function rawStatus(text: string): string | null {
  const header: string[] = [];
  for (const line of liveLines(text)) {
    if (/^#{2,6}[ \t]/.test(line)) break;
    header.push(line);
  }
  const live = header.join("\n");
  for (const pattern of STATUS_PATTERNS) {
    const matched = live.match(pattern);
    if (matched && matched[1].replace(/[*_`]/g, "").trim()) return matched[1].trim();
  }
  return null;
}

interface StatusFields {
  readonly value: string | null;
  readonly raw: string | null;
}

function normalize(raw: string | null): StatusFields {
  if (raw == null) return { value: null, raw: null };
  const cleaned = raw.replace(/[*_`]/g, "").trim();
  const token = (cleaned.split(/[\s,;.]+/)[0] ?? "").toLowerCase().replace(/[^a-z-]/g, "");
  if (PLAN_VOCAB.has(token)) return { value: token, raw: cleaned };
  return { value: "unknown", raw: cleaned.length > 60 ? cleaned.slice(0, 57) + "…" : cleaned };
}

interface RoleFile {
  readonly file: string;
  readonly text: string | null;
}

type RoleStatus = RoleFile & StatusFields;

function roleFileName(entries: readonly Dirent[], exactName: string, suffix: string | null): string | undefined {
  const files = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  if (files.includes(exactName)) return exactName;
  return suffix ? files.find((name) => name.endsWith(suffix) && name !== suffix) : undefined;
}

type MarkdownTexts = ReadonlyMap<string, string | null>;

function markdownTexts(dir: string, display: string, entries: readonly Dirent[]): MarkdownTexts {
  const texts = new Map<string, string | null>();
  for (const entry of entries) {
    if (!entry.isFile() || skipsTaskMarkdown(entry.name) || !entry.name.endsWith(".md")) continue;
    texts.set(entry.name, fileText(join(dir, entry.name), join(display, entry.name)));
  }
  return texts;
}

interface Artifact {
  readonly file: string;
  readonly text: string;
}

function readableArtifacts(texts: MarkdownTexts): Artifact[] {
  const out: Artifact[] = [];
  for (const [file, text] of texts) {
    if (text !== null) out.push({ file, text });
  }
  return out;
}

function readRoleFile(
  entries: readonly Dirent[],
  texts: MarkdownTexts,
  exactName: string,
  suffix: string | null,
): RoleFile | null {
  const name = roleFileName(entries, exactName, suffix);
  if (!name) return null;
  return { file: name, text: texts.get(name) ?? null };
}

function readStatusFrom(
  entries: readonly Dirent[],
  texts: MarkdownTexts,
  exactName: string,
  suffix: string | null,
): RoleStatus | null {
  const role = readRoleFile(entries, texts, exactName, suffix);
  if (!role) return null;
  if (role.text == null) return { ...role, value: "unknown", raw: "unreadable" };
  return { ...role, ...normalize(rawStatus(role.text)) };
}

function statsOrNull(path: string): Stats | null {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

interface FolderStats {
  readonly updated: number;
  readonly markdownBytes: number;
}

function folderStats(dir: string, entries: readonly Dirent[]): FolderStats {
  let updated = 0;
  let markdownBytes = 0;
  for (const entry of entries) {
    if (!entry.isFile() || entry.name === TASK_HISTORY_FILE || !entry.name.endsWith(".md")) continue;
    const stats = statsOrNull(join(dir, entry.name));
    if (stats === null) continue;
    if (stats.mtimeMs > updated) updated = stats.mtimeMs;
    if (entry.name !== TICKET_FILE && !entry.name.endsWith(".ticket.md")) markdownBytes += stats.size;
  }
  return { updated, markdownBytes };
}

interface Task {
  readonly dir: string;
  readonly path: string;
  readonly archived: boolean;
  readonly backlogged: boolean;
  readonly plan: RoleStatus | null;
  readonly result: RoleFile | null;
  readonly goals: RoleFile | null;
  readonly artifacts: readonly Artifact[];
  readonly updated: number;
  readonly markdownBytes: number;
  readonly nested: readonly string[];
}

interface TaskRoot {
  readonly supplied: string;
  readonly display: string;
  readonly canonical: string;
  readonly entries: Dirent[];
}

function reportedPath(dir: string, root: TaskRoot): string {
  return join(root.supplied, relative(root.canonical, dir));
}

function collect(root: TaskRoot, roots: ReadonlyMap<string, TaskRoot>): Task[] {
  const tasks: Task[] = [];
  const readChild = (dir: string, display: string): Dirent[] => {
    const nested = roots.get(dir);
    return nested ? nested.entries.filter((entry) => entry.isFile()) : listEntries(dir, display);
  };

  function nestedTaskDirs(dir: string, display: string, entries: readonly Dirent[]): string[] {
    const found: string[] = [];
    for (const entry of entries) {
      const child = join(dir, entry.name);
      const childDisplay = join(display, entry.name);
      const { step, childEntries } = classifyWalkEntry(entry, () => readChild(child, childDisplay));
      if (step === "prune") continue;
      if (step === "claimed") {
        found.push(childDisplay);
        continue;
      }
      found.push(...nestedTaskDirs(child, childDisplay, childEntries));
    }
    return found;
  }

  const walk = (
    dir: string,
    display: string,
    entries: readonly Dirent[],
    archived: boolean,
    backlogged: boolean,
  ): void => {
    for (const entry of entries) {
      const child = join(dir, entry.name);
      const childDisplay = join(display, entry.name);
      const { step, childEntries } = classifyWalkEntry(entry, () => readChild(child, childDisplay));
      if (step === "prune") continue;
      if (step === "container") {
        walk(child, childDisplay, childEntries, archived || ARCHIVE_DIR.test(entry.name), BACKLOG_DIR.test(entry.name));
        continue;
      }
      if (step === "claimed") {
        const texts = markdownTexts(child, childDisplay, childEntries);
        tasks.push({
          dir: child,
          path: childDisplay,
          archived,
          backlogged,
          plan: readStatusFrom(childEntries, texts, "plan.md", ".plan.md"),
          result: readRoleFile(childEntries, texts, "result.md", ".result.md"),
          goals: readRoleFile(childEntries, texts, "goals.md", null),
          artifacts: readableArtifacts(texts),
          ...folderStats(child, childEntries),
          nested: nestedTaskDirs(child, childDisplay, childEntries),
        });
        continue;
      }
      walk(child, childDisplay, childEntries, archived, false);
    }
  };
  walk(root.canonical, root.display, root.entries, false, false);
  return tasks;
}

interface Lifecycle {
  readonly value: string | null;
  readonly source: string | null;
}

function lifecycleStatus(task: Task): Lifecycle {
  if (task.plan) return { value: task.plan.value, source: task.plan.file };
  if (task.result?.text == null) return { value: null, source: null };
  return { value: hasCompletedLine(task.result.text) ? "done" : "executing", source: task.result.file };
}

interface SlugHolder {
  readonly path: string;
  readonly dir: string;
  readonly archived: boolean;
  readonly backlogged: boolean;
  readonly root: TaskRoot;
}

function containerNote(holder: SlugHolder): string {
  if (holder.archived) return " (archived)";
  return holder.backlogged ? " (backlogged)" : "";
}

function duplicateSlugFindings(bySlug: ReadonlyMap<string, readonly SlugHolder[]>): TaskFinding[] {
  const out: TaskFinding[] = [];
  for (const [slug, holders] of bySlug) {
    if (holders.length < 2) continue;
    for (const holder of holders) {
      const peers = holders
        .filter((other) => other !== holder)
        .map((other) => `${reportedPath(other.dir, other.root)}${containerNote(other)}`)
        .join(", ");
      out.push({
        check: "duplicate-slug",
        path: holder.path,
        detail: `slug "${slug}"${containerNote(holder)} also at ${peers}`,
        root: holder.root.supplied,
      });
    }
  }
  return out;
}

function staleFinding(task: Task, now: number, staleDays: number): UnrootedFinding | null {
  if (task.archived) return null;
  if (task.backlogged) return null;
  const { value, source } = lifecycleStatus(task);
  if (value != null && !LIVE_STATUSES.has(value)) return null;
  if (!task.updated) {
    warnings.push(`no .md mtime for ${task.path}: skipping the stale check`);
    return null;
  }
  const days = Math.floor((now - task.updated) / DAY_MS);
  if (days < staleDays) return null;

  const label = source == null ? "no-plan" : (value ?? "no-status");
  const origin = value != null && !task.plan ? ` (derived from ${source})` : "";
  return { check: "stale", path: task.path, detail: `${label}${origin}, ${days} days stale` };
}

function unknownStatusFinding(task: Task): UnrootedFinding | null {
  if (task.archived) return null;
  const plan = task.plan;
  if (plan?.text == null || plan.value !== "unknown") return null;
  return {
    check: "unknown-status",
    path: task.path,
    detail: `${plan.file} carries an unrecognized status: ${plan.raw}`,
  };
}

function legacyResultStatusFinding(task: Task): UnrootedFinding | null {
  if (task.archived || task.result?.text == null) return null;
  const raw = rawStatus(task.result.text);
  if (raw == null) return null;
  return {
    check: "legacy-result-status",
    path: task.path,
    detail: `${task.result.file} carries a legacy **Status:** header (${clip(raw)}); plan.md owns the lifecycle`,
  };
}

function doneUnarchivedFinding(task: Task): UnrootedFinding | null {
  if (task.archived) return null;
  const { value, source } = lifecycleStatus(task);
  if (!TERMINAL_STATUSES.has(value)) return null;
  const origin = task.plan ? "" : ` (derived from ${source})`;

  const place = task.backlogged ? "parked in Backlog/" : "outside Archive/";
  return { check: "done-unarchived", path: task.path, detail: `${value}${origin}, ${place}` };
}

function startedInBacklogFinding(task: Task): UnrootedFinding | null {
  if (task.archived || !task.backlogged) return null;
  const value = task.plan?.value;
  if (task.plan != null && value == null) {
    return {
      check: "started-in-backlog",
      path: task.path,
      detail: "no parseable plan status, parked in Backlog/ — cannot judge the entry gate",
    };
  }
  if (task.plan == null) {
    if (task.result == null) return null;
    return {
      check: "started-in-backlog",
      path: task.path,
      detail: `no plan.md but ${task.result.file} exists, parked in Backlog/ — a parked task must be unstarted`,
    };
  }
  if (value === UNSTARTED_STATUS || !LIVE_STATUSES.has(value)) return null;
  return {
    check: "started-in-backlog",
    path: task.path,
    detail: `${value}, parked in Backlog/ — a parked task must be unstarted`,
  };
}

function nestedTaskFinding(task: Task): UnrootedFinding | null {
  if (task.nested.length === 0) return null;
  return {
    check: "nested-task",
    path: task.path,
    detail: `claimed as a task folder, hiding the task folders beneath it: ${task.nested.join(", ")}`,
  };
}

function stepLabel(heading: string): string {
  const step = heading.match(/^Step[ \t]+(\d+[a-z]*)/i);
  return step ? `Step ${step[1]}` : clip(heading, 40);
}

function anchorFindings(task: Task): UnrootedFinding[] {
  const out: UnrootedFinding[] = [];
  if (!task.plan?.text) return out;
  let stepByAnchor: Map<string, string | null> | undefined;
  const report = (step: string, detail: string) => out.push({ check: "dead-anchor", path: task.path, detail: `${step}: ${detail}` });
  let step: string | null = null;
  for (const line of liveLines(task.plan.text)) {
    const heading = line.match(HEADING);
    if (heading) {
      step = STEP_HEADING.test(line) ? stepLabel(heading[1]) : null;
      continue;
    }
    if (step == null || !CHECKED_STEP.test(line)) continue;
    const link = lastResultLink(line);
    if (!link) {
      report(step, "checked step missing result link");
      continue;
    }
    const target = link[1].trim();
    const hash = target.indexOf("#");
    if (hash === -1) {
      report(step, `result link missing anchor: ${target}`);
      continue;
    }
    const file = target.slice(0, hash).trim();
    const anchor = target.slice(hash + 1).trim();
    if (!file) {
      report(step, `result link missing file target: ${target}`);
      continue;
    }
    if (!anchor) {
      report(step, `result link missing anchor: ${target}`);
      continue;
    }
    const targetPath = resolve(task.dir, file);
    if (!isFile(targetPath)) {
      report(step, `link target missing: ${target}`);
      continue;
    }
    if (!task.result || targetPath !== resolve(task.dir, task.result.file)) {
      report(step, `result link must target the task result file: ${target}`);
      continue;
    }
    if (task.result.text === null) continue;
    stepByAnchor ??= resultStepByAnchor(task.result.text);
    const resultStep = stepByAnchor.get(anchor);
    if (resultStep === undefined) {
      report(step, `anchor not found: #${anchor} in ${file}`);
    } else if (resultStep === null || `step ${resultStep}` !== step.toLowerCase()) {
      report(step, `anchor does not target this step's result record: #${anchor} in ${file}`);
    }
  }
  return out;
}

type DirNames = ReadonlyMap<string, Dirent> | "missing" | "unreadable";

interface Resolved {
  readonly path: string | null;
  readonly concealed: boolean;
}

function listedNames(dir: string, ctx: CitationContext): DirNames {
  const cached = ctx.dirs.get(dir);
  if (cached !== undefined) return cached;
  let names: DirNames;
  try {
    names = new Map(readdirSync(dir, { withFileTypes: true }).map((entry) => [entry.name, entry]));
  } catch (err) {
    const code = (err as ErrorLike).code;
    if (code === "ENOENT" || code === "ENOTDIR") names = "missing";
    else {
      const root = ctx.rootOf(dir);
      if (root) unreachable("dir", dir, join(root.display, relative(root.canonical, dir)), err as ErrorLike);
      names = "unreadable";
    }
  }
  ctx.dirs.set(dir, names);
  return names;
}

function resolveListed(
  fromDir: string,
  target: string,
  ctx: CitationContext,
): Resolved {
  let current = fromDir;
  for (const segment of target.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      current = dirname(current);
      continue;
    }
    const names = listedNames(current, ctx);
    if (names === "unreadable") return { path: null, concealed: true };
    const entry = names === "missing" ? undefined : names.get(segment);
    if (!entry) return { path: null, concealed: false };
    const child = join(current, segment);
    current = entry.isSymbolicLink() ? physicalPath(child) : child;
  }
  return { path: current, concealed: false };
}

function decodePath(target: string): string {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

function localTarget(written: string): string | null {
  if (written === "" || written.startsWith("#") || TARGET_SCHEME.test(written)) return null;
  const hash = written.indexOf("#");
  const bare = hash === -1 ? written : written.slice(0, hash);
  return bare === "" ? null : decodePath(bare);
}

interface CitationContext {
  readonly root: TaskRoot;
  readonly rootOf: (dir: string) => TaskRoot | undefined;
  readonly bySlug: ReadonlyMap<string, readonly SlugHolder[]>;
  readonly holders: ReadonlyMap<string, SlugHolder>;
  readonly dirs: Map<string, DirNames>;
}

function holderOf(abs: string, store: TaskRoot, holders: ReadonlyMap<string, SlugHolder>): SlugHolder | undefined {
  for (let dir = abs; dir !== store.canonical; dir = dirname(dir)) {
    const holder = holders.get(dir);
    if (holder) return holder;
  }
  const name = basename(abs);
  if (dirname(abs) === store.canonical && (holdsRoleFile([name]) || NON_DELIVERABLE_FILES.has(name))
    && store.entries.some((entry) => entry.name === name && entry.isFile())) {
    return holders.get(store.canonical);
  }
}

function slugResolves(dir: string, rootDir: string): boolean {
  const parent = dirname(dir);
  if (parent === rootDir) return true;
  const container = basename(parent);
  return dirname(parent) === rootDir && (ARCHIVE_DIR.test(container) || BACKLOG_DIR.test(container));
}

function conformantForm(abs: string, fromDir: string, ctx: CitationContext): string {
  const store = ctx.rootOf(abs);
  if (!store) return "the target lies outside the store root";
  const holder = holderOf(abs, store, ctx.holders);
  if (holder?.dir === fromDir) {
    const inFolder = relative(holder.dir, abs);
    return inFolder === "" ? "cite this folder as ./" : `cite ./${inFolder} inside this folder`;
  }
  if (holder && slugResolves(holder.dir, holder.root.canonical)) {
    const slug = basename(holder.dir);
    if (ctx.bySlug.get(slug)?.length === 1) {
      const inFolder = relative(holder.dir, abs);
      const named = inFolder === "" ? "" : ` (${inFolder})`;
      return `cite task \`${slug}\` by its bare slug${named}`;
    }
  }
  const owner = holder?.root ?? store;
  const fromRoot = relative(owner.canonical, abs);
  const named = owner === ctx.root ? "" : ` in the root ${owner.supplied}`;
  if (STORE_LEVEL_DOCS.has(basename(abs))) return `cite ${fromRoot} as plain text${named}`;
  if (fromRoot === "") return "the target is the store root itself";
  return `cite the folder path ${fromRoot}${named}`;
}

type Span = readonly [number, number];

function notRootRelative(path: string): boolean {
  return path.startsWith("/") || path.startsWith("~") || path.startsWith("./") || path.startsWith("../");
}

function storeLevelFindings(
  task: Task,
  file: string,
  line: string,
  linked: readonly Span[],
  ctx: CitationContext,
): UnrootedFinding[] {
  const out: UnrootedFinding[] = [];
  for (const match of line.matchAll(STORE_LEVEL_CITATION)) {
    const at = match.index;
    if (linked.some(([from, to]) => at >= from && at < to)) continue;
    const stop = at + match[0].length;
    let start = at;
    while (start > 0 && PATH_RUN_CHAR.test(line[start - 1])) start--;
    if (!line.slice(start, at).includes("/")) continue;
    const written = line.slice(start, stop);
    if (notRootRelative(written)) continue;
    let resolved = resolveListed(ctx.root.canonical, written, ctx);
    let skipped = false;
    for (let from = start; resolved.path === null && !resolved.concealed; ) {
      if (from === 0 || line[from - 1] !== " ") break;
      let prior = from - 1;
      while (prior > 0 && PATH_RUN_CHAR.test(line[prior - 1])) prior--;
      if (prior === from - 1) break;
      const candidate = line.slice(prior, stop);
      skipped = notRootRelative(candidate);
      if (skipped) break;
      resolved = resolveListed(ctx.root.canonical, candidate, ctx);
      from = prior;
    }
    if (skipped || resolved.path !== null || resolved.concealed) continue;
    out.push({
      check: "dead-citation",
      path: task.path,
      detail: `${file}: store-level citation ${written} resolves to nothing from the root`,
    });
  }
  return out;
}

function withoutHtmlComments(lines: Iterable<string>): string[] {
  const raw = [...lines];
  const live = raw.join("\n");
  const scan = raw.map(withoutCodeSpans).join("\n");
  let blanked = live;
  for (const span of scan.matchAll(HTML_COMMENT)) {
    const start = span.index;
    const end = start + span[0].length;
    blanked = blanked.slice(0, start) + blanked.slice(start, end).replace(/[^\n]/g, " ") + blanked.slice(end);
  }
  return blanked.split("\n");
}

function opensBlock(line: string): boolean {
  return HEADING.test(line) || LIST_START.test(line) || THEMATIC_BREAK.test(line);
}

function citationFindings(task: Task, ctx: CitationContext): UnrootedFinding[] {
  const out: UnrootedFinding[] = [];
  for (const artifact of task.artifacts) {
    let quoted = false;
    const lines = [...markdownLines(artifact.text)].filter((line) => line.live).map((line) => line.text);
    for (const line of withoutHtmlComments(lines)) {
      if (BLOCKQUOTE.test(line)) {
        quoted = true;
        continue;
      }
      if (quoted) {
        if (line.trim() !== "" && !opensBlock(line)) continue;
        quoted = false;
      }
      const scan = withoutCodeSpans(line);
      const linked: Span[] = [];
      for (const match of scan.matchAll(LINK_TARGET)) {
        const angled = match[1] !== undefined;
        const raw = angled ? match[1] : match[2];
        const stop = match.index + match[0].length - (angled ? 1 : 0);
        const text = scan.lastIndexOf("[", match.index);
        linked.push([text === -1 ? stop - raw.length : text, stop]);
        const written = angled ? angledTargetText(raw) : raw.replace(TRAILING_NOISE, "");
        const target = localTarget(written);
        if (target === null) continue;
        const rootAbsolute = target.startsWith("/");
        const from = rootAbsolute ? ctx.root.canonical : task.dir;
        const resolved = resolveListed(from, target, ctx);
        const fromTask = resolved.path ?? resolve(task.dir, target);
        const crossFolder = !rootAbsolute
          && (target.startsWith("../")
            || (fromTask !== task.dir && !fromTask.startsWith(task.dir + sep)));
        const storeDocLink = !crossFolder
          && !target.startsWith("./")
          && target.includes("/")
          && STORE_LEVEL_DOCS.has(basename(target));
        const abs = resolved.path
          ?? resolve(storeDocLink || rootAbsolute ? ctx.root.canonical : from, target.replace(/^\/+/, ""));
        if (crossFolder || storeDocLink || rootAbsolute) {
          const kind = crossFolder
            ? "cross-folder link"
            : storeDocLink ? "store-level doc link" : "root-absolute link";
          out.push({
            check: "citation-form",
            path: task.path,
            detail: `${artifact.file}: ${kind} ${written} — ${conformantForm(abs, task.dir, ctx)}`,
          });
        }
        if (resolved.path === null && !resolved.concealed) {
          out.push({
            check: "dead-citation",
            path: task.path,
            detail: `${artifact.file}: link target ${written} resolves to nothing`,
          });
        }
      }
      out.push(...storeLevelFindings(task, artifact.file, scan, linked, ctx));
    }
  }
  return out;
}

function hasEntry(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function resultShapeFindings(task: Task): UnrootedFinding[] {
  if (task.result?.file !== "result.md" || task.result.text === null) return [];
  const status = task.plan?.file === "plan.md" ? task.plan.value : null;
  return resultShapeDiagnostics(task.result.text, status).map((diagnostic) => ({
    check: "result-shape",
    path: task.path,
    detail: `${diagnostic.code} ${diagnostic.detail} in ${diagnostic.file}:${diagnostic.line}`,
  }));
}

function goalIdFindings(task: Task): UnrootedFinding[] {
  const goalsText = task.goals?.text ?? null;
  const goalsFile = task.goals?.file ?? "goals.md";
  if (goalsText === null && !hasEntry(join(task.dir, goalsFile))) return [];
  let markdown: TaskMarkdown;
  try { markdown = readTaskMarkdown(task.dir); }
  catch (err) {
    unreachable("dir", task.dir, task.path, err as ErrorLike);
    markdown = { documents: Object.fromEntries(task.artifacts.map((artifact) => [artifact.file, artifact.text])), gaps: ["."], nested: [], failures: [] };
  }
  for (const failure of markdown.failures) {
    unreachable(failure.kind, join(task.dir, failure.path), join(task.path, failure.path), { code: failure.code });
  }
  const gaps = goalsText === null && !markdown.gaps.includes(goalsFile) ? [...markdown.gaps, goalsFile] : markdown.gaps;
  const scanned = validateGoalStructure(goalsText, markdown.documents, { unreadableMarkdown: gaps, nestedTasks: markdown.nested }).diagnostics;
  const planFile = task.plan?.file ?? "plan.md";
  const planText = markdown.documents[planFile];
  const cited = planText === undefined || goalsText === null
    ? []
    : taskState({ taskDir: task.dir, planText, resultText: null, goalsText }).structure.diagnostics.filter((diagnostic) =>
      diagnostic.file === "plan.md"
      && (diagnostic.code === "retired-goal-reference" || diagnostic.code === "unknown-goal-reference"))
      .map((diagnostic) => ({ ...diagnostic, file: planFile }))
      .filter((diagnostic) => !scanned.some((existing) => sameDiagnostic(existing, diagnostic)));
  return [...scanned, ...cited]
    .filter((diagnostic) => diagnostic.code !== "missing-goals-file")
    .map((diagnostic) => ({
      check: "goal-id",
      path: task.path,
      detail: goalIdDetail(diagnostic, goalsFile),
    }));
}

function goalIdDetail(diagnostic: StructureDiagnostic, goalsFile: string): string {
  switch (diagnostic.code) {
    case "duplicate-goal-id":
      return `duplicate goal ID ${diagnostic.detail} in ${goalsFile}`;
    case "malformed-goal-id":
      return `malformed goal ID in ${goalsFile}: ${clip(diagnostic.detail)}`;
    case "incomplete-reference-scan":
      return `incomplete-reference-scan in ${diagnostic.file}`;
    default:
      return `${diagnostic.code} ${diagnostic.detail} in ${diagnostic.file}:${diagnostic.line}`;
  }
}

function hasCurrentState(text: string): boolean {
  for (const line of liveLines(text)) {
    if (CURRENT_STATE.test(line)) return true;
  }
  return false;
}

function hasCompletedLine(text: string): boolean {
  for (const line of liveLines(text)) {
    if (COMPLETED_LINE.test(line)) return true;
  }
  return false;
}

function currentStateFinding(task: Task): UnrootedFinding | null {
  if (!task.result?.text) return null;
  const { value } = lifecycleStatus(task);
  if (value == null || value === UNSTARTED_STATUS || !LIVE_STATUSES.has(value)) return null;
  if (hasCurrentState(task.result.text)) return null;
  return {
    check: "no-current-state",
    path: task.path,
    detail: `${value} ${task.result.file} has no "## Current state" block`,
  };
}

function oversizedTaskFinding(task: Task, taskMaxKb: number): UnrootedFinding | null {
  if (task.markdownBytes <= taskMaxKb * 1024) return null;
  return {
    check: "oversized-task",
    path: task.path,
    detail: `folder holds ${(task.markdownBytes / 1024).toFixed(1)} KB of .md excluding ${TICKET_FILE}, over the ${taskMaxKb} KB folder budget`,
  };
}

type PathKind = "missing" | "unreadable" | "link" | "dir" | "file" | "other";

function kindOf(path: string, display: string): PathKind {
  let st: Stats;
  try {
    st = lstatSync(path);
  } catch (err) {
    if (err.code === "ENOENT") return "missing";
    unreachable("path", path, display, err);
    return "unreadable";
  }
  if (st.isSymbolicLink()) return "link";
  if (st.isDirectory()) return "dir";
  if (st.isFile()) return "file";
  return "other";
}

function linkTarget(path: string, display: string): string | null {
  try {
    return readlinkSync(path);
  } catch (err) {
    unreachable("symlink", path, display, err);
    return null;
  }
}

function bytesOf(path: string, display: string): Buffer | null {
  try {
    return readFileSync(path);
  } catch (err) {
    unreachable("file", path, display, err);
    return null;
  }
}

function filesUnder(path: string, display: string, kind: PathKind): string[] {
  if (kind !== "dir") return [display];
  const files: string[] = [];
  for (const entry of listEntries(path, display)) {
    if (skipInInstalls(entry.name)) continue;
    files.push(...filesUnder(join(path, entry.name), join(display, entry.name), entry.isDirectory() ? "dir" : "file"));
  }
  return files;
}

function unionNames(kitPath: string, installPath: string, display: string): string[] {
  const names = new Set<string>();
  for (const entry of listEntries(kitPath, kitPath)) names.add(entry.name);
  for (const entry of listEntries(installPath, display)) names.add(entry.name);
  return [...names].sort((a, b) => a.localeCompare(b, "en"));
}

function comparePath(
  kitPath: string,
  installPath: string,
  display: string,
  out: InstallFinding[],
  rewriteLink?: (kitLink: string, rel: string) => string,
  rel = "",
): void {
  const drift = (path: string, detail: string) => out.push({ check: "install-drift", path, detail });
  const kitKind = kindOf(kitPath, kitPath);
  const installKind = kindOf(installPath, display);
  if (kitKind === "unreadable" || installKind === "unreadable") return;
  if (kitKind === "missing" && installKind === "missing") return;
  if (kitKind === "missing") {
    for (const path of filesUnder(installPath, display, installKind)) drift(path, "extra in install");
    return;
  }
  if (installKind === "missing") {
    for (const path of filesUnder(kitPath, display, kitKind)) drift(path, "missing in install");
    return;
  }
  if (kitKind === "link" && installKind === "link") {
    const kitLink = linkTarget(kitPath, kitPath);
    const installLink = linkTarget(installPath, display);
    if (kitLink == null || installLink == null) return;
    const expectedLink = rewriteLink ? rewriteLink(kitLink, rel) : kitLink;
    if (expectedLink !== installLink) drift(display, "differs from kit source");
    return;
  }
  if (kitKind === "link" || installKind === "link") {
    drift(display, kitKind === "link" ? "symlink replaced by a copy" : "kit path replaced by a symlink");
    return;
  }
  if (kitKind === "dir" && installKind === "dir") {
    for (const name of unionNames(kitPath, installPath, display)) {
      if (skipInInstalls(name)) continue;
      comparePath(
        join(kitPath, name),
        join(installPath, name),
        join(display, name),
        out,
        rewriteLink,
        rel === "" ? name : join(rel, name),
      );
    }
    return;
  }
  if (kitKind === "file" && installKind === "file") {
    const kitBytes = bytesOf(kitPath, kitPath);
    const installBytes = bytesOf(installPath, display);
    if (kitBytes == null || installBytes == null) return;
    if (!kitBytes.equals(installBytes)) drift(display, "differs from kit source");
    return;
  }
  drift(display, "differs from kit source");
}

function ownsFolder(folder: string, display: string): boolean {
  const kind = kindOf(folder, display);
  if (kind !== "dir") return kind === "unreadable";
  return markerState(join(folder, MARKER), join(display, MARKER)) !== "unowned";
}

function ownsSkill(folder: string, display: string): boolean {
  if (!ownsFolder(folder, display)) return false;
  const name = bytesOf(join(folder, MARKER), join(display, MARKER))?.toString().trim() ?? "";
  return name === basename(folder) || !SKILL_NAME.test(name);
}

function ownsFile(root: string, display: string, file: string, marker: string): boolean {
  if (markerState(join(root, marker), join(display, marker)) === "unowned") return false;
  return ["file", "missing", "unreadable"].includes(kindOf(join(root, file), join(display, file)));
}

function compareScripts(kitRoot: string, folder: string, display: string, out: InstallFinding[], rel = ""): void {
  const installPath = join(folder, rel);
  const shown = join(display, rel);
  const installKind = kindOf(installPath, shown);
  if (SCRIPTS_SOURCES.includes(rel) || (installKind !== "dir" && installKind !== "missing")) {
    comparePath(join(kitRoot, rel), installPath, shown, out);
    return;
  }
  const names = new Set(
    SCRIPTS_SOURCES.filter((source) => rel === "" || source.startsWith(`${rel}${sep}`))
      .map((source) => relative(rel, source).split(sep)[0]),
  );
  for (const name of names) compareScripts(kitRoot, folder, display, out, join(rel, name));
  if (installKind === "missing") return;
  for (const entry of listEntries(installPath, shown)) {
    if (names.has(entry.name) || skipInInstalls(entry.name)) continue;
    const kind = entry.isDirectory() ? "dir" : "file";
    for (const path of filesUnder(join(installPath, entry.name), join(shown, entry.name), kind)) {
      out.push(installDrift(path, "extra in install"));
    }
  }
}

function sharedPayloadConflict(home: string, display: string, rel: string, use = "skills using shared rules resolve into it"): InstallFinding | null {
  if (kindOf(join(home, rel), join(display, rel)) === "missing") return null;
  return installDrift(join(display, rel), `present but not kit-owned — ${use}; move it aside and rerun setup.ts`);
}

type JsonObject = { [key: string]: unknown };

const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function installDrift(path: string, detail: string): InstallFinding {
  return { check: "install-drift", path, detail };
}

const DANGLING_LINK = "dangling symlink — setup.ts cannot write through it; repair or remove the link and rerun setup.ts";
const DIRECTORY_FILE = "a directory — setup.ts cannot write it; move it aside and rerun setup.ts";

function isDanglingLink(path: string, display: string): boolean {
  if (kindOf(path, display) !== "link") return false;
  try {
    statSync(path);
    return false;
  } catch (err) {
    if (err.code === "ENOENT") return true;
    unreachable("path", path, display, err);
    return false;
  }
}

interface HomeText {
  readonly text: string | null;
  readonly missing: boolean;
  readonly dangling: boolean;
  readonly directory: boolean;
}

function homeText(path: string, display: string): HomeText {
  try {
    return { text: readFileSync(path, "utf8"), missing: false, dangling: false, directory: false };
  } catch (err) {
    if (err.code === "ENOENT") {
      const dangling = kindOf(path, display) === "link";
      return { text: null, missing: !dangling, dangling, directory: false };
    }
    if (err.code === "EISDIR") return { text: null, missing: false, dangling: false, directory: true };
    unreachable("file", path, display, err);
    return { text: null, missing: false, dangling: false, directory: false };
  }
}

function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

function isNonDirectory(path: string): boolean {
  try {
    return !statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function homeKind(home: string): HomeKind | null {
  const name = basename(home);
  if (name === CLAUDE_HOME_NAME) return "claude";
  if (name === CODEX_HOME_NAME) return "codex";
  if (name === ANTIGRAVITY_HOME_NAME && basename(dirname(home)) === ANTIGRAVITY_PARENT_NAME) return "antigravity";
  return null;
}

function ruleFileFindings(
  kitRoot: string,
  home: string,
  display: string,
  marker: MarkerState,
  frontmatter = "",
): InstallFinding[] {
  const shown = join(display, RULE_FILE);
  const rulesDir = dirname(RULE_FILE);
  if (isDanglingLink(join(home, rulesDir), join(display, rulesDir))) return [installDrift(join(display, rulesDir), DANGLING_LINK)];
  if (isNonDirectory(join(home, rulesDir))) {
    return [installDrift(join(display, rulesDir), "not a directory — setup.ts cannot create the rule file; move it aside and rerun setup.ts")];
  }
  if (marker !== "unowned") {
    const kind = kindOf(join(home, RULE_FILE), shown);
    if (kind === "dir" || (kind === "link" && homeText(join(home, RULE_FILE), shown).directory)) {
      return [installDrift(shown, DIRECTORY_FILE)];
    }
    if (kind === "link") {
      return [installDrift(shown, "present but not kit-owned — setup.ts never replaces it; move it aside and rerun setup.ts")];
    }
    if (frontmatter === "") {
      const out: InstallFinding[] = [];
      comparePath(join(kitRoot, "CORE_RULES.md"), join(home, RULE_FILE), shown, out);
      return out;
    }
    if (kind === "unreadable") return [];
    if (kind === "missing") return [installDrift(shown, "missing in install")];
    if (kind !== "file") return [installDrift(shown, "differs from kit source")];
    const kitRules = join(kitRoot, "CORE_RULES.md");
    const kitBytes = bytesOf(kitRules, kitRules);
    const installBytes = bytesOf(join(home, RULE_FILE), shown);
    if (kitBytes == null || installBytes == null) return [];
    const expected = Buffer.concat([Buffer.from(frontmatter, "utf8"), kitBytes]);
    return expected.equals(installBytes) ? [] : [installDrift(shown, "differs from kit source")];
  }
  const kind = kindOf(join(home, RULE_FILE), shown);
  if (kind === "unreadable") return [];
  if (kind === "missing") return [installDrift(shown, "missing in install")];
  return [installDrift(shown, "present but not kit-owned — setup.ts never replaces it; move it aside and rerun setup.ts")];
}

function isKitHook(hook: unknown, command: string): boolean {
  return isJsonObject(hook) && (hook.command === command ||
    (command.startsWith(WATCHDOG_ENV) && hook.command === command.slice(WATCHDOG_ENV.length)));
}

function isKitHookEntry(entry: unknown, command: string): boolean {
  return (
    isJsonObject(entry) &&
    Array.isArray(entry.hooks) &&
    entry.hooks.some((hook) => isKitHook(hook, command))
  );
}

const JSON_TOKEN = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

function exactDecimal(number: string): string {
  const [, sign = "", whole = "", fraction = "", exponent = "0"] = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(number) ?? [];
  const digits = (whole + fraction).replace(/^0+/, "");
  const significant = digits.replace(/0+$/, "");
  return significant === "" ? "0" : `${sign}${significant}e${Number(exponent) - fraction.length + digits.length - significant.length}`;
}

function lossyNumber(json: string): string | undefined {
  return json.match(JSON_TOKEN)?.find((token) => {
    if (token.startsWith('"')) return false;
    const value = Number(token);
    return !Number.isFinite(value) || exactDecimal(String(value)) !== exactDecimal(token);
  });
}

const JSON_STRUCTURE = /"(?:[^"\\]|\\.)*"|[{}[\]:]/g;

function repeatedKey(json: string): string | undefined {
  const objects: (Set<string> | undefined)[] = [];
  let previous = "";
  for (const [token] of json.matchAll(JSON_STRUCTURE)) {
    if (token === "{" || token === "[") objects.push(token === "{" ? new Set() : undefined);
    else if (token === "}" || token === "]") objects.pop();
    else if (token === ":") {
      const key: string = JSON.parse(previous);
      const keys = objects.at(-1);
      if (keys?.has(key)) return key;
      keys?.add(key);
    }
    previous = token;
  }
  return undefined;
}

function hookFindings(
  home: string,
  display: string,
  { file, entries }: HookFile,
  watchListEvents: readonly string[] = [],
): InstallFinding[] {
  const shown = join(display, file);
  const missing = (hook: KitHook): InstallFinding => installDrift(shown, `${hookName(hook)} hook entry missing in install`);
  const hookText = homeText(join(home, file), shown);
  if (hookText.dangling) return [installDrift(shown, DANGLING_LINK)];
  if (hookText.directory) return [installDrift(shown, DIRECTORY_FILE)];
  if (hookText.missing) return entries.map(missing);
  if (hookText.text === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(hookText.text);
  } catch {
    return [installDrift(shown, "not valid JSON — setup.ts cannot merge the kit hook entries; fix the file and rerun setup.ts")];
  }
  const lossy = lossyNumber(hookText.text);
  if (lossy !== undefined) return [installDrift(shown, `holds the number ${lossy}, which JavaScript reads as ${Number(lossy)} — fix the file and rerun setup.ts`)];
  const repeated = repeatedKey(hookText.text);
  if (repeated !== undefined) return [installDrift(shown, `repeats the key ${JSON.stringify(repeated)} — setup.ts cannot merge the kit hook entries; fix the file and rerun setup.ts`)];
  const misshapenList = (event: string) =>
    installDrift(shown, `holds no hooks.${event} list — setup.ts cannot merge the kit hook entries; fix the file and rerun setup.ts`);
  const hooks = isJsonObject(parsed) ? (parsed.hooks ?? {}) : undefined;
  if (!isJsonObject(hooks)) return [misshapenList(entries[0].event)];
  const misshapen = new Set<string>();
  const findings: InstallFinding[] = [];
  for (const hook of entries) {
    const { event, entry } = hook;
    const list = hooks[event] ?? [];
    if (!Array.isArray(list)) {
      misshapen.add(event);
      continue;
    }
    const kitEntries = list.filter((candidate) => isKitHookEntry(candidate, entry.hooks[0].command));
    if (kitEntries.length === 0) findings.push(missing(hook));
    else if (kitEntries.length > 1 || !isDeepStrictEqual(kitEntries[0], entry)) {
      findings.push(installDrift(shown, `${hookName(hook)} hook entry differs from the entry setup.ts writes`));
    }
  }
  if (misshapen.size) return [...misshapen].map(misshapenList);
  for (const event of watchListEvents) {
    const list = hooks[event];
    if (!Array.isArray(list)) continue;
    const kitCommands = entries.filter((hook) => hook.event === event).map((hook) => hook.entry.hooks[0].command);
    list.forEach((candidate, index) => {
      if (kitCommands.some((command) => isKitHookEntry(candidate, command))) return;
      findings.push(installDrift(shown, `hooks.${event}[${index}] is not a kit entry — it can return watchPaths, which replace the watchdog's watch list and silently stop managed-check wakes; remove it or use the manual watch`));
    });
  }
  return findings;
}

function codexBlockFindings(kitRoot: string, home: string, display: string): InstallFinding[] {
  const shown = join(display, CODEX_AGENTS_FILE);
  const current = homeText(join(home, CODEX_AGENTS_FILE), shown);
  if (current.dangling) return [installDrift(shown, DANGLING_LINK)];
  if (current.directory) return [installDrift(shown, DIRECTORY_FILE)];
  if (current.missing) return [installDrift(shown, "core-rules block missing in install")];
  if (current.text === null) return [];
  const starts = occurrences(current.text, BLOCK_START);
  const ends = occurrences(current.text, BLOCK_END);
  if (starts === 0 && ends === 0) return [installDrift(shown, "core-rules block missing in install")];
  const start = current.text.indexOf(BLOCK_START);
  const end = current.text.indexOf(BLOCK_END);
  if (starts !== 1 || ends !== 1 || end < start) {
    return [installDrift(shown, "holds unmatched core-rules block markers — setup.ts leaves the file untouched; repair or remove the markers and rerun setup.ts")];
  }
  const kitRules = join(kitRoot, "CORE_RULES.md");
  const rules = fileText(kitRules, kitRules);
  if (rules === null) return [];
  const block = current.text.slice(start, end + BLOCK_END.length);
  if (block === `${BLOCK_START}\n${CODEX_BLOCK_NOTE}${rules}${BLOCK_END}`) return [];
  return [installDrift(shown, "core-rules block differs from kit source")];
}

function overrideFindings(home: string, display: string): InstallFinding[] {
  const path = join(home, CODEX_OVERRIDE_FILE);
  const shown = join(display, CODEX_OVERRIDE_FILE);
  try {
    if (!statSync(path).isFile()) return [];
  } catch (err) {
    if (err.code === "ENOENT") return [];
    unreachable("file", path, shown, err);
    return [];
  }
  const text = fileText(path, shown);
  if (text === null || text.trim() === "") return [];
  return [installDrift(shown, "non-empty — Codex reads it in place of AGENTS.md, hiding the core-rules block; empty or remove it")];
}

function coreRulesDeliveryFindings(
  kitRoot: string,
  home: string,
  display: string,
  kind: HomeKind | null,
  ruleMarker: MarkerState,
): InstallFinding[] {
  if (kind === "claude") {
    return [...ruleFileFindings(kitRoot, home, display, ruleMarker), ...hookFindings(home, display, KIT_HOOKS.claude, CLAUDE_WATCH_LIST_EVENTS)];
  }
  if (kind === "codex") {
    return [
      ...codexBlockFindings(kitRoot, home, display),
      ...overrideFindings(home, display),
      ...hookFindings(home, display, KIT_HOOKS.codex),
    ];
  }
  if (kind === "antigravity") {
    return ruleFileFindings(kitRoot, home, display, ruleMarker, ANTIGRAVITY_RULE_FRONTMATTER);
  }
  return [];
}

interface InstallResult {
  readonly findings: InstallFinding[];
  readonly items: number;
}

interface MissingKitItem {
  readonly kitPath: string;
  readonly displayPath: string;
}

interface SharedRoot {
  readonly root: string;
  readonly display: string;
}

function sharedRootFor(home: string, display: string, kind: HomeKind | null): SharedRoot {
  if (kind !== "antigravity") return { root: home, display };
  return { root: join(dirname(dirname(home)), ...ANTIGRAVITY_SHARED_SEGMENTS), display: ANTIGRAVITY_SHARED_DISPLAY };
}

function physicalParentPath(path: string): string {
  return join(physicalPath(dirname(path)), basename(path));
}

function antigravitySkillLinkRewrite(skillDir: string, sharedRoot: string): (target: string, rel: string) => string {
  const expected = relative(physicalParentPath(skillDir), join(physicalParentPath(sharedRoot), "references"));
  return (target, rel) => (rel === "references" && target === REPO_REFERENCES_TARGET ? expected : target);
}

function installFindings(kitRoot: string, homeArg: string): InstallResult {
  const home = resolve(homeArg);
  const kind = homeKind(home);
  const display = kind === "antigravity" ? ANTIGRAVITY_DISPLAY_NAME : (basename(home) || homeArg);
  const shared = sharedRootFor(home, display, kind);
  const scripts = join(shared.root, SCRIPTS_DIR);
  const scriptsDisplay = join(shared.display, SCRIPTS_DIR);
  const findings: InstallFinding[] = [];
  let items = 0;

  const compared = new Set<string>();
  const conflicts: InstallFinding[] = [];
  let probeShared = true;
  let sharedRootConflict: InstallFinding | null = null;
  if (shared.root !== home) {
    const sharedKind = kindOf(shared.root, shared.display);
    if (sharedKind === "link") {
      sharedRootConflict = installDrift(
        shared.display,
        "a symlink — setup.ts requires a real directory; move it aside and rerun setup.ts",
      );
      conflicts.push(sharedRootConflict);
      probeShared = false;
    } else if (sharedKind === "file" || sharedKind === "other") {
      sharedRootConflict = installDrift(
        shared.display,
        "not a directory — setup.ts requires a directory; move it aside and rerun setup.ts",
      );
      conflicts.push(sharedRootConflict);
      probeShared = false;
    } else if (sharedKind === "unreadable") {
      probeShared = false;
    }
  }

  for (const entry of listEntriesIfPresent(join(home, "skills"), join(display, "skills"))) {
    if (!entry.isDirectory() || entry.name.startsWith(STAGING_PREFIX)) continue;
    const skillDisplay = join(display, "skills", entry.name);
    if (!ownsSkill(join(home, "skills", entry.name), skillDisplay)) continue;
    items++;
    compared.add(join("skills", entry.name));
    const skillLinkRewrite = kind === "antigravity"
      ? antigravitySkillLinkRewrite(join(home, "skills", entry.name), shared.root)
      : undefined;
    comparePath(join(kitRoot, "skills", entry.name), join(home, "skills", entry.name), skillDisplay, findings, skillLinkRewrite);
  }

  if (probeShared) {
    if (ownsFolder(join(shared.root, "references"), join(shared.display, "references"))) {
      items++;
      compared.add("references");
      comparePath(join(kitRoot, "references"), join(shared.root, "references"), join(shared.display, "references"), findings);
    } else {
      const conflict = sharedPayloadConflict(shared.root, shared.display, "references");
      if (conflict) conflicts.push(conflict);
    }

    if (ownsFile(shared.root, shared.display, "CORE_RULES.md", CORE_RULES_MARKER)) {
      items++;
      compared.add("CORE_RULES.md");
      comparePath(join(kitRoot, "CORE_RULES.md"), join(shared.root, "CORE_RULES.md"), join(shared.display, "CORE_RULES.md"), findings);
    } else {
      const conflict = sharedPayloadConflict(shared.root, shared.display, "CORE_RULES.md");
      if (conflict) conflicts.push(conflict);
    }

    if (ownsFolder(scripts, scriptsDisplay)) {
      items++;
      compared.add(SCRIPTS_DIR);
      compareScripts(kitRoot, scripts, scriptsDisplay, findings);
    } else {
      const conflict = sharedPayloadConflict(shared.root, shared.display, SCRIPTS_DIR, "kit skills run their scripts from it");
      if (conflict) conflicts.push(conflict);
    }
  }

  const markers = listEntriesIfPresent(join(home, "agents"), join(display, "agents"))
    .filter((entry) => entry.isFile() && entry.name.startsWith(AGENT_MARKER_PREFIX));
  const agentSpec = kind === null ? undefined : AGENT_SPECS[kind];
  if (markers.length > 0 && !agentSpec) {
    warnings.push(`${display}: kit agent markers found but the home name matches no known agent format; skipping agents/`);
  } else if (agentSpec) {
    const kitAgents = join(kitRoot, ...agentSpec.dir);
    for (const marker of markers) {
      const file = `${marker.name.slice(AGENT_MARKER_PREFIX.length)}.${agentSpec.extension}`;
      if (!ownsFile(join(home, "agents"), join(display, "agents"), file, marker.name)) continue;
      items++;
      compared.add(join("agents", file));
      comparePath(join(kitAgents, file), join(home, "agents", file), join(display, "agents", file), findings);
    }
  }

  const hasRuleFile = kind === "claude" || kind === "antigravity";
  const ruleMarker = hasRuleFile && !isNonDirectory(join(home, dirname(RULE_MARKER)))
    ? markerState(join(home, RULE_MARKER), join(display, RULE_MARKER))
    : "unowned";
  if (ruleMarker !== "unowned") items++;

  if (items === 0) {
    let detail = "no kit markers — never installed";
    if (sharedRootConflict) {
      detail = `${detail}; ${sharedRootConflict.path} is ${sharedRootConflict.detail}`;
    } else if (conflicts.length > 0) {
      const named = conflicts
        .map((conflict) => (shared.root === home ? basename(conflict.path) : conflict.path))
        .join(" and ");
      detail = `${detail}; ${named} present but not kit-owned — move aside and rerun setup.ts`;
    }
    findings.push({ check: "install-drift", path: display, detail });
    return { findings, items };
  }
  findings.unshift(...conflicts);

  const absentIn = (root: string, rootDisplay: string, rel: string) =>
    !compared.has(rel) && kindOf(join(root, rel), join(rootDisplay, rel)) === "missing";
  const kitOnly: MissingKitItem[] = [];
  if (probeShared) {
    if (absentIn(shared.root, shared.display, "CORE_RULES.md")) {
      kitOnly.push({ kitPath: join(kitRoot, "CORE_RULES.md"), displayPath: join(shared.display, "CORE_RULES.md") });
    }
    if (absentIn(shared.root, shared.display, "references")) {
      kitOnly.push({ kitPath: join(kitRoot, "references"), displayPath: join(shared.display, "references") });
    }
    if (absentIn(shared.root, shared.display, SCRIPTS_DIR)) compareScripts(kitRoot, scripts, scriptsDisplay, findings);
  }
  const kitSkills = join(kitRoot, "skills");
  for (const entry of listEntriesIfPresent(kitSkills, kitSkills)) {
    if (entry.isDirectory() && absentIn(home, display, join("skills", entry.name))) {
      kitOnly.push({ kitPath: join(kitSkills, entry.name), displayPath: join(display, "skills", entry.name) });
    }
  }
  if (agentSpec) {
    const kitAgents = join(kitRoot, ...agentSpec.dir);
    for (const entry of listEntriesIfPresent(kitAgents, kitAgents)) {
      if (entry.isFile() && entry.name.endsWith(`.${agentSpec.extension}`) && absentIn(home, display, join("agents", entry.name))) {
        kitOnly.push({ kitPath: join(kitAgents, entry.name), displayPath: join(display, "agents", entry.name) });
      }
    }
  }
  for (const { kitPath, displayPath } of kitOnly) {
    for (const path of filesUnder(kitPath, displayPath, kindOf(kitPath, kitPath))) {
      findings.push({ check: "install-drift", path, detail: "missing in install" });
    }
  }
  findings.push(...coreRulesDeliveryFindings(kitRoot, home, display, kind, ruleMarker));
  return { findings, items };
}

type NumericKey = "staleDays" | "taskMaxKb";

const NUMERIC_OPTIONS: readonly { flag: string; key: NumericKey; fallback: number }[] = [
  { flag: "--stale-days", key: "staleDays", fallback: DEFAULT_STALE_DAYS },
  { flag: "--task-max-kb", key: "taskMaxKb", fallback: DEFAULT_TASK_MAX_KB },
];

interface Options {
  readonly roots: string[];
  readonly installs: boolean;
  readonly staleDays: number;
  readonly taskMaxKb: number;
}

function parseArgs(argv: readonly string[]): Options {
  const roots: string[] = [];
  const values: Record<NumericKey, number> = {
    staleDays: DEFAULT_STALE_DAYS,
    taskMaxKb: DEFAULT_TASK_MAX_KB,
  };
  let installs = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--installs") {
      installs = true;
      continue;
    }
    const option = NUMERIC_OPTIONS.find((candidate) => arg === candidate.flag || arg.startsWith(`${candidate.flag}=`));
    if (option) {
      const inline = arg.includes("=");

      const raw = inline ? arg.slice(arg.indexOf("=") + 1) : argv[i + 1];
      if (/^\d+$/.test(String(raw ?? "").trim())) {
        values[option.key] = Number(raw);
        if (!inline) i++;
      } else {
        warnings.push(`ignoring ${option.flag} "${raw ?? ""}" (want a non-negative integer); using ${option.fallback}`);

        const fallsThrough =
          !inline && typeof raw === "string" && raw !== "" && (raw.startsWith("-") || pathExists(raw));
        if (!inline && !fallsThrough) i++;
      }
      continue;
    }
    if (arg === "--") continue;
    if (arg.startsWith("-")) {
      const next = argv[i + 1] ?? "";
      if (arg.startsWith("--") && !arg.includes("=") && /^\d+$/.test(next) && !pathExists(next)) {
        warnings.push(`ignoring unknown option ${arg} and its value ${next}`);
        i++;
      } else {
        warnings.push(`ignoring unknown option ${arg}`);
      }
      continue;
    }
    roots.push(arg);
  }
  return { roots, installs, ...values };
}

const { roots, installs, staleDays, taskMaxKb } = parseArgs(process.argv.slice(2));

const now = Date.now();
const findings: Finding[] = [];
let scanned = 0;
let unreadablePaths = unreadableSeen;

if (installs) {
  const [kitRootArg, ...homes] = roots;
  if (kitRootArg == null || homes.length === 0) {
    warnings.push("usage: node scripts/health-check.ts --installs <kit-root> <home> [<home>...]");
  } else if (isDirectory(kitRootArg, "kit root")) {
    for (const homeArg of homes) {
      if (isAbsent(homeArg)) {
        const result = installFindings(resolve(kitRootArg), homeArg);
        findings.push(...result.findings);
        scanned += result.items;
        continue;
      }
      if (!isDirectory(homeArg, "install home")) continue;
      const result = installFindings(resolve(kitRootArg), homeArg);
      findings.push(...result.findings);
      scanned += result.items;
    }
  }
} else {
  if (roots.length === 0) {
    warnings.push("no task root given; usage: node scripts/health-check.ts [--stale-days N] [--task-max-kb N] <root> [<root>...]");
  }

  const bySlug = new Map<string, SlugHolder[]>();
  const walkedTasks = new Map<TaskRoot, Task[]>();
  const taskRoots = new Map<string, TaskRoot>();
  for (const rootArg of roots) {
    if (!isDirectory(rootArg, "root")) continue;
    const dir = resolve(rootArg);
    const canonical = physicalPath(dir);
    if (taskRoots.has(canonical)) {
      warnings.push(`skipping root already covered by another: ${rootArg}`);
      continue;
    }
    const display = basename(dir) || rootArg;
    taskRoots.set(canonical, { supplied: dir, display, canonical, entries: listEntries(canonical, display) });
  }
  const rootIdentities = [...taskRoots.keys()];
  for (const root of taskRoots.values()) {
    const tasks = collect(root, taskRoots);
    walkedTasks.set(root, tasks);
    for (const task of tasks) {
      const slug = basename(task.dir);

      const holder = {
        path: task.path,
        dir: task.dir,
        archived: task.archived,
        backlogged: task.backlogged,
        root,
      };
      const holders = bySlug.get(slug);
      if (holders) holders.push(holder);
      else bySlug.set(slug, [holder]);
    }
    const rootFindings: UnrootedFinding[] = [];
    scanned += tasks.length;
    for (const task of tasks) {
      rootFindings.push(...resultShapeFindings(task));
      const single = [
        staleFinding(task, now, staleDays),
        doneUnarchivedFinding(task),
        startedInBacklogFinding(task),
        nestedTaskFinding(task),
      ];

      if (!task.archived) {
        single.push(
          currentStateFinding(task),
          oversizedTaskFinding(task, taskMaxKb),
          unknownStatusFinding(task),
          legacyResultStatusFinding(task),
        );
        rootFindings.push(...anchorFindings(task), ...goalIdFindings(task));
      }
      for (const finding of single) {
        if (finding) rootFindings.push(finding);
      }
    }
    findings.push(...rootFindings.map((finding) => ({ ...finding, root: root.supplied })));
  }
  const dirs = new Map<string, DirNames>();
  const holders = new Map([...bySlug.values()].flat().map((holder) => [holder.dir, holder]));
  const rootOf = (dir: string) => {
    const identity = rootHolding(dir, rootIdentities);
    return identity === null ? undefined : taskRoots.get(identity);
  };
  for (const [root, tasks] of walkedTasks) {
    const ctx: CitationContext = { root, rootOf, bySlug, holders, dirs };
    for (const task of tasks) {
      findings.push(...citationFindings(task, ctx).map((finding) => ({ ...finding, root: root.supplied })));
    }
  }
  findings.push(...duplicateSlugFindings(bySlug));
  unreadablePaths = new Set([...unreadableSeen].map((path) => {
    const root = rootOf(path);
    return root ? reportedPath(path, root) : path;
  }));
}

process.stdout.write(JSON.stringify({
  findings,
  scanned,
  unreadable: unreadablePaths.size,
  unreadablePaths: [...unreadablePaths],
} satisfies Report) + "\n");
for (const w of warnings) console.error(`[health-check] ${w}`);
