import "./fixtures/compile-cache.ts";
import { CLAUDE_EVENTS, CLAUDE_START, CODEX_EVENTS, legacyWatchdog } from "./fixtures/watchdog/hooks.ts";
import { exec, mapLimit } from "./fixtures/process.ts";
import assert from "node:assert";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  accessSync,
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { after, before, describe, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const TESTS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_DIR = resolve(TESTS_DIR, "..");
const SCRIPT = join(REPO_DIR, "scripts", "health-check.ts");
const FIXTURES = join(TESTS_DIR, "fixtures", "health");
const DAY_MS = 86_400_000;
const PIPE_BUFFER_BYTES = 65536;
const EARLY_READER_BYTES = 64;
const MAX_BUFFER_BYTES = 64 * 1024 * 1024;
const VOLUME_TASKS = 250;
const VOLUME_NAME_PADDING = 180;
const MARKER = ".agents-kit";
const CORE_RULES_MARKER = ".agents-kit-core-rules";
const AGENT_MARKER_PREFIX = ".agents-kit-";
const STAGING_PREFIX = ".agents-kit-staging.";
const SCRIPTS_DIR = "agents-kit";
const SCRIPTS_SOURCES = ["scripts", "agents", join("references", "hooks")];
const RULE_FILE = join("rules", "agents-kit-core-rules.md");
const RULE_MARKER = join("rules", CORE_RULES_MARKER);
const ANTIGRAVITY_RULE_FRONTMATTER =
  "---\ntrigger: always_on\ndescription: \"Always-on core rules for agents-kit.\"\n---\n\n";
const CODEX_BLOCK_NOTE =
  "The rules below are agents-kit's `CORE_RULES.md`. When a file cites `CORE_RULES.md`, use them, and read the file only to edit, review, or compare it. A `<skill>` block whose path is under `~/.codex/skills/` holds that skill's full `SKILL.md`. Follow it without reading the file again, until a compaction removes it. When `spawn_agent` offers `fork_turns`, pass `\"none\"` in every call for an agent that agents-kit installs in `~/.codex/agents/`. The default, `\"all\"`, copies the whole conversation into the agent.\n\n";
const REPO_REFERENCES_TARGET = "../../references";
const ANTIGRAVITY_REFERENCES_TARGET = "../../../../.local/share/agents-kit/references";
const LINKED_CONFIG_REFERENCES_TARGET = "../../../.local/share/agents-kit/references";
const HOOK_EVENT = "SubagentStart";
const KIT_HOOK_COMMAND =
  `node -e 'const p=require("path").join(require("os").homedir(),".claude","rules","agents-kit-core-rules.md");` +
  `process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"SubagentStart",additionalContext:require("fs").readFileSync(p,"utf8")}}))'`;
const PRE_COMPACT_EVENT = "PreCompact";
const SESSION_EVENT = "SessionStart";
const CODEX_SESSION_COMMAND = `node -e 'try{require(require("path").join(require("os").homedir(),".codex","references","hooks","codex-compact.mts"))}catch{}'`;
const CLAUDE_SESSION_COMMAND = `node -e 'try{require(require("path").join(require("os").homedir(),".claude","references","hooks","claude-compact.mts"))}catch{}'`;
const KIT_PRE_COMPACT_COMMAND =
  `node -e 'try{process.stdout.write(require("fs").readFileSync(require("path").join(require("os").homedir(),".claude","references","workflow","compaction-summary.md")))}catch{}'`;
const USER_RULE_READER = "cat ~/.claude/rules/agents-kit-core-rules.md";
const BLOCK_START = "<!-- agents-kit:core-rules:start -->";
const BLOCK_END = "<!-- agents-kit:core-rules:end -->";
const USER_CODEX_LINE = "Prefer short answers.\n";
const TEST_ROOT = mkdtempSync(join(tmpdir(), "agents-kit-health-check-"));
const STORE = join(TEST_ROOT, "store");
const UNREADABLE_STORE = join(TEST_ROOT, "unreadable-store");
const UNREADABLE_FILE = join(UNREADABLE_STORE, "locked-task", "plan.md");
const LOCKED_TREE = join(TEST_ROOT, "unreadable-tree");
const LOCKED_TASK_DIR = join(LOCKED_TREE, "area", "locked-task");
const LOCKED_SIBLING_DIR = join(LOCKED_TREE, "area", "citing-task");
const LOCKED_OUTSIDE_DIR = join(TEST_ROOT, "outside-locked");
const NOT_A_DIR = join(TEST_ROOT, "not-a-dir.md");
const NAMED_SCRIPTS = join(TEST_ROOT, "named-scripts");
const PROJECT_ROOT = join(TEST_ROOT, "project-root");
const SECOND_ROOT = join(TEST_ROOT, "second", "store");
const ANCHORS = join(TEST_ROOT, "anchors");
const BUDGETS = join(TEST_ROOT, "budgets");
const CITATIONS = join(TEST_ROOT, "citations");
const CITATIONS_SECOND = join(TEST_ROOT, "citations-second");
const LEGACY_CONTEXT = join(TEST_ROOT, "legacy-context");
const INSTALLS = join(TEST_ROOT, "installs");
const KIT = join(INSTALLS, "kit");
const CLAUDE_HOME = join(INSTALLS, ".claude");
const CODEX_HOME = join(INSTALLS, ".codex");
const CONFLICT_HOME = join(INSTALLS, "conflict", ".claude");
const LOCKED_SKILL_HOME = join(INSTALLS, "locked", ".claude");
const LOCKED_SKILL = join(LOCKED_SKILL_HOME, "skills", "kept-skill");
const STAGING_HOME = join(INSTALLS, "staging", ".claude");
const MATERIALIZED_HOME = join(INSTALLS, "materialized", ".claude");
const PARTIAL_HOME = join(INSTALLS, "partial", ".claude");
const FRESH_HOME = join(TEST_ROOT, "fresh", ".claude");
const BLOCKED_FRESH_HOME = join(TEST_ROOT, "blocked-fresh", ".claude");
const ABSENT_HOME = join(TEST_ROOT, "absent", ".claude");
const DELIVERY = join(INSTALLS, "delivery");
const CLEAN_CLAUDE_HOME = join(DELIVERY, "clean", ".claude");
const CLEAN_CODEX_HOME = join(DELIVERY, "clean", ".codex");
const CLEAN_ANTIGRAVITY_HOME = join(DELIVERY, "clean", ".gemini", "config");
const AGY_RULE_MISSING_HOME = join(DELIVERY, "agy-rule-missing", ".gemini", "config");
const AGY_RULE_DIFFERS_HOME = join(DELIVERY, "agy-rule-differs", ".gemini", "config");
const AGY_RULE_UNMARKED_HOME = join(DELIVERY, "agy-rule-unmarked", ".gemini", "config");
const AGY_RULE_SYMLINK_HOME = join(DELIVERY, "agy-rule-symlink", ".gemini", "config");
const AGY_RULE_DIRECTORY_HOME = join(DELIVERY, "agy-rule-directory", ".gemini", "config");
const AGY_RULES_DANGLING_HOME = join(DELIVERY, "agy-rules-dangling", ".gemini", "config");
const AGY_RULES_FILE_HOME = join(DELIVERY, "agy-rules-file", ".gemini", "config");
const AGY_AGENT_DIFFERS_HOME = join(DELIVERY, "agy-agent-differs", ".gemini", "config");
const AGY_AGENT_MISSING_HOME = join(DELIVERY, "agy-agent-missing", ".gemini", "config");
const AGY_SHARED_DIFFERS_HOME = join(DELIVERY, "agy-shared-differs", ".gemini", "config");
const AGY_SHARED_MISSING_HOME = join(DELIVERY, "agy-shared-missing", ".gemini", "config");
const AGY_SHARED_CONFLICT_HOME = join(DELIVERY, "agy-shared-conflict", ".gemini", "config");
const AGY_SHARED_FILE_HOME = join(DELIVERY, "agy-shared-file", ".gemini", "config");
const AGY_SHARED_LINK_HOME = join(DELIVERY, "agy-shared-link", ".gemini", "config");
const AGY_SHARED_DANGLING_HOME = join(DELIVERY, "agy-shared-dangling", ".gemini", "config");
const AGY_SHARED_LOCKED_HOME = join(DELIVERY, "agy-shared-locked", ".gemini", "config");
const AGY_SKILL_LINK_STALE_HOME = join(DELIVERY, "agy-skill-link-stale", ".gemini", "config");
const FRESH_ANTIGRAVITY_HOME = join(TEST_ROOT, "fresh-agy", ".gemini", "config");
const BLOCKED_FRESH_ANTIGRAVITY_HOME = join(TEST_ROOT, "blocked-fresh-agy", ".gemini", "config");
const AGY_FRESH_SHARED_FILE_HOME = join(TEST_ROOT, "fresh-agy-shared-file", ".gemini", "config");
const AGY_FRESH_SHARED_LINK_HOME = join(TEST_ROOT, "fresh-agy-shared-link", ".gemini", "config");
const RULE_MISSING_HOME = join(DELIVERY, "rule-missing", ".claude");
const RULE_DIFFERS_HOME = join(DELIVERY, "rule-differs", ".claude");
const RULE_UNMARKED_HOME = join(DELIVERY, "rule-unmarked", ".claude");
const RULE_SYMLINK_HOME = join(DELIVERY, "rule-symlink", ".claude");
const RULE_DIRECTORY_HOME = join(DELIVERY, "rule-directory", ".claude");
const RULE_DIRECTORY_LINK_HOME = join(DELIVERY, "rule-directory-link", ".claude");
const HOOK_MISSING_HOME = join(DELIVERY, "hook-missing", ".claude");
const SETTINGS_MISSING_HOME = join(DELIVERY, "settings-missing", ".claude");
const HOOK_DIFFERS_HOME = join(DELIVERY, "hook-differs", ".claude");
const HOOK_DOUBLED_HOME = join(DELIVERY, "hook-doubled", ".claude");
const PRE_COMPACT_MISSING_HOME = join(DELIVERY, "pre-compact-missing", ".claude");
const PRE_COMPACT_DIFFERS_HOME = join(DELIVERY, "pre-compact-differs", ".claude");
const PRE_COMPACT_NONLIST_HOME = join(DELIVERY, "pre-compact-nonlist", ".claude");
const PRE_COMPACT_NULL_HOME = join(DELIVERY, "pre-compact-null", ".claude");
const SESSION_MISSING_HOME = join(DELIVERY, "session-missing", ".claude");
const SESSION_DIFFERS_HOME = join(DELIVERY, "session-differs", ".claude");
const SESSION_NONLIST_HOME = join(DELIVERY, "session-nonlist", ".claude");
const CLAUDE_WATCHDOG_HOME = join(DELIVERY, "watchdog", ".claude");
const CODEX_WATCHDOG_HOME = join(DELIVERY, "watchdog", ".codex");
const WATCH_LIST_HOME = join(DELIVERY, "watch-list", ".claude");
const LISTINGS_MISSING_HOME = join(DELIVERY, "listings-missing", ".claude");
const LISTINGS_DIFFERS_HOME = join(DELIVERY, "listings-differs", ".claude");
const SETTINGS_INVALID_HOME = join(DELIVERY, "settings-invalid", ".claude");
const SETTINGS_REPEATED_KEY_HOME = join(DELIVERY, "settings-repeated-key", ".claude");
const SETTINGS_NONLIST_HOME = join(DELIVERY, "settings-nonlist", ".claude");
const SETTINGS_HOOKS_ARRAY_HOME = join(DELIVERY, "settings-hooks-array", ".claude");
const SETTINGS_DANGLING_HOME = join(DELIVERY, "settings-dangling", ".claude");
const RULES_DANGLING_HOME = join(DELIVERY, "rules-dangling", ".claude");
const RULES_FILE_HOME = join(DELIVERY, "rules-file", ".claude");
const RULES_FILE_LINK_HOME = join(DELIVERY, "rules-file-link", ".claude");
const SETTINGS_DIRECTORY_HOME = join(DELIVERY, "settings-directory", ".claude");
const BLOCK_MISSING_HOME = join(DELIVERY, "block-missing", ".codex");
const CODEX_SESSION_MISSING = join(DELIVERY, "session-missing", ".codex");
const CODEX_SESSION_DIFFERS = join(DELIVERY, "session-differs", ".codex");
const CODEX_SESSION_DOUBLED = join(DELIVERY, "session-doubled", ".codex");
const CODEX_SESSION_NULL = join(DELIVERY, "session-null", ".codex");
const CODEX_HOOKS_INVALID = join(DELIVERY, "hooks-invalid", ".codex");
const CODEX_ROOT_ARRAY = join(DELIVERY, "root-array", ".codex");
const CODEX_HOOKS_ARRAY = join(DELIVERY, "hooks-array", ".codex");
const CODEX_HOOKS_NONLIST = join(DELIVERY, "hooks-nonlist", ".codex");
const CODEX_HOOKS_UNSAFE_INTEGER = join(DELIVERY, "hooks-unsafe-integer", ".codex");
const CODEX_HOOKS_LOSSY_EXPONENT = join(DELIVERY, "hooks-lossy-exponent", ".codex");
const CODEX_HOOKS_EXACT_NUMBER = join(DELIVERY, "hooks-exact-number", ".codex");
const CODEX_HOOKS_REPEATED_KEY = join(DELIVERY, "hooks-repeated-key", ".codex");
const BLOCK_DIFFERS_HOME = join(DELIVERY, "block-differs", ".codex");
const BLOCK_NOTELESS_HOME = join(DELIVERY, "block-noteless", ".codex");
const BLOCK_NOTE_DIFFERS_HOME = join(DELIVERY, "block-note-differs", ".codex");
const BLOCK_UNMATCHED_HOME = join(DELIVERY, "block-unmatched", ".codex");
const BLOCK_REVERSED_HOME = join(DELIVERY, "block-reversed", ".codex");
const AGENTS_DANGLING_HOME = join(DELIVERY, "agents-dangling", ".codex");
const AGENTS_DIRECTORY_HOME = join(DELIVERY, "agents-directory", ".codex");
const OVERRIDE_HOME = join(DELIVERY, "override", ".codex");
const LOCKED_OVERRIDE_HOME = join(DELIVERY, "locked-override", ".codex");
const EMPTY_OVERRIDE_HOME = join(DELIVERY, "empty-override", ".codex");
const BLANK_OVERRIDE_HOME = join(DELIVERY, "blank-override", ".codex");
const VOLUME_STORE = join(TEST_ROOT, "big-report");
const VOLUME_REPORT = join(TEST_ROOT, "big-report.json");
const GROUPS = join(TEST_ROOT, "groups");
const GROUPS_LEAVES = join(GROUPS, "product", "backend", "empty");
const GROUPS_ARCHIVE = join(GROUPS_LEAVES, "Archive");
const GROUPS_BACKLOG = join(GROUPS_LEAVES, "Backlog");
const GROUPS_DEEP_BACKLOG = join(TEST_ROOT, "groups-deep-backlog");
const GROUPS_DEEP_BACKLOG_CONTAINER = join(GROUPS_DEEP_BACKLOG, "Backlog");
const GROUPS_DUP = join(TEST_ROOT, "groups-dup");
const NEAR_MISS = join(TEST_ROOT, "groups-near-miss");
const ARCHIVED_NEAR_MISS = join(TEST_ROOT, "groups-archived-near-miss");
const ARCHIVED_NEAR_MISS_CLAIM = join(ARCHIVED_NEAR_MISS, "Archive", "product");
const DUP_A = join(TEST_ROOT, "dup-a");
const DUP_B = join(TEST_ROOT, "dup-b");
const DUP_C = join(TEST_ROOT, "dup-c");
const DUP_C_RESPELLED = join(TEST_ROOT, "DUP-C");
const CASE_PROBE = join(TEST_ROOT, "case-probe");
const CASE_PROBE_RESPELLED = join(TEST_ROOT, "CASE-PROBE");
const STORE_ARGS: readonly string[] = [STORE];
const ANCHORS_ARGS: readonly string[] = [ANCHORS];
const BUDGETS_ARGS: readonly string[] = [BUDGETS];
const CITATIONS_ARGS: readonly string[] = [CITATIONS];
const CROSS_ROOT_ARGS: readonly string[] = [CITATIONS, CITATIONS_SECOND];
const LOWERED_BUDGET_ARGS: readonly string[] = ["--task-max-kb", "1", BUDGETS];
const LEGACY_CONTEXT_ARGS: readonly string[] = [LEGACY_CONTEXT];
const INSTALLS_ARGS: readonly string[] = ["--installs", KIT, CLAUDE_HOME, CODEX_HOME];
const DUP_ARGS: readonly string[] = [DUP_A, DUP_B];
const VOLUME_ARGS: readonly string[] = [VOLUME_STORE];
const GROUPS_ARGS: readonly string[] = [GROUPS];
const NEAR_MISS_ARGS: readonly string[] = [NEAR_MISS];
const ARCHIVED_NEAR_MISS_ARGS: readonly string[] = [ARCHIVED_NEAR_MISS];
const TO_DO_PLAN = "# t\n\n**Status:** to-do\n";
const DONE_PLAN = "# t\n\n**Status:** done\n";
const EXECUTING_PLAN = "# t\n\n**Status:** executing\n";
const VOLUME_PLAN =
  "# t\n\n**Status:** executing\n\n## Step 1 — do\n\n- [x] d ([result](./result.md#absent))\n";
const VOLUME_RESULT = "# r\n\n## Current state\n\n_Updated:_ 2026-01-01\n";

const DAYS_PAST_STALE = 70;
const DAYS_WITHIN_STALE = 2;

const FIXTURE_AGE_DAYS: readonly (readonly [string, number])[] = [
  [join(STORE, "stale-executing"), 62],
  [join(STORE, "fresh-executing"), DAYS_WITHIN_STALE],
  [join(STORE, "done-unarchived"), DAYS_PAST_STALE],
  [join(STORE, "no-status-plan"), DAYS_PAST_STALE],
  [join(STORE, "unknown-status"), DAYS_PAST_STALE],
  [join(STORE, "Archive", "done-archived"), 400],
  [join(STORE, "Backlog", "parked-todo"), DAYS_PAST_STALE],
  [ANCHORS, DAYS_WITHIN_STALE],
  [BUDGETS, DAYS_WITHIN_STALE],
  [LEGACY_CONTEXT, DAYS_WITHIN_STALE],
];

interface Finding {
  readonly check: string;
  readonly path: string;
  readonly detail: string;
  readonly root?: string;
}

interface Report {
  readonly findings: readonly Finding[];
  readonly scanned: number;
  readonly unreadable: number;
  readonly unreadablePaths: readonly string[];
}

interface CheckRun {
  readonly report: Report;
  readonly stderr: string;
}

function checkRun(args: readonly string[], status: number | null, stdout: string, stderr: string): CheckRun {
  assert.strictEqual(
    status,
    0,
    `health-check.ts exited ${status} (the contract requires exit 0) for: ${args.join(" ")}\n${stderr}`,
  );
  const report: Report = JSON.parse(stdout, (_key, value) =>
    typeof value === "object" && value !== null ? Object.freeze(value) : value,
  );
  return Object.freeze({ report, stderr });
}

function runCheck(args: readonly string[], cwd?: string): CheckRun {
  const run = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: MAX_BUFFER_BYTES,
  });
  return checkRun(args, run.status, run.stdout, run.stderr ?? run.error?.message ?? "");
}

async function runCheckAsync(args: readonly string[], cwd?: string): Promise<CheckRun> {
  const run = await exec(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8" });
  assert.ifError(run.error);
  return checkRun(args, run.status, run.stdout, run.stderr);
}

function findingCount(report: Report, check?: string): number {
  return check === undefined
    ? report.findings.length
    : report.findings.filter((entry) => entry.check === check).length;
}

function findingDetail(report: Report, check: string, path: string): string {
  return report.findings.find((entry) => entry.check === check && entry.path === path)?.detail ?? "";
}

function findingDetails(report: Report, check: string, path: string): string[] {
  return report.findings
    .filter((entry) => entry.check === check && entry.path === path)
    .map((entry) => entry.detail);
}

function findingRoots(report: Report, check: string, path: string): string[] {
  return report.findings
    .filter((entry) => entry.check === check && entry.path === path)
    .map((entry) => entry.root ?? "");
}

function isReadable(path: string): boolean {
  try {
    accessSync(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function copyFixture(from: string, to: string): void {
  cpSync(from, to, { recursive: true, verbatimSymlinks: true });
}

function ageFolder(folder: string, days: number): void {
  const when = new Date(Date.now() - days * DAY_MS);
  for (const entry of readdirSync(folder, { recursive: true, encoding: "utf8" })) {
    if (entry.endsWith(".md")) {
      const file = join(folder, entry);
      utimesSync(file, when, when);
    }
  }
}

function writeTaskFolder(dir: string, plan: string = TO_DO_PLAN): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "plan.md"), plan);
}

function writeGroupFile(dir: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "GROUP_CONTEXT.md"), "# group\n\nShared grounding for the tasks below it.\n");
}

function writeMisfiledGroupFile(dir: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "CONTEXT.md"),
    "# product\n\nGrounding misfiled one prefix away from GROUP_CONTEXT.md.\n",
  );
}

function deleteFinderDroppings(root: string): void {
  for (const entry of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    if (basename(entry) === ".DS_Store") rmSync(join(root, entry), { force: true });
  }
}

