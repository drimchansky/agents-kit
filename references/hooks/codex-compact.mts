import { accessSync, constants, createReadStream, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

interface RolloutRecord {
  type: string;
  payload?: {
    type: string;
    role?: string;
    content?: { type: string; text?: string }[];
    num_turns?: number;
    namespace?: string;
    name?: string;
    arguments?: string;
    call_id?: string;
    output?: unknown;
    history_base?: HistoryBase;
    item?: CommandItem;
  };
}

interface CommandItem {
  type?: unknown;
  command?: unknown;
  cwd?: unknown;
  status?: unknown;
  exit_code?: unknown;
  aggregated_output?: unknown;
}

interface HistoryBase {
  thread_id?: unknown;
  end_byte_offset?: unknown;
}

interface TurnState {
  skills: Map<string, string>;
  aliases: Map<string, string>;
  pending: Map<string, SkillRead>;
}

interface RolloutState extends TurnState {
  turns: TurnState[];
  visited: Set<string>;
  isIncomplete: boolean;
}

interface SkillRead {
  readonly path: string;
  readonly resource: string;
}

const CODEX = join(homedir(), ".codex");
const SKILLS = join(CODEX, "skills");
const READ_COMMANDS = new Set(["cat", "bat", "batcat", "less", "more", "head", "tail", "nl", "sed", "awk"]);
const SHELLS = new Set(["bash", "zsh", "sh"]);
const CONNECTORS = new Set(["&&", "||", "|&", "|", ";", "&", "\n"]);

function startsUserTurn({ type, payload }: RolloutRecord): boolean {
  if (type !== "response_item" || payload?.type !== "message" || payload.role !== "user") return false;
  if (!Array.isArray(payload.content)) return false;
  const contextual = /^\s*(?:<(?:(environment_context|agent_message_board_notification|skill|user_shell_command|turn_aborted|subagent_notification|recommended_plugins|goal_context|external_[^>]+)>|(codex_internal_context|hook_prompt)\s)[\s\S]*<\/\1\2>|# AGENTS\.md instructions[\s\S]*<\/INSTRUCTIONS>)\s*$/i;
  return !payload.content.some((block) => block.type === "input_text" && typeof block.text === "string" && contextual.test(block.text));
}

function isInterAgentInstruction(content: { type: string; text?: string }[]): boolean {
  const [block, ...rest] = content;
  if (rest.length || (block?.type !== "input_text" && block?.type !== "output_text") || typeof block.text !== "string") return false;
  try {
    const value: { author?: unknown; recipient?: unknown; content?: unknown; trigger_turn?: unknown } | null = JSON.parse(block.text);
    return typeof value?.author === "string" && typeof value.recipient === "string" && typeof value.content === "string" && typeof value.trigger_turn === "boolean";
  } catch {
    return false;
  }
}

function startsAgentTurn({ type, payload }: RolloutRecord): boolean {
  if (type === "inter_agent_communication") return true;
  if (type !== "response_item") return false;
  if (payload?.type === "agent_message") return true;
  return payload?.type === "message" && payload.role === "assistant" && Array.isArray(payload.content) && isInterAgentInstruction(payload.content);
}

function invoke({ skills }: TurnState, name: string, path: string): void {
  skills.delete(path);
  skills.set(path, name);
}

function collectSkills({ type, payload }: RolloutRecord, state: TurnState): void {
  if (type !== "response_item" || payload?.type !== "message" || payload.role !== "user") return;
  if (!Array.isArray(payload.content)) return;
  for (const block of payload.content) {
    if (block.type !== "input_text" || typeof block.text !== "string") continue;
    const injection = /^<skill>\s*<name>([\w-]+)<\/name>\s*<path>([^<\r\n]+)<\/path>/.exec(block.text);
    if (injection) invoke(state, injection[1], injection[2]);
  }
}

function collectAliases({ type, payload }: RolloutRecord, aliases: Map<string, string>): void {
  if (type !== "response_item" || payload?.type !== "message" || payload.role !== "developer") return;
  if (!Array.isArray(payload.content)) return;
  for (const block of payload.content) {
    if (typeof block.text !== "string") continue;
    for (const [, alias, root] of block.text.matchAll(/^- `(\w+)` = `(skill:\/\/[^`]+)`$/gm)) aliases.set(alias, root);
  }
}

function jsonObject(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function shellSegments(command: string): string[][] {
  const segments: string[][] = [[]];
  for (const word of command.replace(/\\\r?\n/g, "").match(/(?:"[^"]*"|'[^']*'|[<>]&|&>|>\||[^\s"';&|])+|&&|\|\||\|&|[|;&\n]/g) ?? []) {
    if (CONNECTORS.has(word)) segments.push([]);
    else segments.at(-1)?.push(word.replace(/^~(?=\/|$)/, homedir()).replace(/^("?)\$(?:HOME|\{HOME\})(?=[/"]|$)/, (_, quote: string) => quote + homedir()).replace(/"([^"]*)"|'([^']*)'/g, "$1$2"));
  }
  return segments;
}

function shellReads(segments: string[][], workdir: string | undefined): string[] {
  const reads: string[] = [];
  let cwd = workdir;
  for (const [program = "", ...operands] of segments) {
    const command = basename(program);
    const paths = operands
      .filter((operand) => !operand.startsWith("-"))
      .flatMap((operand) => (isAbsolute(operand) ? [resolve(operand)] : cwd ? [resolve(cwd, operand)] : []));
    if (command === "cd") cwd = paths[0];
    else if (READ_COMMANDS.has(command)) reads.push(...paths);
    else if (SHELLS.has(command) && /^-l?c$/.test(operands[0] ?? "")) reads.push(...shellReads(shellSegments(operands[1] ?? ""), cwd));
  }
  return reads;
}

function skillsRead(args: Record<string, unknown>, aliases: Map<string, string>): SkillRead | undefined {
  if (typeof args.package !== "string" || args.cursor != null) return undefined;
  const [, alias = "", suffix = ""] = /^(\w+)(\/.+)$/.exec(args.package) ?? [];
  const root = aliases.get(alias);
  const locator = root === undefined ? args.package : root.replace(/\/+$/, "") + suffix;
  const resource = `${locator}/SKILL.md`;
  if (args.resource != null && args.resource !== resource) return undefined;
  const directory = /^skill:\/\/[^/]+(\/.+)$/.exec(locator)?.[1];
  const path = directory === undefined ? undefined : join(directory, "SKILL.md");
  return path !== undefined && isSkillFile(path) ? { path, resource } : undefined;
}

function readSucceeded(output: unknown, { resource }: SkillRead): boolean {
  if (typeof output !== "string") return false;
  const body = jsonObject(output);
  return typeof body.contents === "string" && (body.resource === resource || body.resource === "SKILL.md");
}

function fileDirectory(url: unknown): string | undefined {
  try {
    return typeof url === "string" ? fileURLToPath(url) : undefined;
  } catch {
    return undefined;
  }
}

function isSkillFile(path: string): boolean {
  return basename(path) === "SKILL.md" && dirname(dirname(path)) === SKILLS && /^[\w-]+$/.test(basename(dirname(path)));
}

function skillLines(path: string): string[] {
  try {
    if (!statSync(path).isFile()) return [];
    return readFileSync(path, "utf8").split(/\r?\n/).filter((line) => line.trim() !== "" && line.trim() !== "---");
  } catch {
    return [];
  }
}

function shownSkills(paths: string[], output: string): string[] {
  const installed = paths.filter(isSkillFile);
  if (!installed.length) return [];
  const positions = new Map<string, number>();
  output.split(/\r?\n/).forEach((line, index) => {
    positions.set(line, index);
    positions.set(line.replace(/^\s*\d+[\t ]/, ""), index);
  });
  const headed = new Set<string>();
  const owners = new Map<string, string | null>();
  for (const path of new Set(paths)) {
    if (basename(path) !== "SKILL.md") continue;
    const lines = skillLines(path);
    if (lines.length && positions.has(lines[0])) headed.add(path);
    for (const line of new Set(lines)) {
      if (positions.has(line)) owners.set(line, owners.has(line) ? null : path);
    }
  }
  const latest = new Map<string, number>();
  for (const [line, path] of owners) {
    if (path !== null) latest.set(path, Math.max(latest.get(path) ?? 0, positions.get(line) ?? 0));
  }
  return [...new Set(installed)]
    .filter((path) => headed.has(path) && latest.has(path))
    .sort((first, second) => (latest.get(first) ?? 0) - (latest.get(second) ?? 0));
}

function commandReads(item: CommandItem | undefined): string[] {
  if (item?.type !== "CommandExecution" || item.status !== "completed" || item.exit_code !== 0) return [];
  const { command: argv, aggregated_output: output } = item;
  if (typeof output !== "string" || !Array.isArray(argv) || !argv.every((word) => typeof word === "string")) return [];
  return shownSkills(shellReads([argv], fileDirectory(item.cwd)), output);
}

function collectToolReads({ type, payload }: RolloutRecord, state: RolloutState): void {
  let reads: string[] = [];
  if (type === "event_msg" && payload?.type === "item_completed") reads = commandReads(payload.item);
  else if (type !== "response_item" || typeof payload?.call_id !== "string") return;
  else if (payload.type === "function_call_output") {
    const read = state.pending.get(payload.call_id);
    state.pending.delete(payload.call_id);
    if (read !== undefined && readSucceeded(payload.output, read)) reads = [read.path];
  } else if (payload.type === "function_call" && payload.namespace === "skills" && payload.name === "read" && typeof payload.arguments === "string") {
    const read = skillsRead(jsonObject(payload.arguments), state.aliases);
    if (read === undefined) state.pending.delete(payload.call_id);
    else state.pending.set(payload.call_id, read);
  }
  for (const path of reads) invoke(state, basename(dirname(path)), path);
}

function isKitSkill(path: string): boolean {
  try {
    return basename(path) === "SKILL.md" && statSync(join(dirname(path), ".agents-kit")).isFile() && statSync(path).isFile();
  } catch {
    return false;
  }
}

function earlierRollout(rolloutId: string): string | undefined {
  for (const directory of ["sessions", "archived_sessions"]) {
    let entries: string[];
    try {
      entries = readdirSync(join(CODEX, directory), { recursive: true, encoding: "utf8" });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const ids = /^rollout-.{19}-([^/]+)\.jsonl$/.exec(basename(entry))?.[1];
      if (ids !== undefined && ids.slice(ids.indexOf("_") + 1) === rolloutId) return join(CODEX, directory, entry);
    }
  }
  return undefined;
}

function holdsPrefix(path: string, end: number): boolean {
  try {
    accessSync(path, constants.R_OK);
    const stats = statSync(path);
    return stats.isFile() && stats.size >= end;
  } catch {
    return false;
  }
}

function copyTurn({ skills, aliases, pending }: TurnState): TurnState {
  return { skills: new Map(skills), aliases: new Map(aliases), pending: new Map(pending) };
}

function snapshot(state: RolloutState): Pick<RolloutState, "skills" | "turns" | "aliases" | "pending"> {
  return { ...copyTurn(state), turns: state.turns.map(copyTurn) };
}

async function readEarlier({ thread_id: id, end_byte_offset: end }: HistoryBase, state: RolloutState): Promise<void> {
  const isValid = typeof id === "string" && !state.visited.has(id) && typeof end === "number" && Number.isSafeInteger(end) && end >= 0;
  const path = isValid ? earlierRollout(id) : undefined;
  if (!isValid || path === undefined || !holdsPrefix(path, end)) {
    state.isIncomplete = true;
    return;
  }
  state.visited.add(id);
  if (end === 0) return;
  const saved = snapshot(state);
  try {
    await readRollout(path, end, state);
  } catch {
    Object.assign(state, saved, { isIncomplete: true });
  }
}

async function readRollout(path: string, end: number | undefined, state: RolloutState): Promise<void> {
  const input = createReadStream(path, end === undefined ? {} : { end: end - 1 });
  let isFirst = true;
  try {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      if (!line.trim()) continue;
      const record: RolloutRecord = JSON.parse(line);
      if (isFirst && record.type === "session_meta" && record.payload?.history_base != null) await readEarlier(record.payload.history_base, state);
      isFirst = false;
      if (record.type === "event_msg" && record.payload?.type === "thread_rolled_back") {
        const [restored] = state.turns.splice(Math.max(0, state.turns.length - (record.payload.num_turns ?? 0)));
        if (restored) Object.assign(state, restored);
      }
      if (startsUserTurn(record) || startsAgentTurn(record)) state.turns.push(copyTurn(state));
      collectSkills(record, state);
      collectAliases(record, state.aliases);
      collectToolReads(record, state);
    }
  } finally {
    input.destroy();
  }
}

function choiceHistories(thread: unknown): string[] {
  if (typeof thread !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(thread)) return [];
  const directory = join(homedir(), ".local", "state", "agents-kit", "fix-findings", thread);
  try {
    const root = lstatSync(directory);
    if (!root.isDirectory() || root.uid !== process.getuid?.() || (root.mode & 0o777) !== 0o700) return [];
    const paths = [];
    for (const name of readdirSync(directory)) {
      if (!/^run-[A-Za-z0-9]{12}$/.test(name)) continue;
      const path = join(directory, name);
      const file = lstatSync(path, { throwIfNoEntry: false });
      if (file?.isFile() && file.uid === root.uid && file.nlink === 1 && (file.mode & 0o777) === 0o600) paths.push(path);
    }
    return paths.sort();
  } catch {
    return [];
  }
}

async function rolloutSkills(path: unknown): Promise<{ files: string[]; isIncomplete: boolean }> {
  const empty = { files: [], isIncomplete: false };
  const state: RolloutState = { skills: new Map(), turns: [], aliases: new Map(), pending: new Map(), visited: new Set(), isIncomplete: false };
  try {
    if (typeof path !== "string" || !statSync(path).isFile()) return empty;
    await readRollout(path, undefined, state);
  } catch {
    return empty;
  }
  const files: string[] = [];
  const named = new Set<string>();
  for (const [file, name] of [...state.skills].reverse()) {
    if (named.has(name) || !isKitSkill(file)) continue;
    named.add(name);
    files.push(file);
  }
  return { files, isIncomplete: state.isIncomplete };
}

async function main(): Promise<void> {
  const { transcript_path, session_id } = jsonObject(readFileSync(0, "utf8"));
  const histories = choiceHistories(session_id);
  const { files, isIncomplete } = await rolloutSkills(transcript_path);
  if (files.length || isIncomplete) process.stdout.write("Compaction dropped the text of the kit skills this session used.\n");
  if (files.length) {
    console.log("Kit skills this session invoked, newest first:");
    console.log(files.join("\n"));
    console.log("Before your next step, read in full each one you are still running, then rebuild your place from the task files.");
  }
  if (files.length > 1) {
    console.log("That includes an outer skill that invoked a newer one.");
    console.log("Read any other in full again before you return to it.");
  }
  if (histories.length) {
    process.stdout.write("If resuming fix-findings, read its Choice history rules even without a task. Verify the exact invocation and authorization before using any candidate.\n");
    process.stdout.write(histories.join("\n") + "\n");
  }
  if (isIncomplete) process.stdout.write("Kit skills used in an earlier rollout this thread continues may be missing; it could not be read.\n");
}

process.stdout.on("error", () => {});
main().catch(() => {});
