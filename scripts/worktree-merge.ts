#!/usr/bin/env node
import { isUtf8 } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  readSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";

const ALWAYS_PRUNED = new Set([".git", "node_modules"]);
const MANIFEST_VERSION = 3;
const RECEIPT_VERSION = 2;
const SUPPLEMENT_VERSION = 1;
const HASH_CHUNK_BYTES = 1 << 16;
const PERMISSION_MASK = 0o7777;
const OWNER_EXEC = 0o100;
const SYMLINK_EXPANSION_LIMIT = 256;

const USAGE = [
  "usage: node scripts/worktree-merge.ts baseline <tree> --out <manifest> [--prune <path>]...",
  "       node scripts/worktree-merge.ts check <worktree> --baseline <manifest> --surface <path>... [--prune <path>]... [--out <manifest>]",
  "       node scripts/worktree-merge.ts apply <worktree> --baseline <manifest> --into <tree> --surface <path>... --receipt <file> [--shared <path>]... [--prune <path>]...",
  "       node scripts/worktree-merge.ts remove <worktree> --receipt <file>",
  "       node scripts/worktree-merge.ts discard <worktree>",
  "       node scripts/worktree-merge.ts index <tree> --baseline <manifest> [--base <rev>]...",
  "       node scripts/worktree-merge.ts supplement <tree> --baseline <manifest> --out <supplement> [--exclude <path>]...",
  "       node scripts/worktree-merge.ts verify <tree> --baseline <manifest> --supplement <supplement>",
].join("\n");

type FileEntry = { readonly t: "f"; readonly h: string; readonly mode: number };
type LinkEntry = { readonly t: "l"; readonly d: string };
type Entry = FileEntry | LinkEntry;

interface OmittedEntry {
  readonly t: "f" | "l" | "d" | "p" | "s" | "c" | "b";
  readonly mode: number;
  readonly h?: string;
}

function entryDictionary<T = Entry>(pairs: Iterable<readonly [string, T]>): Record<string, T> {
  const entries: Record<string, T> = Object.create(null);
  for (const [path, entry] of pairs) entries[path] = entry;
  return entries;
}

function ownEntry<T>(entries: Record<string, T>, path: string): T | undefined {
  return Object.hasOwn(entries, path) ? entries[path] : undefined;
}

interface Manifest {
  readonly version: number;
  readonly root: string;
  readonly gitignore: boolean;
  readonly prunes: readonly string[];
  readonly entries: Record<string, Entry>;
}

interface Supplement {
  readonly version: number;
  readonly manifest: string;
  readonly excludes: readonly string[];
  readonly entries: Record<string, OmittedEntry>;
}

type Op = "added" | "modified" | "deleted";
interface Change {
  readonly path: string;
  readonly op: Op;
}

interface Receipt {
  readonly version: number;
  readonly worktree: string;
  readonly into: string;
  readonly verified: boolean;
  readonly applied: readonly Change[];
}

class Refused extends Error {}
class Unrunnable extends Error {}
class CleanupRefused extends Error {
  readonly dir: string;
  constructor(dir: string) {
    super(`unsafe parent during incorporation of ${dir}`);
    this.dir = dir;
  }
}

function decided(message: string): never {
  throw new Refused(message);
}

function unrunnable(message: string): never {
  throw new Unrunnable(message);
}

function canonical(path: string): string {
  let physical: string;
  try {
    physical = realpathSync.native(path);
  } catch (error) {
    if (isAbsentPathError(error)) unrunnable(`not a directory: ${path}`);
    throw error;
  }
  try {
    const spelling = realpathSync(path);
    return spelling === physical || isRootAlias(spelling, physical) ? spelling : physical;
  } catch {
    return physical;
  }
}

function isAbsentPathError(error: unknown): boolean {
  return error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR");
}

function isRootAlias(path: string, physicalRoot: string): boolean {
  try {
    return realpathSync.native(path) === physicalRoot;
  } catch {
    return false;
  }
}

function resolveFilterPrefix(path: string): string {
  let ancestor = path;
  for (;;) {
    try {
      const prefix = realpathSync.native(ancestor);
      const suffix = path.slice(ancestor.length);
      return join(prefix, suffix);
    } catch (error) {
      if (!isAbsentPathError(error)) throw error;
      const component = ancestor.replace(/\/+$/, "");
      if (lstatOrAbsent(component)?.isSymbolicLink()) unrunnable(`cannot resolve symlink: ${component}`);
      const parent = dirname(ancestor);
      if (parent === ancestor) throw error;
      ancestor = parent;
    }
  }
}

function rootRelativePath(path: string, root: string): string {
  if (!isAbsolute(path)) return normalize(path);
  const physicalRoot = resolveFilterPrefix(root);
  for (const dot of path.matchAll(/\/+\.{1,2}(?=\/|$)/g)) {
    const prefix = path.slice(0, dot.index) || sep;
    const parent = resolveFilterPrefix(prefix);
    if (lstatOrAbsent(parent)?.isDirectory() === false) unrunnable(`not a directory: ${prefix}`);
  }
  const entry = join(resolveFilterPrefix(dirname(path)), basename(path));
  const local = relative(physicalRoot, entry);
  return leavesRoot(local) && isRootAlias(entry, physicalRoot) ? "" : local;
}

function leavesRoot(path: string): boolean {
  return path === ".." || path.startsWith("../") || path.startsWith(`..${sep}`);
}

