#!/usr/bin/env node
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

type Fields = Record<string, string | number>;
type ObjectFields = Record<string, unknown>;
type Notice = (reason: string) => void;
type Execute = (args: string[], options: { timeout: number; maxBuffer: number; signal?: AbortSignal }) => Promise<string>;

const record = (value: unknown): ObjectFields =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as ObjectFields : {};
const string = (value: unknown) => typeof value === "string" && value.length > 0 ? value : null;
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const cmp = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const timeCompare = (a: string, b: string) => cmp(a.slice(0, -1), b.slice(0, -1));
const loginOf = (value: unknown) => string(record(value).login);
const sameLogin = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function instant(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const parts = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d+))?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!parts) return null;
  const day = new Date(parts[1] + "T00:00:00Z");
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || !Number.isFinite(+day) || day.toISOString().slice(0, 10) !== parts[1]) return null;
  return new Date(ms).toISOString().slice(0, -1) + (parts[3] ?? "").slice(3).replace(/0+$/, "") + "Z";
}

export function reportWindow(value: string, cutoff = new Date().toISOString()) {
  const since = instant(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + "T00:00:00Z" : value);
  const until = instant(cutoff);
  if (!since || !until || timeCompare(since, until) > 0) throw new Exit(2, "invalid or future --since date or instant");
  return { since, until };
}

type Window = ReturnType<typeof reportWindow>;
export const inWindow = (time: string, window: Window) =>
  timeCompare(time, window.since) >= 0 && timeCompare(time, window.until) < 0;

class Exit extends Error {
  code: number;
  constructor(code: number, message: string) { super(message); this.code = code; }
}

const infoFields = "pageInfo { hasNextPage endCursor }";
const commitFields = `oid committedDate parents(first:100) { totalCount ${infoFields} nodes { oid } }`;
const viewerQuery = "query Viewer { viewer { login } }";
const searchQuery = `query Search($q:String!, $cursor:String) {
  search(type:ISSUE, query:$q, first:100, after:$cursor) {
    totalCount:issueCount ${infoFields} nodes { ... on PullRequest { id number repository { nameWithOwner } } }
  }
}`;
const sections = {
  reviews: `reviews(first:100, after:$cursor) { totalCount ${infoFields} nodes {
    id author { login } body state submittedAt commit { ${commitFields} } comments(first:1) { totalCount }
  } }`,
  reviewThreads: `reviewThreads(first:100, after:$cursor) { totalCount ${infoFields} nodes {
    id path line originalLine diffSide subjectType comments(first:1) { nodes {
      id author { login __typename } state body publishedAt createdAt draftedAt url
      originalCommit { ${commitFields} } pullRequestReview { id }
    } }
  } }`,
  commits: `commits(first:100, after:$cursor) { totalCount ${infoFields} nodes { commit { ${commitFields} } } }`,
  dismissals: `dismissals:timelineItems(first:100, after:$cursor, itemTypes:[REVIEW_DISMISSED_EVENT]) {
    filteredCount ${infoFields} nodes { ... on ReviewDismissedEvent { id previousReviewState review { id } } }
  }`,
};

type Section = keyof typeof sections;
function pullQuery(section?: Section) {
  const selection = section ? sections[section] : `id number url author { login } additions deletions baseRefOid headRefOid
    ${sections.reviews} ${sections.reviewThreads} ${sections.commits}`;
  return `query Pull${section ?? ""}($owner:String!, $repo:String!, $number:Int!, $cursor:String) {
    repository(owner:$owner, name:$repo) { pullRequest(number:$number) { ${selection} } }
  }`;
}

const compareFields = "{total_commits: .total_commits, commits: [.commits[] | " +
  "{oid: .sha, committedDate: .commit.committer.date, parents: [.parents[].sha]}]}";

const executeGh: Execute = (args, options) => new Promise((resolve, reject) => {
  execFile("gh", args, { ...options, encoding: "utf8" }, (error, stdout) => {
    if (error) {
      if (!error.killed && typeof error.code === "number" && error.code > 0) {
        try {
          const response = JSON.parse(stdout);
          if (response.data && response.errors?.length) return resolve(stdout);
        } catch {}
      }
      const reason = error.code === "ENOENT" ? "gh executable missing" : error.killed ? "gh timed out" : "gh request failed";
      reject(new Error(reason));
    } else resolve(stdout);
  });
});

export class Reader {
  private execute: Execute;
  private signal?: AbortSignal;
  private active = 0;
  private waiting: (() => void)[] = [];
  requests = 0;
  private blames = new Map<string, Promise<BlameFile>>();

  constructor(execute: Execute = executeGh, signal?: AbortSignal) {
    this.execute = execute;
    this.signal = signal;
  }

