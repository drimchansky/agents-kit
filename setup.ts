#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_DIR = dirname(fileURLToPath(import.meta.url));
const CLAUDE_HOME = join(homedir(), ".claude");
const CODEX_HOME = join(homedir(), ".codex");
const ANTIGRAVITY_HOME = join(homedir(), ".gemini", "config");
const ANTIGRAVITY_SHARED_ROOT = join(homedir(), ".local", "share", "agents-kit");
const REPO_REFERENCES_TARGET = "../../references";
const HOMES: readonly string[] = [CLAUDE_HOME, CODEX_HOME, ANTIGRAVITY_HOME];
const MARKER = ".agents-kit";
const CORE_RULES_MARKER = ".agents-kit-core-rules";
const RULE_NAME = "agents-kit-core-rules";
const RULE_FILE = `${RULE_NAME}.md`;
const ANTIGRAVITY_RULE_FRONTMATTER =
  "---\ntrigger: always_on\ndescription: \"Always-on core rules for agents-kit.\"\n---\n\n";
const CODEX_BLOCK_NOTE =
  "The rules below are agents-kit's `CORE_RULES.md`. When a file cites `CORE_RULES.md`, use them, and read the file only to edit, review, or compare it. A `<skill>` block whose path is under `~/.codex/skills/` holds that skill's full `SKILL.md`. Follow it without reading the file again, until a compaction removes it. When `spawn_agent` offers `fork_turns`, pass `\"none\"` in every call for an agent that agents-kit installs in `~/.codex/agents/`. The default, `\"all\"`, copies the whole conversation into the agent.\n\n";
const SUBAGENT_HOOK_SCRIPT = `const p=require("path").join(require("os").homedir(),".claude","rules","${RULE_FILE}");process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"SubagentStart",additionalContext:require("fs").readFileSync(p,"utf8")}}))`;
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

function hookName({ event, entry }: KitHook): string {
  return event === "SessionStart" && entry.hooks[0].command === CLAUDE_WATCHDOG.command ? "SessionStart watchdog" : event;
}

const BLOCK_START = "<!-- agents-kit:core-rules:start -->";
const BLOCK_END = "<!-- agents-kit:core-rules:end -->";
const AGENT_MARKER_PREFIX = ".agents-kit-";
const SKILL_NAME = /^[\w-]+$/;
const SKILL_STAGING_PREFIX = ".agents-kit-staging.";
const REFERENCES_STAGING_PREFIX = ".agents-kit-references.staging.";
const SCRIPTS_STAGING_PREFIX = ".agents-kit-scripts.staging.";
const SCRIPTS_DIR = "agents-kit";
const SCRIPTS_SOURCES: readonly string[] = ["scripts", "agents", join("references", "hooks")];
interface AgentSourceSpec {
  readonly dir: string;
  readonly extension: string;
}
const AGENT_SPECS = new Map<string, AgentSourceSpec>([
  [CLAUDE_HOME, { dir: join(REPO_DIR, "agents"), extension: "md" }],
  [CODEX_HOME, { dir: join(REPO_DIR, "agents"), extension: "toml" }],
  [ANTIGRAVITY_HOME, { dir: join(REPO_DIR, "antigravity", "agents"), extension: "md" }],
]);
const SHOWN_PATHS = 5;
const installedContents = new Map<string, ReadonlyMap<string, string>>();
let skippedItems = false;

type JsonObject = { [key: string]: unknown };

const isSymlink = (path: string): boolean =>
  lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
const isDirectory = (path: string): boolean =>
  statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const isRealDirectory = (path: string): boolean =>
  lstatSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const isRealFile = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
const isPresent = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value) && !JSON.isRawJSON(value);

function reportSkipped(message: string): void {
  console.error(message);
  skippedItems = true;
}

const TEMP_ID = /^\d+\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function tempPath(dir: string, prefix: string): string {
  return join(dir, `${prefix}${process.pid}.${randomUUID()}`);
}