function isInside(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}${sep}`);
}

function statIdentity(path: string): string {
  const { dev, ino } = statSync(path, { bigint: true });
  return `${dev}:${ino}`;
}

function ancestorIdentities(path: string): Set<string> {
  const ancestors = new Set<string>();
  for (let current = path; ; ) {
    const parent = dirname(current);
    if (parent === current) return ancestors;
    ancestors.add(statIdentity(parent));
    current = parent;
  }
}

function suffixInTree(dir: string, rootId: string): string | undefined {
  const parts: string[] = [];
  for (let current = dir; ; ) {
    if (statIdentity(current) === rootId) {
      return parts.length === 0 ? "" : sep + parts.reverse().join(sep);
    }
    const parent = dirname(current);
    if (parent === current) return undefined;
    parts.push(basename(current));
    current = parent;
  }
}

function isAncestorLink(path: string, ancestors: ReadonlySet<string>): boolean {
  try {
    return ancestors.has(statIdentity(path));
  } catch {
    return false;
  }
}

function treesOverlap(left: string, right: string): boolean {
  return suffixInTree(right, statIdentity(left)) !== undefined || suffixInTree(left, statIdentity(right)) !== undefined;
}

function lstatOrAbsent(path: string): ReturnType<typeof lstatSync> | undefined {
  try {
    return lstatSync(path);
  } catch (error) {
    if (isAbsentPathError(error)) return undefined;
    throw error;
  }
}

function leafAt(path: string): ReturnType<typeof lstatSync> | undefined {
  const stat = lstatOrAbsent(path);
  return stat && (stat.isFile() || stat.isSymbolicLink()) ? stat : undefined;
}

function fileEntry(bytes: Buffer, mode: number): FileEntry {
  return { t: "f", h: createHash("sha256").update(bytes).digest("hex"), mode: mode & PERMISSION_MASK };
}

function linkTarget(path: string): string {
  const bytes = readlinkSync(path, { encoding: "buffer" });
  if (!isUtf8(bytes)) unrunnable(`cannot measure ${path}: its link target is not valid UTF-8`);
  return bytes.toString();
}

function nameIn(dir: string, bytes: Buffer): string {
  const name = bytes.toString();
  if (!isUtf8(bytes)) unrunnable(`cannot measure ${join(dir, name)}: its name is not valid UTF-8`);
  return name;
}

function listNames(dir: string): string[] {
  return readdirSync(dir, { encoding: "buffer" }).map((bytes) => nameIn(dir, bytes));
}

function entryFor(path: string, stat: ReturnType<typeof lstatSync>): Entry {
  if (stat.isSymbolicLink()) return { t: "l", d: linkTarget(path) };
  return fileEntry(readFileSync(path), stat.mode);
}

function entryAt(path: string): Entry | undefined {
  const stat = leafAt(path);
  return stat && entryFor(path, stat);
}

function normalizePrune(prune: string, root: string, role = "prune"): string {
  const raw = rootRelativePath(prune, root);
  if (leavesRoot(raw)) unrunnable(`${role} outside the root: ${prune}`);
  const normalized = raw.split(sep).join("/").replace(/\/+$/, "");
  if (normalized === "" || normalized === ".") unrunnable(`${role} covers the whole tree: ${prune}`);
  return normalized;
}

function isPruned(path: string, prunes: readonly string[]): boolean {
  return (
    path.split("/").some((name) => ALWAYS_PRUNED.has(name)) ||
    prunes.some((prune) => prune !== "" && (path === prune || path.startsWith(`${prune}/`)))
  );
}

function gitIgnored(root: string, paths: readonly string[]): Set<string> | undefined {
  try {
    const listed = execFileSync("git", ["-C", root, "check-ignore", "-z", "--stdin"], {
      input: paths.join("\0"),
      stdio: "pipe",
      encoding: "utf8",
      maxBuffer: Infinity,
    });
    return new Set(listed.split("\0").filter((path) => path !== ""));
  } catch (error) {
    if ((error as { status?: number }).status === 1) return new Set();
    const stderr = String((error as { stderr?: Buffer }).stderr ?? "").trim();
    if (/not a git repository/i.test(stderr)) return undefined;
    unrunnable(`cannot list the git-ignored paths of ${root}: ${stderr || (error as Error).message}`);
  }
}

type GitignoreMode = "auto" | "off" | "required";

interface Walked {
  readonly entries: Record<string, Entry>;
  readonly gitignore: boolean;
  readonly ignoredDropped: readonly string[];
  readonly ignoredKept: readonly string[];
}

function walk(
  root: string,
  prunes: readonly string[],
  gitignore: GitignoreMode = "auto",
  keep: ReadonlySet<string> = new Set(),
): Walked {
  const leaves: { path: string; full: string; stat: ReturnType<typeof lstatSync> }[] = [];
  const unreadable: { path: string; dir: string; reason: string }[] = [];

  const visit = (dir: string): void => {
    let names: string[];
    try {
      names = listNames(dir).sort();
    } catch (error) {
      if (error instanceof Unrunnable) throw error;
      if (dir === root) unrunnable(`cannot read ${dir}: ${(error as Error).message}`);
      unreadable.push({ path: relative(root, dir).split(sep).join("/"), dir, reason: (error as Error).message });
      return;
    }
    for (const name of names) {
      const full = join(dir, name);
      const path = relative(root, full).split(sep).join("/");
      if (isPruned(path, prunes)) continue;
      const stat = lstatSync(full, { throwIfNoEntry: false });
      if (!stat) continue;
      if (stat.isDirectory()) {
        visit(full);
        continue;
      }
      if (stat.isSymbolicLink() || stat.isFile()) leaves.push({ path, full, stat });
    }
  };

  const stat = statSync(root, { throwIfNoEntry: false });
  if (!stat?.isDirectory()) unrunnable(`not a directory: ${root}`);
  visit(root);
  const ignored =
    gitignore === "off"
      ? undefined
      : gitIgnored(root, [...leaves.map((leaf) => leaf.path), ...unreadable.map((entry) => entry.path)]);
  if (ignored === undefined && gitignore === "required") {
    unrunnable(`${root} is not a Git checkout, and the baseline it is measured against excluded git-ignored paths`);
  }
  for (const entry of unreadable) {
    if (!ignored?.has(entry.path)) unrunnable(`cannot read ${entry.dir}: ${entry.reason}`);
  }
  const entries = entryDictionary([]);
  const ignoredDropped: string[] = [];
  const ignoredKept: string[] = [];
  for (const { path, full, stat } of leaves) {
    if (keep.has(path) || !ignored?.has(path)) entries[path] = entryFor(full, stat);
    else ignoredDropped.push(path);
    if (keep.has(path) && ignored?.has(path)) ignoredKept.push(path);
  }
  return { entries, gitignore: ignored !== undefined, ignoredDropped, ignoredKept };
}

function sameEntry(a: Entry, b: Entry): boolean {
  if (a.t === "l") return b.t === "l" && a.d === b.d;
  return b.t === "f" && a.h === b.h && a.mode === b.mode;
}

function sameOmittedEntry(a: OmittedEntry, b: OmittedEntry): boolean {
  return a.t === b.t && a.mode === b.mode && a.h === b.h;
}

function delta<T>(
  baseline: Record<string, T>,
  current: Record<string, T>,
  same: (a: T, b: T) => boolean,
): Change[] {
  const changes: Change[] = [];
  for (const [path, entry] of Object.entries(current)) {
    const before = ownEntry(baseline, path);
    if (before === undefined) changes.push({ path, op: "added" });
    else if (!same(entry, before)) changes.push({ path, op: "modified" });
  }
  for (const path of Object.keys(baseline)) {
    if (!Object.hasOwn(current, path)) changes.push({ path, op: "deleted" });
  }
  return changes.sort((a, b) => a.path.localeCompare(b.path, "en"));
}

function normalizeSurface(surface: string, root: string, role = "surface"): string {
  const raw = rootRelativePath(surface, root);
  if (leavesRoot(raw)) unrunnable(`${role} outside the baseline root: ${surface}`);
  const normalized = raw.split(sep).join("/").replace(/\/+$/, "");

  return normalized === "." ? "" : normalized;
}

function inSurface(path: string, surfaces: readonly string[]): boolean {
  return surfaces.some((surface) => surface === "" || path === surface || path.startsWith(`${surface}/`));
}

function validMode(mode: unknown): boolean {
  return Number.isInteger(mode) && (mode as number) >= 0 && (mode as number) <= PERMISSION_MASK;
}

function validEntry(entry: Entry): boolean {
  if (entry?.t === "l") return typeof entry.d === "string";
  return entry?.t === "f" && typeof entry.h === "string" && validMode(entry.mode);
}

function validOmittedEntry(entry: OmittedEntry): boolean {
  if (!validMode(entry?.mode)) return false;
  if (entry.t === "f" || entry.t === "l") return typeof entry.h === "string" && /^[0-9a-f]{64}$/.test(entry.h);
  return ["d", "p", "s", "c", "b"].includes(entry.t);
}

function parseJsonFile(file: string, role: string): { readonly value: unknown; readonly digest: string } {
  try {
    const bytes = readFileSync(file);
    return { value: JSON.parse(bytes.toString("utf8")), digest: createHash("sha256").update(bytes).digest("hex") };
  } catch (error) {
    unrunnable(`cannot read ${role} ${file}: ${(error as Error).message}`);
  }
}

function readManifest(file: string): { readonly manifest: Manifest; readonly digest: string } {
  const { value, digest } = parseJsonFile(file, "manifest");
  const manifest = value as Manifest;
  if (
    manifest?.version !== MANIFEST_VERSION ||
    typeof manifest.root !== "string" ||
    typeof manifest.gitignore !== "boolean" ||
    !Array.isArray(manifest.prunes) ||
    !manifest.entries ||
    typeof manifest.entries !== "object" ||
    Array.isArray(manifest.entries) ||
    !Object.values(manifest.entries).every(validEntry)
  ) {
    unrunnable(`not a worktree-merge manifest: ${file} — recapture the baseline with version ${MANIFEST_VERSION}`);
  }
  return { manifest: { ...manifest, entries: entryDictionary(Object.entries(manifest.entries)) }, digest };
}

function readManifestOf(root: string, file: string): ReturnType<typeof readManifest> {
  const read = readManifest(file);
  if (read.manifest.root !== root) unrunnable(`the manifest measured ${read.manifest.root}, not ${root}`);
  return read;
}

function isTreePath(path: unknown): boolean {
  return typeof path === "string" && path !== "" && resolve("/", path) === `/${path}`;
}

function readSupplement(file: string): Supplement {
  const supplement = parseJsonFile(file, "supplement").value as Supplement;
  if (
    supplement?.version !== SUPPLEMENT_VERSION ||
    typeof supplement.manifest !== "string" ||
    !Array.isArray(supplement.excludes) ||
    !supplement.excludes.every(isTreePath) ||
    !supplement.entries ||
    typeof supplement.entries !== "object" ||
    Array.isArray(supplement.entries) ||
    !Object.keys(supplement.entries).every(isTreePath) ||
    !Object.values(supplement.entries).every(validOmittedEntry)
  ) {
    unrunnable(`not a worktree-merge supplement: ${file}`);
  }
  return { ...supplement, entries: entryDictionary(Object.entries(supplement.entries)) };
}

function jsonText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, jsonText(value));
}

function cmdBaseline(tree: string, out: string, rawPrunes: readonly string[]): string[] {
  const root = canonical(tree);
  const prunes = rawPrunes.map((prune) => normalizePrune(prune, root));
  const { entries, gitignore } = walk(root, prunes);
  const manifest: Manifest = { version: MANIFEST_VERSION, root, gitignore, prunes: [...prunes], entries };
  writeJson(out, manifest);
  return [`baseline ${root} -> ${out}`, `paths ${Object.keys(entries).length}`];
}

interface Measured {
  readonly current: Record<string, Entry>;
  readonly ignored: Record<string, Entry>;
  readonly ignoredKept: readonly string[];
}

interface Checked extends Measured {
  readonly root: string;
  readonly changes: readonly Change[];
  readonly divergentIgnored: readonly string[];
  readonly escapes: readonly Change[];
  readonly gitignore: boolean;
  readonly lines: readonly string[];
  readonly prunes: readonly string[];
  readonly surfaces: readonly string[];
}

function entriesAt(root: string, paths: readonly string[]): Record<string, Entry> {
  const entries = entryDictionary([]);
  for (const path of paths) {
    const entry = treeEntryAt(root, path);
    if (entry) entries[path] = entry;
  }
  return entries;
}

function measureWorktree(
  root: string,
  manifest: Manifest,
  { surfaces, prunes }: Pick<Checked, "surfaces" | "prunes">,
): Measured {
  const { entries: current, ignoredDropped, ignoredKept } = walk(
    root,
    prunes,
    manifest.gitignore ? "required" : "off",
    new Set(Object.keys(manifest.entries)),
  );
  const compared = root === manifest.root ? [] : ignoredDropped.filter((path) => inSurface(path, surfaces));
  return { current, ignored: entriesAt(root, compared), ignoredKept };
}

function checkWorktree(
  root: string,
  manifest: Manifest,
  surfaces: readonly string[],
  prunes: readonly string[],
): Checked {
  const allPrunes = [...manifest.prunes, ...prunes.map((prune) => normalizePrune(prune, manifest.root))];
  const normalized = surfaces.map((surface) => normalizeSurface(surface, manifest.root));
  const measured = measureWorktree(root, manifest, { surfaces: normalized, prunes: allPrunes });
  const { current, ignored } = measured;
  const baseline = entryDictionary(
    Object.entries(manifest.entries).filter(([path]) => !isPruned(path, allPrunes)),
  );
  const changes = delta(baseline, current, sameEntry);
  const divergent = delta(entriesAt(manifest.root, Object.keys(ignored)), ignored, sameEntry).map(({ path }) => path);
  const escapes = changes.filter((change) => !inSurface(change.path, normalized));
  const lines = changes.map((change) => `${change.op.padEnd(8)} ${change.path}${inSurface(change.path, normalized) ? "" : "  ESCAPE"}`);
  return {
    ...measured,
    root,
    changes,
    divergentIgnored: divergent,
    escapes,
    gitignore: manifest.gitignore,
    lines: [
      ...lines,
      ...divergent.map((path) => `ignored  ${path}  NOT MEASURED`),
      `delta ${changes.length} · escapes ${escapes.length}` +
        (divergent.length > 0 ? ` · ignored-divergent ${divergent.length}` : ""),
    ],
    prunes: allPrunes,
    surfaces: normalized,
  };
}

function cmdCheck(
  worktree: string,
  manifestFile: string,
  surfaces: readonly string[],
  prunes: readonly string[],
  out: string | undefined,
): string[] {
  const { manifest: reference } = readManifest(manifestFile);
  const checked = checkWorktree(canonical(worktree), reference, surfaces, prunes);
  if (checked.escapes.length > 0) {
    process.stdout.write(`${checked.lines.join("\n")}\n`);
    decided(`surface escape: ${checked.escapes.map((change) => change.path).join(", ")}`);
  }
  if (out === undefined) return [...checked.lines];
  const kept = new Set(checked.ignoredKept);
  const entries = entryDictionary(Object.entries(checked.current).filter(([path]) => !kept.has(path)));
  const manifest: Manifest = {
    version: MANIFEST_VERSION,
    root: checked.root,
    gitignore: checked.gitignore,
    prunes: [...new Set(checked.prunes)],
    entries,
  };
  writeJson(out, manifest);
  return [...checked.lines, `baseline ${checked.root} -> ${out}`, `paths ${Object.keys(entries).length}`];
}

function fileDigest(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const hash = createHash("sha256");
    const chunk = Buffer.allocUnsafe(HASH_CHUNK_BYTES);
    for (let size = readSync(fd, chunk); size > 0; size = readSync(fd, chunk)) hash.update(chunk.subarray(0, size));
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}

function linkDigest(path: string): string {
  return createHash("sha256").update(readlinkSync(path, { encoding: "buffer" })).digest("hex");
}

function omittedEntry(path: string, stat: ReturnType<typeof lstatSync>): OmittedEntry {
  const mode = stat.mode & PERMISSION_MASK;
  if (stat.isFile()) return { t: "f", h: fileDigest(path), mode };
  if (stat.isSymbolicLink()) return { t: "l", h: linkDigest(path), mode };
  if (stat.isDirectory()) return { t: "d", mode };
  if (stat.isFIFO()) return { t: "p", mode };
  if (stat.isSocket()) return { t: "s", mode };
  return { t: stat.isCharacterDevice() ? "c" : "b", mode };
}

function readOrRefuse<T>(path: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    unrunnable(`cannot measure ${path}: ${(error as Error).message}`);
  }
}

function readIfPresent<T>(path: string, read: () => T): T | undefined {
  return readOrRefuse(path, () => {
    try {
      return read();
    } catch (error) {
      if (lstatOrAbsent(path)) throw error;
      return undefined;
    }
  });
}

function omittedEntries(root: string, manifest: Manifest, excludes: readonly string[]): Record<string, OmittedEntry> {
  const entries = entryDictionary<OmittedEntry>([]);
  const list = (dir: string): Buffer[] => readdirSync(dir, { encoding: "buffer" }).sort();
  const visit = (dir: string, names: readonly Buffer[], prefix: string): void => {
    for (const bytes of names) {
      const name = nameIn(dir, bytes);
      const path = prefix + name;
      const full = join(dir, name);
      if (inSurface(path, excludes)) continue;
      const found = readIfPresent(full, () => {
        const stat = lstatSync(full);
        const inManifest = stat.isFile() && ownEntry(manifest.entries, path)?.t === "f";
        return {
          entry: inManifest ? undefined : omittedEntry(full, stat),
          children: stat.isDirectory() ? list(full) : [],
          mode: stat.mode,
        };
      });
      if (!found) continue;
      if (found.entry) entries[path] = found.entry;
      visit(full, found.children, `${path}/`);
      const after = readOrRefuse(full, () => lstatOrAbsent(full));
      if (!after) {
        for (const lost of Object.keys(entries)) if (inSurface(lost, [path])) delete entries[lost];
      } else if (after.mode !== found.mode) unrunnable(`cannot measure ${full}: its type or mode changed during the walk`);
    }
  };
  visit(root, readOrRefuse(root, () => list(root)), "");
  return entries;
}

function writeSupplement(file: string, manifestFile: string, supplement: Supplement): void {
  const text = jsonText(supplement);
  mkdirSync(dirname(file), { recursive: true });
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT);
  try {
    const { dev, ino } = fstatSync(fd, { bigint: true });
    if (`${dev}:${ino}` === statIdentity(manifestFile)) unrunnable(`--out is the manifest: ${file}`);
    ftruncateSync(fd);
    writeFileSync(fd, text);
  } finally {
    closeSync(fd);
  }
}

function cmdSupplement(tree: string, manifestFile: string, out: string, rawExcludes: readonly string[]): string[] {
  const root = canonical(tree);
  const { manifest, digest } = readManifestOf(root, manifestFile);
  const excludes = rawExcludes.map((exclude) => normalizePrune(exclude, root, "exclude"));
  const supplement: Supplement = {
    version: SUPPLEMENT_VERSION,
    manifest: digest,
    excludes,
    entries: omittedEntries(root, manifest, excludes),
  };
  writeSupplement(out, manifestFile, supplement);
  return [`supplement ${root} -> ${out}`, `paths ${Object.keys(supplement.entries).length}`];
}

function leadsOnlyToExclusions(path: string, entries: Record<string, OmittedEntry>, excludes: readonly string[]): boolean {
  const leads = (dir: string): boolean =>
    entries[dir].t === "d" && excludes.some((exclude) => exclude.startsWith(`${dir}/`));
  return leads(path) && Object.keys(entries).every((other) => !other.startsWith(`${path}/`) || leads(other));
}

function writeWhole(text: string): void {
  if (!fstatSync(1).isFile()) {
    process.stdout.write(text);
    return;
  }
  const bytes = Buffer.from(text);
  for (let written = 0; written < bytes.length;) written += writeSync(1, bytes, written);
}

function cmdVerify(tree: string, manifestFile: string, supplementFile: string): string[] {
  const root = canonical(tree);
  const { manifest, digest } = readManifestOf(root, manifestFile);
  const supplement = readSupplement(supplementFile);
  if (supplement.manifest !== digest) {
    unrunnable(`the supplement was not written for these manifest bytes: ${supplementFile}`);
  }
  const current = omittedEntries(root, manifest, supplement.excludes);
  const changes = delta(supplement.entries, current, sameOmittedEntry).filter(
    ({ op, path }) =>
      op !== "added" ||
      ownEntry(manifest.entries, path) !== undefined ||
      !leadsOnlyToExclusions(path, current, supplement.excludes),
  );
  const lines = changes.map((change) => `${change.op.padEnd(8)} ${change.path}`);
  writeWhole(`${[...lines, `delta ${changes.length}`].join("\n")}\n`);
  if (changes.length > 0) decided(`paths the manifest omits changed since ${supplementFile}: ${changes.length}`);
  return [];
}

type Listings = Map<string, ReadonlySet<string>>;

function listedExactly(full: string, listings: Listings): boolean {
  const dir = dirname(full);
  let names = listings.get(dir);
  if (!names) {
    names = new Set(readdirSync(dir));
    listings.set(dir, names);
  }
  return names.has(basename(full));
}

function blockingAncestor(root: string, path: string, listings?: Listings) {
  const parts = path.split("/");
  for (let depth = 1; depth < parts.length; depth += 1) {
    const ancestor = parts.slice(0, depth).join("/");
    const full = join(root, ancestor);
    const stat = lstatOrAbsent(full);
    if (!stat) return undefined;
    if (!stat.isDirectory() || (listings && !listedExactly(full, listings))) return { path: ancestor, stat };
  }
  return undefined;
}

function exactLeafAt(root: string, path: string, listings: Listings) {
  if (blockingAncestor(root, path, listings)) return undefined;
  const full = join(root, path);
  const leaf = leafAt(full);
  return leaf && listedExactly(full, listings) ? leaf : undefined;
}

function nativeSpelling(path: string): string | undefined {
  try {
    return realpathSync.native(path);
  } catch {
    return undefined;
  }
}

function liveExactLeafAt(physicalRoot: string, path: string) {
  const full = join(physicalRoot, path);
  const leaf = blockingAncestor(physicalRoot, path) ? undefined : leafAt(full);
  if (leaf?.isFile() && nativeSpelling(full) === full) return leaf;
  return exactLeafAt(physicalRoot, path, new Map());
}

function treeEntryAt(root: string, path: string): Entry | undefined {
  return blockingAncestor(root, path) === undefined ? entryAt(join(root, path)) : undefined;
}

function presentInTree(root: string, path: string): boolean {
  return blockingAncestor(root, path) === undefined && leafAt(join(root, path)) !== undefined;
}

function occupantAt(root: string, path: string): ReturnType<typeof lstatSync> | undefined {
  return blockingAncestor(root, path) === undefined ? lstatOrAbsent(join(root, path)) : undefined;
}

function replacementContents(root: string, path: string) {
  const leaves: string[] = [];
  const subdirectories: string[] = [];
  const visit = (rel: string): void => {
    const start = leaves.length;
    for (const name of listNames(join(root, rel))) {
      const child = `${rel}/${name}`;
      const stat = lstatSync(join(root, child), { throwIfNoEntry: false });
      if (!stat) continue;
      if (stat.isDirectory()) visit(child);
      else leaves.push(child);
    }
    if (rel === path) return;
    if (leaves.length === start) decided(`refusing ${path}: ${rel} is an empty subdirectory, nothing applied`);
    subdirectories.push(rel);
  };
  visit(path);
  return { leaves, subdirectories };
}

function blockerSpelling(root: string, path: string): string | undefined {
  const parts: string[] = [];
  for (const name of path.split("/")) {
    const dir = join(root, ...parts);
    const names = readdirSync(dir);
    if (names.includes(name)) {
      parts.push(name);
      continue;
    }
    const target = lstatSync(join(dir, name), { bigint: true });
    if (!target.isSymbolicLink()) {
      const actual = relative(realpathSync.native(dir), realpathSync.native(join(dir, name)));
      if (names.includes(actual)) {
        parts.push(actual);
        continue;
      }
    }
    const matches = names.filter((entry) => {
      const stat = lstatSync(join(dir, entry), { bigint: true });
      return stat.dev === target.dev && stat.ino === target.ino;
    });
    if (matches.length !== 1) return undefined;
    parts.push(matches[0]);
  }
  return parts.join("/");
}

function assertContained(shared: string, changes: readonly Change[]): void {
  const deleted = new Set(changes.filter((change) => change.op === "deleted").map((change) => change.path));
  const listings: Listings = new Map();
  for (const change of changes) {
    const ancestor = blockingAncestor(shared, change.path, listings);
    if (!ancestor) continue;
    if (ancestor.stat.isDirectory()) {
      decided(`refusing ${change.path}: ${ancestor.path} is spelled differently in the shared tree, nothing applied`);
    }
    if (deleted.has(ancestor.path)) continue;
    const spelling = blockerSpelling(shared, ancestor.path);
    if (spelling !== undefined && deleted.has(spelling)) continue;
    const reason = ancestor.stat.isSymbolicLink() ? "a symlink" : "not a directory";
    decided(`refusing ${change.path}: ${ancestor.path} is ${reason} in the shared tree, nothing applied`);
  }
}

interface LinkWalk {
  readonly target: string;
  readonly shared: string;
  readonly root: string;
  readonly rootId: string;
  readonly rootAncestors: ReadonlySet<string>;
  readonly rootIsFilesystemRoot: boolean;
  readonly expanding: { key: string; remaining: number; mirrored: string }[];
  readonly pending: string[];
  parent: string;
  inside: boolean;
  mirrored: string;
  mirroredDepth: number;
  seekingDepth: number;
  finalParentRemaining: number | undefined;
  expansions: number;
}

function mirrorLinkTarget(target: string, from: string, shared: string): string {
  if (!isAbsolute(target)) return target;
  const root = realpathSync.native(from);
  const rootId = statIdentity(root);
  const rootAncestors = ancestorIdentities(root);
  const rootIsFilesystemRoot = statIdentity(sep) === rootId;
  const walk: LinkWalk = {
    target,
    shared,
    root,
    rootId,
    rootAncestors,
    rootIsFilesystemRoot,
    expanding: [],
    pending: target.split(sep),
    parent: sep,
    inside: rootIsFilesystemRoot,
    mirrored: target,
    mirroredDepth: 0,
    seekingDepth: 0,
    finalParentRemaining: undefined,
    expansions: 0,
  };
  while (walk.pending.length) {
    const finished = stepLinkWalk(walk);
    if (finished !== undefined) return finished;
  }
  return walk.mirrored;
}

function stepLinkWalk(walk: LinkWalk): string | undefined {
  while (walk.expanding.at(-1)?.remaining === walk.pending.length) walk.expanding.pop();
  if (walk.expanding.length < walk.seekingDepth) walk.seekingDepth = 0;
  const part = walk.pending.shift();
  const isFinalParent = walk.pending.length === walk.finalParentRemaining;
  if (isFinalParent) walk.finalParentRemaining = undefined;
  if (!part || part === ".") return undefined;
  const path = part === ".." ? `${walk.parent}/..` : join(walk.parent, part);
  const stat = lstatOrStop(walk, part, path);
  if (stat?.isSymbolicLink()) return expandLink(walk, path);
  if (!stat?.isDirectory()) return walk.mirrored;
  enterDirectory(walk, path, part, isFinalParent);
  return undefined;
}

function lstatOrStop(walk: LinkWalk, part: string, path: string): ReturnType<typeof lstatOrAbsent> {
  try {
    return lstatOrAbsent(path);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && (error.code === "EACCES" || error.code === "EPERM"))) {
      throw error;
    }
    if (part === ".." || walk.pending.includes("..") || treesOverlap(walk.parent, walk.root)) throw error;
    return undefined;
  }
}

function expandLink(walk: LinkWalk, path: string): string | undefined {
  const key = `${statIdentity(walk.parent)}:${identity(path)}`;
  const loop = walk.expanding.find((alias) => alias.key === key);
  if (loop) {
    if (walk.pending.includes("..")) decided(`cannot locate symlink loop in ${walk.target}`);
    return walk.inside ? loop.mirrored : walk.mirrored;
  }
  walk.expansions += 1;
  if (walk.expansions > SYMLINK_EXPANSION_LIMIT) {
    decided(`cannot resolve ${walk.target} within ${SYMLINK_EXPANSION_LIMIT} symlink expansions`);
  }
  walk.expanding.push({ key, remaining: walk.pending.length, mirrored: walk.mirrored });
  const next = linkTarget(path);
  if (walk.inside && isAbsolute(next)) walk.seekingDepth = walk.expanding.length;
  else if (walk.seekingDepth > 0 && !isAncestorStep(walk, path)) walk.seekingDepth = 0;
  if (isAbsolute(next)) {
    walk.parent = sep;
    walk.inside = walk.rootIsFilesystemRoot;
  }
  walk.pending.unshift(...next.split(sep));
  return undefined;
}

function isAncestorStep(walk: LinkWalk, path: string): boolean {
  return walk.rootAncestors.has(statIdentity(walk.parent)) && isAncestorLink(path, walk.rootAncestors);
}

function enterDirectory(walk: LinkWalk, path: string, part: string, isFinalParent: boolean): void {
  const wasInside = walk.inside;
  walk.parent = realpathSync.native(path + sep);
  const suffix = suffixInTree(walk.parent, walk.rootId);
  walk.inside = suffix !== undefined;
  if (suffix === undefined) {
    if (walk.seekingDepth > 0 && part === "..") walk.seekingDepth = 0;
    if (wasInside && part === ".." && walk.expanding.length <= walk.mirroredDepth) {
      walk.finalParentRemaining = undefined;
      walk.mirrored = [walk.parent === sep ? "" : walk.parent, ...walk.pending].join(sep) || sep;
    }
    return;
  }
  const stayedInside = walk.seekingDepth > 0;
  walk.seekingDepth = 0;
  if ((!wasInside && !stayedInside) || isFinalParent) {
    const finalParent = walk.pending.lastIndexOf("..");
    walk.finalParentRemaining = finalParent < 0 ? undefined : walk.pending.length - 1 - finalParent;
    walk.mirrored = [walk.shared + suffix, ...walk.pending].join(sep);
    walk.mirroredDepth = walk.expanding.length;
  }
}

function parentUnsafe(root: string, path: string): boolean {
  return (
    !isInside(join(root, path), root) ||
    realpathSync.native(root) !== root ||
    blockingAncestor(root, path) !== undefined
  );
}

function checkedTarget(root: string, path: string): string {
  if (parentUnsafe(root, path)) throw new Error(`unsafe parent during incorporation of ${path}`);
  return join(root, path);
}

function clearDirectory(root: string, path: string, subdirectories: readonly string[]): void {
  const target = () => checkedTarget(root, path);
  const stat = lstatOrAbsent(target());
  if (!stat?.isDirectory()) return;
  for (const dir of subdirectories) rmdirSync(checkedTarget(root, dir));
  rmdirSync(target());
}

function pruneEmptied(shared: string, changes: readonly Change[], surfaces: readonly string[]): void {
  const candidates = new Set<string>();
  for (const change of changes) {
    if (change.op !== "deleted") continue;
    let dir = dirname(change.path);
    while (dir !== "." && dir !== sep && !candidates.has(dir) && inSurface(dir, surfaces)) {
      candidates.add(dir);
      dir = dirname(dir);
    }
  }
  for (const dir of [...candidates].sort((a, b) => b.split("/").length - a.split("/").length)) {
    try {
      if (!occupantAt(shared, dir)?.isDirectory() || readdirSync(join(shared, dir)).length > 0) continue;
    } catch {
      continue;
    }
    if (parentUnsafe(shared, dir)) throw new CleanupRefused(dir);
    try {
      rmdirSync(join(shared, dir));
    } catch {
      continue;
    }
  }
}

function applyTargets(worktree: string, into: string, manifest: Manifest): { from: string; shared: string } {
  const from = canonical(worktree);
  const shared = canonical(into);
  if (!statSync(shared, { throwIfNoEntry: false })?.isDirectory()) unrunnable(`not a directory: ${shared}`);
  if (shared !== manifest.root) unrunnable(`--into ${shared} is not the baseline's root ${manifest.root}`);
  if (treesOverlap(from, shared)) {
    unrunnable(`worktree ${from} and --into ${shared} must be disjoint trees`);
  }
  return { from, shared };
}

