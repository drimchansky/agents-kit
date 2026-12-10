#!/usr/bin/env node
import { lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmdirSync, statSync } from "node:fs";
import type { Dirent } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ARCHIVE_DIR,
  BACKLOG_DIR,
  classifyWalkEntry,
  holdsRoleFile,
  TASK_STORE_DIR,
  TERMINAL_STATUSES,
} from "./lifecycle-constants.ts";
import { markdownLines } from "./goal-structure.ts";

const USAGE = "usage: node scripts/task-move.ts <slug-or-path> --to archive";

class Exit extends Error {
  code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

function fail(message: string): never {
  throw new Exit(2, message);
}

function refuse(message: string): never {
  throw new Exit(1, message);
}

function parseArgs(argv: readonly string[]): string {
  let subject: string | null = null;
  let archive = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--to" || arg.startsWith("--to=")) {
      const target = arg === "--to" ? argv[++index] : arg.slice("--to=".length);
      if (target !== "archive") fail(USAGE);
      archive = true;
    } else if (arg.startsWith("-")) fail(`unknown option ${arg}. ${USAGE}`);
    else if (subject === null) subject = arg;
    else fail(`unexpected argument ${arg}. ${USAGE}`);
  }
  if (subject === null || !archive) fail(USAGE);
  return subject;
}

type EntryKind = "absent" | "dir" | "symlink" | "other";

function entryKind(path: string): EntryKind {
  let stats;
  try {
    stats = lstatSync(path);
  } catch {
    return "absent";
  }
  if (stats.isSymbolicLink()) return "symlink";
  return stats.isDirectory() ? "dir" : "other";
}

function readdirNames(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function isLifecycleContainer(name: string): boolean {
  return ARCHIVE_DIR.test(name) || BACKLOG_DIR.test(name);
}

function holdsTaskFiles(entries: readonly Dirent[]): boolean {
  return holdsRoleFile(entries.filter((entry) => entry.isFile()).map((entry) => entry.name));
}

function taskEntries(path: string): Dirent[] {
  try {
    return readdirSync(path, { withFileTypes: true });
  } catch {
    return [];
  }
}

function physicalPath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(physicalPath(parent), basename(path));
  }
}

function expandHome(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/") || path.startsWith(`~${sep}`)) return join(homedir(), path.slice(2));
  return path;
}

function looksLikePath(arg: string): boolean {
  return isAbsolute(arg) || arg.includes("/") || arg.includes(sep) || arg.startsWith("~");
}

interface Root {
  readonly path: string;
  readonly identity: string;
}

export function storeRoot(path: string): Root {
  return { path, identity: physicalPath(path) };
}

type RegistryPolicy = "refuse" | "ignore";

function registeredRoots(unreadable: RegistryPolicy): Root[] {
  const file = join(homedir(), ".config", "agents-kit", "config.json");
  const warn = (message: string): void => {
    if (unreadable === "refuse") process.stderr.write(`warning: ${message}\n`);
  };
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    if (!missing(err) && unreadable === "refuse") unsearchable(file, err);
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    warn(`ignoring unparseable ${file}`);
    return [];
  }
  const entries = (parsed as { taskRoots?: unknown } | null)?.taskRoots;
  if (entries === undefined) return [];
  if (!Array.isArray(entries)) {
    warn(`ignoring taskRoots in ${file}: not an array`);
    return [];
  }
  const roots: Root[] = [];
  for (const [index, entry] of entries.entries()) {
    const path = (entry as { path?: unknown } | null)?.path;
    if (typeof path !== "string" || !path.trim()) {
      warn(`ignoring taskRoots[${index}] in ${file}: no path`);
      continue;
    }
    roots.push(storeRoot(resolve(expandHome(path.trim()))));
  }
  return roots;
}

function archiveAncestor(src: string, stopAt: string | null): string | null {
  let dir = dirname(src);
  for (;;) {
    if (stopAt !== null && physicalPath(dir) === stopAt) return null;
    if (ARCHIVE_DIR.test(basename(dir))) return dir;
    const next = dirname(dir);
    if (next === dir) return null;
    dir = next;
  }
}

