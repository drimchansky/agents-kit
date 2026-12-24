#!/usr/bin/env node
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";

process.stdout.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code !== "EPIPE" && err.code !== "ENOTCONN") throw err;
});

type Host = "claude" | "codex";
type JsonObject = Record<string, unknown>;

const DAY_MS = 24 * 60 * 60 * 1000;
const TEXT_LIMIT = 400;
const INPUT_LIMIT = 120;
const FAILURE_LIMIT = 200;
const GAP_MS = 60 * 1000;
const BATCH_BYTES = 400 * 1024;
const CHUNK_BYTES = 64 * 1024;

const CLAUDE_TYPES = new Set([
  "assistant", "user", "system", "mode", "last-prompt", "attachment", "permission-mode",
  "file-history-snapshot", "file-history-delta", "ai-title", "queue-operation",
  "agent-name", "custom-title", "pr-link", "frame-link",
]);
const CODEX_TYPES = new Set([
  "response_item", "event_msg", "turn_context", "session_meta", "world_state",
  "inter_agent_communication_metadata", "compacted", "token_usage_record",
]);
const TELEMETRY_TYPES = new Set([
  "cost-state", "atis-latch", "api-request-shape", "api-request-blob", "api-request", "progress",
  "api-request-route", "session-owner", "call-started", "tools-used", "agent-setting",
  "artifact-autoreact-ledger", "bridge-session", "fork-context-ref", "data-flow-records", "relocated",
  "worktree-state", "continued-in",
]);
const MESSAGE_TYPES = new Set(["assistant", "user", "response_item", "event_msg"]);
const AGENT_MESSAGE = /^(?:Another Claude session sent a message:\s*)?<(agent|cross-session)-message from="([^"]*)"(?: from-name="([^"]*)")?[^>]*>([\s\S]*)<\/\1-message>/;
const AGENT_REPORT_FRAME = /^[ \t]*\[Subagent hand-back\][\s\S]*?The report follows:(?:\s*\[harness: subagent output matched[^\n]*?\](?=[ \t]*$))?/m;
const TASK_NOTICE = /^(?:\[SYSTEM NOTIFICATION[\s\S]*?)?<task-notification>([\s\S]*)<\/task-notification>/;
const TASK_NOTICE_BREAK = /(?<=<\/task-notification>)\s*(?=<task-notification>)/;
const REPORT_SENT_APART = "This agent's report was delivered to you as a message";
const COORDINATOR_FRAME = /^The coordinator sent a message while you were working:|Address this before completing your current task\.$/g;
const FORK_FRAME = /^\s*<fork-boilerplate>[\s\S]*?<\/fork-boilerplate>(?:\s*Your directive:)?/;
const HOST_WRAPPER = /^\s*(?:<(environment_context|agent_message_board_notification|skill|turn_aborted|subagent_notification|recommended_plugins|goal_context|external_[^>]+|local-command-(?:caveat|stdout|stderr)|ide_selection|ide_opened_file|browser_instruction)>[\s\S]*<\/\1>|<(codex_internal_context|hook_prompt|terminal|browser)\s[\s\S]*<\/\2>|<bash-stdout>[\s\S]*<\/bash-std(?:out|err)>|# AGENTS\.md instructions[\s\S]*<\/INSTRUCTIONS>)\s*$/i;
const REMINDER = /<system-reminder(?:\s[^>]*)?>[\s\S]*?<\/system-reminder>/g;
const CODEX_CONTEXT = /^\s*(?:# Context from my IDE setup:|## Referenced chats with Codex:|# Files mentioned by the user:)/;
const CODEX_REQUEST = /^## My request(?: for Codex)?:/gm;
const CODEX_REPLY = /^\s*<send_user_message_question_reply>([\s\S]*)<\/send_user_message_question_reply>\s*$/;
const SUBAGENT_PATH = /^(?:.*\/)?([^/]+)\/subagents\/(?:(?:.*\/)?agent-)?([^/]+)\.jsonl$/;
const MOVABLE_LOG = /^(?:.*\/)?(rollout-[^/]+\.jsonl|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:\.jsonl|\/.+?))(?:\.zst)?$/;
const FAILED_HOOKS = new Set(["hook_non_blocking_error", "hook_error_during_execution"]);
const QUESTION_TOOLS = new Set(["AskUserQuestion", "request_user_input"]);
const CLAUDE_ANSWERS = "Your questions have been answered: ";
const CLAUDE_REJECTION = "The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).";
const CLAUDE_REFUSALS = [
  `The user doesn't want to proceed with this tool use. ${CLAUDE_REJECTION} To tell you how to proceed, the user said:`,
  `Permission for this tool use was denied. ${CLAUDE_REJECTION} The user said:`,
];
const LONG_PATH = /(?<="(?:file_|notebook_)?path":")\/[^"]+|(?<![\w:/.~$}])(?:\/[^\s"'\\:;|&<>()/]+){4,}/g;
const CODEX_FORK_MESSAGE = "You are now a newly spawned child agent";
const CODEX_OUTPUT_HEADER = /^(?:(?:(?:Chunk ID|Wall time|Original token count|Total token count):[^\n]*|(?:Process exited with code|Exit code:) -?\d+[ \t]*)(?:\n|$))+(?:Output:(?:\n|$))?/;
const CODEX_EXIT_CODE = /^(?:Process exited with code|Exit code:) (-?\d+)[ \t]*$/gm;
const CODEX_FAILURE = /^(?:(?:exec_command|apply_patch verification|write_stdin(?: approval)?|collab (?:spawn|tool)|Script) failed\b|(?:exec command|patch) rejected by user\b|This action was rejected\b)/;
const ENCRYPTED_ARGUMENT = /"gAAAA[\w=-]{95,}"/g;
const ENCRYPTED_LABEL = "(encrypted)";
const TEXT_BLOCKS = new Set(["input_text", "output_text", "text", "inputText", "Text"]);

class Exit extends Error {
  code: number;
  constructor(code: number, message: string) { super(message); this.code = code; }
}

interface Period {
  readonly sinceMs: number;
  readonly untilMs: number;
}

interface SessionFile {
  readonly path: string;
  readonly mtimeMs: number;
}

interface SessionFiles {
  readonly active: SessionFile[];
  readonly older: SessionFile[];
  readonly compressed: Set<string>;
  readonly seen: Set<string>;
}

interface Logs {
  readonly dirs: readonly string[];
  readonly listed: ReadonlySet<string>;
  readonly compressed: Set<string>;
}

interface Identity {
  readonly path: string;
  readonly key: string;
  readonly parent: string | null;
}

interface ParsedRecord {
  readonly record: JsonObject;
  readonly line: number;
  readonly timeMs: number | null;
}

interface Entry {
  readonly line: number;
  readonly timeMs: number;
  readonly text: string;
}

interface View {
  readonly file: string;
  readonly bytes: number;
}

interface Batch {
  bytes: number;
  readonly views: string[];
}

interface Transcript extends Identity {
  readonly host: Host;
  readonly project: string | null;
  readonly isChild: boolean;
  readonly scripted: boolean;
  readonly firstMs: number;
  readonly lastMs: number;
  readonly usage: ReadonlyMap<string, number>;
  readonly uncounted: boolean;
  readonly entries: readonly Entry[];
}

interface Conversation {
  readonly id: string;
  readonly host: Host;
  readonly project: string | null;
  readonly scripted: boolean;
  readonly startedAt: string;
  readonly durationMs: number;
  readonly tokens: number | null;
  readonly uncountedPaths: readonly string[];
  readonly members: readonly string[];
  readonly views: readonly View[];
}

interface Index {
  since: string | null;
  until: string | null;
  totals: { conversations: number; scripted: number; uncountedTranscripts: number };
  scanned: number;
  compressedFiles: number;
  unreadablePaths: string[];
  unreadableDirs: string[];
  unrecognizedPaths: string[];
  unidentifiedPaths: string[];
  unknownTypes: Record<string, number>;
  malformedRecords: number;
  undatedRecords: number;
  batches: Batch[];
  conversations: Conversation[];
}

const index = emptyIndex();

function emptyIndex(): Index {
  return {
    since: null, until: null, totals: { conversations: 0, scripted: 0, uncountedTranscripts: 0 },
    scanned: 0, compressedFiles: 0, unreadablePaths: [], unreadableDirs: [], unrecognizedPaths: [],
    unidentifiedPaths: [], unknownTypes: Object.create(null), malformedRecords: 0, undatedRecords: 0, batches: [], conversations: [],
  };
}

function warn(message: string): void {
  console.error(`[session-view] ${message}`);
}

function reasonOf(err: unknown): string {
  const { code, message } = object(err);
  return string(code) || string(message) || String(err);
}

function object(value: unknown): JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {};
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function string(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.map(object).filter((block) => TEXT_BLOCKS.has(string(block.type)))
    .map((block) => string(block.text)).join("\n");
}

function cut(text: string, limit: number): string {
  const head = text.slice(0, limit * 20);
  const characters = Array.from(head.replace(/[\s\p{Cc}]+/gu, " ").trim());
  const isWhole = characters.length <= limit && head.length === text.length;
  return isWhole ? characters.join("") : `${characters.slice(0, limit).join("")}…`;
}

function localMidnight(value: string, dayOffset = 0): number | null {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!parts) return null;
  const [year, month, day] = parts.slice(1).map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return new Date(year, month - 1, day + dayOffset).getTime();
}

function instant(value: string): number | null {
  const parts = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!parts || localMidnight(parts[1]) === null) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function parsePeriod(since: string | undefined, until: string | undefined, nowMs: number): Period {
  const days = /^([1-9]\d{0,4})d$/.exec(since ?? "");
  const sinceMs = days ? nowMs - Number(days[1]) * DAY_MS : localMidnight(since ?? "") ?? instant(since ?? "");
  if (sinceMs === null) throw new Exit(2, `--since must be <N>d, YYYY-MM-DD or an instant with its time zone (got ${JSON.stringify(since ?? null)})`);
  const endMs = until === undefined ? nowMs : localMidnight(until, 1) ?? instant(until);
  if (endMs === null) throw new Exit(2, `--until must be YYYY-MM-DD or an instant with its time zone (got ${JSON.stringify(until)})`);
  const untilMs = Math.min(endMs, nowMs);
  if (sinceMs >= untilMs) throw new Exit(2, "the period is empty or starts in the future");
  return { sinceMs, untilMs };
}

function collectFiles(dir: string, sinceMs: number, files: SessionFiles): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (files.seen.has(dir)) return;
    files.seen.add(dir);
    warn(`unreadable directory ${dir}: ${reasonOf(err)}`);
    if (object(err).code !== "ENOENT") index.unreadableDirs.push(dir);
    return;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, "en"))) {
    const child = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(child, sinceMs, files);
      continue;
    }
    const isCompressed = entry.name.endsWith(".jsonl.zst");
    if (!entry.isFile() || !(isCompressed || entry.name.endsWith(".jsonl")) || files.seen.has(child)) continue;
    files.seen.add(child);
    try {
      const stats = statSync(child, { throwIfNoEntry: false });
      if (!stats && isCompressed) {
        warn(`${child} went away during the run`);
        continue;
      }
      const mtimeMs = stats?.mtimeMs ?? Date.now();
      const isActive = mtimeMs >= sinceMs;
      if (!isCompressed) files[isActive ? "active" : "older"].push({ path: child, mtimeMs });
      else if (isActive) files.compressed.add(entry.name);
    } catch (err) {
      warn(`unreadable file ${child}: ${reasonOf(err)}`);
      index.unreadablePaths.push(child);
    }
  }
}

