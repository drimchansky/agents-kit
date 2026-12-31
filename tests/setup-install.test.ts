import "./fixtures/compile-cache.ts";
import { CLAUDE_EVENTS, CLAUDE_START, CODEX_EVENTS, legacyWatchdog } from "./fixtures/watchdog/hooks.ts";
import { createLimiter, deadPid, exec, testAlive } from "./fixtures/process.ts";
import assert from "node:assert";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, join, relative, resolve, sep } from "node:path";
import { after, before, describe, test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { configDeclaresHooks, mergeHookJson } from "../setup.ts";

const TESTS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_DIR = resolve(TESTS_DIR, "..");
const SETUP = join(REPO_DIR, "setup.ts");
const HEALTH_CHECK = join(REPO_DIR, "scripts", "health-check.ts");
const SCRIPTS_DIR = "agents-kit";
const SCRIPTS_SOURCES: readonly string[] = ["agents", join("references", "hooks"), "scripts"];
const SCRIPTS_STAGING_PREFIX = ".agents-kit-scripts.staging.";
const REFERENCES_STAGING_PREFIX = ".agents-kit-references.staging.";
const SKILL_STAGING_PREFIX = ".agents-kit-staging.";
const CHANGES_FIXTURE = join(TESTS_DIR, "fixtures", "setup-install", "changes.ts");
const AGENTS_DIR = join(REPO_DIR, "agents");
const ANTIGRAVITY_AGENTS_DIR = join(REPO_DIR, "antigravity", "agents");
const NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ""} --disable-warning=ExperimentalWarning`;
const MARKER = ".agents-kit";
const CORE_RULES_MARKER = ".agents-kit-core-rules";
const AGENT_MARKER_PREFIX = ".agents-kit-";
const CONFIG_VERDICT = /[✓⚠] config/;
const WARNED_CONFIG = "⚠ config";
const CUSTOM_AGENT_ERROR = /malformed agent|agent role definition|custom[- ]agent.*(error|invalid|malformed)/i;
const TOML_INTERPRETERS: readonly string[] = [
  "python3",
  "python3.14",
  "python3.13",
  "python3.12",
  "python3.11",
];

const TEST_ROOT_PREFIX = join(tmpdir(), "agents-kit-setup-install.");
const TEST_ROOT = mkdtempSync(TEST_ROOT_PREFIX);
const OPERATOR_HOME = resolve(homedir());
const RULE_FILE = "agents-kit-core-rules.md";
const ANTIGRAVITY_RULE_FRONTMATTER =
  "---\ntrigger: always_on\ndescription: \"Always-on core rules for agents-kit.\"\n---\n\n";
const CODEX_BLOCK_NOTE =
  "The rules below are agents-kit's `CORE_RULES.md`. When a file cites `CORE_RULES.md`, use them, and read the file only to edit, review, or compare it. A `<skill>` block whose path is under `~/.codex/skills/` holds that skill's full `SKILL.md`. Follow it without reading the file again, until a compaction removes it. When `spawn_agent` offers `fork_turns`, pass `\"none\"` in every call for an agent that agents-kit installs in `~/.codex/agents/`. The default, `\"all\"`, copies the whole conversation into the agent.\n\n";
const REPO_REFERENCES_TARGET = "../../references";
const ANTIGRAVITY_REFERENCES_TARGET = "../../../../.local/share/agents-kit/references";
const LINKED_CONFIG_REFERENCES_TARGET = "../../../.local/share/agents-kit/references";
const LINKED_CONFIG_DIR = "ag-config";
const ANTIGRAVITY_RULE_LIMIT = 24_000;
const RULE_FILE_SKIP = `  skipped (not kit-managed): rules/${RULE_FILE}`;
const USER_RULE_FILE = "user-owned Claude rule file\n";
const USER_ANTIGRAVITY_RULE_FILE = "user-owned Antigravity rule file\n";
const HOOK_EVENT = "SubagentStart";
const HOOK_MATCHER = "^(Explore|Plan)$";
const HOOK_TOKEN = "agents-kit-core-rules";
const HOOK_CONTEXT_LIMIT = 10_000;
const PRE_COMPACT_EVENT = "PreCompact";
const SESSION_EVENT = "SessionStart";
const LISTINGS_EVENT = "PreToolUse";
const COMPACTION_TRIGGERS: readonly string[] = ["manual", "auto"];
const SUMMARY_REFERENCE = join("references", "workflow", "compaction-summary.md");
const COORDINATOR_PAGE = join("references", "workflow", "orchestrators.md");
const coordinatorReminder = (hostHome: string): string =>
  `If another session tasked you, or the user has you orchestrate or task other sessions, read ${join(hostHome, COORDINATOR_PAGE)} in full again before your next step, even if the summary says you read it.`;
const HOOK_SKIP = "Skipping the kit hooks: ";
const SPLIT_HOOKS_NOTICE = "config.toml also declares hooks";
const MOVED_HOOKS_NOTICE = "Setup moved ";
const USER_RULE_READER = `cat ~/.claude/rules/${HOOK_TOKEN}.md`;
const USER_SUMMARY_READER = `cat ~/.claude/${SUMMARY_REFERENCE}`;
const INVALID_SETTINGS_TEXT = '{\n  "model": "opus",\n';
const MISSHAPEN_SETTINGS_TEXT = '{\n  "hooks": {\n    "SubagentStart": {\n      "matcher": "Explore"\n    }\n  }\n}\n';
const MISSHAPEN_PRE_COMPACT_TEXT = '{\n  "hooks": {\n    "SubagentStart": [],\n    "PreCompact": "echo user-compact"\n  }\n}\n';
const SYNCED_CODEX_LINE = "Synced user line without a trailing newline.";
const BLOCK_START = "<!-- agents-kit:core-rules:start -->";
const BLOCK_END = "<!-- agents-kit:core-rules:end -->";
const CODEX_BLOCK = `${BLOCK_START}\n${CODEX_BLOCK_NOTE}${readFileSync(join(REPO_DIR, "CORE_RULES.md"), "utf8")}${BLOCK_END}`;
const NOTELESS_CODEX_BLOCK = CODEX_BLOCK.replace(CODEX_BLOCK_NOTE, "");
const BLOCK_SKIP = "Skipping the core-rules block: ";
const USER_CODEX_LINE = "Prefer the user's own Codex instruction.\n";
const USER_CODEX_HEAD = "# User instructions\n\nKeep this line above the kit block.\n\n";
const USER_CODEX_TAIL = "\nKeep this line below the kit block.\n";
const STALE_CODEX_BLOCK = `${BLOCK_START}\n${CODEX_BLOCK_NOTE}stale core rules\n${BLOCK_END}`;
const UNMATCHED_MARKER_TEXT = `${USER_CODEX_LINE}${BLOCK_START}\nan unterminated kit block\n${USER_CODEX_TAIL}${STALE_CODEX_BLOCK}\n`;
const REVERSED_MARKER_TEXT = `${USER_CODEX_HEAD}${BLOCK_END}\n${USER_CODEX_LINE}${BLOCK_START}\n${USER_CODEX_TAIL}`;
const RULE_SKIP = "Skipping the rule file: ";
const RULES_FILE_TEXT = "user file where the rules directory belongs\n";

interface HookCommand {
  readonly type: string;
  readonly command: string;
}

interface HookEntry {
  readonly matcher?: string;
  readonly hooks: readonly HookCommand[];
}

interface ClaudeSettings {
  readonly hooks?: Readonly<Record<string, readonly HookEntry[]>>;
  readonly [key: string]: unknown;
}

const commandEntry = (command: string, matcher?: string): HookEntry => ({
  ...(matcher === undefined ? {} : { matcher }),
  hooks: [{ type: "command", command }],
});
const USER_SUBAGENT_ENTRY = commandEntry("echo user-subagent", "general-purpose");
const USER_PLAN_ENTRY = commandEntry("echo user-plan", "Plan");
const USER_RULE_READER_ENTRY = commandEntry(USER_RULE_READER, "general-purpose");
const USER_EXPLORE_HOOK: HookCommand = { type: "command", command: "echo user-explore" };
const USER_MANUAL_COMPACT_ENTRY = commandEntry("echo user-manual-compact", "manual");
const USER_AUTO_COMPACT_ENTRY = commandEntry("echo user-auto-compact", "auto");
const USER_SUMMARY_READER_ENTRY = commandEntry(USER_SUMMARY_READER);
const USER_COMPACT_HOOK: HookCommand = { type: "command", command: "echo user-compact" };
const USER_START = commandEntry("echo user-start", "startup");
const USER_RESUME = commandEntry("echo user-resume", "resume");
const USER_PRE_TOOL_ENTRY = commandEntry("echo user-pre-tool", "Bash");
const USER_SETTINGS: ClaudeSettings = {
  model: "opus",
  permissions: { allow: ["Bash(git status)"], deny: [] },
  hooks: {
    PreToolUse: [USER_PRE_TOOL_ENTRY],
    SubagentStart: [USER_SUBAGENT_ENTRY, USER_PLAN_ENTRY],
    PreCompact: [USER_MANUAL_COMPACT_ENTRY],
    Stop: [commandEntry("echo user-stop")],
  },
  statusLine: { type: "command", command: "echo user-status" },
};
const SYNCED_USER_SETTINGS: ClaudeSettings = {
  theme: "dark",
  hooks: { Stop: [commandEntry("echo synced-stop")] },
};
const CONFLICT_ENTRIES: readonly string[] = [
  ".claude",
  join(".claude", "references"),
  join(".claude", "references", "user.txt"),
  ".codex",
  join(".codex", "CORE_RULES.md"),
  ".local",
  join(".local", "share"),
  join(".local", "share", "agents-kit"),
  join(".local", "share", "agents-kit", "CORE_RULES.md"),
];

const USER_LINK_SKILL = "user-owned linked skill\n";
const LINKED_ENTRY_NAME = "linked-fixture";
const LINKED_ENTRY_SKILL = "user-owned skill reached through a link\n";
const RETIRED_SKILL = "retired-fixture";
const USER_RETIRED_SKILL = "user-owned retired-name skill\n";
const USER_LIVE_SKILL = "user-owned live-name skill\n";
const USER_CLAUDE_EXECUTOR = "user-owned Claude executor\n";
const USER_CODEX_EXECUTOR = "user-owned Codex executor\n";
const USER_ANTIGRAVITY_EXECUTOR = "user-owned Antigravity executor\n";
const UNRELATED_CLAUDE_AGENT = "unrelated Claude agent\n";
const UNRELATED_CODEX_AGENT = "unrelated Codex agent\n";
const UNRELATED_ANTIGRAVITY_AGENT = "unrelated Antigravity agent\n";
const USER_CLAUDE_REFERENCE = "user-owned Claude references\n";
const USER_CODEX_CORE_RULES = "user-owned Codex core rules\n";
const USER_ANTIGRAVITY_CORE_RULES = "user-owned Antigravity core rules\n";
const USER_ANTIGRAVITY_SHARED_FILE = "user-owned file at Antigravity shared root\n";
const USER_ANTIGRAVITY_SHARED_TARGET = "user-owned file inside linked Antigravity shared root\n";
const USER_ANTIGRAVITY_LEGACY_REFERENCE = "user-owned legacy Antigravity reference\n";
const USER_SCRIPT = "user-owned file where setup puts the scripts\n";
const COMMONJS_PACKAGE = '{ "type": "commonjs" }\n';
const USER_ANTIGRAVITY_LEGACY_CORE_RULES_DIR_FILE = "user-owned file inside legacy CORE_RULES.md directory\n";
type PathKind = "absent" | "directory" | "file" | "symlink" | "other";

interface Scenario {
  readonly root: string;
  readonly home: string;
  readonly claude: string;
  readonly codex: string;
  readonly antigravity: string;
  readonly antigravityShared: string;
}

interface SetupRun {
  readonly status: number | null;
  readonly stderr: string;
  readonly log: string;
}

interface SpawnOutput {
  readonly status: number | null;
  readonly stdout: string;
  readonly stdoutBuffer: Buffer;
  readonly stderr: string;
  readonly diagnostic: string;
  readonly error?: Error;
}

interface CleanInstall {
  readonly claudeAgent: readonly string[];
  readonly codexAgent: readonly string[];
  readonly antigravityAgent: readonly string[];
  readonly foreignFormats: readonly string[];
  readonly claudePayload: readonly string[];
  readonly codexPayload: readonly string[];
  readonly antigravityPayload: readonly string[];
  readonly claudeRuleFile: readonly string[];
  readonly codexRuleFile: readonly string[];
  readonly antigravityRuleFile: readonly string[];
  readonly codexBlock: readonly string[];
  readonly claudeBlock: readonly string[];
  readonly antigravityBlock: readonly string[];
  readonly settingsCreated: readonly string[];
  readonly codexSettings: readonly string[];
  readonly codexHooks: readonly string[];
  readonly antigravitySettings: readonly string[];
  readonly hookOutput: readonly string[];
  readonly preCompactOutput: readonly string[];
  readonly unreadableSummary: readonly string[];
  readonly settingsDrift: readonly string[];
  readonly rerun: readonly string[];
}

interface TomlProbe {
  readonly interpreter: string | null;
  readonly status: number | null;
  readonly output: string;
}

interface DoctorProbe {
  readonly available: boolean;
  readonly configLine: string;
  readonly summary: string;
  readonly detail: string;
}

interface ManagedReinstall {
  readonly claudeAgent: readonly string[];
  readonly codexAgent: readonly string[];
  readonly antigravityAgent: readonly string[];
  readonly payload: readonly string[];
  readonly ruleFile: readonly string[];
  readonly antigravityRuleFile: readonly string[];
}

interface PreservedHomes {
  readonly claude: readonly string[];
  readonly codex: readonly string[];
  readonly antigravity: readonly string[];
}

interface CollisionRun {
  readonly skips: number;
  readonly problems: readonly string[];
}

interface LiveNameCollision {
  readonly collision: CollisionRun;
  readonly recovery: readonly string[];
}

interface ExecutorCollision extends PreservedHomes {
  readonly skips: number;
  readonly unrelatedClaude: readonly string[];
  readonly unrelatedCodex: readonly string[];
  readonly unrelatedAntigravity: readonly string[];
  readonly reinstall: CollisionRun;
}

interface OrphanRecovery {
  readonly claudeAgent: readonly string[];
  readonly codexAgent: readonly string[];
  readonly antigravityAgent: readonly string[];
  readonly unrelated: readonly string[];
}

interface RefusedRun extends SetupRun {
  readonly problems: readonly string[];
}

interface UnmarkedAntigravityLegacy extends SetupRun {
  readonly legacy: readonly string[];
  readonly installed: readonly string[];
}

interface AntigravityLegacyCoreRulesDir extends SetupRun {
  readonly legacy: readonly string[];
  readonly installed: readonly string[];
}

interface KitEntries {
  readonly subagent: HookEntry;
  readonly preCompact: HookEntry;
  readonly session: HookEntry;
  readonly codexSession: HookEntry;
}

interface SettingsMerge {
  readonly merged: readonly string[];
  readonly retrust: readonly string[];
  readonly rerun: readonly string[];
  readonly drift: readonly string[];
}

interface NullListMerge {
  readonly merged: readonly string[];
  readonly drift: readonly string[];
}

interface LinkedFiles {
  readonly settings: readonly string[];
  readonly codexHooks: readonly string[];
  readonly codexAgents: readonly string[];
}

interface CodexBlockEdits {
  readonly appended: readonly string[];
  readonly rerun: readonly string[];
  readonly replaced: readonly string[];
  readonly noteAdded: readonly string[];
}

function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) frozen(nested);
    Object.freeze(value);
  }
  return value;
}

function scenarioPaths(name: string): Scenario {
  const root = join(TEST_ROOT, name);
  const home = join(root, "home");
  return {
    root,
    home,
    claude: join(home, ".claude"),
    codex: join(home, ".codex"),
    antigravity: join(home, ".gemini", "config"),
    antigravityShared: join(home, ".local", "share", "agents-kit"),
  };
}

function useScenario(name: string): Scenario {
  const scenario = scenarioPaths(name);
  before(() => {
    mkdirSync(scenario.home, { recursive: true });
  });
  after(() => {
    assert.ok(scenario.root.startsWith(TEST_ROOT + sep), `refusing to remove a scenario outside the test root: ${scenario.root}`);
    rmSync(scenario.root, { recursive: true, force: true });
  });
  return scenario;
}

function hostHomes(scenario: Scenario): readonly string[] {
  return [scenario.claude, scenario.codex, scenario.antigravity];
}

function sharedRoots(scenario: Scenario): readonly string[] {
  return [scenario.claude, scenario.codex, scenario.antigravityShared];
}

function pathKind(path: string): PathKind {
  let stats;
  try {
    stats = lstatSync(path);
  } catch {
    return "absent";
  }
  if (stats.isSymbolicLink()) return "symlink";
  if (stats.isDirectory()) return "directory";
  if (stats.isFile()) return "file";
  return "other";
}

function markerProblems(path: string): string[] {
  return pathKind(path) === "file" ? [] : [`expected ownership marker: ${path}`];
}

function folderMarkerProblems(folder: string): string[] {
  return contentProblems(join(folder, MARKER), basename(folder));
}

function absenceProblems(path: string): string[] {
  const kind = pathKind(path);
  return kind === "absent" ? [] : [`expected path to remain absent: ${path} (found ${kind})`];
}

function copyProblems(source: string, target: string): string[] {
  if (pathKind(target) !== "file") return [`expected file: ${target}`];
  return readFileSync(source).equals(readFileSync(target)) ? [] : [`files differ: ${source} and ${target}`];
}

function contentProblems(path: string, expected: string): string[] {
  if (pathKind(path) !== "file") return [`expected a preserved file at ${path} (found ${pathKind(path)})`];
  const actual = readFileSync(path, "utf8");
  return actual === expected ? [] : [`${path} was rewritten as ${JSON.stringify(actual)}`];
}

function entryNames(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name !== MARKER)
    .sort();
}

function treeProblems(
  source: string,
  target: string,
  rewriteLink?: (sourceLink: string, rel: string) => string,
  rel = "",
): string[] {
  const sourceKind = pathKind(source);
  const targetKind = pathKind(target);
  if (sourceKind !== targetKind) return [`${target} is ${targetKind} where ${source} is ${sourceKind}`];
  switch (sourceKind) {
    case "symlink": {
      const expected = rewriteLink ? rewriteLink(readlinkSync(source), rel) : readlinkSync(source);
      return expected === readlinkSync(target)
        ? []
        : [`symlink target differs: ${target} points at ${readlinkSync(target)} (expected ${expected})`];
    }
    case "file":
      return readFileSync(source).equals(readFileSync(target)) ? [] : [`files differ: ${source} and ${target}`];
    case "directory": {
      const names = new Set([...entryNames(source), ...entryNames(target)]);
      return [...names]
        .sort()
        .flatMap((name) => treeProblems(join(source, name), join(target, name), rewriteLink, rel === "" ? name : join(rel, name)));
    }
    default:
      return [`unsupported entry: ${source}`];
  }
}

function entryList(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: "utf8" }).sort();
}

function unchangedTreeProblems(root: string, expected: readonly string[]): string[] {
  const actual = entryList(root);
  const same = actual.length === expected.length && actual.every((entry, index) => entry === expected[index]);
  return same ? [] : [`${root} holds ${JSON.stringify(actual)} rather than ${JSON.stringify(expected)}`];
}