function writeVolumeStore(root: string): void {
  const padding = "x".repeat(VOLUME_NAME_PADDING);
  for (let index = 0; index < VOLUME_TASKS; index++) {
    const dir = join(root, `task-${String(index).padStart(3, "0")}-${padding}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "plan.md"), VOLUME_PLAN);
    writeFileSync(join(dir, "result.md"), VOLUME_RESULT);
  }
}

function hookEntry(command: string, matcher = "^(Explore|Plan)$"): object {
  return { matcher, hooks: [{ type: "command", command }] };
}

const CLEAN_SUBAGENT_START: readonly object[] = [
  hookEntry("echo user-subagent", "general-purpose"),
  { hooks: [{ command: KIT_HOOK_COMMAND, type: "command" }], matcher: "^(Explore|Plan)$" },
];
const CLEAN_PRE_COMPACT: readonly object[] = [
  hookEntry("echo user-manual-compact", "manual"),
  { hooks: [{ command: KIT_PRE_COMPACT_COMMAND, type: "command" }] },
];

function writeSettings(home: string, events: Record<string, unknown> = {}): void {
  const settings = {
    model: "fixture",
    hooks: {
      Stop: [hookEntry("echo user-stop", "")],
      [HOOK_EVENT]: CLEAN_SUBAGENT_START,
      [PRE_COMPACT_EVENT]: CLEAN_PRE_COMPACT,
      [SESSION_EVENT]: [hookEntry(CLAUDE_SESSION_COMMAND, "compact"), CLAUDE_START],
      ...CLAUDE_EVENTS,
      ...events,
    },
  };
  writeFileSync(join(home, "settings.json"), `${JSON.stringify(settings, null, 2)}\n`);
}

function writeCodexHooks(home: string, sessionStart: unknown): void {
  writeFileSync(join(home, "hooks.json"), JSON.stringify({ hooks: { SessionStart: sessionStart, ...CODEX_EVENTS } }));
}

function kitBlock(): string {
  return `${BLOCK_START}\n${CODEX_BLOCK_NOTE}${readFileSync(join(KIT, "CORE_RULES.md"), "utf8")}${BLOCK_END}`;
}

function antigravitySharedRoot(home: string): string {
  return join(dirname(dirname(home)), ".local", "share", "agents-kit");
}

function writeScripts(sharedRoot: string): void {
  const folder = join(sharedRoot, SCRIPTS_DIR);
  for (const source of SCRIPTS_SOURCES) copyFixture(join(KIT, source), join(folder, source));
  writeFileSync(join(folder, MARKER), "");
}

function writeCleanHome(home: string, antigravityReferencesTarget = ANTIGRAVITY_REFERENCES_TARGET): void {
  const isAntigravity = basename(home) === "config" && basename(dirname(home)) === ".gemini";
  const isClaude = basename(home) === ".claude";
  const extension = isClaude || isAntigravity ? "md" : "toml";
  const kitAgentsDir = isAntigravity ? join(KIT, "antigravity", "agents") : join(KIT, "agents");
  const sharedRoot = isAntigravity ? antigravitySharedRoot(home) : home;
  mkdirSync(join(home, "skills"), { recursive: true });
  mkdirSync(sharedRoot, { recursive: true });
  for (const name of readdirSync(join(KIT, "skills"))) {
    const target = join(home, "skills", name);
    copyFixture(join(KIT, "skills", name), target);
    if (isAntigravity) {
      const refLink = join(target, "references");
      if (lstatSync(refLink, { throwIfNoEntry: false })?.isSymbolicLink() && readlinkSync(refLink) === REPO_REFERENCES_TARGET) {
        unlinkSync(refLink);
        symlinkSync(antigravityReferencesTarget, refLink);
      }
    }
    writeFileSync(join(target, MARKER), name);
  }
  copyFixture(join(KIT, "references"), join(sharedRoot, "references"));
  writeFileSync(join(sharedRoot, "references", MARKER), "references");
  copyFileSync(join(KIT, "CORE_RULES.md"), join(sharedRoot, "CORE_RULES.md"));
  writeFileSync(join(sharedRoot, CORE_RULES_MARKER), "");
  writeScripts(sharedRoot);
  mkdirSync(join(home, "agents"));
  for (const file of readdirSync(kitAgentsDir).filter((name) => name.endsWith(`.${extension}`))) {
    copyFileSync(join(kitAgentsDir, file), join(home, "agents", file));
    writeFileSync(join(home, "agents", `${AGENT_MARKER_PREFIX}${basename(file, `.${extension}`)}`), "");
  }
  if (isClaude) {
    mkdirSync(join(home, "rules"));
    writeFileSync(join(home, RULE_MARKER), "");
    copyFileSync(join(KIT, "CORE_RULES.md"), join(home, RULE_FILE));
    writeSettings(home);
  } else if (isAntigravity) {
    mkdirSync(join(home, "rules"));
    writeFileSync(join(home, RULE_MARKER), "");
    writeFileSync(
      join(home, RULE_FILE),
      `${ANTIGRAVITY_RULE_FRONTMATTER}${readFileSync(join(KIT, "CORE_RULES.md"), "utf8")}`,
    );
  } else {
    writeFileSync(join(home, "AGENTS.md"), `${USER_CODEX_LINE}\n${kitBlock()}\n`);
    writeCodexHooks(home, [hookEntry(CODEX_SESSION_COMMAND, "^compact$")]);
  }
}

function writeDeliveryFixtures(): void {
  for (const home of [
    CLEAN_CLAUDE_HOME,
    CLEAN_ANTIGRAVITY_HOME,
    AGY_RULE_MISSING_HOME,
    AGY_RULE_DIFFERS_HOME,
    AGY_RULE_UNMARKED_HOME,
    AGY_RULE_SYMLINK_HOME,
    AGY_RULE_DIRECTORY_HOME,
    AGY_RULES_DANGLING_HOME,
    AGY_RULES_FILE_HOME,
    AGY_AGENT_DIFFERS_HOME,
    AGY_AGENT_MISSING_HOME,
    AGY_SHARED_DIFFERS_HOME,
    AGY_SHARED_MISSING_HOME,
    AGY_SHARED_CONFLICT_HOME,
    AGY_SHARED_FILE_HOME,
    AGY_SHARED_LINK_HOME,
    AGY_SHARED_DANGLING_HOME,
    AGY_SHARED_LOCKED_HOME,
    AGY_SKILL_LINK_STALE_HOME,
    RULE_MISSING_HOME,
    RULE_DIFFERS_HOME,
    RULE_UNMARKED_HOME,
    RULE_SYMLINK_HOME,
    RULE_DIRECTORY_HOME,
    RULE_DIRECTORY_LINK_HOME,
    HOOK_MISSING_HOME,
    SETTINGS_MISSING_HOME,
    HOOK_DIFFERS_HOME,
    HOOK_DOUBLED_HOME,
    PRE_COMPACT_MISSING_HOME,
    PRE_COMPACT_DIFFERS_HOME,
    PRE_COMPACT_NONLIST_HOME,
    PRE_COMPACT_NULL_HOME,
    SESSION_MISSING_HOME,
    SESSION_DIFFERS_HOME,
    SESSION_NONLIST_HOME,
    CLAUDE_WATCHDOG_HOME,
    CODEX_WATCHDOG_HOME,
    WATCH_LIST_HOME,
    LISTINGS_MISSING_HOME,
    LISTINGS_DIFFERS_HOME,
    SETTINGS_INVALID_HOME,
    SETTINGS_REPEATED_KEY_HOME,
    SETTINGS_NONLIST_HOME,
    SETTINGS_HOOKS_ARRAY_HOME,
    SETTINGS_DANGLING_HOME,
    RULES_DANGLING_HOME,
    RULES_FILE_HOME,
    RULES_FILE_LINK_HOME,
    SETTINGS_DIRECTORY_HOME,
    CLEAN_CODEX_HOME,
    CODEX_SESSION_MISSING,
    CODEX_SESSION_DIFFERS,
    CODEX_SESSION_DOUBLED,
    CODEX_SESSION_NULL,
    CODEX_HOOKS_INVALID,
    CODEX_ROOT_ARRAY,
    CODEX_HOOKS_ARRAY,
    CODEX_HOOKS_NONLIST,
    CODEX_HOOKS_UNSAFE_INTEGER,
    CODEX_HOOKS_LOSSY_EXPONENT,
    CODEX_HOOKS_EXACT_NUMBER,
    CODEX_HOOKS_REPEATED_KEY,
    BLOCK_MISSING_HOME,
    BLOCK_DIFFERS_HOME,
    BLOCK_NOTELESS_HOME,
    BLOCK_NOTE_DIFFERS_HOME,
    BLOCK_UNMATCHED_HOME,
    BLOCK_REVERSED_HOME,
    AGENTS_DANGLING_HOME,
    AGENTS_DIRECTORY_HOME,
    OVERRIDE_HOME,
    LOCKED_OVERRIDE_HOME,
    EMPTY_OVERRIDE_HOME,
    BLANK_OVERRIDE_HOME,
  ]) {
    writeCleanHome(home);
  }

  rmSync(join(RULE_MISSING_HOME, "rules"), { recursive: true });
  writeFileSync(join(RULE_DIFFERS_HOME, RULE_FILE), "stale core rules\n");
  rmSync(join(RULE_UNMARKED_HOME, RULE_MARKER));
  writeFileSync(join(RULE_UNMARKED_HOME, RULE_FILE), "MY OWN RULES\n");
  rmSync(join(RULE_SYMLINK_HOME, RULE_FILE));
  writeFileSync(join(RULE_SYMLINK_HOME, "user-rules.md"), "MY OWN RULES\n");
  symlinkSync(join(RULE_SYMLINK_HOME, "user-rules.md"), join(RULE_SYMLINK_HOME, RULE_FILE));
  rmSync(join(RULE_DIRECTORY_HOME, RULE_FILE));
  mkdirSync(join(RULE_DIRECTORY_HOME, RULE_FILE));
  rmSync(join(RULE_DIRECTORY_LINK_HOME, RULE_FILE));
  symlinkSync(join(RULE_DIRECTORY_HOME, RULE_FILE), join(RULE_DIRECTORY_LINK_HOME, RULE_FILE));

  writeSettings(HOOK_MISSING_HOME, { [HOOK_EVENT]: [hookEntry(USER_RULE_READER, "general-purpose")] });
  rmSync(join(SETTINGS_MISSING_HOME, "settings.json"));
  writeSettings(HOOK_DIFFERS_HOME, { [HOOK_EVENT]: [
    { matcher: "^(Explore|Plan)$", hooks: [{ type: "command", command: KIT_HOOK_COMMAND }, { type: "command", command: "echo user-explore" }] },
  ] });
  writeSettings(HOOK_DOUBLED_HOME, { [HOOK_EVENT]: [hookEntry(KIT_HOOK_COMMAND), hookEntry(KIT_HOOK_COMMAND, "Plan")] });
  writeSettings(PRE_COMPACT_MISSING_HOME, { [PRE_COMPACT_EVENT]: [hookEntry("echo user-manual-compact", "manual")] });
  writeSettings(PRE_COMPACT_DIFFERS_HOME, { [PRE_COMPACT_EVENT]: [hookEntry(KIT_PRE_COMPACT_COMMAND, "manual")] });
  writeSettings(PRE_COMPACT_NONLIST_HOME, { [PRE_COMPACT_EVENT]: { matcher: "auto" } });
  writeSettings(PRE_COMPACT_NULL_HOME, { [PRE_COMPACT_EVENT]: null });
  writeSettings(SESSION_MISSING_HOME, { [SESSION_EVENT]: [hookEntry("echo user-start", "compact"), CLAUDE_START] });
  writeSettings(SESSION_DIFFERS_HOME, { [SESSION_EVENT]: [hookEntry(CLAUDE_SESSION_COMMAND, "startup"), CLAUDE_START] });
  writeSettings(SESSION_NONLIST_HOME, { SessionStart: {} });
  writeSettings(CLAUDE_WATCHDOG_HOME, {
    SessionStart: [hookEntry(CLAUDE_SESSION_COMMAND, "compact")],
    FileChanged: [CLAUDE_START],
    SessionEnd: [CLAUDE_START, hookEntry(legacyWatchdog(CLAUDE_START.hooks[0].command))],
  });
  writeSettings(WATCH_LIST_HOME, {
    CwdChanged: [...CLAUDE_EVENTS.CwdChanged, { hooks: [{ type: "command", command: "direnv export json" }] }],
    FileChanged: [...CLAUDE_EVENTS.FileChanged, hookEntry("echo user-env", ".envrc")],
  });
  const [listings] = CLAUDE_EVENTS.PreToolUse;
  writeSettings(LISTINGS_MISSING_HOME, { PreToolUse: [hookEntry("echo user-pre-tool", "Bash")] });
  writeSettings(LISTINGS_DIFFERS_HOME, { PreToolUse: [{ ...listings, hooks: listings.hooks.slice(1) }] });
  writeFileSync(join(SETTINGS_INVALID_HOME, "settings.json"), '{\n  "hooks": {\n');
  writeFileSync(join(SETTINGS_REPEATED_KEY_HOME, "settings.json"), '{"model": "first", "model": "second", "hooks": {}}');
  writeFileSync(join(SETTINGS_NONLIST_HOME, "settings.json"), JSON.stringify({ hooks: { [HOOK_EVENT]: {} } }));
  writeFileSync(join(SETTINGS_HOOKS_ARRAY_HOME, "settings.json"), '{"hooks":[]}');
  rmSync(join(SETTINGS_DANGLING_HOME, "settings.json"));
  symlinkSync(join(SETTINGS_DANGLING_HOME, "absent-settings.json"), join(SETTINGS_DANGLING_HOME, "settings.json"));
  rmSync(join(RULES_DANGLING_HOME, "rules"), { recursive: true });
  symlinkSync(join(RULES_DANGLING_HOME, "absent-rules"), join(RULES_DANGLING_HOME, "rules"));
  rmSync(join(RULES_FILE_HOME, "rules"), { recursive: true });
  writeFileSync(join(RULES_FILE_HOME, "rules"), "not a directory\n");
  rmSync(join(RULES_FILE_LINK_HOME, "rules"), { recursive: true });
  writeFileSync(join(RULES_FILE_LINK_HOME, "user-rules-file"), "not a directory\n");
  symlinkSync(join(RULES_FILE_LINK_HOME, "user-rules-file"), join(RULES_FILE_LINK_HOME, "rules"));
  rmSync(join(SETTINGS_DIRECTORY_HOME, "settings.json"));
  mkdirSync(join(SETTINGS_DIRECTORY_HOME, "settings.json"));

  const orca = hookEntry("orca start", "^compact$");
  const codexEntry = { hooks: [{ command: CODEX_SESSION_COMMAND, type: "command" }], matcher: "^compact$" };
  const [handler] = CODEX_EVENTS.UserPromptSubmit[0].hooks;
  writeFileSync(join(CODEX_WATCHDOG_HOME, "hooks.json"), JSON.stringify({ hooks: {
    SessionStart: [codexEntry],
    UserPromptSubmit: [{ hooks: [{ ...handler, timeout: 10 }] }],
    SessionEnd: [hookEntry(`${handler.command} --user`)],
  } }));
  writeCodexHooks(CLEAN_CODEX_HOME, [orca, codexEntry]);
  writeCodexHooks(CODEX_SESSION_MISSING, [orca, hookEntry(`${CODEX_SESSION_COMMAND} --user`, "^compact$")]);
  writeCodexHooks(CODEX_SESSION_DIFFERS, [hookEntry(CODEX_SESSION_COMMAND, "resume")]);
  writeCodexHooks(CODEX_SESSION_DOUBLED, [codexEntry, orca, codexEntry]);
  writeCodexHooks(CODEX_SESSION_NULL, null);
  writeFileSync(join(CODEX_HOOKS_INVALID, "hooks.json"), '{"hooks":');
  writeFileSync(join(CODEX_ROOT_ARRAY, "hooks.json"), "[]");
  writeFileSync(join(CODEX_HOOKS_ARRAY, "hooks.json"), '{"hooks":[]}');
  writeCodexHooks(CODEX_HOOKS_NONLIST, {});
  writeFileSync(join(CODEX_HOOKS_UNSAFE_INTEGER, "hooks.json"), '{"version": -9007199254740993, "hooks": {}}');
  writeFileSync(join(CODEX_HOOKS_LOSSY_EXPONENT, "hooks.json"), '{"version": 9007199254740993e0, "hooks": {}}');
  writeFileSync(join(CODEX_HOOKS_EXACT_NUMBER, "hooks.json"), '{"version": 9007199254740992, "hooks": {}}');
  writeFileSync(join(CODEX_HOOKS_REPEATED_KEY, "hooks.json"), '{"hooks": {"SessionStart": [], "SessionStart": []}}');
  writeFileSync(join(BLOCK_MISSING_HOME, "AGENTS.md"), USER_CODEX_LINE);
  writeFileSync(join(BLOCK_DIFFERS_HOME, "AGENTS.md"), `${USER_CODEX_LINE}\n${BLOCK_START}\n${CODEX_BLOCK_NOTE}stale core rules\n${BLOCK_END}\n`);
  writeFileSync(join(BLOCK_NOTELESS_HOME, "AGENTS.md"), `${USER_CODEX_LINE}\n${kitBlock().replace(CODEX_BLOCK_NOTE, "")}\n`);
  writeFileSync(join(BLOCK_NOTE_DIFFERS_HOME, "AGENTS.md"), `${USER_CODEX_LINE}\n${kitBlock().replace(CODEX_BLOCK_NOTE, "A stale note.\n\n")}\n`);
  writeFileSync(join(BLOCK_UNMATCHED_HOME, "AGENTS.md"), `${BLOCK_START}\n${USER_CODEX_LINE}\n${kitBlock()}\n`);
  writeFileSync(join(BLOCK_REVERSED_HOME, "AGENTS.md"), `${USER_CODEX_LINE}\n${BLOCK_END}\nUser instructions between markers.\n${BLOCK_START}\nUser instructions after markers.\n`);
  rmSync(join(AGENTS_DANGLING_HOME, "AGENTS.md"));
  symlinkSync(join(AGENTS_DANGLING_HOME, "absent-AGENTS.md"), join(AGENTS_DANGLING_HOME, "AGENTS.md"));
  rmSync(join(AGENTS_DIRECTORY_HOME, "AGENTS.md"));
  mkdirSync(join(AGENTS_DIRECTORY_HOME, "AGENTS.md"));
  writeFileSync(join(OVERRIDE_HOME, "AGENTS.override.md"), "Temporary global override.\n");
  writeFileSync(join(EMPTY_OVERRIDE_HOME, "AGENTS.override.md"), "");
  writeFileSync(join(BLANK_OVERRIDE_HOME, "AGENTS.override.md"), "\n  \n\t\n");

  rmSync(join(AGY_RULE_MISSING_HOME, "rules"), { recursive: true });
  writeFileSync(join(AGY_RULE_DIFFERS_HOME, RULE_FILE), readFileSync(join(KIT, "CORE_RULES.md"), "utf8"));
  rmSync(join(AGY_RULE_UNMARKED_HOME, RULE_MARKER));
  writeFileSync(join(AGY_RULE_UNMARKED_HOME, RULE_FILE), "MY OWN RULES\n");
  rmSync(join(AGY_RULE_SYMLINK_HOME, RULE_FILE));
  writeFileSync(join(AGY_RULE_SYMLINK_HOME, "user-rules.md"), "MY OWN RULES\n");
  symlinkSync(join(AGY_RULE_SYMLINK_HOME, "user-rules.md"), join(AGY_RULE_SYMLINK_HOME, RULE_FILE));
  rmSync(join(AGY_RULE_DIRECTORY_HOME, RULE_FILE));
  mkdirSync(join(AGY_RULE_DIRECTORY_HOME, RULE_FILE));
  rmSync(join(AGY_RULES_DANGLING_HOME, "rules"), { recursive: true });
  symlinkSync(join(AGY_RULES_DANGLING_HOME, "absent-rules"), join(AGY_RULES_DANGLING_HOME, "rules"));
  rmSync(join(AGY_RULES_FILE_HOME, "rules"), { recursive: true });
  writeFileSync(join(AGY_RULES_FILE_HOME, "rules"), "not a directory\n");
  writeFileSync(join(AGY_AGENT_DIFFERS_HOME, "agents", "kept-agent.md"), "stale antigravity agent\n");
  rmSync(join(AGY_AGENT_MISSING_HOME, "agents", "kept-agent.md"));
  rmSync(join(AGY_AGENT_MISSING_HOME, "agents", `${AGENT_MARKER_PREFIX}kept-agent`));
  writeFileSync(join(antigravitySharedRoot(AGY_SHARED_DIFFERS_HOME), "CORE_RULES.md"), "stale shared core rules\n");
  rmSync(join(antigravitySharedRoot(AGY_SHARED_MISSING_HOME), "CORE_RULES.md"));
  rmSync(join(antigravitySharedRoot(AGY_SHARED_MISSING_HOME), CORE_RULES_MARKER));
  rmSync(join(antigravitySharedRoot(AGY_SHARED_CONFLICT_HOME), CORE_RULES_MARKER));
  writeFileSync(join(antigravitySharedRoot(AGY_SHARED_CONFLICT_HOME), "CORE_RULES.md"), "MY OWN SHARED RULES\n");
  rmSync(antigravitySharedRoot(AGY_SHARED_FILE_HOME), { recursive: true });
  writeFileSync(antigravitySharedRoot(AGY_SHARED_FILE_HOME), "not a directory\n");
  const linkedSharedTarget = join(dirname(antigravitySharedRoot(AGY_SHARED_LINK_HOME)), "agents-kit-real");
  renameSync(antigravitySharedRoot(AGY_SHARED_LINK_HOME), linkedSharedTarget);
  symlinkSync(linkedSharedTarget, antigravitySharedRoot(AGY_SHARED_LINK_HOME));
  rmSync(antigravitySharedRoot(AGY_SHARED_DANGLING_HOME), { recursive: true });
  symlinkSync(
    join(dirname(antigravitySharedRoot(AGY_SHARED_DANGLING_HOME)), "absent-agents-kit"),
    antigravitySharedRoot(AGY_SHARED_DANGLING_HOME),
  );
  unlinkSync(join(AGY_SKILL_LINK_STALE_HOME, "skills", "never-deployed", "references"));
  symlinkSync(REPO_REFERENCES_TARGET, join(AGY_SKILL_LINK_STALE_HOME, "skills", "never-deployed", "references"));
}

function writeInstallFixtures(): void {
  mkdirSync(INSTALLS, { recursive: true });
  copyFixture(join(FIXTURES, "installs", "kit"), KIT);

  copyFixture(join(FIXTURES, "installs", "claude-home"), CLAUDE_HOME);
  copyFixture(join(FIXTURES, "installs", "codex-home"), CODEX_HOME);
  deleteFinderDroppings(INSTALLS);

  writeFileSync(join(KIT, "references", ".DS_Store"), "kit-side finder state\n");
  writeFileSync(join(CLAUDE_HOME, "references", ".DS_Store"), "install-side finder state\n");
  writeFileSync(join(KIT, "references", ".keeprc"), "kit\n");
  writeFileSync(join(CLAUDE_HOME, "references", ".keeprc"), "install\n");

  mkdirSync(join(KIT, "skills", "never-deployed"), { recursive: true });
  writeFileSync(join(KIT, "skills", "never-deployed", "SKILL.md"), "new\n");
  symlinkSync(REPO_REFERENCES_TARGET, join(KIT, "skills", "never-deployed", "references"));
  writeFileSync(join(KIT, "agents", "never-deployed.md"), "new\n");
  mkdirSync(join(KIT, "antigravity", "agents"), { recursive: true });
  writeFileSync(join(KIT, "antigravity", "agents", "kept-agent.md"), "antigravity kept agent\n");
  mkdirSync(FRESH_ANTIGRAVITY_HOME, { recursive: true });
  mkdirSync(BLOCKED_FRESH_ANTIGRAVITY_HOME, { recursive: true });
  mkdirSync(antigravitySharedRoot(BLOCKED_FRESH_ANTIGRAVITY_HOME), { recursive: true });
  writeFileSync(join(antigravitySharedRoot(BLOCKED_FRESH_ANTIGRAVITY_HOME), "CORE_RULES.md"), "MY OWN RULES\n");
  mkdirSync(AGY_FRESH_SHARED_FILE_HOME, { recursive: true });
  mkdirSync(dirname(antigravitySharedRoot(AGY_FRESH_SHARED_FILE_HOME)), { recursive: true });
  writeFileSync(antigravitySharedRoot(AGY_FRESH_SHARED_FILE_HOME), "not a directory\n");
  mkdirSync(AGY_FRESH_SHARED_LINK_HOME, { recursive: true });
  const freshLinkedTarget = join(dirname(antigravitySharedRoot(AGY_FRESH_SHARED_LINK_HOME)), "agents-kit-real");
  mkdirSync(join(freshLinkedTarget, "references"), { recursive: true });
  writeFileSync(join(freshLinkedTarget, "references", MARKER), "");
  writeFileSync(join(freshLinkedTarget, CORE_RULES_MARKER), "");
  copyFileSync(join(KIT, "CORE_RULES.md"), join(freshLinkedTarget, "CORE_RULES.md"));
  symlinkSync(freshLinkedTarget, antigravitySharedRoot(AGY_FRESH_SHARED_LINK_HOME));

  mkdirSync(join(CONFLICT_HOME, "skills", "kept-skill"), { recursive: true });
  mkdirSync(join(CONFLICT_HOME, "references"), { recursive: true });
  writeFileSync(join(CONFLICT_HOME, "skills", "kept-skill", MARKER), "");
  copyFileSync(
    join(KIT, "skills", "kept-skill", "SKILL.md"),
    join(CONFLICT_HOME, "skills", "kept-skill", "SKILL.md"),
  );
  writeFileSync(join(CONFLICT_HOME, "CORE_RULES.md"), "MY OWN RULES\n");
  writeFileSync(join(CONFLICT_HOME, "references", "sample.md"), "mine\n");

  mkdirSync(LOCKED_SKILL, { recursive: true });
  writeFileSync(join(LOCKED_SKILL, MARKER), "");
  writeFileSync(join(LOCKED_SKILL, "SKILL.md"), "drifted\n");
  chmodSync(LOCKED_SKILL, 0o000);

  const stagingDir = join(STAGING_HOME, "skills", `${STAGING_PREFIX}4242-kept-skill`);
  mkdirSync(stagingDir, { recursive: true });
  writeFileSync(join(stagingDir, MARKER), "");
  writeFileSync(join(stagingDir, "SKILL.md"), "half-copied\n");

  mkdirSync(join(MATERIALIZED_HOME, "skills", "kept-skill"), { recursive: true });
  writeFileSync(join(MATERIALIZED_HOME, "skills", "kept-skill", MARKER), "");
  copyFileSync(
    join(KIT, "skills", "kept-skill", "SKILL.md"),
    join(MATERIALIZED_HOME, "skills", "kept-skill", "SKILL.md"),
  );

  copyFileSync(
    join(KIT, "skills", "kept-skill", "AGENTS.md"),
    join(MATERIALIZED_HOME, "skills", "kept-skill", "AGENTS.md"),
  );

  mkdirSync(PARTIAL_HOME, { recursive: true });
  writeFileSync(join(PARTIAL_HOME, CORE_RULES_MARKER), "");
  copyFileSync(join(KIT, "CORE_RULES.md"), join(PARTIAL_HOME, "CORE_RULES.md"));

  mkdirSync(FRESH_HOME, { recursive: true });

  mkdirSync(BLOCKED_FRESH_HOME, { recursive: true });
  writeFileSync(join(BLOCKED_FRESH_HOME, "CORE_RULES.md"), "MY OWN RULES\n");

  writeDeliveryFixtures();
}

before(() => {
  copyFixture(join(FIXTURES, "store"), STORE);
  copyFixture(join(FIXTURES, "anchors"), ANCHORS);
  copyFixture(join(FIXTURES, "budgets"), BUDGETS);
  copyFixture(join(FIXTURES, "citations"), CITATIONS);
  copyFixture(join(FIXTURES, "citations-second"), CITATIONS_SECOND);
  copyFixture(join(FIXTURES, "legacy-context"), LEGACY_CONTEXT);
  for (const [folder, days] of FIXTURE_AGE_DAYS) ageFolder(folder, days);

  const freshPlan = join(STORE, "fresh-executing", "plan.md");

  mkdirSync(join(UNREADABLE_STORE, "locked-task"), { recursive: true });
  copyFileSync(freshPlan, UNREADABLE_FILE);
  chmodSync(UNREADABLE_FILE, 0o000);

  mkdirSync(LOCKED_TASK_DIR, { recursive: true });
  copyFileSync(freshPlan, join(LOCKED_TASK_DIR, "plan.md"));
  mkdirSync(LOCKED_SIBLING_DIR, { recursive: true });
  copyFileSync(freshPlan, join(LOCKED_SIBLING_DIR, "plan.md"));
  mkdirSync(LOCKED_OUTSIDE_DIR, { recursive: true });
  writeFileSync(
    join(LOCKED_SIBLING_DIR, "CONTEXT.md"),
    "# Context\n\nThe prior ruling is [in the locked task](../locked-task/plan.md),\n" +
      "and the spec is [outside the store](../../../outside-locked/spec.md).\n",
  );
  chmodSync(LOCKED_OUTSIDE_DIR, 0o000);
  chmodSync(LOCKED_TASK_DIR, 0o000);

  writeFileSync(NOT_A_DIR, "not a store\n");

  mkdirSync(join(NAMED_SCRIPTS, "scripts"), { recursive: true });
  copyFileSync(freshPlan, join(NAMED_SCRIPTS, "scripts", "plan.md"));

  mkdirSync(join(PROJECT_ROOT, ".agents", "tasks"), { recursive: true });
  mkdirSync(join(PROJECT_ROOT, ".git"), { recursive: true });
  copyFixture(join(STORE, "fresh-executing"), join(PROJECT_ROOT, ".agents", "tasks", "nested-task"));
  copyFileSync(freshPlan, join(PROJECT_ROOT, ".git", "plan.md"));

  mkdirSync(SECOND_ROOT, { recursive: true });
  copyFixture(join(STORE, "done-unarchived"), join(SECOND_ROOT, "done-unarchived"));

  writeInstallFixtures();

  writeTaskFolder(join(DUP_A, "add-csv-export"));
  writeTaskFolder(join(DUP_B, "add-csv-export"));
  writeTaskFolder(join(DUP_A, "only-here"));
  writeTaskFolder(join(DUP_B, "Archive", "only-here"));
  writeTaskFolder(join(DUP_A, "parked-too"));
  writeTaskFolder(join(DUP_B, "Backlog", "parked-too"));
  writeTaskFolder(join(DUP_A, "unique-a"));
  writeTaskFolder(join(DUP_B, "unique-b"));
  writeTaskFolder(join(DUP_C, "area-a", "nested-dup"));
  writeTaskFolder(join(DUP_C, "area-b", "nested-dup"));

  for (const group of [GROUPS, join(GROUPS, "product"), join(GROUPS, "product", "backend")]) {
    writeGroupFile(group);
  }
  writeGroupFile(GROUPS_ARCHIVE);
  writeGroupFile(GROUPS_BACKLOG);
  writeTaskFolder(join(GROUPS_LEAVES, "active-leaf"));
  writeTaskFolder(join(GROUPS_ARCHIVE, "archived-leaf"), DONE_PLAN);
  writeTaskFolder(join(GROUPS_BACKLOG, "parked-leaf"), EXECUTING_PLAN);
  ageFolder(join(GROUPS_ARCHIVE, "archived-leaf"), DAYS_PAST_STALE);
  ageFolder(join(GROUPS_BACKLOG, "parked-leaf"), DAYS_PAST_STALE);

  writeGroupFile(join(GROUPS_DEEP_BACKLOG_CONTAINER, "deeper"));
  writeTaskFolder(join(GROUPS_DEEP_BACKLOG_CONTAINER, "deeper", "grouped-leaf"), EXECUTING_PLAN);
  writeTaskFolder(join(GROUPS_DEEP_BACKLOG_CONTAINER, "parked-leaf"), EXECUTING_PLAN);
  ageFolder(join(GROUPS_DEEP_BACKLOG_CONTAINER, "deeper", "grouped-leaf"), DAYS_PAST_STALE);
  ageFolder(join(GROUPS_DEEP_BACKLOG_CONTAINER, "parked-leaf"), DAYS_PAST_STALE);

  writeGroupFile(join(GROUPS_DUP, "alpha"));
  writeGroupFile(join(GROUPS_DUP, "beta"));
  writeTaskFolder(join(GROUPS_DUP, "alpha", "shared-leaf"));
  writeTaskFolder(join(GROUPS_DUP, "beta", "shared-leaf"));

  writeMisfiledGroupFile(join(NEAR_MISS, "product"));
  writeTaskFolder(join(NEAR_MISS, "product", "backend", "hidden-leaf"));
  writeTaskFolder(join(NEAR_MISS, "product", "Archive", "hidden-archived"), DONE_PLAN);
  writeMisfiledGroupFile(join(NEAR_MISS, "product", "Archive"));

  writeMisfiledGroupFile(ARCHIVED_NEAR_MISS_CLAIM);
  writeTaskFolder(join(ARCHIVED_NEAR_MISS_CLAIM, "backend", "hidden-leaf"));
  ageFolder(ARCHIVED_NEAR_MISS_CLAIM, DAYS_PAST_STALE);

  mkdirSync(CASE_PROBE);
  writeVolumeStore(VOLUME_STORE);
});

after(() => {
  chmodSync(LOCKED_TASK_DIR, 0o755);
  chmodSync(LOCKED_OUTSIDE_DIR, 0o755);
  chmodSync(LOCKED_SKILL, 0o755);
  rmSync(TEST_ROOT, { recursive: true, force: true });
});

describe("the fixture store, scanned once", () => {
  let storeRun: CheckRun;
  before(() => {
    storeRun = runCheck(STORE_ARGS);
  });

  test("a readable store scans without warnings and exits 0", () => {
    const { stderr } = storeRun;
    assert.strictEqual(stderr, "", "a readable fixture store must produce no warnings");
  });

  test("scanned counts every task folder, archived and backlogged ones included", () => {
    const { report } = storeRun;
    assert.strictEqual(report.scanned, 13, "scanned task count");
    assert.strictEqual(report.unreadable, 0, "a readable store reports nothing unread");
  });

  test("a plan status outside the vocabulary is reported rather than silently exempted", () => {
    const { report } = storeRun;
    assert.strictEqual(findingCount(report, "unknown-status"), 1, "unknown-status finding count");
    assert.strictEqual(
      findingDetail(report, "unknown-status", "store/unknown-status"),
      "plan.md carries an unrecognized status: in progress",
      "unknown-status detail carries the value the file actually holds",
    );
    assert.strictEqual(
      findingDetail(report, "stale", "store/unknown-status"),
      "",
      "an unclassifiable status is reported once, under its own check",
    );
  });

  test("a legacy result status is reported as legacy and never as an unrecognized status", () => {
    const { report } = storeRun;
    assert.strictEqual(
      findingCount(report, "legacy-result-status"),
      1,
      "legacy-result-status finding count",
    );
    assert.strictEqual(
      findingDetail(report, "legacy-result-status", "store/legacy-result-status"),
      "result.md carries a legacy **Status:** header (shipped onwards); plan.md owns the lifecycle",
      "the legacy finding names the file and the value it still carries",
    );
    assert.deepStrictEqual(
      report.findings.filter((entry) => entry.path === "store/legacy-result-status").map((entry) => entry.check),
      ["legacy-result-status"],
      "a result-side status produces no unknown-status and no other finding",
    );
  });

  test("a 62-day-old executing task is reported stale with its status and age", () => {
    const { report } = storeRun;
    assert.strictEqual(findingCount(report, "stale"), 2, "stale finding count");
    assert.strictEqual(
      findingDetail(report, "stale", "store/stale-executing"),
      "executing, 62 days stale",
      "stale detail for store/stale-executing",
    );
  });

  test("a 2-day-old executing task is not reported stale", () => {
    const { report } = storeRun;
    assert.strictEqual(
      findingDetail(report, "stale", "store/fresh-executing"),
      "",
      "fresh task must not be reported stale",
    );
  });

  test("a plan with no parseable status is reported stale under a named label, not an empty value", () => {
    const { report } = storeRun;
    assert.strictEqual(
      findingDetail(report, "stale", "store/no-status-plan"),
      "no-status, 70 days stale",
      "stale detail for a plan carrying no parseable status",
    );
  });

  test("a done task outside Archive/ is reported with its status", () => {
    const { report } = storeRun;
    assert.strictEqual(findingCount(report, "done-unarchived"), 2, "done-unarchived finding count");
    assert.strictEqual(
      findingDetail(report, "done-unarchived", "store/done-unarchived"),
      "done, outside Archive/",
      "done-unarchived detail for store/done-unarchived",
    );
  });

  test("a **Completed prose header on a plan-less result is not a done task", () => {
    const { report } = storeRun;
    assert.deepStrictEqual(
      report.findings.filter((entry) => entry.path === "store/completed-prose"),
      [],
      "a `**Completed steps:**` header is prose, not the closing line a done plan owes",
    );
  });

  test("a done task in Backlog/ reports its current location", () => {
    const { report } = storeRun;
    assert.strictEqual(
      findingDetail(report, "done-unarchived", "store/Backlog/done-parked"),
      "done, parked in Backlog/",
      "done-unarchived detail for a terminal task inside a backlog",
    );
  });

  test("a parked to-do task produces no findings, its 70-day age included", () => {
    const { report } = storeRun;
    assert.deepStrictEqual(
      report.findings.filter((entry) => entry.path === "store/Backlog/parked-todo"),
      [],
      "an aged to-do task inside a backlog must stay silent",
    );
  });

  test("a live task parked in Backlog/ is reported under started-in-backlog", () => {
    const { report } = storeRun;
    assert.strictEqual(findingCount(report, "started-in-backlog"), 3, "started-in-backlog finding count");
    assert.strictEqual(
      findingDetail(report, "started-in-backlog", "store/Backlog/started-parked"),
      "executing, parked in Backlog/ — a parked task must be unstarted",
      "started-in-backlog detail for a live parked task",
    );
  });

  test("a parked plan with no parseable status is reported as unjudgeable, not left silent", () => {
    const { report } = storeRun;
    assert.strictEqual(
      findingDetail(report, "started-in-backlog", "store/Backlog/statusless-parked"),
      "no parseable plan status, parked in Backlog/ — cannot judge the entry gate",
      "the stale exemption must not silence a statusless parked plan",
    );
  });

  test("a plan-less parked folder holding a result.md at all is reported as started", () => {
    const { report } = storeRun;
    assert.strictEqual(
      findingDetail(report, "started-in-backlog", "store/Backlog/resultonly-parked"),
      "no plan.md but result.md exists, parked in Backlog/ — a parked task must be unstarted",
      "an existing result file must fail the entry gate for a plan-less parked folder",
    );
  });

  test("an archived task is exempt from age and filing checks", () => {
    const { report } = storeRun;
    assert.strictEqual(
      findingDetail(report, "done-unarchived", "store/Archive/done-archived"),
      "",
      "archived task must not be reported done-unarchived",
    );
    assert.strictEqual(
      findingDetail(report, "stale", "store/Archive/done-archived"),
      "",
      "archived task must not be reported stale",
    );
    assert.strictEqual(findingCount(report, "result-shape"), 3);
    assert.strictEqual(findingCount(report), 12, "total finding count");
  });
});

test("a legacy CONTEXT.md status is tolerated and produces no finding", () => {
  const { report } = runCheck(LEGACY_CONTEXT_ARGS);
  assert.deepStrictEqual(
    report.findings.map((entry) => `${entry.check} ${entry.path}`),
    [],
    "a CONTEXT.md carrying a legacy **Status:** line raises nothing",
  );
  assert.strictEqual(report.scanned, 1, "the legacy-context root holds the one fixture folder");
});

test("an unreadable task file reaches the contract, not only stderr", (t: TestContext) => {
  if (isReadable(UNREADABLE_FILE)) {
    t.skip("the unreadable-file case needs a user that chmod 000 actually stops");
    return;
  }
  const { report } = runCheck([UNREADABLE_STORE]);
  assert.strictEqual(report.unreadable, 1, "a task file that cannot be read is counted");

  assert.deepStrictEqual(
    report.unreadablePaths,
    [UNREADABLE_FILE],
    "unreadablePaths names the file by absolute path",
  );
  assert.strictEqual(
    findingCount(report, "unknown-status"),
    0,
    "an unreadable status file is not classified as an unknown lifecycle value",
  );
});

test("an unlistable directory reaches the contract exactly once", (t: TestContext) => {
  if (isReadable(LOCKED_TASK_DIR)) {
    t.skip("the unreadable-directory case needs a user that chmod 000 actually stops");
    return;
  }
  const { report } = runCheck([LOCKED_TREE]);
  assert.strictEqual(
    report.unreadable,
    1,
    "a directory that cannot be listed is counted once, not once per walk pass — the sibling task " +
      "cites into it, so the citation pass lists it a second time and must not record it again",
  );
  assert.deepStrictEqual(
    report.unreadablePaths,
    [LOCKED_TASK_DIR],
    "unreadablePaths names the directory by absolute path, once",
  );
});

test("a citation into an unlistable directory is concealed rather than reported dead", (t: TestContext) => {
  if (isReadable(LOCKED_TASK_DIR)) {
    t.skip("the unreadable-directory case needs a user that chmod 000 actually stops");
    return;
  }
  const { report } = runCheck([LOCKED_TREE]);
  assert.deepStrictEqual(
    report.findings.filter((entry) => entry.check === "dead-citation").map((entry) => entry.detail),
    [],
    "a target the walk cannot see is concealment rather than absence, and a run's findings are " +
      "never read as its coverage — the unreadablePaths entry is what reports the gap",
  );
  assert.deepStrictEqual(
    report.unreadablePaths,
    [LOCKED_TASK_DIR],
    "a citation climbing outside every walked root reaches an unlistable directory the store does " +
      "not own, so it conceals the target without claiming a coverage gap this run never had",
  );
});

test("a root that exists but is not a directory reaches the contract, not only stderr", () => {
  const { report } = runCheck([NOT_A_DIR]);
  assert.strictEqual(report.scanned, 0, "a root that is not a directory walks nothing");
  assert.strictEqual(report.unreadable, 1, "a root that is not a directory is counted as uncovered");
  assert.deepStrictEqual(
    report.unreadablePaths,
    [NOT_A_DIR],
    "unreadablePaths names the root that could not be walked",
  );
});

test("--stale-days reports a task whose age equals the threshold", () => {
  const { report } = runCheck(["--stale-days", "62", STORE]);
  assert.strictEqual(findingCount(report, "stale"), 2, "stale count at the age boundary");
});

test("--stale-days raises the threshold without affecting the archive check", () => {
  const { report } = runCheck(["--stale-days=90", STORE]);
  assert.strictEqual(findingCount(report, "stale"), 0, "stale count above the age boundary");
  assert.strictEqual(
    findingCount(report, "done-unarchived"),
    2,
    "done-unarchived count is independent of --stale-days",
  );
});

test("a directory's name no longer decides whether the task inside it exists", () => {
  const { report } = runCheck([NAMED_SCRIPTS]);
  assert.strictEqual(report.scanned, 1, "a task folder named scripts is scanned like any other");
});

test("the canonical root is found from a project root, while every other dotted name stays pruned", () => {
  const { report } = runCheck([PROJECT_ROOT]);
  assert.strictEqual(report.scanned, 1, "a project root reaches the tasks under its .agents/tasks");
});

test("findings from same-basename roots remain unambiguous through the root field", () => {
  const { report } = runCheck([STORE, SECOND_ROOT]);
  assert.strictEqual(report.scanned, 14, "scanned count across two roots");
  assert.strictEqual(
    findingCount(report, "done-unarchived"),
    3,
    "done-unarchived count across two roots",
  );
  assert.strictEqual(
    findingDetail(report, "done-unarchived", "store/done-unarchived"),
    "done, outside Archive/",
    "done-unarchived detail from the second root",
  );
  assert.deepStrictEqual(
    findingRoots(report, "done-unarchived", "store/done-unarchived"),
    [STORE, SECOND_ROOT],
    "same-basename findings retain their resolved task roots",
  );
});

describe("the anchor fixtures, scanned once", () => {
  let anchorsRun: CheckRun;
  before(() => {
    anchorsRun = runCheck(ANCHORS_ARGS);
  });

  test("a checked step whose anchor is missing from the result file is reported, a resolving one is not", () => {
    const { report, stderr } = anchorsRun;
    assert.strictEqual(stderr, "", "the anchor fixtures must produce no warnings");
    assert.strictEqual(report.scanned, 13, "scanned count for the anchor fixtures");
    assert.strictEqual(findingCount(report, "dead-anchor"), 9, "dead-anchor finding count");
    assert.deepStrictEqual(
      findingDetails(report, "dead-anchor", "anchors/dead-anchor"),
      [
        "Step 2: anchor not found: #step-2--never-written in ./result.md",
        "Step 2a: anchor not found: #step-2a--never-written in ./result.md",
      ],
      "dead-anchor details for unresolvable anchors, the inserted step labelled by its own number",
    );
  });

  test("a checked step with no result link is reported; a checkpoint checkbox is not a step", () => {
    const { report } = anchorsRun;
    assert.strictEqual(
      findingDetail(report, "dead-anchor", "anchors/missing-link"),
      "Step 1: checked step missing result link",
      "dead-anchor detail for a step with no result link",
    );
  });

  test("checked steps require their own level-2 record at the allocated anchor", () => {
    assert.deepStrictEqual(findingDetails(anchorsRun.report, "dead-anchor", "anchors/step-records"), [
      "Step 1: anchor does not target this step's result record: #current-state in ./result.md",
      "Step 2: anchor does not target this step's result record: #step-2a--verify in ./result.md",
      "Step 3: anchor does not target this step's result record: #step-3--retry in ./result.md",
    ]);
  });

  test("a checked step linking a file the folder does not hold is reported", () => {
    const { report } = anchorsRun;
    assert.strictEqual(
      findingDetail(report, "dead-anchor", "anchors/missing-target"),
      "Step 1: link target missing: ./gone.result.md#step-1--vanished",
      "dead-anchor detail for a link whose file is gone",
    );
  });

  test("checked-step evidence must name both the result file and a concrete result heading", () => {
    const { report } = anchorsRun;
    assert.strictEqual(
      findingDetail(report, "dead-anchor", "anchors/anchorless-result"),
      "Step 1: result link missing anchor: ./result.md",
      "dead-anchor detail for an anchorless result link",
    );
    assert.strictEqual(
      findingDetail(report, "dead-anchor", "anchors/plan-local-result"),
      "Step 1: result link missing file target: #step-1--plan-local-evidence",
      "dead-anchor detail for a plan-local result link",
    );
  });

  test("a duplicate and malformed G-IDs are reported across bullet markers; a valid ID and an (external) token are not", () => {
    const { report } = anchorsRun;
    assert.strictEqual(findingCount(report, "goal-id"), 3, "goal-id finding count");
    assert.deepStrictEqual(
      findingDetails(report, "goal-id", "anchors/bad-goal-ids"),
      [
        "duplicate goal ID G1 in goals.md",
        "malformed goal ID in goals.md: - Goal three — no ID assigned",
        "malformed goal ID in goals.md: * Goal four — an asterisk bullet, no ID",
      ],
      "goal-id details for the malformed and duplicate IDs",
    );
  });

  test("a live result with no ## Current state block is reported", () => {
    const { report } = anchorsRun;
    assert.strictEqual(findingCount(report, "no-current-state"), 3, "no-current-state finding count");
    assert.strictEqual(
      findingDetail(report, "no-current-state", "anchors/no-current-state"),
      'blocked result.md has no "## Current state" block',
      "no-current-state detail for a blocked result",
    );
  });

  test("a ## Current state heading inside a code fence does not satisfy the liveness check", () => {
    const { report } = anchorsRun;
    assert.strictEqual(
      findingDetail(report, "no-current-state", "anchors/fenced-current-state"),
      'executing result.md has no "## Current state" block',
      "no-current-state detail for a result whose only block sits in a fence",
    );
  });

  test("a three-backtick example inside a four-backtick fence does not toggle scanning back on", () => {
    const { report } = anchorsRun;
    assert.strictEqual(
      findingDetail(report, "no-current-state", "anchors/nested-fence"),
      'executing result.md has no "## Current state" block',
      "no-current-state detail for a result whose only block sits in a nested fence",
    );
  });

  test("a fenced status example is illustrative markdown, not a lifecycle state", () => {
    const { report } = anchorsRun;
    assert.strictEqual(
      findingDetail(report, "done-unarchived", "anchors/fenced-status"),
      "",
      "a **Status:** line inside a fence must not be read as the plan's own",
    );
  });

  test("archived folders are exempt from the content checks", () => {
    const { report } = anchorsRun;
    assert.deepStrictEqual(
      findingDetails(report, "dead-anchor", "anchors/Archive/archived-violations"),
      [],
      "an archived checked step with no result link must stay silent",
    );
    assert.deepStrictEqual(
      findingDetails(report, "goal-id", "anchors/Archive/archived-violations"),
      [],
      "an archived duplicate G-ID must stay silent",
    );
    assert.strictEqual(
      findingDetail(report, "no-current-state", "anchors/Archive/archived-violations"),
      "",
      "an archived live result without ## Current state must stay silent",
    );
    assert.strictEqual(
      findingCount(report, "legacy-result-status"),
      0,
      "the archived fixtures' legacy result statuses stay silent like every other archived shape",
    );
  });

  test("result shape findings add to the anchor fixtures without requiring Current state", () => {
    const { report } = anchorsRun;
    assert.deepStrictEqual(
      report.findings
        .filter((entry) => entry.check === "result-shape")
        .map((entry) => `${entry.path} — ${entry.detail}`),
      [
        "anchors/Archive/archived-violations — missing-result-section Acceptance in result.md:0",
        "anchors/Archive/legacy-done — overfull-result-record Step 1 — Finished step in result.md:5",
        "anchors/Archive/legacy-done — missing-result-section Acceptance in result.md:0",
        "anchors/no-current-state — missing-result-section Blocked in result.md:0",
        "anchors/step-records — overfull-result-record Step 2a — Verify in result.md:3",
      ],
      "the archived legacy step contains extra prose and the other overfull step contains nested headings",
    );
    assert.strictEqual(findingCount(report), 22, "total finding count for the anchor fixtures");
  });

  test("a dead link is reported under dead-citation wherever it sits, a dead step link twice over", () => {
    const { report } = anchorsRun;
    assert.deepStrictEqual(
      report.findings
        .filter((entry) => entry.check === "dead-citation")
        .map((entry) => `${entry.path} — ${entry.detail}`),
      [
        "anchors/bad-goal-ids — goals.md: link target ./plan.md resolves to nothing",
        "anchors/missing-target — plan.md: link target ./gone.result.md#step-1--vanished resolves to nothing",
      ],
      "a checked step's own dead link is checked like any other, while the backticked ([result](…)) " +
        "example on the good-anchor step raises nothing",
    );
    assert.strictEqual(
      findingDetail(report, "dead-anchor", "anchors/missing-target"),
      "Step 1: link target missing: ./gone.result.md#step-1--vanished",
      "a checked step's dead link is both a dead anchor and a dead citation",
    );
  });
});

test("result shape findings reach live, backlogged, and archived tasks apart from goal IDs", () => {
  const root = join(TEST_ROOT, "result-shape-store");
  const cases = [
    ["live", "executing", "## Reconciliation — 2026-01-01\n", "unknown-result-section Reconciliation — 2026-01-01 in result.md:1"],
    ["Backlog/parked", "to-do", "## Acceptance\n\n## Acceptance\n", "duplicate-result-record Acceptance in result.md:3"],
    ["Archive/finished", "done", "## Current state\n", "missing-result-section Acceptance in result.md:0"],
    ["waiting", "executing", "## Blocked\n", "stale-result-wait Blocked in result.md:1"],
    ["Archive/accepted", "done", "## Acceptance\n", undefined],
  ] as const;
  for (const [name, status, result] of cases) {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — delivered\n");
    writeFileSync(join(dir, "plan.md"), `**Status:** ${status}\n`);
    writeFileSync(join(dir, "result.md"), result);
  }
  const { report } = runCheck([root]);
  for (const [name, , , detail] of cases) {
    const path = `result-shape-store/${name}`;
    assert.deepStrictEqual(findingDetails(report, "result-shape", path), detail === undefined ? [] : [detail]);
    assert.deepStrictEqual(findingDetails(report, "goal-id", path), []);
  }
});

test("uppercase step suffixes resolve anchors and name their section in a result-shape finding", () => {
  const root = join(TEST_ROOT, "suffixes");
  const dir = join(root, "task");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "plan.md"), "### Step 3a — Verify\n- [x] **What:** verify ([result](./result.md#step-3a--verify))\n");
  writeFileSync(join(dir, "result.md"), `## Step 3A — Verify\n${"x".repeat(1100)}\n`);
  const { report } = runCheck([root]);
  assert.deepStrictEqual(findingDetails(report, "dead-anchor", "suffixes/task"), []);
  assert.deepStrictEqual(findingDetails(report, "result-shape", "suffixes/task"), [
    "overfull-result-record Step 3A — Verify in result.md:1",
  ]);
});

test("goal references in task Markdown share the structural validator and archived tasks stay exempt", () => {
  const root = join(TEST_ROOT, "goal-reference-store");
  const live = join(root, "live");
  const archived = join(root, "Archive", "old");
  mkdirSync(live, { recursive: true });
  mkdirSync(archived, { recursive: true });
  for (const dir of [live, archived]) {
    writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — delivered\n");
    writeFileSync(join(dir, "plan.md"), "**Status:** to-do\n## Scope\n- delivered: G1\n");
    writeFileSync(join(dir, "CONTEXT.md"), "G9 is a stale reference.\n");
  }
  const { report } = runCheck([root]);
  assert.deepStrictEqual(findingDetails(report, "goal-id", "goal-reference-store/live"), [
    "unknown-goal-reference G9 in CONTEXT.md:1",
  ]);
  assert.deepStrictEqual(findingDetails(report, "goal-id", "goal-reference-store/Archive/old"), []);
});

test("goal-id validates citation fields in canonical and legacy plan filenames without duplicate diagnostics", () => {
  const root = join(TEST_ROOT, "goal-reference-plan-filenames");
  for (const planFile of ["plan.md", "task.plan.md"]) {
    const dir = join(root, planFile);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — delivered\n\n## Retired\n- G2 — previous outcome\n");
    writeFileSync(join(dir, planFile), "**Status:** to-do\n## Scope\n- delivered: G1, `G9`\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G1, `G8`, G7, G2\n");
  }
  const { report } = runCheck([root]);
  for (const planFile of ["plan.md", "task.plan.md"]) {
    assert.deepStrictEqual(findingDetails(report, "goal-id", `goal-reference-plan-filenames/${planFile}`).sort(), [
      `retired-goal-reference G2 in ${planFile}:7`,
      `unknown-goal-reference G7 in ${planFile}:7`,
      `unknown-goal-reference G8 in ${planFile}:7`,
      `unknown-goal-reference G9 in ${planFile}:3`,
    ], planFile);
  }
});

test("goal-id reads the same task Markdown and scan gaps as task-state", () => {
  const root = join(TEST_ROOT, "goal-reference-walk");
  const live = join(root, "live");
  mkdirSync(join(live, "notes"), { recursive: true });
  mkdirSync(join(live, "child"), { recursive: true });
  writeFileSync(join(live, "goals.md"), "## Goals\n- G1 — delivered\n");
  writeFileSync(join(live, "plan.md"), "**Status:** to-do\n## Scope\n- delivered: G1\n");
  writeFileSync(join(live, "notes", "extra.md"), "G9 is a stale reference.\n");
  writeFileSync(join(live, "child", "goals.md"), "## Goals\n- G7 — another task's outcome\n");
  writeFileSync(join(TEST_ROOT, "goal-walk-outside.md"), "G8 lives outside.\n");
  symlinkSync(join(TEST_ROOT, "goal-walk-outside.md"), join(live, "linked.md"));
  const { report } = runCheck([root]);
  assert.deepStrictEqual(findingDetails(report, "goal-id", "goal-reference-walk/live").sort(), [
    "incomplete-reference-scan in linked.md",
    "unknown-goal-reference G9 in notes/extra.md:1",
  ]);
});

test("goal-id reports a goals file it cannot read as an incomplete scan", () => {
  const root = join(TEST_ROOT, "goal-reference-linked-goals");
  const live = join(root, "live");
  mkdirSync(live, { recursive: true });
  writeFileSync(join(live, "plan.md"), "**Status:** to-do\n## Scope\n- delivered: G1\n");
  writeFileSync(join(TEST_ROOT, "goal-linked-goals.md"), "## Goals\n- G1 — delivered\n");
  symlinkSync(join(TEST_ROOT, "goal-linked-goals.md"), join(live, "goals.md"));
  const { report } = runCheck([root]);
  assert.deepStrictEqual(findingDetails(report, "goal-id", "goal-reference-linked-goals/live"), [
    "incomplete-reference-scan in goals.md",
  ]);
});

test("goal-id counts a nested Markdown read failure as unreadable", (t: TestContext) => {
  const root = join(TEST_ROOT, "goal-reference-locked");
  const live = join(root, "live");
  mkdirSync(join(live, "notes"), { recursive: true });
  writeFileSync(join(live, "goals.md"), "## Goals\n- G1 — delivered\n");
  writeFileSync(join(live, "plan.md"), "**Status:** to-do\n## Scope\n- delivered: G1\n");
  const locked = join(live, "notes", "locked.md");
  writeFileSync(locked, "G1\n");
  chmodSync(locked, 0o000);
  t.after(() => chmodSync(locked, 0o644));
  if (isReadable(locked)) {
    t.skip("the unreadable-file case needs a user that chmod 000 actually stops");
    return;
  }
  const { report } = runCheck([root]);
  assert.deepStrictEqual(findingDetails(report, "goal-id", "goal-reference-locked/live"), [
    "incomplete-reference-scan in notes/locked.md",
  ]);
  assert.strictEqual(report.unreadable, 1);
  assert.deepStrictEqual(report.unreadablePaths, [locked]);
});

test("a checked step needs a result link outside its inline examples", () => {
  const root = join(TEST_ROOT, "literal-anchors");
  const dir = join(root, "task");
  mkdirSync(dir, { recursive: true });
  const example = "``one ` ([result](./result.md#step-1--one))``";
  writeFileSync(join(dir, "plan.md"), "**Status:** executing\n### Step 1 — One\n- [x] **What:** " + example +
    "\n### Step 2 — Two\n- [x] **What:** two ([result](./result.md#step-2--two)) " + example + "\n");
  writeFileSync(join(dir, "result.md"), "## Step 1 — One\nOne.\n## Step 2 — Two\nTwo.\n");
  assert.deepStrictEqual(findingDetails(runCheck([root]).report, "dead-anchor", "literal-anchors/task"), [
    "Step 1: checked step missing result link",
  ]);
});

test("a CRLF plan resolves its checked-step anchors, so a fenced-only heading is a dead anchor", () => {
  const root = join(TEST_ROOT, "crlf-anchors");
  const live = join(root, "live");
  mkdirSync(live, { recursive: true });
  writeFileSync(join(live, "goals.md"), "## Goals\r\n- G1 — delivered\r\n");
  writeFileSync(join(live, "plan.md"), "**Status:** executing\r\n## Scope\r\n- delivered: G1\r\n## Steps\r\n### Step 1 — Work\r\n- [x] **What:** work ([result](./result.md#step-1--work))\r\n- **Goal:** G1\r\n");
  writeFileSync(join(live, "result.md"), "## Current state\r\nPending.\r\n\r\n---\r\n\r\n```\r\n### Step 1 — Work\r\n```\r\n");
  const { report } = runCheck([root]);
  assert.deepStrictEqual(findingDetails(report, "dead-anchor", "crlf-anchors/live"), [
    "Step 1: anchor not found: #step-1--work in ./result.md",
  ]);
  assert.deepStrictEqual(findingDetails(report, "no-current-state", "crlf-anchors/live"), []);
});

test("health-check agrees on terminal status and checked duplicate anchors after comment-contained fences", () => {
  const root = join(TEST_ROOT, "comment-fence-readers");
  for (const marker of ["```", "~~~"]) for (const eol of ["\n", "\r\n"]) {
    const dir = join(root, `${marker[0]}-${eol.length}`);
    mkdirSync(dir, { recursive: true });
    const comment = `<!-- illustrative\n${marker}\n**Status:** blocked\n## Step 1 — Work\n-->\n`;
    writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — done\n");
    writeFileSync(join(dir, "plan.md"), (comment + "**Status:** done\n## Scope\n- delivered: G1\n## Steps\n### Step 1 — Work\n- [x] **What:** done ([result](./result.md#step-1--work-1))\n- **Goal:** G1\n").replaceAll("\n", eol));
    writeFileSync(join(dir, "result.md"), ("## Current state\nDone.\n## Step 1 — Work\n**Commit:** `abc1234`\n" + comment + "## Step 1 — Work\n**Commit:** `def5678`\n").replaceAll("\n", eol));
  }
  const { report } = runCheck([root]);
  assert.strictEqual(report.scanned, 4);
  assert.strictEqual(findingCount(report, "done-unarchived"), 4);
  assert.strictEqual(findingCount(report, "result-shape"), 12, "per folder: the comment inside the first Step 1 section, the repeated key, and the missing Acceptance");
  assert.deepStrictEqual(report.findings.filter((finding) => !["done-unarchived", "result-shape"].includes(finding.check)), []);
});

test("health-check keeps fences and later anchors live after an unpaired comment opener", () => {
  const dir = join(TEST_ROOT, "unpaired-opener", "task");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — done\n");
  writeFileSync(join(dir, "CONTEXT.md"), "A bare <!-- marker.\n\n~~~md\n[example](./missing.md)\n~~~\n");
  writeFileSync(join(dir, "plan.md"), "**Status:** executing\n## Scope\n- delivered: G1\n## Steps\n### Step 1 — Work\n- [x] **What:** work ([result](./result.md#step-1--work))\n- **Goal:** G1\n### Step 2 — More\n- [x] **What:** more ([result](./result.md#step-2--more))\n- **Goal:** G1\n");
  writeFileSync(join(dir, "result.md"), "## Current state\nWorking.\n## Step 1 — Work\nFixed the <!-- parser.\n## Step 2 — More\nDone.\n");
  const { report } = runCheck([join(TEST_ROOT, "unpaired-opener")]);
  assert.deepStrictEqual(report.findings.filter((finding) => ["dead-anchor", "dead-citation"].includes(finding.check)), []);
});

test("a comment-only legacy result status raises no finding", () => {
  const dir = join(TEST_ROOT, "comment-only-legacy", "task");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "plan.md"), EXECUTING_PLAN);
  writeFileSync(join(dir, "result.md"), "**Status:** <!-- shipped -->\n\n## Current state\nWorking.\n");
  const { report } = runCheck([join(TEST_ROOT, "comment-only-legacy")]);
  assert.strictEqual(findingCount(report, "legacy-result-status"), 0);
});