type Replacement = "deleted leaf" | readonly string[];

function planReplacements(shared: string, manifest: Manifest, checked: Checked) {
  const replacements = new Map<string, Replacement>();
  const renameSources = new Map<string, string>();
  const listings: Listings = new Map();
  const deletedPaths = new Set<string>();
  const plannedParents = new Set<string>();
  for (const change of checked.changes) {
    if (change.op === "deleted") {
      deletedPaths.add(change.path);
      continue;
    }
    for (let dir = dirname(change.path); dir !== "." && !plannedParents.has(dir); dir = dirname(dir)) {
      plannedParents.add(dir);
    }
  }
  const conflicts: Change[] = [];
  for (const change of checked.changes) {
    const before = ownEntry(manifest.entries, change.path);
    if (before !== undefined) {
      const leaf = exactLeafAt(shared, change.path, listings);
      if (!leaf || !sameEntry(before, entryFor(join(shared, change.path), leaf))) conflicts.push(change);
      continue;
    }

    const occupant = occupantAt(shared, change.path);
    if (occupant === undefined) continue;
    const spelling = blockerSpelling(shared, change.path);
    if (spelling === undefined) {
      conflicts.push(change);
      continue;
    }
    if (!occupant.isDirectory()) {
      const baseline = ownEntry(manifest.entries, spelling);
      if (!baseline || !deletedPaths.has(spelling)) {
        conflicts.push(change);
        continue;
      }
      renameSources.set(spelling, change.path);
      replacements.set(change.path, "deleted leaf");
      continue;
    }
    if (plannedParents.has(spelling)) {
      decided(`refusing ${change.path}: ${spelling} must remain a directory for another change, nothing applied`);
    }
    const { leaves, subdirectories } = replacementContents(shared, spelling);
    if (leaves.some((leaf) => !deletedPaths.has(leaf))) {
      conflicts.push(change);
      continue;
    }
    replacements.set(change.path, subdirectories);
  }
  if (conflicts.length === 0) return { replacements, renameSources };
  process.stdout.write(`${checked.lines.join("\n")}\n`);
  decided(
    `conflict, nothing applied — the shared tree no longer matches the baseline at: ${conflicts
      .map((change) => change.path)
      .join(", ")}`,
  );
}