function findMovedLog(path: string, dirs: readonly string[]): string | null {
  const log = MOVABLE_LOG.exec(path)?.[1];
  if (!log) return null;
  for (const dir of dirs) {
    try {
      const paths = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
      const moved = paths.find((candidate) => MOVABLE_LOG.exec(candidate)?.[1] === log);
      if (moved) return moved;
    } catch (err) {
      warn(`unreadable directory ${dir}: ${reasonOf(err)}`);
    }
  }
  return null;
}

function readLog(path: string, logs: Logs, read: (path: string) => string): { path: string; text: string } | null {
  try {
    return { path, text: read(path) };
  } catch (err) {
    if (object(err).code !== "ENOENT") throw err;
  }
  const moved = findMovedLog(path, logs.dirs);
  warn(`${path} went away during the run${moved ? `, now ${moved}` : ""}`);
  if (moved?.endsWith(".zst")) logs.compressed.add(basename(moved));
  return moved?.endsWith(".jsonl") && !logs.listed.has(moved) ? readLog(moved, logs, read) : null;
}

function parseLines(text: string, tally: Index): ParsedRecord[] {
  const records: ParsedRecord[] = [];
  for (const [position, line] of text.split("\n").entries()) {
    if (!line.trim()) continue;
    try {
      const value: unknown = JSON.parse(line);
      if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error();
      const record = object(value);
      const parsedMs = Date.parse(string(record.timestamp));
      records.push({ record, line: position + 1, timeMs: Number.isFinite(parsedMs) ? parsedMs : null });
    } catch {
      tally.malformedRecords++;
    }
  }
  return records;
}