describe("the citation fixtures, scanned once", () => {
  let citationsRun: CheckRun;
  before(() => {
    citationsRun = runCheck(CITATIONS_ARGS);
  });

  test("the citation fixtures scan without warnings and leave nothing unread", () => {
    const { report, stderr } = citationsRun;
    assert.strictEqual(stderr, "", "the citation fixtures must produce no warnings");
    assert.strictEqual(report.unreadable, 0, "the citation fixtures are all readable");
  });

  test("a link to a local path the store does not hold is reported once, with the target as written", () => {
    const { report } = citationsRun;
    assert.deepStrictEqual(
      findingDetails(report, "dead-citation", "citations/dead-link"),
      ["CONTEXT.md: link target ../gone/adr.md resolves to nothing"],
      "dead-citation detail names the citing file and the unresolvable target",
    );
  });

  test("a resolving link, an anchor, a mailto, and an http URL are not local citations to check", () => {
    const { report } = citationsRun;
    assert.deepStrictEqual(
      report.findings.filter((entry) => entry.path === "citations/live-links"),
      [],
      "a ./ link that resolves, a bare #anchor, a mailto:, and an https:// target must all stay silent",
    );
  });

  test("a citation differing from the file on disk by case alone is dead, whatever the filesystem folds", () => {
    const { report } = citationsRun;
    assert.deepStrictEqual(
      findingDetails(report, "dead-citation", "citations/case-only"),
      ["CONTEXT.md: link target ./Plan.md resolves to nothing"],
      "resolution compares the directory listing, so ./Plan.md misses a plan.md on a case-insensitive volume",
    );
  });

  test("a cross-folder relative link is reported by form, its conformant replacement named", () => {
    const { report } = citationsRun;
    assert.deepStrictEqual(
      report.findings
        .filter((entry) => entry.check === "citation-form")
        .map((entry) => `${entry.path} — ${entry.detail}`),
      [
        "citations/cross-archived — CONTEXT.md: cross-folder link ../Archive/archived-sibling/adr.md — " +
          "cite task `archived-sibling` by its bare slug (adr.md)",
        "citations/cross-folder — CONTEXT.md: cross-folder link ../sibling-task/adr.md — " +
          "cite task `sibling-task` by its bare slug (adr.md)",
        "citations/cross-folder — CONTEXT.md: cross-folder link ../Area/nested-task/adr.md — " +
          "cite the folder path Area/nested-task/adr.md",
        "citations/cross-folder — CONTEXT.md: cross-folder link ../cross-folder/adr.md — cite ./adr.md inside this folder",
        "citations/cross-folder — CONTEXT.md: cross-folder link ../../outside-the-root.md — " +
          "the target lies outside the store root",
        "citations/cross-folder — CONTEXT.md: cross-folder link ../cross-folder — cite this folder as ./",
        "citations/cross-folder — CONTEXT.md: cross-folder link ../ — the target is the store root itself",
        "citations/cross-root — CONTEXT.md: cross-folder link ../../citations-second/target-task/adr.md — " +
          "the target lies outside the store root",
        "citations/cross-root — CONTEXT.md: cross-folder link ../../citations-second/Area/deep-task/adr.md — " +
          "the target lies outside the store root",
        "citations/cross-root — CONTEXT.md: cross-folder link ../../citations-second/Fruit/DECISIONS.md — " +
          "the target lies outside the store root",
        "citations/dead-link — CONTEXT.md: cross-folder link ../gone/adr.md — cite the folder path gone/adr.md",
        "citations/root-absolute — CONTEXT.md: store-level doc link /Area/DECISIONS.md — " +
          "cite Area/DECISIONS.md as plain text",
        "citations/root-absolute — CONTEXT.md: root-absolute link /Area/gone.md — " +
          "cite the folder path Area/gone.md",
        "citations/root-absolute — CONTEXT.md: store-level doc link Area/DECISIONS.md — " +
          "cite Area/DECISIONS.md as plain text",
        "citations/store-level — ticket.md: cross-folder link ../Area/DECISIONS.md — cite Area/DECISIONS.md as plain text",
        "citations/store-level — ticket.md: cross-folder link ../Stale/Area/DECISIONS.md — " +
          "cite Stale/Area/DECISIONS.md as plain text",
      ],
      "a walked task is named by its bare slug, an archived one included, and a target in no task folder by its path",
    );
  });

  test("the replacement named is one that resolves — never a slug for a group-nested or self-cited target", () => {
    const { report } = citationsRun;
    const forms = report.findings
      .filter((entry) => entry.check === "citation-form")
      .map((entry) => entry.detail)
      .join("\n");
    assert.ok(
      forms.includes("../Area/nested-task/adr.md — cite the folder path Area/nested-task/adr.md"),
      "a bare slug reads the canonical root one level deep, so a group under it takes the path form",
    );
    assert.ok(
      forms.includes("../cross-folder/adr.md — cite ./adr.md inside this folder"),
      "a folder citing itself the long way round owes a ./ link, not its own slug",
    );
    assert.ok(
      !forms.includes("cite the folder path ../"),
      "a path from the root never begins with .., so a target above the root is named as outside it",
    );
    assert.ok(
      forms.includes("../cross-folder — cite this folder as ./"),
      "a link naming the citing folder itself owes a ./ link, and no branch names an empty path",
    );
    assert.ok(
      forms.includes("../ — the target is the store root itself"),
      "a link landing on the walked root names it rather than falling through to an empty path",
    );
  });

  test("a cross-folder link whose target is gone is reported both by form and as a dead citation", () => {
    const { report } = citationsRun;
    assert.deepStrictEqual(
      report.findings
        .filter((entry) => entry.path === "citations/dead-link")
        .map((entry) => entry.check)
        .sort(),
      ["citation-form", "dead-citation"],
      "the form is wrong whatever the target resolves to, and this target resolves to nothing",
    );
  });

  test("a plain-text store-level path that resolves from no walked root is reported as written", () => {
    const { report } = citationsRun;
    assert.deepStrictEqual(
      findingDetails(report, "dead-citation", "citations/store-level"),
      [
        "ticket.md: store-level citation Stale/Area/DECISIONS.md resolves to nothing from the root",
        "ticket.md: store-level citation Legacy/Area/DECISIONS.md resolves to nothing from the root",
        "ticket.md: link target ../Stale/Area/DECISIONS.md resolves to nothing",
      ],
      "the run is the path token alone, so a bulleted line reports the target rather than the whole bullet",
    );
  });

  test("a link whose text repeats its own path is one citation, not a link and a plain-text one", () => {
    const { report } = citationsRun;
    assert.strictEqual(
      findingDetails(report, "dead-citation", "citations/store-level").filter((detail) =>
        detail.includes("Stale/Area/DECISIONS.md"),
      ).length,
      2,
      "the link arm owns its target and the text repeating it, leaving only the unlinked citation above",
    );
  });

  test("prose carrying an unrelated slash, and a placeholder broken by one, are not store-level citations", () => {
    const { report } = citationsRun;
    const details = findingDetails(report, "dead-citation", "citations/store-level").join("\n");
    assert.ok(
      !details.includes("eng/platform"),
      "a slash earlier in the sentence is not a path ahead of the filename, so the run stops at the token",
    );
    assert.ok(
      !details.includes("CONTEXT section"),
      "the leading-slash guard tests the token that gets reported, so a broken placeholder raises nothing",
    );
    assert.ok(
      !details.includes("~/.claude"),
      "a ~ path names a home rather than a store root, so it is an illustration the guard drops too",
    );
  });

  test("a quoted repo path, a pathless filename, a relative token, and a link target are not this arm's", () => {
    const { report } = citationsRun;
    assert.deepStrictEqual(
      report.findings
        .filter((entry) => entry.path === "citations/store-level")
        .map((entry) => entry.check),
      ["dead-citation", "citation-form", "dead-citation", "citation-form", "dead-citation"],
      "only the unresolvable root-relative paths are dead citations, and the links are the link arm's alone",
    );
    assert.strictEqual(findingCount(report), 34, "total finding count for the citation fixtures");
  });

  test("a store-level path carrying a space in a group name resolves rather than reporting dead", () => {
    const { report } = citationsRun;
    const details = findingDetails(report, "dead-citation", "citations/store-level").join("\n");
    assert.ok(
      !details.includes("Plums"),
      "the run widens across a space whenever the wider candidate resolves, so the live " +
        `spaced path is read whole and resolves: ${details}`,
    );
    assert.ok(
      !details.includes("Cherries"),
      "a group name carrying two spaces widens as far as it resolves, rather than stopping at the " +
        `first word whose predecessor carries no slash: ${details}`,
    );
  });

  test("a link target starting at the root is resolved from the root, not from the task folder", () => {
    const { report } = citationsRun;
    assert.deepStrictEqual(
      findingDetails(report, "dead-citation", "citations/root-absolute"),
      [
        "CONTEXT.md: link target /Area/gone.md resolves to nothing",
        "CONTEXT.md: link target Area/DECISIONS.md resolves to nothing",
      ],
      "a leading slash names the store root, so the live decision log resolves and only the absent " +
        "one is dead; the same path without the slash resolves from the folder, where it is not there",
    );
  });

  test("a store-level doc cited as a link is reported by form, whatever the link resolves to", () => {
    const { report } = citationsRun;
    assert.deepStrictEqual(
      findingDetails(report, "citation-form", "citations/root-absolute"),
      [
        "CONTEXT.md: store-level doc link /Area/DECISIONS.md — cite Area/DECISIONS.md as plain text",
        "CONTEXT.md: root-absolute link /Area/gone.md — cite the folder path Area/gone.md",
        "CONTEXT.md: store-level doc link Area/DECISIONS.md — cite Area/DECISIONS.md as plain text",
      ],
      "one-home.md gives a store-level doc no link form at all, so the root-absolute and " +
        "root-relative spellings are both reported however they resolve; a root-absolute target " +
        "that names no store-level doc is reported by form too, since a renderer resolves it from " +
        "the repository root and finds nothing there whatever this walk resolves it to",
    );
  });

  test("a link inside a blockquote or an HTML comment is not the citing folder's own citation", () => {
    const { report } = citationsRun;
    assert.deepStrictEqual(
      findingDetails(report, "dead-citation", "citations/quoted"),
      [
        "CONTEXT.md: link target ./gone-after-heading.md resolves to nothing",
        "CONTEXT.md: link target ./gone-after-list.md resolves to nothing",
        "CONTEXT.md: store-level citation Gone/DECISIONS.md resolves to nothing from the root",
        "CONTEXT.md: link target ./gone-after-break.md resolves to nothing",
        "CONTEXT.md: link target ./gone-after-marker.md resolves to nothing",
        "CONTEXT.md: link target ./gone-after-unclosed.md resolves to nothing",
      ],
      "a quoted line carries another file's markdown and a commented one a retired citation, so " +
        "neither resolves against the quoting folder and neither is read; a heading, a list item, " +
        "and a thematic break each open a block the quote cannot lazily continue into, so both arms " +
        "read that line and everything under it rather than running on to the next blank line; a " +
        "backticked <!-- is an illustration rather than an opener, so it cannot pair with the real " +
        "comment below it and swallow the citations between them, and an unclosed one opens no span",
    );
  });

  test("an angle-bracketed target carries its spaces, the one shape that form exists for", () => {
    const { report } = citationsRun;
    assert.deepStrictEqual(
      findingDetails(report, "dead-citation", "citations/angle-target"),
      ["CONTEXT.md: link target ./no notes.md resolves to nothing"],
      "the target runs to the closing bracket, so a spaced name resolves and a missing one reports in " +
        "full, while padding inside the brackets is trimmed rather than resolved as a ' .' segment",
    );
  });

  test("an archived folder's own citations are still followed, unlike every other content check", () => {
    const { report } = citationsRun;
    assert.deepStrictEqual(
      findingDetails(report, "dead-citation", "citations/Archive/archived-sibling"),
      ["adr.md: link target ./gone-in-archive.md resolves to nothing"],
      "the two citation checks run inside Archive/, where a slug fallback keeps the folder citable",
    );
  });

  test("a link inside an inline code span is literal text, not a citation the check follows", () => {
    const { report } = citationsRun;
    assert.deepStrictEqual(
      report.findings
        .filter((entry) => entry.path === "citations/code-span")
        .map((entry) => `${entry.check} ${entry.detail}`),
      [
        "dead-citation CONTEXT.md: link target ./gone-outside.md resolves to nothing",
        "dead-citation CONTEXT.md: link target ./gone-after-tick.md resolves to nothing",
      ],
      "a shell regex and a single- and double-backtick span raise nothing, while a link beside a span " +
        "and one after an unclosed backtick are both followed; both arms read the blanked line, so a " +
        "backticked path is an illustration to neither of them",
    );
  });
});