function identity(path: string): string {
  const { dev, ino } = lstatSync(path, { bigint: true });
  return `${dev}:${ino}`;
}

interface DisplacementOwner {
  readonly receipt: string;
  readonly worktree: string;
  readonly into: string;
  readonly baseline: string;
}

interface Displacement {
  readonly original: string;
  readonly replacement: string | null;
  readonly held: string;
  readonly parent: string;
  readonly directory: string;
  readonly source: string;
  readonly entry: Entry;
}

function reserveDisplacement(owner: DisplacementOwner, details: Displacement) {
  const file = owner.receipt + ".pending";
  const { record, data } = writeExclusively(file, (record) => JSON.stringify({ ...owner, ...details, record }) + "\n");
  const verify = () => {
    if (identity(file) !== record || readFileSync(file, "utf8") !== data) {
      throw new Error(`displacement record changed: ${file}`);
    }
  };
  return { verify, file };
}

function writeExclusively(file: string, content: (record: string) => string): { record: string; data: string } {
  mkdirSync(dirname(file), { recursive: true });
  const fd = openSync(file, "wx", 0o600);
  let record: string | undefined;
  try {
    const { dev, ino } = fstatSync(fd, { bigint: true });
    record = `${dev}:${ino}`;
    const data = content(record);
    writeFileSync(fd, data);
    fsyncSync(fd);
    return { record, data };
  } catch (error) {
    try {
      if (record === undefined) {
        const { dev, ino } = fstatSync(fd, { bigint: true });
        record = `${dev}:${ino}`;
      }
      if (identity(file) === record) unlinkSync(file);
    } catch {}
    throw error;
  } finally {
    closeSync(fd);
  }
}