function sniffHost(records: readonly ParsedRecord[]): Host | null {
  for (const { record } of records) {
    if (record.payload && CODEX_TYPES.has(string(record.type))) return "codex";
    if (CLAUDE_TYPES.has(string(record.type)) && record.payload === undefined) return "claude";
  }
  return null;
}

function firstProject(records: readonly ParsedRecord[], host: Host): string | null {
  for (const { record } of records) {
    if (host === "claude" && typeof record.cwd === "string") return record.cwd;
    if (host === "codex" && record.type === "session_meta") return string(object(record.payload).cwd) || null;
  }
  return null;
}

function isMalformed(record: JsonObject): boolean {
  const type = string(record.type);
  if (type === "response_item" || type === "event_msg") return !string(object(record.payload).type);
  if (type !== "user" && type !== "assistant") return false;
  const { content } = object(record.message);
  return typeof content !== "string" && !Array.isArray(content);
}

function knownRecords(records: readonly ParsedRecord[], host: Host, tally: Index): ParsedRecord[] {
  const known = host === "codex" ? CODEX_TYPES : CLAUDE_TYPES;
  return records.filter(({ record }) => {
    const type = string(record.type);
    if (!known.has(type)) {
      tally.unknownTypes[type || "(none)"] = (tally.unknownTypes[type || "(none)"] ?? 0) + 1;
      return false;
    }
    if (isMalformed(record)) {
      tally.malformedRecords++;
      return false;
    }
    return true;
  });
}