function skillNames(): string[] {
  return readdirSync(join(REPO_DIR, "skills"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
}

function symlinksUnder(root: string): string[] {
  return entryList(root)
    .map((entry) => join(root, entry))
    .filter((path) => pathKind(path) === "symlink");
}

function agentSources(extension: string, dir = AGENTS_DIR): string[] {
  return readdirSync(dir)
    .filter((name) => !name.startsWith(".") && name.endsWith(`.${extension}`))
    .sort();
}

function agentProblems(hostHome: string, extension: string, dir = AGENTS_DIR): string[] {
  const sources = agentSources(extension, dir);
  if (sources.length === 0) return [`the kit ships no ${relative(REPO_DIR, dir)}/*.${extension} definition to install`];
  return sources.flatMap((sourceName) => [
    ...markerProblems(join(hostHome, "agents", `${AGENT_MARKER_PREFIX}${basename(sourceName, `.${extension}`)}`)),
    ...copyProblems(join(dir, sourceName), join(hostHome, "agents", sourceName)),
  ]);
}

function foreignFormatProblems(scenario: Scenario): string[] {
  return [
    ...agentSources("toml").flatMap((name) => absenceProblems(join(scenario.claude, "agents", name))),
    ...agentSources("md").flatMap((name) => absenceProblems(join(scenario.codex, "agents", name))),
    ...agentSources("toml").flatMap((name) => absenceProblems(join(scenario.antigravity, "agents", name))),
  ];
}

function antigravityLinkRewrite(referencesTarget: string): (sourceLink: string, rel: string) => string {
  return (sourceLink, rel) => (rel === "references" && sourceLink === REPO_REFERENCES_TARGET ? referencesTarget : sourceLink);
}

const antigravitySkillLinkRewrite = antigravityLinkRewrite(ANTIGRAVITY_REFERENCES_TARGET);

function scriptsFolderProblems(sharedRoot: string): string[] {
  const folder = join(sharedRoot, SCRIPTS_DIR);
  if (pathKind(folder) !== "directory") return [`expected a real folder: ${folder} (found ${pathKind(folder)})`];
  return [
    ...folderMarkerProblems(folder),
    ...unchangedListProblems(folder, ["agents", "references", "scripts"]),
    ...unchangedListProblems(join(folder, "references"), ["hooks"]),
    ...SCRIPTS_SOURCES.flatMap((source) => treeProblems(join(REPO_DIR, source), join(folder, source))),
    ...scriptsStagingDirs(sharedRoot).map((path) => `left a staging folder: ${path}`),
  ];
}

function unchangedListProblems(dir: string, expected: readonly string[]): string[] {
  const actual = pathKind(dir) === "directory" ? entryNames(dir) : [];
  return isDeepStrictEqual(actual, expected) ? [] : [`${dir} holds ${JSON.stringify(actual)} rather than ${JSON.stringify(expected)}`];
}

function scriptsStagingDirs(sharedRoot: string): string[] {
  return readdirSync(sharedRoot)
    .filter((name) => name.startsWith(SCRIPTS_STAGING_PREFIX))
    .map((name) => join(sharedRoot, name));
}

function sharedRootPayloadProblems(sharedRoot: string): string[] {
  return [
    ...scriptsFolderProblems(sharedRoot),
    ...markerProblems(join(sharedRoot, CORE_RULES_MARKER)),
    ...copyProblems(join(REPO_DIR, "CORE_RULES.md"), join(sharedRoot, "CORE_RULES.md")),
    ...folderMarkerProblems(join(sharedRoot, "references")),
    ...symlinksUnder(join(REPO_DIR, "references")).map((path) => `references/ must stay symlink-free: ${path}`),
    ...treeProblems(join(REPO_DIR, "references"), join(sharedRoot, "references")),
  ];
}

function installedSkillsProblems(
  hostHome: string,
  sharedRoot: string,
  rewriteLink?: (sourceLink: string, rel: string) => string,
): string[] {
  const problems: string[] = [];
  const expectedRefReal = pathKind(join(sharedRoot, "references")) === "directory"
    ? realpathSync(join(sharedRoot, "references"))
    : null;
  for (const name of skillNames()) {
    const target = join(hostHome, "skills", name);
    problems.push(...folderMarkerProblems(target), ...treeProblems(join(REPO_DIR, "skills", name), target, rewriteLink));
    const refLink = join(target, "references");
    if (expectedRefReal !== null && pathKind(refLink) === "symlink") {
      try {
        if (realpathSync(refLink) !== expectedRefReal) {
          problems.push(`${refLink} resolved to ${realpathSync(refLink)}, not ${expectedRefReal}`);
        }
      } catch (error) {
        problems.push(`${refLink} did not resolve: ${String(error)}`);
      }
    }
  }
  return problems;
}

function sharedPayloadProblems(
  hostHome: string,
  sharedRoot = hostHome,
  rewriteLink?: (sourceLink: string, rel: string) => string,
): string[] {
  return [
    ...sharedRootPayloadProblems(sharedRoot),
    ...(sharedRoot === hostHome
      ? []
      : [
          ...absenceProblems(join(hostHome, "references")),
          ...absenceProblems(join(hostHome, "CORE_RULES.md")),
          ...absenceProblems(join(hostHome, CORE_RULES_MARKER)),
        ]),
    ...installedSkillsProblems(hostHome, sharedRoot, rewriteLink),
  ];
}

function allSharedPayloadProblems(scenario: Scenario): string[] {
  return [
    ...sharedPayloadProblems(scenario.claude),
    ...sharedPayloadProblems(scenario.codex),
    ...sharedPayloadProblems(scenario.antigravity, scenario.antigravityShared, antigravitySkillLinkRewrite),
  ];
}

function ruleFileProblems(hostHome: string, frontmatter = ""): string[] {
  const target = join(hostHome, "rules", RULE_FILE);
  const marker = markerProblems(join(hostHome, "rules", CORE_RULES_MARKER));
  if (frontmatter === "") return [...marker, ...copyProblems(join(REPO_DIR, "CORE_RULES.md"), target)];
  const expected = `${frontmatter}${readFileSync(join(REPO_DIR, "CORE_RULES.md"), "utf8")}`;
  const byteLimit = Buffer.byteLength(expected, "utf8") <= ANTIGRAVITY_RULE_LIMIT
    ? []
    : [`the Antigravity rule file holds ${Buffer.byteLength(expected, "utf8")} bytes, over the ${ANTIGRAVITY_RULE_LIMIT}-byte limit`];
  return [...marker, ...contentProblems(target, expected), ...byteLimit];
}

function ruleFileAbsenceProblems(hostHome: string): string[] {
  return [
    ...absenceProblems(join(hostHome, "rules", CORE_RULES_MARKER)),
    ...absenceProblems(join(hostHome, "rules", RULE_FILE)),
  ];
}

function preservedSkillProblems(hostHome: string, name: string, content: string): string[] {
  const skill = join(hostHome, "skills", name);
  return [...contentProblems(join(skill, "SKILL.md"), content), ...absenceProblems(join(skill, MARKER))];
}

function countExactLines(log: string, line: string): number {
  return log.split("\n").filter((entry) => entry === line).length;
}

function countMatchingLines(log: string, needle: string): number {
  return log.split("\n").filter((entry) => entry.includes(needle)).length;
}

function assertTestRootIsolated(): void {
  assert.ok(TEST_ROOT.startsWith(TEST_ROOT_PREFIX), `mkdtemp returned an unexpected path: ${TEST_ROOT}`);
  assert.strictEqual(pathKind(TEST_ROOT), "directory", `the test root must be a real directory: ${TEST_ROOT}`);
  assert.notStrictEqual(TEST_ROOT, OPERATOR_HOME, "the test root resolved to the operator HOME");
  assert.ok(
    !OPERATOR_HOME.startsWith(TEST_ROOT + sep),
    `the operator HOME ${OPERATOR_HOME} sits inside the test root ${TEST_ROOT}`,
  );
}

function assertIsolatedHome(candidate: string): void {
  const resolved = resolve(candidate);
  assert.ok(
    resolved.startsWith(TEST_ROOT + sep),
    `refusing to use a HOME outside the validated test root: ${candidate}`,
  );
  assert.notStrictEqual(resolved, OPERATOR_HOME, "refusing to use the operator HOME");
  assert.strictEqual(pathKind(resolved), "directory", `the isolated HOME must be a real directory: ${candidate}`);
}

async function spawnCollect(
  command: string,
  args: readonly string[],
  options: { readonly env?: NodeJS.ProcessEnv; readonly input?: string } = {},
): Promise<SpawnOutput> {
  const run = await exec(command, args, options);
  const stderr = run.stderr.toString("utf8");
  return { status: run.status, stdout: run.stdout.toString("utf8"), stdoutBuffer: run.stdout, stderr, diagnostic: stderr !== "" ? stderr : (run.error?.message ?? ""), error: run.error };
}

async function spawnSetup(isolatedHome: string, args: readonly string[] = [], nodeArgs: readonly string[] = []): Promise<SetupRun & { readonly stdout: string }> {
  assertIsolatedHome(isolatedHome);
  const run = await spawnCollect(process.execPath, [...nodeArgs, SETUP, ...args], {
    env: { ...process.env, HOME: isolatedHome },
  });
  const stderr = run.diagnostic;
  return { status: run.status, stdout: run.stdout, stderr, log: `${run.stdout}\n${stderr}` };
}

async function runSetup(isolatedHome: string): Promise<string> {
  const run = await spawnSetup(isolatedHome);
  assert.strictEqual(run.status, 0, `setup.ts failed for isolated HOME ${isolatedHome}\n${run.log}`);
  return run.stdout;
}

function settingsText(settings: unknown): string {
  return `${JSON.stringify(settings, null, 2)}\n`;
}

function withHookEntries(settings: ClaudeSettings, entries: Readonly<Record<string, readonly unknown[]>>): unknown {
  return { ...settings, hooks: { ...settings.hooks, ...entries } };
}

function installedKitEntry(settingsPath: string, event = HOOK_EVENT): HookEntry | null {
  try {
    const settings: ClaudeSettings = JSON.parse(readFileSync(settingsPath, "utf8"));
    return settings.hooks?.[event]?.[0] ?? null;
  } catch {
    return null;
  }
}

let cachedKitEntries: Promise<KitEntries> | null = null;

const limitSession = createLimiter(6);

function referenceKitEntries(): Promise<KitEntries> {
  cachedKitEntries ??= (async () => {
    const referenceHome = join(TEST_ROOT, "reference-home");
    mkdirSync(referenceHome);
    await runSetup(referenceHome);
    const settings = join(referenceHome, ".claude", "settings.json");
    const subagent = installedKitEntry(settings);
    const preCompact = installedKitEntry(settings, PRE_COMPACT_EVENT);
    assert.ok(subagent !== null, `the reference install wrote no ${HOOK_EVENT} entry`);
    assert.ok(preCompact !== null, `the reference install wrote no ${PRE_COMPACT_EVENT} entry`);
    const session = installedKitEntry(settings, SESSION_EVENT);
    assert.ok(session !== null, "the reference install wrote no SessionStart entry");
    const codexSession = installedKitEntry(join(referenceHome, ".codex", "hooks.json"), SESSION_EVENT);
    assert.ok(codexSession !== null, "the Codex reference install wrote no SessionStart entry");
    return frozen({ subagent, preCompact, session, codexSession });
  })();
  return cachedKitEntries;
}

function oneCommandProblems(event: string, entry: HookEntry, token: string): string[] {
  const [hook, ...extra] = entry.hooks;
  const command = hook?.command ?? "";
  return [
    ...(hook?.type === "command" && extra.length === 0 ? [] : [`the kit ${event} entry must hold one command hook: ${JSON.stringify(entry.hooks)}`]),
    ...(command.includes(token) ? [] : [`the kit ${event} command lacks its ${token} token: ${command}`]),
    ...([TEST_ROOT, REPO_DIR, OPERATOR_HOME].some((path) => command.includes(path))
      ? [`the kit ${event} command names a machine-absolute path: ${command}`]
      : []),
  ];
}

function kitEntryProblems(entry: HookEntry | null): string[] {
  if (entry === null) return [`the Claude settings hold no ${HOOK_EVENT} entry`];
  return [
    ...(entry.matcher === HOOK_MATCHER ? [] : [`the kit entry matches ${JSON.stringify(entry.matcher)}, not ${HOOK_MATCHER}`]),
    ...oneCommandProblems(HOOK_EVENT, entry, HOOK_TOKEN),
  ];
}

function matchesEveryTrigger(matcher: string | undefined): boolean {
  if (matcher === undefined || matcher === "" || matcher === "*") return true;
  return COMPACTION_TRIGGERS.every((trigger) => new RegExp(`^(?:${matcher})$`).test(trigger));
}

function preCompactEntryProblems(entry: HookEntry | null): string[] {
  if (entry === null) return [`the Claude settings hold no ${PRE_COMPACT_EVENT} entry`];
  return [
    ...(matchesEveryTrigger(entry.matcher)
      ? []
      : [`the ${PRE_COMPACT_EVENT} matcher ${JSON.stringify(entry.matcher)} misses a ${COMPACTION_TRIGGERS.join(" or ")} compaction`]),
    ...oneCommandProblems(PRE_COMPACT_EVENT, entry, basename(SUMMARY_REFERENCE)),
  ];
}

function sessionEntryProblems(entry: HookEntry | null, host: "claude" | "codex" = "claude"): string[] {
  if (!entry) return ["missing SessionStart entry"];
  const matcher = host === "claude" ? "compact" : "^compact$";
  return [
    ...(entry.matcher === matcher ? [] : [`unexpected SessionStart matcher: ${entry.matcher}`]),
    ...oneCommandProblems(SESSION_EVENT, entry, `${host}-compact.mts`),
  ];
}

async function sessionOutput(home: string, command: string, transcript: string | null | undefined, extra: Record<string, unknown> = {}): Promise<string> {
  assertIsolatedHome(home);
  const run = await limitSession(() => spawnCollect("sh", ["-c", command], {
    env: { ...process.env, NODE_OPTIONS, HOME: home, PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}` },
    input: JSON.stringify({ hook_event_name: SESSION_EVENT, source: "compact", transcript_path: transcript, ...extra }),
  }));
  assert.strictEqual(run.status, 0, run.diagnostic);
  assert.strictEqual(run.stderr, "");
  return run.stdout;
}

let transcriptSequence = 0;

function transcriptFile(scenario: Scenario, records: readonly unknown[]): string {
  const path = join(scenario.root, `session-${++transcriptSequence}.jsonl`);
  writeFileSync(path, records.map((record) => JSON.stringify(record) + "\n").join(""));
  return path;
}

async function hookOutputProblems(isolatedHome: string, entry: HookEntry | null): Promise<string[]> {
  assertIsolatedHome(isolatedHome);
  const command = entry?.hooks[0]?.command;
  if (command === undefined) return [`no installed ${HOOK_EVENT} command to run`];
  const run = await spawnCollect("sh", ["-c", command], {
    env: { ...process.env, HOME: isolatedHome, PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}` },
    input: JSON.stringify({ hook_event_name: HOOK_EVENT, agent_type: "Explore" }),
  });
  if (run.error !== undefined || run.status !== 0 || run.stderr !== "") {
    return [`the hook command exited ${run.status}: ${run.diagnostic}`];
  }
  let output: unknown;
  try {
    output = JSON.parse(run.stdout);
  } catch {
    return [`the hook command printed more than one JSON object: ${run.stdout}`];
  }
  const ruleText = readFileSync(join(isolatedHome, ".claude", "rules", RULE_FILE), "utf8");
  const expected = { hookSpecificOutput: { hookEventName: HOOK_EVENT, additionalContext: ruleText } };
  return [
    ...(isDeepStrictEqual(output, expected) ? [] : [`the hook command printed ${run.stdout}`]),
    ...(ruleText.length <= HOOK_CONTEXT_LIMIT
      ? []
      : [`the rule file holds ${ruleText.length} characters, over the ${HOOK_CONTEXT_LIMIT}-character hook output limit`]),
  ];
}

async function preCompactRunProblems(isolatedHome: string, entry: HookEntry | null, expected: Buffer): Promise<string[]> {
  assertIsolatedHome(isolatedHome);
  const command = entry?.hooks[0]?.command;
  if (command === undefined) return [`no installed ${PRE_COMPACT_EVENT} command to run`];
  const results = await Promise.all(
    COMPACTION_TRIGGERS.map(async (trigger) => {
      const run = await spawnCollect("sh", ["-c", command], {
        env: { ...process.env, HOME: isolatedHome, PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}` },
        input: JSON.stringify({ hook_event_name: PRE_COMPACT_EVENT, trigger, custom_instructions: "" }),
      });
      const stderr = run.diagnostic;
      if (run.status !== 0 || stderr !== "") return [`the ${trigger} ${PRE_COMPACT_EVENT} command exited ${run.status}: ${stderr}`];
      return run.stdoutBuffer.equals(expected)
        ? []
        : [`the ${trigger} ${PRE_COMPACT_EVENT} command printed ${JSON.stringify(run.stdout)}`];
    }),
  );
  return results.flat();
}

async function preCompactOutputProblems(isolatedHome: string, entry: HookEntry | null): Promise<string[]> {
  const installed = join(isolatedHome, ".claude", SUMMARY_REFERENCE);
  if (pathKind(installed) !== "file") return [`the summary reference is not installed at ${installed}`];
  return preCompactRunProblems(isolatedHome, entry, readFileSync(installed));
}

async function unreadableSummaryProblems(scenario: Scenario, entry: HookEntry | null): Promise<string[]> {
  const emptyHome = join(scenario.root, "empty-home");
  const directoryHome = join(scenario.root, "summary-directory-home");
  mkdirSync(emptyHome, { recursive: true });
  mkdirSync(join(directoryHome, ".claude", SUMMARY_REFERENCE), { recursive: true });
  const results = await Promise.all([emptyHome, directoryHome].map((home) => preCompactRunProblems(home, entry, Buffer.alloc(0))));
  return results.flat();
}

async function driftAroundUserReferences(scenario: Scenario): Promise<Readonly<Record<string, readonly string[]>>> {
  await runSetup(scenario.home);
  const references = join(scenario.claude, "references");
  rmSync(join(references, MARKER));
  appendFileSync(join(scenario.claude, SCRIPTS_DIR, "scripts", "corpus.ts"), "\n");
  const reported = await settingsDriftProblems(scenario);
  const refused = await spawnSetup(scenario.home);
  const afterRefusal = await settingsDriftProblems(scenario);
  renameSync(references, join(scenario.root, "moved"));
  const cleared = await spawnSetup(scenario.home);
  return {
    reported,
    afterRefusal,
    statuses: [String(refused.status), String(cleared.status)],
    afterMove: await settingsDriftProblems(scenario),
  };
}

async function settingsDriftProblems(scenario: Scenario): Promise<string[]> {
  assertIsolatedHome(scenario.home);
  const run = await spawnCollect(process.execPath, [HEALTH_CHECK, "--installs", REPO_DIR, scenario.claude, scenario.codex], {
    env: { ...process.env, NODE_OPTIONS, HOME: scenario.home },
  });
  if (run.status !== 0 || run.stderr !== "") return [`health-check exited ${run.status}: ${run.diagnostic}`];
  let report: { readonly findings: readonly { readonly path: string; readonly detail: string }[]; readonly unreadable: number };
  try {
    report = JSON.parse(run.stdout);
  } catch {
    return [`health-check printed no JSON report (exit ${run.status}): ${run.diagnostic}`];
  }
  if (report.unreadable !== 0) return [`health-check found ${report.unreadable} unreadable paths`];
  return report.findings.map((finding) => `health-check reports ${finding.path}: ${finding.detail}`);
}

function fileSnapshot(paths: readonly string[]): (Buffer | null)[] {
  return paths.map((path) => (pathKind(path) === "absent" ? null : readFileSync(path)));
}

async function rerunProblems(isolatedHome: string, paths: readonly string[]): Promise<string[]> {
  const first = fileSnapshot(paths);
  await runSetup(isolatedHome);
  const second = fileSnapshot(paths);
  return paths.flatMap((path, index) =>
    first[index] !== null && isDeepStrictEqual(first[index], second[index]) ? [] : [`a rerun changed or lacked ${path}`],
  );
}

function linkProblems(link: string, target: string): string[] {
  return pathKind(link) === "symlink" && readlinkSync(link) === target
    ? []
    : [`expected ${link} to remain a symlink to ${target} (found ${pathKind(link)})`];
}

async function observeCleanInstall(scenario: Scenario): Promise<CleanInstall> {
  const stdout = await runSetup(scenario.home);
  const settings = join(scenario.claude, "settings.json");
  const hooks = join(scenario.codex, "hooks.json");
  const codexSession = installedKitEntry(hooks, SESSION_EVENT);
  const codexAgents = join(scenario.codex, "AGENTS.md");
  const kitEntry = installedKitEntry(settings);
  const preCompactEntry = installedKitEntry(settings, PRE_COMPACT_EVENT);
  const session = installedKitEntry(settings, SESSION_EVENT);
  const install = {
    claudeAgent: agentProblems(scenario.claude, "md"),
    codexAgent: agentProblems(scenario.codex, "toml"),
    antigravityAgent: agentProblems(scenario.antigravity, "md", ANTIGRAVITY_AGENTS_DIR),
    foreignFormats: foreignFormatProblems(scenario),
    claudePayload: sharedPayloadProblems(scenario.claude),
    codexPayload: sharedPayloadProblems(scenario.codex),
    antigravityPayload: sharedPayloadProblems(scenario.antigravity, scenario.antigravityShared, antigravitySkillLinkRewrite),
    claudeRuleFile: ruleFileProblems(scenario.claude),
    codexRuleFile: ruleFileAbsenceProblems(scenario.codex),
    antigravityRuleFile: ruleFileProblems(scenario.antigravity, ANTIGRAVITY_RULE_FRONTMATTER),
    codexBlock: contentProblems(codexAgents, `${CODEX_BLOCK}\n`),
    claudeBlock: absenceProblems(join(scenario.claude, "AGENTS.md")),
    antigravityBlock: absenceProblems(join(scenario.antigravity, "AGENTS.md")),
    settingsCreated: [
      ...kitEntryProblems(kitEntry),
      ...preCompactEntryProblems(preCompactEntry),
      ...sessionEntryProblems(session),
      ...contentProblems(settings, settingsText({ hooks: { [HOOK_EVENT]: [kitEntry], [PRE_COMPACT_EVENT]: [preCompactEntry], [SESSION_EVENT]: [session, CLAUDE_START], ...CLAUDE_EVENTS } })),
    ],
    codexSettings: absenceProblems(join(scenario.codex, "settings.json")),
    codexHooks: [
      ...sessionEntryProblems(codexSession, "codex"),
      ...contentProblems(hooks, settingsText({ hooks: { [SESSION_EVENT]: [codexSession], ...CODEX_EVENTS } })),
      ...(/trust .*SessionStart.*UserPromptSubmit.*SessionEnd.*\/hooks/i.test(stdout) ? [] : ["setup did not name all kit hooks to trust in /hooks"]),
      ...(stdout.includes(SPLIT_HOOKS_NOTICE) ? ["setup printed the split-hooks notice without a config.toml"] : []),
      ...absenceProblems(join(scenario.claude, "hooks.json")),
      ...absenceProblems(join(scenario.antigravity, "hooks.json")),
    ],
    antigravitySettings: absenceProblems(join(scenario.antigravity, "settings.json")),
    hookOutput: await hookOutputProblems(scenario.home, kitEntry),
    preCompactOutput: await preCompactOutputProblems(scenario.home, preCompactEntry),
    unreadableSummary: await unreadableSummaryProblems(scenario, preCompactEntry),
    settingsDrift: await settingsDriftProblems(scenario),
  };
  return {
    ...install,
    rerun: await rerunProblems(scenario.home, [
      join(scenario.claude, "rules", RULE_FILE),
      join(scenario.antigravity, "rules", RULE_FILE),
      settings,
      hooks,
      codexAgents,
    ]),
  };
}

async function observeTomlParse(codexHome: string): Promise<TomlProbe> {
  for (const interpreter of TOML_INTERPRETERS) {
    const available = await spawnCollect(interpreter, ["-c", "import tomllib"]);
    if (available.error !== undefined || available.status !== 0) continue;
    const run = await spawnCollect(
      interpreter,
      [
        "-c",
        [
          "import sys, tomllib",
          'permission_keys = {"sandbox_mode", "sandbox_workspace_write", "sandbox_read_only", "approval_policy", "approvals_reviewer", "default_permissions", "permissions"}',
          "for path in sys.argv[1:]:",
          '    agent = tomllib.load(open(path, "rb"))',
          "    overrides = sorted(permission_keys.intersection(agent))",
          '    assert not overrides, f"{path}: permission overrides prevent inheritance: {overrides}"',
          '    assert "network_proxy" not in agent.get("features", {}), f"{path}: network proxy configuration must inherit"',
        ].join("\n"),
        ...agentSources("toml").map((name) => join(codexHome, "agents", name)),
      ],
    );
    return { interpreter, status: run.status, output: `${run.stdout}\n${run.stderr}` };
  }
  return { interpreter: null, status: null, output: "" };
}

async function runDoctor(codexHome: string, args: readonly string[]): Promise<SetupRun> {
  const run = await spawnCollect("codex", ["--strict-config", "doctor", ...args], {
    env: { ...process.env, CODEX_HOME: codexHome },
  });
  return {
    status: run.error === undefined ? run.status : null,
    stderr: run.error === undefined ? run.stderr : "",
    log: run.error === undefined ? `${run.stdout}\n${run.stderr}` : "",
  };
}

function doctorConfigLine(log: string): string {
  const lines = log.split("\n");
  const heading = lines.indexOf("Configuration");
  if (heading === -1) return "";
  return lines.slice(heading + 1).find((line) => /config\s+loaded/.test(line)) ?? "";
}

async function observeDoctor(codexHome: string): Promise<DoctorProbe> {
  const summary = await runDoctor(codexHome, ["--summary"]);
  if (summary.status === null) return { available: false, configLine: "", summary: "", detail: "" };
  const configLine = doctorConfigLine(summary.log);
  const detail = configLine.includes(WARNED_CONFIG) ? (await runDoctor(codexHome, ["--no-color", "--ascii"])).log : "";
  return { available: true, configLine, summary: summary.log, detail };
}

function ageScripts(sharedRoot: string): void {
  const folder = join(sharedRoot, SCRIPTS_DIR);
  appendFileSync(join(folder, "scripts", "corpus.ts"), "\n");
  appendFileSync(join(folder, "references", "hooks", "codex-compact.mts"), "\n");
  writeFileSync(join(folder, "scripts", "retired.ts"), "retired script\n");
  writeFileSync(join(folder, "agents", "retired.md"), "retired role\n");
  mkdirSync(join(folder, "retired"));
  writeFileSync(join(folder, "retired", "retired.ts"), "retired script\n");
}

const agentExtension = (scenario: Scenario, home: string): string => (home === scenario.codex ? "toml" : "md");

function ageInstall(scenario: Scenario): void {
  for (const root of sharedRoots(scenario)) {
    ageScripts(root);
    for (const folder of [SCRIPTS_DIR, "references"]) writeFileSync(join(root, folder, MARKER), "");
    appendFileSync(join(root, "references", "workflow", "executor-contract.md"), "\n");
    mkdirSync(join(root, "references", "retired"));
    writeFileSync(join(root, "references", "retired", "retired.md"), "retired reference\n");
  }
  for (const home of hostHomes(scenario)) {
    const extension = agentExtension(scenario, home);
    appendFileSync(join(home, "skills", "translate", "SKILL.md"), "\n");
    writeFileSync(join(home, "skills", "translate", MARKER), "a marker with text\n");
    writeFileSync(join(home, "skills", "commit", MARKER), "");
    writeUserFile(join(home, "skills", RETIRED_SKILL, "nested", "retired.md"));
    writeFileSync(join(home, "skills", RETIRED_SKILL, MARKER), "");
    appendFileSync(join(home, "agents", `executor.${extension}`), "\n");
    writeFileSync(join(home, "agents", `retired.${extension}`), "retired agent\n");
    writeFileSync(join(home, "agents", `${AGENT_MARKER_PREFIX}retired`), "");
  }
}

function kitAgentFiles(scenario: Scenario, home: string): string[] {
  const extension = agentExtension(scenario, home);
  return agentSources(extension, home === scenario.antigravity ? ANTIGRAVITY_AGENTS_DIR : AGENTS_DIR)
    .flatMap((name) => [`${AGENT_MARKER_PREFIX}${basename(name, `.${extension}`)}`, name])
    .sort();
}

function freshInstallProblems(scenario: Scenario): string[] {
  return [
    ...allSharedPayloadProblems(scenario),
    ...agentProblems(scenario.claude, "md"),
    ...agentProblems(scenario.codex, "toml"),
    ...agentProblems(scenario.antigravity, "md", ANTIGRAVITY_AGENTS_DIR),
    ...hostHomes(scenario).flatMap((home) => [
      ...unchangedListProblems(join(home, "skills"), skillNames()),
      ...unchangedListProblems(join(home, "agents"), kitAgentFiles(scenario, home)),
    ]),
    ...sharedRoots(scenario).flatMap((root) =>
      readdirSync(root).filter((name) => name.startsWith(REFERENCES_STAGING_PREFIX)).map((name) => `left a staging folder: ${join(root, name)}`),
    ),
  ];
}

function treeSnapshot(root: string): string[] {
  return entryList(root).map((entry) => {
    const path = join(root, entry);
    const kind = pathKind(path);
    if (kind === "symlink") return `${entry} -> ${readlinkSync(path)}`;
    return kind === "file" ? `${entry} = ${readFileSync(path, "utf8")}` : `${entry} (${kind})`;
  });
}

function writeTask(scenario: Scenario): string {
  const task = join(scenario.root, "task");
  mkdirSync(task);
  writeFileSync(join(task, "plan.md"), "# Task\n\n**Status:** to-do\n\n## Steps\n");
  writeFileSync(join(task, "goals.md"), "# Goals\n\n## Goals\n");
  return task;
}

async function taskStateProblems(scenario: Scenario, sharedRoot: string, task: string): Promise<string[]> {
  const script = join(sharedRoot, SCRIPTS_DIR, "scripts", "task-state.ts");
  const run = await spawnCollect(process.execPath, [script, task], { env: { ...process.env, NODE_OPTIONS, HOME: scenario.home } });
  return run.status === 0 && run.stdout.includes('"status":"to-do"') ? [] : [`${script} exited ${run.status}: ${run.diagnostic}`];
}

function copyCheckout(scenario: Scenario): string {
  const checkout = join(scenario.root, "checkout");
  for (const name of ["setup.ts", "CORE_RULES.md", "agents", "antigravity", "references", "scripts", "skills"]) {
    cpSync(join(REPO_DIR, name), join(checkout, name), { recursive: true, verbatimSymlinks: true });
  }
  return checkout;
}

async function observeHiddenSource(scenario: Scenario): Promise<string[]> {
  assertIsolatedHome(scenario.home);
  const checkout = copyCheckout(scenario);
  const run = await spawnCollect(process.execPath, [join(checkout, "setup.ts")], { env: { ...process.env, HOME: scenario.home } });
  if (run.status !== 0) return [`setup.ts exited ${run.status}: ${run.diagnostic}`];
  rmSync(checkout, { recursive: true });
  for (const dir of [scenario.home, ...sharedRoots(scenario)]) writeFileSync(join(dir, "package.json"), COMMONJS_PACKAGE);
  const task = writeTask(scenario);
  return (await Promise.all(sharedRoots(scenario).map((root) => taskStateProblems(scenario, root, task)))).flat();
}

interface ScriptsOwner {
  readonly name: string;
  readonly refused: boolean;
  readonly path: string;
  readonly write: (path: string, userFolder: string) => void;
}

const SCRIPTS_OWNERS: readonly ScriptsOwner[] = [
  { name: "a plain file", refused: true, path: SCRIPTS_DIR, write: (path) => writeFileSync(path, USER_SCRIPT) },
  { name: "a dangling link", refused: true, path: SCRIPTS_DIR, write: (path) => symlinkSync(`${path}-missing`, path) },
  {
    name: "a linked folder with a marker",
    refused: true,
    path: SCRIPTS_DIR,
    write: (path, userFolder) => {
      writeFileSync(join(userFolder, MARKER), "");
      symlinkSync(userFolder, path);
    },
  },
  {
    name: "a folder with no marker",
    refused: true,
    path: SCRIPTS_DIR,
    write: (path) => {
      mkdirSync(join(path, "scripts"), { recursive: true });
      writeFileSync(join(path, "scripts", "task-state.ts"), USER_SCRIPT);
    },
  },
  {
    name: "a folder with a linked marker",
    refused: true,
    path: SCRIPTS_DIR,
    write: (path, userFolder) => {
      mkdirSync(path);
      writeFileSync(join(path, "user.txt"), USER_SCRIPT);
      symlinkSync(join(userFolder, "user.txt"), join(path, MARKER));
    },
  },
  {
    name: "a real folder with the staging name",
    refused: false,
    path: `${SCRIPTS_STAGING_PREFIX}user`,
    write: (path) => {
      mkdirSync(path);
      writeFileSync(join(path, "user.txt"), USER_SCRIPT);
    },
  },
  {
    name: "a linked folder with the staging name",
    refused: false,
    path: `${SCRIPTS_STAGING_PREFIX}user`,
    write: (path, userFolder) => {
      writeFileSync(join(userFolder, MARKER), "");
      symlinkSync(userFolder, path);
    },
  },
];

interface OwnedScripts extends SetupRun {
  readonly paths: readonly string[];
  readonly problems: readonly string[];
}

async function observeScriptsOwner(scenario: Scenario, owner: ScriptsOwner): Promise<OwnedScripts> {
  const paths = sharedRoots(scenario).map((root) => join(root, owner.path));
  const userFolders = join(scenario.root, "user");
  paths.forEach((path, index) => {
    const userFolder = join(userFolders, String(index));
    mkdirSync(userFolder, { recursive: true });
    writeFileSync(join(userFolder, "user.txt"), USER_SCRIPT);
    mkdirSync(dirname(path), { recursive: true });
    owner.write(path, userFolder);
  });
  const watched = owner.refused ? [scenario.home, userFolders] : [userFolders];
  const kept = owner.refused || pathKind(paths[0]) === "symlink" ? [] : paths;
  const snapshot = () => [...watched, ...kept].map(treeSnapshot);
  const links = paths.filter((path) => pathKind(path) === "symlink").map((path) => [path, readlinkSync(path)]);
  const first = snapshot();
  const run = await spawnSetup(scenario.home);
  return {
    ...run,
    paths,
    problems: [
      ...(isDeepStrictEqual(snapshot(), first) ? [] : [`setup changed the user's files: ${JSON.stringify(snapshot())}`]),
      ...links.flatMap(([path, target]) => linkProblems(path, target)),
      ...(owner.refused
        ? []
        : sharedRoots(scenario).flatMap((root) =>
            scriptsFolderProblems(root).filter((problem) => !problem.endsWith(join(root, owner.path))),
          )),
    ],
  };
}

async function observeForeignEntries(scenario: Scenario): Promise<string[]> {
  await runSetup(scenario.home);
  const userFolder = join(scenario.root, "user");
  mkdirSync(join(userFolder, "hooks"), { recursive: true });
  for (const name of ["user.txt", "retired.ts", join("hooks", "watchdog.mts")]) writeFileSync(join(userFolder, name), USER_SCRIPT);
  const first = treeSnapshot(userFolder);
  for (const root of sharedRoots(scenario)) {
    const folder = join(root, SCRIPTS_DIR);
    for (const name of ["corpus.ts", "task-move.ts"]) rmSync(join(folder, "scripts", name));
    symlinkSync(join(userFolder, "user.txt"), join(folder, "scripts", "corpus.ts"));
    mkdirSync(join(folder, "scripts", "task-move.ts", "nested"), { recursive: true });
    symlinkSync(userFolder, join(folder, "scripts", "extra"));
    rmSync(join(folder, "references"), { recursive: true });
    symlinkSync(userFolder, join(folder, "references"));
    rmSync(join(folder, "agents"), { recursive: true });
    writeFileSync(join(folder, "agents"), "a file where a folder belongs\n");
  }
  await runSetup(scenario.home);
  return [
    ...sharedRoots(scenario).flatMap(scriptsFolderProblems),
    ...(isDeepStrictEqual(treeSnapshot(userFolder), first) ? [] : ["setup wrote through a link inside the folder"]),
  ];
}

async function observeCaseRenames(scenario: Scenario): Promise<string[]> {
  await runSetup(scenario.home);
  for (const root of sharedRoots(scenario)) {
    const folder = join(root, SCRIPTS_DIR);
    renameSync(join(folder, "scripts", "corpus.ts"), join(folder, "scripts", "Corpus.ts"));
    renameSync(join(folder, "agents"), join(folder, "Agents"));
  }
  for (const home of hostHomes(scenario)) {
    const extension = agentExtension(scenario, home);
    renameSync(join(home, "skills", "translate"), join(home, "skills", "Translate"));
    writeFileSync(join(home, "skills", "Translate", MARKER), "Translate");
    renameSync(join(home, "agents", `executor.${extension}`), join(home, "agents", `Executor.${extension}`));
    renameSync(join(home, "agents", `${AGENT_MARKER_PREFIX}executor`), join(home, "agents", `${AGENT_MARKER_PREFIX}Executor`));
  }
  await runSetup(scenario.home);
  return freshInstallProblems(scenario);
}

const USER_TEXT = "user-owned text\n";

function itemSnapshot(path: string): readonly string[] {
  const kind = pathKind(path);
  if (kind === "symlink") return [`-> ${readlinkSync(path)}`];
  if (kind === "file") return [readFileSync(path, "utf8")];
  return kind === "directory" ? ["folder", ...treeSnapshot(path)] : [kind];
}

type UserItems = ReadonlyMap<string, readonly string[]>;

const userItems = (paths: readonly string[]): UserItems => new Map(paths.map((path) => [path, itemSnapshot(path)]));

function changedItemProblems(items: UserItems): string[] {
  return [...items].flatMap(([path, before]) => {
    const now = itemSnapshot(path);
    return isDeepStrictEqual(now, before) ? [] : [`${path} was ${JSON.stringify(before)} and is ${JSON.stringify(now)}`];
  });
}

function writeUserFile(path: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, USER_TEXT);
  return path;
}

function writeLinkedMarker(scenario: Scenario, marker: string): string {
  const target = writeUserFile(join(scenario.root, "user", `marker-${randomUUID()}`));
  rmSync(marker, { force: true });
  mkdirSync(dirname(marker), { recursive: true });
  symlinkSync(target, marker);
  return target;
}

function writeUserFolder(path: string): string {
  rmSync(path, { recursive: true, force: true });
  writeUserFile(join(path, "user.txt"));
  return path;
}

interface LookalikeRun extends SetupRun {
  readonly problems: Readonly<Record<string, readonly string[]>>;
}

async function observeLookalikes(scenario: Scenario): Promise<LookalikeRun> {
  await runSetup(scenario.home);
  const linkedMarkerFolders = [
    join(scenario.claude, "skills", "translate"),
    join(scenario.codex, "skills", "mine"),
    join(scenario.antigravity, "references"),
  ].map(writeUserFolder);
  const linkedMarkerFiles = [
    [join(scenario.claude, "agents", "executor.md"), `${AGENT_MARKER_PREFIX}executor`],
    [join(scenario.codex, "agents", "mine.toml"), `${AGENT_MARKER_PREFIX}mine`],
    [claudeRuleFile(scenario), CORE_RULES_MARKER],
    [join(scenario.antigravity, "CORE_RULES.md"), CORE_RULES_MARKER],
  ];
  const linkedMarkers = [
    ...linkedMarkerFolders.map((folder) => join(folder, MARKER)),
    ...linkedMarkerFiles.map(([path, marker]) => join(dirname(writeUserFile(path)), marker)),
  ];
  const linkedMarkerTargets = linkedMarkers.map((marker) => writeLinkedMarker(scenario, marker));

  const linkedAgent = join(scenario.codex, "agents", "tester.toml");
  rmSync(linkedAgent);
  symlinkSync(writeUserFile(join(scenario.root, "user", "tester.toml")), linkedAgent);
  const loop = join(scenario.codex, "skills", "loop");
  symlinkSync(loop, loop);

  const stagingNamed = [
    join(scenario.claude, "skills", `${SKILL_STAGING_PREFIX}user`),
    join(scenario.codex, `${REFERENCES_STAGING_PREFIX}user`),
    join(scenario.antigravity, `${REFERENCES_STAGING_PREFIX}user`),
  ].map(writeUserFolder);
  writeLinkedMarker(scenario, join(stagingNamed[1], MARKER));
  const emptyStagingNamed = join(scenario.claude, `${SCRIPTS_STAGING_PREFIX}user`);
  mkdirSync(emptyStagingNamed);

  const secondNames = [join(scenario.antigravityShared, "CORE_RULES.md"), antigravityRuleFile(scenario)].map((path, index) => {
    writeFileSync(path, USER_TEXT);
    const other = join(scenario.root, "user", `second-name-${index}`);
    linkSync(path, other);
    return other;
  });

  const stopped = await deadPid();
  const stagingRoots: readonly (readonly [string, string])[] = [
    ...hostHomes(scenario).map((home) => [join(home, "skills"), SKILL_STAGING_PREFIX] as const),
    ...[...sharedRoots(scenario), scenario.antigravity].map((root) => [root, REFERENCES_STAGING_PREFIX] as const),
    ...sharedRoots(scenario).map((root) => [root, SCRIPTS_STAGING_PREFIX] as const),
  ];
  const leftovers = stagingRoots.flatMap(([dir, prefix]) => {
    const marked = [`${stopped}-translate`, `${stopped}`, `${stopped}.${randomUUID()}`].map((name) => join(dir, prefix + name));
    for (const path of marked) {
      writeUserFile(join(path, "nested", "kit.txt"));
      writeFileSync(join(path, MARKER), "");
    }
    const empty = join(dir, `${prefix}${stopped}.${randomUUID()}`);
    mkdirSync(empty);
    return [...marked, empty];
  });

  const groups: Readonly<Record<string, UserItems>> = {
    linkedMarker: userItems([
      ...linkedMarkerFolders, ...linkedMarkerFiles.map(([path]) => path), ...linkedMarkers, ...linkedMarkerTargets,
      linkedAgent, join(scenario.root, "user", "tester.toml"), loop,
    ]),
    stagingName: userItems([...stagingNamed, emptyStagingNamed]),
    secondName: userItems(secondNames),
  };
  const run = await spawnSetup(scenario.home);
  return {
    ...run,
    problems: {
      ...Object.fromEntries(Object.entries(groups).map(([name, items]) => [name, changedItemProblems(items)])),
      leftovers: leftovers.flatMap(absenceProblems),
      installed: [
        ...sharedRoots(scenario).flatMap(sharedRootPayloadProblems).filter((problem) => !problem.endsWith(emptyStagingNamed)),
        ...ruleFileProblems(scenario.antigravity, ANTIGRAVITY_RULE_FRONTMATTER),
      ],
    },
  };
}

interface RefusedLookalikes extends SetupRun {
  readonly references: string;
  readonly coreRules: string;
  readonly ruleFile: string;
  readonly problems: readonly string[];
}

async function observeRefusedLookalikes(scenario: Scenario): Promise<RefusedLookalikes> {
  const references = writeUserFolder(join(scenario.claude, "references"));
  const coreRules = writeUserFile(join(scenario.codex, "CORE_RULES.md"));
  const ruleFile = writeUserFile(antigravityRuleFile(scenario));
  const targets = [
    join(references, MARKER), join(scenario.codex, CORE_RULES_MARKER), join(dirname(ruleFile), CORE_RULES_MARKER),
  ].map((marker) => writeLinkedMarker(scenario, marker));
  const items = userItems([scenario.claude, scenario.codex, ruleFile, ...targets]);
  const run = await spawnSetup(scenario.home);
  return { ...run, references, coreRules, ruleFile, problems: changedItemProblems(items) };
}

const OCCUPY_NAMES = `data:text/javascript,${encodeURIComponent(
  'import { writeFileSync } from "node:fs"; for (const path of JSON.parse(process.env.OCCUPIED_NAMES)) writeFileSync(path + process.pid + (path.includes("staging.") && path.includes("skills") ? "-translate" : ""), process.env.OCCUPIED_TEXT);',
)}`;

interface OccupiedNames extends SetupRun {
  readonly occupied: readonly string[];
  readonly dangling: readonly string[];
  readonly installed: readonly string[];
}

async function observeOccupiedNames(scenario: Scenario): Promise<OccupiedNames> {
  assertIsolatedHome(scenario.home);
  const names = [
    join(scenario.claude, "skills", SKILL_STAGING_PREFIX),
    join(scenario.codex, REFERENCES_STAGING_PREFIX),
    join(scenario.claude, ".settings.json.agents-kit-tmp."),
  ];
  for (const name of names) mkdirSync(dirname(name), { recursive: true });
  const markers = [
    join(scenario.codex, CORE_RULES_MARKER),
    join(scenario.claude, "rules", CORE_RULES_MARKER),
    join(scenario.antigravity, "agents", `${AGENT_MARKER_PREFIX}executor`),
  ];
  const targets = markers.map((marker, index) => {
    const target = join(scenario.root, `missing-${index}`);
    mkdirSync(dirname(marker), { recursive: true });
    symlinkSync(target, marker);
    return target;
  });
  const run = await spawnCollect(process.execPath, [`--import=${OCCUPY_NAMES}`, SETUP], {
    env: { ...process.env, HOME: scenario.home, OCCUPIED_NAMES: JSON.stringify(names), OCCUPIED_TEXT: USER_TEXT },
  });
  const kept = names.flatMap((name) =>
    readdirSync(dirname(name)).filter((entry) => join(dirname(name), entry).startsWith(name)).map((entry) => join(dirname(name), entry)),
  );
  return {
    status: run.status,
    stderr: run.diagnostic,
    log: `${run.stdout}\n${run.diagnostic}`,
    occupied: [
      ...(kept.length === names.length ? [] : [`of ${names.join(", ")} only ${JSON.stringify(kept)} are left`]),
      ...kept.flatMap((path) => contentProblems(path, USER_TEXT)),
    ],
    dangling: targets.flatMap(absenceProblems),
    installed: [
      ...allSharedPayloadProblems(scenario),
      ...ruleFileProblems(scenario.claude),
      ...agentProblems(scenario.antigravity, "md", ANTIGRAVITY_AGENTS_DIR),
    ],
  };
}

interface UnreadableFolder extends SetupRun {
  readonly path: string;
  readonly homeEntries: readonly string[];
  readonly problems: readonly string[];
}

async function observeUnreadableFolder(scenario: Scenario, name: string): Promise<UnreadableFolder> {
  const path = join(scenario.claude, name);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "user.txt"), USER_SCRIPT);
  const first = treeSnapshot(path);
  chmodSync(path, 0o000);
  const run = await spawnSetup(scenario.home).finally(() => chmodSync(path, 0o700));
  const isUnchanged = isDeepStrictEqual(treeSnapshot(path), first);
  return {
    ...run,
    path,
    homeEntries: entryNames(scenario.claude),
    problems: [
      ...(isUnchanged ? [] : [`setup changed the user's folder: ${path}`]),
      ...[scenario.codex, scenario.antigravityShared].flatMap(sharedRootPayloadProblems),
    ],
  };
}

async function observeUnreadableReferencesLink(scenario: Scenario): Promise<string[]> {
  await runSetup(scenario.home);
  const userFolder = writeUserFolder(join(scenario.root, "user"));
  const links = hostHomes(scenario).map((home) => join(home, "skills", "implement", "references"));
  for (const link of links) {
    rmSync(link);
    symlinkSync(userFolder, link);
  }
  chmodSync(userFolder, 0o000);
  const run = await spawnSetup(scenario.home).finally(() => chmodSync(userFolder, 0o700));
  return [
    ...(run.status === 0 ? [] : [`setup.ts exited ${run.status}: ${run.log}`]),
    ...freshInstallProblems(scenario),
    ...contentProblems(join(userFolder, "user.txt"), USER_TEXT),
  ];
}

interface SetupChange {
  readonly name: string;
  readonly paths: readonly string[];
  readonly missing: readonly string[];
}

function requiredFiles(scenario: Scenario): string[] {
  const references = entryList(join(REPO_DIR, "references")).filter((name) => pathKind(join(REPO_DIR, "references", name)) === "file");
  return [
    ...sharedRoots(scenario).flatMap((root) => [
      ...SCRIPTS_SOURCES.flatMap((source) =>
        readdirSync(join(REPO_DIR, source)).filter((name) => !name.startsWith(".")).map((name) => join(root, SCRIPTS_DIR, source, name)),
      ),
      ...[MARKER, ...references].map((name) => join(root, "references", name)),
      join(root, "CORE_RULES.md"),
      join(root, CORE_RULES_MARKER),
    ]),
    ...hostHomes(scenario).flatMap((home) => [
      ...skillNames().flatMap((name) => [MARKER, "SKILL.md"].map((file) => join(home, "skills", name, file))),
      ...kitAgentFiles(scenario, home).map((name) => join(home, "agents", name)),
    ]),
  ];
}

interface SetupEvents {
  readonly killAfter?: number;
  readonly overlapAfter?: number;
  readonly overlapWith?: string;
}

async function watchedSetup(
  scenario: Scenario,
  { killAfter = 0, overlapAfter = 0, overlapWith = SETUP }: SetupEvents = {},
): Promise<{ readonly run: SpawnOutput; readonly changes: readonly SetupChange[] }> {
  assertIsolatedHome(scenario.home);
  const log = join(scenario.root, "changes.jsonl");
  rmSync(log, { force: true });
  const run = await spawnCollect(process.execPath, [`--import=${pathToFileURL(CHANGES_FIXTURE).href}`, SETUP], {
    env: {
      ...process.env,
      HOME: scenario.home,
      SETUP_CHANGE_LOG: log,
      SETUP_KILL_AFTER: String(killAfter),
      SETUP_OVERLAP_AFTER: String(overlapAfter),
      SETUP_OVERLAP_WITH: overlapWith,
      SETUP_REQUIRED_FILES: JSON.stringify(requiredFiles(scenario)),
    },
  });
  return { run, changes: readFileSync(log, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line)) };
}

function missingProblems(changes: readonly SetupChange[]): string[] {
  return changes.flatMap(({ name, paths, missing }) =>
    missing.length === 0 ? [] : [`after ${name} ${paths.join(" ")} ${missing.length} files were missing, such as ${missing[0]}`],
  );
}

interface WatchedRerun {
  readonly changes: readonly SetupChange[];
  readonly problems: readonly string[];
}

let watchedRerun: Promise<WatchedRerun> | undefined;

function referenceRerun(): Promise<WatchedRerun> {
  watchedRerun ??= (async () => {
    const scenario = scenarioPaths("scripts-reference-rerun");
    mkdirSync(scenario.home, { recursive: true });
    await runSetup(scenario.home);
    ageInstall(scenario);
    const { run, changes } = await watchedSetup(scenario);
    return frozen({
      changes,
      problems: [
        ...(run.status === 0 ? [] : [`setup.ts exited ${run.status}: ${run.diagnostic}`]),
        ...missingProblems(changes),
        ...freshInstallProblems(scenario),
      ],
    });
  })();
  return watchedRerun;
}

const isStagingChange = ({ paths }: SetupChange): boolean => basename(paths[0]).startsWith(SCRIPTS_STAGING_PREFIX);
const isRename = ({ name }: SetupChange): boolean => name === "renameSync";
const isIn = (prefix: string) => ({ paths }: SetupChange): boolean => paths[0].split(sep).some((part) => part.startsWith(prefix));

function middleRename(changes: readonly SetupChange[], prefix: string): number {
  const renames = changes.flatMap((change, index) => (isRename(change) && isIn(prefix)(change) ? [index] : []));
  return renames[Math.floor(renames.length / 6)] ?? -1;
}

const KILL_STAGES = {
  "the staging folder is made": (changes) => changes.findIndex(isStagingChange),
  "the staging marker is written": (changes) => changes.findIndex(({ paths }) => basename(paths[0]) === MARKER),
  "the first part is staged": (changes) => changes.findIndex(({ name, paths }) => name === "cpSync" && basename(dirname(paths[1])).startsWith(SCRIPTS_STAGING_PREFIX)),
  "half the files are replaced": (changes) => Math.floor((changes.findIndex(isRename) + changes.findIndex(isStagingRemoval)) / 2),
  "one retired file is deleted": (changes) => changes.findIndex((change, index) => change.name === "rmSync" && isStagingRemoval(changes[index - 1])),
  "the staging marker is moved": (changes) => changes.findIndex(isStagingRemoval) - 1,
  "a dropped skill lost its marker": (changes) =>
    changes.findIndex((change) => change.name === "rmSync" && basename(change.paths[0]) === MARKER && isIn(SKILL_STAGING_PREFIX)(change)),
  "half the skills of a home are replaced": (changes) => middleRename(changes, SKILL_STAGING_PREFIX),
  "half the references of a home are replaced": (changes) => middleRename(changes, REFERENCES_STAGING_PREFIX),
} satisfies Record<string, (changes: readonly SetupChange[]) => number>;

function isStagingRemoval(change: SetupChange): boolean {
  return change.name === "rmdirSync" && isStagingChange(change);
}

async function observeInterruptedRerun(scenario: Scenario, stage: keyof typeof KILL_STAGES): Promise<readonly string[]> {
  const { changes: rehearsal } = await referenceRerun();
  const index = KILL_STAGES[stage](rehearsal);
  await runSetup(scenario.home);
  ageInstall(scenario);
  const { run, changes } = await watchedSetup(scenario, { killAfter: index + 1 });
  const wasKilled = run.status === null && changes.length === index + 1 && changes[index].name === rehearsal[index].name;
  const problems = [
    ...(wasKilled ? [] : [`setup.ts was not killed at the chosen change (exit ${run.status} after ${changes.length} changes)`]),
    ...missingProblems(changes),
    ...(await taskStateProblems(scenario, scenario.claude, writeTask(scenario))),
  ];
  await runSetup(scenario.home);
  return [...problems, ...freshInstallProblems(scenario)];
}

const OVERLAP_STAGES = {
  scripts: KILL_STAGES["the first part is staged"],
  references: (changes) => changes.findIndex(({ paths }) => basename(dirname(paths[0])).startsWith(REFERENCES_STAGING_PREFIX)),
  skills: (changes) => changes.findIndex(({ name, paths }) => name === "cpSync" && basename(paths[1]).startsWith(SKILL_STAGING_PREFIX)),
  "second home": (changes) => changes.findIndex(({ name, paths }) => name === "cpSync" && paths[1].includes(`${sep}.codex${sep}`)),
} satisfies Record<string, (changes: readonly SetupChange[]) => number>;

async function overlappedRerun(scenario: Scenario, staged: keyof typeof OVERLAP_STAGES, overlapWith = SETUP) {
  const stage = OVERLAP_STAGES[staged];
  const { changes: rehearsal } = await referenceRerun();
  await runSetup(scenario.home);
  ageInstall(scenario);
  const { run, changes } = await watchedSetup(scenario, { overlapAfter: stage(rehearsal) + 1, overlapWith });
  const overlapped = changes.findIndex(({ name }) => name === "overlap") === stage(changes) + 1;
  return { run, changes, problems: overlapped ? [] : [`no second setup ran while the first staged its ${staged}`] };
}

async function observeOverlappingReruns(scenario: Scenario, staged: keyof typeof OVERLAP_STAGES): Promise<readonly string[]> {
  const { run, changes, problems } = await overlappedRerun(scenario, staged);
  return [
    ...problems,
    ...(run.status === 0 ? [] : [`setup.ts exited ${run.status}: ${run.diagnostic}`]),
    ...missingProblems(changes),
    ...freshInstallProblems(scenario),
  ];
}

async function observeOverlapByAnotherVersion(scenario: Scenario): Promise<unknown> {
  const other = copyCheckout(scenario);
  rmSync(join(other, "scripts", "queue-report.ts"));
  appendFileSync(join(other, "scripts", "task-state.ts"), "\n");
  writeFileSync(join(other, "scripts", "retired.ts"), "retired script\n");
  for (const path of ["agents/executor.md", "skills/commit/SKILL.md"]) appendFileSync(join(other, path), "\n");
  const { run, problems } = await overlappedRerun(scenario, "second home", join(other, "setup.ts"));
  await runSetup(scenario.home);
  return {
    problems: [...problems, ...freshInstallProblems(scenario)],
    status: run.status,
    stderr: run.diagnostic.trim().split("\n"),
    isDone: run.stdout.includes("Done."),
  };
}

async function observeSkillsFile(scenario: Scenario): Promise<RefusedRun> {
  const path = writeUserFile(join(scenario.claude, "skills"));
  const run = await spawnSetup(scenario.home);
  return {
    ...run,
    problems: [
      ...contentProblems(path, USER_TEXT),
      ...sharedPayloadProblems(scenario.codex),
      ...sharedPayloadProblems(scenario.antigravity, scenario.antigravityShared, antigravitySkillLinkRewrite),
    ],
  };
}

interface QueuedRun {
  readonly id: string;
  readonly label: string;
  readonly reservedAt: number | null;
  readonly startedAt: number | null;
}

const QUEUE_WAIT_MS = 60_000;

async function observeQueuedRerun(scenario: Scenario): Promise<unknown> {
  await runSetup(scenario.home);
  assertIsolatedHome(scenario.home);
  const state = join(scenario.home, ".local", "state", "agents-kit", "heavy-runs", "state.json");
  const gate = join(scenario.root, "gate");
  const marker = join(scenario.root, "marker");
  const receipt = (label: string) => join(scenario.root, `${label}.json`);
  const launch = (label: string, ...command: string[]) => {
    const child = spawn("sh", [
      join(scenario.claude, SCRIPTS_DIR, "scripts", "heavy-launch.sh"),
      "--label", label, "--receipt", receipt(label), "--", ...command,
    ], { cwd: scenario.root, env: { ...process.env, HOME: scenario.home }, stdio: "ignore" });
    return { child, done: new Promise<number | null>((resolveExit) => child.once("close", resolveExit)) };
  };
  const active = (): QueuedRun[] => (existsSync(state) ? JSON.parse(readFileSync(state, "utf8")).active : []);
  const isWaiting = ({ reservedAt }: QueuedRun) => reservedAt === null;
  const until = async (label: string, reached: (run: QueuedRun) => boolean): Promise<string> => {
    for (const deadline = Date.now() + QUEUE_WAIT_MS; Date.now() < deadline; await delay(25)) {
      const run = active().find((entry) => entry.label === label && reached(entry));
      if (run) return run.id;
    }
    throw new Error(`${label} did not reach the expected queue state: ${JSON.stringify(active())}`);
  };
  const holder = launch("holder", "sh", "-c", 'i=0; until [ -e "$0" ] || [ $i -ge 600 ]; do sleep 0.1; i=$((i+1)); done', gate);
  await until("holder", ({ startedAt }) => startedAt !== null);
  const kept = launch("kept", "sh", "-c", 'printf x >> "$0"; exit 7', marker);
  const keptId = await until("kept", isWaiting);
  const cancelled = launch("cancelled", "sh", "-c", 'printf y >> "$0"', marker);
  const cancelledId = await until("cancelled", isWaiting);
  ageScripts(scenario.claude);
  await runSetup(scenario.home);
  const waiting = active().filter(isWaiting).map(({ id, label }) => ({ id, label }));
  cancelled.child.kill("SIGTERM");
  const cancelledStatus = await cancelled.done;
  writeFileSync(gate, "");
  const keptStatus = await kept.done;
  const outcome = (label: string) => {
    const { id, launch: launched, code, cancellation } = JSON.parse(readFileSync(receipt(label), "utf8"));
    return { id, launch: launched, code, cancellation };
  };
  return {
    holder: await holder.done,
    waiting: isDeepStrictEqual(waiting, [{ id: keptId, label: "kept" }, { id: cancelledId, label: "cancelled" }]),
    kept: { status: keptStatus, sameId: outcome("kept").id === keptId, ...outcome("kept"), id: undefined, runs: readFileSync(marker, "utf8") },
    cancelled: { status: cancelledStatus, sameId: outcome("cancelled").id === cancelledId, ...outcome("cancelled"), id: undefined },
  };
}

async function observeManagedReinstall(scenario: Scenario): Promise<ManagedReinstall> {
  await runSetup(scenario.home);
  for (const name of agentSources("md")) writeFileSync(join(scenario.claude, "agents", name), "stale managed Claude definition\n");
  for (const name of agentSources("toml")) writeFileSync(join(scenario.codex, "agents", name), "stale managed Codex definition\n");
  for (const name of agentSources("md", ANTIGRAVITY_AGENTS_DIR)) {
    writeFileSync(join(scenario.antigravity, "agents", name), "stale managed Antigravity definition\n");
  }
  for (const home of hostHomes(scenario)) {
    const sharedRoot = home === scenario.antigravity ? scenario.antigravityShared : home;
    writeFileSync(join(home, "skills", "translate", "SKILL.md"), "stale managed skill\n");
    writeFileSync(join(sharedRoot, "references", "workflow", "executor-contract.md"), "stale managed reference\n");
    writeFileSync(join(sharedRoot, "CORE_RULES.md"), "stale managed core rules\n");
    ageScripts(sharedRoot);
  }
  mkdirSync(join(scenario.antigravity, "references"), { recursive: true });
  writeFileSync(join(scenario.antigravity, "references", MARKER), "");
  writeFileSync(join(scenario.antigravity, "references", "legacy.md"), "legacy managed reference\n");
  writeFileSync(join(scenario.antigravity, CORE_RULES_MARKER), "");
  writeFileSync(join(scenario.antigravity, "CORE_RULES.md"), "legacy managed core rules\n");
  writeFileSync(join(scenario.claude, "rules", RULE_FILE), "stale managed rule file\n");
  writeFileSync(join(scenario.antigravity, "rules", RULE_FILE), "stale managed Antigravity rule file\n");
  await runSetup(scenario.home);
  return {
    claudeAgent: agentProblems(scenario.claude, "md"),
    codexAgent: agentProblems(scenario.codex, "toml"),
    antigravityAgent: agentProblems(scenario.antigravity, "md", ANTIGRAVITY_AGENTS_DIR),
    payload: allSharedPayloadProblems(scenario),
    ruleFile: ruleFileProblems(scenario.claude),
    antigravityRuleFile: ruleFileProblems(scenario.antigravity, ANTIGRAVITY_RULE_FRONTMATTER),
  };
}

async function observeRetiredSkill(scenario: Scenario): Promise<string[]> {
  await runSetup(scenario.home);
  const retired = [[RETIRED_SKILL, ""], [`${RETIRED_SKILL}-named`, `${RETIRED_SKILL}-named`]];
  for (const home of hostHomes(scenario)) {
    for (const [name, marker] of retired) {
      const skill = join(home, "skills", name);
      mkdirSync(skill);
      writeFileSync(join(skill, MARKER), marker);
      writeFileSync(join(skill, "SKILL.md"), "retired managed skill\n");
    }
  }
  await runSetup(scenario.home);
  return [
    ...hostHomes(scenario).flatMap((home) => retired.flatMap(([name]) => absenceProblems(join(home, "skills", name)))),
    ...allSharedPayloadProblems(scenario),
  ];
}

interface SkillCopies {
  readonly skips: number;
  readonly kept: readonly string[];
  readonly unnamed: readonly string[];
  readonly drift: readonly string[];
}

async function observeSkillCopies(scenario: Scenario): Promise<SkillCopies> {
  await runSetup(scenario.home);
  const copy = (home: string, name: string): string => {
    const target = join(home, "skills", name);
    rmSync(target, { recursive: true, force: true });
    cpSync(join(home, "skills", "translate"), target, { recursive: true, verbatimSymlinks: true });
    appendFileSync(join(target, "SKILL.md"), USER_TEXT);
    return target;
  };
  const kept = userItems(hostHomes(scenario).flatMap((home) => {
    writeFileSync(join(copy(home, "newline-translate"), MARKER), "translate\n");
    const respelled = join(home, "skills", "Proofread");
    renameSync(join(home, "skills", "proofread"), respelled);
    appendFileSync(join(respelled, "SKILL.md"), USER_TEXT);
    return [
      join(home, "skills", "newline-translate"), respelled, ...["my-translate", "locked-translate", "commit"].map((name) => copy(home, name)),
    ];
  }));
  const locked = hostHomes(scenario).map((home) => join(home, "skills", "locked-translate", MARKER));
  const unnamed = hostHomes(scenario).map((home) => copy(home, "old-translate"));
  for (const path of unnamed) writeFileSync(join(path, MARKER), "");
  for (const path of locked) chmodSync(path, 0o000);
  const log = await runSetup(scenario.home).finally(() => locked.filter((path) => pathKind(path) === "file").forEach((path) => chmodSync(path, 0o600)));
  return {
    skips: countExactLines(log, "  skipped (not kit-managed): commit"),
    kept: changedItemProblems(kept),
    unnamed: unnamed.flatMap(absenceProblems),
    drift: await settingsDriftProblems(scenario),
  };
}

async function observeUserOwnedSkill(scenario: Scenario): Promise<PreservedHomes> {
  await runSetup(scenario.home);
  for (const home of hostHomes(scenario)) {
    const skill = join(home, "skills", RETIRED_SKILL);
    mkdirSync(skill);
    writeFileSync(join(skill, "SKILL.md"), USER_RETIRED_SKILL);
  }
  await runSetup(scenario.home);
  return {
    claude: preservedSkillProblems(scenario.claude, RETIRED_SKILL, USER_RETIRED_SKILL),
    codex: preservedSkillProblems(scenario.codex, RETIRED_SKILL, USER_RETIRED_SKILL),
    antigravity: preservedSkillProblems(scenario.antigravity, RETIRED_SKILL, USER_RETIRED_SKILL),
  };
}

async function observeLiveNameCollision(scenario: Scenario, collidingSkill: string): Promise<LiveNameCollision> {
  await runSetup(scenario.home);
  for (const home of hostHomes(scenario)) {
    const skill = join(home, "skills", collidingSkill);
    rmSync(skill, { recursive: true, force: true });
    mkdirSync(skill);
    writeFileSync(join(skill, "SKILL.md"), USER_LIVE_SKILL);
  }
  const log = await runSetup(scenario.home);
  const collision = {
    skips: countExactLines(log, `  skipped (not kit-managed): ${collidingSkill}`),
    problems: hostHomes(scenario).flatMap((home) => [
      ...preservedSkillProblems(home, collidingSkill, USER_LIVE_SKILL),
      ...unchangedTreeProblems(join(home, "skills", collidingSkill), ["SKILL.md"]),
    ]),
  };
  for (const home of hostHomes(scenario)) rmSync(join(home, "skills", collidingSkill), { recursive: true, force: true });
  await runSetup(scenario.home);
  return { collision, recovery: allSharedPayloadProblems(scenario) };
}

function writeUnrelatedAgents(scenario: Scenario): void {
  writeFileSync(join(scenario.claude, "agents", "bystander.md"), UNRELATED_CLAUDE_AGENT);
  writeFileSync(join(scenario.codex, "agents", "bystander.toml"), UNRELATED_CODEX_AGENT);
  writeFileSync(join(scenario.antigravity, "agents", "bystander.md"), UNRELATED_ANTIGRAVITY_AGENT);
}

function preservedUnrelatedProblems(scenario: Scenario): string[] {
  return [
    ...contentProblems(join(scenario.claude, "agents", "bystander.md"), UNRELATED_CLAUDE_AGENT),
    ...contentProblems(join(scenario.codex, "agents", "bystander.toml"), UNRELATED_CODEX_AGENT),
    ...contentProblems(join(scenario.antigravity, "agents", "bystander.md"), UNRELATED_ANTIGRAVITY_AGENT),
  ];
}

function preservedAgentProblems(hostHome: string, definition: { extension: string; content: string; role: string }): string[] {
  return [
    ...contentProblems(join(hostHome, "agents", `${definition.role}.${definition.extension}`), definition.content),
    ...absenceProblems(join(hostHome, "agents", `${AGENT_MARKER_PREFIX}${definition.role}`)),
  ];
}

async function observeAgentCollision(scenario: Scenario, role: string): Promise<ExecutorCollision> {
  await runSetup(scenario.home);
  const marker = `${AGENT_MARKER_PREFIX}${role}`;
  rmSync(join(scenario.claude, "agents", marker));
  rmSync(join(scenario.codex, "agents", marker));
  rmSync(join(scenario.antigravity, "agents", marker));
  writeFileSync(join(scenario.claude, "agents", `${role}.md`), USER_CLAUDE_EXECUTOR);
  writeFileSync(join(scenario.codex, "agents", `${role}.toml`), USER_CODEX_EXECUTOR);
  writeFileSync(join(scenario.antigravity, "agents", `${role}.md`), USER_ANTIGRAVITY_EXECUTOR);
  writeUnrelatedAgents(scenario);
  const log = await runSetup(scenario.home);
  const collision = {
    skips: countMatchingLines(log, `skipped (not kit-managed): agents/${role}`),
    claude: preservedAgentProblems(scenario.claude, { extension: "md", content: USER_CLAUDE_EXECUTOR, role }),
    codex: preservedAgentProblems(scenario.codex, { extension: "toml", content: USER_CODEX_EXECUTOR, role }),
    antigravity: preservedAgentProblems(scenario.antigravity, { extension: "md", content: USER_ANTIGRAVITY_EXECUTOR, role }),
    unrelatedClaude: contentProblems(join(scenario.claude, "agents", "bystander.md"), UNRELATED_CLAUDE_AGENT),
    unrelatedCodex: contentProblems(join(scenario.codex, "agents", "bystander.toml"), UNRELATED_CODEX_AGENT),
    unrelatedAntigravity: contentProblems(join(scenario.antigravity, "agents", "bystander.md"), UNRELATED_ANTIGRAVITY_AGENT),
  };
  const rerunLog = await runSetup(scenario.home);
  return {
    ...collision,
    reinstall: {
      skips: countMatchingLines(rerunLog, `skipped (not kit-managed): agents/${role}`),
      problems: [
        ...preservedAgentProblems(scenario.claude, { extension: "md", content: USER_CLAUDE_EXECUTOR, role }),
        ...preservedAgentProblems(scenario.codex, { extension: "toml", content: USER_CODEX_EXECUTOR, role }),
        ...preservedAgentProblems(scenario.antigravity, { extension: "md", content: USER_ANTIGRAVITY_EXECUTOR, role }),
        ...preservedUnrelatedProblems(scenario),
      ],
    },
  };
}

function orphanAgents(hostHome: string, extension: string, dir = AGENTS_DIR): void {
  for (const name of agentSources(extension, dir)) {
    rmSync(join(hostHome, "agents", name));
    writeFileSync(join(hostHome, "agents", `${AGENT_MARKER_PREFIX}${basename(name, `.${extension}`)}`), "");
  }
}

async function observeOrphanRecovery(scenario: Scenario): Promise<OrphanRecovery> {
  await runSetup(scenario.home);
  writeUnrelatedAgents(scenario);
  orphanAgents(scenario.claude, "md");
  orphanAgents(scenario.codex, "toml");
  orphanAgents(scenario.antigravity, "md", ANTIGRAVITY_AGENTS_DIR);
  await runSetup(scenario.home);
  return {
    claudeAgent: agentProblems(scenario.claude, "md"),
    codexAgent: agentProblems(scenario.codex, "toml"),
    antigravityAgent: agentProblems(scenario.antigravity, "md", ANTIGRAVITY_AGENTS_DIR),
    unrelated: preservedUnrelatedProblems(scenario),
  };
}

async function observeWholeHomeConflict(scenario: Scenario): Promise<RefusedRun> {
  const reference = join(scenario.claude, "references", "user.txt");
  const coreRules = join(scenario.codex, "CORE_RULES.md");
  const antigravityRules = join(scenario.antigravityShared, "CORE_RULES.md");
  mkdirSync(dirname(reference), { recursive: true });
  mkdirSync(scenario.codex, { recursive: true });
  mkdirSync(scenario.antigravityShared, { recursive: true });
  writeFileSync(reference, USER_CLAUDE_REFERENCE);
  writeFileSync(coreRules, USER_CODEX_CORE_RULES);
  writeFileSync(antigravityRules, USER_ANTIGRAVITY_CORE_RULES);
  const run = await spawnSetup(scenario.home);
  return {
    ...run,
    problems: [
      ...contentProblems(reference, USER_CLAUDE_REFERENCE),
      ...contentProblems(coreRules, USER_CODEX_CORE_RULES),
      ...contentProblems(antigravityRules, USER_ANTIGRAVITY_CORE_RULES),
      ...unchangedTreeProblems(scenario.home, CONFLICT_ENTRIES),
    ],
  };
}

function claudeAndCodexInstallProblems(scenario: Scenario): string[] {
  return [
    ...sharedPayloadProblems(scenario.claude),
    ...sharedPayloadProblems(scenario.codex),
    ...agentProblems(scenario.claude, "md"),
    ...agentProblems(scenario.codex, "toml"),
    ...ruleFileProblems(scenario.claude),
    ...kitEntryProblems(installedKitEntry(join(scenario.claude, "settings.json"))),
    ...preCompactEntryProblems(installedKitEntry(join(scenario.claude, "settings.json"), PRE_COMPACT_EVENT)),
    ...sessionEntryProblems(installedKitEntry(join(scenario.claude, "settings.json"), SESSION_EVENT)),
    ...contentProblems(join(scenario.codex, "AGENTS.md"), `${CODEX_BLOCK}\n`),
  ];
}

async function observeAntigravitySharedFile(scenario: Scenario): Promise<RefusedRun> {
  mkdirSync(dirname(scenario.antigravityShared), { recursive: true });
  writeFileSync(scenario.antigravityShared, USER_ANTIGRAVITY_SHARED_FILE);
  const run = await spawnSetup(scenario.home);
  return {
    ...run,
    problems: [
      ...contentProblems(scenario.antigravityShared, USER_ANTIGRAVITY_SHARED_FILE),
      ...absenceProblems(scenario.antigravity),
      ...claudeAndCodexInstallProblems(scenario),
    ],
  };
}

async function observeAntigravitySharedLink(scenario: Scenario): Promise<RefusedRun> {
  const target = join(scenario.root, "user-shared-dir");
  const targetFile = join(target, "user.txt");
  mkdirSync(target, { recursive: true });
  writeFileSync(targetFile, USER_ANTIGRAVITY_SHARED_TARGET);
  mkdirSync(dirname(scenario.antigravityShared), { recursive: true });
  symlinkSync(target, scenario.antigravityShared);
  const run = await spawnSetup(scenario.home);
  return {
    ...run,
    problems: [
      ...linkProblems(scenario.antigravityShared, target),
      ...contentProblems(targetFile, USER_ANTIGRAVITY_SHARED_TARGET),
      ...unchangedTreeProblems(target, ["user.txt"]),
      ...absenceProblems(scenario.antigravity),
      ...claudeAndCodexInstallProblems(scenario),
    ],
  };
}

async function observeUnmarkedAntigravityLegacy(scenario: Scenario): Promise<UnmarkedAntigravityLegacy> {
  const legacyReferences = join(scenario.antigravity, "references");
  const legacyReferenceFile = join(legacyReferences, "user.md");
  const legacyCoreRules = join(scenario.antigravity, "CORE_RULES.md");
  mkdirSync(legacyReferences, { recursive: true });
  writeFileSync(legacyReferenceFile, USER_ANTIGRAVITY_LEGACY_REFERENCE);
  writeFileSync(legacyCoreRules, USER_ANTIGRAVITY_CORE_RULES);
  const run = await spawnSetup(scenario.home);
  return {
    ...run,
    legacy: [
      ...contentProblems(legacyReferenceFile, USER_ANTIGRAVITY_LEGACY_REFERENCE),
      ...unchangedTreeProblems(legacyReferences, ["user.md"]),
      ...absenceProblems(join(legacyReferences, MARKER)),
      ...contentProblems(legacyCoreRules, USER_ANTIGRAVITY_CORE_RULES),
      ...absenceProblems(join(scenario.antigravity, CORE_RULES_MARKER)),
    ],
    installed: [
      ...sharedRootPayloadProblems(scenario.antigravityShared),
      ...installedSkillsProblems(scenario.antigravity, scenario.antigravityShared, antigravitySkillLinkRewrite),
      ...agentProblems(scenario.antigravity, "md", ANTIGRAVITY_AGENTS_DIR),
      ...ruleFileProblems(scenario.antigravity, ANTIGRAVITY_RULE_FRONTMATTER),
    ],
  };
}

async function observeAntigravityLegacyCoreRulesDir(scenario: Scenario): Promise<AntigravityLegacyCoreRulesDir> {
  const legacyCoreRules = join(scenario.antigravity, "CORE_RULES.md");
  const legacyCoreRulesFile = join(legacyCoreRules, "user.md");
  const legacyCoreRulesMarker = join(scenario.antigravity, CORE_RULES_MARKER);
  mkdirSync(legacyCoreRules, { recursive: true });
  writeFileSync(legacyCoreRulesFile, USER_ANTIGRAVITY_LEGACY_CORE_RULES_DIR_FILE);
  writeFileSync(legacyCoreRulesMarker, "");
  const run = await spawnSetup(scenario.home);
  return {
    ...run,
    legacy: [
      pathKind(legacyCoreRules) === "directory"
        ? []
        : [`expected a preserved directory at ${legacyCoreRules} (found ${pathKind(legacyCoreRules)})`],
      contentProblems(legacyCoreRulesFile, USER_ANTIGRAVITY_LEGACY_CORE_RULES_DIR_FILE),
      unchangedTreeProblems(legacyCoreRules, ["user.md"]),
      markerProblems(legacyCoreRulesMarker),
    ].flat(),
    installed: [
      ...sharedRootPayloadProblems(scenario.antigravityShared),
      ...installedSkillsProblems(scenario.antigravity, scenario.antigravityShared, antigravitySkillLinkRewrite),
      ...agentProblems(scenario.antigravity, "md", ANTIGRAVITY_AGENTS_DIR),
      ...ruleFileProblems(scenario.antigravity, ANTIGRAVITY_RULE_FRONTMATTER),
    ],
  };
}

async function observeLinkedAntigravityConfig(scenario: Scenario): Promise<string[]> {
  const configTarget = join(scenario.home, LINKED_CONFIG_DIR);
  mkdirSync(configTarget, { recursive: true });
  mkdirSync(dirname(scenario.antigravity), { recursive: true });
  symlinkSync(configTarget, scenario.antigravity);
  await runSetup(scenario.home);
  return [
    ...(pathKind(scenario.antigravity) === "symlink" ? [] : [`expected ${scenario.antigravity} to stay a symlink`]),
    ...sharedPayloadProblems(
      scenario.antigravity,
      scenario.antigravityShared,
      antigravityLinkRewrite(LINKED_CONFIG_REFERENCES_TARGET),
    ),
    ...agentProblems(scenario.antigravity, "md", ANTIGRAVITY_AGENTS_DIR),
    ...ruleFileProblems(scenario.antigravity, ANTIGRAVITY_RULE_FRONTMATTER),
  ];
}

function linkSkills(scenario: Scenario, target: string): void {
  mkdirSync(scenario.claude, { recursive: true });
  symlinkSync(target, join(scenario.claude, "skills"));
}

function reclaimedProblems(scenario: Scenario): string[] {
  const skills = join(scenario.claude, "skills");
  const kind = pathKind(skills);
  if (kind !== "directory") return [`expected a reclaimed skills directory, found ${kind}: ${skills}`];
  return skillNames().flatMap((name) => folderMarkerProblems(join(skills, name)));
}

function preservedTargetProblems(target: string): string[] {
  return pathKind(target) === "directory" ? [] : [`a link target was removed through the symlink: ${target}`];
}

async function observeRepoLink(scenario: Scenario): Promise<string[]> {
  linkSkills(scenario, join(REPO_DIR, "skills"));
  await runSetup(scenario.home);
  return [...reclaimedProblems(scenario), ...preservedTargetProblems(join(REPO_DIR, "skills"))];
}

async function observeDanglingLink(scenario: Scenario): Promise<string[]> {
  linkSkills(scenario, join(scenario.root, "never-created", "skills"));
  await runSetup(scenario.home);
  return reclaimedProblems(scenario);
}

async function observeForeignKitLink(scenario: Scenario): Promise<string[]> {
  const foreignKit = join(scenario.root, "foreign-kit");
  mkdirSync(join(foreignKit, "skills"), { recursive: true });
  mkdirSync(join(foreignKit, "references"), { recursive: true });
  writeFileSync(join(foreignKit, "setup.ts"), "// a second kit checkout\n");
  writeFileSync(join(foreignKit, "CORE_RULES.md"), "# a second kit checkout\n");
  linkSkills(scenario, join(foreignKit, "skills"));
  await runSetup(scenario.home);
  return [...reclaimedProblems(scenario), ...preservedTargetProblems(join(foreignKit, "skills"))];
}

async function observeLinkedEntry(scenario: Scenario): Promise<string[]> {
  const target = join(scenario.root, "user-owned-marked", LINKED_ENTRY_NAME);
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, MARKER), "");
  writeFileSync(join(target, "SKILL.md"), LINKED_ENTRY_SKILL);
  for (const home of hostHomes(scenario)) {
    mkdirSync(join(home, "skills"), { recursive: true });
    symlinkSync(target, join(home, "skills", LINKED_ENTRY_NAME));
  }
  await runSetup(scenario.home);
  return [
    ...hostHomes(scenario).flatMap((home) => {
      const link = join(home, "skills", LINKED_ENTRY_NAME);
      const kind = pathKind(link);
      return kind === "symlink" ? [] : [`the sweep removed a linked entry whose target holds a marker: ${link} (found ${kind})`];
    }),
    ...preservedTargetProblems(target),
    ...contentProblems(join(target, "SKILL.md"), LINKED_ENTRY_SKILL),
  ];
}