test("a plain-text path whose spaces widen it to an absolute, home, or file-relative start is skipped, not reported dead", () => {
  const root = join(TEST_ROOT, "widened-off-root", "My Store");
  const group = join(root, "Spaced Group");
  const task = join(group, "t1");
  mkdirSync(task, { recursive: true });
  writeFileSync(join(group, "GROUP_CONTEXT.md"), "# Group\n");
  writeFileSync(join(task, "plan.md"), EXECUTING_PLAN);
  writeFileSync(
    join(task, "CONTEXT.md"),
    "# Context\n\n" +
      `- GQ1: see ${group}/GROUP_CONTEXT.md\n` +
      "- The home copy is ~/My Notes/Spaced Group/GROUP_CONTEXT.md\n" +
      "- From this folder it is ../../Spaced Group/GROUP_CONTEXT.md\n" +
      "- A local copy is ./Old Notes/GROUP_CONTEXT.md\n" +
      "- The old home was Old Fruit/GROUP_CONTEXT.md\n",
  );
  const { report } = runCheck([root]);
  assert.deepStrictEqual(
    findingDetails(report, "dead-citation", "My Store/Spaced Group/t1"),
    ["CONTEXT.md: store-level citation Fruit/GROUP_CONTEXT.md resolves to nothing from the root"],
    "a space inside an absolute, ~, ./, or ../ path widens into a candidate the root cannot hold, so " +
      "the citation is skipped as its narrow token would be, while a root-relative path still reports",
  );
});