function identify(records: readonly ParsedRecord[], host: Host, path: string) {
  if (host === "codex") {
    const meta = records.find(({ record }) => record.type === "session_meta");
    const payload = object(meta?.record.payload);
    const source = object(payload.source);
    const spawn = object(object(source.subagent).thread_spawn);
    const id = string(payload.id);
    const parentId = string(payload.parent_thread_id) || string(spawn.parent_thread_id);
    const fork = records.findLast(({ record }) => {
      const { type, role, content } = object(record.payload);
      return record.type === "response_item" && type === "message" && role === "developer" && textOf(content).startsWith(CODEX_FORK_MESSAGE);
    });
    return {
      id, parentId, isChild: !!parentId || Object.hasOwn(source, "subagent") || payload.source === "subagent",
      isReviewer: object(source.subagent).other === "guardian",
      scripted: payload.source === "exec", createdMs: meta?.timeMs ?? null, forkLine: fork?.line ?? 0,
    };
  }
  const first = records.find(({ record }) => typeof record.sessionId === "string" || record.isSidechain === true)?.record ?? {};
  const layout = SUBAGENT_PATH.exec(path);
  const sessionId = string(first.sessionId) || layout?.[1] || "";
  const agentId = string(first.agentId) || layout?.[2] || "";
  const isChild = first.isSidechain === true || layout !== null;
  const entrypoints = new Set(records.map(({ record }) => string(record.entrypoint)).filter(Boolean));
  return {
    id: isChild ? (sessionId && agentId ? `${sessionId}/agent/${agentId}` : "") : sessionId,
    parentId: isChild ? sessionId : "", isChild, isReviewer: false,
    scripted: entrypoints.size === 1 && entrypoints.has("sdk-cli"), createdMs: null, forkLine: 0,
  };
}

function usageOf({ record, line }: ParsedRecord, path: string): { response: string; tokens: number } | null {
  if (record.type === "token_usage_record") {
    const payload = object(record.payload);
    return { response: string(payload.response_id) || `${path}:${line}`, tokens: number(object(payload.usage).total_tokens) };
  }
  const message = object(record.message);
  if (record.type !== "assistant" || message.usage === undefined) return null;
  const usage = object(message.usage);
  const tokens = number(usage.input_tokens) + number(usage.cache_creation_input_tokens) +
    number(usage.cache_read_input_tokens) + number(usage.output_tokens);
  return { response: string(message.id) || `${path}:${line}`, tokens };
}

function codexFailure(output: unknown): string | null {
  const envelope = object(output);
  const text = textOf(output);
  const header = CODEX_OUTPUT_HEADER.exec(text)?.[0] ?? "";
  const body = text.slice(header.length);
  const codes = [...header.matchAll(CODEX_EXIT_CODE)].map((match) => Number(match[1]));
  let exitCode = envelope.exit_code ?? envelope.exitCode ?? codes.find((code) => code !== 0) ?? codes[0];
  let shown = typeof envelope.output === "string" ? envelope.output : body;
  if (exitCode === undefined && body.startsWith("{")) {
    const inner = object(parseJson(body));
    exitCode = inner.exit_code ?? inner.exitCode;
    if (exitCode !== undefined) shown = textOf(inner.output);
  }
  if (typeof exitCode === "number") return exitCode === 0 ? null : `exit ${exitCode} ${shown}`;
  return CODEX_FAILURE.test(shown) ? shown : null;
}

function cutInput(input: string): string {
  if (input.length <= INPUT_LIMIT) return cut(input, INPUT_LIMIT);
  return cut(input.replace(LONG_PATH, (path) => path.split("/").length > 4 ? `…/${path.split("/").slice(-2).join("/")}` : path), INPUT_LIMIT);
}

function said(speaker: string, text: string): string {
  return `${speaker}: ${cut(text, speaker === "injected" ? INPUT_LIMIT : TEXT_LIMIT)}`;
}

function label(name: unknown): string {
  return cut(string(name), INPUT_LIMIT);
}

function hostMessage(text: string, origin: unknown): string[] | null {
  const { kind } = object(origin);
  if (kind === "human") return null;
  if (kind === "coordinator") return [said("agent coordinator", text.trim().replace(COORDINATOR_FRAME, ""))];
  const message = AGENT_MESSAGE.exec(text.trim());
  if (message) {
    const [, , id, name, body] = message;
    const frame = AGENT_REPORT_FRAME.exec(body);
    const parts = frame ? [body.slice(0, frame.index), body.slice(frame.index + frame[0].length)] : [body];
    return parts.filter((part) => part.trim()).map((part) => said(`agent ${label(name || id)}`, part));
  }
  if (!TASK_NOTICE.test(text.trim())) return null;
  return text.trim().split(TASK_NOTICE_BREAK).map((part) => {
    const notice = TASK_NOTICE.exec(part)?.[1] ?? part;
    const summary = /<summary>([\s\S]*?)<\/summary>/.exec(notice)?.[1] ?? "";
    const report = /<(result|event)>([\s\S]*)<\/\1>/.exec(notice)?.[2].trim() ?? "";
    return said("task", report && !report.startsWith(REPORT_SENT_APART) ? `${summary}: ${report}` : summary);
  });
}

function claudeEvents(record: JsonObject): string[] {
  const { type, hookName, exitCode, stderr, content } = object(record.attachment);
  if (FAILED_HOOKS.has(string(type))) {
    const code = typeof exitCode === "number" ? `exit ${exitCode} ` : "";
    return [`event: hook ${label(hookName)} failed ${cut(`${code}${string(stderr) || string(content)}`, FAILURE_LIMIT)}`];
  }
  if (record.type !== "system") return [];
  const errors = Array.isArray(record.hookErrors) ? record.hookErrors.map((error) => string(error) || JSON.stringify(error)) : [];
  return [
    ...(record.subtype === "compact_boundary" ? ["event: compacted"] : []),
    ...(errors.length > 0 ? [`event: hook error ${cut(errors.join("; "), FAILURE_LIMIT)}`] : []),
    ...(record.preventedContinuation === true ? [`event: turn stopped by a hook ${cut(string(record.stopReason), TEXT_LIMIT)}`] : []),
  ];
}