async function observeUserLink(scenario: Scenario): Promise<RefusedRun> {
  const target = join(scenario.root, "user-owned", "skills");
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "SKILL.md"), USER_LINK_SKILL);
  linkSkills(scenario, target);
  const run = await spawnSetup(scenario.home);
  return {
    ...run,
    problems: [
      pathKind(join(scenario.claude, "skills")) === "symlink"
        ? []
        : ["the user's skills symlink was reclaimed rather than refused"],
      contentProblems(join(target, "SKILL.md"), USER_LINK_SKILL),
      markerProblems(join(scenario.codex, CORE_RULES_MARKER)),
    ].flat(),
  };
}

function claudeRuleFile(scenario: Scenario): string {
  return join(scenario.claude, "rules", RULE_FILE);
}

function antigravityRuleFile(scenario: Scenario): string {
  return join(scenario.antigravity, "rules", RULE_FILE);
}

async function observeRuleOwner(scenario: Scenario, ruleFile: string, content: string): Promise<CollisionRun & SetupRun> {
  mkdirSync(dirname(ruleFile), { recursive: true });
  writeFileSync(ruleFile, content);
  const run = await spawnSetup(scenario.home);
  return {
    ...run,
    skips: countExactLines(run.log, RULE_FILE_SKIP),
    problems: [
      ...contentProblems(ruleFile, content),
      ...absenceProblems(join(dirname(ruleFile), CORE_RULES_MARKER)),
    ],
  };
}