export function archiveStores(roots: readonly Root[]) {
  const protectedPaths = new Map<string, string>();
  const seenLinks = new Set<string>();
  function protectRoute(path: string, configured: string): void {
    for (let entry = path; dirname(entry) !== entry; entry = dirname(entry)) {
      const climbs = basename(entry) === "..";
      if (!climbs && entryKind(entry) !== "symlink") continue;
      const parent = physicalPath(dirname(entry));
      if (!protectedPaths.has(parent)) protectedPaths.set(parent, configured);
      if (climbs) continue;
      const link = join(parent, basename(entry));
      if (seenLinks.has(link)) continue;
      seenLinks.add(link);
      const target = readlinkSync(link);
      protectRoute(isAbsolute(target) ? target : `${parent}${sep}${target}`, configured);
    }
  }
  for (const root of roots) {
    try {
      if (!statSync(root.path).isDirectory()) continue;
    } catch (err) {
      if (missing(err)) continue;
    }
    protectedPaths.set(root.identity, root.identity);
    if (root.path !== root.identity) protectRoute(root.path, root.path);
  }
  return {
    identities: roots.map((root) => root.identity),
    protectedPaths: [...protectedPaths],
    archiveNames: new Map<string, string>(),
  };
}

function localStore(src: string, roots: readonly string[]): string | null {
  for (let dir = dirname(src); ; ) {
    if (basename(dir) === TASK_STORE_DIR) {
      const store = join(dir, "tasks");
      if (src.startsWith(`${store}${sep}`)) return store;
      return rootHolding(physicalPath(src), roots) === null ? dir : null;
    }
    const next = dirname(dir);
    if (next === dir) break;
    dir = next;
  }
  return null;
}

function taskStores(src: string, roots = registeredRoots("ignore")): Root[] {
  const stores = [...roots, storeRoot(resolve(TASK_STORE_DIR, "tasks"))];
  const identities = stores.map((root) => root.identity);
  const local = localStore(src, identities) ?? localStore(physicalPath(src), identities);
  if (local !== null) stores.push(storeRoot(local));
  return stores;
}

export function taskStoreIdentities(src: string, roots = registeredRoots("ignore")): string[] {
  return taskStores(src, roots).map((root) => root.identity);
}

export function rootHolding(path: string, roots: readonly string[]): string | null {
  let deepest: string | null = null;
  for (const root of roots) {
    const prefix = root.endsWith(sep) ? root : root + sep;
    if (path !== root && !path.startsWith(prefix)) continue;
    if (deepest === null || root.length > deepest.length) deepest = root;
  }
  return deepest;
}

export function boundingRoot(src: string, identities: readonly string[]): string | null {
  return rootHolding(physicalPath(src), identities);
}

export function taskGroupDir(src: string, root: string | null): string {
  const parent = dirname(src);
  if (!isLifecycleContainer(basename(parent))) return parent;
  return physicalPath(parent) === root ? parent : dirname(parent);
}

export function archivePlacement(src: string, { identities, protectedPaths, archiveNames }: ReturnType<typeof archiveStores>) {
  const physical = physicalPath(src);
  const root = rootHolding(physical, identities);
  const parent = taskGroupDir(src, root);
  let name = archiveNames.get(parent);
  if (name === undefined) {
    name = readdirNames(parent).find((name) => ARCHIVE_DIR.test(name)) ?? "Archive";
    archiveNames.set(parent, name);
  }
  const dest = join(parent, name, basename(src));
  const prefix = physical.endsWith(sep) ? physical : physical + sep;
  const enclosed = protectedPaths.find(([path]) => path === physical || path.startsWith(prefix));
  let conflict: string | null = null;
  if (enclosed) {
    conflict = `archiving would move task store ${enclosed[1]}`;
  } else {
    const owner = boundingRoot(dest, identities);
    if (owner !== root) {
      conflict = `archiving would cross task stores (from ${root ?? "outside any task store"} to ${owner ?? "outside any task store"})`;
    }
  }
  return { root, dest, conflict };
}