test("an unrelated earlier word with an absolute, home, or file-relative start also skips a dead root-relative citation on its line", () => {
  const root = join(TEST_ROOT, "widened-unrelated-word", "Store");
  const task = join(root, "t1");
  mkdirSync(task, { recursive: true });
  writeFileSync(join(task, "plan.md"), EXECUTING_PLAN);
  writeFileSync(
    join(task, "CONTEXT.md"),
    "# Context\n\n" +
      "- Copied ~/Downloads/spec.pdf into Old Fruit/GROUP_CONTEXT.md\n" +
      "- Took ~2 days to fill Old Fruit/GROUP_CONTEXT.md\n" +
      "- Moved /tmp/spec.pdf into Old Fruit/GROUP_CONTEXT.md\n" +
      "- Ran ./sync.sh against Old Fruit/GROUP_CONTEXT.md\n" +
      "- Linked ../notes.md from Old Fruit/GROUP_CONTEXT.md\n" +
      "- The old home was Gone Area/DECISIONS.md\n",
  );
  const { report } = runCheck([root]);
  assert.deepStrictEqual(
    findingDetails(report, "dead-citation", "Store/t1"),
    ["CONTEXT.md: store-level citation Area/DECISIONS.md resolves to nothing from the root"],
    "widening reaches every earlier word made of path characters, so a /, ~, ./, or ../ word that is " +
      "not part of the citation still skips the dead Fruit/GROUP_CONTEXT.md, while a dead root-relative " +
      "citation with no such word before it on its line still reports",
  );
});

test("a slug citation across two walked roots is named from the root that holds the target", () => {
  const { report } = runCheck(CROSS_ROOT_ARGS);
  assert.deepStrictEqual(
    findingDetails(report, "citation-form", "citations/cross-root"),
    [
      "CONTEXT.md: cross-folder link ../../citations-second/target-task/adr.md — cite task " +
        "`target-task` by its bare slug (adr.md)",
      "CONTEXT.md: cross-folder link ../../citations-second/Area/deep-task/adr.md — cite the " +
        `folder path Area/deep-task/adr.md in the root ${CITATIONS_SECOND}`,
      "CONTEXT.md: cross-folder link ../../citations-second/Fruit/DECISIONS.md — cite " +
        `Fruit/DECISIONS.md as plain text in the root ${CITATIONS_SECOND}`,
    ],
    "the depth test belongs to the holder's own root, so a uniquely-slugged task in the second " +
      "root is citable by slug rather than reported as outside the store root, and a target no " +
      "slug reaches takes the path form from the root that holds it, named",
  );
});

test("a full step record yields a result-shape finding that names its section, archived twin included", () => {
  const { report } = runCheck(BUDGETS_ARGS);
  assert.deepStrictEqual(
    report.findings.map((entry) => `${entry.check} ${entry.path} — ${entry.detail}`),
    [
      "result-shape budgets/Archive/over-budget-archived — overfull-result-record Step 1 — Padded record in result.md:15",
      "result-shape budgets/over-budget — overfull-result-record Step 1 — Padded record in result.md:15",
      "result-shape budgets/over-budget — overfull-result-record Step 2 — Additional evidence in result.md:36",
    ],
    "at the default folder budget only each full step section's shape is reported, by section",
  );
});

test("the folder budget fires only past its threshold, and never under Archive/", () => {
  const { report } = runCheck(LOWERED_BUDGET_ARGS);
  assert.strictEqual(findingCount(report, "oversized-task"), 1, "oversized-task count at a lowered budget");
  assert.strictEqual(
    findingDetail(report, "oversized-task", "budgets/over-budget"),
    "folder holds 3.6 KB of .md excluding ticket.md, over the 1 KB folder budget",
    "oversized-task measures the non-ticket .md bytes, not everything the folder holds",
  );
  assert.strictEqual(
    findingDetail(report, "oversized-task", "budgets/Archive/over-budget-archived"),
    "",
    "an archived twin stays silent for oversized-task even at a lowered budget",
  );
  assert.strictEqual(
    findingDetail(report, "oversized-task", "budgets/legacy-ticket"),
    "",
    "a legacy *.ticket.md is left out of the folder measure like ticket.md",
  );
});

describe("the pre-delivery Claude Code and Codex homes, compared once", () => {
  let installsRun: CheckRun;
  before(() => {
    installsRun = runCheck(INSTALLS_ARGS);
  });

  test("--installs reports each differing, missing, and extra path, per home and native agent format", () => {
    const { report, stderr } = installsRun;
    assert.strictEqual(stderr, "", "readable install fixtures must produce no warnings");
    assert.strictEqual(report.scanned, 5, "scanned count of marker-owned items");
    assert.strictEqual(findingCount(report, "install-drift"), 46, "install-drift finding count");
    assert.deepStrictEqual(
      [
        findingDetail(report, "install-drift", ".claude/rules/agents-kit-core-rules.md"),
        ...findingDetails(report, "install-drift", ".claude/settings.json"),
        findingDetail(report, "install-drift", ".codex/AGENTS.md"),
        ...findingDetails(report, "install-drift", ".codex/hooks.json"),
      ],
      [
        "missing in install",
        `${HOOK_EVENT} hook entry missing in install`,
        `${PRE_COMPACT_EVENT} hook entry missing in install`,
        `${SESSION_EVENT} hook entry missing in install`,
        "SessionStart watchdog hook entry missing in install",
        "CwdChanged hook entry missing in install",
        "FileChanged hook entry missing in install",
        "SessionEnd hook entry missing in install",
        "PreToolUse hook entry missing in install",
        "core-rules block missing in install",
        `${SESSION_EVENT} hook entry missing in install`,
        "UserPromptSubmit hook entry missing in install",
        "SessionEnd hook entry missing in install",
      ],
      "a home installed before always-on delivery reports each delivery item it lacks",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/CORE_RULES.md"),
      "differs from kit source",
      "install-drift detail for an edited CORE_RULES.md",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/skills/kept-skill/SKILL.md"),
      "differs from kit source",
      "install-drift detail for an edited installed skill file",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/skills/kept-skill/dropped.md"),
      "missing in install",
      "install-drift detail for a kit file absent from the install",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/skills/kept-skill/extra.md"),
      "extra in install",
      "install-drift detail for an installed file absent from the kit",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/agents/kept-agent.md"),
      "differs from kit source",
      "install-drift detail for an edited Markdown agent definition",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".codex/agents/kept-agent.toml"),
      "differs from kit source",
      "install-drift detail for an edited TOML agent definition",
    );
  });

  test("an item without its ownership marker is not kit-managed and produces no findings", () => {
    const { report } = installsRun;
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/skills/user-skill/SKILL.md"),
      "",
      "an unmarked skill must not be compared",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/agents/user-agent.md"),
      "",
      "an unmarked agent file must not be compared",
    );
  });

  test("byte-identical files and matching symlinks are silent", () => {
    const { report } = installsRun;
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/references/sample.md"),
      "",
      "an identical reference file must not be reported",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/references/nested/deep.md"),
      "",
      "an identical nested reference file must not be reported",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/skills/kept-skill/AGENTS.md"),
      "",
      "a symlink with the same target on both sides must not be reported",
    );
  });

  test("OS artifacts are skipped by name, and a kit dotfile beside one stays comparable", () => {
    const { report } = installsRun;
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/references/.DS_Store"),
      "",
      "an OS artifact differing on both sides must not be reported",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/references/.keeprc"),
      "differs from kit source",
      "a non-artifact dotfile differing on both sides is still reported",
    );
  });

  test("never-deployed kit payloads are reported in every home setup.ts has partially installed", () => {
    const { report } = installsRun;
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/skills/never-deployed/SKILL.md"),
      "missing in install",
      "a kit skill that was never deployed is reported",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/agents/never-deployed.md"),
      "missing in install",
      "a kit agent that was never deployed is reported",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".codex/skills/never-deployed/SKILL.md"),
      "missing in install",
      "a partially installed home is reported missing a kit skill even without skill markers",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".codex/references/sample.md"),
      "missing in install",
      "a partially installed home is reported missing shared references",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".codex/CORE_RULES.md"),
      "missing in install",
      "a partially installed home is reported missing CORE_RULES.md",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/skills/user-skill/SKILL.md"),
      "",
      "a kit-named skill the home owns unmarked is present, so it is never reported missing",
    );
  });
});

test("an unreadable ownership marker is a coverage gap, not proof the item is the user's", (t: TestContext) => {
  if (isReadable(LOCKED_SKILL)) {
    t.skip("the unreadable-marker case needs a user that chmod 000 actually stops");
    return;
  }
  const { report } = runCheck(["--installs", KIT, LOCKED_SKILL_HOME]);
  assert.strictEqual(
    report.scanned,
    1,
    "a skill whose marker cannot be read still counts as an item compared",
  );
  assert.ok(
    report.unreadable > 0,
    "an unreadable ownership marker must reach the contract, not be read as user-owned",
  );
  assert.ok(
    report.unreadablePaths.includes(join(LOCKED_SKILL, MARKER)),
    `unreadablePaths must name the marker that could not be stat'd (got ${JSON.stringify(report.unreadablePaths)})`,
  );
});