type PendingDisplacement = ReturnType<typeof reserveDisplacement>;

interface Holding {
  readonly original: () => string;
  readonly held: () => string;
  readonly directory: () => string;
  readonly conflict: string;
  readonly preserved: string;
}

function afterFailure(failure: Error | undefined, step: () => void): void {
  try {
    step();
  } catch (error) {
    if (failure === undefined) throw error;
    throw new Error(`${failure.message}; ${(error as Error).message}`);
  }
}

function restoreHeld({ original, held, conflict, preserved }: Holding, pending: PendingDisplacement): void {
  try {
    pending.verify();
    if (lstatOrAbsent(original())) throw new Error(conflict);
    if (lstatSync(held()).isSymbolicLink()) symlinkSync(linkTarget(held()), original());
    else linkSync(held(), original());
  } catch (error) {
    throw new Error(`restoration failed: ${(error as Error).message}, ${preserved}`);
  }
}

function disposeHeld(
  { held, directory, preserved }: Holding,
  state: "empty" | "held",
  pending: PendingDisplacement | undefined,
): void {
  if (state === "held") {
    try {
      pending?.verify();
      unlinkSync(held());
    } catch (error) {
      throw new Error(`${(error as Error).message}, ${preserved}`);
    }
  }
  rmdirSync(directory());
  if (pending) {
    pending.verify();
    unlinkSync(pending.file);
  }
}