function claudeAnswers(result: unknown): string {
  const { answers, annotations } = object(result);
  return Object.entries(object(answers)).map(([question, answer]) => {
    const notes = string(object(object(annotations)[question]).notes);
    return `${[answer].flat().join(", ")}${notes ? ` (${notes})` : ""}`;
  }).join("; ");
}

function codexAnswers(output: unknown): string {
  return Object.values(object(object(parseJson(textOf(output))).answers)).flatMap((answer) => object(answer).answers).map(string).filter(Boolean).join("; ");
}

function splitClaudeText(text: string): { injected: string; words: string } {
  if (HOST_WRAPPER.test(text)) return { injected: text, words: "" };
  const fork = FORK_FRAME.exec(text)?.[0] ?? "";
  const rest = text.slice(fork.length);
  return { injected: [fork, ...(rest.match(REMINDER) ?? [])].join(" "), words: rest.replace(REMINDER, "") };
}

function claudeEntries(record: JsonObject, tools: Map<string, string>): string[] {
  const attachment = object(record.attachment);
  if (record.type === "attachment" && attachment.type === "queued_command") {
    const text = textOf(attachment.prompt);
    const sender = attachment.isMeta === true ? "injected" : "queued";
    const speaker = attachment.commandMode === "task-notification" ? "task" : sender;
    return hostMessage(text, attachment.origin) ?? [said(speaker, text)];
  }
  if (record.type !== "user" && record.type !== "assistant") return claudeEvents(record);
  const isInjected = record.type === "user" && (record.isMeta === true || record.isCompactSummary === true);
  const { content } = object(record.message);
  const blocks = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content.map(object) : [];
  return blocks.flatMap((block: JsonObject) => {
    if (block.type === "text" && string(block.text).trim()) {
      const text = string(block.text);
      if (record.type === "assistant") return [said("assistant", text)];
      const { injected, words } = isInjected ? { injected: text, words: "" } : splitClaudeText(text);
      return hostMessage(text, record.origin) ?? [...(injected.trim() ? [said("injected", injected)] : []), ...(words.trim() ? [said("user", words)] : [])];
    }
    if (block.type === "tool_use") {
      const name = label(block.name);
      tools.set(string(block.id), name);
      return [`tool ${name} ${cutInput(JSON.stringify(block.input ?? {}))}`];
    }
    if (block.type !== "tool_result") return [];
    const tool = tools.get(string(block.tool_use_id)) ?? "tool";
    const text = textOf(block.content);
    if (block.is_error !== true) {
      return QUESTION_TOOLS.has(tool) ? [`user (answered ${tool}): ${cut(claudeAnswers(record.toolUseResult) || text.replace(CLAUDE_ANSWERS, ""), TEXT_LIMIT)}`] : [];
    }
    const refusal = CLAUDE_REFUSALS.find((opening) => text.startsWith(opening));
    if (refusal) return [`user (refused ${tool}): ${cut(text.slice(refusal.length), TEXT_LIMIT)}`];
    return [`failed ${tool}: ${cut(text, FAILURE_LIMIT)}`];
  });
}

function codexEvents(payload: JsonObject, tools: ReadonlyMap<string, string>, reported: Set<string>): string[] {
  const type = string(payload.type);
  const item = object(payload.item);
  if (type === "agent_message" && payload.delivery !== undefined) return [`assistant: ${cut(string(payload.message), TEXT_LIMIT)}`];
  if (type === "item_completed" && item.type === "AgentMessage" && item.delivery !== undefined) return [`assistant: ${cut(textOf(item.content), TEXT_LIMIT)}`];
  if (type === "item_completed" && (item.status === "failed" || item.status === "declined")) {
    const id = string(item.id);
    reported.add(id);
    const outcome = `${item.status} ${tools.get(id) ?? label(item.type)}`;
    if (item.status === "declined") return [`${outcome}: ${cutInput([item.command ?? Object.keys(object(item.changes))].flat().join(" "))}`];
    const reason = string(item.aggregated_output) || string(item.stderr) || string(item.error) || string(object(item.error).message) ||
      textOf(object(item.result).content) || textOf(item.content_items);
    const code = typeof item.exit_code === "number" ? `exit ${item.exit_code} ` : "";
    return [`${outcome}: ${cut(`${code}${reason}`, FAILURE_LIMIT)}`];
  }
  const error = string(object(payload.error).message);
  if (type === "turn_aborted" && payload.reason !== "replaced") return [`event: turn aborted ${cut(`${string(payload.reason)} ${error}`, TEXT_LIMIT)}`];
  if (type === "task_complete" && error) return [`event: turn failed ${cut(error, TEXT_LIMIT)}`];
  return [];
}

function codexReply(text: string): string {
  const replies = parseJson(CODEX_REPLY.exec(text)?.[1] ?? "");
  return Array.isArray(replies) ? replies.map((reply) => string(object(reply).answer)).filter(Boolean).join("; ") : "";
}

