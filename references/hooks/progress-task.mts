import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

export type TaskCommand = "implement" | "plan" | "review" | "group";

export interface TaskLabel {
  readonly working: string;
  readonly stopped: string;
}

const PLAN_FILE = "plan.md";
const COMMANDS: ReadonlyMap<string, TaskCommand> = new Map([
  ["implement-task", "implement"],
  ["resume-task", "implement"],
  ["plan-task", "plan"],
  ["review-task", "review"],
  ["start-group", "group"],
]);
const PLUGIN_PREFIX = "agents-kit:";
const ROLE_FILE = /^(?:CONTEXT|goals|plan|result|ticket)\.md$|^.+\.(?:plan|result|spec|ticket)\.md$/;
const CONTAINER = /^(?:archive|backlog)$/i;
const TASK_STORE = ".agents";
const SHOWN_TASK = /"taskDir"\s*:\s*("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*")/g;
const MAX_ARGUMENT_WORDS = 50;

const FENCE = /^([ \t]*)(`{3,}|~{3,})(.*)$/;
const COMMENT_START = /^ {0,3}<!--/;
const HEADING = /^#{1,6}[ \t]+(.+?)[ \t]*#*$/;
const STEP_TITLE = /^Step[ \t]+\d+[a-z]*\b/i;
const CHECKBOX = /^[ \t]*-[ \t]+\[([ xX])\]/;
const HEADER_END = /^#{2,6}[ \t]/;
const STATUS_PATTERNS = [
  /^\*\*Status\b[^:*\n]*:?\*\*:?[ \t]*(.+)$/im,
  /^\*\*Status\b[^:\n]*:[ \t]*(.+)$/im,
  /^Status:[ \t]*(.+)$/im,
];
const SETTLED_STATUSES: ReadonlyMap<string, string> = new Map([
  ["blocked", "blocked"],
  ["in-review", "in review"],
  ["done", "done"],
  ["skipped", "skipped"],
]);

export function taskCommand(name: unknown): TaskCommand | undefined {
  if (typeof name !== "string") return;
  return COMMANDS.get(name.startsWith(PLUGIN_PREFIX) ? name.slice(PLUGIN_PREFIX.length) : name);
}

function isTaskFolder(path: string): boolean {
  try {
    return readdirSync(path).some((name) => ROLE_FILE.test(name));
  } catch {
    return false;
  }
}

function* textsIn(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;
  else if (typeof value === "object" && value !== null) for (const child of Object.values(value)) yield* textsIn(child);
}

export function shownTask(toolResult: unknown): string | undefined {
  for (const text of textsIn(toolResult)) {
    for (const [, quoted] of text.matchAll(SHOWN_TASK)) {
      const path: string = JSON.parse(quoted);
      if (isAbsolute(path) && isTaskFolder(path)) return path;
    }
  }
}

function subfolders(path: string): string[] {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter(({ name }) => name !== "node_modules" && (!name.startsWith(".") || name === TASK_STORE))
      .filter((entry) => entry.isDirectory())
      .map(({ name }) => name);
  } catch {
    return [];
  }
}

function* taskFolders(root: string, recursive: boolean, stored: boolean): Generator<string> {
  for (const name of subfolders(root)) {
    const path = join(root, name);
    if (CONTAINER.test(name)) {
      if (stored) yield* taskFolders(path, recursive, stored);
    } else if (isTaskFolder(path)) yield path;
    else if (recursive) yield* taskFolders(path, recursive, stored);
  }
}

function mainCheckout(checkout: string): string | undefined {
  try {
    const [, gitFolder] = /^gitdir: (.+)[/\\]\.git[/\\]worktrees[/\\]/.exec(readFileSync(join(checkout, ".git"), "utf8")) ?? [];
    return gitFolder;
  } catch {
    return undefined;
  }
}

function projectRoots(cwd: string): string[] {
  for (let folder = resolve(cwd); ; folder = dirname(folder)) {
    const main = mainCheckout(folder);
    const stores = [folder, ...(main ? [main] : [])].map((checkout) => join(checkout, TASK_STORE, "tasks")).filter((path) => existsSync(path));
    if (stores.length > 0 || folder === dirname(folder)) return stores;
  }
}

const expandHome = (path: string) => path.replace(/^~(?=\/|$)/, homedir());

function registeredRoots(): string[] {
  try {
    const { taskRoots } = JSON.parse(readFileSync(join(homedir(), ".config/agents-kit/config.json"), "utf8"));
    return taskRoots.map(({ path }: { path: string }) => resolve(expandHome(path)));
  } catch {
    return [];
  }
}

function folderNamed(slugs: readonly string[], cwd: string): string | undefined {
  const registered = registeredRoots();
  const roots = [
    ...registered.map((path) => ({ path, recursive: true })),
    ...projectRoots(cwd).filter((path) => !registered.includes(path)).map((path) => ({ path, recursive: false })),
  ];
  for (const stored of [false, true]) {
    const folders = new Set(roots.flatMap(({ path, recursive }) => [...taskFolders(path, recursive, stored)]));
    for (const slug of slugs) {
      const matches = [...folders].filter((path) => basename(path) === slug);
      if (matches.length > 0) return matches.length === 1 ? matches[0] : undefined;
    }
  }
}

function folderAt(path: string, cwd: string): string | undefined {
  const target = resolve(cwd, expandHome(path));
  const folder = target.endsWith(`/${PLAN_FILE}`) ? dirname(target) : target;
  return isTaskFolder(folder) ? folder : undefined;
}

export function namedTask(args: unknown, cwd: unknown): string | undefined {
  if (typeof args !== "string" || typeof cwd !== "string") return;
  const words = args.split(/\s+/).slice(0, MAX_ARGUMENT_WORDS).map((word) => word.replace(/^[`"'(]+|[`"'),.:;]+$/g, ""));
  for (const word of words) {
    const folder = word.includes("/") ? folderAt(word, cwd) : undefined;
    if (folder) return folder;
  }
  const slugs = words.map((word) => basename(word.replace(/\/[\w.-]+\.md$/, ""))).filter((name) => /^\w[\w-]*$/.test(name));
  return slugs.length === 0 ? undefined : folderNamed(slugs, cwd);
}