function displaceEntry(
  root: string,
  owner: DisplacementOwner,
  { path, entry: baseline, replacement }: { path: string; entry: Entry; replacement: string | null },
): void {
  assertBaselineMatch(root, path, baseline);
  const original = () => checkedTarget(root, path);
  const conflict = `shared entry changed during incorporation of ${path}`;
  const presentOrConflict = <T>(read: () => T): T => {
    try {
      return read();
    } catch (error) {
      if (isAbsentPathError(error)) throw new Error(conflict);
      throw error;
    }
  };
  const parent = presentOrConflict(() => identity(dirname(original())));
  const directory = presentOrConflict(() => mkdtempSync(join(dirname(original()), ".worktree-merge-")));
  const directoryId = presentOrConflict(() => identity(directory));
  const temporary = relative(root, directory);
  const heldPath = join(temporary, basename(path));
  const holdingDirectory = () => {
    const target = checkedTarget(root, temporary);
    if (presentOrConflict(() => identity(dirname(target)) !== parent || identity(target) !== directoryId)) {
      throw new Error(conflict);
    }
    return target;
  };
  const held = () => join(holdingDirectory(), basename(path));
  const holding: Holding = {
    original, held, directory: holdingDirectory, conflict, preserved: `preserved at ${join(root, heldPath)}`,
  };
  let state: "empty" | "held" = "empty";
  let pending: PendingDisplacement | undefined;
  let failure: Error | undefined;
  try {
    const sourceId = presentOrConflict(() => identity(original()));
    pending = reserveDisplacement(owner, {
      original: path, replacement, held: heldPath, parent, directory: directoryId, source: sourceId, entry: baseline,
    });
    pending.verify();
    presentOrConflict(() => {
      const entry = entryAt(original());
      const destination = held();
      const source = original();
      if (!entry || !sameEntry(entry, baseline) || identity(source) !== sourceId ||
          lstatOrAbsent(destination) || !liveExactLeafAt(root, path)) throw new Error(conflict);
      renameSync(source, destination);
    });
    state = "held";
    const displaced = entryAt(held());
    if (!displaced || !sameEntry(displaced, baseline) || identity(held()) !== sourceId) throw new Error(conflict);
  } catch (error) {
    failure = error as Error;
  }
  if (failure && state === "held" && pending) {
    const reserved = pending;
    afterFailure(failure, () => restoreHeld(holding, reserved));
  }
  afterFailure(failure, () => disposeHeld(holding, state, pending));
  if (failure) throw failure;
}

function assertBaselineMatch(root: string, path: string, before: Entry): void {
  const full = checkedTarget(root, path);
  const leaf = liveExactLeafAt(root, path);
  if (!leaf || !sameEntry(before, entryFor(full, leaf))) {
    throw new Error(`shared entry changed during incorporation of ${path}`);
  }
}

function incorporate(
  checked: Checked,
  manifest: Manifest,
  destination: { shared: string; physicalRoot: string; owner: DisplacementOwner },
  { replacements, renameSources }: ReturnType<typeof planReplacements>,
): Error | undefined {
  const { shared, physicalRoot } = destination;
  const ordered = [
    ...checked.changes.filter((change) => change.op === "deleted"),
    ...checked.changes.filter((change) => change.op !== "deleted"),
  ];
  try {
    for (const change of ordered) {
      const before = ownEntry(manifest.entries, change.path);
      if (before !== undefined) {
        displaceEntry(physicalRoot, destination.owner, {
          path: change.path,
          entry: before,
          replacement: renameSources.get(change.path) ?? (change.op === "deleted" ? null : change.path),
        });
      }
      if (change.op === "deleted") continue;
      const target = () => checkedTarget(physicalRoot, change.path);
      const source = join(checked.root, change.path);
      const stat = lstatSync(source);
      const replacement = replacements.get(change.path);
      if (before === undefined) {
        mkdirSync(dirname(target()), { recursive: true });
        if (replacement !== undefined && replacement !== "deleted leaf") {
          clearDirectory(physicalRoot, change.path, replacement);
        }
      }
      if (stat.isSymbolicLink()) {
        symlinkSync(mirrorLinkTarget(linkTarget(source), checked.root, shared), target());
        continue;
      }
      const mode = stat.mode & PERMISSION_MASK;
      const fd = openSync(target(), "wx", mode);
      try {
        writeFileSync(fd, readFileSync(source));
        fchmodSync(fd, mode);
      } finally {
        closeSync(fd);
      }
    }
    pruneEmptied(physicalRoot, checked.changes, checked.surfaces);
  } catch (error) {
    return error as Error;
  }
  return undefined;
}

interface Verified {
  readonly landed: readonly Change[];
  readonly missed: readonly Change[];
  readonly drifted: readonly string[];
}

function splitVerified({ from, shared }: ApplyTargets, checked: Checked, manifest: Manifest): Verified {
  const landed: Change[] = [];
  const missed: Change[] = [];
  const { current: worktreeEntries, ignored } = measureWorktree(from, manifest, checked);
  const drifted = [
    ...delta(checked.current, worktreeEntries, sameEntry),
    ...delta(checked.ignored, ignored, sameEntry),
  ].map(({ path }) => path);
  const listings: Listings = new Map();
  for (const change of checked.changes) {
    const leaf = exactLeafAt(shared, change.path, listings);
    if (change.op === "deleted") {
      (leaf ? missed : landed).push(change);
      continue;
    }
    const full = join(shared, change.path);
    const undecodable = leaf?.isSymbolicLink() && !isUtf8(readlinkSync(full, { encoding: "buffer" }));
    const actual = leaf && !undecodable ? entryFor(full, leaf) : undefined;
    const written = ownEntry(worktreeEntries, change.path);
    const expected: Entry | undefined =
      written?.t === "l" ? { t: "l", d: mirrorLinkTarget(written.d, from, shared) } : written;
    (expected && actual && sameEntry(expected, actual) ? landed : missed).push(change);
  }
  return { landed, missed, drifted };
}

function reportLanded(lines: readonly string[], landed: readonly Change[]): void {
  process.stdout.write(`${lines.join("\n")}\n`);
  if (landed.length > 0) process.stdout.write(`${landed.map((change) => `landed   ${change.path}`).join("\n")}\n`);
}

function isInTree(path: string, treeIds: readonly string[]): boolean {
  return treeIds.some((id) => suffixInTree(path, id) !== undefined);
}

function assertOutsideTrees(path: string, treeIds: readonly string[], label: string): void {
  const seen = new Set<string>();
  let current = path;
  for (;;) {
    for (let ancestor = dirname(current); ; ) {
      try {
        const resolved = realpathSync.native(ancestor);
        if (isInTree(resolved, treeIds)) {
          unrunnable(`${label} must be outside the worktree and --into trees: ${path}`);
        }
      } catch (error) {
        if (!isAbsentPathError(error)) throw error;
        const component = ancestor.replace(/\/+$/, "");
        if (lstatOrAbsent(component)?.isSymbolicLink()) unrunnable(`cannot resolve symlink: ${component}`);
      }
      const parent = dirname(ancestor);
      if (parent === ancestor) break;
      ancestor = parent;
    }

    try {
      const resolved = realpathSync.native(current);
      if (isInTree(resolved, treeIds)) {
        unrunnable(`${label} must be outside the worktree and --into trees: ${path}`);
      }
      return;
    } catch (error) {
      if (!isAbsentPathError(error) && !(error instanceof Error && "code" in error && error.code === "ELOOP")) {
        throw error;
      }
      if (!lstatOrAbsent(current)?.isSymbolicLink()) return;
      const key = identity(current);
      if (seen.has(key)) return;
      seen.add(key);
      current = resolve(realpathSync.native(dirname(current)), linkTarget(current));
    }
  }
}

interface ApplyOptions {
  worktree: string;
  manifestFile: string;
  into: string;
  surfaces: readonly string[];
  receiptFile: string;
  prunes: readonly string[];
  sharedPaths: readonly string[];
}

interface ApplyTargets {
  from: string;
  shared: string;
  receiptPath: string;
}

function assertReceiptUnclaimed(receiptPath: string, treeIds: readonly string[]): void {
  for (const [path, label] of [
    [receiptPath, "--receipt"],
    [`${receiptPath}.pending`, "--receipt .pending"],
  ] as const) {
    assertOutsideTrees(path, treeIds, label);
  }
  for (const path of [receiptPath, receiptPath + ".pending"]) {
    if (lstatOrAbsent(path)) decided(`existing incorporation evidence at ${path}, nothing applied`);
  }
  const parent = dirname(receiptPath);
  try {
    mkdirSync(parent, { recursive: true });
    accessSync(parent, constants.W_OK);
  } catch (error) {
    unrunnable(`--receipt parent is not a writable directory: ${parent} (${(error as Error).message})`);
  }
}