function splitCodexText(text: string): { injected: string; answers: string; words: string } {
  if (HOST_WRAPPER.test(text)) return { injected: text, answers: "", words: "" };
  const answers = codexReply(text);
  if (answers) return { injected: "", answers, words: "" };
  const request = CODEX_CONTEXT.test(text) ? [...text.matchAll(CODEX_REQUEST)].at(-1) : undefined;
  return request ? { injected: text.slice(0, request.index), answers, words: text.slice(request.index + request[0].length) } : { injected: "", answers, words: text };
}

function codexEntries(record: JsonObject, tools: Map<string, string>, reported: Set<string>, isReviewer: boolean): string[] {
  if (record.type === "compacted") return ["event: compacted"];
  const payload = object(record.payload);
  const type = string(payload.type);
  if (record.type === "event_msg") return codexEvents(payload, tools, reported);
  if (record.type !== "response_item") return [];
  if (type === "message" || type === "agent_message") {
    if (payload.role === "developer" || payload.role === "system") return [];
    const texts = Array.isArray(payload.content) ? payload.content.map((block) => object(block).type === "encrypted_content" ? ENCRYPTED_LABEL : textOf([block])) : [];
    const isUser = payload.role === "user";
    const parts = texts.map((text) => isUser && !isReviewer ? splitCodexText(text) : { injected: "", answers: "", words: text });
    const words = parts.map((part) => part.words).join("\n");
    const sender = isUser && isReviewer ? "injected" : label(payload.role);
    const speaker = type === "message" ? sender : `agent ${label(payload.author)} to ${label(payload.recipient)}`;
    return [
      ...parts.filter(({ injected }) => injected).map(({ injected }) => said("injected", injected)),
      ...parts.filter(({ answers }) => answers).map(({ answers }) => said("user (answered request_user_input_async)", answers)),
      ...(words.trim() ? [said(speaker, words)] : []),
    ];
  }
  if (type.endsWith("_call_output")) {
    const tool = tools.get(string(payload.call_id)) ?? "tool";
    const answers = QUESTION_TOOLS.has(tool) ? codexAnswers(payload.output) : "";
    if (answers) return [`user (answered ${tool}): ${cut(answers, TEXT_LIMIT)}`];
    const failure = reported.has(string(payload.call_id)) ? null : codexFailure(payload.output);
    return failure === null ? [] : [`failed ${tool}: ${cut(failure, FAILURE_LIMIT)}`];
  }
  if (!type.endsWith("_call")) return [];
  const name = label(payload.name) || label(type.slice(0, -"_call".length));
  tools.set(string(payload.call_id), name);
  const input = string(payload.arguments) || string(payload.input) || JSON.stringify(payload.action ?? {});
  return [`tool ${name} ${cutInput(input.replace(ENCRYPTED_ARGUMENT, JSON.stringify(ENCRYPTED_LABEL)))}`];
}

function firstLine(path: string): string {
  const descriptor = openSync(path, "r");
  try {
    const chunks: Buffer[] = [];
    for (;;) {
      const chunk = Buffer.alloc(CHUNK_BYTES);
      const size = readSync(descriptor, chunk);
      const end = chunk.subarray(0, size).indexOf("\n");
      chunks.push(chunk.subarray(0, end === -1 ? size : end));
      if (size === 0 || end !== -1) return Buffer.concat(chunks).toString();
    }
  } finally {
    closeSync(descriptor);
  }
}

function identityOf({ path }: SessionFile, logs: Logs): Identity | null {
  if (!basename(path).startsWith("rollout-")) {
    const [, session, agent] = SUBAGENT_PATH.exec(path) ?? ["", basename(path, ".jsonl"), ""];
    return { path, key: `claude:${session}${agent ? `/agent/${agent}` : ""}`, parent: agent ? `claude:${session}` : null };
  }
  try {
    const log = readLog(path, logs, firstLine);
    if (log === null) return null;
    const { id, parentId } = identify(parseLines(log.text, emptyIndex()), "codex", log.path);
    return { path: log.path, key: id ? `codex:${id}` : log.path, parent: id && parentId ? `codex:${parentId}` : null };
  } catch (err) {
    warn(`unreadable file ${path}: ${reasonOf(err)}`);
    return null;
  }
}

function relatedFiles(transcripts: readonly Transcript[], older: readonly SessionFile[], logs: Logs): SessionFile[] {
  const candidates = older.flatMap((file) => {
    const identity = identityOf(file, logs);
    return identity ? [{ file: { ...file, path: identity.path }, identity }] : [];
  });
  const identities = new Map([...candidates.map(({ identity }) => identity), ...transcripts].map((entry) => [entry.key, entry]));
  const roots = new Set(transcripts.filter(({ firstMs }) => firstMs < Infinity).map((entry) => conversationRoot(entry, identities)));
  return candidates.filter(({ identity }) => roots.has(conversationRoot(identity, identities))).map(({ file }) => file);
}