function putFile(path: string, data: string | Buffer, mode?: number): void {
  const temp = tempPath(dirname(path), `.${basename(path)}.agents-kit-tmp.`);
  try {
    writeFileSync(temp, data, { flag: "wx", mode: mode === undefined ? 0o666 : mode & 0o777 });
    if (mode !== undefined) chmodSync(temp, mode & 0o7777);
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

const fileContent = (data: Buffer): string => `file ${data.toString("latin1")}`;

function installFile(path: string, data: Buffer): void {
  putFile(path, data);
  installedContents.set(path, new Map([["", fileContent(data)]]));
}

function replaceFile(path: string, text: string): void {
  const target = isSymlink(path) ? realpathSync(path) : path;
  putFile(target, text, statSync(target, { throwIfNoEntry: false })?.mode);
}

function childDirectoryNames(parent: string): string[] {
  return readdirSync(parent)
    .filter((name) => !name.startsWith(".") && isRealDirectory(join(parent, name)))
    .sort();
}

function stagingDirs(parent: string, prefix: string): string[] {
  return readdirSync(parent)
    .filter((name) => name.startsWith(prefix))
    .map((name) => join(parent, name))
    .filter(isRealDirectory);
}

function isMovedKitClone(linkTarget: string): boolean {
  if (!isAbsolute(linkTarget) || basename(linkTarget) !== "skills") return false;
  const parent = dirname(linkTarget);
  return (
    isFile(join(parent, "setup.ts")) &&
    isFile(join(parent, "CORE_RULES.md")) &&
    isDirectory(join(parent, "references"))
  );
}

function sharedRootFor(homeDir: string): string {
  return homeDir === ANTIGRAVITY_HOME ? ANTIGRAVITY_SHARED_ROOT : homeDir;
}

function refuseConflicts(homeDir: string, sharedRoot: string): boolean {
  if (sharedRoot !== homeDir) {
    let sharedReason: string | null = null;
    if (isSymlink(sharedRoot)) {
      sharedReason = "is a symlink";
    } else if (existsSync(sharedRoot) && !isDirectory(sharedRoot)) {
      sharedReason = "exists and is not a directory";
    }
    if (sharedReason !== null) {
      reportSkipped(
        `Skipping ${homeDir}: ${sharedRoot} ${sharedReason} — kit skills resolve ./references and installed references resolve ../../CORE_RULES.md under ${sharedRoot}, so installing would break those reads. Move it aside and rerun.`,
      );
      return true;
    }
  }
  const scripts = join(sharedRoot, SCRIPTS_DIR);
  const scriptsConflict = isPresent(scripts) && !isKitFolder(scripts);
  if (scriptsConflict) {
    reportSkipped(
      `Skipping ${homeDir}: ${scripts} is not kit-managed — kit skills run their scripts from it, so installing would replace your files. Move it aside and rerun.`,
    );
  }
  const conflicts: string[] = [];
  const references = join(sharedRoot, "references");
  const coreRules = join(sharedRoot, "CORE_RULES.md");
  if (isPresent(references) && !isKitFolder(references)) conflicts.push("references/");
  if (isPresent(coreRules) && !isKitFile(coreRules, join(sharedRoot, CORE_RULES_MARKER))) conflicts.push("CORE_RULES.md");
  if (conflicts.length === 0) return scriptsConflict;
  const where = sharedRoot === homeDir ? "" : ` in ${sharedRoot}`;
  const coreRulesScope = sharedRoot === homeDir ? "skills and references" : "installed references";
  reportSkipped(
    `Skipping ${homeDir}: user-owned ${conflicts.join(" and ")} found${where} — kit skills resolve ./references and ${coreRulesScope} resolve ../../CORE_RULES.md under ${sharedRoot}, so installing would break those reads. Move it aside and rerun.`,
  );
  return true;
}

function reclaimLegacyAntigravityPayload(homeDir: string): void {
  sweepStaging(homeDir, REFERENCES_STAGING_PREFIX);
  const legacyReferences = join(homeDir, "references");
  if (isKitFolder(legacyReferences)) dropKitFolder(legacyReferences, REFERENCES_STAGING_PREFIX);
  const legacyCoreRules = join(homeDir, "CORE_RULES.md");
  const legacyCoreRulesMarker = join(homeDir, CORE_RULES_MARKER);
  if (isKitFile(legacyCoreRules, legacyCoreRulesMarker)) {
    rmSync(legacyCoreRules, { force: true });
    rmSync(legacyCoreRulesMarker, { force: true });
  }
}

function reclaimSkillsLink(homeDir: string, skillsDir: string): boolean {
  if (!isSymlink(skillsDir)) return true;
  const linkTarget = readlinkSync(skillsDir);
  const isThisRepo = linkTarget === REPO_DIR || linkTarget.startsWith(REPO_DIR + sep);
  if (isThisRepo || !existsSync(skillsDir) || isMovedKitClone(linkTarget)) {
    unlinkSync(skillsDir);
    return true;
  }
  reportSkipped(
    `Skipping ${homeDir}: ${skillsDir} is a symlink to ${linkTarget} — kit skills keep relative ./references symlinks that resolve only when skills/ is a real directory in ${homeDir}. Move it aside (or make skills/ a real dir) and rerun.`,
  );
  return false;
}

function isKitFolder(path: string): boolean {
  if (!isRealDirectory(path)) return false;
  try {
    return lstatSync(join(path, MARKER)).isFile();
  } catch {
    return false;
  }
}

function isKitSkill(path: string): boolean {
  if (!isKitFolder(path)) return false;
  try {
    const name = readFileSync(join(path, MARKER), "utf8").trim();
    return name === basename(realpathSync.native(path)) || !SKILL_NAME.test(name);
  } catch {
    return false;
  }
}

function isKitFile(path: string, marker: string): boolean {
  return isRealFile(marker) && (isRealFile(path) || !isPresent(path));
}

function removeKitFolder(path: string): void {
  for (const name of readdirSync(path)) {
    if (name !== MARKER) rmSync(join(path, name), { recursive: true, force: true });
  }
  rmSync(join(path, MARKER));
  rmdirSync(path);
}

function dropKitFolder(path: string, prefix: string): void {
  const dropped = tempPath(dirname(path), prefix);
  renameSync(path, dropped);
  removeKitFolder(dropped);
}

function removeEmptyFolder(path: string): void {
  try {
    rmdirSync(path);
  } catch {
    return;
  }
}

function isStagedByRunningSetup(path: string, prefix: string): boolean {
  const pid = Number.parseInt(basename(path).slice(prefix.length), 10);
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function sweepStaging(parent: string, prefix: string): void {
  for (const path of stagingDirs(parent, prefix)) {
    if (isStagedByRunningSetup(path, prefix)) continue;
    if (isKitFolder(path)) removeKitFolder(path);
    else if (TEMP_ID.test(basename(path).slice(prefix.length))) removeEmptyFolder(path);
  }
}

function adoptSpelling(dir: string, name: string): void {
  const installed = readdirSync(dir);
  if (installed.includes(name) || !isPresent(join(dir, name))) return;
  const previous = installed.find((entry) => entry.toLowerCase() === name.toLowerCase());
  if (previous !== undefined) renameSync(join(dir, previous), join(dir, name));
}

function replaceTree(source: string, target: string): void {
  const sourceIsDirectory = isRealDirectory(source);
  const targetIsDirectory = isRealDirectory(target);
  if (sourceIsDirectory && targetIsDirectory) {
    for (const name of readdirSync(source).sort((a, b) => Number(a === MARKER) - Number(b === MARKER))) {
      adoptSpelling(target, name);
      replaceTree(join(source, name), join(target, name));
    }
    rmdirSync(source);
    return;
  }
  if (sourceIsDirectory || targetIsDirectory) rmSync(target, { recursive: true, force: true });
  renameSync(source, target);
}

function removeExtras(dir: string, kept: ReadonlyMap<string, string>, rel = ""): void {
  for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const path = join(rel, entry.name);
    if (!kept.has(path)) rmSync(join(dir, path), { recursive: true, force: true });
    else if (entry.isDirectory()) removeExtras(dir, kept, path);
  }
}

function contentsOf(root: string, rel = "", contents = new Map<string, string>()): Map<string, string> {
  const path = join(root, rel);
  const stats = lstatSync(path, { throwIfNoEntry: false });
  if (stats?.isSymbolicLink()) contents.set(rel, `link ${readlinkSync(path)}`);
  else if (stats?.isDirectory()) {
    contents.set(rel, "folder");
    for (const name of readdirSync(path)) contentsOf(root, join(rel, name), contents);
  } else if (stats !== undefined) contents.set(rel, fileContent(readFileSync(path)));
  return contents;
}

function installFolder(target: string, prefix: string, fill: (staging: string) => void): void {
  const staging = tempPath(dirname(target), prefix);
  mkdirSync(staging);
  writeFileSync(join(staging, MARKER), basename(target), { flag: "wx" });
  fill(staging);
  const contents = contentsOf(staging);
  if (isKitFolder(target)) {
    replaceTree(staging, target);
    removeExtras(target, contents);
  } else {
    renameSync(staging, target);
  }
  installedContents.set(target, contents);
}

function wrongPaths(root: string, expected: ReadonlyMap<string, string>): string[] {
  try {
    const found = contentsOf(root);
    const names = new Set([...expected.keys(), ...found.keys()]);
    return [...names].filter((name) => found.get(name) !== expected.get(name)).map((name) => join(root, name));
  } catch {
    return [root];
  }
}

function checkInstalled(): void {
  const wrong = [...installedContents].flatMap(([root, contents]) => wrongPaths(root, contents)).sort();
  if (wrong.length === 0) return;
  const rest = wrong.length > SHOWN_PATHS ? ` and ${wrong.length - SHOWN_PATHS} more` : "";
  reportSkipped(`Missing or not this kit's: ${wrong.slice(0, SHOWN_PATHS).join(", ")}${rest}. Run node setup.ts again to repair them.`);
}

function installScripts(sharedRoot: string): void {
  installFolder(join(sharedRoot, SCRIPTS_DIR), SCRIPTS_STAGING_PREFIX, (staging) => {
    for (const source of SCRIPTS_SOURCES) {
      cpSync(join(REPO_DIR, source), join(staging, source), { recursive: true, dereference: true });
    }
  });
  console.log(`  ${SCRIPTS_DIR}`);
}

function installSkills(skillsDir: string, referencesRoot?: string): void {
  const physicalSkillsDir = realpathSync.native(skillsDir);
  const names = childDirectoryNames(join(REPO_DIR, "skills"));
  for (const name of childDirectoryNames(skillsDir)) {
    const path = join(skillsDir, name);
    if (!names.includes(name) && isKitSkill(path)) dropKitFolder(path, SKILL_STAGING_PREFIX);
  }
  for (const name of names) {
    const target = join(skillsDir, name);
    if (isPresent(target) && !isKitSkill(target)) {
      console.log(`  skipped (not kit-managed): ${name}`);
      continue;
    }
    installFolder(target, SKILL_STAGING_PREFIX, (staging) => {
      cpSync(join(REPO_DIR, "skills", name), staging, { recursive: true, verbatimSymlinks: true });
      const refLink = join(staging, "references");
      if (referencesRoot !== undefined && isSymlink(refLink) && readlinkSync(refLink) === REPO_REFERENCES_TARGET) {
        unlinkSync(refLink);
        symlinkSync(relative(join(physicalSkillsDir, name), referencesRoot), refLink);
      }
    });
    console.log(`  ${name}`);
  }
}

function installReferences(sharedRoot: string): void {
  installFolder(join(sharedRoot, "references"), REFERENCES_STAGING_PREFIX, (staging) => {
    cpSync(join(REPO_DIR, "references"), staging, { recursive: true, dereference: true });
  });
  console.log("  references");
}

function installCoreRules(homeDir: string): void {
  installFile(join(homeDir, CORE_RULES_MARKER), Buffer.alloc(0));
  installFile(join(homeDir, "CORE_RULES.md"), readFileSync(join(REPO_DIR, "CORE_RULES.md")));
  console.log("  CORE_RULES.md");
}

function installRuleFile(homeDir: string, frontmatter = ""): void {
  const rulesDir = join(homeDir, "rules");
  const target = join(rulesDir, RULE_FILE);
  const marker = join(rulesDir, CORE_RULES_MARKER);
  try {
    mkdirSync(rulesDir, { recursive: true });
    if (isPresent(target) && !isKitFile(target, marker)) {
      console.log(`  skipped (not kit-managed): rules/${RULE_FILE}`);
      reportSkipped(`Skipping the rule file: ${target} is not kit-managed. Move it aside and rerun.`);
      return;
    }
    installFile(marker, Buffer.alloc(0));
    installFile(target, Buffer.concat([Buffer.from(frontmatter, "utf8"), readFileSync(join(REPO_DIR, "CORE_RULES.md"))]));
  } catch (error) {
    reportSkipped(`Skipping the rule file: ${target} could not be installed (${String(error)}). Fix the path and rerun.`);
    return;
  }
  console.log(`  rules/${RULE_FILE}`);
}

function isKitHook(hook: unknown, command: string): boolean {
  return isJsonObject(hook) && (hook.command === command ||
    (command.startsWith(WATCHDOG_ENV) && hook.command === command.slice(WATCHDOG_ENV.length)));
}

function isKitHookEntry(entry: unknown, command: string): entry is JsonObject & { hooks: unknown[] } {
  return isJsonObject(entry) && Array.isArray(entry.hooks) && entry.hooks.some((hook) => isKitHook(hook, command));
}

function withKitEntry(entries: readonly unknown[], { entry }: KitHook): unknown[] {
  const command = entry.hooks[0].command;
  const kitIndex = entries.findIndex((candidate) => isKitHookEntry(candidate, command));
  const userEntries = entries.flatMap((candidate) => {
    if (!isKitHookEntry(candidate, command)) return [candidate];
    const hooks = candidate.hooks.filter((hook) => !isKitHook(hook, command));
    return hooks.length === 0 ? [] : [{ ...candidate, hooks }];
  });
  return userEntries.toSpliced(kitIndex === -1 ? userEntries.length : kitIndex, 0, entry);
}

const isNamedString = (value: unknown): value is string => typeof value === "string" && value !== "";

const SHOWN_ASSIGNMENT = /^[A-Za-z_]\w*(?:\[\w*\])?\+?=[\w.\/:@%+,=-]*$/;
const SHOWN_PROGRAM = /^[\w.\/~@%+-]+$/;

function shownCommand(command: string): string {
  const words = command.split(/[ \t\n]+/).filter((word) => word !== "");
  const index = words.findIndex((word) => !SHOWN_ASSIGNMENT.test(word));
  if (index === -1 || !SHOWN_PROGRAM.test(words[index])) return "…";
  return words.length > 1 ? `${words[index]} …` : words[index];
}

function userHookName(event: string, previous: string, { hook, matcher, position }: UserHook): string | null {
  if (!isJsonObject(hook)) return null;
  let handler: string;
  if (typeof hook.command === "string") handler = `command ${JSON.stringify(shownCommand(hook.command))}`;
  else if (hook.type === "mcp_tool" && isNamedString(hook.server) && isNamedString(hook.tool)) {
    handler = `MCP tool ${JSON.stringify(`${hook.server}/${hook.tool}`)}`;
  } else return null;
  const details = typeof matcher === "string" ? [`matcher ${JSON.stringify(matcher)}`, handler] : [handler];
  return `${event} hook from ${previous} to ${position} (${details.join(", ")})`;
}

interface UserHook {
  readonly hook: unknown;
  readonly matcher: unknown;
  readonly position: string;
}

function userHookPositions(hooks: JsonObject, { event, entry }: KitHook): UserHook[] {
  const groups = hooks[event];
  if (!Array.isArray(groups)) return [];
  return groups.flatMap((group, groupIndex) =>
    isJsonObject(group) && Array.isArray(group.hooks)
      ? group.hooks.flatMap((hook, hookIndex) =>
          isKitHook(hook, entry.hooks[0].command) ? [] : [{ hook, matcher: group.matcher, position: `${groupIndex}:${hookIndex}` }],
        )
      : [],
  );
}

function movedUserHooks(before: JsonObject, after: JsonObject, entries: readonly KitHook[]): string[] {
  return entries.flatMap((kitHook) => {
    const merged = userHookPositions(after, kitHook);
    return userHookPositions(before, kitHook).flatMap(({ position }, index) => {
      const name = merged[index].position === position ? null : userHookName(kitHook.event, position, merged[index]);
      return name === null ? [] : [name];
    });
  });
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

function preserveNumber(_key: string, value: unknown, context: { source: string }): unknown {
  return typeof value === "number" ? JSON.rawJSON(context.source) : value;
}

interface HookMerge {
  readonly before: JsonObject;
  readonly after: JsonObject;
}

type HookMergeResult =
  | ({ readonly ok: true; readonly next: string } & HookMerge)
  | { readonly ok: false; readonly reason: string };

export function mergeHookJson(current: string, host: keyof typeof KIT_HOOKS): HookMergeResult {
  const { entries } = KIT_HOOKS[host];
  const refuse = (reason: string): HookMergeResult => ({ ok: false, reason });
  let hookFile: unknown;
  try {
    hookFile = JSON.parse(current, host === "codex" ? preserveNumber : undefined);
  } catch (error) {
    return refuse(`is not valid JSON (${String(error)})`);
  }
  const lossy = lossyNumber(current);
  if (lossy !== undefined) return refuse(`holds the number ${lossy}, which JavaScript reads as ${Number(lossy)}`);
  const repeated = repeatedKey(current);
  if (repeated !== undefined) return refuse(`repeats the key ${JSON.stringify(repeated)}`);
  const hooks = isJsonObject(hookFile) ? (hookFile.hooks ?? {}) : undefined;
  if (!isJsonObject(hookFile) || !isJsonObject(hooks)) {
    return refuse(`does not hold an object whose hooks.${entries[0].event} is a list`);
  }
  const merged = { ...hooks };
  for (const kitHook of entries) {
    const list = merged[kitHook.event] ?? [];
    if (!Array.isArray(list)) return refuse(`does not hold an object whose hooks.${kitHook.event} is a list`);
    merged[kitHook.event] = withKitEntry(list, kitHook);
  }
  return { ok: true, next: `${JSON.stringify({ ...hookFile, hooks: merged }, null, 2)}\n`, before: hooks, after: merged };
}

function installHookFile(homeDir: string, host: keyof typeof KIT_HOOKS): HookMerge | null {
  const { file, entries } = KIT_HOOKS[host];
  const hookPath = join(homeDir, file);
  let current: string;
  try {
    current = existsSync(hookPath) ? readFileSync(hookPath, "utf8") : "{}";
  } catch (error) {
    reportSkipped(`Skipping the kit hooks: ${hookPath} could not be read (${String(error)}). Fix the file and rerun.`);
    return null;
  }
  const result = mergeHookJson(current, host);
  if (!result.ok) {
    reportSkipped(
      `Skipping the kit hooks: ${hookPath} ${result.reason} — setup.ts rewrites the whole file from parsed JSON, so merging into it could drop your settings. Fix the file and rerun.`,
    );
    return null;
  }
  try {
    if (result.next !== current) replaceFile(hookPath, result.next);
  } catch (error) {
    reportSkipped(`Skipping the kit hooks: ${hookPath} could not be written (${String(error)}). Fix the file and rerun.`);
    return null;
  }
  for (const kitHook of entries) console.log(`  ${file} ${hookName(kitHook)} hook`);
  return result;
}

function printCodexHookNotices(homeDir: string, { before, after }: HookMerge): void {
  const moved = movedUserHooks(before, after, KIT_HOOKS.codex.entries);
  const retrust = moved.length === 0
    ? ""
    : ` Setup moved ${moved.join(", ")}. Codex keys enable settings by position, so each now applies to whichever hook sits in that slot. In /hooks, check that the kit hooks and each moved hook are enabled only as intended before renewing trust.`;
  console.log(`  Trust the kit SessionStart, UserPromptSubmit and SessionEnd hooks in Codex /hooks.${retrust} Codex skips untrusted hooks.`);
  if (declaresHooks(join(homeDir, "config.toml"))) {
    console.log("  config.toml also declares hooks, so Codex warns at startup. Keep hooks in one file.");
  }
}

const CODEX_HOOK_EVENT = `["']?(?:PreToolUse|PermissionRequest|PostToolUse|PreCompact|PostCompact|SessionStart|SessionEnd|UserPromptSubmit|SubagentStart|SubagentStop|Stop|Interrupt|PreModelRequest|PostModelRequest)["']?`;
const CODEX_HOOKS_KEY = `["']?hooks["']?`;
const CODEX_HOOK_EVENT_TABLE = new RegExp(`^\\[\\[\\s*${CODEX_HOOKS_KEY}\\s*\\.\\s*${CODEX_HOOK_EVENT}\\s*\\]\\]`);
const CODEX_HOOKS_TABLE = new RegExp(`^\\[\\s*${CODEX_HOOKS_KEY}\\s*\\]\\s*$`);
const CODEX_INLINE_HOOK_EVENT = `^${CODEX_HOOKS_KEY}\\s*=\\s*\\{(?:.*[{,])?\\s*${CODEX_HOOK_EVENT}\\s*=\\s*\\[\\s*`;
const CODEX_INLINE_HOOK_EVENT_LIST = new RegExp(`${CODEX_INLINE_HOOK_EVENT}[^\\s\\]]`);
const CODEX_INLINE_OPEN_HOOK_EVENT_LIST = new RegExp(`${CODEX_INLINE_HOOK_EVENT}$`);
const CODEX_INLINE_NEXT_HOOK_EVENT = `^\\](?:.*[{,])?\\s*${CODEX_HOOK_EVENT}\\s*=\\s*\\[\\s*`;
const CODEX_INLINE_NEXT_HOOK_EVENT_LIST = new RegExp(`${CODEX_INLINE_NEXT_HOOK_EVENT}[^\\s\\]]`);
const CODEX_INLINE_NEXT_OPEN_HOOK_EVENT_LIST = new RegExp(`${CODEX_INLINE_NEXT_HOOK_EVENT}$`);
const CODEX_HOOK_EVENT_LIST = {
  root: new RegExp(`^${CODEX_HOOKS_KEY}\\s*\\.\\s*${CODEX_HOOK_EVENT}\\s*=\\s*\\[\\s*(\\S?)`),
  hooks: new RegExp(`^${CODEX_HOOK_EVENT}\\s*=\\s*\\[\\s*(\\S?)`),
} as const;

const TOML_STRING_OR_COMMENT = /#[^\n]*|"""(?:\\[\s\S]|[^"\\]|"(?!""))*"{3,5}|'''[\s\S]*?'{3,5}|"(?:\\.|[^"\\\n])*"|'[^'\n]*'/g;

function hookConfigLines(text: string): string[] {
  const declarations = text.replace(TOML_STRING_OR_COMMENT, (token) => {
    if (token.startsWith("#")) return "";
    return /^["']\w+["']$/.test(token) ? token : '""';
  });
  return declarations.split("\n").map((line) => line.trim());
}

export function configDeclaresHooks(text: string): boolean {
  let table: keyof typeof CODEX_HOOK_EVENT_LIST | "other" = "root";
  let openList: "inline" | "plain" | undefined;
  for (const line of hookConfigLines(text)) {
    if (line === "") continue;
    if (openList !== undefined) {
      if (!line.startsWith("]")) return true;
      if (openList === "inline" && CODEX_INLINE_NEXT_HOOK_EVENT_LIST.test(line)) return true;
      openList = openList === "inline" && CODEX_INLINE_NEXT_OPEN_HOOK_EVENT_LIST.test(line) ? "inline" : undefined;
      continue;
    }
    if (line.startsWith("[")) {
      if (CODEX_HOOK_EVENT_TABLE.test(line)) return true;
      table = CODEX_HOOKS_TABLE.test(line) ? "hooks" : "other";
      continue;
    }
    if (table === "other") continue;
    if (table === "root" && CODEX_INLINE_HOOK_EVENT_LIST.test(line)) return true;
    if (table === "root" && CODEX_INLINE_OPEN_HOOK_EVENT_LIST.test(line)) {
      openList = "inline";
      continue;
    }
    const afterBracket = CODEX_HOOK_EVENT_LIST[table].exec(line)?.[1];
    if (afterBracket === undefined || afterBracket === "]") continue;
    if (afterBracket !== "") return true;
    openList = "plain";
  }
  return false;
}

function declaresHooks(configPath: string): boolean {
  let text: string;
  try {
    text = readFileSync(configPath, "utf8");
  } catch {
    return false;
  }
  return configDeclaresHooks(text);
}

function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

function withCodexBlock(current: string, block: string): string | null {
  const starts = occurrences(current, BLOCK_START);
  const ends = occurrences(current, BLOCK_END);
  if (starts === 0 && ends === 0) {
    if (current === "") return `${block}\n`;
    return `${current}${current.endsWith("\n") ? "\n" : "\n\n"}${block}\n`;
  }
  const start = current.indexOf(BLOCK_START);
  const end = current.indexOf(BLOCK_END);
  if (starts !== 1 || ends !== 1 || end < start) return null;
  return `${current.slice(0, start)}${block}${current.slice(end + BLOCK_END.length)}`;
}

function installCodexBlock(homeDir: string): void {
  const agentsPath = join(homeDir, "AGENTS.md");
  let current: string;
  try {
    current = existsSync(agentsPath) ? readFileSync(agentsPath, "utf8") : "";
  } catch (error) {
    reportSkipped(`Skipping the core-rules block: ${agentsPath} could not be read (${String(error)}). Fix the file and rerun.`);
    return;
  }
  const block = `${BLOCK_START}\n${CODEX_BLOCK_NOTE}${readFileSync(join(REPO_DIR, "CORE_RULES.md"), "utf8")}${BLOCK_END}`;
  const next = withCodexBlock(current, block);
  if (next === null) {
    reportSkipped(
      `Skipping the core-rules block: ${agentsPath} does not hold exactly one ${BLOCK_START} marker followed by one ${BLOCK_END} marker — replacing between unmatched markers could overwrite your lines. Repair or remove the markers and rerun.`,
    );
    return;
  }
  try {
    if (next !== current) replaceFile(agentsPath, next);
  } catch (error) {
    reportSkipped(`Skipping the core-rules block: ${agentsPath} could not be written (${String(error)}). Fix the file and rerun.`);
    return;
  }
  console.log("  AGENTS.md core-rules block");
}

function installAgents(homeDir: string): void {
  const spec = AGENT_SPECS.get(homeDir);
  if (spec === undefined) return;
  const agentsDir = join(homeDir, "agents");
  mkdirSync(agentsDir, { recursive: true });
  const sourceNames = readdirSync(spec.dir)
    .filter((name) => !name.startsWith(".") && name.endsWith(`.${spec.extension}`) && isFile(join(spec.dir, name)))
    .sort();
  for (const markerName of readdirSync(agentsDir).filter((name) => name.startsWith(AGENT_MARKER_PREFIX))) {
    const definition = `${markerName.slice(AGENT_MARKER_PREFIX.length)}.${spec.extension}`;
    if (sourceNames.includes(definition) || !isKitFile(join(agentsDir, definition), join(agentsDir, markerName))) continue;
    rmSync(join(agentsDir, definition), { force: true });
    rmSync(join(agentsDir, markerName), { force: true });
  }
  for (const sourceName of sourceNames) {
    const name = basename(sourceName, `.${spec.extension}`);
    const target = join(agentsDir, sourceName);
    const marker = join(agentsDir, `${AGENT_MARKER_PREFIX}${name}`);
    if (isPresent(target) && !isKitFile(target, marker)) {
      console.log(`  skipped (not kit-managed): agents/${name}`);
      continue;
    }
    installFile(marker, Buffer.alloc(0));
    installFile(target, readFileSync(join(spec.dir, sourceName)));
    console.log(`  agents/${name}`);
  }
}

function installHome(homeDir: string): void {
  const sharedRoot = sharedRootFor(homeDir);
  if (refuseConflicts(homeDir, sharedRoot)) return;
  const skillsDir = join(homeDir, "skills");
  if (!reclaimSkillsLink(homeDir, skillsDir)) return;
  mkdirSync(skillsDir, { recursive: true });
  if (sharedRoot !== homeDir) mkdirSync(sharedRoot, { recursive: true });

  console.log(`Installing into ${homeDir}:`);

  sweepStaging(sharedRoot, SCRIPTS_STAGING_PREFIX);
  sweepStaging(sharedRoot, REFERENCES_STAGING_PREFIX);
  sweepStaging(skillsDir, SKILL_STAGING_PREFIX);
  installScripts(sharedRoot);
  installSkills(skillsDir, homeDir === ANTIGRAVITY_HOME ? join(realpathSync.native(sharedRoot), "references") : undefined);
  installReferences(sharedRoot);
  installCoreRules(sharedRoot);
  if (homeDir === ANTIGRAVITY_HOME) reclaimLegacyAntigravityPayload(homeDir);
  installAgents(homeDir);
  if (homeDir === CLAUDE_HOME) {
    installRuleFile(homeDir);
    installHookFile(homeDir, "claude");
  }
  if (homeDir === CODEX_HOME) {
    installCodexBlock(homeDir);
    const codexHooks = installHookFile(homeDir, "codex");
    if (codexHooks) printCodexHookNotices(homeDir, codexHooks);
  }
  if (homeDir === ANTIGRAVITY_HOME) installRuleFile(homeDir, ANTIGRAVITY_RULE_FRONTMATTER);
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectRun() && process.argv.length > 2) {
  console.error("usage: node setup.ts");
  process.exitCode = 2;
} else if (isDirectRun()) {
  for (const homeDir of HOMES) {
    try {
      installHome(homeDir);
    } catch (error) {
      reportSkipped(`Stopped installing into ${homeDir}: ${String(error)}. Fix the path and rerun.`);
    }
  }
  checkInstalled();
  if (skippedItems) {
    console.error("Done, but skipped homes or files were left uninstalled (see above).");
    process.exitCode = 1;
  } else {
    console.log("Done.");
  }
}