function verifiedLanding(
  checked: Checked,
  copyFailure: Error | undefined,
  targets: ApplyTargets,
  manifest: Manifest,
): readonly Change[] {
  let split: Verified | undefined;
  let verifyFailure: string | undefined;
  try {
    split = splitVerified(targets, checked, manifest);
  } catch (error) {
    verifyFailure = `cannot verify the incorporation: ${(error as Error).message}`;
  }
  if (split === undefined) {
    process.stdout.write(`${checked.lines.join("\n")}\n`);
    decided(
      `incorporation did not verify (${[copyFailure?.message, verifyFailure].filter((failure) => failure !== undefined).join("; ")}), ` +
        "no receipt written; which paths landed cannot be computed — " +
        "restore the shared tree from the pre-unit capture in full",
    );
  }
  const { landed, missed, drifted } = split;
  if (missed.length === 0 && drifted.length === 0 && copyFailure instanceof CleanupRefused) {
    reportLanded(checked.lines, landed);
    decided(`cleanup refused at ${copyFailure.dir} (unsafe parent), no receipt written; landed ${landed.length}`);
  }
  const failures = copyFailure === undefined ? [] : [copyFailure.message];
  if (drifted.length > 0) failures.push(`the worktree changed during the copy: ${drifted.join(", ")}`);
  if (missed.length > 0 || failures.length > 0) {
    reportLanded(checked.lines, landed);
    decided(
      `incorporation did not verify${failures.length === 0 ? "" : ` (${failures.join("; ")})`}, ` +
        `no receipt written; landed ${landed.length}, did not land ${missed.length}: ` +
        missed.map((change) => change.path).join(", "),
    );
  }
  return landed;
}

function writeReceipt(
  checked: Checked,
  outcome: { landed: readonly Change[]; handed: readonly Change[] },
  { from, shared, receiptPath }: ApplyTargets,
): string[] {
  const receipt: Receipt = {
    version: RECEIPT_VERSION,
    worktree: from,
    into: shared,
    verified: true,
    applied: checked.changes,
  };
  const lines = [...checked.lines, ...outcome.handed.map((change) => `shared   ${change.path}`)];
  try {
    writeExclusively(receiptPath, () => jsonText(receipt));
  } catch (error) {
    reportLanded(lines, outcome.landed);
    decided(`incorporation verified, receipt not written: ${(error as Error).message}`);
  }
  return [
    ...lines,
    `applied ${checked.changes.length} · verified`,
    `receipt ${receiptPath}`,
  ];
}

function cmdApply({ worktree, manifestFile, into, surfaces, receiptFile, prunes, sharedPaths }: ApplyOptions): string[] {
  const { manifest } = readManifest(manifestFile);
  const { from, shared } = applyTargets(worktree, into, manifest);
  const physicalRoot = realpathSync.native(shared);
  const targets: ApplyTargets = { from, shared, receiptPath: resolve(receiptFile) };
  assertReceiptUnclaimed(targets.receiptPath, [statIdentity(from), statIdentity(shared)]);
  const declared = new Set(
    sharedPaths.map((path) => {
      const normalized = normalizeSurface(path, manifest.root, "shared path");
      if (normalized === "") unrunnable(`shared path covers the whole tree: ${path}`);
      return normalized;
    }),
  );

  const measured = checkWorktree(from, manifest, surfaces, prunes);
  if (measured.escapes.length > 0) {
    process.stdout.write(`${measured.lines.join("\n")}\n`);
    decided(`surface escape, nothing applied: ${measured.escapes.map((change) => change.path).join(", ")}`);
  }
  const handed = measured.changes.filter((change) => declared.has(change.path));
  const checked: Checked = { ...measured, changes: measured.changes.filter((change) => !declared.has(change.path)) };

  if (checked.divergentIgnored.length > 0) {
    process.stdout.write(`${checked.lines.join("\n")}\n`);
    decided(
      "git-ignored paths inside the surface differ between the trees and cannot be incorporated, " +
        `nothing applied: ${checked.divergentIgnored.join(", ")}` +
        " — a unit's own build output under its surface takes --prune <path> at the baseline",
    );
  }
  const replacements = planReplacements(shared, manifest, checked);
  assertContained(shared, checked.changes);
  for (const change of checked.changes) {
    const entry = ownEntry(checked.current, change.path);
    if (entry?.t === "l") mirrorLinkTarget(entry.d, from, shared);
  }

  const owner = {
    receipt: targets.receiptPath, worktree: from, into: shared,
    baseline: createHash("sha256").update(JSON.stringify(manifest)).digest("hex"),
  };
  const copyFailure = incorporate(checked, manifest, { shared, physicalRoot, owner }, replacements);
  const landed = verifiedLanding(checked, copyFailure, targets, manifest);
  return writeReceipt(checked, { landed, handed }, targets);
}

function checkoutHolding(target: string): string | undefined {
  try {
    const top = execFileSync("git", ["-C", target, "rev-parse", "--show-toplevel"], {
      stdio: "pipe",
      encoding: "utf8",
    }).trim();
    return top === "" ? undefined : top;
  } catch (error) {
    const stderr = String((error as { stderr?: Buffer }).stderr ?? "").trim();
    if (/not a git repository/i.test(stderr)) return undefined;
    unrunnable(`cannot tell whether ${target} sits inside a checkout: ${stderr || (error as Error).message}`);
  }
}

function removeTree(target: string, repo: string): void {
  const gitEntry = lstatOrAbsent(join(target, ".git"));
  if (gitEntry?.isDirectory()) {
    decided(`refusing to remove ${target}: it holds a .git directory, so it is a checkout, not a worktree`);
  }
  if (gitEntry?.isFile()) {
    try {
      execFileSync("git", ["-C", repo, "worktree", "remove", "--force", target], { stdio: "pipe" });
    } catch (error) {
      const stderr = String((error as { stderr?: Buffer }).stderr ?? "").trim();
      decided(`git worktree remove refused ${target}${stderr ? `: ${stderr}` : ""}`);
    }
    return;
  }

  const holding = checkoutHolding(target);
  if (holding !== undefined) {
    decided(
      `refusing to remove ${target}: it sits inside the ${holding} checkout and carries no worktree ` +
        `pointer, so it is repository content, not a coordinator worktree`,
    );
  }
  rmSync(target, { recursive: true, force: true });
}

function cmdRemove(worktree: string, receiptFile: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(resolve(receiptFile), "utf8"));
  } catch {
    decided(`no readable receipt at ${resolve(receiptFile)} — nothing proves this worktree's work landed`);
  }
  const receipt = parsed as Receipt;
  if (
    receipt?.version !== RECEIPT_VERSION ||
    !Array.isArray(receipt.applied) ||
    typeof receipt.worktree !== "string" ||
    typeof receipt.into !== "string"
  ) {
    decided(`not a worktree-merge receipt: ${resolve(receiptFile)}`);
  }
  if (receipt.verified !== true) decided(`receipt records an unverified incorporation: ${resolve(receiptFile)}`);
  const target = canonical(worktree);
  if (receipt.worktree !== target) {
    decided(`receipt is for ${receipt.worktree}, not ${target}`);
  }

  let shared: string | undefined;
  try {
    shared = realpathSync.native(receipt.into);
  } catch (error) {
    if (!isAbsentPathError(error)) throw error;
  }
  if (shared !== undefined && treesOverlap(target, shared)) {
    decided(`refusing to remove ${target}: worktree and receipt destination ${receipt.into} must be disjoint trees`);
  }

  const listings: Listings = new Map();
  const lost = receipt.applied.filter((change) => {
    const present = exactLeafAt(receipt.into, change.path, listings) !== undefined;
    return change.op === "deleted" ? present : !present;
  });
  if (lost.length > 0) decided(`applied paths are no longer as recorded: ${lost.map((change) => change.path).join(", ")}`);

  removeTree(target, receipt.into);
  return [`removed ${target}`];
}

function cmdDiscard(worktree: string): string[] {
  const target = canonical(worktree);
  if (!statSync(target, { throwIfNoEntry: false })?.isDirectory()) unrunnable(`not a directory: ${target}`);
  const gitFile = join(target, ".git");
  const pointer = leafAt(gitFile)?.isFile() ? readFileSync(gitFile, "utf8") : "";
  const checkout = /^gitdir: (.+?)\/\.git\/worktrees\/[^/\n]+\s*$/m.exec(pointer)?.[1];
  removeTree(target, checkout ? resolve(target, checkout) : target);
  return [`discarded ${target}`];
}