function readTranscript(file: SessionFile, period: Period, tally: Index, logs: Logs): Transcript | null {
  let log;
  try {
    log = readLog(file.path, logs, (path) => readFileSync(path, "utf8"));
  } catch (err) {
    const path = string(object(err).path) || file.path;
    warn(`unreadable file ${path}: ${reasonOf(err)}`);
    tally.scanned++;
    tally.unreadablePaths.push(path);
    return null;
  }
  if (log === null) return null;
  tally.scanned++;
  const { path, text } = log;
  const parsed = parseLines(text, tally).filter(({ record }) => !TELEMETRY_TYPES.has(string(record.type)) && record.kind !== "telemetry");
  const host = sniffHost(parsed);
  if (host === null) {
    tally.unrecognizedPaths.push(path);
    return null;
  }
  const records = knownRecords(parsed, host, tally);
  const { id, parentId, isChild, isReviewer, scripted, createdMs, forkLine } = identify(records, host, path);
  if (!id) tally.unidentifiedPaths.push(path);

  const usage = new Map<string, number>();
  const tools = new Map<string, string>();
  const reported = new Set<string>();
  const entries: Entry[] = [];
  let firstMs = Infinity;
  let lastMs = -Infinity;
  let previousMs: number | null = null;
  for (const entry of records) {
    const isMessage = MESSAGE_TYPES.has(string(entry.record.type)) || object(entry.record.attachment).type === "queued_command";
    if (isMessage && entry.timeMs === null) tally.undatedRecords++;
    previousMs = entry.timeMs ?? previousMs;
    const timeMs = previousMs ?? file.mtimeMs;
    const shown = host === "codex" ? codexEntries(entry.record, tools, reported, isReviewer) : claudeEntries(entry.record, tools);
    const inherited = isChild && (entry.line <= forkLine || (createdMs !== null && timeMs < createdMs));
    if (inherited || timeMs < period.sinceMs || timeMs >= period.untilMs) continue;
    const spent = usageOf(entry, path);
    if (spent) usage.set(spent.response, spent.tokens);
    entries.push(...shown.map((line) => ({ line: entry.line, timeMs, text: Buffer.from(line).toString() })));
    if (!isMessage || (host === "codex" && shown.length === 0)) continue;
    firstMs = Math.min(firstMs, timeMs);
    lastMs = Math.max(lastMs, timeMs);
  }
  return {
    path, host, project: firstProject(records, host), key: id ? `${host}:${id}` : path,
    parent: id && parentId ? `${host}:${parentId}` : null, isChild, scripted, firstMs, lastMs, usage,
    uncounted: host === "codex" && firstMs < Infinity && !records.some(({ record }) => record.type === "token_usage_record"),
    entries,
  };
}

function conversationRoot(file: Identity, identities: ReadonlyMap<string, Identity>): string {
  const seen = new Set<string>();
  let key = file.key;
  for (let parent = identities.get(key)?.parent; parent; parent = identities.get(key)?.parent) {
    if (seen.has(key)) return file.key;
    seen.add(key);
    key = parent;
  }
  return key;
}

function groupConversations(transcripts: readonly Transcript[]): Transcript[][] {
  const identities = new Map(transcripts.map((file) => [file.key, file]));
  const groups = new Map<string, Transcript[]>();
  for (const file of transcripts) {
    const key = conversationRoot(file, identities);
    groups.set(key, [...(groups.get(key) ?? []), file]);
  }
  const startOf = (members: readonly Transcript[]) => Math.min(...members.map(({ firstMs }) => firstMs));
  return [...groups.values()].filter((members) => startOf(members) < Infinity)
    .map((members) => members.sort((a, b) =>
      Number(a.isChild) - Number(b.isChild) || a.firstMs - b.firstMs || a.path.localeCompare(b.path, "en")))
    .sort((a, b) => startOf(a) - startOf(b) || a[0].path.localeCompare(b[0].path, "en"));
}

function sumOf(values: Iterable<number>): number {
  return [...values].reduce((sum, value) => sum + value, 0);
}