function distinctRoots(roots: readonly Root[]): Root[] {
  const kept: Root[] = [];
  const byIdentity = [...roots].sort((a, b) => (a.identity < b.identity ? -1 : a.identity > b.identity ? 1 : 0));
  for (const root of byIdentity) {
    if (kept.some((seen) => root.identity === seen.identity)) continue;
    kept.push(root);
  }
  return kept;
}

function unsearchable(path: string, err: unknown): never {
  const cause = (err as NodeJS.ErrnoException).code ?? (err as Error).message;
  fail(`cannot read ${path}: ${cause}. Refusing to resolve a slug against a store it could not read in full. Pass its path instead.`);
}

function missing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

function sortedEntries(dir: string): Dirent[] {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"));
}

function readOrRefuse(dir: string): Dirent[] | null {
  try {
    return sortedEntries(dir);
  } catch (err) {
    if (missing(err)) return null;
    unsearchable(dir, err);
  }
}

function searchRoot(root: Root, slug: string, record: (dir: string) => void): void {
  const entries = readOrRefuse(root.identity);
  if (entries === null) {
    process.stderr.write(`warning: skipping registered root ${root.path}: absent or not a directory\n`);
    return;
  }
  const walk = (dir: string, dirEntries: readonly Dirent[]): void => {
    for (const entry of dirEntries) {
      const child = join(dir, entry.name);
      const { step, childEntries } = classifyWalkEntry(entry, () => readOrRefuse(child) ?? []);
      if (step === "prune") continue;
      if (step === "claimed") {
        if (entry.name === slug) record(child);
        continue;
      }
      walk(child, childEntries);
    }
  };
  walk(root.identity, entries);
}

interface Resolved {
  readonly path: string;
  readonly root: string;
}

function resolveSlug(slug: string): Resolved & { readonly roots: Root[] } {
  const found = new Map<string, Resolved>();
  const record = (dir: string, root: string): void => {
    const key = physicalPath(dir);
    const prior = found.get(key);
    if (prior === undefined || root.length > prior.root.length) found.set(key, { path: dir, root });
  };

  const canonical = resolve(".agents", "tasks");
  const canonicalEntries = readOrRefuse(canonical);
  if (canonicalEntries !== null) {
    const canonicalIdentity = physicalPath(canonical);
    const matchIn = (dir: string, entries: readonly Dirent[]): void => {
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name !== slug) continue;
        if (isLifecycleContainer(entry.name)) continue;
        const child = join(dir, entry.name);
        if (holdsTaskFiles(readOrRefuse(child) ?? [])) record(child, canonicalIdentity);
      }
    };
    matchIn(canonical, canonicalEntries);
    for (const entry of canonicalEntries) {
      if (!entry.isDirectory()) continue;
      if (!isLifecycleContainer(entry.name)) continue;
      const container = join(canonical, entry.name);
      const containerEntries = readOrRefuse(container);
      if (containerEntries !== null) matchIn(container, containerEntries);
    }
  }
  const roots = registeredRoots("refuse");
  for (const root of distinctRoots(roots)) {
    searchRoot(root, slug, (dir) => record(dir, root.identity));
  }

  const matches = [...found.values()];
  if (matches.length === 0) {
    fail(`no task folder named ${slug} under the canonical root or a registered one. Pass its path instead.`);
  }
  if (matches.length > 1) {
    fail(`${slug} matches ${matches.map((match) => match.path).join(" and ")}. Pass the one you mean as a path.`);
  }
  return { ...matches[0], roots };
}


const STATUS_PATTERNS = [
  /^\*\*Status\b[^:*\n]*:?\*\*:?[ \t]*(.+)$/im,
  /^\*\*Status\b[^:\n]*:[ \t]*(.+)$/im,
  /^Status:[ \t]*(.+)$/im,
];

