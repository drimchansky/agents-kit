import { readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

const READ_COMMANDS = new Set(["cat", "bat", "batcat", "less", "more", "head", "tail", "nl", "sed", "awk"]);
const HARMLESS_COMMANDS = new Set(["pwd", "true", "false"]);
const SHELLS = new Set(["bash", "zsh", "sh"]);
const CONNECTORS = new Set(["&&", "||", "|&", "|", ";", "&", "\n"]);
const SUBSTITUTION = /[$<]\(|`/;

export function shellSegments(command: string): string[][] {
  const segments: string[][] = [[]];
  for (const word of command.replace(/\\\r?\n/g, "").match(/(?:"[^"]*"|'[^']*'|[<>]&|&>|>\||[^\s"';&|])+|&&|\|\||\|&|[|;&\n]/g) ?? []) {
    if (CONNECTORS.has(word)) segments.push([]);
    else segments.at(-1)?.push(word.replace(/^~(?=\/|$)/, homedir()).replace(/^("?)\$(?:HOME|\{HOME\})(?=[/"]|$)/, (_, quote: string) => quote + homedir()).replace(/"([^"]*)"|'([^']*)'/g, "$1$2"));
  }
  return segments;
}

export function shellReads(segments: string[][], workdir: string | undefined): string[] | undefined {
  const reads: string[] = [];
  let cwd = workdir;
  for (const [program, ...operands] of segments) {
    if (program === undefined) continue;
    if (operands.some((operand) => SUBSTITUTION.test(operand))) return undefined;
    const command = basename(program);
    const paths = operands
      .filter((operand) => !operand.startsWith("-"))
      .flatMap((operand) => (isAbsolute(operand) ? [resolve(operand)] : cwd ? [resolve(cwd, operand)] : []));
    if (command === "cd") cwd = paths[0];
    else if (READ_COMMANDS.has(command)) reads.push(...paths);
    else if (SHELLS.has(command) && /^-l?c$/.test(operands[0] ?? "")) {
      const nested = shellReads(shellSegments(operands[1] ?? ""), cwd);
      if (nested === undefined) return undefined;
      reads.push(...nested);
    } else if (!HARMLESS_COMMANDS.has(command)) return undefined;
  }
  return reads;
}

export function isSkillFile(path: string, host: string): boolean {
  return basename(path) === "SKILL.md" && dirname(dirname(path)) === join(host, "skills") && /^[\w-]+$/.test(basename(dirname(path)));
}

export function coordinatorPage(host: string): string {
  return join(host, "references", "workflow", "orchestrators.md");
}

export function coordinatorReminder(host: string): string {
  return `If another session tasked you, or the user has you orchestrate or task other sessions, read ${coordinatorPage(host)} in full again before your next step, even if the summary says you read it.`;
}

function isSameFile(path: string, target: string): boolean {
  try {
    return basename(path) === basename(target) && realpathSync(path) === realpathSync(target);
  } catch {
    return false;
  }
}

function fileLines(path: string): string[] {
  try {
    if (!statSync(path).isFile()) return [];
    return readFileSync(path, "utf8").split(/\r?\n/).filter((line) => line.trim() !== "" && line.trim() !== "---");
  } catch {
    return [];
  }
}

export function shownKitFiles(opened: string[], output: string, host: string): string[] {
  const page = coordinatorPage(host);
  const paths = opened.map((path) => (isSameFile(path, page) ? page : path));
  const installed = paths.filter((path) => path === page || isSkillFile(path, host));
  if (!installed.length) return [];
  const positions = new Map<string, number>();
  output.split(/\r?\n/).forEach((line, index) => {
    positions.set(line, index);
    positions.set(line.replace(/^\s*\d+[\t ]/, ""), index);
  });
  const headed = new Set<string>();
  const owners = new Map<string, string | null>();
  for (const path of new Set(paths)) {
    const lines = fileLines(path);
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
