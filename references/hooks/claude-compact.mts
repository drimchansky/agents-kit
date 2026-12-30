import { createReadStream, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { coordinatorPage, coordinatorReminder, shellReads, shellSegments, shownKitFiles } from "./kit-reads.mts";

interface ContentBlock {
  type: string;
  text?: string;
  id?: unknown;
  name?: unknown;
  input?: { file_path?: unknown; command?: unknown };
  tool_use_id?: unknown;
  is_error?: unknown;
  content?: unknown;
}

interface TranscriptRecord {
  type: string;
  subtype?: unknown;
  uuid?: unknown;
  parentUuid?: unknown;
  logicalParentUuid?: unknown;
  compactMetadata?: { preservedSegment?: { tailUuid?: unknown } };
  isMeta?: boolean;
  isCompactSummary?: boolean;
  cwd?: unknown;
  message?: { content?: string | ContentBlock[] };
  attachment?: { type: string; skills?: { name: string; path?: unknown }[] };
}

interface Sighting {
  name: string;
  source: "use" | "reattached" | "other";
}

const claudeHome = join(homedir(), ".claude");
const skillsRoot = join(claudeHome, "skills");
const page = coordinatorPage(claudeHome);

function sightingsOf({ type, isMeta, message, attachment }: TranscriptRecord): Sighting[] {
  if (type === "attachment" && attachment?.type === "invoked_skills" && Array.isArray(attachment.skills)) {
    return attachment.skills.map(({ name, path }) => ({ name, source: typeof path === "string" && !path.startsWith("userSettings:") ? "other" : "reattached" }));
  }
  const content = message?.content;
  if (type !== "user" || isMeta !== true || !Array.isArray(content)) return [];
  return content.flatMap((block) => {
    const directory = block.type === "text" && typeof block.text === "string" ? /^Base directory for this skill: ([^\n]+)/.exec(block.text)?.[1] : undefined;
    return directory !== undefined && directory === join(skillsRoot, basename(directory)) ? [{ name: basename(directory), source: "use" }] : [];
  });
}

function pathsOpened({ name, input }: ContentBlock, cwd: unknown): string[] {
  if (name === "Read" && typeof input?.file_path === "string") return [resolve(input.file_path)];
  if (name !== "Bash" || typeof input?.command !== "string") return [];
  return shellReads(shellSegments(input.command), typeof cwd === "string" ? cwd : undefined) ?? [];
}

function filesOpened({ type, cwd, message }: TranscriptRecord, calls: Map<unknown, string[]>): Sighting[] {
  if (!Array.isArray(message?.content)) return [];
  return message.content.flatMap((block) => {
    if (type === "assistant" && block.type === "tool_use") calls.set(block.id, pathsOpened(block, cwd));
    if (type !== "user" || block.type !== "tool_result" || block.is_error === true || typeof block.content !== "string") return [];
    return shownKitFiles(calls.get(block.tool_use_id) ?? [], block.content, claudeHome).map((path) => ({ name: path === page ? page : basename(dirname(path)), source: "use" }));
  });
}

function startsPrompt({ type, isMeta, isCompactSummary, message }: TranscriptRecord): boolean {
  if (type !== "user" || isMeta === true || isCompactSummary === true) return false;
  return !Array.isArray(message?.content) || !message.content.some((block) => block.type === "tool_result");
}

function boundaryParent({ type, subtype, logicalParentUuid, compactMetadata }: TranscriptRecord, parents: Map<string, string | undefined>, previous: string | undefined): string | undefined {
  if (type !== "system" || subtype !== "compact_boundary") return undefined;
  const links = [logicalParentUuid, compactMetadata?.preservedSegment?.tailUuid];
  return links.find((link): link is string => typeof link === "string" && parents.has(link)) ?? previous;
}

function liveBranch(parents: Map<string, string | undefined>, prompts: Set<string>, leaf: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const [uuid, parent] of parents) {
    if (parent !== undefined) children.set(parent, [...(children.get(parent) ?? []), uuid]);
  }
  const live = new Set<string>();
  for (let uuid: string | undefined = leaf; uuid !== undefined && !live.has(uuid); uuid = parents.get(uuid)) live.add(uuid);
  const pending = [...live];
  for (let uuid = pending.pop(); uuid !== undefined; uuid = pending.pop()) {
    for (const child of children.get(uuid) ?? []) {
      if (live.has(child) || prompts.has(child)) continue;
      live.add(child);
      pending.push(child);
    }
  }
  return live;
}

function installedKitSkill(name: string): string[] {
  if (typeof name !== "string" || !/^[\w-]+$/.test(name)) return [];
  const directory = join(skillsRoot, name);
  const path = join(directory, "SKILL.md");
  try {
    if (!statSync(join(directory, ".agents-kit")).isFile() || !statSync(path).isFile()) return [];
    return [path];
  } catch {
    return [];
  }
}

async function main(): Promise<void> {
  const hookInput = JSON.parse(readFileSync(0, "utf8"));
  if (typeof hookInput?.agent_id === "string") return;
  const path: unknown = hookInput?.transcript_path;
  if (typeof path !== "string" || !statSync(path).isFile()) return;
  const parents = new Map<string, string | undefined>();
  const prompts = new Set<string>();
  const calls = new Map<unknown, string[]>();
  const sightings: { uuid: string | undefined; found: Sighting[] }[] = [];
  let leaf: string | undefined;
  const input = createReadStream(path);
  try {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      if (!line.trim()) continue;
      const record: TranscriptRecord = JSON.parse(line);
      const uuid = typeof record.uuid === "string" && (record.parentUuid === null || typeof record.parentUuid === "string") ? record.uuid : undefined;
      if (uuid !== undefined) {
        parents.set(uuid, typeof record.parentUuid === "string" ? record.parentUuid : boundaryParent(record, parents, leaf));
        if (startsPrompt(record)) prompts.add(uuid);
        leaf = uuid;
      }
      const found = [...sightingsOf(record), ...filesOpened(record, calls)];
      if (found.length) sightings.push({ uuid, found });
    }
  } finally {
    input.destroy();
  }
  const live = leaf === undefined ? undefined : liveBranch(parents, prompts, leaf);
  const names = new Set<string>();
  const reattached = new Set<string>();
  for (const { uuid, found } of sightings) {
    if (live && uuid !== undefined && !live.has(uuid)) continue;
    for (const { name, source } of found) {
      if (source === "reattached") {
        reattached.add(name);
        continue;
      }
      names.delete(name);
      if (source === "use") names.add(name);
      else reattached.delete(name);
    }
  }
  const skills = [...new Set([...[...names].reverse(), ...reattached])].flatMap(installedKitSkill);
  if (skills.length) {
    console.log("Compaction may have cut or dropped the kit skills this session used.");
    console.log("Kit skills this session invoked, newest first:");
    console.log(skills.join("\n"));
    console.log("Before your next step, read in full each one you are still running whose text is cut or missing.");
  }
  if (skills.length > 1) {
    console.log("That includes an outer skill that invoked a newer one.");
    console.log("Read any other in full again before you return to it.");
  }
  if (names.has(page)) console.log(coordinatorReminder(claudeHome));
}

process.stdout.on("error", () => {});
main().catch(() => {});