function headerBlock(text: string): string {
  const lines: string[] = [];
  for (const line of markdownLines(text)) {
    if (!line.live) continue;
    if (/^#{2,6}[ \t]/.test(line.visible)) break;
    lines.push(line.visible);
  }
  return lines.join("\n");
}

interface Status {
  readonly value: string | null;
  readonly raw: string | null;
}

function readPlanStatus(dir: string, names: readonly string[]): Status | null {
  const name = names.includes("plan.md") ? "plan.md" : names.find((name) => name.endsWith(".plan.md") && name !== ".plan.md");
  if (name === undefined) return null;
  const file = join(dir, name);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    refuse(`cannot read ${file}: ${(err as Error).message}`);
  }
  const header = headerBlock(text);
  let raw: string | null = null;
  for (const pattern of STATUS_PATTERNS) {
    const match = header.match(pattern);
    if (match?.[1].replace(/[*_`]/g, "").trim()) {
      raw = match[1].trim();
      break;
    }
  }
  if (raw === null) return { value: null, raw: null };
  const cleaned = raw.replace(/[*_`]/g, "").trim();
  const token = (cleaned.split(/[\s,;.]+/)[0] ?? "").toLowerCase().replace(/[^a-z-]/g, "");
  return { value: token, raw: cleaned };
}

function requireTerminal(src: string, names: readonly string[]): void {
  const status = readPlanStatus(src, names);
  const terminal = [...TERMINAL_STATUSES].join(" or ");
  if (status === null) refuse(`${src} has no plan.md, so it cannot be confirmed finished. Only a ${terminal} task archives.`);
  if (!TERMINAL_STATUSES.has(status.value)) {
    refuse(`${src} has plan status \`${status.raw ?? "absent"}\`. Only a ${terminal} task archives.`);
  }
}

function removeIfEmpty(dir: string): void {
  try {
    rmdirSync(dir);
  } catch {
    return;
  }
}

function main(): void {
  const subject = parseArgs(process.argv.slice(2));
  const resolved = looksLikePath(subject) ? null : resolveSlug(subject);
  const src = resolved?.path ?? resolve(expandHome(subject));

  const srcKind = entryKind(src);
  if (srcKind === "absent") fail(`no such task folder: ${src}`);
  if (srcKind === "symlink") refuse(`${src} is a symlink. Refusing to move a symlinked task folder.`);
  if (srcKind !== "dir") refuse(`${src} is not a directory.`);

  const slug = basename(src);
  if (isLifecycleContainer(slug)) refuse(`${src} is a lifecycle container. Refusing to move it.`);
  const entries = taskEntries(src);
  if (!holdsTaskFiles(entries)) {
    refuse(`${src} holds no task file, so it is not a task folder. Refusing to move it.`);
  }
  const child = entries.find((entry) => entry.isDirectory() && isLifecycleContainer(entry.name));
  if (child) refuse(`Refusing to archive a task parent containing ${join(src, child.name)}.`);

  const placement = archivePlacement(src, archiveStores(taskStores(src, resolved?.roots)));
  const archived = archiveAncestor(src, placement.root);
  if (archived) refuse(`${src} is already archived under ${archived}.`);
  requireTerminal(src, entries.map((entry) => entry.name));
  if (placement.conflict !== null) refuse(`Refusing to archive ${src}: ${placement.conflict}.`);

  const dest = placement.dest;
  const container = dirname(dest);
  const containerKind = entryKind(container);
  if (containerKind === "symlink") refuse(`${container} is a symlink. Refusing to move through it.`);
  if (containerKind === "other") refuse(`${container} exists and is not a directory.`);

  if (entryKind(dest) !== "absent") refuse(`${dest} already exists. Refusing to overwrite or merge into it.`);

  try {
    if (containerKind === "absent") mkdirSync(container);
    renameSync(src, dest);
  } catch (err) {
    if (containerKind === "absent") removeIfEmpty(container);
    refuse(`could not move ${src} to ${dest}: ${(err as Error).message}`);
  }
  process.stdout.write(`moved ${src} -> ${dest}\n`);
}

if (process.argv[1] && physicalPath(process.argv[1]) === physicalPath(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (err) {
    const exit = err instanceof Exit ? err : new Exit(2, `task-move failed: ${(err as Error).message}`);
    process.stderr.write(`${exit.message}\n`);
    process.exitCode = exit.code;
  }
}