  private async run(args: string[]): Promise<ObjectFields> {
    if (this.active === 6) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.active++;
    try {
      this.signal?.throwIfAborted();
      this.requests++;
      return record(JSON.parse(await this.execute(args, { timeout: 60000, maxBuffer: 64 * 1024 * 1024, signal: this.signal })));
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }

  query(query: string, fields: Fields = {}) {
    const args = ["api", "graphql", "-f", `query=${query}`];
    for (const [name, value] of Object.entries(fields)) {
      args.push(typeof value === "number" ? "-F" : "-f", name + "=" + value);
    }
    return this.run(args);
  }

  compare(repository: string, base: string, head: string, page: number) {
    const path = `repos/${repository}/compare/${base}...${head}?per_page=100&page=${page}`;
    return this.run(["api", "--method", "GET", path, "--jq", compareFields]);
  }

  blame(host: string, repository: string, oid: string, path: string) {
    const key = JSON.stringify([host, repository, oid, path]);
    let read = this.blames.get(key);
    if (!read) {
      const [owner, repo] = repository.split("/");
      read = this.query(`query Blame($owner:String!, $repo:String!, $oid:GitObjectID!, $path:String!) {
        repository(owner:$owner, name:$repo) { object(oid:$oid) { ... on Commit {
          blame(path:$path) { ranges { startingLine endingLine commit { ${commitFields} } } }
        } } }
      }`, { owner, repo, oid, path }).then(readBlameFile).catch(() => ({ ranges: [], issues: ["read failed"], failed: true }));
      this.blames.set(key, read);
    }
    return read;
  }
}

function checked(response: ObjectFields) {
  if (response.errors !== undefined && (!Array.isArray(response.errors) || response.errors.length)) throw new Error("GraphQL error");
  return record(response.data);
}

type PageRead = (cursor?: string) => Promise<unknown>;
async function collectPages(read: PageRead, key: (node: ObjectFields) => string | null, warn: Notice, search = false,
  total: "totalCount" | "filteredCount" = "totalCount", short: Notice = warn) {
  const nodes = new Map<string, ObjectFields>();
  const seen = new Set<string>();
  let cursor: string | undefined;
  let expected = 0;
  let complete = true;
  const fail = (why: string) => { complete = false; warn(why); };
  for (let page = 1; ; page++) {
    const connection = record(await read(cursor));
    const info = record(connection.pageInfo);
    const size = connection[total];
    if (!Array.isArray(connection.nodes) || !count(size) || typeof info.hasNextPage !== "boolean") {
      fail("missing connection data");
      break;
    }
    expected = Math.max(expected, size);
    for (const raw of connection.nodes) {
      const node = record(raw);
      const id = key(node);
      if (id) nodes.set(id, node);
      else fail("missing node");
    }
    if (search && expected > 1000) fail("exceeded 1,000 results");
    if (!info.hasNextPage) break;
    if (page >= (search ? 10 : 20)) { fail("page limit reached"); break; }
    if (!string(info.endCursor) || seen.has(info.endCursor as string)) { fail("missing or repeated cursor"); break; }
    cursor = info.endCursor as string;
    seen.add(cursor);
  }
  if (nodes.size < expected) {
    (complete ? short : warn)(`read ${nodes.size} of ${expected}`);
    complete = false;
  }
  return { nodes: [...nodes.values()], complete, expected };
}

interface Target { id: string; repository: string; number: number }
function target(node: ObjectFields): Target | null {
  const repository = string(record(node.repository).nameWithOwner);
  if (!string(node.id) || !repository || !/^[^/]+\/[^/]+$/.test(repository) || !count(node.number) || !node.number) return null;
  return { id: node.id as string, repository, number: node.number };
}

interface Scope { login: string; window: Window; diagnostics: Set<string> }
async function discover(reader: Reader, scope: Scope) {
  const { login, window, diagnostics } = scope;
  const lists = await Promise.all(["reviewed-by", "author"].map(async (qualifier) => {
    const q = `is:pr ${qualifier}:${login} updated:>=${window.since.split(".")[0]}Z`;
    const name = qualifier + " search";
    try {
      const pages = await collectPages(async (cursor) => {
        const response = await reader.query(searchQuery, cursor ? { q, cursor } : { q });
        const nodeErrors = Array.isArray(response.errors) && response.errors.length > 0 && response.errors.every(error => {
          const path = record(error).path;
          return Array.isArray(path) && path[0] === "search" && path[1] === "nodes" && count(path[2]);
        });
        if (nodeErrors) diagnostics.add(name + ": GraphQL error");
        const data = nodeErrors ? record(response.data) : checked(response);
        if (!data.search) throw new Error("missing search");
        return data.search;
      }, (node) => string(node.id), why => diagnostics.add(name + ": " + why), true);
      return pages.nodes.flatMap(node => {
        const hit = target(node);
        if (hit) return [hit];
        diagnostics.add(name + ": missing PR identity");
        return [];
      });
    } catch { throw new Exit(1, name + " failed"); }
  }));
  return [...new Map(lists.flat().map(hit => [hit.id, hit])).values()];
}

export interface Commit { oid: string; date: string | null; parents: string[]; complete: boolean }
function readCommit(raw: unknown, warn: Notice): Commit | null {
  if (raw === null) return null;
  const node = record(raw);
  const oid = string(node.oid);
  if (!oid) { warn("missing commit"); return null; }
  const conn = record(node.parents);
  const parents = Array.isArray(conn.nodes) ? conn.nodes.map(item => string(record(item).oid)) : [];
  const known = parents.filter((parent): parent is string => !!parent);
  const complete = Array.isArray(conn.nodes) && conn.totalCount === known.length && !parents.includes(null) &&
    record(conn.pageInfo).hasNextPage === false;
  if (!complete) warn("incomplete parents of " + oid);
  const date = instant(node.committedDate);
  if (!date) warn("missing commit date for " + oid);
  return { oid, date, parents: known, complete };
}

async function compareCommits(reader: Reader, repository: string, refs: ObjectFields, expected: number, issue: Notice) {
  const base = string(refs.baseRefOid), head = string(refs.headRefOid);
  if (!base || !head || !/^[0-9a-f]+$/.test(base) || !/^[0-9a-f]+$/.test(head)) {
    issue("compare missing base or head commit");
    return null;
  }
  if (expected > 2000) { issue("compare skipped above 2,000 commits"); return null; }
  const readPage = async (page: number) => {
    let response: ObjectFields = {};
    try { response = await reader.compare(repository, base, head, page); } catch {}
    const total = response.total_commits;
    if (!count(total) || !Array.isArray(response.commits)) throw new Error(`compare page ${page} failed`);
    if (total !== expected) throw new Error(`compare total ${total} differs from ${expected}`);
    return response.commits as unknown[];
  };
  let rows: unknown[];
  try {
    const first = await readPage(1);
    const rest = await Promise.all(Array.from({ length: Math.ceil(expected / 100) - 1 }, (_, i) => readPage(i + 2)));
    rows = [first, ...rest].flat();
  } catch (error) {
    issue((error as Error).message);
    return null;
  }
  const commits = new Map<string, Commit>();
  for (const raw of rows) {
    const row = record(raw);
    const parents = Array.isArray(row.parents) ? row.parents : null;
    const commit = readCommit({ oid: row.oid, committedDate: row.committedDate, parents: parents &&
      { totalCount: parents.length, nodes: parents.map(oid => ({ oid })), pageInfo: { hasNextPage: false } } }, issue);
    if (commit) commits.set(commit.oid, commit);
  }
  if (commits.size !== expected) { issue(`compare read ${commits.size} of ${expected}`); return null; }
  return [...commits.values()];
}

type ReviewKind = "manual" | "full" | "delta" | "range";
export function reviewKind(body: string): ReviewKind {
  const form = /^Coverage: (PR changes|PR changes since [^\s;]+|commit range); base [^\s;]+; head [^\s;]+[ \t]*\r?$/m.exec(body)?.[1];
  if (!form) return "manual";
  return form === "commit range" ? "range" : form === "PR changes" ? "full" : "delta";
}

export interface Review { id: string; submittedAt: string; state: string; head: string | null; kind: ReviewKind }
export interface Opener {
  id: string; path: string; line: number | null; originalLine: number | null; diffSide: string | null; subjectType: string | null;
  author: string; bot: boolean; publishedAt: string; url: string; reviewId: string | null; commit: string | null; body: string;
}
interface OpenerPosition {
  publishedAt: string | null; path: string | null; line: number | null; confirmed: boolean;
}
interface ReviewGap { submittedAt: string | null; coverage: boolean; approval: boolean }
type Page = Awaited<ReturnType<typeof collectPages>>;
interface ReviewSources {
  login: string; window: Window; submissions: Page; openingReviews: ReadonlySet<string>; allOpeningReviewsKnown: boolean;
  commitOid: (value: unknown, onError: Notice) => string | null; warn: Notice;
}
function normalizeReviews({ login, window, submissions, openingReviews, allOpeningReviewsKnown, commitOid, warn }: ReviewSources) {
  const reviewGaps: ReviewGap[] = submissions.complete ? [] : [{ submittedAt: null, coverage: true, approval: true }];
  const reviews: Review[] = [];
  for (const node of submissions.nodes) {
    if (node.state === "PENDING" || node.submittedAt === null) continue;
    const head = commitOid(node.commit, warn);
    const submittedAt = instant(node.submittedAt);
    if (submittedAt && timeCompare(submittedAt, window.until) >= 0) continue;
    const author = loginOf(node.author);
    if (author && !sameLogin(author, login)) continue;
    const id = string(node.id);
    const state = string(node.state);
    const kind = typeof node.body === "string" ? reviewKind(node.body) : null;
    const commentCount = record(node.comments).totalCount;
    const replyOnly = id && state === "COMMENTED" && typeof node.body === "string" && !node.body.trim() &&
      count(commentCount) && commentCount > 0 && allOpeningReviewsKnown && !openingReviews.has(id);
    if (!submittedAt || !author || !id || !state || !kind) {
      const reason = !submittedAt ? "missing or invalid submission time" : !author ? "missing author" : "missing review fields";
      warn(`review ${node.id}: ${reason}`);
      reviewGaps.push({ submittedAt, coverage: !replyOnly && kind !== "range", approval: !state || state === "APPROVED" || state === "DISMISSED" });
      continue;
    }
    if (!count(commentCount)) warn(`review ${id}: missing review comment count`);
    if (!replyOnly) reviews.push({ id, state, submittedAt, head, kind });
  }
  reviews.sort((a, b) => timeCompare(a.submittedAt, b.submittedAt) || cmp(a.id, b.id));
  return { reviews, reviewGaps };
}
interface HistorySources { login: string; window: Window; threads: Page; submissions: Page; warn: Notice }
export function normalizeHistory(sources: HistorySources) {
  const { login, window, threads, submissions, warn } = sources;
  const openers: Opener[] = [];
  const commits: Commit[] = [];
  const openingReviews = new Set<string>();
  const positions: OpenerPosition[] = [];
  let allOpeningReviewsKnown = threads.complete;
  function commitOid(value: unknown, onError: Notice) {
    const commit = readCommit(value, onError);
    if (commit) commits.push(commit);
    return commit?.oid ?? null;
  }
  for (const thread of threads.nodes) {
    const comments = record(thread.comments).nodes;
    const comment = record(Array.isArray(comments) ? comments[0] : null);
    const id = string(comment.id);
    const issue = (reason: string) => warn(`thread ${thread.id}: ${reason}`);
    if (comment.state === "PENDING") continue;
    const publishedAt = instant(comment.publishedAt);
    const author = loginOf(comment.author);
    const path = string(thread.path);
    const originalLine = count(thread.originalLine) ? thread.originalLine : null;
    const line = count(thread.line) ? thread.line : originalLine;
    const oid = id ? commitOid(comment.originalCommit, warn) : null;
    if (publishedAt && timeCompare(publishedAt, window.until) >= 0) continue;
    if (!author || sameLogin(author, login)) {
      positions.push({ publishedAt, path, line, confirmed: !!author && comment.state === "SUBMITTED" });
    }
    const reviewId = string(record(comment.pullRequestReview).id);
    if (reviewId) openingReviews.add(reviewId);
    else allOpeningReviewsKnown = false;
    if (comment.state !== "SUBMITTED" || !id) { issue("missing submitted opener"); continue; }
    if (!publishedAt) { issue("missing or invalid publication time"); continue; }
    if (!reviewId) issue("missing publishing review");
    const actor = string(record(comment.author).__typename);
    const url = string(comment.url);
    if (!author || !actor || !path || !url || typeof comment.body !== "string") { issue("missing opener identity or fields"); continue; }
    for (const field of ["line", "originalLine"] as const) {
      if (thread[field] !== null && !count(thread[field])) issue("missing " + field);
    }
    if (!string(thread.diffSide) || !string(thread.subjectType)) issue("missing anchor fields");
    openers.push({ id, path, originalLine, line,
      diffSide: string(thread.diffSide), subjectType: string(thread.subjectType), author, bot: actor === "Bot",
      publishedAt, url, reviewId, commit: oid, body: comment.body });
  }
  const { reviews, reviewGaps } = normalizeReviews({ login, window, submissions, openingReviews, allOpeningReviewsKnown, commitOid, warn });
  openers.sort((a, b) => timeCompare(a.publishedAt, b.publishedAt) || cmp(a.id, b.id));
  return { reviews, reviewGaps, openers, positions, positionsComplete: threads.complete, commits };
}

async function readPull(reader: Reader, hit: Target, scope: Scope) {
  const { login, window, diagnostics } = scope;
  const warn = (why: string) => diagnostics.add(hit.repository + "#" + hit.number + ": " + why);
  const [owner, repo] = hit.repository.split("/");
  const fields = { owner, repo, number: hit.number };
  const unwrap = (data: ObjectFields) => record(record(data.repository).pullRequest);
  let first: ObjectFields;
  let firstErrors: unknown[];
  try {
    const response = await reader.query(pullQuery(), fields);
    first = unwrap(record(response.data));
    firstErrors = Array.isArray(response.errors) ? response.errors : [];
    if (firstErrors.length) warn("pull request GraphQL error");
  } catch { warn("pull request read failed"); return null; }
  const author = loginOf(first.author);
  const url = string(first.url);
  if (first.id !== hit.id || first.number !== hit.number || !author || !url || !count(first.additions) || !count(first.deletions)) {
    warn("missing pull request identity, author, or size");
    return null;
  }
  const size = first.additions + first.deletions;
  const section = async (name: Section, initial: boolean) => {
    let pageError = false;
    let errored = false;
    let short = null as string | null;
    const issue = (reason: string) => warn(name + ": " + reason);
    const noteErrors = (errors: unknown[]) => {
      for (const error of errors) {
        const path = record(error).path;
        if (Array.isArray(path) && path.length > 2 && path[2] !== name) continue;
        issue("GraphQL error");
        errored = true;
        if (!Array.isArray(path) || path[3] !== "nodes" || typeof path[4] !== "number" || path.length <= 5) pageError = true;
      }
    };
    if (initial) noteErrors(firstErrors);
    const result = await collectPages(async cursor => {
      if (initial && !cursor) return first[name];
      try {
        const response = await reader.query(pullQuery(name), cursor ? { ...fields, cursor } : fields);
        if (Array.isArray(response.errors)) noteErrors(response.errors);
        return unwrap(record(response.data))[name];
      } catch { issue("read failed"); return null; }
    }, node => string(name === "commits" ? record(node.commit).oid : node.id), issue, false,
      name === "dismissals" ? "filteredCount" : "totalCount", reason => { short = reason; });
    const recoverable = name === "commits" && !errored ? short : null;
    if (short && !recoverable) issue(short);
    return { ...result, complete: result.complete && !pageError, short: recoverable };
  };
  const [reviews, threads, commits] = await Promise.all([section("reviews", true), section("reviewThreads", true), section("commits", true)]);
  const history = normalizeHistory({ login, window, threads, submissions: reviews, warn });
  const commitIssue = (reason: string) => warn("commits: " + reason);
  const compared = commits.short ? await compareCommits(reader, hit.repository, first, commits.expected, commitIssue) : null;
  if (commits.short && !compared) commitIssue(commits.short);
  const prCommits = compared ?? commits.nodes.flatMap(node => readCommit(node.commit, warn) ?? []);
  return { ...hit, role: sameLogin(author, login) ? "own" as const : "reviewed" as const, url, author, size,
    ...history, prCommits, commitsComplete: compared !== null || commits.complete, readDismissals: () => section("dismissals", false) };
}

type Pull = NonNullable<Awaited<ReturnType<typeof readPull>>>;
type Ancestry = true | false | null;

export function commitGraph(commits: Commit[]) {
  const nodes = new Map<string, Commit>();
  const invalid = new Set<string>();
  for (const node of commits) {
    const previous = nodes.get(node.oid);
    if (previous) {
      const common = Math.min(previous.parents.length, node.parents.length);
      if ((previous.date && node.date && previous.date !== node.date) ||
        (previous.complete && previous.parents.length < node.parents.length) ||
        (node.complete && node.parents.length < previous.parents.length) ||
        previous.parents.slice(0, common).some((parent, index) => parent !== node.parents[index])) invalid.add(node.oid);
      if (previous.complete || (!node.complete && previous.parents.length >= node.parents.length)) continue;
    }
    nodes.set(node.oid, node);
  }

  const finished = new Set<string>();
  for (const node of nodes.values()) {
    if (finished.has(node.oid)) continue;
    const stack = [{ node, index: 0 }];
    const active = new Map([[node.oid, 0]]);
    while (stack.length) {
      const frame = stack[stack.length - 1];
      if (frame.index === frame.node.parents.length) {
        finished.add(frame.node.oid);
        active.delete(frame.node.oid);
        stack.pop();
        continue;
      }
      const parent = nodes.get(frame.node.parents[frame.index++]);
      if (!parent || finished.has(parent.oid)) continue;
      const loop = active.get(parent.oid);
      if (loop !== undefined) {
        for (const member of stack.slice(loop)) invalid.add(member.node.oid);
      } else {
        active.set(parent.oid, stack.length);
        stack.push({ node: parent, index: 0 });
      }
    }
  }

  const memo = new Map<string, Map<string, Ancestry>>();
  function walk(from: string, target: string): Ancestry {
    const stored = memo.get(from)?.get(target);
    if (stored !== undefined) return stored;
    const todo = [from];
    const seen = new Set<string>();
    let result: Ancestry = false;
    while (todo.length) {
      const oid = todo.pop()!;
      if (seen.has(oid)) continue;
      seen.add(oid);
      if (invalid.has(oid)) { result = null; continue; }
      if (oid === target) { result = true; break; }
      const node = nodes.get(oid);
      if (!node?.complete) result = null;
      if (node) todo.push(...node.parents);
    }
    const row = memo.get(from) ?? new Map<string, Ancestry>();
    row.set(target, result);
    memo.set(from, row);
    return result;
  }
  function ancestor(older: string | null, newer: string | null): Ancestry {
    if (!older || !newer || invalid.has(older) || invalid.has(newer)) return null;
    const forward = walk(newer, older);
    if (forward !== null) return forward;
    return walk(older, newer) === true ? false : null;
  }
  return { ancestor, invalid };
}

const timingClasses = ["before-first-review", "at-reviewed-head", "newer-commit", "commit-unknown"] as const;
type Timing = typeof timingClasses[number];

interface TimingEvidence { earlier: Review[]; reviewsComplete: boolean; graph: ReturnType<typeof commitGraph> }
export function threadTiming(oid: string | null, evidence: TimingEvidence): Timing {
  const { earlier, reviewsComplete, graph } = evidence;
  const covering = earlier.filter(review => review.kind !== "range");
  if (covering.length === 0) return reviewsComplete ? "before-first-review" : "commit-unknown";
  if (covering.some(review => graph.ancestor(oid, review.head) === true)) return "at-reviewed-head";
  if (reviewsComplete && covering.every(review => review.head !== oid && graph.ancestor(review.head, oid) === true)) return "newer-commit";
  return "commit-unknown";
}

export function overlap(row: Opener, positions: OpenerPosition[], complete: boolean) {
  if (row.line === null) return { overlap: null, overlapReason: "missing display line" };
  let unknown = !complete;
  for (const prior of positions) {
    if (prior.publishedAt && timeCompare(prior.publishedAt, row.publishedAt) >= 0) continue;
    if (prior.path && prior.path !== row.path) continue;
    if (prior.line !== null && Math.abs(prior.line - row.line) > 15) continue;
    if (prior.confirmed && prior.publishedAt && prior.path && prior.line !== null) return { overlap: true, overlapReason: null };
    unknown = true;
  }
  return unknown ? { overlap: null, overlapReason: "incomplete comparable opener history" } : { overlap: false, overlapReason: null };
}

function approval(earlier: Review[], complete: boolean, dismissed: Map<string, string>) {
  if (earlier.some(r => r.state === "APPROVED" || (r.state === "DISMISSED" && dismissed.get(r.id) === "APPROVED"))) return true;
  return complete && earlier.every(r => r.state !== "DISMISSED" || dismissed.has(r.id)) ? false : null;
}

interface BlameRange { start: number; end: number; commit: Commit }
interface BlameFile { ranges: BlameRange[]; issues: string[]; failed: boolean }

function readBlameFile(response: ObjectFields): BlameFile {
  const object = record(record(checked(response).repository).object);
  const raw = record(object.blame).ranges;
  if (!Array.isArray(raw)) return { ranges: [], issues: ["missing ranges"], failed: true };
  const ranges: BlameRange[] = [];
  const issues = new Set<string>();
  let failed = false;
  for (const item of raw) {
    const range = record(item);
    const start = range.startingLine, end = range.endingLine;
    const commit = readCommit(range.commit, reason => issues.add(reason));
    if (!count(start) || !start || !count(end) || end < start || !commit) {
      failed = true;
      issues.add("malformed range");
    } else ranges.push({ start, end, commit });
  }
  ranges.sort((a, b) => a.start - b.start);
  if (ranges.some((range, i) => i > 0 && range.start <= ranges[i - 1].end)) {
    failed = true;
    issues.add("overlapping ranges");
  }
  return { ranges, issues: [...issues], failed };
}

export function findingMarker(body: string) {
  const text = body.trimStart();
  const match = /^(?:\*\*)?(?:(🔴|🟡|🟢|🔵)(?:\*\*)?[ \t]*(?:\*\*)?)?(Critical|Major|Minor|Nit|Optional|FYI):?(?:\*\*)?:?(?=$|[\s(\[{`—–-])/.exec(text);
  const labels = { Critical: "critical", Major: "major", Minor: "minor", Nit: "minor", Optional: "minor", FYI: "fyi" } as const;
  const colors = { critical: "🔴", major: "🟡", minor: "🟢", fyi: "🔵" } as const;
  const label = match && labels[match[2] as keyof typeof labels];
  const recognized = match && label && (match[1] ? match[1] === colors[label] : match[0].includes(":"));
  const remainder = recognized ? text.slice(match[0].length).trimStart() : text;
  return { severity: recognized ? label : "unmarked", preExisting: remainder.startsWith("(Pre-existing)") };
}

interface Round { head: string; firstSubmission: string }
interface Finding { opener: Opener; round: number; earlier: Round[] }
interface PullScope { login: string; window: Window; warn: Notice }
function laterFindings(pull: Pull, scope: PullScope) {
  const { login, window, warn } = scope;
  const findings: Finding[] = [];
  if (pull.role === "own") return findings;
  const reviews = new Map(pull.reviews.map(review => [review.id, review]));
  const rounds = new Map<string, Round>();
  const gaps = pull.reviewGaps.filter(gap => gap.coverage).map(gap => gap.submittedAt);
  for (const review of pull.reviews) {
    if (review.kind === "range") continue;
    if (!review.head) gaps.push(review.submittedAt);
    else if (!rounds.has(review.head)) rounds.set(review.head, { head: review.head, firstSubmission: review.submittedAt });
  }
  const heads = [...rounds.values()];
  for (const opener of pull.openers) {
    if (!sameLogin(opener.author, login) || !inWindow(opener.publishedAt, window)) continue;
    const review = opener.reviewId && reviews.get(opener.reviewId);
    if (review && review.kind === "range") continue;
    const round = review && review.head && rounds.get(review.head);
    if (!round || gaps.some(time => !time || timeCompare(time, round.firstSubmission) <= 0)) {
      warn("finding " + opener.id + ": incomplete publishing review or round history");
      continue;
    }
    if (heads.some(other => other !== round && other.firstSubmission === round.firstSubmission)) {
      warn("finding " + opener.id + ": simultaneous first submissions prevent round assignment");
      continue;
    }
    const earlier = heads.filter(other => timeCompare(other.firstSubmission, round.firstSubmission) < 0);
    if (earlier.length) findings.push({ opener, round: earlier.length + 1, earlier });
  }
  return findings;
}

function blameCounts() {
  return { "before-round-1": 0, "present-at-round-1": 0, "present-at-earlier-round": 0, "new-code": 0,
    "approximate-before-round-1": 0, "approximate-new-code": 0, "blame-unavailable": 0 };
}
type BlameClass = keyof ReturnType<typeof blameCounts>;
type BlameResult = { class: BlameClass; reason: string | null };
const unavailable = (reason: string): BlameResult => ({ class: "blame-unavailable", reason });

interface BlameEvidence { earlier: Round[]; membership: Set<string>; complete: boolean; graph: ReturnType<typeof commitGraph> }
export function classifyBlame(commit: Commit, evidence: BlameEvidence): BlameResult {
  const { earlier, membership, complete, graph } = evidence;
  const outside = complete && !membership.has(commit.oid);
  const firstTime = earlier[0].firstSubmission;
  const firstHeads = earlier.filter(round => round.firstSubmission === firstTime);
  const covered = earlier.map(round => graph.ancestor(commit.oid, round.head));
  const firstClasses = new Set(firstHeads.map((round, i) => {
    if (covered[i] !== true) return null;
    return outside && commit.oid !== round.head ? "before-round-1" as const : "present-at-round-1" as const;
  }));
  if (firstClasses.size > 1) return unavailable("simultaneous first submissions leave first-round coverage ambiguous");
  const first = [...firstClasses][0];
  if (first) return { class: first, reason: null };
  if (covered.includes(true)) return { class: "present-at-earlier-round", reason: null };
  if (covered.every(result => result === false)) return { class: "new-code", reason: null };
  if (outside && commit.date && !graph.invalid.has(commit.oid)) {
    if (timeCompare(commit.date, firstTime) < 0) return { class: "approximate-before-round-1", reason: null };
    if (timeCompare(commit.date, earlier.at(-1)!.firstSubmission) >= 0) return { class: "approximate-new-code", reason: null };
    return unavailable("commit date between earlier rounds without ancestry proof");
  }
  return unavailable("insufficient ancestry or membership evidence");
}

type Anchor = { file?: BlameFile; reason: string } | { file: BlameFile; commit: Commit };
interface AnchorSource { reader: Reader; repository: string; warn: Notice }
async function findingAnchor(opener: Opener, source: AnchorSource): Promise<Anchor> {
  const { reader, repository, warn } = source;
  const { diffSide, subjectType, originalLine, commit, path } = opener;
  if (subjectType !== "LINE") return { reason: "no line-level anchor" };
  if (diffSide !== "RIGHT") return { reason: "no right-side anchor" };
  if (!originalLine) return { reason: "missing original line" };
  if (!commit) return { reason: "missing original snapshot" };
  const file = await reader.blame(process.env.GH_HOST || "default", repository, commit, path);
  for (const issue of file.issues) warn(`blame ${commit} ${path}: ${issue}`);
  if (file.failed) return { file, reason: "blame read failed or malformed" };
  const range = file.ranges.find(range => range.start <= originalLine && originalLine <= range.end);
  if (!range) return { file, reason: "no blame range contains the original line" };
  return { file, commit: range.commit };
}

function timingCounts() {
  return { "before-first-review": 0, "at-reviewed-head": 0, "newer-commit": 0, "commit-unknown": 0 };
}

function totals() {
  return { threads: { reviewed: timingCounts(), own: timingCounts() }, atReviewedHead: 0, afterApproval: 0, ownThreads: 0,
    blame: blameCounts() };
}

function summarize(counts: ReturnType<typeof totals>) {
  const blame = counts.blame;
  return { ...counts, laterRoundFindings: Object.values(blame).reduce((sum, n) => sum + n, 0),
    oldLineFindings: blame["before-round-1"] + blame["present-at-round-1"] + blame["present-at-earlier-round"],
    approximateOldLineFindings: blame["approximate-before-round-1"] };
}

function addTotals(target: ReturnType<typeof totals>, source: ReturnType<typeof totals>) {
  for (const role of ["own", "reviewed"] as const) {
    for (const timing of timingClasses) target.threads[role][timing] += source.threads[role][timing];
  }
  target.atReviewedHead += source.atReviewedHead;
  target.afterApproval += source.afterApproval;
  target.ownThreads += source.ownThreads;
  for (const key of Object.keys(source.blame) as BlameClass[]) target.blame[key] += source.blame[key];
}

async function analyzeThreads(pull: Pull, graph: ReturnType<typeof commitGraph>, scope: PullScope) {
  const { login, window, warn } = scope;
  const counts = totals();
  const listed = [];
  for (const opener of pull.openers) {
    if (!inWindow(opener.publishedAt, window) || sameLogin(opener.author, login) || sameLogin(opener.author, pull.author)) continue;
    const earlier = pull.reviews.filter(review => timeCompare(review.submittedAt, opener.publishedAt) < 0);
    const gaps = pull.reviewGaps.filter(gap => !gap.submittedAt || timeCompare(gap.submittedAt, opener.publishedAt) < 0);
    const timing = threadTiming(opener.commit, { earlier, reviewsComplete: !gaps.some(gap => gap.coverage), graph });
    counts.threads[pull.role][timing]++;
    if (pull.role === "own") counts.ownThreads++;
    else if (timing === "at-reviewed-head") counts.atReviewedHead++;
    else if (timing !== "commit-unknown") continue;
    listed.push({ opener, earlier, timing, approvalsComplete: !gaps.some(gap => gap.approval) });
  }
  const dismissed = new Map<string, string>();
  if (listed.some(row => row.earlier.some(r => r.state === "DISMISSED") && !row.earlier.some(r => r.state === "APPROVED"))) {
    const events = await pull.readDismissals();
    for (const event of events.nodes) {
      const id = string(record(event.review).id);
      const state = string(event.previousReviewState);
      if (!id || !state || !["APPROVED", "CHANGES_REQUESTED", "COMMENTED"].includes(state)) {
        warn("dismissals: missing review or previous state");
        continue;
      }
      dismissed.set(id, state);
    }
  }
  const threads = listed.map(({ opener, earlier, timing, approvalsComplete }) => {
    const afterApproval = approval(earlier, approvalsComplete, dismissed);
    if (afterApproval === null) warn("thread " + opener.id + ": incomplete approval history");
    if (afterApproval && pull.role === "reviewed" && timing === "at-reviewed-head") counts.afterApproval++;
    const { id, url, publishedAt, path, line, author, bot } = opener;
    return { id, url, publishedAt, path, line, author, bot, class: timing, afterApproval, ...overlap(opener, pull.positions, pull.positionsComplete) };
  });
  return { threads, counts };
}

async function analyzePulls(pulls: Pull[], reader: Reader, scope: Scope) {
  const { login, window, diagnostics } = scope;
  const byRepo = new Map<string, Pull[]>();
  for (const pull of pulls) {
    const group = byRepo.get(pull.repository) ?? [];
    group.push(pull);
    byRepo.set(pull.repository, group);
  }
  const repositories = await Promise.all([...byRepo].sort(([a], [b]) => cmp(a, b)).map(async ([repository, group]) => {
    group.sort((a, b) => a.number - b.number || cmp(a.id, b.id));
    const prepared = await Promise.all(group.map(async pull => {
      const warn = (why: string) => diagnostics.add(repository + "#" + pull.number + ": " + why);
      const candidates = laterFindings(pull, { login, window, warn });
      const anchored = await Promise.all(candidates.map(async finding => ({ ...finding,
        anchor: await findingAnchor(finding.opener, { reader, repository, warn }) })));
      const files = new Set(anchored.flatMap(({ anchor }) => anchor.file ?? []));
      const commits = [...pull.prCommits, ...pull.commits, ...[...files].flatMap(file => file.ranges.map(range => range.commit))];
      return { pull, warn, anchored, commits };
    }));
    const graph = commitGraph([...new Set(prepared.flatMap(({ commits }) => commits))]);
    const analyses = await Promise.all(prepared.map(async ({ pull, warn, anchored, commits }) => {
      for (const commit of commits) {
        if (graph.invalid.has(commit.oid)) warn("malformed commit graph at " + commit.oid);
      }
      const { counts, threads } = await analyzeThreads(pull, graph, { login, window, warn });
      const membership = new Set(pull.prCommits.map(commit => commit.oid));
      const findings = anchored.flatMap(({ opener, round, earlier, anchor }) => {
        const result = "commit" in anchor ? classifyBlame(anchor.commit, { earlier, membership, complete: pull.commitsComplete, graph }) :
          unavailable(anchor.reason);
        counts.blame[result.class]++;
        if (result.class === "new-code") return [];
        const { id, url, publishedAt, path, line } = opener;
        return [{ id, url, publishedAt, path, line, round, ...result, ...findingMarker(opener.body),
          ...overlap(opener, pull.positions, pull.positionsComplete) }];
      });
      const { number, role, url, size, reviews } = pull;
      return { counts, entry: { repository, number, role, url, size, reviews, threads, findings } };
    }));
    const counts = totals();
    for (const analysis of analyses) addTotals(counts, analysis.counts);
    return { repository, totals: counts, entries: analyses.flatMap(({ entry }) => entry.threads.length || entry.findings.length ? [entry] : []) };
  }));
  const overall = totals();
  for (const repo of repositories) addTotals(overall, repo.totals);
  return { totals: summarize(overall), repositories: repositories.map(({ repository, totals }) => ({ repository, totals: summarize(totals) })),
    pullRequests: repositories.flatMap(repo => repo.entries) };
}

export async function readReport(window: Window, reader = new Reader(), repositories?: ReadonlySet<string>) {
  let login: string;
  try {
    const data = checked(await reader.query(viewerQuery));
    const viewer = loginOf(data.viewer);
    if (!viewer) throw new Error("missing authenticated login");
    login = viewer;
  } catch (error) { throw new Exit(1, error instanceof Error && error.message === "gh executable missing" ? error.message : "could not read authenticated gh login"); }
  const diagnostics = new Set<string>();
  const scope = { login, window, diagnostics };
  const discovered = await discover(reader, scope);
  const hits = repositories ? discovered.filter(hit => repositories.has(hit.repository)) : discovered;
  const pulls = (await Promise.all(hits.map(hit => readPull(reader, hit, scope)))).filter(pull => pull !== null);
  const analysis = await analyzePulls(pulls, reader, scope);
  return { ...window, login, found: hits.length, read: pulls.length, complete: diagnostics.size === 0,
    diagnostics: [...diagnostics].sort(), requests: reader.requests, ...analysis };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== "--since") throw new Exit(2, "usage: node scripts/review-misses.ts --since <UTC-date-or-zoned-instant>");
  const window = reportWindow(args[1]);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once("SIGTERM", cancel);
  process.once("SIGINT", cancel);
  try {
    const report = await readReport(window, new Reader(executeGh, controller.signal)).catch((error: unknown) => {
      throw controller.signal.aborted ? new Exit(1, "report interrupted") : error;
    });
    if (controller.signal.aborted) throw new Exit(1, "report interrupted");
    process.stdout.write(JSON.stringify(report) + "\n");
  } finally {
    process.off("SIGTERM", cancel);
    process.off("SIGINT", cancel);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code !== "EPIPE" && err.code !== "ENOTCONN") throw err;
  });
  main().catch(err => {
    console.error("[review-misses] " + (err instanceof Exit ? err.message : "report failed"));
    process.exitCode = err instanceof Exit ? err.code : 1;
  });
}