async function observeLinkedRule(scenario: Scenario): Promise<CollisionRun & SetupRun> {
  const ruleFile = claudeRuleFile(scenario);
  const target = join(scenario.root, "user-rule.md");
  mkdirSync(dirname(ruleFile), { recursive: true });
  writeFileSync(join(dirname(ruleFile), CORE_RULES_MARKER), "");
  writeFileSync(target, USER_RULE_FILE);
  symlinkSync(target, ruleFile);
  const run = await spawnSetup(scenario.home);
  return {
    ...run,
    skips: countExactLines(run.log, RULE_FILE_SKIP),
    problems: [...linkProblems(ruleFile, target), ...contentProblems(target, USER_RULE_FILE)],
  };
}

async function observeDanglingRule(scenario: Scenario): Promise<CollisionRun & SetupRun> {
  const ruleFile = claudeRuleFile(scenario);
  const target = join(scenario.root, "missing-rule.md");
  mkdirSync(dirname(ruleFile), { recursive: true });
  symlinkSync(target, ruleFile);
  const run = await spawnSetup(scenario.home);
  return {
    ...run,
    skips: countExactLines(run.log, RULE_FILE_SKIP),
    problems: [
      ...linkProblems(ruleFile, target),
      ...absenceProblems(target),
      ...absenceProblems(join(dirname(ruleFile), CORE_RULES_MARKER)),
    ],
  };
}

function orcaHooks(entries: readonly unknown[], events = {}): string {
  return settingsText({ version: 1, hooks: { SessionStart: entries, Stop: [commandEntry("orca stop")], ...events } });
}

const ORCA_STARTS = ["orca start", "orca report"].map((command) => ({
  hooks: [{ type: "command", command, timeout: 10, statusMessage: "Starting Orca" }],
}));

interface McpHook {
  readonly type: "mcp_tool";
  readonly server: string;
  readonly tool: string;
}

const USER_MCP_HOOK: McpHook = { type: "mcp_tool", server: "docs", tool: "lookup" };
const UNMOVED_MCP_HOOK: McpHook = { type: "mcp_tool", server: "scanner", tool: "check" };
const USER_PROMPT_HOOK = { type: "prompt", prompt: "Summarize the open work." };
const USER_ENV_HOOK: HookCommand = { type: "command", command: "API_TOKEN=secret notify-user" };
const USER_EXTRA_ENV_HOOKS: readonly HookCommand[] = [
  "LABEL+=sample-value notify-user",
  'LABEL+="two append-words" notify-user',
  'AUTH="Bearer quoted-secret" notify-user',
  "TOKEN=escaped\\ tail-secret notify-user",
  "TOKEN='one two-secret three' notify-user",
  "(TOKEN=subshell-secret notify-user)",
  "TOKEN=(array-secret more) notify-user",
  "TOKENS+=( append-array-secret ) notify-user",
  "TOK[0]=subscript-secret notify-user",
  "PATH+=:/opt/bin;notify-user separator-secret",
  "X=1&&notify-user operator-secret",
  "env TOKEN=env-secret notify-user",
  "FIRST=first-secret SECOND+=second-secret notify-user argument-secret",
  "TOKEN=lone-secret",
  "TOKEN=plain\u00a0nbsp-secret notify-user",
  "TOKEN=plain\rreturn-secret notify-user",
].map((command) => ({ type: "command", command }));
const HOOK_SECRETS = [
  "API_TOKEN",
  "quoted-secret",
  "tail-secret",
  "two-secret",
  "LABEL+",
  "sample-value",
  "append-words",
  "subshell-secret",
  "array-secret",
  "subscript-secret",
  "separator-secret",
  "operator-secret",
  "env-secret",
  "first-secret",
  "second-secret",
  "argument-secret",
  "lone-secret",
  "nbsp-secret",
  "return-secret",
];

function movedHookProblems(stdout: string, names: readonly string[]): string[] {
  if (names.length === 0) return stdout.includes(MOVED_HOOKS_NOTICE) ? [`setup named moved Codex hooks although none moved:\n${stdout}`] : [];
  const named = `${MOVED_HOOKS_NOTICE}${names.join(", ")}.`;
  const problems = HOOK_SECRETS.some((secret) => stdout.includes(secret)) ? [`setup printed a hook's environment assignment:\n${stdout}`] : [];
  return stdout.includes(named) ? problems : [...problems, `setup did not name the moved Codex hooks as ${named}\n${stdout}`];
}

async function observeHookMerge(scenario: Scenario): Promise<SettingsMerge> {
  const { subagent: kitEntry, preCompact, session, codexSession } = await referenceKitEntries();
  const hooks = join(scenario.codex, "hooks.json");
  mkdirSync(scenario.codex, { recursive: true });
  const [orcaStart, last] = ORCA_STARTS;
  const first = { hooks: [...orcaStart.hooks, UNMOVED_MCP_HOOK] };
  const shared = { matcher: "startup", hooks: [USER_COMPACT_HOOK, USER_MCP_HOOK, ...last.hooks, USER_PROMPT_HOOK, USER_ENV_HOOK, ...USER_EXTRA_ENV_HOOKS] };
  const mixed = {
    ...shared,
    hooks: [USER_COMPACT_HOOK, ...codexSession.hooks, USER_MCP_HOOK, ...last.hooks, USER_PROMPT_HOOK, ...codexSession.hooks, USER_ENV_HOOK, ...USER_EXTRA_ENV_HOOKS],
  };
  const [prompt] = CODEX_EVENTS.UserPromptSubmit;
  const userPrompt = commandEntry(`${legacyWatchdog(prompt.hooks[0].command)} --user`);
  writeFileSync(hooks, orcaHooks([first, mixed, USER_RESUME, codexSession], {
    UserPromptSubmit: [{ hooks: [...userPrompt.hooks, ...prompt.hooks] }, commandEntry(legacyWatchdog(prompt.hooks[0].command))],
  }));
  const settings = join(scenario.claude, "settings.json");
  const input = withHookEntries(USER_SETTINGS, {
    [HOOK_EVENT]: [
      USER_SUBAGENT_ENTRY,
      { matcher: "Explore", hooks: [...kitEntry.hooks, USER_EXPLORE_HOOK] },
      USER_PLAN_ENTRY,
      { matcher: "Plan", hooks: kitEntry.hooks },
      USER_RULE_READER_ENTRY,
    ],
    [PRE_COMPACT_EVENT]: [
      USER_MANUAL_COMPACT_ENTRY,
      { matcher: "auto", hooks: [USER_COMPACT_HOOK, ...preCompact.hooks] },
      USER_AUTO_COMPACT_ENTRY,
      preCompact,
    ],
    [SESSION_EVENT]: [
      USER_START,
      { matcher: "clear", hooks: [...session.hooks, ...CLAUDE_START.hooks, ...USER_RESUME.hooks] },
      session,
      commandEntry(legacyWatchdog(CLAUDE_START.hooks[0].command)),
    ],
  });
  mkdirSync(dirname(settings), { recursive: true });
  writeFileSync(settings, settingsText(input));
  const stdout = await runSetup(scenario.home);
  const expected = withHookEntries(USER_SETTINGS, {
    [HOOK_EVENT]: [
      USER_SUBAGENT_ENTRY,
      kitEntry,
      { matcher: "Explore", hooks: [USER_EXPLORE_HOOK] },
      USER_PLAN_ENTRY,
      USER_RULE_READER_ENTRY,
    ],
    [PRE_COMPACT_EVENT]: [
      USER_MANUAL_COMPACT_ENTRY,
      preCompact,
      { matcher: "auto", hooks: [USER_COMPACT_HOOK] },
      USER_AUTO_COMPACT_ENTRY,
    ],
    [SESSION_EVENT]: [USER_START, session, CLAUDE_START, { ...USER_RESUME, matcher: "clear" }],
    ...CLAUDE_EVENTS,
    [LISTINGS_EVENT]: [USER_PRE_TOOL_ENTRY, ...CLAUDE_EVENTS.PreToolUse],
  });
  const expectedCodex = orcaHooks([first, codexSession, shared, USER_RESUME], {
    ...CODEX_EVENTS, UserPromptSubmit: [prompt, userPrompt],
  });
  return {
    merged: [...contentProblems(settings, settingsText(expected)), ...contentProblems(hooks, expectedCodex)],
    retrust: movedHookProblems(stdout, [
      `${SESSION_EVENT} hook from 1:0 to 2:0 (matcher "startup", command "echo …")`,
      `${SESSION_EVENT} hook from 1:2 to 2:1 (matcher "startup", MCP tool "docs/lookup")`,
      `${SESSION_EVENT} hook from 1:3 to 2:2 (matcher "startup", command "orca …")`,
      `${SESSION_EVENT} hook from 1:6 to 2:4 (matcher "startup", command "notify-user …")`,
      `${SESSION_EVENT} hook from 1:7 to 2:5 (matcher "startup", command "notify-user …")`,
      `${SESSION_EVENT} hook from 1:8 to 2:6 (matcher "startup", command "…")`,
      `${SESSION_EVENT} hook from 1:9 to 2:7 (matcher "startup", command "…")`,
      `${SESSION_EVENT} hook from 1:10 to 2:8 (matcher "startup", command "…")`,
      `${SESSION_EVENT} hook from 1:11 to 2:9 (matcher "startup", command "…")`,
      `${SESSION_EVENT} hook from 1:12 to 2:10 (matcher "startup", command "…")`,
      `${SESSION_EVENT} hook from 1:13 to 2:11 (matcher "startup", command "…")`,
      `${SESSION_EVENT} hook from 1:14 to 2:12 (matcher "startup", command "…")`,
      `${SESSION_EVENT} hook from 1:15 to 2:13 (matcher "startup", command "notify-user …")`,
      `${SESSION_EVENT} hook from 1:16 to 2:14 (matcher "startup", command "…")`,
      `${SESSION_EVENT} hook from 1:17 to 2:15 (matcher "startup", command "…")`,
      `${SESSION_EVENT} hook from 1:18 to 2:16 (matcher "startup", command "env …")`,
      `${SESSION_EVENT} hook from 1:19 to 2:17 (matcher "startup", command "notify-user …")`,
      `${SESSION_EVENT} hook from 1:20 to 2:18 (matcher "startup", command "…")`,
      `${SESSION_EVENT} hook from 1:21 to 2:19 (matcher "startup", command "…")`,
      `${SESSION_EVENT} hook from 1:22 to 2:20 (matcher "startup", command "…")`,
      `${SESSION_EVENT} hook from 2:0 to 3:0 (matcher "resume", command "echo …")`,
      'UserPromptSubmit hook from 0:0 to 1:0 (command "node …")',
    ]),
    drift: await settingsDriftProblems(scenario),
    rerun: await rerunProblems(scenario.home, [settings, hooks]),
  };
}

async function observeAppendedHooks(scenario: Scenario): Promise<SettingsMerge> {
  const { subagent, preCompact, session, codexSession } = await referenceKitEntries();
  const hooks = join(scenario.codex, "hooks.json");
  mkdirSync(scenario.codex, { recursive: true });
  const userStarts = [commandEntry(`${codexSession.hooks[0].command} --user`, "^compact$"), ...ORCA_STARTS];
  writeFileSync(hooks, orcaHooks(userStarts));
  const settings = join(scenario.claude, "settings.json");
  const userSubagent = [USER_SUBAGENT_ENTRY, USER_RULE_READER_ENTRY, USER_PLAN_ENTRY];
  const userPreCompact = [USER_MANUAL_COMPACT_ENTRY, USER_SUMMARY_READER_ENTRY, USER_AUTO_COMPACT_ENTRY];
  mkdirSync(dirname(settings), { recursive: true });
  writeFileSync(
    settings,
    settingsText(withHookEntries(USER_SETTINGS, { [HOOK_EVENT]: userSubagent, [PRE_COMPACT_EVENT]: userPreCompact, [SESSION_EVENT]: [USER_START, USER_RESUME] })),
  );
  const stdout = await runSetup(scenario.home);
  const expected = withHookEntries(USER_SETTINGS, {
    [HOOK_EVENT]: [...userSubagent, subagent],
    [PRE_COMPACT_EVENT]: [...userPreCompact, preCompact],
    [SESSION_EVENT]: [USER_START, USER_RESUME, session, CLAUDE_START],
    ...CLAUDE_EVENTS,
    [LISTINGS_EVENT]: [USER_PRE_TOOL_ENTRY, ...CLAUDE_EVENTS.PreToolUse],
  });
  return {
    merged: [...contentProblems(settings, settingsText(expected)), ...contentProblems(hooks, orcaHooks([...userStarts, codexSession], CODEX_EVENTS))],
    retrust: movedHookProblems(stdout, []),
    drift: await settingsDriftProblems(scenario),
    rerun: await rerunProblems(scenario.home, [settings, hooks]),
  };
}

async function observeNullHookLists(scenario: Scenario): Promise<NullListMerge> {
  const { subagent, preCompact, session, codexSession } = await referenceKitEntries();
  const hooks = join(scenario.codex, "hooks.json");
  mkdirSync(scenario.codex, { recursive: true });
  writeFileSync(hooks, settingsText({ hooks: { SessionStart: null } }));
  const settings = join(scenario.claude, "settings.json");
  mkdirSync(dirname(settings), { recursive: true });
  writeFileSync(
    settings,
    settingsText({ ...SYNCED_USER_SETTINGS, hooks: { ...SYNCED_USER_SETTINGS.hooks, [HOOK_EVENT]: null, [PRE_COMPACT_EVENT]: null, [SESSION_EVENT]: null } }),
  );
  const run = await spawnSetup(scenario.home);
  return {
    merged: [
      ...(run.status === 0 ? [] : [`setup.ts exited ${run.status} over null hook lists:\n${run.log}`]),
      ...contentProblems(hooks, settingsText({ hooks: { SessionStart: [codexSession], ...CODEX_EVENTS } })),
      ...contentProblems(
        settings,
        settingsText(withHookEntries(SYNCED_USER_SETTINGS, { [HOOK_EVENT]: [subagent], [PRE_COMPACT_EVENT]: [preCompact], [SESSION_EVENT]: [session, CLAUDE_START], ...CLAUDE_EVENTS })),
      ),
    ],
    drift: await settingsDriftProblems(scenario),
  };
}

async function observeRefusedFile(scenario: Scenario, path: string, text: string): Promise<RefusedRun> {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  const run = await spawnSetup(scenario.home);
  return {
    ...run,
    problems: [
      ...contentProblems(path, text),
      ...ruleFileProblems(scenario.claude),
      ...sharedPayloadProblems(scenario.codex),
    ],
  };
}

async function codexConfigProblems(scenario: Scenario, config: string, expectNotice: boolean): Promise<string[]> {
  const configPath = join(scenario.codex, "config.toml");
  mkdirSync(scenario.codex, { recursive: true });
  writeFileSync(configPath, config);
  const stdout = await runSetup(scenario.home);
  return [
    ...sessionEntryProblems(installedKitEntry(join(scenario.codex, "hooks.json"), SESSION_EVENT), "codex"),
    ...contentProblems(configPath, config),
    ...(stdout.includes(SPLIT_HOOKS_NOTICE) === expectNotice ? [] : [`expected the split-hooks notice ${expectNotice ? "in" : "absent from"} stdout:\n${stdout}`]),
  ];
}

async function observeDanglingSettings(scenario: Scenario): Promise<RefusedRun> {
  const settings = join(scenario.claude, "settings.json");
  const target = join(scenario.root, "missing-settings-parent", "settings.json");
  mkdirSync(dirname(settings), { recursive: true });
  symlinkSync(target, settings);
  const run = await spawnSetup(scenario.home);
  return {
    ...run,
    problems: [
      ...linkProblems(settings, target),
      ...(pathKind(target) === "absent" ? [] : ["the settings link target must remain absent"]),
      ...sharedPayloadProblems(scenario.codex),
      ...contentProblems(join(scenario.codex, "AGENTS.md"), `${CODEX_BLOCK}\n`),
    ],
  };
}

async function observeLinkedFiles(scenario: Scenario): Promise<LinkedFiles> {
  const { subagent, preCompact, session, codexSession } = await referenceKitEntries();
  const synced = join(scenario.root, "synced");
  const syncedSettings = join(synced, "settings.json");
  const syncedHooks = join(synced, "hooks.json");
  const codexHooks = join(scenario.codex, "hooks.json");
  const syncedCodexAgents = join(synced, "codex-AGENTS.md");
  const settings = join(scenario.claude, "settings.json");
  const codexAgents = join(scenario.codex, "AGENTS.md");
  mkdirSync(synced, { recursive: true });
  mkdirSync(dirname(settings), { recursive: true });
  mkdirSync(dirname(codexAgents), { recursive: true });
  writeFileSync(syncedSettings, settingsText(SYNCED_USER_SETTINGS));
  writeFileSync(syncedHooks, settingsText({ hooks: null }));
  symlinkSync(syncedHooks, codexHooks);
  writeFileSync(syncedCodexAgents, SYNCED_CODEX_LINE);
  symlinkSync(syncedSettings, settings);
  symlinkSync(syncedCodexAgents, codexAgents);
  await runSetup(scenario.home);
  return {
    settings: [
      ...linkProblems(settings, syncedSettings),
      ...contentProblems(
        syncedSettings,
        settingsText(withHookEntries(SYNCED_USER_SETTINGS, { [HOOK_EVENT]: [subagent], [PRE_COMPACT_EVENT]: [preCompact], [SESSION_EVENT]: [session, CLAUDE_START], ...CLAUDE_EVENTS })),
      ),
    ],
    codexHooks: [
      ...linkProblems(codexHooks, syncedHooks),
      ...contentProblems(syncedHooks, settingsText({ hooks: { SessionStart: [codexSession], ...CODEX_EVENTS } })),
    ],
    codexAgents: [
      ...linkProblems(codexAgents, syncedCodexAgents),
      ...contentProblems(syncedCodexAgents, `${SYNCED_CODEX_LINE}\n\n${CODEX_BLOCK}\n`),
    ],
  };
}

async function observeCodexBlockEdits(scenario: Scenario): Promise<CodexBlockEdits> {
  const codexAgents = join(scenario.codex, "AGENTS.md");
  mkdirSync(dirname(codexAgents), { recursive: true });
  writeFileSync(codexAgents, USER_CODEX_LINE);
  await runSetup(scenario.home);
  const appended = contentProblems(codexAgents, `${USER_CODEX_LINE}\n${CODEX_BLOCK}\n`);
  const rerun = await rerunProblems(scenario.home, [codexAgents]);
  const replacing = async (block: string): Promise<string[]> => {
    writeFileSync(codexAgents, `${USER_CODEX_HEAD}${block}${USER_CODEX_TAIL}`);
    await runSetup(scenario.home);
    return contentProblems(codexAgents, `${USER_CODEX_HEAD}${CODEX_BLOCK}${USER_CODEX_TAIL}`);
  };
  const replaced = await replacing(STALE_CODEX_BLOCK);
  const noteAdded = await replacing(NOTELESS_CODEX_BLOCK);
  return { appended, rerun, replaced, noteAdded };
}

async function observeRenamedWrites(scenario: Scenario): Promise<string[]> {
  const paths = [join(scenario.claude, "settings.json"), join(scenario.codex, "AGENTS.md")];
  for (const path of paths) mkdirSync(dirname(path), { recursive: true });
  writeFileSync(paths[0], settingsText(USER_SETTINGS));
  writeFileSync(paths[1], USER_CODEX_LINE);
  const modes = [0o600, 0o640];
  paths.forEach((path, index) => chmodSync(path, modes[index]));
  const inodes = paths.map((path) => statSync(path).ino);
  await runSetup(scenario.home);
  const octal = (mode: number): string => mode.toString(8).padStart(4, "0");
  return paths.flatMap((path, index) => {
    const stats = statSync(path);
    const mode = stats.mode & 0o7777;
    return [
      ...(stats.ino === inodes[index] ? [`${path} was rewritten in place rather than replaced by rename`] : []),
      ...(mode === modes[index] ? [] : [`${path} changed mode from ${octal(modes[index])} to ${octal(mode)}`]),
      ...readdirSync(dirname(path))
        .filter((name) => name.includes(".agents-kit-tmp."))
        .map((name) => `a temporary file was left beside ${path}: ${name}`),
    ];
  });
}

function blockedRulesProblems(scenario: Scenario): string[] {
  return [
    ...kitEntryProblems(installedKitEntry(join(scenario.claude, "settings.json"))),
    ...preCompactEntryProblems(installedKitEntry(join(scenario.claude, "settings.json"), PRE_COMPACT_EVENT)),
    ...sessionEntryProblems(installedKitEntry(join(scenario.claude, "settings.json"), SESSION_EVENT)),
    ...sharedPayloadProblems(scenario.codex),
    ...contentProblems(join(scenario.codex, "AGENTS.md"), `${CODEX_BLOCK}\n`),
  ];
}

async function observeDanglingRules(scenario: Scenario): Promise<RefusedRun> {
  const rules = join(scenario.claude, "rules");
  const target = join(scenario.root, "missing-rules-parent", "rules");
  mkdirSync(dirname(rules), { recursive: true });
  symlinkSync(target, rules);
  const run = await spawnSetup(scenario.home);
  return {
    ...run,
    problems: [...linkProblems(rules, target), ...absenceProblems(target), ...blockedRulesProblems(scenario)],
  };
}

async function observeRulesFile(scenario: Scenario): Promise<RefusedRun> {
  const rules = join(scenario.claude, "rules");
  mkdirSync(dirname(rules), { recursive: true });
  writeFileSync(rules, RULES_FILE_TEXT);
  const run = await spawnSetup(scenario.home);
  return {
    ...run,
    problems: [...contentProblems(rules, RULES_FILE_TEXT), ...blockedRulesProblems(scenario)],
  };
}

function assertNoProblems(problems: readonly string[], message: string): void {
  assert.ok(problems.length === 0, `${message}:\n  ${problems.join("\n  ")}`);
}