function localTime(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function minutes(ms: number): string {
  return `${Math.round(ms / GAP_MS)}m`;
}

function renderViews(conversation: Omit<Conversation, "views">, members: readonly Transcript[]): string[] {
  const { id, host, project, scripted, durationMs, tokens } = conversation;
  const title = `${host}, ${scripted ? "scripted" : "typed"}, ${minutes(durationMs)}, ${tokens ?? "unknown"} tokens, ${cut(project ?? "unknown project", TEXT_LIMIT)}`;
  const headingOf = (part: number, parts: number) => `${id}${parts > 1 ? ` part ${part} of ${parts}` : ""}: ${title}\n`;
  const budget = BATCH_BYTES - Buffer.byteLength(headingOf(9999, 9999));
  const bodies: string[][] = [[]];
  let bytes = 0;
  const add = (line: string) => {
    bodies[bodies.length - 1].push(line);
    bytes += Buffer.byteLength(line) + 1;
  };
  for (const [position, file] of members.entries()) {
    if (file.entries.length === 0) continue;
    const alias = `f${position + 1}`;
    const spent = file.uncounted ? "unknown" : sumOf(file.usage.values());
    const legend = `${alias} = ${file.path} (${file.isChild ? "subagent" : "parent"}, from ${localTime(file.entries[0].timeMs)}, ${spent} tokens)`;
    let previousMs = file.entries[0].timeMs;
    let isListed = false;
    for (const { line, timeMs, text } of file.entries) {
      const gap = timeMs - previousMs >= GAP_MS ? `(+${minutes(timeMs - previousMs)}) ` : "";
      const row = `${alias}:${line} ${gap}${text}`;
      previousMs = Math.max(previousMs, timeMs);
      const needed = Buffer.byteLength(row) + 1 + (isListed ? 0 : Buffer.byteLength(legend) + 1);
      if (bytes > 0 && bytes + needed > budget) {
        bodies.push([]);
        bytes = 0;
        isListed = false;
      }
      if (!isListed) add(legend);
      isListed = true;
      add(row);
    }
  }
  return bodies.map((body, position) => headingOf(position + 1, bodies.length) + body.map((line) => `${line}\n`).join(""));
}

function packBatches(views: readonly View[]): Batch[] {
  const batches: Batch[] = [];
  for (const { file, bytes } of views) {
    let batch = batches.find((candidate) => candidate.bytes + bytes <= BATCH_BYTES);
    if (!batch) batches.push(batch = { bytes: 0, views: [] });
    batch.bytes += bytes;
    batch.views.push(file);
  }
  return batches;
}

function writeViews(texts: readonly string[], id: string, out: string | undefined): View[] {
  return texts.map((text, position) => {
    const file = texts.length > 1 ? `${id}-${position + 1}.txt` : `${id}.txt`;
    if (out !== undefined) {
      try {
        writeFileSync(join(out, file), text, { flag: "wx", mode: 0o600 });
      } catch (err) {
        throw new Exit(2, `cannot write ${join(out, file)}: ${reasonOf(err)}`);
      }
    }
    return { file, bytes: Buffer.byteLength(text) };
  });
}

function describeConversation(members: readonly Transcript[], id: string): Omit<Conversation, "views"> {
  const parents = members.filter(({ isChild }) => !isChild);
  const usage = new Map(members.flatMap((file) => [...file.usage]));
  const uncounted = members.filter((file) => file.uncounted).map(({ path }) => path);
  const active = members.filter((file) => file.firstMs < Infinity);
  const firstMs = Math.min(...members.map((file) => file.firstMs));
  return {
    id, host: members[0].host, project: members[0].project,
    scripted: (parents.length > 0 ? parents : members).every((file) => file.scripted),
    startedAt: new Date(firstMs).toISOString(), durationMs: Math.max(...members.map((file) => file.lastMs)) - firstMs,
    tokens: uncounted.length === active.length ? null : sumOf(usage.values()),
    uncountedPaths: uncounted, members: members.map(({ path }) => path),
  };
}

function printIndex(): void {
  const fields = Object.entries(index).map(([name, value]) => {
    if ((name !== "conversations" && name !== "batches") || !Array.isArray(value) || value.length === 0) return `${JSON.stringify(name)}:${JSON.stringify(value)}`;
    return `${JSON.stringify(name)}:[\n${value.map((entry) => JSON.stringify(entry)).join(",\n")}\n]`;
  });
  process.stdout.write(`{\n${fields.join(",\n")}\n}\n`);
}

function readArguments() {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true, options: { since: { type: "string" }, until: { type: "string" }, out: { type: "string" } },
    });
    return { ...values, dirs: positionals };
  } catch (err) {
    throw new Exit(2, err instanceof Error ? err.message : String(err));
  }
}

function requireDirectory(path: string): void {
  let stats;
  try {
    stats = statSync(path);
  } catch (err) {
    throw new Exit(2, `--out cannot be used: ${path}: ${reasonOf(err)}`);
  }
  if (!stats.isDirectory()) throw new Exit(2, `--out is not a directory: ${path}`);
}

function main(): void {
  const { since, until, out, dirs } = readArguments();
  index.unreadableDirs = dirs;
  const period = parsePeriod(since, until, Date.now());
  if (dirs.length === 0) throw new Exit(2, "no session directory given");
  if (out !== undefined) requireDirectory(out);
  index.unreadableDirs = [];
  index.since = new Date(period.sinceMs).toISOString();
  index.until = new Date(period.untilMs).toISOString();
  const files: SessionFiles = { active: [], older: [], compressed: new Set(), seen: new Set() };
  for (const dir of [...dirs, ...dirs]) collectFiles(dir, period.sinceMs, files);
  const logs: Logs = { dirs, listed: files.seen, compressed: files.compressed };
  const transcripts = files.active.map((file) => readTranscript(file, period, index, logs)).filter((file) => file !== null);
  index.compressedFiles = files.compressed.size;
  const olderLogs: Logs = { ...logs, compressed: new Set() };
  const related = relatedFiles(transcripts, files.older, olderLogs).map((file) => readTranscript(file, period, emptyIndex(), olderLogs)).filter((file) => file !== null);
  const groups = groupConversations([...related, ...transcripts]);
  const width = Math.max(3, String(groups.length).length);
  for (const [position, members] of groups.entries()) {
    const conversation = describeConversation(members, `c${String(position + 1).padStart(width, "0")}`);
    index.conversations.push({ ...conversation, views: writeViews(renderViews(conversation, members), conversation.id, out) });
  }
  index.totals = {
    conversations: index.conversations.length, scripted: index.conversations.filter(({ scripted }) => scripted).length,
    uncountedTranscripts: sumOf(index.conversations.map(({ uncountedPaths }) => uncountedPaths.length)),
  };
  index.batches = packBatches(index.conversations.flatMap(({ views }) => views));
}

try {
  main();
} catch (err) {
  if (!(err instanceof Exit)) throw err;
  warn(err.message);
  process.exitCode = err.code;
}
printIndex();
