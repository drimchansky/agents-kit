import { createReadStream, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";

interface TranscriptRecord {
  type: string;
  uuid?: unknown;
  parentUuid?: unknown;
  logicalParentUuid?: unknown;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  message?: { content?: string | { type: string; text?: string }[] };
  attachment?: { type: string; skills?: { name: string; path?: unknown }[] };
}

interface Sighting {
  name: string;
  otherSource: boolean;
}

const skillsRoot = join(homedir(), ".claude", "skills");

function sightingsOf({ type, isMeta, message, attachment }: TranscriptRecord): Sighting[] {
  if (type === "attachment" && attachment?.type === "invoked_skills" && Array.isArray(attachment.skills)) {
    return [...attachment.skills].reverse().map(({ name, path }) => ({ name, otherSource: typeof path === "string" && !path.startsWith("userSettings:") }));
  }
  const content = message?.content;
  if (type !== "user" || isMeta !== true || !Array.isArray(content)) return [];
  return content.flatMap((block) => {
    const directory = block.type === "text" && typeof block.text === "string" ? /^Base directory for this skill: ([^\n]+)/.exec(block.text)?.[1] : undefined;
    return directory !== undefined && directory === join(skillsRoot, basename(directory)) ? [{ name: basename(directory), otherSource: false }] : [];
  });
}

function startsPrompt({ type, isMeta, isCompactSummary, message }: TranscriptRecord): boolean {
  if (type !== "user" || isMeta === true || isCompactSummary === true) return false;
  return !Array.isArray(message?.content) || !message.content.some((block) => block.type === "tool_result");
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
  const path: unknown = JSON.parse(readFileSync(0, "utf8"))?.transcript_path;
  if (typeof path !== "string" || !statSync(path).isFile()) return;
  const parents = new Map<string, string | undefined>();
  const prompts = new Set<string>();
  const sightings: { uuid: string | undefined; found: Sighting[] }[] = [];
  let leaf: string | undefined;
  const input = createReadStream(path);
  try {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      if (!line.trim()) continue;
      const record: TranscriptRecord = JSON.parse(line);
      const uuid = typeof record.uuid === "string" && (record.parentUuid === null || typeof record.parentUuid === "string") ? record.uuid : undefined;
      if (uuid !== undefined) {
        const parent = record.parentUuid ?? record.logicalParentUuid;
        parents.set(uuid, typeof parent === "string" ? parent : undefined);
        if (startsPrompt(record)) prompts.add(uuid);
        leaf = uuid;
      }
      const found = sightingsOf(record);
      if (found.length) sightings.push({ uuid, found });
    }
  } finally {
    input.destroy();
  }
  const live = leaf === undefined ? undefined : liveBranch(parents, prompts, leaf);
  const names = new Set<string>();
  for (const { uuid, found } of sightings) {
    if (live && uuid !== undefined && !live.has(uuid)) continue;
    for (const { name, otherSource } of found) {
      names.delete(name);
      if (!otherSource) names.add(name);
    }
  }
  const [latest, ...others] = [...names].reverse().flatMap(installedKitSkill);
  if (!latest) return;
  console.log("Compaction may have cut or dropped the kit skills this session used.");
  console.log(`Most recent kit skill: ${latest}`);
  console.log("If you were still running it, read it in full before your next step.");
  if (others.length) {
    console.log("Other invoked kit skills (read one in full again before you return to it):");
    console.log(others.join("\n"));
  }
}

process.stdout.on("error", () => {});
main().catch(() => {});