function assertRefusal(refused: SetupRun, diagnostic: string, message: string): void {
  assert.strictEqual(refused.status, 1, `setup.ts must exit 1 when ${message}:\n${refused.log}`);
  assert.ok(refused.stderr.includes(diagnostic), `stderr must name the refused file:\n${refused.log}`);
  assert.doesNotMatch(refused.stderr, /not this kit's/, "a refusal must not count as a script mismatch");
}

before(assertTestRootIsolated);

after(() => {
  assert.ok(TEST_ROOT.startsWith(TEST_ROOT_PREFIX), `refusing to remove an unexpected test root: ${TEST_ROOT}`);
  rmSync(TEST_ROOT, { recursive: true, force: true });
});

describe("concurrent", { concurrency: 6 }, () => {
test("the compaction summary reference stays under the hook output limit", () => {
  const text = readFileSync(join(REPO_DIR, SUMMARY_REFERENCE), "utf8");
  assert.ok(
    text.length < HOOK_CONTEXT_LIMIT,
    `${SUMMARY_REFERENCE} holds ${text.length} characters; Claude Code cuts hook output at ${HOOK_CONTEXT_LIMIT}`,
  );
});
test("the repository agents/ directory holds no subdirectory for the Claude Code plugin scan to register", () => {
  const subdirectories = readdirSync(AGENTS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join("agents", entry.name));
  assertNoProblems(
    subdirectories,
    "the Claude Code plugin scans agents/ recursively, so every definition under a subdirectory of agents/ would register as a plugin agent",
  );
});

describe("an import of setup.ts", () => {
  const scenario = useScenario("import-only");

  test("importing setup.ts installs nothing", async () => {
    assertIsolatedHome(scenario.home);
    const run = await spawnCollect(
      process.execPath,
      ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(SETUP).href)});`],
      { env: { ...process.env, NODE_OPTIONS, HOME: scenario.home } },
    );
    assert.deepStrictEqual(
      { status: run.status, stdout: run.stdout, stderr: run.diagnostic, home: readdirSync(scenario.home) },
      { status: 0, stdout: "", stderr: "", home: [] },
    );
  });
});

describe("setup.ts given an argument", () => {
  const scenario = useScenario("setup-argument");

  for (const arg of ["--help", "--dry-run", "home"]) {
    test(`${arg} prints the usage line, exits 2 and installs nothing`, async () => {
      const run = await spawnSetup(scenario.home, [arg]);
      assert.deepStrictEqual([run.status, run.stdout], [2, ""], run.log);
      assert.match(run.stderr, /^usage: node setup\.ts$/m);
      assert.deepStrictEqual(readdirSync(scenario.home), []);
    });
  }
});

describe("a clean install into an empty home", () => {
  const scenario = useScenario("clean-install");
  let clean: CleanInstall;
  before(async () => {
    clean = frozen(await observeCleanInstall(scenario));
  });

  test("clean install agent definitions match their sources in all three homes", () => {
    assertNoProblems(clean.claudeAgent, "a clean install must deploy every Claude agent under its marker");
    assertNoProblems(clean.codexAgent, "a clean install must deploy every Codex agent under its marker");
    assertNoProblems(clean.antigravityAgent, "a clean install must deploy every Antigravity agent under its marker");
  });

  test("clean install excludes foreign native agent formats", () => {
    assertNoProblems(clean.foreignFormats, "each host takes only the agent format it consumes");
  });

  test("shared skills, references, and CORE_RULES.md install unchanged in all three homes", () => {
    assertNoProblems(clean.claudePayload, "the Claude home must hold the kit payload byte for byte");
    assertNoProblems(clean.codexPayload, "the Codex home must hold the kit payload byte for byte");
    assertNoProblems(clean.antigravityPayload, "the Antigravity home must hold the kit payload byte for byte");
  });

  test("Claude clean install places CORE_RULES.md in rules/ under its marker", () => {
    assertNoProblems(clean.claudeRuleFile, "a clean install must deliver the core rules as a marked Claude rule file");
  });

  test("Antigravity clean install places CORE_RULES.md in rules/ with always_on frontmatter under its marker", () => {
    assertNoProblems(
      clean.antigravityRuleFile,
      "a clean install must deliver the core rules as a marked Antigravity always_on rule file",
    );
  });

  test("Codex clean install receives no Claude or Antigravity rule file", () => {
    assertNoProblems(clean.codexRuleFile, "Codex does not load rules/ instruction files");
  });

  test("a second run leaves the always-on core-rules files byte-identical", () => {
    assertNoProblems(clean.rerun, "a rerun with no source change must reproduce every always-on file");
  });

  test("a missing Claude settings.json receives all kit hooks, including both SessionStart entries", () => {
    assertNoProblems(clean.settingsCreated, "a clean install must create settings.json with every kit hook");
  });

  test("Codex and Antigravity clean installs receive no settings.json hook", () => {
    assertNoProblems(clean.codexSettings, "only the Claude home runs SubagentStart hooks");
    assertNoProblems(clean.antigravitySettings, "Antigravity does not receive a Claude settings.json hook");
  });

  test("the installed SubagentStart command prints the rule file as additionalContext", () => {
    assertNoProblems(clean.hookOutput, "Explore and Plan must receive the installed rule file verbatim");
  });

  test("the installed PreCompact command prints the installed compaction summary reference byte for byte", () => {
    assertNoProblems(clean.preCompactOutput, "manual and automatic compactions must receive the installed reference verbatim");
  });

  test("the installed PreCompact command prints nothing and exits 0 when the reference cannot be read", () => {
    assertNoProblems(clean.unreadableSummary, "a missing reference must never stop a compaction");
  });

  test("a clean Codex install creates hooks.json and names all three hooks to trust in /hooks", () => {
    assertNoProblems(clean.codexHooks, "only Codex receives hooks.json and needs trust");
  });

  test("health-check reports no settings.json or hooks.json drift after a clean install", () => {
    assertNoProblems(clean.settingsDrift, "the entries setup.ts writes must be the ones the drift check expects");
  });

  test("a missing Codex AGENTS.md is created holding only the core-rules block", () => {
    assertNoProblems(clean.codexBlock, "a clean install must deliver the core rules between the kit markers");
  });

  test("Claude and Antigravity homes receive no AGENTS.md block", () => {
    assertNoProblems(clean.claudeBlock, "only the Codex home reads its global AGENTS.md");
    assertNoProblems(clean.antigravityBlock, "Antigravity delivers core rules via rules/, not AGENTS.md");
  });

  test("all three hosts install regular secretary duties, and only Claude Code and Codex install a secretary adapter", () => {
    for (const home of hostHomes(scenario)) {
      const sharedRoot = home === scenario.antigravity ? scenario.antigravityShared : home;
      for (const duty of ["runbook-maintenance", "meeting-sync", "heavy-runs"]) {
        const relative = join("references", "secretary", `${duty}.md`);
        const installed = join(sharedRoot, relative);
        assert.strictEqual(pathKind(installed), "file", `${installed} must be a regular file`);
        assert.deepStrictEqual(readFileSync(installed), readFileSync(join(REPO_DIR, relative)));
      }
      const contract = readFileSync(join(sharedRoot, "references", "workflow", "secretary-contract.md"), "utf8");
      assert.match(contract, /\.\.\/secretary\/meeting-sync\.md/);
      assert.doesNotMatch(contract, /heavy-runs/);
      const coordinator = readFileSync(join(home, "skills", "start-secretary", "SKILL.md"), "utf8");
      assert.match(coordinator, /references\/secretary\/heavy-runs\.md/);
      assert.match(coordinator, /<kit-root>\/scripts\/meeting-sync-state\.ts/);
      assert.match(coordinator, /task-store\.md.*Resolving `<kit-root>`/);
      assert.strictEqual(pathKind(join(sharedRoot, SCRIPTS_DIR, "scripts", "meeting-sync-state.ts")), "file");
      if (home === scenario.antigravity) {
        assert.strictEqual(pathKind(join(home, "agents", "secretary.md")), "absent", "Antigravity has no secretary adapter");
        continue;
      }
      const extension = home === scenario.codex ? "toml" : "md";
      const adapter = readFileSync(join(home, "agents", `secretary.${extension}`), "utf8");
      if (home === scenario.claude) {
        const [header, body = ""] = adapter.split("\n---\n");
        assert.match(header, /^name: secretary$/m, "the Claude adapter carries the role name the effective-definition check selects by");
        assert.match(header, /^disallowedTools: Write, Edit, NotebookEdit, Agent, SendMessage, Monitor, TaskStop$/m);
        assert.doesNotMatch(header, /^tools:/m, "an allowlist would drop the connectors the secretary reads");
        assert.match(body, /`references\/workflow\/secretary-contract\.md`/, "the Claude adapter's body carries the citation the effective-definition check reads");
      } else {
        assert.match(adapter, /^name = "secretary"$/m, "the Codex adapter carries the role name the effective-definition check selects by");
        assert.match(adapter, /developer_instructions = """[\s\S]*secretary-contract\.md/);
        assert.doesNotMatch(adapter, /^(?:sandbox_mode|approval_policy|approvals_reviewer|default_permissions|permissions|network_access|model_provider)\s*=/m);
      }
    }
  });

  test("the installed Codex executor definition turns off the automatic skills listing", () => {
    const adapter = readFileSync(join(scenario.codex, "agents", "executor.toml"), "utf8");
    assert.match(
      adapter,
      /^skills\.include_instructions = false$/m,
      "the installed Codex executor must set skills.include_instructions = false so its launch carries no skills listing",
    );
  });

  test("all three hosts install a verifier definition carrying the role name and contract citation the session's launch checks read", () => {
    for (const [host, home, citation] of [
      ["Claude Code", scenario.claude, /`references\/workflow\/verifier-contract\.md`/],
      ["Antigravity", scenario.antigravity, /`~\/\.local\/share\/agents-kit\/references\/workflow\/verifier-contract\.md`/],
    ] as const) {
      const [header, body = ""] = readFileSync(join(home, "agents", "verifier.md"), "utf8").split("\n---\n");
      assert.match(header, /^name: verifier$/m, `the installed ${host} verifier must carry the role name its launch selects by`);
      assert.match(body, citation, `the installed ${host} verifier body must cite the contract, or the session treats the adapter as not installed`);
    }
    const codex = readFileSync(join(scenario.codex, "agents", "verifier.toml"), "utf8");
    assert.match(codex, /^name = "verifier"$/m, "the installed Codex verifier must carry the role name its launch selects by");
    assert.match(
      codex,
      /^developer_instructions = """(?:(?!""")[\s\S])*~\/\.codex\/references\/workflow\/verifier-contract\.md/m,
      "the installed Codex verifier's developer_instructions must cite the contract, or the session treats the adapter as not installed",
    );
  });

  test("installed Codex agent TOML definitions parse without permission overrides", async (t: TestContext) => {
    const probe = await observeTomlParse(scenario.codex);
    if (probe.interpreter === null) {
      t.skip("no Python carrying tomllib is installed, so the deployed TOML was not parsed");
      return;
    }
    assert.strictEqual(
      probe.status,
      0,
      `${probe.interpreter} rejected an installed Codex agent TOML or its permission overrides:\n${probe.output}`,
    );
  });

  test("Codex strict-config doctor reports a valid configuration (its exit status only reflects environmental diagnostics)", async (t: TestContext) => {
    if (process.env.AGENTS_KIT_LIVE_CODEX_DOCTOR !== "1") {
      t.skip("set AGENTS_KIT_LIVE_CODEX_DOCTOR=1 to run Codex diagnostics with network access");
      return;
    }
    const probe = await observeDoctor(scenario.codex);
    if (!probe.available) {
      t.skip("codex is not installed, so its strict-config doctor was not run");
      return;
    }
    assert.match(probe.configLine, CONFIG_VERDICT, `codex doctor reported no configuration verdict:\n${probe.summary}`);
    if (probe.configLine.includes(WARNED_CONFIG)) {
      assert.doesNotMatch(probe.detail, CUSTOM_AGENT_ERROR, `codex doctor reported a custom-agent error:\n${probe.detail}`);
    }
  });
});

describe("a managed reinstall over edited kit-owned files", () => {
  const scenario = useScenario("managed-reinstall");
  let managed: ManagedReinstall;
  before(async () => {
    managed = frozen(await observeManagedReinstall(scenario));
  });

  test("managed reinstall agent definitions match their sources in all three homes", () => {
    assertNoProblems(managed.claudeAgent, "a reinstall must restore every edited Claude agent");
    assertNoProblems(managed.codexAgent, "a reinstall must restore every edited Codex agent");
    assertNoProblems(managed.antigravityAgent, "a reinstall must restore every edited Antigravity agent");
  });

  test("managed reinstall refreshes the unchanged shared payload and drops retired scripts", () => {
    assertNoProblems(managed.payload, "a reinstall must restore every edited marker-owned payload");
  });

  test("managed reinstall refreshes the Claude and Antigravity rule files", () => {
    assertNoProblems(managed.ruleFile, "a rerun must restore an edited marker-owned Claude rule file");
    assertNoProblems(managed.antigravityRuleFile, "a rerun must restore an edited marker-owned Antigravity rule file");
  });
});

describe("an install whose source checkout is gone, below commonjs packages", () => {
  const scenario = useScenario("hidden-source");
  let problems: readonly string[];
  before(async () => {
    problems = frozen(await observeHiddenSource(scenario));
  });

  test("the installed task-state.ts runs from all three homes", () => {
    assertNoProblems(problems, "installed scripts must need neither the checkout nor a package type from the home");
  });
});

for (const [index, owner] of SCRIPTS_OWNERS.entries()) {
  describe(`${owner.name} of the user's where setup puts or stages the scripts`, () => {
    const scenario = useScenario(`scripts-owner-${index}`);
    let owned: OwnedScripts;
    before(async () => {
      owned = frozen(await observeScriptsOwner(scenario, owner));
    });

    test(`${owner.name} survives${owner.refused ? " and refuses each home, naming the path" : ", and the scripts install beside it"}`, () => {
      assertNoProblems(owned.problems, "setup must leave the user's files as they are");
      if (owner.refused) {
        for (const path of owned.paths) assertRefusal(owned, `${path} is not kit-managed`, "a user's entry stands where the scripts go");
      } else {
        assert.strictEqual(owned.status, 0, owned.log);
      }
    });
  });
}

describe("an installed scripts folder holding links and entries of the wrong kind", () => {
  const scenario = useScenario("scripts-foreign-entries");
  let problems: readonly string[];
  before(async () => {
    problems = frozen(await observeForeignEntries(scenario));
  });

  test("a rerun replaces them without touching what the links name", () => {
    assertNoProblems(problems, "a link inside the folder must be replaced, never followed");
  });
});

describe("an install whose names differ from the checkout only in letter case", () => {
  const scenario = useScenario("scripts-case-renames");
  let problems: readonly string[];
  before(async () => {
    problems = frozen(await observeCaseRenames(scenario));
  });

  test("a rerun installs the renamed script, folder, skill and agent", () => {
    assertNoProblems(problems, "deleting an old spelling must not delete the file that replaced it");
  });
});

describe("items of the user's that look like the kit's, in installed homes", () => {
  const scenario = useScenario("lookalikes");
  let run: LookalikeRun;
  before(async () => {
    run = frozen(await observeLookalikes(scenario));
  });

  test("a linked marker claims no skill, agent, rule file or old Antigravity file, and linked items stay", () => {
    assertNoProblems(run.problems.linkedMarker, "a link must not make an item the kit's");
    for (const skipped of ["translate", "agents/executor", "agents/tester"]) {
      assert.strictEqual(countExactLines(run.log, `  skipped (not kit-managed): ${skipped}`), 1, run.log);
    }
    assertRefusal(run, `${RULE_SKIP}${claudeRuleFile(scenario)} is not kit-managed`, "a linked marker stands beside the rule file");
  });

  test("folders that only have the prefix of a staging folder stay, the empty one too", () => {
    assertNoProblems(run.problems.stagingName, "a name alone must not make a folder the kit's");
  });

  test("a user's second name of CORE_RULES.md or of the rule file keeps its text", () => {
    assertNoProblems(run.problems.secondName, "setup must put a new file in place instead of writing into the old one");
  });

  test("the staging folders of stopped setups are gone, and the kit is installed beside the user's items", () => {
    assertNoProblems(run.problems.leftovers, "a stopped setup's staging folder must not stay for good");
    assertNoProblems(run.problems.installed, "the user's items must not keep the kit from installing");
  });
});

describe("linked markers beside the user's references, CORE_RULES.md and Antigravity rule file", () => {
  const scenario = useScenario("refused-lookalikes");
  let run: RefusedLookalikes;
  before(async () => {
    run = frozen(await observeRefusedLookalikes(scenario));
  });

  test("setup names each item, asks to move it aside and changes none", () => {
    assertNoProblems(run.problems, "a marker that is a link must not make an item the kit's");
    assertRefusal(run, `Skipping ${scenario.claude}: user-owned references/ found`, "references/ is the user's");
    assertRefusal(run, `Skipping ${scenario.codex}: user-owned CORE_RULES.md found`, "CORE_RULES.md is the user's");
    assertRefusal(run, `${RULE_SKIP}${run.ruleFile} is not kit-managed. Move it aside and rerun.`, "the rule file is the user's");
  });
});

describe("files of the user's at setup's temporary names, and dangling links at its marker names", () => {
  const scenario = useScenario("occupied-names");
  let run: OccupiedNames;
  before(async () => {
    run = frozen(await observeOccupiedNames(scenario));
  });

  test("the files stay", () => {
    assertNoProblems(run.occupied, "setup must delete nothing to make room for a temporary file or folder");
  });

  test("no file appears where the links point, and every home installs", () => {
    assertNoProblems(run.dangling, "setup must not write a marker through a link");
    assert.strictEqual(run.status, 0, run.log);
    assertNoProblems(run.installed, "a link at a marker name must not stop the install");
  });
});

describe("an unreadable folder of the user's in one home", { skip: process.getuid?.() === 0 && "root reads a folder whose bits deny it" }, () => {
  const target = useScenario("scripts-unreadable-target");
  const staging = useScenario("scripts-unreadable-staging");

  test("where the scripts go, it refuses that home alone, naming the path", async () => {
    const run = await observeUnreadableFolder(target, SCRIPTS_DIR);
    assertRefusal(run, `${run.path} is not kit-managed`, "a user's folder stands where the scripts go");
    assert.deepStrictEqual(run.homeEntries, [SCRIPTS_DIR]);
    assertNoProblems(run.problems, "the other homes must still install");
  });

  test("with the staging name, it stays while the scripts install in every home", async () => {
    const run = await observeUnreadableFolder(staging, `${SCRIPTS_STAGING_PREFIX}user`);
    assertNoProblems(run.problems, "a user's staging-named folder must not stop the install");
    assertNoProblems(
      scriptsFolderProblems(staging.claude).filter((problem) => !problem.endsWith(run.path)),
      "the scripts must install beside the user's folder",
    );
  });
});

describe("an installed skill whose references link leads to an unreadable folder", { skip: process.getuid?.() === 0 && "root reads a folder whose bits deny it" }, () => {
  const scenario = useScenario("unreadable-references-link");

  test("a rerun installs the skill and leaves the folder alone", async () => {
    assertNoProblems(await observeUnreadableReferencesLink(scenario), "setup must replace the link without following it");
  });
});

describe("a rerun over an older install", () => {
  let rerun: WatchedRerun;
  before(async () => {
    rerun = await referenceRerun();
  });

  test("every script, skill, agent and reference that both versions have exists after each file change", () => {
    assertNoProblems(rerun.problems, "a session during a rerun must find the old or the new file");
  });
});

for (const [index, stage] of (Object.keys(KILL_STAGES) as (keyof typeof KILL_STAGES)[]).entries()) {
  describe(`a rerun killed once ${stage}`, () => {
    const scenario = useScenario(`scripts-killed-${index}`);
    let problems: readonly string[];
    before(async () => {
      problems = frozen(await observeInterruptedRerun(scenario, stage));
    });

    test(`a rerun killed once ${stage} loses nothing, and the next run completes the update`, () => {
      assertNoProblems(problems, "an interrupted rerun must lose no file and leave nothing behind for good");
    });
  });
}

for (const staged of ["scripts", "references", "skills"] as const) {
  describe(`a rerun that starts while another stages its ${staged}`, () => {
    const scenario = useScenario(`overlapping-reruns-${staged}`);
    let problems: readonly string[];
    before(async () => {
      problems = frozen(await observeOverlappingReruns(scenario, staged));
    });

    test(`both reruns succeed and the installed ${staged} stay whole`, () => {
      assertNoProblems(problems, "setup must not sweep the staging folder of a running setup");
    });
  });
}

describe("a rerun overlapped by a setup from another kit version", () => {
  const scenario = useScenario("overlapped-by-another-version");
  let outcome: unknown;
  before(async () => {
    outcome = frozen(await observeOverlapByAnotherVersion(scenario));
  });

  test("it fails, naming five wrong paths and counting the sixth, and the next run repairs them", () => {
    const wrong = [
      ...["agents/executor.md", "scripts/queue-report.ts", "scripts/retired.ts", "scripts/task-state.ts"].map((name) => join(SCRIPTS_DIR, name)),
      "agents/executor.md",
    ].map((name) => join(scenario.claude, name)).join(", ");
    assert.deepStrictEqual(outcome, {
      problems: [],
      status: 1,
      stderr: [
        `Missing or not this kit's: ${wrong} and 1 more. Run node setup.ts again to repair them.`,
        "Done, but skipped homes or files were left uninstalled (see above).",
      ],
      isDone: false,
    });
  });
});

describe("a user's file where one home's skills folder belongs", () => {
  const scenario = useScenario("skills-file");
  let refused: RefusedRun;
  before(async () => {
    refused = frozen(await observeSkillsFile(scenario));
  });

  test("setup names the home and the error, installs the other homes and exits 1", () => {
    assertRefusal(refused, `Stopped installing into ${scenario.claude}: Error: EEXIST: file already exists, mkdir '${join(scenario.claude, "skills")}'`, "a file stands where skills/ belongs");
    assertNoProblems(refused.problems, "an error in one home must not stop the others");
  });
});

describe("commands waiting in the queue while setup runs again", () => {
  const scenario = useScenario("scripts-queued-rerun");
  let outcome: unknown;
  before(async () => {
    outcome = frozen(await observeQueuedRerun(scenario));
  });

  test("one runs once under its ID with its own exit code, and the other is cancelled under its ID", () => {
    assert.deepStrictEqual(outcome, {
      holder: 0,
      waiting: true,
      kept: { status: 7, sameId: true, id: undefined, launch: "started", code: 7, cancellation: null, runs: "x" },
      cancelled: { status: 143, sameId: true, id: undefined, launch: "not-started", code: null, cancellation: "SIGTERM" },
    });
  });
});

describe("a reinstall after a marked skill leaves the source set", () => {
  const scenario = useScenario("retired-skill");
  let retired: readonly string[];
  before(async () => {
    retired = frozen(await observeRetiredSkill(scenario));
  });

  test("reinstall removes a marker-owned skill dropped from the source set", () => {
    assertNoProblems(retired, "a marked skill the kit no longer ships must be swept, payload intact");
  });
});

describe("a reinstall beside edited copies of a kit skill", () => {
  const scenario = useScenario("skill-copies");
  let copies: SkillCopies;
  before(async () => {
    copies = frozen(await observeSkillCopies(scenario));
  });

  test("a renamed copy stays as it is in all three homes, whatever its marker's final newline, its mode or the letter case, and one at a kit skill's name is reported skipped", () => {
    assertNoProblems(copies.kept, "a marker that names another skill makes the folder the user's");
    assert.strictEqual(copies.skips, 3, "all three homes must report the copy at a kit skill's name skipped");
  });

  test("health-check reports none of the copies that setup leaves", () => {
    assertNoProblems(copies.drift, "a rerun cannot clear a finding on a copy that setup leaves alone");
  });

  test("a renamed copy whose marker is empty is still removed", () => {
    assertNoProblems(copies.unnamed, "an empty marker cannot tell a copy from a dropped skill");
  });
});

describe("a reinstall beside an unmarked user skill", () => {
  const scenario = useScenario("user-owned-skill");
  let userSkill: PreservedHomes;
  before(async () => {
    userSkill = frozen(await observeUserOwnedSkill(scenario));
  });

  test("an unmarked user-owned skill directory is byte-preserved in all three homes", () => {
    assertNoProblems(userSkill.claude, "an unmarked Claude skill directory is the user's, not the kit's");
    assertNoProblems(userSkill.codex, "an unmarked Codex skill directory is the user's, not the kit's");
    assertNoProblems(userSkill.antigravity, "an unmarked Antigravity skill directory is the user's, not the kit's");
  });
});

describe("a user directory at a live skill name, then removed", () => {
  const scenario = useScenario("live-name");
  let liveName: LiveNameCollision;
  before(async () => {
    const collidingSkill = skillNames()[0];
    assert.ok(collidingSkill !== undefined, "no source skill is available for the name-collision case");
    liveName = frozen(await observeLiveNameCollision(scenario, collidingSkill));
  });

  test("an unmarked directory at a live skill name is reported, preserved, and never entered", () => {
    assert.strictEqual(liveName.collision.skips, 3, "all three homes must report the colliding skill name skipped");
    assertNoProblems(liveName.collision.problems, "a user directory at a shipped skill name must be left untouched");
  });

  test("removing the user directory lets the kit skill reinstall marked", () => {
    assertNoProblems(liveName.recovery, "clearing the collision must let the kit skill install marked again");
  });
});

for (const role of ["executor", "tester", "verifier"]) describe(`unmarked ${role} definitions beside unrelated agents, installed twice`, () => {
  const scenario = useScenario(`${role}-collision`);
  let collision: ExecutorCollision;
  before(async () => {
    collision = frozen(await observeAgentCollision(scenario, role));
  });

  test(`unmarked ${role} collisions are reported and byte-preserved in all three homes`, () => {
    assert.strictEqual(collision.skips, 3, `all three homes must report their ${role} collision skipped`);
    assertNoProblems(collision.claude, `an unmarked Claude ${role} is the user's file`);
    assertNoProblems(collision.codex, `an unmarked Codex ${role} is the user's file`);
    assertNoProblems(collision.antigravity, `an unmarked Antigravity ${role} is the user's file`);
  });

  test("unrelated agents remain byte-preserved in all three homes", () => {
    assertNoProblems(collision.unrelatedClaude, "a Claude agent the kit never ships is out of its reach");
    assertNoProblems(collision.unrelatedCodex, "a Codex agent the kit never ships is out of its reach");
    assertNoProblems(collision.unrelatedAntigravity, "an Antigravity agent the kit never ships is out of its reach");
  });

  test("native collisions and unrelated agents remain byte-preserved on reinstall", () => {
    assert.strictEqual(collision.reinstall.skips, 3, "the collisions must stay skipped on a second run");
    assertNoProblems(collision.reinstall.problems, "a rerun must not reclaim what the first run refused");
  });
});

describe("agent markers whose definitions were removed", () => {
  const scenario = useScenario("orphan-markers");
  let orphan: OrphanRecovery;
  before(async () => {
    orphan = frozen(await observeOrphanRecovery(scenario));
  });

  test("orphan-marker recovery agent definitions match their sources in all three homes", () => {
    assertNoProblems(orphan.claudeAgent, "a marker without its payload must reinstall every Claude agent");
    assertNoProblems(orphan.codexAgent, "a marker without its payload must reinstall every Codex agent");
    assertNoProblems(orphan.antigravityAgent, "a marker without its payload must reinstall every Antigravity agent");
  });

  test("orphan recovery leaves unrelated native agents unchanged", () => {
    assertNoProblems(orphan.unrelated, "reclaiming an orphaned marker must not reach the user's agents");
  });
});

describe("a home holding user-owned shared roots", () => {
  const scenario = useScenario("whole-home-conflict");
  let conflict: RefusedRun;
  before(async () => {
    conflict = frozen(await observeWholeHomeConflict(scenario));
  });

  test("whole-home conflict safeguards preserve both native homes without partial installation", () => {
    assert.notStrictEqual(conflict.status, 0, `setup.ts must refuse a home holding user-owned shared roots:\n${conflict.log}`);
    for (const home of hostHomes(scenario)) {
      assert.ok(conflict.log.includes(`Skipping ${home}`), `the refusal must name ${home}:\n${conflict.log}`);
    }
    assertNoProblems(conflict.problems, "a refused install must leave both native homes exactly as it found them");
  });
});

describe("the drift report on a home with the user's references/ and a changed script", () => {
  const scenario = useScenario("drift-around-user-references");

  test("it names references/ first, and setup clears the script only once references/ is moved aside", async () => {
    const drift = [
      "health-check reports .claude/references: present but not kit-owned — skills using shared rules resolve into it; move it aside and rerun setup.ts",
      `health-check reports ${join(".claude", SCRIPTS_DIR, "scripts", "corpus.ts")}: differs from kit source`,
    ];
    assert.deepStrictEqual(await driftAroundUserReferences(scenario), {
      reported: drift, afterRefusal: drift, statuses: ["1", "0"], afterMove: [],
    });
  });
});

describe("a regular file where the Antigravity shared root belongs", () => {
  const scenario = useScenario("antigravity-shared-file");
  let refused: RefusedRun;
  before(async () => {
    refused = frozen(await observeAntigravitySharedFile(scenario));
  });

  test("a regular file at the Antigravity shared root is refused on stderr, preserved, and spares Claude and Codex", () => {
    assert.strictEqual(
      refused.status,
      1,
      `setup.ts must exit 1 when the Antigravity shared root is a regular file:\n${refused.log}`,
    );
    assert.ok(
      refused.stderr.includes(`Skipping ${scenario.antigravity}: ${scenario.antigravityShared} exists and is not a directory`),
      `stderr must report ${scenario.antigravityShared} as not a directory for ${scenario.antigravity}:\n${refused.stderr}`,
    );
    assertNoProblems(
      refused.problems,
      "the regular file must survive untouched with Antigravity absent while Claude and Codex install cleanly",
    );
  });
});

describe("a symlink where the Antigravity shared root belongs", () => {
  const scenario = useScenario("antigravity-shared-link");
  let refused: RefusedRun;
  before(async () => {
    refused = frozen(await observeAntigravitySharedLink(scenario));
  });

  test("a symlink at the Antigravity shared root is refused on stderr, preserved, and spares Claude and Codex", () => {
    assert.strictEqual(
      refused.status,
      1,
      `setup.ts must exit 1 when the Antigravity shared root is a symlink:\n${refused.log}`,
    );
    assert.ok(
      refused.stderr.includes(`Skipping ${scenario.antigravity}: ${scenario.antigravityShared} is a symlink`),
      `stderr must report ${scenario.antigravityShared} as a symlink for ${scenario.antigravity}:\n${refused.stderr}`,
    );
    assertNoProblems(
      refused.problems,
      "the symlink and its target must survive untouched with Antigravity absent while Claude and Codex install cleanly",
    );
  });
});

describe("unmarked legacy references and CORE_RULES.md in the Antigravity home", () => {
  const scenario = useScenario("antigravity-legacy-unmarked");
  let legacy: UnmarkedAntigravityLegacy;
  before(async () => {
    legacy = frozen(await observeUnmarkedAntigravityLegacy(scenario));
  });

  test("unmarked legacy Antigravity files survive unmarked while the kit installs into the shared root", () => {
    assert.strictEqual(
      legacy.status,
      0,
      `setup.ts must exit 0 when unmarked legacy files sit under ${scenario.antigravity}:\n${legacy.log}`,
    );
    assertNoProblems(legacy.legacy, "unmarked legacy references/ and CORE_RULES.md under ~/.gemini/config are the user's");
    assertNoProblems(legacy.installed, "Antigravity must still install references/, CORE_RULES.md, skills, agents, and rules cleanly");
  });
});

describe("a legacy CORE_RULES.md directory beside its marker in the Antigravity home", () => {
  const scenario = useScenario("antigravity-legacy-core-rules-dir");
  let legacy: AntigravityLegacyCoreRulesDir;
  before(async () => {
    legacy = frozen(await observeAntigravityLegacyCoreRulesDir(scenario));
  });

  test("a directory at legacy CORE_RULES.md beside its marker survives untouched while Antigravity installs cleanly", () => {
    assert.strictEqual(
      legacy.status,
      0,
      `setup.ts must exit 0 when legacy CORE_RULES.md is a directory beside its marker:\n${legacy.log}`,
    );
    assertNoProblems(
      legacy.legacy,
      "a directory at ~/.gemini/config/CORE_RULES.md and its marker must survive untouched",
    );
    assertNoProblems(
      legacy.installed,
      "Antigravity must still install references/, CORE_RULES.md, skills, agents, and rules cleanly",
    );
  });
});

describe("an Antigravity config directory linked from a different depth", () => {
  const scenario = useScenario("antigravity-linked-config");
  let problems: readonly string[];
  before(async () => {
    problems = frozen(await observeLinkedAntigravityConfig(scenario));
  });

  test("each installed skill's references link resolves to the shared root through a linked ~/.gemini/config", () => {
    assertNoProblems(
      problems,
      `skills installed through ${scenario.antigravity} -> ${LINKED_CONFIG_DIR} must reach ${scenario.antigravityShared}/references`,
    );
  });
});

describe("a skills symlink into this repo", () => {
  const scenario = useScenario("repo-link");
  let problems: readonly string[];
  before(async () => {
    problems = frozen(await observeRepoLink(scenario));
  });

  test("a skills symlink into this repo is reclaimed", () => {
    assertNoProblems(problems, "a link into the running checkout is the kit's own to reclaim");
  });
});

describe("a dangling skills symlink", () => {
  const scenario = useScenario("dangling-link");
  let problems: readonly string[];
  before(async () => {
    problems = frozen(await observeDanglingLink(scenario));
  });

  test("a dangling skills symlink is reclaimed", () => {
    assertNoProblems(problems, "a link resolving to nothing blocks no one and is reclaimed");
  });
});

describe("a skills symlink into another kit checkout", () => {
  const scenario = useScenario("foreign-kit-link");
  let problems: readonly string[];
  before(async () => {
    problems = frozen(await observeForeignKitLink(scenario));
  });

  test("a skills symlink to another kit checkout is reclaimed", () => {
    assertNoProblems(problems, "a link into a second checkout is kit-owned and reclaimable");
  });
});

describe("a linked skill entry whose target holds a marker", () => {
  const scenario = useScenario("linked-entry");
  let problems: readonly string[];
  before(async () => {
    problems = frozen(await observeLinkedEntry(scenario));
  });

  test("the reclaim sweep skips a linked entry even when its target holds a marker", () => {
    assertNoProblems(
      problems,
      "the marker probe follows a link, so only the entry-level symlink skip keeps a user's link off the reclaim list",
    );
  });
});

describe("a skills symlink into a user directory", () => {
  const scenario = useScenario("user-link");
  let userLink: RefusedRun;
  before(async () => {
    userLink = frozen(await observeUserLink(scenario));
  });

  test("a skills symlink the kit does not own is refused, leaving the home uninstalled", () => {
    assert.notStrictEqual(
      userLink.status,
      0,
      `setup.ts must refuse a home whose skills/ is a user symlink:\n${userLink.log}`,
    );
    assert.ok(
      userLink.log.includes(`Skipping ${scenario.claude}`),
      `the refusal must name the skipped home:\n${userLink.log}`,
    );
    assertNoProblems(userLink.problems, "a refused link must survive with its target, and spare the other home");
  });
});

describe("an unmarked Claude rule file", () => {
  const scenario = useScenario("rule-owner");
  let ruleOwner: CollisionRun & SetupRun;
  before(async () => {
    ruleOwner = frozen(await observeRuleOwner(scenario, claudeRuleFile(scenario), USER_RULE_FILE));
  });

  test("an unmarked Claude rule file is reported, preserved, and left unmarked", () => {
    assertRefusal(ruleOwner, `${RULE_SKIP}${claudeRuleFile(scenario)}`, "an unmarked rule file prevents installation");
    assert.strictEqual(ruleOwner.skips, 1, "the Claude home must report the rule file skipped");
    assertNoProblems(ruleOwner.problems, "a same-named rule file without the marker is the user's");
  });
});

describe("an unmarked Antigravity rule file", () => {
  const scenario = useScenario("antigravity-rule-owner");
  let ruleOwner: CollisionRun & SetupRun;
  before(async () => {
    ruleOwner = frozen(await observeRuleOwner(scenario, antigravityRuleFile(scenario), USER_ANTIGRAVITY_RULE_FILE));
  });

  test("an unmarked Antigravity rule file is reported, preserved, and left unmarked", () => {
    assertRefusal(ruleOwner, `${RULE_SKIP}${antigravityRuleFile(scenario)}`, "an unmarked Antigravity rule file prevents installation");
    assert.strictEqual(ruleOwner.skips, 1, "the Antigravity home must report the rule file skipped");
    assertNoProblems(ruleOwner.problems, "a same-named Antigravity rule file without the marker is the user's");
  });
});

describe("a marked Claude rule symlink", () => {
  const scenario = useScenario("linked-rule");
  let linkedRule: CollisionRun & SetupRun;
  before(async () => {
    linkedRule = frozen(await observeLinkedRule(scenario));
  });

  test("a marked Claude rule symlink is reported and preserves its link and target", () => {
    assertRefusal(linkedRule, `${RULE_SKIP}${claudeRuleFile(scenario)}`, "a marked rule symlink prevents installation");
    assert.strictEqual(linkedRule.skips, 1, "the Claude home must report the rule symlink skipped exactly once");
    assertNoProblems(linkedRule.problems, "a rule symlink and its user's target must survive even with a marker");
  });
});

describe("an unmarked dangling Claude rule symlink", () => {
  const scenario = useScenario("dangling-rule");
  let danglingRule: CollisionRun & SetupRun;
  before(async () => {
    danglingRule = frozen(await observeDanglingRule(scenario));
  });

  test("an unmarked dangling Claude rule symlink is reported, preserved, and left unmarked", () => {
    assertRefusal(danglingRule, `${RULE_SKIP}${claudeRuleFile(scenario)}`, "a dangling rule symlink prevents installation");
    assert.strictEqual(danglingRule.skips, 1, "the Claude home must report the dangling rule symlink skipped exactly once");
    assertNoProblems(danglingRule.problems, "a dangling rule symlink must survive without creating its target or marker");
  });
});

describe("a dangling Claude rules link", () => {
  const scenario = useScenario("dangling-rules");
  let refused: RefusedRun;
  before(async () => {
    refused = frozen(await observeDanglingRules(scenario));
  });

  test("a dangling rules link is preserved and exits 1 after the hook merges and the Codex home installs", () => {
    assertRefusal(refused, `${RULE_SKIP}${join(scenario.claude, "rules", RULE_FILE)}`, "the rule file cannot be installed");
    assertNoProblems(refused.problems, "the dangling link must survive while the rest of the install runs");
  });
});

describe("a user file where the Claude rules directory belongs", () => {
  const scenario = useScenario("rules-file");
  let refused: RefusedRun;
  before(async () => {
    refused = frozen(await observeRulesFile(scenario));
  });

  test("a file where rules/ belongs is preserved and exits 1 after the hook merges and the Codex home installs", () => {
    assertRefusal(refused, `${RULE_SKIP}${join(scenario.claude, "rules", RULE_FILE)}`, "the rule file cannot be installed");
    assertNoProblems(refused.problems, "the user's file must survive while the rest of the install runs");
  });
});

describe("the installed Claude SessionStart command after compaction", { concurrency: false }, () => {
  const scenario = useScenario("claude-compaction");
  const skillsDir = join(scenario.claude, "skills");
  const skill = (name: string) => join(skillsDir, name, "SKILL.md");
  const managed = (name: string) => join(scenario.root, "managed", ".claude", "skills", name);
  const commandText = (name: string) => `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>example</command-args>`;
  const user = (content: unknown) => ({ type: "user", message: { role: "user", content } });
  const expansionText = (directory: string) => `Base directory for this skill: ${directory}\n\nskill text`;
  const expansion = (name: string, directory = `${skillsDir}/${name}`) => ({
    type: "user", isMeta: true, message: { role: "user", content: [{ type: "text", text: expansionText(directory) }] },
  });
  const typed = (name: string, directory?: string) => [user(commandText(name)), expansion(name, directory)];
  let calls = 0;
  const request = (skill: string, id: string) => ({
    type: "assistant", message: { content: [{ type: "tool_use", id, name: "Skill", input: { skill } }] },
  });
  const result = (id: string, is_error?: boolean) => user([{ type: "tool_result", tool_use_id: id, is_error, content: "result" }]);
  const invoke = (skill: string, directory?: string) => {
    const id = `toolu_${++calls}`;
    return [request(skill, id), result(id, false), expansion(skill, directory)];
  };
  const reply = { type: "assistant", message: { content: [{ type: "text", text: "done" }] } };
  const skillText = (name: string) => readFileSync(skill(name), "utf8");
  const numbered = (text: string, first = 1) => text.split("\n").map((line, index) => `${index + first}\t${line}`).join("\n");
  const toolCall = (name: string, input: object, content: string, is_error?: boolean) => {
    const id = `toolu_${++calls}`;
    return [
      { type: "assistant", cwd: scenario.root, message: { content: [{ type: "tool_use", id, name, input }] } },
      user([{ type: "tool_result", tool_use_id: id, is_error, content }]),
    ];
  };
  const read = (path: string, content = numbered(readFileSync(path, "utf8")), is_error?: boolean) => toolCall("Read", { file_path: path }, content, is_error);
  const bash = (cmd: string, content: string) => toolCall("Bash", { command: cmd }, content, false);
  const node = (uuid: string, parentUuid: string | null, record: object) => ({ ...record, uuid, parentUuid });
  const boundary = (uuid: string, logicalParentUuid: string, tailUuid: string) => ({
    ...node(uuid, null, {
      type: "system",
      subtype: "compact_boundary",
      compactMetadata: { trigger: "auto", preservedSegment: { headUuid: tailUuid, anchorUuid: `${uuid}-anchor`, tailUuid } },
    }),
    logicalParentUuid,
  });
  const summary = { ...user("summary"), isCompactSummary: true };
  const laterSkills = ["review-code", "fix-findings", "publish-pr-review", "review-task", "plan-task"];
  const header = [
    "Compaction may have cut or dropped the kit skills this session used.",
    "Kit skills this session invoked, newest first:",
  ];
  const readRunning = "Before your next step, read in full each one you are still running whose text is cut or missing.";
  const severalOnly = ["That includes an outer skill that invoked a newer one.", "Read any other in full again before you return to it."];
  const notice = (...newestFirst: string[]) =>
    [...header, ...newestFirst.map(skill), readRunning, ...(newestFirst.length > 1 ? severalOnly : []), ""].join("\n");
  let command: string;
  before(async () => {
    await runSetup(scenario.home);
    const entry = installedKitEntry(join(scenario.claude, "settings.json"), SESSION_EVENT);
    assert.ok(entry);
    command = entry.hooks[0].command;
    for (const name of [...laterSkills, "commit", "maintain"]) writeFileSync(skill(name), "x");
    mkdirSync(join(skillsDir, "missing-file"));
    writeFileSync(join(skillsDir, "missing-file", MARKER), "");
    mkdirSync(dirname(skill("personal")), { recursive: true });
    writeFileSync(skill("personal"), "user skill");
  });

  describe("concurrent", { concurrency: 6 }, () => {
  test("after commit and five later skills, one newest-first list names all six, none as most recent, with every request line", async () => {
    const path = transcriptFile(scenario, [...typed("commit"), ...laterSkills.flatMap((name) => invoke(name))]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), [
      "Compaction may have cut or dropped the kit skills this session used.",
      "Kit skills this session invoked, newest first:",
      skill("plan-task"),
      skill("review-task"),
      skill("publish-pr-review"),
      skill("fix-findings"),
      skill("review-code"),
      skill("commit"),
      "Before your next step, read in full each one you are still running whose text is cut or missing.",
      "That includes an outer skill that invoked a newer one.",
      "Read any other in full again before you return to it.",
      "",
    ].join("\n"));
  });

  test("repeated typed and tool invocations move each skill forward, and attachment-only skills stay listed", async () => {
    const path = transcriptFile(scenario, [
      ...invoke("commit"),
      ...typed("review-task"),
      ...typed("implement-task"),
      { type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "manual" } },
      { type: "attachment", attachment: { type: "invoked_skills", skills: [
        { name: "review-task", path: "userSettings:review-task", content: "short" },
        { name: "plan-task", path: "userSettings:plan-task", content: "short" },
      ] } },
      ...invoke("implement-task"),
      ...typed("commit"),
      ...typed("personal"),
      { type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "auto" } },
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("commit", "implement-task", "review-task", "plan-task"));
  });

  test("a single invoked skill gets the header, its one path and the running-skill request only", async () => {
    const path = transcriptFile(scenario, typed("maintain"));
    assert.strictEqual(await sessionOutput(scenario.home, command, path), [
      "Compaction may have cut or dropped the kit skills this session used.",
      "Kit skills this session invoked, newest first:",
      skill("maintain"),
      "Before your next step, read in full each one you are still running whose text is cut or missing.",
      "",
    ].join("\n"));
  });

  test("a repeated new kit skill stays alone after newer non-kit and invalid sightings are filtered", async () => {
    const name = "new_1";
    mkdirSync(dirname(skill(name)));
    writeFileSync(skill(name), "x");
    writeFileSync(join(dirname(skill(name)), MARKER), "");
    const path = transcriptFile(scenario, [
      ...typed(name), ...invoke(name), ...typed("personal"), ...invoke("../skills/commit"),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice(name));
  });

  test("an attachment moves no listed skill and adds the skills it alone records last", async () => {
    const path = transcriptFile(scenario, [
      ...invoke("commit"),
      ...invoke("plan-task"),
      { type: "attachment", attachment: { type: "invoked_skills", skills: [
        { name: "personal", path: "userSettings:personal", content: "short" },
        { name: "commit", path: "userSettings:commit", content: "short" },
        { name: "review-task", path: "userSettings:review-task", content: "short" },
      ] } },
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task", "commit", "review-task"));
  });

  test("a skill an attachment credits to another source is left out, with its typed sightings", async () => {
    const path = transcriptFile(scenario, [
      ...typed("commit"),
      ...invoke("plan-task"),
      { type: "attachment", attachment: { type: "invoked_skills", skills: [
        { name: "commit", path: "policySettings:commit", content: "short" },
      ] } },
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"));
  });

  test("a skill that only attachments record is left out once a later attachment credits it to another source", async () => {
    const attached = (path: string) => ({ type: "attachment", attachment: { type: "invoked_skills", skills: [{ name: "commit", path, content: "short" }] } });
    const path = transcriptFile(scenario, [...invoke("plan-task"), attached("userSettings:commit"), attached("projectSettings:commit")]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"));
  });

  test("a later kit sighting lists a skill an earlier attachment credited to another source", async () => {
    const credit = (source: string) => ({ type: "attachment", attachment: { type: "invoked_skills", skills: [
      { name: "commit", path: `${source}:commit`, content: "short" },
    ] } });
    await Promise.all(([[typed("commit"), ["commit", "plan-task"]], [[credit("userSettings")], ["plan-task", "commit"]]] as const).map(async ([later, listed]) => {
      const path = transcriptFile(scenario, [...invoke("plan-task"), credit("projectSettings"), ...later]);
      assert.strictEqual(await sessionOutput(scenario.home, command, path), notice(...listed));
    }));
  });

  test("a branch abandoned by a rewind does not count", async () => {
    const [planCommand, planExpansion] = typed("plan-task");
    const [commitCommand, commitExpansion] = typed("commit");
    const path = transcriptFile(scenario, [
      node("a", null, planCommand),
      node("b", "a", planExpansion),
      node("c", "b", reply),
      node("d", "c", commitCommand),
      node("e", "d", commitExpansion),
      node("f", "e", reply),
      node("g", "c", user("a different request")),
      node("h", "g", reply),
      { type: "custom-title", uuid: "title", customTitle: "session" },
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"));
  });

  test("a Skill call answered beside another tool call of the same response still counts", async () => {
    const toolUse = (id: string, name: string) => ({ type: "assistant", message: { id: "msg_1", content: [{ type: "tool_use", id, name, input: {} }] } });
    const path = transcriptFile(scenario, [
      node("a", null, user("run both")),
      node("b", "a", toolUse("toolu_skill", "Skill")),
      node("c", "b", toolUse("toolu_bash", "Bash")),
      node("d", "b", result("toolu_skill")),
      node("e", "d", expansion("commit")),
      node("f", "c", result("toolu_bash")),
      node("g", "f", reply),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("commit"));
  });

  test("skills before a compaction boundary stay on the live branch through its logical parent", async () => {
    const [commitCommand, commitExpansion] = typed("commit");
    const [planCommand, planExpansion] = typed("plan-task");
    const path = transcriptFile(scenario, [
      node("a", null, commitCommand),
      node("b", "a", commitExpansion),
      node("c", "b", reply),
      { ...node("d", null, { type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "auto" } }), logicalParentUuid: "c" },
      node("e", "d", summary),
      node("f", "e", planCommand),
      node("g", "f", planExpansion),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task", "commit"));
  });

  test("a boundary whose logical parent was never written links to its written tail and keeps earlier skills", async () => {
    const [commitCommand, commitExpansion] = typed("commit");
    const [planCommand, planExpansion] = typed("plan-task");
    const path = transcriptFile(scenario, [
      node("a", null, commitCommand),
      node("b", "a", commitExpansion),
      node("c", "b", reply),
      boundary("d", "unwritten", "c"),
      node("e", "d", summary),
      node("f", "e", planCommand),
      node("g", "f", planExpansion),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task", "commit"));
  });

  test("a boundary prefers its written tail to the record read just before it, so a rewound branch stays out", async () => {
    const [commitCommand, commitExpansion] = typed("commit");
    const [reviewCommand, reviewExpansion] = typed("review-task");
    const path = transcriptFile(scenario, [
      node("a", null, commitCommand),
      node("b", "a", commitExpansion),
      node("c", "b", reply),
      node("d", "c", reviewCommand),
      node("e", "d", reviewExpansion),
      boundary("f", "unwritten", "c"),
      node("g", "f", summary),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("commit"));
  });

  test("a boundary whose logical parent and tail are written after it links to the record read just before it", async () => {
    const [commitCommand, commitExpansion] = typed("commit");
    const [planCommand, planExpansion] = typed("plan-task");
    const path = transcriptFile(scenario, [
      node("a", null, commitCommand),
      node("b", "a", commitExpansion),
      node("c", "b", reply),
      boundary("d", "g", "g"),
      node("e", "d", { type: "attachment", attachment: { type: "plan_mode" } }),
      node("f", "e", summary),
      node("g", "f", reply),
      node("h", "g", planCommand),
      node("i", "h", planExpansion),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task", "commit"));
  });

  test("a boundary prefers its written logical parent to its written tail, so a branch the tail left by rewind stays out", async () => {
    const [commitCommand, commitExpansion] = typed("commit");
    const [reviewCommand, reviewExpansion] = typed("review-task");
    const [planCommand, planExpansion] = typed("plan-task");
    const path = transcriptFile(scenario, [
      node("a", null, user("start")),
      node("b", "a", reply),
      node("c", "b", commitCommand),
      node("d", "c", commitExpansion),
      node("e", "d", reply),
      node("f", "b", reviewCommand),
      node("g", "f", reviewExpansion),
      node("h", "g", reply),
      boundary("i", "h", "e"),
      node("j", "i", summary),
      node("k", "j", planCommand),
      node("l", "k", planExpansion),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task", "review-task"));
  });

  test("skills before two boundaries with unwritten logical parents stay listed, the second with an unwritten tail too", async () => {
    const [commitCommand, commitExpansion] = typed("commit");
    const [reviewCommand, reviewExpansion] = typed("review-task");
    const [planCommand, planExpansion] = typed("plan-task");
    const path = transcriptFile(scenario, [
      node("a", null, commitCommand),
      node("b", "a", commitExpansion),
      node("c", "b", reply),
      boundary("d", "unwritten-1", "c"),
      node("e", "d", summary),
      node("f", "e", reviewCommand),
      node("g", "f", reviewExpansion),
      node("h", "g", reply),
      boundary("i", "unwritten-2", "unwritten-3"),
      node("j", "i", summary),
      node("k", "j", planCommand),
      node("l", "k", planExpansion),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task", "review-task", "commit"));
  });

  test("a parentless record that is not a compaction boundary stays a root, so earlier skills drop off", async () => {
    const [commitCommand, commitExpansion] = typed("commit");
    const [planCommand, planExpansion] = typed("plan-task");
    const path = transcriptFile(scenario, [
      node("a", null, commitCommand),
      node("b", "a", commitExpansion),
      node("c", "b", reply),
      node("d", null, planCommand),
      node("e", "d", planExpansion),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"));
  });

  test("a branch abandoned by a rewind after a boundary does not count, while skills before the boundary stay listed", async () => {
    const [commitCommand, commitExpansion] = typed("commit");
    const [planCommand, planExpansion] = typed("plan-task");
    const path = transcriptFile(scenario, [
      node("a", null, commitCommand),
      node("b", "a", commitExpansion),
      node("c", "b", reply),
      boundary("d", "unwritten", "c"),
      node("e", "d", summary),
      node("f", "e", planCommand),
      node("g", "f", planExpansion),
      node("h", "g", reply),
      node("i", "e", user("a different request")),
      node("j", "i", reply),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("commit"));
  });

  test("two compactions with no skill between them keep the last invoked skill first", async () => {
    const path = transcriptFile(scenario, [
      ...typed("plan-task"),
      ...typed("implement-task"),
      { type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "auto" } },
      { type: "attachment", attachment: { type: "invoked_skills", skills: [
        { name: "implement-task", path: "userSettings:implement-task", content: "short" },
        { name: "plan-task", path: "userSettings:plan-task", content: "short" },
      ] } },
      { type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "auto" } },
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("implement-task", "plan-task"));
  });

  test("an attachment alone lists its skills in order, the first at the head", async () => {
    const path = transcriptFile(scenario, [
      { type: "attachment", attachment: { type: "invoked_skills", skills: [
        { name: "commit", path: "userSettings:commit", content: "short" },
        { name: "review-task", path: "userSettings:review-task", content: "short" },
        { name: "plan-task", path: "userSettings:plan-task", content: "short" },
      ] } },
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("commit", "review-task", "plan-task"));
  });

  test("typed commands and Skill calls count only when the skill expands from ~/.claude/skills", async () => {
    const fromManaged = transcriptFile(scenario, [...typed("commit", managed("commit")), ...invoke("plan-task", managed("plan-task"))]);
    assert.strictEqual(await sessionOutput(scenario.home, command, fromManaged), "");
    const fromPersonal = transcriptFile(scenario, [...typed("commit"), ...invoke("plan-task")]);
    assert.strictEqual(await sessionOutput(scenario.home, command, fromPersonal), notice("plan-task", "commit"));
  });

  test("a failed Skill call is not an invocation", async () => {
    const path = transcriptFile(scenario, [
      ...invoke("plan-task"),
      request("commit", "toolu_failed"),
      result("toolu_failed", true),
      { type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "auto" } },
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"));
  });

  test("a Skill call counts where its skill expands, not where it was requested", async () => {
    const path = transcriptFile(scenario, [
      request("commit", "toolu_retried"),
      result("toolu_retried", true),
      request("plan-task", "toolu_early"),
      request("commit", "toolu_late"),
      result("toolu_late", false),
      expansion("commit"),
      result("toolu_early"),
      expansion("plan-task"),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task", "commit"));
  });

  test("failed, unanswered and unmatched Skill calls leave earlier sightings in place", async () => {
    const path = transcriptFile(scenario, [
      ...typed("commit"),
      ...invoke("plan-task"),
      request("commit", "toolu_failed"),
      result("toolu_failed", true),
      request("review-task", "toolu_unanswered"),
      result("toolu_unmatched", false),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task", "commit"));
  });

  test("a skill opened by path with Read, cat or sed is named ahead of the typed skill that opened it", async () => {
    const inner = skill("triage-findings");
    const text = skillText("triage-findings");
    await Promise.all([
      read(inner),
      bash(`cat ${inner}`, text),
      bash("cat ~/.claude/skills/triage-findings/SKILL.md", text),
      bash("cd ~/.claude/skills/triage-findings && cat SKILL.md", text),
      bash(`sed -n '1,20p' ${inner}`, text.split("\n").slice(0, 20).join("\n")),
      bash(`cat ${inner}`, `<persisted-output>\nOutput too large (37.7KB). Full output saved to: /tmp/output.txt\n\nPreview (first 2KB):\n${text.slice(0, 2000)}\n...\n</persisted-output>`),
    ].map(async (opened) => {
      const path = transcriptFile(scenario, [...typed("prepare-pr"), ...opened]);
      assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("triage-findings", "prepare-pr"), JSON.stringify(opened[0]));
    }));
  });

  test("opened skills are listed in the order their results arrive, each once", async () => {
    const [firstCall, firstResult] = read(skill("triage-findings"));
    const [secondCall, secondResult] = read(skill("rebase"));
    const path = transcriptFile(scenario, [...read(skill("rebase")), ...typed("prepare-pr"), firstCall, secondCall, secondResult, firstResult]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("triage-findings", "rebase", "prepare-pr"));
  });

  test("a skill opened by path stays ahead of an older skill that a compaction reattached", async () => {
    const path = transcriptFile(scenario, [
      ...typed("prepare-pr"),
      ...read(skill("triage-findings")),
      { type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "auto" } },
      { type: "attachment", attachment: { type: "invoked_skills", skills: [{ name: "prepare-pr", path: "userSettings:prepare-pr", content: "short" }] } },
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("triage-findings", "prepare-pr"));
  });

  test("a failed Read, a later part of a skill, the repository's copy and text another command may have printed name nothing", async () => {
    const inner = skill("triage-findings");
    const text = skillText("triage-findings");
    const copy = join(REPO_DIR, "skills", "triage-findings", "SKILL.md");
    await Promise.all([
      read(inner, undefined, true),
      read(inner, numbered(text.split("\n").slice(9).join("\n"), 10)),
      read(copy),
      bash(`cat ${copy}`, text),
      bash(`echo "cat ${inner}"`, text),
      bash(`git show HEAD:skills/triage-findings/SKILL.md || cat ${inner}`, text),
      bash(`cat "$(git rev-parse --show-toplevel)/skills/triage-findings/SKILL.md" || cat ${inner}`, text),
      bash(`cat "$KIT/skills/triage-findings/SKILL.md" || cat ${inner}`, text),
      bash(`printf 'name: triage-findings\\n'; sed -n '10,20p' ${inner}`, `name: triage-findings\n${text.split("\n").slice(9, 20).join("\n")}`),
    ].map(async (opened) => {
      const path = transcriptFile(scenario, [...typed("prepare-pr"), ...opened]);
      assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("prepare-pr"), JSON.stringify(opened[0]));
    }));
  });

  test("a session that opened the coordinator page gets its reminder, alone or after the skill notice", async () => {
    const page = join(scenario.claude, COORDINATOR_PAGE);
    const reminder = coordinatorReminder(scenario.claude) + "\n";
    await Promise.all([
      read(page),
      bash("cat ~/.claude/references/workflow/orchestrators.md", readFileSync(page, "utf8")),
      read(join(skillsDir, "ask-me", COORDINATOR_PAGE)),
    ].map(async (opened) => {
      assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, opened)), reminder, JSON.stringify(opened[0]));
    }));
    const path = transcriptFile(scenario, [...read(page), ...typed("commit")]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("commit") + reminder);
  });

  test("an undone read of the coordinator page, the repository's copy, another reference page and a sub-agent's compaction give no reminder", async () => {
    const page = join(scenario.claude, COORDINATOR_PAGE);
    const [planCommand, planExpansion] = typed("plan-task");
    const [pageCall, pageResult] = read(page);
    const undone = transcriptFile(scenario, [
      node("a", null, planCommand),
      node("b", "a", planExpansion),
      node("c", "b", reply),
      node("d", "c", user("coordinate this")),
      node("e", "d", pageCall),
      node("f", "e", pageResult),
      node("g", "c", user("a different request")),
      node("h", "g", reply),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, undone), notice("plan-task"));
    const other = transcriptFile(scenario, [...read(join(scenario.claude, "references", "workflow", "asking-questions.md")), ...read(join(REPO_DIR, COORDINATOR_PAGE))]);
    assert.strictEqual(await sessionOutput(scenario.home, command, other), "");
    assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, read(page)), { agent_id: "agent-1", agent_type: "general-purpose" }), "");
  });

  test("an empty transcript, unrelated records, a command without an expansion and a non-meta expansion line produce no notice", async () => {
    assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, [])), "");
    const path = transcriptFile(scenario, [
      user("please run /commit"),
      user(commandText("commit")),
      user([{ type: "text", text: expansionText(`${skillsDir}/commit`) }]),
      { type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "auto" } },
      { type: "assistant", message: { content: [{ type: "tool_use", name: "Other", input: { skill: "commit" } }] } },
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), "");
  });

  test("a directory cannot stand in for a marker or a skill file", async () => {
    mkdirSync(join(dirname(skill("marker-dir")), MARKER), { recursive: true });
    writeFileSync(skill("marker-dir"), "x");
    mkdirSync(skill("skill-dir"), { recursive: true });
    writeFileSync(join(dirname(skill("skill-dir")), MARKER), "");
    const path = transcriptFile(scenario, [...invoke("marker-dir"), ...invoke("skill-dir")]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), "");
  });

  test("a marked directory without SKILL.md produces no notice and cannot displace a valid skill", async () => {
    for (const records of [typed("missing-file"), invoke("missing-file")]) {
      const alone = transcriptFile(scenario, records);
      const afterCommit = transcriptFile(scenario, [...typed("commit"), ...records]);
      assert.strictEqual(await sessionOutput(scenario.home, command, alone), "");
      assert.strictEqual(await sessionOutput(scenario.home, command, afterCommit), notice("commit"));
    }
  });

  test("no skills, unmarked skills and invalid names print nothing", async () => {
    const invalidAttachment = { type: "attachment", attachment: { type: "invoked_skills", skills: [
      { name: "../skills/commit", path: "userSettings:../skills/commit", content: "short" },
    ] } };
    await Promise.all([[user("hello")], typed("personal"), invoke("../skills/commit"), [invalidAttachment]].map(async (records) => {
      assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, records)), "");
    }));
  });

  test("missing or malformed transcripts exit 0 without a partial notice", async () => {
    const malformed = join(scenario.root, "malformed.jsonl");
    writeFileSync(malformed, typed("implement-task").map((record) => JSON.stringify(record) + "\n").join("") + "{");
    await Promise.all([undefined, null, join(scenario.root, "missing.jsonl"), scenario.root, malformed].map(async (path) => {
      assert.strictEqual(await sessionOutput(scenario.home, command, path), "");
    }));
  });

  test("a compacted sub-agent's input, which carries agent_id, prints nothing even when the transcript lists kit skills", async () => {
    const path = transcriptFile(scenario, [...typed("commit"), ...invoke("plan-task")]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path, { agent_id: "agent-1", agent_type: "general-purpose" }), "");
  });

  test("a main session started with an agent, which carries agent_type alone, still gets the notice", async () => {
    const path = transcriptFile(scenario, [...typed("commit"), ...invoke("plan-task")]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path, { agent_type: "reviewer" }), notice("plan-task", "commit"));
  });

  test("malformed hook input exits 0 without output", async () => {
    assertIsolatedHome(scenario.home);
    const run = await limitSession(() => spawnCollect("sh", ["-c", command], {
      env: { ...process.env, NODE_OPTIONS, HOME: scenario.home, PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}` },
      input: "{",
    }));
    assert.strictEqual(run.status, 0, run.diagnostic);
    assert.strictEqual(run.stderr, "");
    assert.strictEqual(run.stdout, "");
  });

  test("an unreadable transcript exits 0 without output", async (t) => {
    const path = transcriptFile(scenario, typed("commit"));
    chmodSync(path, 0o000);
    t.after(() => chmodSync(path, 0o600));
    try {
      readFileSync(path);
    } catch (error) {
      assert.match(String(error), /EACCES|EPERM/);
      assert.strictEqual(await sessionOutput(scenario.home, command, path), "");
      return;
    }
    t.skip("the current user can read files with mode 000");
  });
  });

  test("a commonjs package.json in the home still lets the notice print", async () => {
    const path = transcriptFile(scenario, typed("maintain"));
    const packageJson = join(scenario.home, "package.json");
    writeFileSync(packageJson, '{"type":"commonjs"}\n');
    try {
      assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("maintain"));
    } finally {
      rmSync(packageJson);
    }
  });
});

describe("the installed Claude PreToolUse command", () => {
  const scenario = useScenario("claude-listings");
  const kitCommand = CLAUDE_EVENTS.PreToolUse[0].hooks[0].command;
  const PROCESS_COMMANDS = ["pgrep -f '<text>'", "ps -o pid=,etime=,ucomm= -p <IDs>"];
  const NAMES_COMMAND = "awk 'BEGIN{for (k in ENVIRON) print k}'";
  const shell = (home: string, command: string, input: string, env: NodeJS.ProcessEnv = {}) => {
    assertIsolatedHome(home);
    return limitSession(() => spawnCollect("sh", ["-c", command], {
      env: { ...process.env, NODE_OPTIONS, HOME: home, PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}`, ...env },
      input,
    }));
  };
  const check = async (command: string, home = scenario.home, input = JSON.stringify({ hook_event_name: LISTINGS_EVENT, tool_name: "Bash", tool_input: { command } })) => {
    const run = await shell(home, kitCommand, input);
    assert.deepStrictEqual([run.status, run.stderr], [0, ""], command);
    return run.stdout;
  };
  const refusal = async (command: string): Promise<string> => {
    const output = await check(command);
    assert.notStrictEqual(output, "", `not refused: ${command}`);
    const { permissionDecisionReason, ...decision } = JSON.parse(output).hookSpecificOutput;
    assert.deepStrictEqual(decision, { hookEventName: LISTINGS_EVENT, permissionDecision: "deny" }, command);
    return permissionDecisionReason;
  };
  before(async () => {
    await runSetup(scenario.home);
  });

  test("it refuses each listing of processes with their environment, alone, in a chain and at both ends of a pipe", async () => {
    await Promise.all([
      "pgrep -fl node", "pgrep -lf node", "pgrep -f -l node", "pgrep -l -u me -f node",
      "ps eww", "ps eww -p 1", "ps auxe", "ps -E", "ps -p 1 -wwE", "LC_ALL=C ps -E -p 1",
      "ps aux e", "ps -p 1 eww", "ps aux -e",
      "cd /tmp && pgrep -fl node", "true; ps eww", "pwd\nps -E", "pgrep -fl node | wc -l", "echo node | ps eww",
    ].map(async (command) => {
      const reason = await refusal(command);
      assert.deepStrictEqual([...PROCESS_COMMANDS, NAMES_COMMAND].map((named) => reason.includes(named)), [true, true, false], command);
    }));
  });

  test("it refuses env and printenv without a name, alone, in a chain, at both ends of a pipe and redirected", async () => {
    await Promise.all([
      "env", "printenv", "env -0", "NAME=value env", "cd /tmp && env", "printenv; true", "env | wc -l", "true | printenv",
      "env 2>/dev/null | grep NAME", "env 2>&1 | head", "env > /tmp/listing",
      "env -u NAME", "env --unset=NAME OTHER=value | sort", "env --",
    ].map(async (command) => {
      const reason = await refusal(command);
      assert.deepStrictEqual([...PROCESS_COMMANDS, NAMES_COMMAND].map((named) => reason.includes(named)), [false, false, true], command);
    }));
  });

  test("it prints nothing for other listings, a named variable, a program run by env and a quoted mention", async () => {
    await Promise.all([
      "ps -ef", "ps aux", "ps axo pid,etime,command", "ps -p 1 -o etime=", "ps -p $(pgrep -f node)", "ps $(pgrep -f node)",
      "ps -ww -e -p 1", "ps aux -u steve", "ps -C node",
      "pgrep -f node", "pgrep -l node", "pgrep -f -- '-l node'",
      "env NAME=value node --version", "env -u NAME node --version", "env NOW=$(date | tr -d x) node --version", "printenv NAME", "printenv NAME 2>/dev/null",
      "git commit -m 'Refuse env, ps eww and pgrep -fl'", "git commit -m \"Refuse listings\n\nenv\n\"",
      ...PROCESS_COMMANDS, NAMES_COMMAND,
    ].map(async (command) => {
      assert.strictEqual(await check(command), "", command);
    }));
  });

  test("a missing hook file and unreadable input print nothing and exit 0", async () => {
    const emptyHome = join(scenario.root, "empty-home");
    mkdirSync(emptyHome);
    assert.strictEqual(await check("env", emptyHome), "");
    for (const input of ["", "{", "null", "{}", '{"tool_input":{"command":1}}']) assert.strictEqual(await check("env", scenario.home, input), "", input);
  });

  test("the replacements it names print no value from the arguments or the environment of a running process", async (t) => {
    const [argument, variable] = [`argument-${randomUUID()}`, `variable-${randomUUID()}`];
    const child = spawn(process.execPath, ["-e", `process.stdout.write("up");setInterval(()=>{if(!${testAlive})process.exit()},1000)`, argument], {
      env: { MADE_UP: variable }, stdio: ["ignore", "pipe", "ignore"],
    });
    t.after(() => child.kill("SIGKILL"));
    await once(child.stdout, "data");
    const run = async (command: string) => (await shell(scenario.home, command, "", { MADE_UP: variable })).stdout;
    const refused = await run(`ps eww -p ${child.pid}`);
    assert.ok(refused.includes(argument) && refused.includes(variable), "the refused listing shows both values");
    const ids = (await run(PROCESS_COMMANDS[0].replace("<text>", argument))).trim().split("\n");
    assert.ok(ids.includes(String(child.pid)), "the first replacement finds the process");
    const processes = await run(PROCESS_COMMANDS[1].replace("<IDs>", String(child.pid)));
    assert.match(processes, new RegExp(`^\\s*${child.pid}\\s+\\S+\\s+\\S`));
    const names = await run(NAMES_COMMAND);
    assert.ok(names.split("\n").includes("MADE_UP"));
    const reasons = await Promise.all([refusal(`MADE_UP=${variable} env`), refusal(`pgrep -fl ${argument}`)]);
    for (const text of [ids.join(), processes, names, ...reasons]) assert.ok(!text.includes(argument) && !text.includes(variable));
  });
});

describe("the installed Codex SessionStart command after compaction", () => {
  const scenario = useScenario("codex-compaction");
  const skill = (name: string) => join(scenario.codex, "skills", name, "SKILL.md");
  const injection = (name: string, path = skill(name)) => `<skill>\n<name>${name}</name>\n<path>${path}</path>\n---\nskill text\n</skill>`;
  const message = (text: string, role = "user") => ({
    type: "response_item",
    payload: { type: "message", role, content: [{ type: "input_text", text }] },
  });
  const invoke = (name: string) => [message(`$${name}`), message(injection(name))];
  const userCompletion = { type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage" } } };
  const rollback = (turns: number) => ({ type: "event_msg", payload: { type: "thread_rolled_back", num_turns: turns } });
  const toolCall = (name: string, args: string, namespace?: string) => ({
    type: "response_item",
    payload: { type: "function_call", namespace, name, arguments: args, call_id: "call" },
  });
  const shellCall = (cmd: string) => toolCall("exec_command", JSON.stringify({ cmd }));
  const codeModeCall = (cmd: string) => ({
    type: "response_item",
    payload: { type: "custom_tool_call", status: "completed", call_id: "call", name: "exec", input: `text(await tools.exec_command({cmd:${JSON.stringify(cmd)}}))\n` },
  });
  const skillsShown = (text: string) => {
    const skills = join(scenario.codex, "skills");
    return readdirSync(skills)
      .filter((name) => new RegExp(`(^|[^\\w.-])${name.replace(/[.]/g, "\\.")}([^\\w.-]|$)`).test(text))
      .flatMap((name) => (pathKind(join(skills, name, "SKILL.md")) === "file" ? [readFileSync(join(skills, name, "SKILL.md"), "utf8")] : []))
      .join("\n");
  };
  const shellRead = (
    cmd: string,
    cwd = scenario.root,
    exitCode = 0,
    status = exitCode === 0 ? "completed" : "failed",
    output = skillsShown(cwd === scenario.root ? cmd : `${cmd} ${cwd}`),
  ) => ({
    type: "event_msg",
    payload: {
      type: "item_completed",
      turn_id: "turn",
      item: {
        type: "CommandExecution",
        id: "exec",
        command: ["/bin/zsh", "-lc", cmd],
        cwd: pathToFileURL(cwd).href,
        parsed_cmd: [{ type: "unknown", cmd }],
        source: "unified_exec_startup",
        status,
        aggregated_output: output,
        exit_code: exitCode,
      },
    },
  });
  const skillsRead = (args: Record<string, unknown>) => toolCall("read", JSON.stringify(args), "skills");
  const skillPackage = (name: string) => `skill://codex-home-skills${dirname(skill(name))}`;
  const toolOutput = (output: string) => ({ type: "response_item", payload: { type: "function_call_output", call_id: "call", output } });
  const readOutput = (name: string, resource = `${skillPackage(name)}/SKILL.md`) => toolOutput(JSON.stringify({ resource, contents: "skill text", next_cursor: null }));
  const skillRoots = () => message([
    "<skills_instructions>",
    "### Skill roots",
    `- \`e0\` = \`skill://user-agent-skills${join(scenario.home, ".agents", "skills")}\``,
    `- \`e1\` = \`skill://codex-home-skills${join(scenario.codex, "skills")}\``,
    "</skills_instructions>",
  ].join("\n"), "developer");
  const noticeLines = (...newestFirst: string[]) => [
    "Compaction dropped the text of the kit skills this session used.",
    "Kit skills this session invoked, newest first:",
    ...newestFirst.map(skill),
    "Before your next step, read in full each one you are still running, then rebuild your place from the task files.",
    ...(newestFirst.length > 1 ? ["That includes an outer skill that invoked a newer one.", "Read any other in full again before you return to it."] : []),
  ];
  const notice = (...newestFirst: string[]) => [...noticeLines(...newestFirst), ""].join("\n");
  const historyPrompt = "If resuming fix-findings, read its Choice history rules even without a task. Verify the exact invocation and authorization before using any candidate.";
  const projectSkill = join(scenario.root, "project", ".agents", "skills", "commit", "SKILL.md");
  const skillsDir = join(scenario.codex, "skills");
  const nestedSkill = join(skillsDir, "commit", "nested", "SKILL.md");
  const dottedSkill = join(skillsDir, "dotted.name", "SKILL.md");
  const directoryMarkerSkill = join(skillsDir, "directory-marker", "SKILL.md");
  let command: string;
  before(async () => {
    await runSetup(scenario.home);
    const entry = installedKitEntry(join(scenario.codex, "hooks.json"), SESSION_EVENT);
    assert.ok(entry);
    command = entry.hooks[0].command;
    mkdirSync(dirname(skill("personal")), { recursive: true });
    writeFileSync(skill("personal"), "user skill");
    writeFileSync(skill("commit"), "short kit skill");
    mkdirSync(dirname(projectSkill), { recursive: true });
    writeFileSync(projectSkill, "project skill");
    for (const file of [nestedSkill, dottedSkill, directoryMarkerSkill]) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "skill text");
    }
    writeFileSync(join(dirname(nestedSkill), MARKER), "");
    writeFileSync(join(dirname(dottedSkill), MARKER), "");
    mkdirSync(join(dirname(directoryMarkerSkill), MARKER), { recursive: true });
  });

  describe("concurrent", { concurrency: 6 }, () => {
  test("taskless fix-findings compaction lists both private run paths for this thread without printing choices", async () => {
    const thread = "019a2ea1-9012-7437-b751-548022f6a391";
    const directory = join(scenario.home, ".local", "state", "agents-kit", "fix-findings", thread);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const first = join(directory, "run-Z90617yH32iB");
    const second = join(directory, "run-3R7nC9D3DX80");
    writeFileSync(first, "private first pick", { mode: 0o600 });
    writeFileSync(second, "private second pick", { mode: 0o600 });
    const shared = join(directory, "run-Insecure1234");
    writeFileSync(shared, "");
    chmodSync(shared, 0o644);
    writeFileSync(join(directory, "run-injected\ntext"), "", { mode: 0o600 });
    for (const suffix of ["12345678901", "1234567890123", "12345678901_"]) {
      writeFileSync(join(directory, `run-${suffix}`), "", { mode: 0o600 });
    }
    const linked = join(directory, "run-123456789012");
    writeFileSync(linked, "private linked pick", { mode: 0o600 });
    linkSync(linked, join(scenario.root, "second-link"));
    symlinkSync(first, join(directory, "run-z0hfeLr2YuoP"));
    const path = transcriptFile(scenario, [
      ...invoke("fix-findings"),
      message("$fix-findings -a"),
      message(injection("fix-findings")),
      { type: "compacted", payload: { message: "Resume $fix-findings -a, run-3R7nC9D3DX80", replacement_history: [] } },
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path, { session_id: thread }), [
      ...noticeLines("fix-findings"),
      historyPrompt,
      second,
      first,
      "",
    ].join("\n"));
    for (const session_id of [undefined, "019a2ea1-9012-7437-b751-548022f6a392", `../fix-findings/${thread}`]) {
      assert.strictEqual(await sessionOutput(scenario.home, command, path, { session_id }), notice("fix-findings"));
    }
    assert.strictEqual(readFileSync(first, "utf8"), "private first pick");
    assert.strictEqual(readFileSync(second, "utf8"), "private second pick");
  });

  test("a rolled-back invocation leaves only a conditional candidate in a physical private thread directory", async () => {
    const thread = "019a2ea1-9012-7437-b751-548022f6a393";
    const alias = "019a2ea1-9012-7437-b751-548022f6a394";
    const directory = join(scenario.home, ".local", "state", "agents-kit", "fix-findings", thread);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const pointer = join(directory, "run-12Ab34Cd56Ef");
    writeFileSync(pointer, "private choice", { mode: 0o600 });
    symlinkSync(directory, join(dirname(directory), alias));
    const path = transcriptFile(scenario, [...invoke("fix-findings"), rollback(1)]);
    const output = (session_id: string) => sessionOutput(scenario.home, command, path, { session_id });
    assert.strictEqual(await output(thread), [historyPrompt, pointer, ""].join("\n"));
    assert.strictEqual(await output(alias), "");
    chmodSync(directory, 0o750);
    assert.strictEqual(await output(thread), "");
  });

  test("each injected kit skill appears once in one newest-first list, none named most recent, with plan-task first after a personal skill", async () => {
    const path = transcriptFile(scenario, [
      ...invoke("plan-task"),
      message(injection("refine-idea")),
      ...invoke("commit"),
      ...invoke("plan-task"),
      message(injection("personal")),
      { type: "compacted", payload: { message: "", replacement_history: [] } },
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), [
      "Compaction dropped the text of the kit skills this session used.",
      "Kit skills this session invoked, newest first:",
      skill("plan-task"),
      skill("commit"),
      skill("refine-idea"),
      "Before your next step, read in full each one you are still running, then rebuild your place from the task files.",
      "That includes an outer skill that invoked a newer one.",
      "Read any other in full again before you return to it.",
      "",
    ].join("\n"));
  });

  test("after unrelated messages a single skill gets the header, its one path and the running-skill request only", async () => {
    const path = transcriptFile(scenario, [
      ...invoke("commit"),
      message("What is a leap year?"),
      message("How many days are in February then?"),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), [
      "Compaction dropped the text of the kit skills this session used.",
      "Kit skills this session invoked, newest first:",
      skill("commit"),
      "Before your next step, read in full each one you are still running, then rebuild your place from the task files.",
      "",
    ].join("\n"));
  });

  test("a rolled-back turn's skill is dropped", async () => {
    const path = transcriptFile(scenario, [
      { type: "event_msg", payload: { type: "turn_started" } },
      ...invoke("plan-task"),
      { type: "event_msg", payload: { type: "turn_complete" } },
      { type: "event_msg", payload: { type: "turn_started" } },
      ...invoke("commit"),
      { type: "event_msg", payload: { type: "turn_complete" } },
      rollback(1),
      { type: "compacted", payload: { message: "" } },
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"));
  });

  test("rolling back more turns than exist prints nothing", async () => {
    const path = transcriptFile(scenario, [...invoke("plan-task"), ...invoke("commit"), rollback(3)]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), "");
  });

  test("skill injections and context messages do not count as turns", async () => {
    const path = transcriptFile(scenario, [
      ...invoke("plan-task"),
      ...invoke("commit"),
      message(injection("refine-idea")),
      message("<environment_context>\n<cwd>/repo</cwd>\n</environment_context>"),
      message("# AGENTS.md instructions for /repo\n\n<INSTRUCTIONS>\nrules\n</INSTRUCTIONS>"),
      rollback(1),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"));
  });

  test("a trimmed, case-insensitive context block in any position makes the message no turn", async () => {
    const record = message("note");
    record.payload.content.push({ type: "input_text", text: "  <ENVIRONMENT_CONTEXT>\n</environment_context>\n" });
    const path = transcriptFile(scenario, [...invoke("plan-task"), ...invoke("commit"), record, rollback(1)]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"));
  });

  test("plain and unclosed-marker messages count as turns", async () => {
    await Promise.all(["thanks", "<environment_context> note"].map(async (text) => {
      const path = transcriptFile(scenario, [...invoke("plan-task"), ...invoke("commit"), message(text), rollback(1)]);
      assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("commit", "plan-task"));
    }));
  });

  test("a user message tagged outside Codex's context markers counts as a turn", async () => {
    const path = transcriptFile(scenario, [...invoke("plan-task"), ...invoke("commit"), message("<b>bold</b>"), rollback(1)]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("commit", "plan-task"));
  });

  test("a zero or missing num_turns changes nothing", async () => {
    await Promise.all([rollback(0), { type: "event_msg", payload: { type: "thread_rolled_back" } }].map(async (record) => {
      const path = transcriptFile(scenario, [...invoke("plan-task"), ...invoke("commit"), record]);
      assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("commit", "plan-task"));
    }));
  });

  test("rollbacks add up", async () => {
    const path = transcriptFile(scenario, [...invoke("plan-task"), ...invoke("refine-idea"), ...invoke("commit"), rollback(1), rollback(1)]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"));
  });

  test("rolling back a repeated skill keeps its earlier use", async () => {
    const path = transcriptFile(scenario, [...invoke("commit"), ...invoke("plan-task"), ...invoke("commit"), rollback(1)]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task", "commit"));
  });

  test("a turn after a rollback can be rolled back", async () => {
    const records = [...invoke("plan-task"), ...invoke("commit"), rollback(1), ...invoke("refine-idea")];
    assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, records)), notice("refine-idea", "plan-task"));
    assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, [...records, rollback(1)])), notice("plan-task"));
  });

  test("a typed name alone never credits an installed skill or changes the latest injection", async () => {
    const typed = message("$commit please");
    await Promise.all([
      ...[[typed], [typed, userCompletion, message("Which one?", "assistant")], [typed, message("next turn")]].map(async (records) => {
        assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, records)), "");
      }),
      (async () => {
        const path = transcriptFile(scenario, [...invoke("commit"), ...invoke("plan-task"), typed]);
        assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task", "commit"));
      })(),
    ]);
  });

  test("a typed name in another input block leaves an injected skill first in the list", async () => {
    const record = message(injection("commit"));
    record.payload.content.push({ type: "input_text", text: "$plan-task" });
    const path = transcriptFile(scenario, [record, message("$personal")]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("commit"));
  });

  test("tool outputs, event messages, quoted examples, assistant messages and unmarked skills print nothing", async () => {
    const text = injection("implement-task");
    const path = transcriptFile(scenario, [
      { type: "response_item", payload: { type: "custom_tool_call_output", output: text } },
      { type: "event_msg", payload: { type: "user_message", message: text } },
      { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "output_text", text }] } },
      message(text, "assistant"),
      message("Example: " + text),
      message("Do not use $commit"),
      message(" $commit"),
      message("$commit.md"),
      message("$commit/path"),
      message(injection("personal")),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), "");
  });

  test("a later same-named project skill leaves the earlier kit invocation listed", async () => {
    await Promise.all([[message("$commit"), message(injection("commit"))], [shellRead(`cat ${skill("commit")}`)]].map(async (kit) => {
      const path = transcriptFile(scenario, [
        message("$plan-task"),
        message(injection("plan-task")),
        ...kit,
        message("$commit"),
        message(injection("commit", projectSkill)),
      ]);
      assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("commit", "plan-task"));
    }));
  });

  test("an unmarked project skill sharing a kit name, typed before its injection as Codex writes it, does not invoke the installed kit skill", async () => {
    await Promise.all([
      [message("$commit please"), message(injection("commit", projectSkill))],
      [message("$commit please"), userCompletion, message(injection("commit", projectSkill))],
      [message(injection("commit", projectSkill))],
      [message("$commit please"), { type: "event_msg", payload: { type: "user_message", message: "$commit please" } }, message(injection("commit", projectSkill))],
    ].map(async (records) => {
      assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, records)), "");
    }));
  });

  test("an incomplete skill header without an injected path is not a skill invocation", async () => {
    const path = transcriptFile(scenario, [message("<skill>\n<name>commit</name>")]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), "");
  });

  test("an injected path naming a kit marker instead of a SKILL.md is not a skill invocation", async () => {
    await Promise.all([join(dirname(skill("commit")), MARKER), join(scenario.codex, "references", MARKER)].map(async (marker) => {
      const path = transcriptFile(scenario, [...invoke("plan-task"), message(injection("commit", marker))]);
      assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"), marker);
    }));
  });

  test("a code-mode exec call whose shell read of an installed kit skill completed with exit code 0 names it", async () => {
    const cmd = "cat ~/.codex/skills/commit/SKILL.md";
    const path = transcriptFile(scenario, [codeModeCall(cmd), shellRead(cmd)]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("commit"));
  });

  test("a direct shell call whose read of an installed kit skill completed with exit code 0 names it", async () => {
    const cmd = `cat ${skill("commit")}`;
    const path = transcriptFile(scenario, [shellCall(cmd), shellRead(cmd)]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("commit"));
  });

  test("a shell call alone, or a read whose command failed or exited non-zero, names nothing and leaves an injected skill first in the list", async () => {
    const cases: readonly (readonly [string, number | undefined, string | undefined])[] = [
      ["cat ~/.codex/skills/commit/SKILL.md", undefined, undefined],
      ["false && cat ~/.codex/skills/commit/SKILL.md", 1, "failed"],
      ["test -f optional.txt && cat ~/.codex/skills/commit/SKILL.md", 1, "failed"],
      [`cat ${skill("commit")}`, 1, "completed"],
      [`cat ${skill("commit")}`, 0, "failed"],
    ];
    await Promise.all(cases.map(async ([cmd, exitCode, status]) => {
      const records: unknown[] = [...invoke("plan-task"), shellCall(cmd), codeModeCall(cmd)];
      if (exitCode !== undefined) records.push(shellRead(cmd, scenario.root, exitCode, status));
      assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, records)), notice("plan-task"));
    }));
  });

  test("a shell read of an installed kit skill file is enough to name it", async () => {
    const skills = join(scenario.codex, "skills");
    await Promise.all([
      shellRead(`cat ${skill("commit")}`),
      shellRead(`sed -n '1,200p' "${skill("commit")}"`),
      shellRead("cat ~/.codex/skills/commit/SKILL.md"),
      shellRead("cat commit/SKILL.md", skills),
      shellRead(`cd ${join(skills, "plan-task")} && cat ../commit/SKILL.md`),
      shellRead(`bash -lc 'head -n 80 ${skill("commit")}'`),
      shellRead(`/bin/cat ${skill("commit")}`),
      shellRead(`/usr/bin/sed -n '1,5p' ${skill("commit")}`),
    ].map(async (read) => {
      assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, [read])), notice("commit"));
    }));
  });

  test("a completed shell read through a tilde cd, a pipe, an || fallback, a nested shell after cd, the skill directory as cwd or no cwd names the kit skill", async () => {
    const event = shellRead(`cat ${skill("commit")}`);
    await Promise.all([
      shellRead("cd ~/.codex/skills/commit && cat SKILL.md"),
      shellRead("cat ~/.codex/skills/commit/SKILL.md | head -145"),
      shellRead("true && cat ~/.codex/skills/commit/SKILL.md"),
      shellRead("false || cat ~/.codex/skills/commit/SKILL.md"),
      shellRead("cd ~/.codex/skills && bash -lc 'cat commit/SKILL.md'"),
      shellRead("cat SKILL.md", dirname(skill("commit"))),
      { ...event, payload: { ...event.payload, item: { ...event.payload.item, cwd: undefined } } },
    ].map(async (read) => {
      assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, [read])), notice("commit"));
    }));
  });

  test("an unquoted newline ends a shell command like a semicolon, while a line continuation or a quoted newline does not", async () => {
    await Promise.all([
      ...[
        "pwd\ncat ~/.codex/skills/commit/SKILL.md",
        "pwd\r\ncat ~/.codex/skills/commit/SKILL.md\n",
        "cat \\\n~/.codex/skills/commit/SKILL.md",
        "cat \\\r\n~/.codex/skills/commit/SKILL.md",
        "bash -lc 'pwd\ncat ~/.codex/skills/commit/SKILL.md'",
      ].map(async (cmd) => {
        assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, [shellRead(cmd)])), notice("commit"));
      }),
      ...[
        "echo 'done\ncat ~/.codex/skills/commit/SKILL.md'",
        "echo \"done\ncat ~/.codex/skills/commit/SKILL.md\"",
        "pwd \\\ncat ~/.codex/skills/commit/SKILL.md",
      ].map(async (cmd) => {
        const path = transcriptFile(scenario, [...invoke("plan-task"), shellRead(cmd)]);
        assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"));
      }),
    ]);
  });

  test("a connector glued to a word or a background & ends a shell command, while a quoted connector or a redirection does not", async () => {
    await Promise.all([
      ...[
        "pwd; cat ~/.codex/skills/commit/SKILL.md",
        "pwd;cat ~/.codex/skills/commit/SKILL.md",
        "true&&cat ~/.codex/skills/commit/SKILL.md",
        "false||cat ~/.codex/skills/commit/SKILL.md",
        "cat ~/.codex/skills/commit/SKILL.md|head",
        "cd ~/.codex/skills/commit&&cat SKILL.md",
        "bash -lc 'pwd;cat ~/.codex/skills/commit/SKILL.md'",
        "pwd & cat ~/.codex/skills/commit/SKILL.md",
        "pwd&cat ~/.codex/skills/commit/SKILL.md",
        "cat ~/.codex/skills/commit/SKILL.md 2>&1 | head",
        "cat ~/.codex/skills/commit/SKILL.md 2>&1|head",
        "cat ~/.codex/skills/commit/SKILL.md &>/dev/null",
        "cat ~/.codex/skills/commit/SKILL.md >|/dev/null",
        "cat ~/.codex/skills/commit/SKILL.md |& head",
      ].map(async (cmd) => {
        assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, [shellRead(cmd)])), notice("commit"), cmd);
      }),
      ...[
        "echo 'x;cat ~/.codex/skills/commit/SKILL.md'",
        "echo \"x&&cat ~/.codex/skills/commit/SKILL.md\"",
        "echo 'x|cat ~/.codex/skills/commit/SKILL.md'",
        "echo x 2>&1 cat ~/.codex/skills/commit/SKILL.md",
      ].map(async (cmd) => {
        const path = transcriptFile(scenario, [...invoke("plan-task"), shellRead(cmd)]);
        assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"), cmd);
      }),
    ]);
  });

  test("a completed read whose output does not show the skill file, as in a skipped || branch, names nothing", async () => {
    await Promise.all([
      ["true || cat ~/.codex/skills/commit/SKILL.md", ""],
      ["cat SKILL.md 2>/dev/null || cat ~/.codex/skills/commit/SKILL.md", "local copy\n"],
      [`sed -n '40,60p' ${skill("commit")}`, "a later section\n"],
    ].map(async ([cmd, output]) => {
      const path = transcriptFile(scenario, [...invoke("plan-task"), shellRead(cmd, scenario.root, 0, "completed", output)]);
      assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"), cmd);
    }));
  });

  test("a call names nothing when a command, an unknown path or another copy may have printed the start of the skill", async () => {
    const text = readFileSync(skill("triage-findings"), "utf8");
    const copy = join(scenario.root, "copied-skill.md");
    writeFileSync(copy, text);
    writeFileSync(join(scenario.home, "home-skill.md"), text);
    const older = join(scenario.root, "older-skill.md");
    const lines = text.split("\n");
    writeFileSync(older, lines.with(20, "an older line").join("\n"));
    await Promise.all([
      [`git show HEAD:skills/triage-findings/SKILL.md || cat ${skill("triage-findings")}`, text],
      [`bash -lc 'git show HEAD:skills/triage-findings/SKILL.md' || cat ${skill("triage-findings")}`, text],
      [`cat "$(git rev-parse --show-toplevel)/skills/triage-findings/SKILL.md" || cat ${skill("triage-findings")}`, text],
      [`cat "$KIT/skills/triage-findings/SKILL.md" || cat ${skill("triage-findings")}`, text],
      [`cat skills/triage-f*/SKILL.md || cat ${skill("triage-findings")}`, text],
      [`cat ${copy} || cat ${skill("triage-findings")}`, text],
      [`cd /tmp; cd -; cat copied-skill.md || cat ${skill("triage-findings")}`, text],
      [`cd; cat home-skill.md || cat ${skill("triage-findings")}`, text],
      [`head -5 ${older}; sed -n '16,30p' ${skill("triage-findings")}`, [...lines.slice(0, 5), ...lines.slice(15, 30)].join("\n")],
      [`printf 'name: triage-findings\\n'; sed -n '10,20p' ${skill("triage-findings")}`, `name: triage-findings\n${text.split("\n").slice(9, 20).join("\n")}`],
    ].map(async ([cmd, output]) => {
      const path = transcriptFile(scenario, [...invoke("plan-task"), shellRead(cmd, scenario.root, 0, "completed", output)]);
      assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"), cmd);
    }));
  });

  test("a session that opened the coordinator page gets its reminder, unless the read was undone or named another page", async () => {
    const open = (name: string) => {
      const file = join(scenario.codex, "references", "workflow", name);
      return shellRead(`cat ${file}`, scenario.root, 0, "completed", readFileSync(file, "utf8"));
    };
    const reminder = coordinatorReminder(scenario.codex) + "\n";
    await Promise.all([
      [[open("orchestrators.md")], reminder],
      [[open("orchestrators.md"), ...invoke("commit")], notice("commit") + reminder],
      [[...invoke("plan-task"), message("coordinate this"), open("orchestrators.md"), rollback(1)], notice("plan-task")],
      [[open("asking-questions.md")], ""],
    ].map(async ([records, expected]) => {
      assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, records as unknown[])), expected);
    }));
  });

  test("a skipped || fallback leaves the skill shown last first in the list, while a later reread moves the first back to the head", async () => {
    const shown = (...names: string[]) => names.map((name) => readFileSync(skill(name), "utf8")).join("\n");
    const read = (cmd: string, output: string) => sessionOutput(scenario.home, command, transcriptFile(scenario, [shellRead(cmd, scenario.root, 0, "completed", output)]));
    const [plan, commit] = [skill("plan-task"), skill("commit")];
    const local = join(scenario.root, "source", "skills", "plan-task", "SKILL.md");
    const project = "---\nname: plan-task\ndescription: project skill\n---\n# Project-specific planning\n";
    mkdirSync(dirname(local), { recursive: true });
    writeFileSync(local, project);
    await Promise.all([
      ...[`cat ${plan} ${commit} || cat ${plan}`, `cat ${plan} && cat ${commit} || cat ${plan}`].map(async (cmd) => {
        assert.strictEqual(await read(cmd, shown("plan-task", "commit")), notice("commit", "plan-task"), cmd);
      }),
      (async () => {
        assert.strictEqual(await read(`cat ${plan}; cat ${commit}; cat ${plan}`, shown("plan-task", "commit", "plan-task")), notice("plan-task", "commit"));
      })(),
      (async () => {
        assert.strictEqual(await read(`cat ${plan} ${commit} ${local}`, `${shown("plan-task", "commit")}\n${project}`), notice("commit", "plan-task"));
      })(),
    ]);
  });

  test("a fallback to an installed skill needs output unique to that copy", async () => {
    const cwd = join(scenario.root, "checkout", "skills", "plan-task");
    mkdirSync(cwd, { recursive: true });
    const local = join(cwd, "SKILL.md");
    const header = "---\nname: plan-task\n";
    const project = header + "description: project skill\n---\n";
    const installed = readFileSync(skill("plan-task"), "utf8");
    const cmd = "cat SKILL.md 2>/dev/null || cat ~/.codex/skills/plan-task/SKILL.md";
    const observed = (output: string) => sessionOutput(scenario.home, command, transcriptFile(scenario, [
      shellRead(cmd, cwd, 0, "completed", output),
    ]));
    writeFileSync(local, project);
    assert.strictEqual(await observed(project), "");
    assert.strictEqual(await observed(header), "");
    assert.strictEqual(await observed(installed), notice("plan-task"));
    const heading = installed.split("\n").find((line) => line.startsWith("## "));
    assert.ok(heading);
    writeFileSync(local, `${project}  ${heading}\n`);
    const numbered = readFileSync(local, "utf8").split("\n").map((line, index) => `${String(index + 1).padStart(6)}\t${line}`).join("\n");
    const nl = "nl -ba SKILL.md 2>/dev/null || cat ~/.codex/skills/plan-task/SKILL.md";
    assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, [shellRead(nl, cwd, 0, "completed", numbered)])), "");
    writeFileSync(local, installed);
    assert.strictEqual(await observed(installed), "");
  });

  test("a completed read names a skill only when its output shows that skill file's first line whole, with or without nl numbering", async () => {
    const installed = (name: string) => readFileSync(skill(name), "utf8");
    const numbered = installed("review-code").split("\n").map((line, index) => `${String(index + 1).padStart(6)}\t${line}`).join("\n");
    await Promise.all([
      ...[
        ["review-code-triage-verify", "review-code"],
        ["implement-task", "implement"],
        ["triage-findings-verify", "triage-findings"],
      ].map(async ([shown, skipped]) => {
        const cmd = `cat ~/.codex/skills/${shown}/SKILL.md || cat ~/.codex/skills/${skipped}/SKILL.md`;
        const path = transcriptFile(scenario, [shellRead(cmd, scenario.root, 0, "completed", installed(shown))]);
        assert.strictEqual(await sessionOutput(scenario.home, command, path), notice(shown), cmd);
      }),
      (async () => {
        const path = transcriptFile(scenario, [shellRead("nl -ba ~/.codex/skills/review-code/SKILL.md", scenario.root, 0, "completed", numbered)]);
        assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("review-code"));
      })(),
    ]);
  });

  test("a read through $HOME or ${HOME} outside single quotes names the kit skill", async () => {
    await Promise.all([
      ...[
        'cat "$HOME/.codex/skills/commit/SKILL.md"',
        "cat ${HOME}/.codex/skills/commit/SKILL.md",
        'cd "$HOME/.codex/skills/commit" && cat SKILL.md',
      ].map(async (cmd) => {
        assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, [shellRead(cmd)])), notice("commit"), cmd);
      }),
      (async () => {
        const quoted = transcriptFile(scenario, [...invoke("plan-task"), shellRead("cat '$HOME/.codex/skills/commit/SKILL.md'")]);
        assert.strictEqual(await sessionOutput(scenario.home, command, quoted), notice("plan-task"));
      })(),
    ]);
  });

  test("a command event that is not a completed CommandExecution with exit code 0, or reads no installed kit skill file, leaves an injected skill first in the list", async () => {
    const event = shellRead(`cat ${skill("commit")}`);
    const { exit_code: _, ...withoutExitCode } = event.payload.item;
    await Promise.all([
      { ...event, payload: { ...event.payload, item: withoutExitCode } },
      { ...event, payload: { ...event.payload, item: { ...event.payload.item, exit_code: null } } },
      { ...event, payload: { ...event.payload, type: "item_started" } },
      { ...event, payload: { ...event.payload, item: { ...event.payload.item, type: "McpToolCall" } } },
      { ...event, type: "response_item" },
      { ...event, payload: { ...event.payload, item: { ...event.payload.item, command: ["/bin/zsh", "-lc", "echo done"], parsed_cmd: [{ type: "read", cmd: "cat SKILL.md", name: "SKILL.md", path: skill("commit") }] } } },
      shellRead(`cat ${skill("personal")}`),
      shellRead(`cat ${nestedSkill}`),
      shellRead(`cat ${dottedSkill}`),
      shellRead(`cat ${directoryMarkerSkill}`),
    ].map(async (record) => {
      const path = transcriptFile(scenario, [...invoke("plan-task"), record]);
      assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"));
    }));
  });

  test("a skills.read call for an installed kit skill's package is enough to name it", async () => {
    await Promise.all([
      [skillsRead({ package: skillPackage("commit") }), readOutput("commit")],
      [skillsRead({ package: skillPackage("commit") }), readOutput("commit", "SKILL.md")],
      [skillRoots(), skillsRead({ package: "e1/commit" }), readOutput("commit")],
      [skillRoots(), skillsRead({ package: "e1/commit", resource: `${skillPackage("commit")}/SKILL.md`, cursor: null }), readOutput("commit")],
    ].map(async (records) => {
      assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, records)), notice("commit"));
    }));
  });

  test("a skills.read call counts only once its output arrives", async () => {
    const call = skillsRead({ package: skillPackage("commit") });
    await Promise.all([
      (async () => {
        assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, [...invoke("plan-task"), call])), notice("plan-task"));
      })(),
      (async () => {
        const answered = transcriptFile(scenario, [...invoke("plan-task"), call, readOutput("commit")]);
        assert.strictEqual(await sessionOutput(scenario.home, command, answered), notice("commit", "plan-task"));
      })(),
    ]);
  });

  test("a skills.read call answered by an error or by another resource names nothing, even after a successful read", async () => {
    await Promise.all([
      ...[
        toolOutput("failed to read skill resource"),
        toolOutput("skill package is not available"),
        toolOutput(JSON.stringify({ resource: `${skillPackage("commit")}/SKILL.md` })),
        readOutput("commit", `${skillPackage("commit")}/notes.md`),
        readOutput("plan-task"),
      ].map(async (output) => {
        const path = transcriptFile(scenario, [...invoke("plan-task"), skillsRead({ package: skillPackage("commit") }), output]);
        assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"));
      }),
      (async () => {
        const path = transcriptFile(scenario, [
          skillsRead({ package: skillPackage("plan-task") }),
          readOutput("plan-task"),
          skillsRead({ package: skillPackage("commit") }),
          toolOutput("failed to read skill resource"),
          toolOutput(JSON.stringify({ resource: `${skillPackage("commit")}/SKILL.md`, contents: "skill text" })),
        ]);
        assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"));
      })(),
    ]);
  });

  test("a later tool read of another kit skill moves to the head of the list", async () => {
    const records = [...invoke("commit"), shellRead(`cat ${skill("plan-task")}`)];
    assert.strictEqual(await sessionOutput(scenario.home, command, transcriptFile(scenario, records)), notice("plan-task", "commit"));
    const path = transcriptFile(scenario, [...records, skillRoots(), skillsRead({ package: "e1/refine-idea" }), readOutput("refine-idea")]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("refine-idea", "plan-task", "commit"));
  });

  test("reads of same-named skill files elsewhere, other commands and other skill packages print nothing", async () => {
    const repo = join(scenario.root, "repo");
    mkdirSync(join(repo, "skills", "commit"), { recursive: true });
    writeFileSync(join(repo, "skills", "commit", "SKILL.md"), "repository copy");
    const path = transcriptFile(scenario, [
      shellRead(`cat ${join(repo, "skills", "commit", "SKILL.md")}`),
      shellRead("cat skills/commit/SKILL.md", repo),
      shellRead("cat commit/SKILL.md"),
      shellRead("cat ~/.agents/skills/commit/SKILL.md"),
      shellRead(`cat ${join(scenario.codex, "plugins", "cache", "kit", "skills", "commit", "SKILL.md")}`),
      shellRead(`ls ${skill("commit")}`),
      shellRead(`echo "${skill("commit")}"`),
      toolCall("apply_patch", JSON.stringify({ cmd: `cat ${skill("commit")}` })),
      { type: "response_item", payload: { type: "function_call_output", call_id: "call", output: `cat ${skill("commit")}` } },
      skillRoots(),
      skillsRead({ package: "e0/commit" }),
      skillsRead({ package: "e9/commit" }),
      skillsRead({ package: "e1/commit", cursor: "next" }),
      skillsRead({ package: "e1/commit", resource: `${skillPackage("commit")}/notes.md` }),
      toolCall("read", JSON.stringify({ package: skillPackage("commit") })),
      message(`- \`e2\` = \`skill://codex-home-skills${join(scenario.codex, "skills")}\``),
      skillsRead({ package: "e2/commit" }),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), "");
  });

  test("a tool call whose arguments are not JSON or a malformed command event reads nothing and leaves other invocations named", async () => {
    const event = shellRead(`cat ${skill("plan-task")}`);
    const path = transcriptFile(scenario, [
      ...invoke("commit"),
      toolCall("read", `{"package":"${skillPackage("plan-task")}"`, "skills"),
      { ...event, payload: { ...event.payload, item: { ...event.payload.item, command: `cat ${skill("plan-task")}` } } },
      { ...event, payload: { ...event.payload, item: { ...event.payload.item, command: ["/bin/zsh", "-lc", 7] } } },
      { ...event, payload: { ...event.payload, item: { ...event.payload.item, command: ["/bin/zsh", "-lc", "cat plan-task/SKILL.md"], cwd: "not a url" } } },
      { type: "event_msg", payload: { type: "item_completed" } },
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("commit"));
  });

  test("a skills.read call whose turn is rolled back before its output arrives names nothing, while one from a kept turn still counts", async () => {
    const call = skillsRead({ package: skillPackage("commit") });
    const dropped = transcriptFile(scenario, [...invoke("plan-task"), message("go on"), call, rollback(1), readOutput("commit")]);
    assert.strictEqual(await sessionOutput(scenario.home, command, dropped), notice("plan-task"));
    const kept = transcriptFile(scenario, [...invoke("plan-task"), call, message("go on"), rollback(1), readOutput("commit")]);
    assert.strictEqual(await sessionOutput(scenario.home, command, kept), notice("commit", "plan-task"));
  });

  test("a tool read in a rolled-back turn is dropped", async () => {
    const path = transcriptFile(scenario, [...invoke("plan-task"), message("go on"), shellRead(`cat ${skill("commit")}`), rollback(1)]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"));
  });

  test("a skill-root alias redefined in a rolled-back turn resolves to its earlier root", async () => {
    const path = transcriptFile(scenario, [
      skillRoots(),
      ...invoke("plan-task"),
      message("go on"),
      message(`- \`e1\` = \`skill://user-agent-skills${join(scenario.home, ".agents", "skills")}\``, "developer"),
      rollback(1),
      skillsRead({ package: "e1/commit" }),
      readOutput("commit"),
    ]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("commit", "plan-task"));
  });

  test("an instruction from another agent starts a turn a rollback can undo", async () => {
    const instruction = { author: "/root", recipient: "/root/worker", content: "review the diff", trigger_turn: true };
    await Promise.all([
      { type: "inter_agent_communication", payload: instruction },
      { type: "response_item", payload: { type: "agent_message", ...instruction } },
      { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(instruction) }] } },
    ].map(async (boundary) => {
      const path = transcriptFile(scenario, [...invoke("plan-task"), boundary, shellRead(`cat ${skill("commit")}`), rollback(1)]);
      assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("plan-task"));
    }));
  });

  test("assistant text that is not an inter-agent instruction starts no turn", async () => {
    await Promise.all(["plain reply", JSON.stringify({ author: "/root", recipient: "/root/worker", content: "go" })].map(async (text) => {
      const reply = { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text }] } };
      const path = transcriptFile(scenario, [...invoke("plan-task"), reply, shellRead(`cat ${skill("commit")}`), rollback(1)]);
      assert.strictEqual(await sessionOutput(scenario.home, command, path), "");
    }));
  });

  const earlierMissing = "Kit skills used in an earlier rollout this thread continues may be missing; it could not be read.";
  const sessionMeta = (historyBase?: object) => ({ type: "session_meta", payload: { id: "thread", history_base: historyBase } });
  const earlierRollout = (directory: string, ids: string, records: readonly unknown[], suffix = ".jsonl") => {
    const lines = records.map((record) => (typeof record === "string" ? record : JSON.stringify(record)) + "\n");
    const path = join(scenario.codex, directory, "2026", "12", "13", `rollout-2026-12-13T10-00-00-${ids}${suffix}`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, lines.join(""));
    return lines;
  };
  const historyBase = (rolloutId: string, lines: readonly string[], kept: number) => ({
    thread_id: rolloutId,
    end_ordinal_exclusive: kept,
    end_byte_offset: Buffer.byteLength(lines.slice(0, kept).join("")),
  });

  test("a reverted rollout takes earlier skills from the rollout its history_base names, up to the recorded offset", async () => {
    const thread = "0199b0f0-0000-7000-8000-000000000001";
    const earlier = earlierRollout("sessions", thread, [sessionMeta(), message(injection("commit")), message("go on"), message(injection("plan-task"))]);
    const path = transcriptFile(scenario, [sessionMeta(historyBase(thread, earlier, 3)), message(injection("refine-idea"))]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("refine-idea", "commit"));
  });

  test("history_base links chain through a reverted rollout, including an archived one", async () => {
    const thread = "0199b0f0-0000-7000-8000-000000000002";
    const reverted = "0199b0f0-0000-7000-8000-000000000003";
    const first = earlierRollout("sessions", thread, [sessionMeta(), message(injection("commit")), message(injection("review-task"))]);
    const second = earlierRollout("archived_sessions", `${thread}_${reverted}`, [sessionMeta(historyBase(thread, first, 2)), message(injection("plan-task")), message(injection("maintain"))]);
    const path = transcriptFile(scenario, [sessionMeta(historyBase(reverted, second, 2)), message(injection("refine-idea"))]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), notice("refine-idea", "plan-task", "commit"));
  });

  test("an earlier rollout that is missing, compressed or shorter than its offset adds a line that its skills may be missing", async () => {
    const compressed = "0199b0f0-0000-7000-8000-000000000004";
    const short = "0199b0f0-0000-7000-8000-000000000005";
    const zstLines = earlierRollout("sessions", compressed, [sessionMeta(), message(injection("plan-task"))], ".jsonl.zst");
    const shortLines = earlierRollout("sessions", short, [sessionMeta(), message(injection("plan-task"))]);
    await Promise.all([
      ...[
        { thread_id: "0199b0f0-0000-7000-8000-00000000000f", end_ordinal_exclusive: 1, end_byte_offset: 10 },
        historyBase(compressed, zstLines, 2),
        { ...historyBase(short, shortLines, 2), end_byte_offset: 100000 },
      ].map(async (base) => {
        const path = transcriptFile(scenario, [sessionMeta(base), message(injection("commit"))]);
        assert.strictEqual(await sessionOutput(scenario.home, command, path), [...noticeLines("commit"), earlierMissing, ""].join("\n"));
      }),
      (async () => {
        const path = transcriptFile(scenario, [sessionMeta({ thread_id: "0199b0f0-0000-7000-8000-00000000000f", end_ordinal_exclusive: 1, end_byte_offset: 10 })]);
        assert.strictEqual(await sessionOutput(scenario.home, command, path), ["Compaction dropped the text of the kit skills this session used.", earlierMissing, ""].join("\n"));
      })(),
    ]);
  });

  test("an earlier rollout with a malformed line before its offset adds a line that its skills may be missing and names none of them", async () => {
    const malformed = "0199b0f0-0000-7000-8000-000000000006";
    const lines = earlierRollout("sessions", malformed, [sessionMeta(), message(injection("plan-task")), "{", message(injection("maintain"))]);
    const path = transcriptFile(scenario, [sessionMeta(historyBase(malformed, lines, 4)), message(injection("commit"))]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), [...noticeLines("commit"), earlierMissing, ""].join("\n"));
  });

  test("a malformed rollout deeper in a history_base chain keeps the skills of the rollouts read after it", async () => {
    const thread = "0199b0f0-0000-7000-8000-000000000007";
    const reverted = "0199b0f0-0000-7000-8000-000000000008";
    const first = earlierRollout("sessions", thread, [sessionMeta(), message(injection("review-task")), "{"]);
    const second = earlierRollout("sessions", reverted, [sessionMeta(historyBase(thread, first, 3)), message(injection("plan-task"))]);
    const path = transcriptFile(scenario, [sessionMeta(historyBase(reverted, second, 2)), message(injection("commit"))]);
    assert.strictEqual(await sessionOutput(scenario.home, command, path), [
      "Compaction dropped the text of the kit skills this session used.",
      "Kit skills this session invoked, newest first:",
      skill("commit"),
      skill("plan-task"),
      "Before your next step, read in full each one you are still running, then rebuild your place from the task files.",
      "That includes an outer skill that invoked a newer one.",
      "Read any other in full again before you return to it.",
      earlierMissing,
      "",
    ].join("\n"));
  });

  describe("choice history candidates with incomplete transcripts", () => {
    const session_id = "019a2ea1-9012-7437-b751-548022f6a395";
    const directory = join(scenario.home, ".local", "state", "agents-kit", "fix-findings", session_id);
    const pointer = join(directory, "run-12Ab34Cd56Ef");
    const output = (path?: string) => sessionOutput(scenario.home, command, path, { session_id });
    const missingBase = sessionMeta({ thread_id: "0199b0f0-0000-7000-8000-00000000000f", end_byte_offset: 10 });
    before(() => {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      writeFileSync(pointer, "private choice", { mode: 0o600 });
    });

    test("a missing current rollout or a directory still lists the conditional candidate", async () => {
      assert.strictEqual(await output(join(scenario.root, "missing.jsonl")), [historyPrompt, pointer, ""].join("\n"));
      assert.strictEqual(await output(), [historyPrompt, pointer, ""].join("\n"));
      assert.strictEqual(await output(scenario.root), [historyPrompt, pointer, ""].join("\n"));
    });

    test("an unreadable current rollout leaves only the conditional candidate when available", async (t) => {
      const path = transcriptFile(scenario, [message(injection("commit"))]);
      chmodSync(path, 0o000);
      t.after(() => chmodSync(path, 0o600));
      try {
        readFileSync(path);
      } catch (error) {
        assert.match(String(error), /EACCES|EPERM/);
        assert.strictEqual(await sessionOutput(scenario.home, command, path), "");
        assert.strictEqual(await output(path), [historyPrompt, pointer, ""].join("\n"));
        return;
      }
      t.skip("the current user can read files with mode 000");
    });

    test("partial JSON in the current rollout leaves only the conditional candidate", async () => {
      const path = transcriptFile(scenario, [missingBase, ...invoke("commit")]);
      writeFileSync(path, "{", { flag: "a" });
      assert.strictEqual(await output(path), [historyPrompt, pointer, ""].join("\n"));
    });

    test("the coordinator reminder stands between the skills and the candidate, with the earlier-rollout warning last", async () => {
      const page = join(scenario.codex, COORDINATOR_PAGE);
      const path = transcriptFile(scenario, [missingBase, ...invoke("commit"), shellRead(`cat ${page}`, scenario.root, 0, "completed", readFileSync(page, "utf8"))]);
      assert.strictEqual(await output(path), [...noticeLines("commit"), coordinatorReminder(scenario.codex), historyPrompt, pointer, earlierMissing, ""].join("\n"));
    });

    test("a missing earlier rollout leaves its warning after the skills and candidate", async () => {
      const path = transcriptFile(scenario, [missingBase, ...invoke("commit")]);
      assert.strictEqual(await output(path), [...noticeLines("commit"), historyPrompt, pointer, earlierMissing, ""].join("\n"));
    });
  });

  test("without candidates a null, missing or malformed rollout or a directory prints nothing and exits 0", async () => {
    const malformed = join(scenario.root, "malformed.jsonl");
    writeFileSync(malformed, JSON.stringify(message(injection("commit"))) + "\n{");
    await Promise.all([undefined, null, join(scenario.root, "missing.jsonl"), scenario.root, malformed].map(async (path) => {
      assert.strictEqual(await sessionOutput(scenario.home, command, path), "");
    }));
  });
  });
});