function* liveLines(text: string): Generator<string> {
  const lines = text.split(/\r?\n/);
  let fence: { readonly indent: number; readonly run: string } | undefined;
  let inComment = false;
  for (const [index, line] of lines.entries()) {
    if (inComment) {
      inComment = !line.includes("-->");
      continue;
    }
    const [, pad = "", run = "", rest = ""] = FENCE.exec(line) ?? [];
    if (fence) {
      if (run.startsWith(fence.run) && pad.length <= fence.indent && rest === "") fence = undefined;
    } else if (run) fence = { indent: pad.length, run };
    else if (COMMENT_START.test(line) && !line.includes("-->")) {
      inComment = lines.slice(index + 1).some((later) => later.includes("-->"));
      if (!inComment) yield line;
    } else yield line.replace(/<!--.*?-->/g, "");
  }
}

export interface PlanSteps {
  readonly status: string | undefined;
  readonly checked: readonly boolean[];
}

function headerStatus(header: string): string | undefined {
  for (const pattern of STATUS_PATTERNS) {
    const value = pattern.exec(header)?.[1].replace(/[*_`]/g, "").trim();
    if (value) return value.split(/[\s,;.]+/)[0].toLowerCase().replace(/[^a-z-]/g, "");
  }
}

export function planSteps(text: string): PlanSteps {
  const checked: (boolean | undefined)[] = [];
  const header: string[] = [];
  let inHeader = true;
  let inStep = false;
  for (const line of liveLines(text)) {
    inHeader &&= !HEADER_END.test(line);
    if (inHeader) header.push(line);
    const title = HEADING.exec(line)?.[1];
    if (title !== undefined) {
      inStep = STEP_TITLE.test(title);
      if (inStep) checked.push(undefined);
      continue;
    }
    if (!inStep || checked.at(-1) !== undefined) continue;
    const mark = CHECKBOX.exec(line)?.[1];
    if (mark !== undefined) checked[checked.length - 1] = mark !== " ";
  }
  return { status: headerStatus(header.join("\n")), checked: checked.map((mark) => mark === true) };
}

function planLabel(folder: string): TaskLabel | undefined {
  let text: string;
  try {
    text = readFileSync(join(folder, PLAN_FILE), "utf8");
  } catch {
    return;
  }
  const { status, checked } = planSteps(text);
  const settled = SETTLED_STATUSES.get(status ?? "");
  if (settled) return { working: settled, stopped: settled };
  if (checked.length === 0) return;
  const next = checked.indexOf(false);
  const working = next === -1 ? "acceptance" : `step ${next + 1}/${checked.length}`;
  return { working, stopped: `stopped at ${working}` };
}

export function taskLabel(command: TaskCommand, folder: string | undefined): TaskLabel | undefined {
  switch (command) {
    case "plan":
      return { working: "planning", stopped: "stopped while planning" };
    case "review":
      return { working: "reviewing the plan", stopped: "stopped while reviewing the plan" };
    case "implement":
      return folder === undefined ? undefined : planLabel(folder);
    case "group":
      return undefined;
  }
}
