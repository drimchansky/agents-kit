import { readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

const READ_COMMANDS = new Set(["cat", "bat", "batcat", "less", "more", "head", "tail", "nl", "sed", "awk"]);
const HARMLESS_COMMANDS = new Set(["pwd", "true", "false"]);
const SHELLS = new Set(["bash", "zsh", "sh"]);
const CONNECTORS = new Set(["&&", "||", "|&", "|", ";", "&", "\n"]);
const EXPANSION = /[$`*?[{]|<\(/;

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
    const command = basename(program);
    if (SHELLS.has(command) && /^-l?c$/.test(operands[0] ?? "")) {
      const nested = shellReads(shellSegments(operands[1] ?? ""), cwd);
      if (nested === undefined) return undefined;
      reads.push(...nested);
      continue;
    }
    if (operands.some((operand) => EXPANSION.test(operand))) return undefined;
    const paths = operands
      .filter((operand) => !operand.startsWith("-"))
      .flatMap((operand) => (isAbsolute(operand) ? [resolve(operand)] : cwd ? [resolve(cwd, operand)] : []));
    if (command === "cd") {
      cwd = operands.length ? paths[0] : homedir();
      if (cwd === undefined) return undefined;
    } else if (READ_COMMANDS.has(command)) reads.push(...paths);
    else if (!HARMLESS_COMMANDS.has(command)) return undefined;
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
  const files = new Map(paths.map((path) => [path, new Set(fileLines(path))]));
  const latest = new Map<string, number>();
  for (const path of installed) {
    const others = [...files].filter(([other]) => other !== path);
    const lines = [...(files.get(path) ?? [])];
    const unique = lines.filter((line) => !others.some(([, other]) => other.has(line)));
    const start = lines.slice(0, lines.indexOf(unique[0]) + 1);
    if (start.length && start.every((line) => positions.has(line))) latest.set(path, Math.max(...unique.map((line) => positions.get(line) ?? 0)));
  }
  return [...latest.keys()].sort((first, second) => (latest.get(first) ?? 0) - (latest.get(second) ?? 0));
}