describe("user settings holding moved and duplicated kit hook commands", () => {
  const scenario = useScenario("hook-merge");
  let hookMerge: SettingsMerge;
  before(async () => {
    hookMerge = frozen(await observeHookMerge(scenario));
  });

  test("each kit entry takes its first kit command's place, keeps Orca and Claude commands in order, and leaves other settings unchanged", () => {
    assertNoProblems(hookMerge.merged, "the merge may move or remove only the kit's own command");
  });

  test("setup names each Codex command and MCP tool hook whose group or handler index the merge shifted, in position order, and asks for renewed trust", () => {
    assertNoProblems(hookMerge.retrust, "Codex keys trust by position, so a shifted user hook stays off until the user trusts it again");
  });

  test("a rerun leaves the kit position and Orca hooks byte-identical in hooks.json and preserves settings.json", () => {
    assertNoProblems(hookMerge.rerun, "rewriting an already-merged settings file must reproduce its bytes");
  });

  test("health-check reports no settings.json or hooks.json drift once the merge has placed each kit entry", () => {
    assertNoProblems(hookMerge.drift, "the merged entries must be the ones the drift check expects");
  });
});

describe("a disabled Codex handler sharing the kit group", () => {
  const scenario = useScenario("codex-disabled");
  test("setup shows the move and explains enablement and trust without editing saved state", async () => {
    const { codexSession } = await referenceKitEntries();
    const hooks = join(scenario.codex, "hooks.json");
    const config = join(scenario.codex, "config.toml");
    const state = `[hooks.state."${hooks}:session_start:0:0"]\nenabled = false\n`;
    mkdirSync(scenario.codex, { recursive: true });
    writeFileSync(config, state);
    writeFileSync(hooks, orcaHooks([{ ...codexSession, hooks: [USER_COMPACT_HOOK, ...codexSession.hooks] }]));
    const stdout = await runSetup(scenario.home);
    const line = stdout.split("\n").find((text) => text.includes("Codex /hooks")) ?? "";
    assert.match(line, /SessionStart hook from 0:0 to 1:0/);
    assert.match(line, /check.*kit hook.*moved hook.*enabled.*trust/i);
    assert.strictEqual(readFileSync(config, "utf8"), state);
    assert.ok(!(await runSetup(scenario.home)).includes(MOVED_HOOKS_NOTICE));
  });
});