describe("each single-home --installs fixture, compared once", () => {
  const userFixHomes = [
    CONFLICT_HOME, BLOCKED_FRESH_HOME, RULE_UNMARKED_HOME, RULE_SYMLINK_HOME,
    RULE_DIRECTORY_HOME, RULE_DIRECTORY_LINK_HOME, SETTINGS_INVALID_HOME, SETTINGS_REPEATED_KEY_HOME,
    SETTINGS_NONLIST_HOME, SETTINGS_HOOKS_ARRAY_HOME, SETTINGS_DANGLING_HOME, RULES_DANGLING_HOME,
    RULES_FILE_HOME, RULES_FILE_LINK_HOME, SETTINGS_DIRECTORY_HOME, PRE_COMPACT_NONLIST_HOME, SESSION_NONLIST_HOME,
    BLOCK_UNMATCHED_HOME, BLOCK_REVERSED_HOME, AGENTS_DANGLING_HOME,
    CODEX_HOOKS_INVALID, CODEX_ROOT_ARRAY, CODEX_HOOKS_ARRAY, CODEX_HOOKS_NONLIST, CODEX_HOOKS_UNSAFE_INTEGER, CODEX_HOOKS_LOSSY_EXPONENT,
    CODEX_HOOKS_REPEATED_KEY,
    AGENTS_DIRECTORY_HOME, OVERRIDE_HOME,
    AGY_RULE_UNMARKED_HOME, AGY_RULE_SYMLINK_HOME, AGY_RULE_DIRECTORY_HOME,
    AGY_RULES_DANGLING_HOME, AGY_RULES_FILE_HOME, AGY_SHARED_CONFLICT_HOME,
    AGY_SHARED_FILE_HOME, AGY_SHARED_LINK_HOME, AGY_SHARED_DANGLING_HOME,
    BLOCKED_FRESH_ANTIGRAVITY_HOME, AGY_FRESH_SHARED_FILE_HOME, AGY_FRESH_SHARED_LINK_HOME,
    WATCH_LIST_HOME,
  ];
  const rerunHomes = [
    CLAUDE_HOME, CODEX_HOME, STAGING_HOME, MATERIALIZED_HOME, PARTIAL_HOME,
    FRESH_HOME, ABSENT_HOME, RULE_MISSING_HOME, RULE_DIFFERS_HOME,
    HOOK_MISSING_HOME, SETTINGS_MISSING_HOME, HOOK_DIFFERS_HOME,
    HOOK_DOUBLED_HOME, PRE_COMPACT_MISSING_HOME, PRE_COMPACT_DIFFERS_HOME, PRE_COMPACT_NULL_HOME,
    SESSION_MISSING_HOME, SESSION_DIFFERS_HOME, CLAUDE_WATCHDOG_HOME, CODEX_WATCHDOG_HOME, LISTINGS_MISSING_HOME, LISTINGS_DIFFERS_HOME,
    CODEX_SESSION_MISSING, CODEX_SESSION_DIFFERS, CODEX_SESSION_DOUBLED, CODEX_SESSION_NULL, CODEX_HOOKS_EXACT_NUMBER,
    BLOCK_MISSING_HOME, BLOCK_DIFFERS_HOME, BLOCK_NOTELESS_HOME, BLOCK_NOTE_DIFFERS_HOME,
    AGY_RULE_MISSING_HOME, AGY_RULE_DIFFERS_HOME, AGY_AGENT_DIFFERS_HOME,
    AGY_AGENT_MISSING_HOME, AGY_SHARED_DIFFERS_HOME, AGY_SHARED_MISSING_HOME,
    AGY_SKILL_LINK_STALE_HOME, FRESH_ANTIGRAVITY_HOME,
  ];
  const homeRuns = new Map<string, CheckRun>();
  before(async () => {
    await mapLimit([...userFixHomes, ...rerunHomes], 6, async (home) => {
      homeRuns.set(home, await runCheckAsync(["--installs", KIT, home]));
    });
  });

  function homeRun(home: string): CheckRun {
    const run = homeRuns.get(home);
    assert.ok(run, `no single-home run was captured for ${home}`);
    return run;
  }

  function assertOnlyDrift(home: string, path: string, detail: string, message: string): void {
    const { report, stderr } = homeRun(home);
    assert.strictEqual(stderr, "", `${message}: the run must produce no warnings`);
    assert.deepStrictEqual(report.findings, [{ check: "install-drift", path, detail }], message);
  }

  test("an unmarked shared payload is a conflict, not a clean home", () => {
    const { report } = homeRun(CONFLICT_HOME);
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/CORE_RULES.md"),
      "present but not kit-owned — skills using shared rules resolve into it; move it aside and rerun setup.ts",
      "an unmarked CORE_RULES.md is reported rather than treated as the user's business",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/references"),
      "present but not kit-owned — skills using shared rules resolve into it; move it aside and rerun setup.ts",
      "an unmarked references/ is reported the same way",
    );
  });

  test("a leftover staging dir is an interrupted install, not drift to reconcile", () => {
    const { report } = homeRun(STAGING_HOME);
    assert.strictEqual(report.scanned, 0, "a leftover staging dir is not counted as an installed item");
    assert.strictEqual(
      findingCount(report, "install-drift"),
      1,
      "a home holding only a staging dir reports the never-installed line, not one finding per file",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude"),
      "no kit markers — never installed",
      "an interrupted first install is one fact about the home",
    );
  });

  test("the two sides disagreeing on link-ness is reported rather than compared through the link", () => {
    const { report } = homeRun(MATERIALIZED_HOME);
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/skills/kept-skill/AGENTS.md"),
      "symlink replaced by a copy",
      "a kit symlink materialized into a regular copy is drift, not a copy-mode difference",
    );
  });

  test("one surviving kit marker proves setup.ts ran, so absent payload categories are drift", () => {
    const { report } = homeRun(PARTIAL_HOME);
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/skills/never-deployed/SKILL.md"),
      "missing in install",
      "a core-only partial install is reported missing skills",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/references/sample.md"),
      "missing in install",
      "a core-only partial install is reported missing references",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude/agents/never-deployed.md"),
      "missing in install",
      "a core-only partial install is reported missing native agents",
    );
  });

  test("a home setup.ts never installed into is reported once rather than flooding", () => {
    const { report } = homeRun(FRESH_HOME);
    assert.strictEqual(
      findingCount(report, "install-drift"),
      1,
      "finding count for a never-installed home",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude"),
      "no kit markers — never installed",
      "a home with no markers reports one line, not one per kit file",
    );
    assert.strictEqual(report.scanned, 0, "scanned count for a never-installed home");
  });

  test("the conflict that blocks a never-installed home rides on its one line", () => {
    const { report } = homeRun(BLOCKED_FRESH_HOME);
    assert.strictEqual(
      findingCount(report, "install-drift"),
      1,
      "a never-installed home blocked by its own shared payload is still one finding",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude"),
      "no kit markers — never installed; CORE_RULES.md present but not kit-owned — move aside and rerun setup.ts",
      "the one line names the payload blocking the install",
    );
    assert.strictEqual(report.scanned, 0, "a blocked never-installed home compares nothing");
  });

  test("the conflict that blocks a never-installed Antigravity home names the sibling shared-root path", () => {
    const { report } = homeRun(BLOCKED_FRESH_ANTIGRAVITY_HOME);
    assert.strictEqual(
      findingCount(report, "install-drift"),
      1,
      "a never-installed Antigravity home blocked by its shared payload is still one finding",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".gemini/config"),
      "no kit markers — never installed; .local/share/agents-kit/CORE_RULES.md present but not kit-owned — move aside and rerun setup.ts",
      "the one line names the shared-root path blocking the install",
    );
    assert.strictEqual(report.scanned, 0, "a blocked never-installed Antigravity home compares nothing");
  });

  test("a missing install home reports the documented uninstalled state", () => {
    const { report } = homeRun(ABSENT_HOME);
    assert.strictEqual(
      findingCount(report, "install-drift"),
      1,
      "finding count for an absent install home",
    );
    assert.strictEqual(
      findingDetail(report, "install-drift", ".claude"),
      "no kit markers — never installed",
      "an absent install home is classified as uninstalled",
    );
    assert.strictEqual(report.unreadable, 0, "an absent install home is not an unreadable coverage gap");
  });

  test("install drift names a user action exactly when setup.ts cannot clear it", () => {
    const userAction = /(?:move (?:it )?aside|fix the file|repair or remove (?:the link|the markers)) and rerun setup\.ts|empty or remove it|remove it or use the manual watch/;
    for (const [homes, needsUserAction] of [[userFixHomes, true], [rerunHomes, false]] as const) {
      for (const home of homes) {
        const { report } = homeRun(home);
        const drift = report.findings.filter((finding) => finding.check === "install-drift");
        assert.ok(drift.length > 0, `${home}: fixture must report drift`);
        for (const finding of drift) {
          const isConflict = [".claude/references", ".claude/CORE_RULES.md"].includes(finding.path);
          const needsAction = needsUserAction && (home !== CONFLICT_HOME || isConflict);
          assert.strictEqual(userAction.test(finding.detail), needsAction, `${home}: ${finding.path}: ${finding.detail}`);
        }
      }
    }
  });

  test("a missing Claude Code rule file is drift", () => {
    assertOnlyDrift(RULE_MISSING_HOME, ".claude/rules/agents-kit-core-rules.md", "missing in install", "the rule file and its marker are gone");
  });

  test("a marked rule file that differs from CORE_RULES.md is drift", () => {
    assertOnlyDrift(RULE_DIFFERS_HOME, ".claude/rules/agents-kit-core-rules.md", "differs from kit source", "the rule file holds stale rules");
  });

  test("an unmarked rule file is drift setup.ts cannot clear", () => {
    assertOnlyDrift(
      RULE_UNMARKED_HOME,
      ".claude/rules/agents-kit-core-rules.md",
      "present but not kit-owned — setup.ts never replaces it; move it aside and rerun setup.ts",
      "a same-named user file keeps the core rules out of Claude Code",
    );
  });

  test("a symlinked rule file with a marker is drift setup.ts cannot clear", () => {
    assertOnlyDrift(
      RULE_SYMLINK_HOME,
      ".claude/rules/agents-kit-core-rules.md",
      "present but not kit-owned — setup.ts never replaces it; move it aside and rerun setup.ts",
      "a marked symlink remains user-owned",
    );
  });

  function assertHookDrift(home: string, details: readonly string[], message: string): void {
    const { report, stderr } = homeRun(home);
    const path = home.endsWith(".codex") ? ".codex/hooks.json" : ".claude/settings.json";
    assert.strictEqual(stderr, "", `${message}: the run must produce no warnings`);
    assert.deepStrictEqual(
      report.findings,
      details.map((detail) => ({ check: "install-drift", path, detail })),
      message,
    );
  }

  test("settings without the kit SubagentStart entry report the hook missing", () => {
    assertOnlyDrift(HOOK_MISSING_HOME, ".claude/settings.json", `${HOOK_EVENT} hook entry missing in install`, "a synced settings copy dropped the entry");
  });

  test("a missing settings.json reports each kit hook entry missing", () => {
    assertHookDrift(
      SETTINGS_MISSING_HOME,
      [HOOK_EVENT, PRE_COMPACT_EVENT, SESSION_EVENT, "SessionStart watchdog", "CwdChanged", "FileChanged", "SessionEnd", "PreToolUse"].map((event) => `${event} hook entry missing in install`),
      "no settings.json holds no kit entry",
    );
  });

  test("a missing or changed Claude SessionStart entry reports one finding for that event", () => {
    assertOnlyDrift(SESSION_MISSING_HOME, ".claude/settings.json", "SessionStart hook entry missing in install", "watchdog cannot replace compaction");
    assertOnlyDrift(SESSION_DIFFERS_HOME, ".claude/settings.json", "SessionStart hook entry differs from the entry setup.ts writes", "wrong matcher");
  });

  test("a malformed shared event reports one repair even when it would hold two kit entries", () => {
    assertOnlyDrift(SESSION_NONLIST_HOME, ".claude/settings.json",
      "holds no hooks.SessionStart list — setup.ts cannot merge the kit hook entries; fix the file and rerun setup.ts", "one list needs repair");
  });

  test("watchdog drift distinguishes shared events, wake settings, timeouts, duplicates and user commands", () => {
    assertHookDrift(CLAUDE_WATCHDOG_HOME, [
      "SessionStart watchdog hook entry missing in install",
      "FileChanged hook entry differs from the entry setup.ts writes",
      "SessionEnd hook entry differs from the entry setup.ts writes",
    ], "Claude watchdog drift");
    assertHookDrift(CODEX_WATCHDOG_HOME, [
      "UserPromptSubmit hook entry differs from the entry setup.ts writes",
      "SessionEnd hook entry missing in install",
    ], "Codex watchdog drift");
  });

  test("a user FileChanged entry is drift, while the kit entries and a user CwdChanged entry are not", () => {
    assertHookDrift(WATCH_LIST_HOME, [
      "hooks.FileChanged[1] is not a kit entry — it can return watchPaths, which replace the watchdog's watch list and silently stop managed-check wakes; remove it or use the manual watch",
    ], "user watch-list hooks");
  });

  test("a missing or changed Claude PreToolUse entry reports one finding, and a user PreToolUse entry is none", () => {
    assertOnlyDrift(LISTINGS_MISSING_HOME, ".claude/settings.json", "PreToolUse hook entry missing in install", "a user entry does not stand in for the kit entry");
    assertOnlyDrift(LISTINGS_DIFFERS_HOME, ".claude/settings.json", "PreToolUse hook entry differs from the entry setup.ts writes", "one filter is gone");
  });

  test("settings without the kit PreCompact entry report it missing while user PreCompact hooks stay", () => {
    assertOnlyDrift(
      PRE_COMPACT_MISSING_HOME,
      ".claude/settings.json",
      `${PRE_COMPACT_EVENT} hook entry missing in install`,
      "a user PreCompact entry does not stand in for the kit entry",
    );
  });

  test("a kit PreCompact entry unlike the one setup.ts writes is drift", () => {
    assertOnlyDrift(
      PRE_COMPACT_DIFFERS_HOME,
      ".claude/settings.json",
      `${PRE_COMPACT_EVENT} hook entry differs from the entry setup.ts writes`,
      "a kit command limited to manual compactions differs from the entry for every trigger",
    );
  });

  test("a null PreCompact list counts as absent, so the kit entry reads as missing", () => {
    assertOnlyDrift(
      PRE_COMPACT_NULL_HOME,
      ".claude/settings.json",
      `${PRE_COMPACT_EVENT} hook entry missing in install`,
      "setup.ts merges into a null event list as if it were absent",
    );
  });

  test("settings with a non-list PreCompact value are drift setup.ts cannot clear", () => {
    assertOnlyDrift(
      PRE_COMPACT_NONLIST_HOME,
      ".claude/settings.json",
      `holds no hooks.${PRE_COMPACT_EVENT} list — setup.ts cannot merge the kit hook entries; fix the file and rerun setup.ts`,
      "setup.ts refuses the whole file, so only the misshapen list is reported",
    );
  });

  test("a kit SubagentStart entry unlike the one setup.ts writes is drift", () => {
    const detail = `${HOOK_EVENT} hook entry differs from the entry setup.ts writes`;
    assertOnlyDrift(HOOK_DIFFERS_HOME, ".claude/settings.json", detail, "the kit entry also holds a user command");
    assertOnlyDrift(HOOK_DOUBLED_HOME, ".claude/settings.json", detail, "setup.ts keeps one kit entry, so a second is drift");
  });

  test("invalid settings JSON is drift setup.ts cannot clear", () => {
    assertOnlyDrift(
      SETTINGS_INVALID_HOME,
      ".claude/settings.json",
      "not valid JSON — setup.ts cannot merge the kit hook entries; fix the file and rerun setup.ts",
      "setup.ts refuses to merge into a file it cannot parse",
    );
  });

  test("settings with a non-list SubagentStart value are drift setup.ts cannot clear", () => {
    assertOnlyDrift(
      SETTINGS_NONLIST_HOME,
      ".claude/settings.json",
      `holds no hooks.${HOOK_EVENT} list — setup.ts cannot merge the kit hook entries; fix the file and rerun setup.ts`,
      "setup.ts refuses to merge into a hook event that is not a list",
    );
  });

  test("settings whose hooks value is not an object report one finding for the whole file", () => {
    assertOnlyDrift(
      SETTINGS_HOOKS_ARRAY_HOME,
      ".claude/settings.json",
      `holds no hooks.${HOOK_EVENT} list — setup.ts cannot merge the kit hook entries; fix the file and rerun setup.ts`,
      "setup.ts refuses the whole file once, naming its first kit event",
    );
  });

  test("a missing or changed Codex SessionStart entry reports one finding on hooks.json", () => {
    const missing = "SessionStart hook entry missing in install";
    const differs = "SessionStart hook entry differs from the entry setup.ts writes";
    assertOnlyDrift(CODEX_SESSION_MISSING, ".codex/hooks.json", missing, "a command with extra arguments belongs to the user");
    assertOnlyDrift(CODEX_SESSION_NULL, ".codex/hooks.json", missing, "a null SessionStart list is absent");
    assertOnlyDrift(CODEX_SESSION_DIFFERS, ".codex/hooks.json", differs, "wrong matcher");
    assertOnlyDrift(CODEX_SESSION_DOUBLED, ".codex/hooks.json", differs, "duplicate kit entries");
  });

  test("invalid JSON, non-object containers and a non-list Codex SessionStart need user repair", () => {
    const repair = "setup.ts cannot merge the kit hook entries; fix the file and rerun setup.ts";
    assertOnlyDrift(CODEX_HOOKS_INVALID, ".codex/hooks.json", `not valid JSON — ${repair}`, "invalid JSON");
    for (const home of [CODEX_ROOT_ARRAY, CODEX_HOOKS_ARRAY, CODEX_HOOKS_NONLIST]) {
      assertOnlyDrift(home, ".codex/hooks.json", `holds no hooks.SessionStart list — ${repair}`, home);
    }
  });

  test("a hook file holding a number JavaScript reads as a different decimal needs user repair", () => {
    for (const [home, number, read] of [
      [CODEX_HOOKS_UNSAFE_INTEGER, "-9007199254740993", "-9007199254740992"],
      [CODEX_HOOKS_LOSSY_EXPONENT, "9007199254740993e0", "9007199254740992"],
    ]) {
      assertOnlyDrift(
        home,
        ".codex/hooks.json",
        `holds the number ${number}, which JavaScript reads as ${read} — fix the file and rerun setup.ts`,
        "setup.ts refuses a file holding a number JavaScript reads as a different decimal",
      );
    }
  });

  test("a hook file that repeats a key needs user repair, since a rewrite keeps only the last value", () => {
    const repair = "setup.ts cannot merge the kit hook entries; fix the file and rerun setup.ts";
    assertOnlyDrift(SETTINGS_REPEATED_KEY_HOME, ".claude/settings.json", `repeats the key "model" — ${repair}`, "a repeated root key");
    assertOnlyDrift(CODEX_HOOKS_REPEATED_KEY, ".codex/hooks.json", `repeats the key "SessionStart" — ${repair}`, "a repeated hook event");
  });

  test("a hook file holding only numbers JSON keeps exactly reports just the missing kit entries", () => {
    assertHookDrift(CODEX_HOOKS_EXACT_NUMBER,
      [SESSION_EVENT, "UserPromptSubmit", "SessionEnd"].map((event) => `${event} hook entry missing in install`),
      "2^53 is exact, so setup.ts merges the file");
  });

  test("a Codex AGENTS.md without the core-rules block is drift", () => {
    assertOnlyDrift(BLOCK_MISSING_HOME, ".codex/AGENTS.md", "core-rules block missing in install", "only the user's line remains");
  });

  test("a core-rules block that differs from CORE_RULES.md is drift", () => {
    assertOnlyDrift(BLOCK_DIFFERS_HOME, ".codex/AGENTS.md", "core-rules block differs from kit source", "the block holds stale rules");
  });

  test("a core-rules block whose Codex note is missing or changed is drift", () => {
    assertOnlyDrift(BLOCK_NOTELESS_HOME, ".codex/AGENTS.md", "core-rules block differs from kit source", "the block holds current rules but no note");
    assertOnlyDrift(BLOCK_NOTE_DIFFERS_HOME, ".codex/AGENTS.md", "core-rules block differs from kit source", "the block holds current rules under a stale note");
  });

  test("unmatched core-rules block markers are drift setup.ts cannot clear", () => {
    assertOnlyDrift(
      BLOCK_UNMATCHED_HOME,
      ".codex/AGENTS.md",
      "holds unmatched core-rules block markers — setup.ts leaves the file untouched; repair or remove the markers and rerun setup.ts",
      "a second start marker blocks the block replacement",
    );
  });

  test("reversed core-rules block markers are drift setup.ts cannot clear", () => {
    assertOnlyDrift(
      BLOCK_REVERSED_HOME,
      ".codex/AGENTS.md",
      "holds unmatched core-rules block markers — setup.ts leaves the file untouched; repair or remove the markers and rerun setup.ts",
      "an end marker before the start marker blocks the block replacement",
    );
  });

  test("dangling settings.json, AGENTS.md, and rules links are drift setup.ts cannot clear", () => {
    const detail = "dangling symlink — setup.ts cannot write through it; repair or remove the link and rerun setup.ts";
    assertOnlyDrift(SETTINGS_DANGLING_HOME, ".claude/settings.json", detail, "setup.ts refuses to write through a dangling settings link");
    assertOnlyDrift(AGENTS_DANGLING_HOME, ".codex/AGENTS.md", detail, "setup.ts refuses to write through a dangling AGENTS.md link");
    assertOnlyDrift(RULES_DANGLING_HOME, ".claude/rules", detail, "setup.ts cannot create the rule file under a dangling rules link");
  });

  test("a rules path that is not a directory is drift setup.ts cannot clear", () => {
    const detail = "not a directory — setup.ts cannot create the rule file; move it aside and rerun setup.ts";
    for (const [home, message] of [
      [RULES_FILE_HOME, "setup.ts cannot create the rule file under a regular rules file"],
      [RULES_FILE_LINK_HOME, "setup.ts cannot create the rule file under a rules link to a file"],
    ]) {
      assertOnlyDrift(home, ".claude/rules", detail, message);
      assert.strictEqual(homeRun(home).report.unreadable, 0, `${message}: the rule marker is not an unreadable coverage gap`);
    }
  });

  test("a marked Claude rule file that is a directory or a link to one is drift setup.ts cannot clear", () => {
    const detail = "a directory — setup.ts cannot write it; move it aside and rerun setup.ts";
    for (const home of [RULE_DIRECTORY_HOME, RULE_DIRECTORY_LINK_HOME]) {
      assertOnlyDrift(home, ".claude/rules/agents-kit-core-rules.md", detail, "setup.ts cannot write the rule file over a directory");
      assert.strictEqual(homeRun(home).report.unreadable, 0, "the directory is not an unreadable coverage gap");
    }
  });

  test("a settings.json or AGENTS.md that is a directory is drift setup.ts cannot clear", () => {
    const detail = "a directory — setup.ts cannot write it; move it aside and rerun setup.ts";
    for (const [home, path, message] of [
      [SETTINGS_DIRECTORY_HOME, ".claude/settings.json", "setup.ts cannot merge the hook entry into a settings.json directory"],
      [AGENTS_DIRECTORY_HOME, ".codex/AGENTS.md", "setup.ts cannot write the core-rules block into an AGENTS.md directory"],
    ]) {
      assertOnlyDrift(home, path, detail, message);
      assert.strictEqual(homeRun(home).report.unreadable, 0, `${message}: the directory is not an unreadable coverage gap`);
    }
  });

  test("a non-empty AGENTS.override.md hides the core-rules block", () => {
    assertOnlyDrift(
      OVERRIDE_HOME,
      ".codex/AGENTS.override.md",
      "non-empty — Codex reads it in place of AGENTS.md, hiding the core-rules block; empty or remove it",
      "Codex reads the override instead of AGENTS.md",
    );
  });

  test("Antigravity rule-file and agent drift report under .gemini/config", () => {
    assertOnlyDrift(AGY_RULE_MISSING_HOME, ".gemini/config/rules/agents-kit-core-rules.md", "missing in install", "missing Antigravity rule file");
    assertOnlyDrift(AGY_RULE_DIFFERS_HOME, ".gemini/config/rules/agents-kit-core-rules.md", "differs from kit source", "Antigravity rule file lacking always_on frontmatter");
    assertOnlyDrift(
      AGY_RULE_UNMARKED_HOME,
      ".gemini/config/rules/agents-kit-core-rules.md",
      "present but not kit-owned — setup.ts never replaces it; move it aside and rerun setup.ts",
      "unmarked Antigravity rule file",
    );
    assertOnlyDrift(
      AGY_RULE_SYMLINK_HOME,
      ".gemini/config/rules/agents-kit-core-rules.md",
      "present but not kit-owned — setup.ts never replaces it; move it aside and rerun setup.ts",
      "symlinked Antigravity rule file",
    );
    assertOnlyDrift(
      AGY_RULE_DIRECTORY_HOME,
      ".gemini/config/rules/agents-kit-core-rules.md",
      "a directory — setup.ts cannot write it; move it aside and rerun setup.ts",
      "directory at Antigravity rule file",
    );
    assertOnlyDrift(
      AGY_RULES_DANGLING_HOME,
      ".gemini/config/rules",
      "dangling symlink — setup.ts cannot write through it; repair or remove the link and rerun setup.ts",
      "dangling Antigravity rules link",
    );
    assertOnlyDrift(
      AGY_RULES_FILE_HOME,
      ".gemini/config/rules",
      "not a directory — setup.ts cannot create the rule file; move it aside and rerun setup.ts",
      "regular file at Antigravity rules dir",
    );
    assertOnlyDrift(AGY_AGENT_DIFFERS_HOME, ".gemini/config/agents/kept-agent.md", "differs from kit source", "edited Antigravity agent");
    assertOnlyDrift(AGY_AGENT_MISSING_HOME, ".gemini/config/agents/kept-agent.md", "missing in install", "missing Antigravity agent");
    assertOnlyDrift(AGY_SHARED_DIFFERS_HOME, ".local/share/agents-kit/CORE_RULES.md", "differs from kit source", "edited Antigravity shared CORE_RULES.md");
    assertOnlyDrift(AGY_SHARED_MISSING_HOME, ".local/share/agents-kit/CORE_RULES.md", "missing in install", "missing Antigravity shared CORE_RULES.md");
    assertOnlyDrift(
      AGY_SHARED_CONFLICT_HOME,
      ".local/share/agents-kit/CORE_RULES.md",
      "present but not kit-owned — skills using shared rules resolve into it; move it aside and rerun setup.ts",
      "unmarked Antigravity shared CORE_RULES.md",
    );
    assertOnlyDrift(
      AGY_SKILL_LINK_STALE_HOME,
      ".gemini/config/skills/never-deployed/references",
      "differs from kit source",
      "Antigravity skill references symlink still pointing at ../../references",
    );
    assertOnlyDrift(FRESH_ANTIGRAVITY_HOME, ".gemini/config", "no kit markers — never installed", "never-installed Antigravity home");
  });

  test("a symlink or non-directory at Antigravity's shared root is user-action drift and skips probing children", () => {
    const fileDetail = "not a directory — setup.ts requires a directory; move it aside and rerun setup.ts";
    const linkDetail = "a symlink — setup.ts requires a real directory; move it aside and rerun setup.ts";

    assertOnlyDrift(AGY_SHARED_FILE_HOME, ".local/share/agents-kit", fileDetail, "regular file at Antigravity shared root on installed home");
    assert.strictEqual(homeRun(AGY_SHARED_FILE_HOME).report.unreadable, 0, "regular file at shared root must not report unreadable children");
    assert.strictEqual(homeRun(AGY_SHARED_FILE_HOME).report.scanned, 5, "regular file at shared root must not increment scanned for shared payload");

    assertOnlyDrift(AGY_SHARED_LINK_HOME, ".local/share/agents-kit", linkDetail, "valid symlink to kit-marked dir at Antigravity shared root");
    assert.strictEqual(homeRun(AGY_SHARED_LINK_HOME).report.unreadable, 0, "valid symlink at shared root must not report unreadable");
    assert.strictEqual(homeRun(AGY_SHARED_LINK_HOME).report.scanned, 5, "valid symlink at shared root must not increment scanned through the link");

    assertOnlyDrift(AGY_SHARED_DANGLING_HOME, ".local/share/agents-kit", linkDetail, "dangling symlink at Antigravity shared root");
    assert.strictEqual(homeRun(AGY_SHARED_DANGLING_HOME).report.unreadable, 0, "dangling symlink at shared root must not report unreadable");
    assert.strictEqual(homeRun(AGY_SHARED_DANGLING_HOME).report.scanned, 5, "dangling symlink at shared root must not increment scanned");

    assertOnlyDrift(
      AGY_FRESH_SHARED_FILE_HOME,
      ".gemini/config",
      `no kit markers — never installed; .local/share/agents-kit is ${fileDetail}`,
      "regular file at Antigravity shared root on uninstalled home",
    );
    assert.strictEqual(homeRun(AGY_FRESH_SHARED_FILE_HOME).report.unreadable, 0, "uninstalled home with file at shared root leaves nothing unread");
    assert.strictEqual(homeRun(AGY_FRESH_SHARED_FILE_HOME).report.scanned, 0, "uninstalled home with file at shared root compares nothing");

    assertOnlyDrift(
      AGY_FRESH_SHARED_LINK_HOME,
      ".gemini/config",
      `no kit markers — never installed; .local/share/agents-kit is ${linkDetail}`,
      "valid symlink to kit-marked dir at Antigravity shared root on uninstalled home",
    );
    assert.strictEqual(homeRun(AGY_FRESH_SHARED_LINK_HOME).report.unreadable, 0, "uninstalled home with symlink at shared root leaves nothing unread");
    assert.strictEqual(homeRun(AGY_FRESH_SHARED_LINK_HOME).report.scanned, 0, "uninstalled home with symlink at shared root must not count markers through the link");
  });
});