function gitBytes(root: string, args: readonly string[]): Buffer {
  try {
    return execFileSync("git", ["-C", root, ...args], { stdio: "pipe", maxBuffer: Infinity });
  } catch (error) {
    const stderr = String((error as { stderr?: Buffer }).stderr ?? "").trim();
    unrunnable(`git ${args.join(" ")} failed in ${root}: ${stderr || (error as Error).message}`);
  }
}

function nulList(bytes: Buffer): string[] {
  return bytes.toString("utf8").split("\0").filter((record) => record !== "");
}

function blobId(format: string, bytes: Buffer): string {
  return createHash(format).update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

function namedExactly(root: string, path: string, listings: Map<string, readonly string[]>): boolean {
  let dir = root;
  for (const name of path.split("/")) {
    let names = listings.get(dir);
    if (names === undefined) {
      try {
        names = readdirSync(dir).map((entry) => entry.normalize("NFC"));
      } catch {
        return true;
      }
      listings.set(dir, names);
    }
    if (!names.includes(name.normalize("NFC"))) return false;
    dir = join(dir, name);
  }
  return true;
}

function cmdIndex(tree: string, manifestFile: string, bases: readonly string[]): string[] {
  const root = canonical(tree);
  const top = checkoutHolding(root);
  if (top === undefined || canonical(top) !== root) unrunnable(`${root} is not the top level of a Git checkout`);
  const { manifest } = readManifestOf(root, manifestFile);
  if (!manifest.gitignore) unrunnable(`the manifest measured ${root} without its git-ignore filter`);

  const format = gitBytes(root, ["rev-parse", "--show-object-format"]).toString("utf8").trim();
  const index = new Map<string, { readonly mode: string; readonly id: string }>();
  for (const record of nulList(gitBytes(root, ["ls-files", "-s", "-z"]))) {
    const tab = record.indexOf("\t");
    const [mode, id, stage] = record.slice(0, tab).split(" ");
    const path = record.slice(tab + 1);
    if (stage !== "0") decided(`the index holds an unmerged path: ${path}`);
    index.set(path, { mode, id });
  }
  const intentToAdd = new Set(nulList(gitBytes(root, ["diff-files", "-z", "--name-only", "--diff-filter=A"])));

  const problems: string[] = [];
  for (const [path, { mode, id }] of index) {
    const measured = ownEntry(manifest.entries, path);
    if (intentToAdd.has(path)) problems.push(`intent-to-add path the commit would omit: ${path}`);
    else if (isPruned(path, manifest.prunes)) problems.push(`pruned path in the index: ${path}`);
    else if (measured === undefined) problems.push(`index path the manifest never measured: ${path}`);
    else {
      const full = join(root, ...path.split("/"));
      const stat = leafAt(full);
      if (!stat) {
        problems.push(`index path missing from the tree: ${path}`);
        continue;
      }
      const bytes = stat.isSymbolicLink() ? Buffer.from(linkTarget(full)) : readFileSync(full);
      const here: Entry = stat.isSymbolicLink() ? { t: "l", d: bytes.toString("utf8") } : fileEntry(bytes, stat.mode);
      const hereMode = here.t === "l" ? "120000" : here.mode & OWNER_EXEC ? "100755" : "100644";
      if (!sameEntry(here, measured)) problems.push(`tree changed since the manifest: ${path}`);
      else if (mode !== hereMode || id !== blobId(format, bytes)) problems.push(`index differs from the measured bytes: ${path}`);
    }
  }
  for (const path of Object.keys(manifest.entries)) {
    if (!index.has(path)) problems.push(`measured path absent from the index: ${path}`);
  }
  const listings = new Map<string, readonly string[]>();
  for (const base of bases) {
    for (const path of nulList(gitBytes(root, ["ls-tree", "-r", "-z", "--name-only", base, "--"]))) {
      if (isPruned(path, manifest.prunes)) problems.push(`pruned path tracked in ${base}: ${path}`);
      else if (!index.has(path) && presentInTree(root, path) && namedExactly(root, path, listings)) {
        problems.push(`deleted from the index but present in the tree: ${path}`);
      }
    }
  }
  if (problems.length > 0) decided([...new Set(problems)].join("\n"));
  return [`index ${root}`, `paths ${index.size} · matches ${manifestFile}`];
}

interface Args {
  readonly command: string;
  readonly positional: string;
  readonly values: Record<string, string[]>;
}

const REPEATABLE = new Set(["--surface", "--shared", "--prune", "--base", "--exclude"]);
const SINGLE = new Set(["--out", "--baseline", "--into", "--receipt", "--supplement"]);

const COMMAND_OPTIONS: Record<string, readonly string[]> = {
  baseline: ["--out", "--prune"],
  check: ["--baseline", "--surface", "--prune", "--out"],
  apply: ["--baseline", "--into", "--surface", "--receipt", "--shared", "--prune"],
  remove: ["--receipt"],
  discard: [],
  index: ["--baseline", "--base"],
  supplement: ["--baseline", "--out", "--exclude"],
  verify: ["--baseline", "--supplement"],
};

function parseArgs(argv: readonly string[]): Args {
  const [command, ...rest] = argv;
  if (!command) unrunnable(USAGE);
  const allowed = COMMAND_OPTIONS[command];
  if (!allowed) unrunnable(`unknown command ${command}\n${USAGE}`);
  const values: Record<string, string[]> = {};
  const positionals: string[] = [];
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }
    if (!REPEATABLE.has(token) && !SINGLE.has(token)) unrunnable(`unknown option ${token}\n${USAGE}`);
    if (!allowed.includes(token)) unrunnable(`${command} does not take ${token}\n${USAGE}`);
    const value = rest[i + 1];
    if (!value || value.startsWith("--")) unrunnable(`${token} takes a value\n${USAGE}`);
    if (SINGLE.has(token) && values[token]) unrunnable(`${token} given twice\n${USAGE}`);
    (values[token] ??= []).push(value);
    i += 1;
  }
  if (positionals.length !== 1) unrunnable(`${command} takes exactly one path argument\n${USAGE}`);
  return { command, positional: positionals[0], values };
}

function one(args: Args, option: string): string {
  const value = args.values[option]?.[0];
  if (!value) unrunnable(`${args.command} requires ${option}\n${USAGE}`);
  return value;
}

function many(args: Args, option: string, required: boolean): string[] {
  const values = args.values[option] ?? [];
  if (required && values.length === 0) unrunnable(`${args.command} requires at least one ${option}\n${USAGE}`);
  return values;
}

function main(argv: readonly string[]): string[] {
  const args = parseArgs(argv);
  const prunes = many(args, "--prune", false);
  switch (args.command) {
    case "baseline":
      return cmdBaseline(args.positional, one(args, "--out"), prunes);
    case "check":
      return cmdCheck(
        args.positional,
        one(args, "--baseline"),
        many(args, "--surface", true),
        prunes,
        args.values["--out"]?.[0],
      );
    case "apply":
      return cmdApply({
        worktree: args.positional,
        manifestFile: one(args, "--baseline"),
        into: one(args, "--into"),
        surfaces: many(args, "--surface", true),
        receiptFile: one(args, "--receipt"),
        prunes,
        sharedPaths: many(args, "--shared", false),
      });
    case "remove":
      return cmdRemove(args.positional, one(args, "--receipt"));
    case "discard":
      return cmdDiscard(args.positional);
    case "index":
      return cmdIndex(args.positional, one(args, "--baseline"), many(args, "--base", false));
    case "supplement":
      return cmdSupplement(args.positional, one(args, "--baseline"), one(args, "--out"), many(args, "--exclude", false));
    case "verify":
      return cmdVerify(args.positional, one(args, "--baseline"), one(args, "--supplement"));

    default:
      unrunnable(`unknown command ${args.command}\n${USAGE}`);
  }
}

process.stderr.on("error", () => {});
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE" || error.code === "ENOTCONN") return;
  process.stderr.write(`worktree-merge failed: ${error.message}\n`);
  const command = process.argv[2];
  const escaped = command === "check" && process.exitCode === 1;
  process.exitCode = escaped || ["apply", "remove", "discard"].includes(command) ? 1 : 2;
});

try {
  const lines = main(process.argv.slice(2));
  if (lines.length > 0) process.stdout.write(`${lines.join("\n")}\n`);
} catch (error) {
  if (error instanceof Refused) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  } else if (error instanceof Unrunnable) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  } else {
    process.stderr.write(`worktree-merge failed: ${(error as Error).message}\n`);
    process.exitCode = 2;
  }
}