describe("user settings holding only their own SubagentStart, PreCompact, SessionStart and PreToolUse hooks", () => {
  const scenario = useScenario("hook-append");
  let appended: SettingsMerge;
  before(async () => {
    appended = frozen(await observeAppendedHooks(scenario));
  });

  test("setup appends kit entries after Orca and Claude user hooks, including commands that only name a kit file", () => {
    assertNoProblems(appended.merged, "user hooks must keep their commands and order ahead of the appended kit entries");
  });

  test("setup names no moved Codex hooks when appending leaves every user hook in place", () => {
    assertNoProblems(appended.retrust, "only a shifted user hook needs renewed trust");
  });

  test("a rerun after appending leaves settings.json and hooks.json byte-identical", () => {
    assertNoProblems(appended.rerun, "an upgrade over a first install must not move or double the kit entries");
  });

  test("health-check reports no settings.json or hooks.json drift after the kit entries are appended", () => {
    assertNoProblems(appended.drift, "the appended entries must be the ones the drift check expects");
  });
});

describe("settings whose SubagentStart, PreCompact and SessionStart lists are null", () => {
  const scenario = useScenario("null-hook-lists");
  let nullLists: NullListMerge;
  before(async () => {
    nullLists = frozen(await observeNullHookLists(scenario));
  });

  test("null SubagentStart, PreCompact and SessionStart lists are merged as absent lists and exit 0", () => {
    assertNoProblems(nullLists.merged, "a null event list holds no user hooks to keep, so each kit entry becomes its only entry");
  });

  test("health-check reports no settings.json or hooks.json drift after merging into null lists", () => {
    assertNoProblems(nullLists.drift, "the merged entries must be the ones the drift check expects");
  });
});