test("an unreadable Antigravity shared-root parent records one coverage gap and skips probing children", (t: TestContext) => {
  const sharedRoot = antigravitySharedRoot(AGY_SHARED_LOCKED_HOME);
  const shareDir = dirname(sharedRoot);
  t.after(() => chmodSync(shareDir, 0o755));
  chmodSync(shareDir, 0o000);
  if (isReadable(sharedRoot)) {
    t.skip("the unreadable-shared-root case needs a user that chmod 000 actually stops");
    return;
  }
  const { report } = runCheck(["--installs", KIT, AGY_SHARED_LOCKED_HOME]);
  assert.strictEqual(report.unreadable, 1, "unreadable shared root must record one coverage gap, not per-child errors");
  assert.deepStrictEqual(report.unreadablePaths, [sharedRoot], "unreadablePaths names the shared root once");
  assert.deepStrictEqual(report.findings, [], "skipping child probes avoids false missing-in-install findings");
  assert.strictEqual(report.scanned, 5, "unreadable shared root must not increment scanned for shared children");
});

test("Antigravity skill link rewriting applies only to each skill's top-level references symlink", () => {
  const root = join(TEST_ROOT, "agy-nested-link");
  const kit = join(root, "kit");
  const home = join(root, "user", ".gemini", "config");
  const shared = antigravitySharedRoot(home);

  mkdirSync(join(kit, "skills", "demo", "nested"), { recursive: true });
  writeFileSync(join(kit, "skills", "demo", "SKILL.md"), "# demo\n");
  symlinkSync(REPO_REFERENCES_TARGET, join(kit, "skills", "demo", "references"));
  symlinkSync(REPO_REFERENCES_TARGET, join(kit, "skills", "demo", "alt-ref"));
  symlinkSync(REPO_REFERENCES_TARGET, join(kit, "skills", "demo", "nested", "references"));
  mkdirSync(join(kit, "references"), { recursive: true });
  writeFileSync(join(kit, "references", "doc.md"), "# doc\n");
  writeFileSync(join(kit, "CORE_RULES.md"), "# rules\n");
  mkdirSync(join(kit, "antigravity", "agents"), { recursive: true });
  writeFileSync(join(kit, "antigravity", "agents", "executor.md"), "# executor\n");

  mkdirSync(join(home, "skills", "demo", "nested"), { recursive: true });
  writeFileSync(join(home, "skills", "demo", MARKER), "");
  copyFileSync(join(kit, "skills", "demo", "SKILL.md"), join(home, "skills", "demo", "SKILL.md"));
  symlinkSync(ANTIGRAVITY_REFERENCES_TARGET, join(home, "skills", "demo", "references"));
  symlinkSync(REPO_REFERENCES_TARGET, join(home, "skills", "demo", "alt-ref"));
  symlinkSync(REPO_REFERENCES_TARGET, join(home, "skills", "demo", "nested", "references"));
  mkdirSync(join(shared, "references"), { recursive: true });
  writeFileSync(join(shared, "references", MARKER), "");
  copyFileSync(join(kit, "references", "doc.md"), join(shared, "references", "doc.md"));
  writeFileSync(join(shared, CORE_RULES_MARKER), "");
  copyFileSync(join(kit, "CORE_RULES.md"), join(shared, "CORE_RULES.md"));
  mkdirSync(join(home, "agents"), { recursive: true });
  writeFileSync(join(home, "agents", `${AGENT_MARKER_PREFIX}executor`), "");
  copyFileSync(join(kit, "antigravity", "agents", "executor.md"), join(home, "agents", "executor.md"));
  mkdirSync(join(home, "rules"), { recursive: true });
  writeFileSync(join(home, RULE_MARKER), "");
  writeFileSync(join(home, RULE_FILE), `${ANTIGRAVITY_RULE_FRONTMATTER}# rules\n`);

  const clean = runCheck(["--installs", kit, home]);
  assert.strictEqual(clean.stderr, "", "un-rewritten nested and alternate symlinks must produce no warnings");
  assert.deepStrictEqual(
    clean.report.findings,
    [],
    "nested and non-references symlinks targeting ../../references must match ../../references, not the Antigravity rewrite",
  );

  unlinkSync(join(home, "skills", "demo", "alt-ref"));
  symlinkSync(ANTIGRAVITY_REFERENCES_TARGET, join(home, "skills", "demo", "alt-ref"));
  unlinkSync(join(home, "skills", "demo", "nested", "references"));
  symlinkSync(ANTIGRAVITY_REFERENCES_TARGET, join(home, "skills", "demo", "nested", "references"));

  const drifted = runCheck(["--installs", kit, home]);
  assert.deepStrictEqual(
    drifted.report.findings,
    [
      { check: "install-drift", path: ".gemini/config/skills/demo/alt-ref", detail: "differs from kit source" },
      { check: "install-drift", path: ".gemini/config/skills/demo/nested/references", detail: "differs from kit source" },
    ],
    "rewriting non-top-level-references symlinks to the Antigravity target must report drift",
  );
});

test("a linked ~/.gemini/config compares skill references links against the target built from resolved paths", () => {
  const user = join(TEST_ROOT, "agy-linked-config");
  const home = join(user, ".gemini", "config");
  const configTarget = join(user, "ag-config");
  mkdirSync(configTarget, { recursive: true });
  mkdirSync(dirname(home), { recursive: true });
  symlinkSync(configTarget, home);
  writeCleanHome(home, LINKED_CONFIG_REFERENCES_TARGET);
  const refLink = join(home, "skills", "kept-skill", "references");
  assert.strictEqual(
    realpathSync(refLink),
    realpathSync(join(antigravitySharedRoot(home), "references")),
    "the fixture link must resolve to the shared references through the linked config",
  );

  const clean = runCheck(["--installs", KIT, home]);
  assert.strictEqual(clean.stderr, "", "a clean install through a linked config must produce no warnings");
  assert.deepStrictEqual(clean.report.findings, [], "links that resolve from the linked config's real depth must not read as drift");
  assert.strictEqual(clean.report.scanned, 8, "a linked config compares the same eight Antigravity items");

  unlinkSync(refLink);
  symlinkSync(ANTIGRAVITY_REFERENCES_TARGET, refLink);
  const drifted = runCheck(["--installs", KIT, home]);
  assert.deepStrictEqual(
    drifted.report.findings,
    [{ check: "install-drift", path: ".gemini/config/skills/kept-skill/references", detail: "differs from kit source" }],
    "a link counting four levels up from the linked config's real depth points outside the user home and must report drift",
  );
});

test("a clean install reports no drift in all three homes, their core-rules delivery included", () => {
  const { report, stderr } = runCheck(["--installs", KIT, CLEAN_CLAUDE_HOME, CLEAN_CODEX_HOME, CLEAN_ANTIGRAVITY_HOME]);
  assert.strictEqual(stderr, "", "a clean install must produce no warnings");
  assert.deepStrictEqual(report.findings, [], "user hooks, user lines, and key order must not read as drift");
  assert.strictEqual(report.unreadable, 0, "a clean install leaves nothing unread");
  assert.strictEqual(report.scanned, 24, "nine Claude Code items, seven Codex items, and eight Antigravity items");
});

describe("skills whose marker holds a name", () => {
  function writeSkill(home: string, name: string, marker: string): string {
    const skill = join(home, "skills", name);
    mkdirSync(skill, { recursive: true });
    writeFileSync(join(skill, MARKER), marker);
    writeFileSync(join(skill, "SKILL.md"), "mine\n");
    return skill;
  }

  test("a user's renamed copy gives no finding, also at a kit skill's name, and a dropped skill is extra in the install", () => {
    const root = join(DELIVERY, "skill-copies");
    const homes = [join(root, ".claude"), join(root, ".codex"), join(root, ".gemini", "config")];
    for (const home of homes) {
      writeCleanHome(home);
      for (const name of ["my-skill", "kept-skill"]) writeSkill(home, name, "translate");
      writeSkill(home, "newline-skill", "translate\n");
      writeSkill(home, "dropped-named", "dropped-named");
      writeSkill(home, "dropped-unnamed", "");
    }
    const { report, stderr } = runCheck(["--installs", KIT, ...homes]);
    assert.strictEqual(stderr, "");
    assert.deepStrictEqual(
      report.findings.map((finding) => `${finding.path}: ${finding.detail}`),
      [".claude", ".codex", join(".gemini", "config")].flatMap((home) =>
        ["dropped-named", "dropped-unnamed"].map((name) => `${join(home, "skills", name, "SKILL.md")}: extra in install`)),
    );
    assert.strictEqual(report.scanned, 27, "each home loses one compared kit skill and gains two dropped ones");
  });

  test("a skill whose marker file cannot be read is a coverage gap and still compared", (t: TestContext) => {
    const home = join(DELIVERY, "locked-marker", ".claude");
    writeCleanHome(home);
    const marker = join(writeSkill(home, "locked-skill", "translate"), MARKER);
    chmodSync(marker, 0o000);
    if (isReadable(marker)) {
      t.skip("the unreadable-marker case needs a user that chmod 000 actually stops");
      return;
    }
    const { report } = runCheck(["--installs", KIT, home]);
    assert.deepStrictEqual(report.findings, [
      { check: "install-drift", path: join(".claude", "skills", "locked-skill", "SKILL.md"), detail: "extra in install" },
    ]);
    assert.deepStrictEqual(report.unreadablePaths, [marker]);
  });
});

describe("the scripts folder of all three homes", () => {
  const CHANGED_FILES = [join("agents", "kept-agent.md"), join("references", "hooks", "sample.mts"), join("scripts", "sample.ts")];
  const KIT_FILES = [
    join("agents", "kept-agent.md"), join("agents", "kept-agent.toml"), join("agents", "never-deployed.md"),
    join("references", "hooks", "sample.mts"), join("scripts", "sample.ts"),
  ];
  const EXTRA_FILES = [
    join("agents", "extra.md"), join("references", "extra.md"), join("references", "hooks", "extra.mts"),
    join("retired", "deep", "extra.md"), join("scripts", "extra.ts"),
  ];
  const NOT_OWNED = "present but not kit-owned — kit skills run their scripts from it; move it aside and rerun setup.ts";

  function sharedRoots(name: string): { homes: string[]; folders: string[] } {
    const root = join(DELIVERY, `scripts-${name}`);
    const homes = [join(root, ".claude"), join(root, ".codex"), join(root, ".gemini", "config")];
    return { homes, folders: [homes[0], homes[1], antigravitySharedRoot(homes[2])].map((shared) => join(shared, SCRIPTS_DIR)) };
  }

  const DISPLAY = [join(".claude", SCRIPTS_DIR), join(".codex", SCRIPTS_DIR), join(".local", "share", "agents-kit", SCRIPTS_DIR)];

  function scriptsReport(name: string, change: (folder: string) => void): Report {
    const { homes, folders } = sharedRoots(name);
    for (const home of homes) writeCleanHome(home);
    for (const folder of folders) change(folder);
    const { report, stderr } = runCheck(["--installs", KIT, ...homes]);
    assert.strictEqual(stderr, "", `${name}: the run must produce no warnings`);
    assert.strictEqual(report.unreadable, 0, `${name}: no path may be reported unreadable`);
    return report;
  }

  function assertDrift(report: Report, files: readonly string[], detail: string): void {
    assert.deepStrictEqual(
      report.findings.map((finding) => `${finding.path}: ${finding.detail}`).sort(),
      DISPLAY.flatMap((display) => files.map((file) => `${join(display, file)}: ${detail}`)).sort(),
    );
  }

  test("a changed script, role file and hook are each named", () => {
    const report = scriptsReport("changed", (folder) => CHANGED_FILES.forEach((file) => writeFileSync(join(folder, file), "stale\n")));
    assertDrift(report, CHANGED_FILES, "differs from kit source");
  });

  test("a missing script, role file and hook are each named", () => {
    const report = scriptsReport("missing", (folder) => CHANGED_FILES.forEach((file) => rmSync(join(folder, file))));
    assertDrift(report, CHANGED_FILES, "missing in install");
  });

  test("a missing references folder names only the hooks the kit installs there", () => {
    const report = scriptsReport("no-references", (folder) => rmSync(join(folder, "references"), { recursive: true }));
    assertDrift(report, [join("references", "hooks", "sample.mts")], "missing in install");
  });

  test("an extra file is named at every level, inside a retired folder too", () => {
    const report = scriptsReport("extra", (folder) => EXTRA_FILES.forEach((file) => {
      mkdirSync(dirname(join(folder, file)), { recursive: true });
      writeFileSync(join(folder, file), "old\n");
    }));
    assertDrift(report, EXTRA_FILES, "extra in install");
  });

  test("a wholly missing folder names every file it should hold", () => {
    const report = scriptsReport("absent", (folder) => rmSync(folder, { recursive: true }));
    assertDrift(report, KIT_FILES, "missing in install");
    assert.strictEqual(report.scanned, 21, "an absent folder is not an installed item");
  });

  test("a link inside the folder is named and not followed", () => {
    const report = scriptsReport("linked", (folder) => {
      renameSync(join(folder, "references"), `${folder}-user`);
      symlinkSync(`${folder}-user`, join(folder, "references"));
    });
    assertDrift(report, ["references"], "kit path replaced by a symlink");
  });

  const owners: readonly [string, (folder: string) => void][] = [
    ["file", (folder) => {
      rmSync(folder, { recursive: true });
      writeFileSync(folder, "mine\n");
    }],
    ["marked folder behind a link", (folder) => {
      renameSync(folder, `${folder}-user`);
      symlinkSync(`${folder}-user`, folder);
    }],
    ["dangling link", (folder) => {
      rmSync(folder, { recursive: true });
      symlinkSync(`${folder}-absent`, folder);
    }],
    ["unmarked folder", (folder) => rmSync(join(folder, MARKER))],
    ["folder with a linked marker", (folder) => {
      renameSync(join(folder, MARKER), `${folder}-marker`);
      symlinkSync(`${folder}-marker`, join(folder, MARKER));
    }],
  ];
  for (const [name, change] of owners) {
    test(`a user's ${name} is one finding, and nothing inside it is compared`, () => {
      const report = scriptsReport(name, (folder) => {
        writeFileSync(join(folder, "scripts", "sample.ts"), "mine\n");
        change(folder);
      });
      assertDrift(report, [""], NOT_OWNED);
      assert.strictEqual(report.scanned, 21, "a user's folder is not an installed item");
    });
  }

  const linkMarker = (marker: string) => {
    renameSync(marker, `${marker}-user`);
    symlinkSync(`${marker}-user`, marker);
  };
  const replaceWith = (path: string, write: (path: string) => void) => {
    rmSync(path, { recursive: true });
    write(path);
  };
  const sharedOwners: readonly [string, string, (root: string) => void][] = [
    ["file", "references", (root) => replaceWith(join(root, "references"), (path) => writeFileSync(path, "mine\n"))],
    ["link", "references", (root) => linkMarker(join(root, "references"))],
    ["folder with a linked marker", "references", (root) => linkMarker(join(root, "references", MARKER))],
    ["link", "CORE_RULES.md", (root) => linkMarker(join(root, "CORE_RULES.md"))],
    ["file with a linked marker", "CORE_RULES.md", (root) => linkMarker(join(root, CORE_RULES_MARKER))],
    ["folder beside a marker", "CORE_RULES.md", (root) => replaceWith(join(root, "CORE_RULES.md"), (path) => mkdirSync(path))],
  ];
  for (const [name, item, change] of sharedOwners) {
    test(`a user's ${name} at ${item} is one finding, named before the drift that a rerun clears`, () => {
      const report = scriptsReport(`${item}-${name}`, (folder) => {
        writeFileSync(join(folder, "scripts", "sample.ts"), "stale\n");
        change(dirname(folder));
      });
      assert.deepStrictEqual(
        report.findings.map((finding) => `${finding.path}: ${finding.detail}`),
        DISPLAY.flatMap((display) => [
          `${join(dirname(display), item)}: present but not kit-owned — skills using shared rules resolve into it; move it aside and rerun setup.ts`,
          `${join(display, "scripts", "sample.ts")}: differs from kit source`,
        ]),
      );
    });
  }

  test("a user's skill with a linked marker and a linked agent definition give no finding", () => {
    const report = scriptsReport("user-items", (folder) => {
      if (basename(dirname(folder)) === "agents-kit") return;
      const home = dirname(folder);
      const skill = join(home, "skills", "kept-skill");
      writeFileSync(join(skill, "SKILL.md"), "mine\n");
      linkMarker(join(skill, MARKER));
      const agent = join(home, "agents", `kept-agent.${basename(home) === ".codex" ? "toml" : "md"}`);
      writeFileSync(agent, "mine\n");
      linkMarker(agent);
    });
    assert.deepStrictEqual(report.findings, []);
  });

  test("a user's folder in a never-installed home rides on its one line", () => {
    const { homes, folders } = sharedRoots("fresh");
    for (const path of [...homes, ...folders]) mkdirSync(path, { recursive: true });
    const { report } = runCheck(["--installs", KIT, ...homes]);
    assert.deepStrictEqual(
      report.findings.map((finding) => `${finding.path}: ${finding.detail}`),
      [[".claude", SCRIPTS_DIR], [".codex", SCRIPTS_DIR], [join(".gemini", "config"), DISPLAY[2]]].map(([home, folder]) =>
        `${home}: no kit markers — never installed; ${folder} present but not kit-owned — move aside and rerun setup.ts`),
    );
    assert.strictEqual(report.scanned, 0);
  });
});

test("an empty or whitespace-only AGENTS.override.md hides nothing", () => {
  const { report, stderr } = runCheck(["--installs", KIT, EMPTY_OVERRIDE_HOME, BLANK_OVERRIDE_HOME]);
  assert.strictEqual(stderr, "", "an empty override must produce no warnings");
  assert.deepStrictEqual(report.findings, [], "Codex skips an override whose trimmed text is empty");
});

test("an override symlink into an unreadable directory reports a coverage gap", (t: TestContext) => {
  const lockedDir = join(DELIVERY, "locked-override", "locked");
  const target = join(lockedDir, "override.md");
  const override = join(LOCKED_OVERRIDE_HOME, "AGENTS.override.md");
  mkdirSync(lockedDir);
  writeFileSync(target, "Temporary global override.\n");
  symlinkSync(target, override);
  t.after(() => chmodSync(lockedDir, 0o755));
  chmodSync(lockedDir, 0o000);
  if (isReadable(target)) {
    t.skip("the unreadable-override case needs a user that chmod 000 actually stops");
    return;
  }
  const { report } = runCheck(["--installs", KIT, LOCKED_OVERRIDE_HOME]);
  assert.strictEqual(report.unreadable, 1, "the inaccessible override must count as unreadable");
  assert.deepStrictEqual(report.unreadablePaths, [override], "unreadablePaths names the override by absolute path");
  assert.deepStrictEqual(report.findings, [], "the installed core-rules block matches the kit");
});

test("a never-installed home skips the core-rules delivery checks", () => {
  const { report } = runCheck(["--installs", KIT, FRESH_HOME, ABSENT_HOME]);
  assert.deepStrictEqual(
    report.findings.map((finding) => finding.detail),
    ["no kit markers — never installed", "no kit markers — never installed"],
    "a markerless home keeps its one line instead of per-item delivery findings",
  );
});

test("a report over 64 KB parses when read through a pipe, not only from a file", () => {
  const target = openSync(VOLUME_REPORT, "w");
  try {
    const redirected = spawnSync(process.execPath, [SCRIPT, ...VOLUME_ARGS], {
      stdio: ["ignore", target, "ignore"],
    });
    assert.strictEqual(redirected.status, 0, "the file-redirected volume run must exit 0");
  } finally {
    closeSync(target);
  }
  const fileBytes = statSync(VOLUME_REPORT).size;
  assert.ok(
    fileBytes > PIPE_BUFFER_BYTES,
    `the volume fixture must exceed the 64 KB pipe buffer to be a real test (got ${fileBytes})`,
  );

  const piped = spawnSync(process.execPath, [SCRIPT, ...VOLUME_ARGS], {
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: MAX_BUFFER_BYTES,
  });
  assert.strictEqual(piped.status, 0, "the piped volume run must exit 0");
  assert.strictEqual(piped.stdout.length, fileBytes, "piped report size must match the file-redirected size");
  const report: Report = JSON.parse(piped.stdout.toString("utf8"));
  assert.strictEqual(
    report.scanned,
    VOLUME_TASKS,
    "a report larger than the pipe buffer must survive the pipe intact",
  );
});

test("an early-closing reader does not turn into a non-zero exit", async () => {
  const reader = spawn("head", ["-c", String(EARLY_READER_BYTES)], { stdio: ["pipe", "ignore", "ignore"] });
  assert.ok(reader.stdin, "the early-closing reader must expose a piped stdin");

  const subject = spawn(process.execPath, [SCRIPT, ...VOLUME_ARGS], {
    stdio: ["ignore", reader.stdin, "ignore"],
  });
  const [code, signal] = await once(subject, "exit");
  reader.stdin.destroy();
  assert.deepStrictEqual(
    [code, signal],
    [0, null],
    "a reader that closes the pipe early must leave the exit status at 0",
  );
});

describe("two roots sharing slugs, scanned once", () => {
  let duplicatesRun: CheckRun;
  before(() => {
    duplicatesRun = runCheck(DUP_ARGS);
  });

  test("a slug in two roots reports once per colliding folder, not once per collision", () => {
    const { report } = duplicatesRun;
    assert.strictEqual(findingCount(report, "duplicate-slug"), 6, "duplicate-slug finding count");
  });

  test("each side of a collision is actionable from its own finding", () => {
    const { report } = duplicatesRun;
    assert.strictEqual(
      findingDetail(report, "duplicate-slug", "dup-a/add-csv-export"),
      `slug "add-csv-export" also at ${join(DUP_B, "add-csv-export")}`,
      "active/active collision detail names the peer by absolute path",
    );
    assert.strictEqual(
      findingDetail(report, "duplicate-slug", "dup-b/add-csv-export"),
      `slug "add-csv-export" also at ${join(DUP_A, "add-csv-export")}`,
      "the peer's own finding names it back",
    );
  });

  test("duplicate-slug sees archived folders, because a bare slug still falls back into Archive/", () => {
    const { report } = duplicatesRun;
    assert.strictEqual(
      findingDetail(report, "duplicate-slug", "dup-a/only-here"),
      `slug "only-here" also at ${join(DUP_B, "Archive", "only-here")} (archived)`,
      "an archived peer is reported and labelled archived",
    );
    assert.strictEqual(
      findingDetail(report, "duplicate-slug", "dup-b/Archive/only-here"),
      `slug "only-here" (archived) also at ${join(DUP_A, "only-here")}`,
      "the archived folder gets its own finding despite the archive exemption",
    );
  });

  test("duplicate-slug sees backlogged folders, because a bare slug still falls back into Backlog/", () => {
    const { report } = duplicatesRun;
    assert.strictEqual(
      findingDetail(report, "duplicate-slug", "dup-a/parked-too"),
      `slug "parked-too" also at ${join(DUP_B, "Backlog", "parked-too")} (backlogged)`,
      "a backlogged peer is reported and labelled backlogged",
    );
    assert.strictEqual(
      findingDetail(report, "duplicate-slug", "dup-b/Backlog/parked-too"),
      `slug "parked-too" (backlogged) also at ${join(DUP_A, "parked-too")}`,
      "the backlogged folder gets its own finding despite the stale exemption",
    );
  });

  test("a globally unique slug stays silent", () => {
    const { report } = duplicatesRun;
    assert.strictEqual(
      findingDetail(report, "duplicate-slug", "dup-a/unique-a"),
      "",
      "a slug unique to its root is not reported",
    );
    assert.strictEqual(
      findingDetail(report, "duplicate-slug", "dup-b/unique-b"),
      "",
      "a slug unique to the other root is not reported",
    );
  });
});

test("a root whose slugs are all distinct stays silent, with no cross-root state leaking in", () => {
  const { report } = runCheck([DUP_A]);
  assert.strictEqual(
    findingCount(report, "duplicate-slug"),
    0,
    "single-root run reports no duplicate-slug",
  );
});

test("two area directories of one root collide — uniqueness is global, not per-parent", () => {
  const { report } = runCheck([DUP_C]);
  assert.strictEqual(
    findingCount(report, "duplicate-slug"),
    2,
    "nested same-root collision finding count",
  );
  assert.strictEqual(
    findingDetail(report, "duplicate-slug", "dup-c/area-a/nested-dup"),
    `slug "nested-dup" also at ${join(DUP_C, "area-b", "nested-dup")}`,
    "a within-root collision names its peer",
  );
});

describe("a root of grouping directories, scanned once", () => {
  let groupsRun: CheckRun;
  before(() => {
    groupsRun = runCheck(GROUPS_ARGS);
  });

  test("a root of grouping directories scans its task leaves and reports nothing about the groups", () => {
    const { report, stderr } = groupsRun;
    assert.strictEqual(stderr, "", "a readable group tree must produce no warnings");
    assert.strictEqual(
      report.scanned,
      3,
      "scanned counts the active, archived, and parked leaves — never the four groups above them",
    );
    assert.deepStrictEqual(
      report.findings.map((entry) => entry.path).filter((path) => !path.endsWith("-leaf")),
      [],
      "a directory holding only a group file raises no finding of its own",
    );
    assert.strictEqual(findingCount(report, "nested-task"), 0, "a correctly spelled group tree hides no task folder");
  });

  test("a group file dropped straight into a nested Archive/ or Backlog/ makes no task and no finding", () => {
    const { report } = groupsRun;
    for (const container of [
      "groups/product/backend/empty/Archive",
      "groups/product/backend/empty/Backlog",
    ]) {
      assert.deepStrictEqual(
        report.findings.filter((entry) => entry.path === container),
        [],
        `${container} carries a group file and is still not a task folder`,
      );
    }
    assert.strictEqual(report.scanned, 3, "the two decoy group files add no task folder to the walk");
  });

  test("a task archived inside a nested group is counted and exempt from every check but duplicate-slug", () => {
    const { report } = groupsRun;
    assert.deepStrictEqual(
      report.findings.filter(
        (entry) => entry.path === "groups/product/backend/empty/Archive/archived-leaf",
      ),
      [],
      "a done leaf well past the stale window raises neither stale nor done-unarchived once archived",
    );
  });

  test("a backlogged task inside a nested group is exempt from stale alone", () => {
    const { report } = groupsRun;
    assert.strictEqual(findingCount(report, "stale"), 0, "a parked leaf past the stale window is exempt");
    assert.deepStrictEqual(
      findingDetails(report, "started-in-backlog", "groups/product/backend/empty/Backlog/parked-leaf"),
      ["executing, parked in Backlog/ — a parked task must be unstarted"],
      "the same leaf is still judged by the checks the backlog does not exempt",
    );
  });
});

describe("a near-miss group, scanned once", () => {
  let nearMissRun: CheckRun;
  before(() => {
    nearMissRun = runCheck(NEAR_MISS_ARGS);
  });

  test("a group holding a CONTEXT.md instead of a GROUP_CONTEXT.md is named with the task folders it hides", () => {
    const { report } = nearMissRun;
    assert.strictEqual(report.scanned, 1, "the near-miss group is the only folder the walk claims");
    assert.strictEqual(
      findingDetail(report, "nested-task", "groups-near-miss/product"),
      "claimed as a task folder, hiding the task folders beneath it: groups-near-miss/product/Archive/hidden-archived, groups-near-miss/product/backend/hidden-leaf",
      "the finding names every hidden task folder beneath the claimed one",
    );
  });

  test("a role file misfiled into a container under a claim never makes the container the hidden task", () => {
    const { report } = nearMissRun;
    const hidden = findingDetail(report, "nested-task", "groups-near-miss/product")
      .replace("claimed as a task folder, hiding the task folders beneath it: ", "")
      .split(", ");
    assert.ok(
      hidden.includes("groups-near-miss/product/Archive/hidden-archived"),
      "the descent walks through the container to the task folder beneath it",
    );
    assert.ok(
      !hidden.includes("groups-near-miss/product/Archive"),
      "the container is tested before the recognition set, so its own CONTEXT.md never claims it",
    );
  });
});

test("a claimed folder under Archive/ is still named with the task folders it hides", () => {
  const { report } = runCheck(ARCHIVED_NEAR_MISS_ARGS);
  assert.strictEqual(report.scanned, 1, "the archived near-miss group is the only folder the walk claims");
  assert.strictEqual(
    findingDetail(report, "nested-task", "groups-archived-near-miss/Archive/product"),
    "claimed as a task folder, hiding the task folders beneath it: groups-archived-near-miss/Archive/product/backend/hidden-leaf",
    "the archived exemption does not reach nested-task — a claim hides the folders beneath it wherever it sits",
  );
  assert.deepStrictEqual(
    report.findings
      .filter((entry) => entry.path === "groups-archived-near-miss/Archive/product")
      .map((entry) => entry.check),
    ["nested-task"],
    "every other check still exempts the folder, well past the stale window as it is",
  );
});

test("a task under a group inside Backlog/ is parked by nothing, while one directly under it is", () => {
  const { report } = runCheck([GROUPS_DEEP_BACKLOG]);
  assert.deepStrictEqual(
    findingDetails(report, "started-in-backlog", "groups-deep-backlog/Backlog/deeper/grouped-leaf"),
    [],
    "a group between the container and the task leaves the task's immediate parent an ordinary group",
  );
  assert.deepStrictEqual(
    report.findings.filter((entry) => entry.check === "stale").map((entry) => entry.path),
    ["groups-deep-backlog/Backlog/deeper/grouped-leaf"],
    "the grouped leaf is executing and past the window, and no backlog exemption reaches it",
  );
  assert.deepStrictEqual(
    findingDetails(report, "started-in-backlog", "groups-deep-backlog/Backlog/parked-leaf"),
    ["executing, parked in Backlog/ — a parked task must be unstarted"],
    "the immediate-parent position is still the parked one",
  );
});

test("a slug repeated in two groups of one root is reported per folder, each keeping its root", () => {
  const { report } = runCheck([GROUPS_DUP]);
  assert.strictEqual(report.scanned, 2, "both group leaves are walked");
  assert.strictEqual(findingCount(report, "duplicate-slug"), 2, "one finding per colliding folder");
  assert.strictEqual(
    findingDetail(report, "duplicate-slug", "groups-dup/alpha/shared-leaf"),
    `slug "shared-leaf" also at ${join(GROUPS_DUP, "beta", "shared-leaf")}`,
    "a collision across two groups names its peer by absolute path",
  );
  assert.deepStrictEqual(
    findingRoots(report, "duplicate-slug", "groups-dup/beta/shared-leaf"),
    [GROUPS_DUP],
    "each finding carries the root its folder was walked from",
  );
});

test("a repeated root does not collide with itself", () => {
  const { report: repeated } = runCheck([DUP_C, DUP_C]);
  assert.strictEqual(repeated.scanned, 2, "a repeated root is walked once");
  assert.strictEqual(
    findingCount(repeated, "duplicate-slug"),
    2,
    "a repeated root does not double the collision findings",
  );
});

test("the innermost supplied root owns placement and citations in either argument order", () => {
  const outer = join(TEST_ROOT, "overlap");
  const inner = join(outer, "Backlog");
  const alias = join(TEST_ROOT, "backlog-alias");
  writeTaskFolder(join(inner, "done"), DONE_PLAN);
  writeTaskFolder(join(inner, "active"), EXECUTING_PLAN + "\n[peer](/done/plan.md)\n");
  writeTaskFolder(join(inner, "Backlog", "parked"), EXECUTING_PLAN);
  writeTaskFolder(join(outer, "sibling"), DONE_PLAN);
  symlinkSync(inner, alias);
  for (const roots of [[outer, inner, alias], [inner, alias, outer]]) {
    const { report } = runCheck(roots);
    assert.strictEqual(report.scanned, 4);
    assert.strictEqual(findingDetail(report, "done-unarchived", "Backlog/done"), "done, outside Archive/");
    assert.deepStrictEqual(findingRoots(report, "done-unarchived", "Backlog/done"), [inner]);
    assert.deepStrictEqual(findingRoots(report, "done-unarchived", "overlap/sibling"), [outer]);
    assert.deepStrictEqual(
      report.findings.filter(({ check }) => check === "started-in-backlog").map(({ path }) => path),
      ["Backlog/Backlog/parked"],
    );
    assert.strictEqual(findingCount(report, "duplicate-slug"), 0);
    assert.strictEqual(findingCount(report, "dead-citation"), 0);
    assert.match(findingDetail(report, "citation-form", "Backlog/active"), /cite task `done` by its bare slug/);
  }
});

test("citations cross a symlinked inner root in either direction and argument order", () => {
  const outer = join(TEST_ROOT, "citation-stores");
  const inner = join(outer, "nested");
  const alias = join(TEST_ROOT, "inner-alias");
  writeTaskFolder(join(inner, "local"), TO_DO_PLAN + "\n[peer](../../peer/plan.md)\n");
  writeTaskFolder(join(outer, "peer"), TO_DO_PLAN +
    "\n[local](../nested/local/plan.md)\n[group](../nested/group/DECISIONS.md)\n[alias](./store/local/plan.md)\n");
  mkdirSync(join(inner, "group"));
  writeFileSync(join(inner, "group", "DECISIONS.md"), "");
  symlinkSync(inner, alias);
  symlinkSync(alias, join(outer, "peer", "store"));
  for (const roots of [[outer, alias], [alias, outer]]) {
    const { report } = runCheck(roots);
    assert.strictEqual(report.scanned, 2);
    assert.strictEqual(findingCount(report, "dead-citation"), 0);
    assert.deepStrictEqual(findingRoots(report, "citation-form", "inner-alias/local"), [alias]);
    assert.deepStrictEqual(findingDetails(report, "citation-form", "inner-alias/local"), [
      "plan.md: cross-folder link ../../peer/plan.md — cite task `peer` by its bare slug (plan.md)",
    ]);
    assert.deepStrictEqual(findingRoots(report, "citation-form", "citation-stores/peer"), [outer, outer, outer]);
    assert.deepStrictEqual(findingDetails(report, "citation-form", "citation-stores/peer"), [
      "plan.md: cross-folder link ../nested/local/plan.md — cite task `local` by its bare slug (plan.md)",
      `plan.md: cross-folder link ../nested/group/DECISIONS.md — cite group/DECISIONS.md as plain text in the root ${alias}`,
      "plan.md: cross-folder link ./store/local/plan.md — cite task `local` by its bare slug (plan.md)",
    ]);
  }
});

test("citation ownership stops at a registered store inside an outer task", () => {
  const outer = join(TEST_ROOT, "claimed-store");
  const owner = join(outer, "owner");
  const inner = join(owner, "store");
  writeTaskFolder(owner);
  writeTaskFolder(join(inner, "reader"), TO_DO_PLAN + "\n[decision](../DECISIONS.md)\n");
  writeFileSync(join(inner, "DECISIONS.md"), "");

  const { report } = runCheck([outer, inner]);
  assert.deepStrictEqual(findingDetails(report, "citation-form", "store/reader"), [
    "plan.md: cross-folder link ../DECISIONS.md — cite DECISIONS.md as plain text",
  ]);
});

test("citation ownership at a task that also serves as a store follows the target file", () => {
  const outer = join(TEST_ROOT, "dual-purpose");
  const inner = join(outer, "nested-store");
  writeTaskFolder(inner, TO_DO_PLAN + "\n[self](../nested-store/legacy.spec.md)\n");
  writeFileSync(join(inner, "legacy.spec.md"), "");
  writeFileSync(join(inner, "history.md"), "");
  mkdirSync(join(inner, "group"));
  writeFileSync(join(inner, "group", "DECISIONS.md"), "");
  writeTaskFolder(join(outer, "peer"), TO_DO_PLAN + [
    "",
    "[group](../nested-store/group/DECISIONS.md)",
    "[plan](../nested-store/plan.md)",
    "[history](../nested-store/history.md)",
  ].join("\n"));

  const { report } = runCheck([inner, outer]);
  assert.deepStrictEqual(findingDetails(report, "citation-form", "dual-purpose/nested-store"), [
    "plan.md: cross-folder link ../nested-store/legacy.spec.md — cite ./legacy.spec.md inside this folder",
  ]);
  assert.deepStrictEqual(findingDetails(report, "citation-form", "dual-purpose/peer"), [
    `plan.md: cross-folder link ../nested-store/group/DECISIONS.md — cite group/DECISIONS.md as plain text in the root ${inner}`,
    "plan.md: cross-folder link ../nested-store/plan.md — cite task `nested-store` by its bare slug (plan.md)",
    "plan.md: cross-folder link ../nested-store/history.md — cite task `nested-store` by its bare slug (history.md)",
  ]);
});

test("finished-task findings describe current locations even when Archive is another store", () => {
  const store = join(TEST_ROOT, "finished-locations");
  const archive = join(store, "Archive");
  writeTaskFolder(join(store, "finished"), DONE_PLAN);
  writeTaskFolder(join(store, "Backlog", "parked"), DONE_PLAN);
  writeTaskFolder(join(archive, "inner"), DONE_PLAN);

  const { report } = runCheck([store, archive]);
  assert.strictEqual(findingCount(report, "done-unarchived"), 3);
  assert.strictEqual(findingDetail(report, "done-unarchived", "finished-locations/finished"), "done, outside Archive/");
  assert.strictEqual(findingDetail(report, "done-unarchived", "finished-locations/Backlog/parked"), "done, parked in Backlog/");
  assert.strictEqual(findingDetail(report, "done-unarchived", "Archive/inner"), "done, outside Archive/");
});

test("a supplied root below a pruned or claimed directory is scanned independently", () => {
  const outer = join(TEST_ROOT, "pruned-roots");
  const dotted = join(outer, ".hidden", "store");
  const claimed = join(outer, "task");
  const underTask = join(claimed, "store");
  const roleBearingRoot = join(outer, "role-bearing");
  writeTaskFolder(claimed, DONE_PLAN);
  writeTaskFolder(roleBearingRoot, DONE_PLAN);
  writeTaskFolder(join(roleBearingRoot, "child"));
  for (const inner of [dotted, underTask]) writeTaskFolder(join(inner, "done"), DONE_PLAN);
  const alias = join(TEST_ROOT, "role-bearing-alias");
  symlinkSync(roleBearingRoot, alias);
  const { report } = runCheck([outer, dotted, underTask, alias]);
  assert.strictEqual(report.scanned, 5);
  assert.deepStrictEqual(findingRoots(report, "done-unarchived", "store/done"), [dotted, underTask]);
  for (const name of ["task", "role-bearing"]) {
    const path = `pruned-roots/${name}`;
    assert.deepStrictEqual(findingRoots(report, "done-unarchived", path), [outer]);
    assert.strictEqual(findingDetail(report, "done-unarchived", path), "done, outside Archive/");
  }
  assert.strictEqual(findingCount(report, "duplicate-slug"), 2);
  assert.strictEqual(findingCount(report, "nested-task"), 0);
});

test("two case-spellings of one root are one root", (t: TestContext) => {
  if (!isDirectory(CASE_PROBE_RESPELLED)) {
    t.skip("the root case-collision case needs a case-insensitive volume");
    return;
  }
  const { report } = runCheck([DUP_C, DUP_C_RESPELLED]);
  assert.strictEqual(report.scanned, 2, "a root respelled in another case is walked once");
  assert.strictEqual(
    findingCount(report, "duplicate-slug"),
    2,
    "a case-respelled root adds no self-collision",
  );
  assert.strictEqual(report.unreadable, 0, "both spellings resolve, so neither is a coverage gap");
});

test("a rejected flag value re-enters the roots only when it names something on disk", () => {
  const { report: afterValuelessFlag } = runCheck(["--stale-days", STORE]);
  assert.strictEqual(afterValuelessFlag.scanned, 13, "a root spelled after a valueless flag is still walked");
  assert.strictEqual(
    afterValuelessFlag.unreadable,
    0,
    "the root a valueless flag would have swallowed is not a coverage gap",
  );

  const { report: afterJunkValue } = runCheck(["--stale-days", "20KB", STORE]);
  assert.strictEqual(afterJunkValue.scanned, 13, "a malformed flag value leaves the roots after it alone");
  assert.strictEqual(
    afterJunkValue.unreadable,
    0,
    "a malformed flag value is not reported as store the sweep did not see",
  );

  const { report: afterEmptyValue } = runCheck(["--task-max-kb", "", STORE]);
  assert.strictEqual(
    afterEmptyValue.scanned,
    13,
    "an empty --task-max-kb value does not add the process directory as a root",
  );
  assert.strictEqual(afterEmptyValue.unreadable, 0, "an empty --task-max-kb value is not a coverage gap");
});

test("an unknown option's whole-number value is dropped unless it names something on disk", () => {
  const cwd = join(TEST_ROOT, "unknown-option-cwd");
  mkdirSync(join(cwd, "7", "numbered-task"), { recursive: true });
  writeFileSync(join(cwd, "7", "numbered-task", "plan.md"), TO_DO_PLAN);

  const afterAbsentNumber = runCheck(["--made-up-kb", "2", STORE], cwd);
  assert.ok(
    afterAbsentNumber.stderr.split("\n").includes("[health-check] ignoring unknown option --made-up-kb and its value 2"),
    "the warning names the value it drops",
  );
  assert.strictEqual(afterAbsentNumber.report.scanned, 13, "the dropped value adds no root");
  assert.strictEqual(
    afterAbsentNumber.report.unreadable,
    0,
    "the dropped value is not reported as store the sweep did not see",
  );

  const afterExistingNumber = runCheck(["--made-up-kb", "7", STORE], cwd);
  assert.ok(
    afterExistingNumber.stderr.split("\n").includes("[health-check] ignoring unknown option --made-up-kb"),
    "an option followed by a path on disk is ignored alone",
  );
  assert.strictEqual(afterExistingNumber.report.scanned, 14, "a whole number naming a directory is still walked");
  assert.strictEqual(afterExistingNumber.report.unreadable, 0, "the walked number root is not a coverage gap");
});

test("a value that can never be a value is never consumed", () => {
  const { report } = runCheck(["--stale-days", "--installs", KIT, FRESH_HOME]);
  assert.strictEqual(
    findingCount(report, "install-drift"),
    1,
    "a flag spelled where a flag value belongs still reaches the argument walk",
  );
  assert.strictEqual(
    findingDetail(report, "install-drift", ".claude"),
    "no kit markers — never installed",
    "the install probe runs as asked rather than degrading to a task walk",
  );
});

test("a missing root argument still emits parseable JSON and warns on stderr", () => {
  const { report, stderr } = runCheck([]);
  assert.strictEqual(findingCount(report), 0, "finding count with no root given");
  assert.strictEqual(report.scanned, 0, "scanned count with no root given");
  assert.ok(stderr.length > 0, "a missing root argument must warn on stderr");
});

test("health reports a Status-headed task history only as a goal scan gap and ignores history-only folders", () => {
  const root = join(TEST_ROOT, "history-store");
  const live = join(root, "live");
  const historyOnly = join(root, "history-only");
  mkdirSync(live, { recursive: true });
  mkdirSync(historyOnly);
  writeFileSync(join(live, "goals.md"), "## Goals\n- G1 — expected result\n");
  writeFileSync(join(live, "plan.md"), "**Status:** to-do\n");
  const before = runCheck([root]);
  const history = "**Status:** published\n**Published:** [historical](https://history.invalid)\n- G999 — [missing](./missing.md)\n" + "x".repeat(100 * 1024);
  writeFileSync(join(live, "history.md"), history);
  writeFileSync(join(historyOnly, "history.md"), history);
  assert.strictEqual(before.report.scanned, 1);
  const after = runCheck([root]);
  assert.deepStrictEqual(findingDetails(after.report, "goal-id", "history-store/live"), ["incomplete-reference-scan in history.md"]);
  assert.deepStrictEqual({ ...after, report: { ...after.report, findings: after.report.findings.filter((entry) => entry.check !== "goal-id") } }, before);
});

test("health skips contents of the observations ledger but counts its file size", () => {
  const root = join(TEST_ROOT, "ledger-store");
  const task = join(root, "active");
  mkdirSync(task, { recursive: true });
  writeFileSync(join(task, "goals.md"), "## Goals\n- G1 — first\n");
  writeFileSync(join(task, "plan.md"), "**Status:** to-do\n## Scope\n- delivered: G1\n");
  const before = runCheck([root]).report;
  writeFileSync(join(task, "observations.md"), "- G999 — [missing](./missing.md)\n" + "x".repeat(100 * 1024));
  const after = runCheck([root]).report;
  assert.strictEqual(findingCount(after, "goal-id"), findingCount(before, "goal-id"));
  assert.strictEqual(findingCount(after, "dead-citation"), findingCount(before, "dead-citation"));
  assert.strictEqual(findingCount(after, "oversized-task"), 1);
});