describe("invalid settings JSON", () => {
  const scenario = useScenario("invalid-settings");
  const settings = join(scenario.claude, "settings.json");
  let refused: RefusedRun;
  before(async () => {
    refused = frozen(await observeRefusedFile(scenario, settings, INVALID_SETTINGS_TEXT));
  });

  test("invalid settings JSON is left untouched, reported on stderr, and exits 1 after the rest installs", () => {
    assertRefusal(refused, `${HOOK_SKIP}${settings} is not valid JSON`, "settings.json cannot be parsed");
    assertNoProblems(refused.problems, "an unparsable settings file must survive while every other item installs");
  });
});

describe("settings that repeat a key", () => {
  const scenario = useScenario("repeated-key-settings");
  const settings = join(scenario.claude, "settings.json");
  let refused: RefusedRun;
  before(async () => {
    refused = frozen(await observeRefusedFile(scenario, settings, '{"model": "first", "model": "second", "hooks": {}}'));
  });

  test("settings that repeat a key are left untouched and exit 1, since a rewrite keeps only the last value", () => {
    assertRefusal(refused, `${HOOK_SKIP}${settings} repeats the key "model"`, "settings.json repeats a key");
    assertNoProblems(refused.problems, "settings whose earlier value a rewrite would drop must survive unchanged");
  });
});

describe("settings whose SubagentStart hooks are not a list", () => {
  const scenario = useScenario("misshapen-settings");
  const settings = join(scenario.claude, "settings.json");
  let refused: RefusedRun;
  before(async () => {
    refused = frozen(await observeRefusedFile(scenario, settings, MISSHAPEN_SETTINGS_TEXT));
  });

  test("settings whose SubagentStart hooks are not a list are left untouched and exit 1", () => {
    assertRefusal(refused, `${HOOK_SKIP}${settings}`, "it cannot merge into settings.json");
    assertNoProblems(refused.problems, "settings the merge cannot place an entry in must survive unchanged");
  });
});

const CODEX_REFUSED_HOOKS_CASES: readonly (readonly [string, string, string, boolean])[] = [
  ["invalid JSON", '{"hooks":', "is not valid JSON", true],
  ["a numeric root", "1.0", "does not hold an object whose hooks.SessionStart is a list", false],
  ["numeric hooks", '{"hooks":1.0}', "does not hold an object whose hooks.SessionStart is a list", false],
  ["an array root", settingsText([USER_START]), "does not hold an object whose hooks.SessionStart is a list", false],
  ["an array of hooks", settingsText({ hooks: ORCA_STARTS }), "does not hold an object whose hooks.SessionStart is a list", false],
  ["non-list SessionStart", settingsText({ hooks: { SessionStart: {}, Stop: ORCA_STARTS } }), "does not hold an object whose hooks.SessionStart is a list", true],
  ["an integer past 2^53", '{"version": 9007199254740993, "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "echo 12345678901234567890"}]}]}}', "holds the number 9007199254740993, which JavaScript reads as 9007199254740992", true],
  ["an integer past 2^53 in exponent form", '{"version": 9007199254740993e0, "hooks": {}}', "holds the number 9007199254740993e0, which JavaScript reads as 9007199254740992", false],
  ["a fraction past double precision", '{"ratio": 0.10000000000000000001, "hooks": {}}', "holds the number 0.10000000000000000001, which JavaScript reads as 0.1", false],
  ["a number past double range", '{"limit": 1e400, "hooks": {}}', "holds the number 1e400, which JavaScript reads as Infinity", false],
  ["a power of two JavaScript holds exactly but writes with other digits", '{"version": 1152921504606846976, "hooks": {}}', "holds the number 1152921504606846976, which JavaScript reads as 1152921504606847000", false],
  ["a repeated hook event", '{"hooks": {"SessionStart": [{"hooks": [{"type": "command", "command": "echo first"}]}], "SessionStart": [{"hooks": [{"type": "command", "command": "echo second"}]}]}}', 'repeats the key "SessionStart"', true],
  ["a repeated key spelled with an escape", '{"hooks": {"Stop": [], "\\u0053top": []}}', 'repeats the key "Stop"', false],
  ["a repeated key inside a hook", '{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "echo a", "command": "echo b"}]}]}}', 'repeats the key "command"', false],
];

for (const [name, text, reason, runCli] of CODEX_REFUSED_HOOKS_CASES) {
  if (runCli) {
    describe(`Codex hooks.json with ${name}`, () => {
      const scenario = useScenario(`codex-${name}`);
      const hooks = join(scenario.codex, "hooks.json");
      let refused: RefusedRun;
      before(async () => {
        refused = frozen(await observeRefusedFile(scenario, hooks, text));
      });

      test("setup exits 1 and preserves the original bytes", () => {
        assertRefusal(refused, `${HOOK_SKIP}${hooks} ${reason}`, name);
        assertNoProblems(refused.problems, "the refusal leaves hooks.json untouched and the other payloads installed");
      });
    });
  } else {
    describe(`Codex hooks.json with ${name}`, () => {
      test("setup refuses the file with its exact reason", () => {
        const result = mergeHookJson(text, "codex");
        assert.strictEqual(result.ok, false, name);
        assert.ok(result.reason.includes(reason), `${name}: expected ${reason}, got ${result.reason}`);
      });
    });
  }
}

describe("Codex hooks.json holding numbers a rewrite keeps exactly", () => {
  const scenario = useScenario("codex-exact-numbers");
  let problems: readonly string[];
  before(async () => {
    const hooks = join(scenario.codex, "hooks.json");
    mkdirSync(scenario.codex, { recursive: true });
    const input = '{"threshold":1.0,"nested":[1e0,-0,2.50]}';
    const mcp = `{"type":"mcp_tool","server":"docs","tool":"lookup","input":${input}}`;
    writeFileSync(hooks, `{"version": 9007199254740992, "limit": -9007199254740992, "ratio": 1.50, "hooks":{"PostToolUse":[{"hooks":[${mcp}]}]}}`);
    await runSetup(scenario.home);
    const merged = readFileSync(hooks, "utf8");
    problems = frozen([
      ...sessionEntryProblems(installedKitEntry(hooks, SESSION_EVENT), "codex"),
      ...(await rerunProblems(scenario.home, [hooks])),
      ...['"threshold": 1.0,', '1e0,', '-0,', '2.50', '"version": 9007199254740992', '"limit": -9007199254740992', '"ratio": 1.50,'].flatMap((text) => (merged.includes(text) ? [] : [`the merged hooks.json lost ${text}:\n${merged}`])),
    ]);
  });

  test("setup preserves MCP number tokens, 2^53 and -2^53 across repeated merges", () => {
    assertNoProblems(problems, "a number the rewrite keeps exactly is no reason to refuse the file");
  });
});

const CODEX_CONFIG_CASES: readonly (readonly [string, string, boolean, boolean])[] = [
  ["a hooks array table", 'model = "gpt-5"\n\n[[hooks.SessionStart]]\nmatcher = "startup"\n', true, true],
  ["a top-level hooks list", 'hooks.SessionStart = [{ matcher = "startup" }]\n', true, false],
  ["a multiline list in the hooks table", '[hooks]\nSessionStart = [\n  # kit\n  { matcher = "startup" },\n]\n', true, false],
  ["a quoted hooks array table", '[["hooks".SessionStart]]\nmatcher = "startup"\n', true, false],
  ["a quoted hooks table", '["hooks"]\nSessionStart = [{ matcher = "startup" }]\n', true, false],
  ["a quoted top-level hooks list", "'hooks'.SessionStart = [{ matcher = \"startup\" }]\n", true, false],
  ["an inline hooks table", 'hooks = { SessionStart = [{ matcher = "startup" }] }\n', true, false],
  ["a quoted inline hooks table", '"hooks" = { "SessionStart" = [{ matcher = "startup" }] }\n', true, false],
  ["an empty top-level hooks list", "hooks.SessionStart = []\n", false, false],
  ["an empty list in an inline hooks table", "hooks = { SessionStart = [] }\n", false, false],
  ["an empty inline hooks table", "hooks = {}\n", false, false],
  ["a commented hook after an empty table", 'hooks = {} # Example: hooks = { SessionStart = [{ matcher = "startup" }] }\n', false, false],
  ["a basic string in a notify array", 'notify = ["/bin/echo", """\n[[hooks.SessionStart]]\n"""]\n', false, false],
  ["a literal string in a notify array", "notify = [\n  '''\n[[hooks.SessionStart]]\n'''\n]\n", false, false],
  ["a real hook after a quoted hash and a comment", 'notify = ["echo", "#"] # """\n[[hooks.SessionStart]]\n', true, false],
  ["a real hook after an array string", 'notify = ["""\n[other]\n"""]\nhooks.SessionStart = [{}]\n', true, false],
  ["an inline hooks trust table", 'hooks = { state = { "k:session_start:0:0" = { trusted_hash = "sha256:0123" } } }\n', false, false],
  ["a multiline list in an inline hooks table", 'hooks = { SessionStart = [\n  { matcher = "startup" },\n] }\n', true, false],
  ["a commented multiline list in an inline hooks table", 'hooks = { SessionStart = [ # kit\n  { matcher = "startup" },\n] }\n', true, false],
  ["an empty multiline list in an inline hooks table", "hooks = { SessionStart = [\n] }\n", false, false],
  ["an empty commented list in an inline hooks table", "hooks = { SessionStart = [ # none yet\n] }\n", false, false],
  ["a list after an empty multiline list in an inline hooks table", 'hooks = { PreCompact = [\n], SessionStart = [{ matcher = "startup" }] }\n', true, false],
  ["an empty list after an empty multiline list in an inline hooks table", "hooks = { PreCompact = [\n], SessionStart = [] }\n", false, false],
  ["a reopened multiline list in an inline hooks table", 'hooks = { PreCompact = [\n], SessionStart = [\n  { matcher = "startup" },\n] }\n', true, false],
  ["a reopened empty multiline list in an inline hooks table", "hooks = { PreCompact = [\n], SessionStart = [\n] }\n", false, false],
  ["a list after chained empty multiline lists in an inline hooks table", "hooks = { PreCompact = [\n], Stop = [\n], SessionStart = [{}] }\n", true, false],
  ["an empty multiline list in the hooks table", "[hooks]\nSessionStart = [\n]\n", false, false],
  ["a hooks trust table", 'model = "gpt-5"\n\n[hooks.state."/home/user/.codex/hooks.json:session_start:0:0"]\ntrusted_hash = "sha256:0123"\n', false, false],
  ["a dotted hooks trust key", 'hooks.state."k:session_start:0:0".trusted_hash = "sha256:0123"\n', false, false],
  ["no hooks", 'model = "gpt-5"\n\n[features]\ncodex_hooks = true\n\n[profiles.work]\nhooks = "not the hooks table"\n', false, true],
  ["a multiline basic string holding a hooks table", 'notes = """\n[[hooks.SessionStart]]\nescaped \\""" quote\nmatcher = "startup"\n"""\n', false, false],
  ["a multiline literal string holding a hooks table", "notes = '''\n[[hooks.SessionStart]]\n'''\n", false, false],
  ["a hooks list holding a one-line multiline string", '[hooks]\nSessionStart = [{ matcher = "startup", command = """echo""" }]\n', true, false],
  ["a top-level hooks list after a multiline string holding a table header", 'notes = """\n[notes]\n"""\nhooks.SessionStart = [{ matcher = "startup" }]\n', true, false],
];

for (const [name, config, expectNotice, runCli] of CODEX_CONFIG_CASES) {
  if (runCli) {
    describe(`Codex config.toml with ${name}`, () => {
      const scenario = useScenario(`codex-config-${name}`);
      let problems: readonly string[];
      before(async () => {
        problems = frozen(await codexConfigProblems(scenario, config, expectNotice));
      });

      test(`setup exits 0, installs the kit entry, and ${expectNotice ? "prints" : "omits"} the split-hooks notice`, () => {
        assertNoProblems(problems, "Codex warns only when config.toml and hooks.json both hold a non-empty hook event list");
      });
    });
  } else {
    describe(`Codex config.toml with ${name}`, () => {
      test(`setup ${expectNotice ? "detects" : "ignores"} hook declarations for the split-hooks notice`, () => {
        assert.strictEqual(
          configDeclaresHooks(config),
          expectNotice,
          "Codex warns only when config.toml and hooks.json both hold a non-empty hook event list",
        );
      });
    });
  }
}

describe("Claude settings with a non-list SessionStart", () => {
  const scenario = useScenario("misshapen-session-start");
  const settings = join(scenario.claude, "settings.json");
  let refused: RefusedRun;
  before(async () => {
    refused = frozen(await observeRefusedFile(scenario, settings, settingsText({ hooks: { PreCompact: [], SessionStart: {} } })));
  });

  test("setup exits 1 and leaves the whole file untouched", () => {
    assertRefusal(refused, `${HOOK_SKIP}${settings} does not hold an object whose hooks.SessionStart is a list`, "invalid SessionStart");
    assertNoProblems(refused.problems, "a refused merge must leave every hook list unchanged");
  });
});

describe("settings whose PreCompact hooks are not a list", () => {
  const scenario = useScenario("misshapen-pre-compact");
  const settings = join(scenario.claude, "settings.json");
  let refused: RefusedRun;
  before(async () => {
    refused = frozen(await observeRefusedFile(scenario, settings, MISSHAPEN_PRE_COMPACT_TEXT));
  });

  test("settings whose PreCompact hooks are not a list are left untouched, SubagentStart included, and exit 1", () => {
    assertRefusal(
      refused,
      `${HOOK_SKIP}${settings} does not hold an object whose hooks.${PRE_COMPACT_EVENT} is a list`,
      "it cannot place the PreCompact entry",
    );
    assertNoProblems(refused.problems, "a refused merge must leave every hook list unchanged");
  });
});

describe("a dangling settings link", () => {
  const scenario = useScenario("dangling-settings");
  let refused: RefusedRun;
  before(async () => {
    refused = frozen(await observeDanglingSettings(scenario));
  });

  test("a dangling settings link is preserved and exits 1 after the Codex home installs", () => {
    assertRefusal(refused, `${HOOK_SKIP}${join(scenario.claude, "settings.json")}`, "settings.json cannot be written");
    assert.ok(refused.log.includes("ENOENT"), `the refusal must include the error code:\n${refused.log}`);
    assertNoProblems(refused.problems, "the dangling link must survive while the Codex home installs");
  });
});

describe("settings.json, hooks.json and Codex AGENTS.md linked into a synced directory", () => {
  const scenario = useScenario("linked-files");
  let linkedFiles: LinkedFiles;
  before(async () => {
    linkedFiles = frozen(await observeLinkedFiles(scenario));
  });

  test("a symlinked settings.json is merged through its link", () => {
    assertNoProblems(linkedFiles.settings, "the merge must write the link target and keep the link");
  });

  test("a symlinked Codex hooks.json with null hooks receives all kit entries through its link", () => {
    assertNoProblems(linkedFiles.codexHooks, "the merge must treat null hooks as absent and keep the link");
  });

  test("a symlinked Codex AGENTS.md is written through its link", () => {
    assertNoProblems(linkedFiles.codexAgents, "the block must land in the link target and keep the link");
  });
});

describe("a Codex AGENTS.md holding user lines, rerun and then given a stale block", () => {
  const scenario = useScenario("codex-block");
  let edits: CodexBlockEdits;
  before(async () => {
    edits = frozen(await observeCodexBlockEdits(scenario));
  });

  test("the core-rules block is appended after the user's Codex line", () => {
    assertNoProblems(edits.appended, "an unmarked AGENTS.md must keep its lines and gain the block after a blank line");
  });

  test("a rerun leaves a Codex AGENTS.md holding user lines byte-identical", () => {
    assertNoProblems(edits.rerun, "replacing an up-to-date block must reproduce the file");
  });

  test("a stale core-rules block is replaced in place between the user's lines", () => {
    assertNoProblems(edits.replaced, "only the bytes between the kit markers may change");
  });

  test("a block without the Codex note gains it in place between the user's lines", () => {
    assertNoProblems(edits.noteAdded, "an install from before the note must be updated without touching user lines");
  });
});

describe("user-owned settings.json and Codex AGENTS.md with restrictive modes", () => {
  const scenario = useScenario("renamed-writes");
  let problems: readonly string[];
  before(async () => {
    problems = frozen(await observeRenamedWrites(scenario));
  });

  test("settings.json and Codex AGENTS.md are replaced by rename rather than rewritten in place", () => {
    assertNoProblems(problems, "a failed merge write must not be able to truncate the user's file");
  });
});

describe("unmatched core-rules markers in Codex AGENTS.md", () => {
  const scenario = useScenario("unmatched-markers");
  const codexAgents = join(scenario.codex, "AGENTS.md");
  let refused: RefusedRun;
  before(async () => {
    refused = frozen(await observeRefusedFile(scenario, codexAgents, UNMATCHED_MARKER_TEXT));
  });

  test("unmatched core-rules markers leave Codex AGENTS.md untouched and exit 1 after the rest installs", () => {
    assertRefusal(refused, `${BLOCK_SKIP}${codexAgents}`, "it cannot place the block");
    assertNoProblems(refused.problems, "a file with unmatched kit markers must survive while every other item installs");
  });
});

describe("reversed core-rules markers in Codex AGENTS.md", () => {
  const scenario = useScenario("reversed-markers");
  const codexAgents = join(scenario.codex, "AGENTS.md");
  let refused: RefusedRun;
  before(async () => {
    refused = frozen(await observeRefusedFile(scenario, codexAgents, REVERSED_MARKER_TEXT));
  });

  test("reversed core-rules markers leave Codex AGENTS.md untouched and exit 1 after the rest installs", () => {
    assertRefusal(refused, `${BLOCK_SKIP}${codexAgents}`, "it cannot place the block");
    assertNoProblems(refused.problems, "a file with reversed kit markers must survive while every other item installs");
  });
});
});
