import assert from "node:assert/strict";
import childProcess, { spawn, spawnSync } from "node:child_process";
import { NODE_COMPILE_CACHE } from "./fixtures/compile-cache.ts";
import { once } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { commitGraph, findingMarker, inWindow, normalizeHistory, Reader, readReport, reportWindow } from "../scripts/review-misses.ts";

const TESTS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_DIR = resolve(TESTS_DIR, "..");
const SCRIPT = join(REPO_DIR, "scripts", "review-misses.ts");
const window = reportWindow("2026-02-01", "2026-03-01T00:00:00Z");
const before = "2026-01-01T12:00:00Z";
const during = "2026-02-02T00:00:00Z";
const secret = "PRIVATE COMMENT SENTINEL";
type Row = Record<string, unknown>;
const page = (nodes: unknown[] = [], totalCount = nodes.length, next: string | null = null) =>
  ({ nodes, totalCount, pageInfo: { hasNextPage: next !== null, endCursor: next } });
const events = (nodes: unknown[] = [], filteredCount = nodes.length, next: string | null = null) =>
  ({ ...page(nodes, 154, next), filteredCount });
const scan = (nodes: Row[], complete = true) => ({ nodes, complete });
const hit = (n: number, repo = "123/456") => ({ id: "P" + n, number: n, repository: { nameWithOwner: repo } });
const commit = (oid: string, ...parents: string[]) => ({ oid, committedDate: before, parents: page(parents.map(oid => ({ oid }))) });
const review = (id: string, fields: Row = {}) => ({
  id, author: { login: "me" }, body: secret, state: "COMMENTED", submittedAt: before, commit: commit("A"), comments: { totalCount: 0 }, ...fields,
});
const opener = (id: string, fields: Row = {}, anchor: Row = {}) => ({
  id: "thread-" + id, line: 20, originalLine: 10, path: "file.ts", diffSide: "RIGHT", subjectType: "LINE", ...anchor,
  comments: { nodes: [{ id, body: secret, state: "SUBMITTED", author: { login: "teammate", __typename: "User" },
    createdAt: before, draftedAt: before, publishedAt: during, url: "https://example.test/c/" + id,
    originalCommit: commit("A"), pullRequestReview: { id: "review-" + id }, ...fields }] },
});
const pull = (n: number, fields: Row = {}) => ({ id: "P" + n, number: n, author: { login: "author" }, additions: 10, deletions: 2,
  url: "https://example.test/123/456/pull/" + n, reviews: page(), reviewThreads: page(), commits: page(), ...fields });

type Call = { operation: string; vars: Record<string, string>; query: string; args: string[] };
function graphqlCall(args: string[]): Call {
  assert.deepEqual(args.slice(0, 2), ["api", "graphql"]);
  const vars: Record<string, string> = {};
  for (let i = 2; i < args.length; i += 2) {
    const split = args[i + 1].indexOf("=");
    const key = args[i + 1].slice(0, split);
    assert.equal(args[i], key === "number" ? "-F" : "-f");
    vars[key] = args[i + 1].slice(split + 1);
  }
  const query = vars.query;
  assert.doesNotMatch(query, /\bmutation\b/i);
  return { operation: /^query (\w+)/.exec(query)![1], vars, query, args };
}
function compareCall(args: string[]): Call {
  assert.equal(args.length, 6);
  assert.deepEqual([args[0], args[1], args[2], args[4]], ["api", "--method", "GET", "--jq"]);
  const path = /^repos\/([^/]+)\/([^/]+)\/compare\/([0-9a-f]+)\.\.\.([0-9a-f]+)\?per_page=100&page=([1-9]\d*)$/.exec(args[3]);
  assert.ok(path, args[3]);
  for (const field of [/\.total_commits\b/, /\.sha\b/, /\.parents\b/, /\.commit\.committer\.date\b/]) assert.match(args[5], field);
  assert.doesNotMatch(args[5], /message|author|files|patch|stats/);
  const [, owner, repo, base, head, number] = path;
  return { operation: "Compare", vars: { owner, repo, base, head, page: number }, query: args[5], args };
}
function fakeGh(reply: (call: Call) => unknown | Promise<unknown>) {
  const calls: Call[] = [];
  let active = 0;
  let peak = 0;
  const reader = new Reader(async (args, options) => {
    assert.equal(options.timeout, 60_000);
    assert.equal(options.maxBuffer, 64 * 1024 * 1024);
    const call = args[1] === "graphql" ? graphqlCall(args) : compareCall(args);
    calls.push(call);
    active++;
    peak = Math.max(peak, active);
    try { return JSON.stringify(await reply(call)); } finally { active--; }
  });
  return { reader, calls, peak: () => peak };
}

const dataPull = (value: unknown) => ({ data: { repository: { pullRequest: value } } });
function fixture(initial: Row, pages: (call: Call) => unknown = () => { throw Error("unexpected request"); }) {
  return fakeGh(call => {
    if (call.operation === "Viewer") return { data: { viewer: { login: "me" } } };
    if (call.operation === "Search") return { data: { search: page([hit(1)]) } };
    if (call.operation === "Pull") return dataPull(initial);
    return pages(call);
  });
}

test("independent searches and PR connections retain distinct hits and later-page opening reviews", async () => {
  const fake = fakeGh(({ operation, vars, query }) => {
    if (operation === "Viewer") return { data: { viewer: { login: "me" } } };
    if (operation === "Search") {
      assert.match(vars.q, / updated:>=2026-02-01T00:00:00Z$/);
      assert.doesNotMatch(vars.q, /<=/);
      if (vars.q.includes("author:")) return { data: { search: page([hit(1)]) } };
      return { data: { search: vars.cursor === "s" ? page([hit(2)], 2) : page([hit(1)], 2, "s") } };
    }
    assert.equal(vars.owner, "123");
    assert.equal(vars.repo, "456");
    if (vars.number === "2") throw Error(secret);
    if (operation === "Pull") return dataPull(pull(1, {
      reviews: page([review("mixed", { body: "", comments: { totalCount: 2 } })], 2, "r"),
      reviewThreads: page([opener("teammate")], 2, "t"), commits: page([], 1, "c"),
    }));
    const key = operation.slice(4);
    assert.equal(vars.cursor, ({ reviews: "r", reviewThreads: "t", commits: "c" })[key]);
    assert.match(query, /first:100, after:\$cursor/);
    return dataPull({ [key]: page(key === "reviews" ? [review("reply", { body: "", comments: { totalCount: 1 } })] :
      key === "reviewThreads" ? [opener("open", { author: { login: "me", __typename: "User" }, pullRequestReview: { id: "mixed" } })] : [{ commit: commit("A") }]) });
  });
  const report = await readReport(reportWindow("2026-02-01T00:00:00.123456Z", window.until), fake.reader);
  assert.deepEqual([report.found, report.read, report.complete], [2, 1, false]);
  assert.deepEqual(report.diagnostics, ["123/456#2: pull request read failed"]);
  assert.deepEqual(report.pullRequests[0].reviews.map(r => r.id), ["mixed"]);
  assert.ok(!JSON.stringify(report).includes(secret));
});

test("coverage, heads, reply-only reviews and historical inputs use the whole eligible opener scan", () => {
  const coverage = (form: string) => `Reviewed by me\nCoverage: ${form}; base abc; head 123\nUnsettled: 1 Critical/Major not posted`;
  const submissions = scan([
    review("a", { body: coverage("PR changes"), state: "DISMISSED" }), review("b", { body: coverage("PR changes since 456") }),
    review("c", { body: coverage("commit range") }), review("d", { body: "", state: "APPROVED", commit: null }),
    review("e", { body: "" }), review("mixed", { body: " ", comments: { totalCount: 2 } }),
    review("reply", { body: "", comments: { totalCount: 1 } }), review("pending", { submittedAt: null }),
    review("later", { submittedAt: window.until }), review("other", { author: { login: "author" } }),
  ]);
  const nodes = [opener("mixed", { pullRequestReview: { id: "mixed" } })];
  const normalized = normalizeHistory({ login: "me", window, threads: scan(nodes), submissions, warn: assert.fail });
  assert.deepEqual(normalized.reviews.map(r => [r.id, r.kind, r.head]), [
    ["a", "full", "A"], ["b", "delta", "A"], ["c", "range", "A"], ["d", "manual", null], ["e", "manual", "A"], ["mixed", "manual", "A"],
  ]);
  assert.ok(normalizeHistory({ login: "me", window, threads: scan(nodes, false), submissions, warn: assert.fail }).reviews.some(r => r.id === "reply"));
});

test("publication time owns exact adjacent windows and malformed timestamps omit submitted openers", () => {
  const next = reportWindow(window.until, "2026-04-01T00:00:00Z");
  const threads = scan([opener("draft", { publishedAt: window.until }), opener("start", { publishedAt: window.since }),
    opener("pending", { state: "PENDING", publishedAt: null }), opener("missing", { publishedAt: null }),
    opener("malformed", { publishedAt: "2026-02-30T00:00:00Z" })]);
  const warnings: string[] = [];
  for (const [interval, expected] of [[window, "start"], [next, "draft"]] as const) {
    const normalized = normalizeHistory({ login: "me", window: interval, threads, submissions: scan([]), warn: why => warnings.push(why) });
    assert.deepEqual(normalized.openers.filter(row => inWindow(row.publishedAt, interval)).map(o => o.id), [expected]);
  }
  assert.equal(warnings.length, 4);
  assert.ok(warnings.every(w => w.includes("publication time")));
  const micro = reportWindow("2026-02-01T01:00:00.000001+01:00", "2026-02-01T00:00:00.000002Z");
  assert.equal(micro.since, "2026-02-01T00:00:00.000001Z");
  assert.equal(inWindow("2026-02-01T00:00:00.000Z", micro), false);
});

test("all requests share six slots and only identical host/repository/commit/path blame reads are reused per run", async () => {
  const ids = Array.from({ length: 16 }, (_, i) => hit(i + 1));
  const fake = fakeGh(async ({ operation, vars }) => {
    await delay(2);
    if (operation === "Viewer") return { data: { viewer: { login: "me" } } };
    if (operation === "Search") return { data: { search: page(ids) } };
    if (operation === "Pull") return dataPull(pull(Number(vars.number)));
    return { data: {} };
  });
  const blame = (host: string, repo: string, oid: string, path: string) => fake.reader.blame(host, repo, oid, path);
  await Promise.all([readReport(window, fake.reader), blame("h", "a/b", "o", "p"), blame("h", "a/b", "o", "p"),
    blame("h", "a/c", "o", "p"), blame("h", "a/b", "z", "p"), blame("h", "a/b", "o", "q"), blame("j", "a/b", "o", "p")]);
  assert.equal(fake.peak(), 6);
  assert.equal(fake.calls.filter(c => c.operation === "Blame").length, 5);
  const otherRun = fakeGh(() => ({ data: {} }));
  await otherRun.reader.blame("h", "a/b", "o", "p");
  assert.equal(otherRun.calls.length, 1);
});

test("1,000 results per search are complete and 1,001 yields a capped partial report", async () => {
  for (const total of [1000, 1001]) {
    const fake = fakeGh(({ operation, vars }) => {
      if (operation === "Viewer") return { data: { viewer: { login: "me" } } };
      if (operation === "Pull") return dataPull(pull(Number(vars.number)));
      const n = Number(vars.cursor ?? 0);
      const hits = Array.from({ length: 100 }, (_, i) => hit(1 + n * 100 + i));
      return { data: { search: page(hits, total, n === 9 ? null : String(n + 1)) } };
    });
    const report = await readReport(window, fake.reader);
    assert.deepEqual([report.found, report.read, report.complete], [1000, 1000, total === 1000]);
    for (const name of ["author", "reviewed-by"]) assert.equal(report.diagnostics.some(d => d === name + " search: exceeded 1,000 results"), total > 1000);
  }
});

test("named diagnostics cover partial errors, timeouts, caps, missing nodes and cursor failures", async () => {
  const commits = Array.from({ length: 250 }, (_, i) => ({ commit: commit(String(i)) }));
  const fake = fixture(pull(1, { reviews: page([null], 1, "repeated"), reviewThreads: page([], 2, "t"),
    commits: page(commits.slice(0, 100), 251, "100") }), ({ operation, vars }) => {
    if (operation === "Pullreviews") return { ...dataPull({ reviews: page([], 1, "repeated") }), errors: [{ message: secret }] };
    if (operation === "PullreviewThreads") throw Error("timed out " + secret);
    const offset = Number(vars.cursor);
    return dataPull({ commits: page(commits.slice(offset, offset + 100), 251, offset === 100 ? "200" : null) });
  });
  const report = await readReport(window, fake.reader);
  assert.equal(report.complete, false);
  const diagnostics = report.diagnostics.join("\n");
  for (const issue of ["reviews: GraphQL error", "reviews: missing node", "reviews: missing or repeated cursor", "reviewThreads: read failed",
    "commits: read 250 of 251", "commits: compare missing base or head commit"]) {
    assert.ok(diagnostics.includes("123/456#1: " + issue), issue);
  }
  assert.doesNotMatch(JSON.stringify(report), new RegExp(secret));
  const endless = fixture(pull(1, { commits: page([], 22, "1"), reviewThreads: { ...page(), pageInfo: { hasNextPage: true, endCursor: null } } }),
    ({ vars }) => dataPull({ commits: page([], 22, String(Number(vars.cursor) + 1)) }));
  const capped = await readReport(window, endless.reader);
  assert.ok(capped.diagnostics.includes("123/456#1: commits: page limit reached"));
  assert.ok(capped.diagnostics.includes("123/456#1: reviewThreads: missing or repeated cursor"));
  assert.equal(endless.calls.filter(call => call.operation === "Pullcommits").length, 19);
  const invalid = await readReport(window, fixture(pull(1, { additions: null })).reader);
  assert.deepEqual([invalid.found, invalid.read, invalid.complete], [1, 0, false]);
});

const sha = (n: number) => n.toString(16).padStart(40, "0");
const chain = Array.from({ length: 263 }, (_, i) => commit(sha(i + 1), sha(i)));
const compared = chain.map(({ oid, committedDate, parents }) => ({ oid, committedDate, parents: parents.nodes.map(parent => parent.oid) }));
const long = (fields: Row = {}) => pull(1, { baseRefOid: sha(0), headRefOid: sha(263),
  commits: page(chain.slice(0, 250).map(commit => ({ commit })), 263), reviews: page([review("head", { commit: chain[262] })]),
  reviewThreads: page([opener("t", { originalCommit: chain[254] })]), ...fields });
const comparePage = (call: Call, total = 263, list = compared) => {
  assert.equal(call.operation, "Compare");
  assert.deepEqual([call.vars.owner, call.vars.repo, call.vars.base, call.vars.head], ["123", "456", sha(0), sha(263)]);
  const start = (Number(call.vars.page) - 1) * 100;
  return { total_commits: total, commits: list.slice(start, start + 100) };
};

test("a PR commit list cut short at 250 of 263 reads every commit through REST compare", async () => {
  const fake = fixture(long(), call => comparePage(call));
  const report = await readReport(window, fake.reader);
  assert.deepEqual(report.diagnostics, []);
  assert.equal(report.complete, true);
  assert.deepEqual(fake.calls.filter(call => call.operation === "Compare").map(call => call.vars.page), ["1", "2", "3"]);
  assert.equal(report.requests, fake.calls.length);
  assert.deepEqual(report.pullRequests[0].threads.map(row => [row.id, row.class]), [["t", "at-reviewed-head"]]);
});

test("compare reads that cannot prove the whole commit list name a partial diagnostic", async () => {
  const undated = compared.map((row, i) => i === 7 ? { ...row, committedDate: null } : row);
  for (const [reply, reason, pages] of [
    [(call: Call) => comparePage(call, 264), "commits: compare total 264 differs from 263", 1],
    [(call: Call) => { if (call.vars.page === "2") throw Error(secret); return comparePage(call); }, "commits: compare page 2 failed", 3],
    [(call: Call) => call.vars.page === "3" ? { total_commits: 263, commits: null } : comparePage(call), "commits: compare page 3 failed", 3],
    [(call: Call) => call.vars.page === "2" ? comparePage(call, 264) : comparePage(call), "commits: compare total 264 differs from 263", 3],
    [(call: Call) => comparePage(call, 263, compared.slice(0, 262)), "commits: compare read 262 of 263", 3],
  ] as const) {
    const fake = fixture(long(), reply);
    const report = await readReport(window, fake.reader);
    assert.equal(report.complete, false);
    assert.deepEqual(report.diagnostics, ["123/456#1: commits: read 250 of 263", "123/456#1: " + reason].sort());
    assert.equal(fake.calls.filter(call => call.operation === "Compare").length, pages);
    assert.equal(report.requests, fake.calls.length);
    assert.deepEqual(report.pullRequests[0].threads.map(row => [row.id, row.class]), [["t", "commit-unknown"]]);
    assert.doesNotMatch(JSON.stringify(report), new RegExp(secret));
  }
  const malformed = await readReport(window, fixture(long(), call => comparePage(call, 263, undated)).reader);
  assert.equal(malformed.complete, false);
  assert.deepEqual(malformed.diagnostics, ["123/456#1: commits: missing commit date for " + sha(8)]);
  for (const [fields, reason] of [
    [{ commits: page(chain.slice(0, 250).map(commit => ({ commit })), 2001) }, "commits: compare skipped above 2,000 commits"],
    [{ headRefOid: null }, "commits: compare missing base or head commit"],
  ] as const) {
    const fake = fixture(long(fields));
    const report = await readReport(window, fake.reader);
    assert.equal(report.complete, false);
    assert.ok(report.diagnostics.includes("123/456#1: " + reason), reason);
    assert.equal(fake.calls.some(call => call.operation === "Compare"), false);
  }
  const withErrors = fakeGh(call => call.operation === "Viewer" ? { data: { viewer: { login: "me" } } } :
    call.operation === "Search" ? { data: { search: page([hit(1)]) } } :
    { ...dataPull(long()), errors: [{ path: ["repository", "pullRequest", "commits", "nodes", 3, "commit", "oid"], message: secret }] });
  const noFallback = await readReport(window, withErrors.reader);
  assert.ok(noFallback.diagnostics.includes("123/456#1: commits: read 250 of 263"));
  assert.ok(noFallback.diagnostics.includes("123/456#1: commits: GraphQL error"));
  assert.equal(withErrors.calls.some(call => call.operation === "Compare"), false);
});

test("a 2,000-commit PR reads all 20 compare pages through the shared six-slot scheduler", async () => {
  const all = Array.from({ length: 2000 }, (_, i) => ({ oid: sha(i + 1), committedDate: before, parents: [sha(i)] }));
  const fake = fixture(long({ headRefOid: sha(2000), commits: page(chain.slice(0, 250).map(commit => ({ commit })), 2000) }), async call => {
    await delay(2);
    assert.deepEqual([call.operation, call.vars.base, call.vars.head], ["Compare", sha(0), sha(2000)]);
    const start = (Number(call.vars.page) - 1) * 100;
    return { total_commits: 2000, commits: all.slice(start, start + 100) };
  });
  const report = await readReport(window, fake.reader);
  assert.deepEqual(report.diagnostics, []);
  assert.equal(report.complete, true);
  assert.deepEqual(fake.calls.filter(call => call.operation === "Compare").map(call => Number(call.vars.page)).sort((a, b) => a - b),
    Array.from({ length: 20 }, (_, i) => i + 1));
  assert.equal(fake.peak(), 6);
  assert.equal(report.requests, fake.calls.length);
});

test("commit reads that fail before a normal short end keep their diagnostics and never fall back to compare", async () => {
  const nodes = (from: number, to: number) => chain.slice(from, to).map(commit => ({ commit }));
  for (const [commits, next, reason] of [
    [page(nodes(0, 100), 263, "c"), () => { throw Error(secret); }, "commits: read failed"],
    [page(nodes(0, 100), 263, "c"), () => dataPull({ commits: page(nodes(100, 200), 263, "c") }), "commits: missing or repeated cursor"],
    [page(nodes(0, 1), 263, "c0"), (call: Call) => {
      const n = Number(call.vars.cursor.slice(1)) + 1;
      return dataPull({ commits: page(nodes(n, n + 1), 263, "c" + n) });
    }, "commits: page limit reached"],
    [page([...nodes(0, 250), { commit: null }], 263), () => { throw Error("unexpected request"); }, "commits: missing node"],
  ] as const) {
    const fake = fixture(long({ commits }), call => {
      assert.equal(call.operation, "Pullcommits");
      return next(call);
    });
    const report = await readReport(window, fake.reader);
    assert.equal(report.complete, false);
    assert.ok(report.diagnostics.includes("123/456#1: " + reason), reason);
    assert.equal(fake.calls.some(call => call.operation === "Compare"), false, reason);
    assert.equal(report.requests, fake.calls.length);
    assert.doesNotMatch(JSON.stringify(report), new RegExp(secret));
  }
});

test("search errors on single results are diagnostics and page-level search errors stay fatal", async () => {
  const searches = (response: unknown) => fakeGh(({ operation, vars }) => {
    if (operation === "Viewer") return { data: { viewer: { login: "me" } } };
    if (operation === "Pull") return dataPull(pull(Number(vars.number)));
    return vars.q.includes("author:") ? { data: { search: page() } } : response;
  });
  const data = { search: page([hit(1), null, hit(2)]) };
  const nodeError = { type: "FORBIDDEN", path: ["search", "nodes", 1], message: secret };
  const report = await readReport(window, searches({ data, errors: [nodeError] }).reader);
  assert.deepEqual([report.found, report.read, report.complete], [2, 2, false]);
  assert.deepEqual(report.diagnostics, ["reviewed-by search: GraphQL error", "reviewed-by search: missing node", "reviewed-by search: read 2 of 3"]);
  assert.doesNotMatch(JSON.stringify(report), new RegExp(secret));
  for (const response of [
    { data, errors: [{ message: secret }] }, { data, errors: [{ path: ["search"] }] }, { data, errors: [{ path: ["viewer", "nodes", 1] }] },
    { data, errors: [nodeError, { message: secret }] }, { data, errors: { message: secret } }, { data: null, errors: [nodeError] },
  ]) {
    await assert.rejects(readReport(window, searches(response).reader), { code: 1, message: "reviewed-by search failed" });
  }
});

test("result-level search errors on a later page, nested paths and both searches add one diagnostic per search", async () => {
  const fake = fakeGh(({ operation, vars }) => {
    if (operation === "Viewer") return { data: { viewer: { login: "me" } } };
    if (operation === "Pull") return dataPull(pull(Number(vars.number)));
    if (vars.q.includes("author:")) return { data: { search: page([null, hit(3)]) }, errors: [{ path: ["search", "nodes", 0], message: secret }] };
    if (!vars.cursor) return { data: { search: page([hit(1)], 4, "s") } };
    return { data: { search: page([null, hit(2), null], 4) }, errors: [
      { path: ["search", "nodes", 0], message: secret }, { path: ["search", "nodes", 2, "repository", "nameWithOwner"], message: secret },
    ] };
  });
  const report = await readReport(window, fake.reader);
  assert.deepEqual([report.found, report.read, report.complete], [3, 3, false]);
  assert.deepEqual(report.diagnostics, [
    "author search: GraphQL error", "author search: missing node", "author search: read 1 of 2",
    "reviewed-by search: GraphQL error", "reviewed-by search: missing node", "reviewed-by search: read 2 of 4",
  ]);
  assert.doesNotMatch(JSON.stringify(report), new RegExp(secret));
});

test("page-level search errors on a later page, the author search, a bare nodes path or a missing search stay fatal", async () => {
  const clean = { data: { search: page() } };
  const searches = (reviewer: (cursor?: string) => unknown, author: unknown = clean) => fakeGh(({ operation, vars }) => {
    if (operation === "Viewer") return { data: { viewer: { login: "me" } } };
    if (operation === "Pull") return dataPull(pull(Number(vars.number)));
    return vars.q.includes("author:") ? author : reviewer(vars.cursor);
  });
  const failed = { code: 1, message: "reviewed-by search failed" };
  const laterPage = (cursor?: string) => cursor ? { data: { search: page([hit(2)], 2) }, errors: [{ path: ["search"], message: secret }] } :
    { data: { search: page([hit(1)], 2, "s") } };
  await assert.rejects(readReport(window, searches(laterPage).reader), failed);
  for (const response of [
    { data: { search: page([hit(1)]) }, errors: [{ path: ["search", "nodes"], message: secret }] },
    { data: {}, errors: [{ path: ["search", "nodes", 0], message: secret }] },
  ]) await assert.rejects(readReport(window, searches(() => response).reader), failed);
  const author = { data: { search: page([hit(1)]) }, errors: [{ path: ["search"], message: secret }] };
  await assert.rejects(readReport(window, searches(() => clean, author).reader), { code: 1, message: "author search failed" });
  const empty = await readReport(window, searches(() => ({ data: { search: page([hit(1)]) }, errors: [] })).reader);
  assert.deepEqual([empty.found, empty.read, empty.complete, empty.diagnostics], [1, 1, true, []]);
});

test("CLI keeps a partial report for result-level search errors and exits 1 for page-level ones", t => {
  const dir = mkdtempSync(join(tmpdir(), "review-misses-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const gh = (errors: unknown) => writeFileSync(join(dir, "gh"), `#!/bin/sh
case "$4$6" in
  "query=query Viewer"*) echo '{"data":{"viewer":{"login":"me"}}}' ;;
  "query=query Search"*reviewed-by:*) echo '${JSON.stringify({ data: { search: page([hit(1), null]) }, errors })}'; exit 1 ;;
  "query=query Search"*) echo '${JSON.stringify({ data: { search: page() } })}' ;;
  "query=query Pull"*) echo '${JSON.stringify(dataPull(pull(1)))}' ;;
esac
`, { mode: 0o755 });
  const run = () => spawnSync(process.execPath, [SCRIPT, "--since", "2025-01-01"], { encoding: "utf8", env: { PATH: dir, NODE_COMPILE_CACHE } });
  gh([{ path: ["search", "nodes", 1], message: secret }]);
  const partial = run();
  assert.deepEqual([partial.status, partial.stderr], [0, ""]);
  assert.ok(!partial.stdout.includes(secret));
  const report = JSON.parse(partial.stdout);
  assert.deepEqual([report.found, report.read, report.complete], [1, 1, false]);
  assert.ok(report.diagnostics.includes("reviewed-by search: GraphQL error"));
  gh([{ path: ["search"], message: secret }]);
  const fatal = run();
  assert.deepEqual([fatal.status, fatal.stdout, fatal.stderr], [1, "", "[review-misses] reviewed-by search failed\n"]);
});

test("CLI usage and fatal failures return one reason, no stdout and no comment text", t => {
  const dir = mkdtempSync(join(tmpdir(), "review-misses-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args],
    { encoding: "utf8", env: { PATH: dir, NODE_COMPILE_CACHE } });
  for (const args of [[], ["--since", "2025-02-29"], ["--since", "2025-01-01T12:00:00"], ["--until", before], ["--since", "9999-12-01"]]) {
    const result = run(args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr.trim().split("\n").length, 1);
  }
  function check(message: RegExp) {
    const result = run(["--since", "2025-01-01"]);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, message);
    assert.doesNotMatch(result.stderr, new RegExp(secret));
    assert.equal(result.stderr.trim().split("\n").length, 1);
  }
  check(/gh executable missing/);
  writeFileSync(join(dir, "gh"), `#!/bin/sh\necho '${secret}' >&2\nexit 1\n`, { mode: 0o755 });
  check(/authenticated gh login/);
  writeFileSync(join(dir, "gh"), `#!/bin/sh\ncase "$4" in *Viewer*) echo '{"data":{"viewer":{"login":"me"}}}' ;; *) echo '${secret}' >&2; exit 1 ;; esac\n`);
  check(/search failed/);
  const good = JSON.stringify(dataPull(pull(1, { reviews: page([review("mine")]), reviewThreads: page([opener("other")]) })));
  writeFileSync(join(dir, "gh"), `#!/bin/sh
case "$4" in
  "query=query Viewer"*) echo '{"data":{"viewer":{"login":"me"}}}' ;;
  "query=query Search"*) echo '${JSON.stringify({ data: { search: page([hit(1)]) } })}' ;;
  "query=query Pull"*) echo '${good}' ;;
esac
`);
  const success = run(["--since", "2025-01-01"]);
  assert.equal(success.status, 0);
  assert.equal(success.stderr, "");
  assert.ok(!success.stdout.includes(secret));
  assert.equal(JSON.parse(success.stdout).pullRequests[0].threads[0].id, "other");
});

test("CLI SIGTERM during the login read or a search reports only the interruption", async t => {
  const dir = mkdtempSync(join(tmpdir(), "review-misses-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const started = join(dir, "started");
  const wait = `echo '${secret}' >&2; : > '${started}'; exec /bin/sleep 10`;
  for (const script of [
    `case "$4" in "query=query Viewer"*) ${wait} ;; esac\nexit 1`,
    `case "$4" in "query=query Viewer"*) echo '{"data":{"viewer":{"login":"me"}}}' ;; "query=query Search"*) ${wait} ;; *) exit 1 ;; esac`,
  ]) {
    rmSync(started, { force: true });
    writeFileSync(join(dir, "gh"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    const child = spawn(process.execPath, [SCRIPT, "--since", "2025-01-01"], { env: { PATH: dir, NODE_COMPILE_CACHE } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", chunk => stdout += chunk);
    child.stderr.on("data", chunk => stderr += chunk);
    const closed = once(child, "close");
    while (!existsSync(started) && child.exitCode === null) await delay(10);
    child.kill("SIGTERM");
    const [status] = await closed;
    assert.equal(status, 1);
    assert.equal(stdout, "");
    assert.equal(stderr, "[review-misses] report interrupted\n");
  }
});

test("both roles count all timing classes once and list only the required rows", async () => {
  const a = commit("A"), b = commit("B", "A"), c = commit("C", "A"), m = commit("M", "B", "C");
  const afterMerge = "2026-02-04T00:00:00Z";
  const history = {
    commits: page([a, b, c, m].map(commit => ({ commit }))),
    reviews: page([
      review("merge", { commit: m, submittedAt: "2026-02-03T00:00:00Z" }),
      review("range", { body: "Coverage: commit range; base A; head C", commit: c }),
      review("first", { commit: c, state: "APPROVED", submittedAt: "2026-02-01T01:00:00Z" }),
    ]),
    reviewThreads: page([
      opener("end", { publishedAt: window.until }), opener("before", { publishedAt: window.since }),
      opener("divergent", { originalCommit: b }), opener("newer", { originalCommit: m }),
      opener("covered", { originalCommit: a }), opener("merge", { originalCommit: b, publishedAt: afterMerge }),
      opener("missing", { originalCommit: null }), opener("boundary", { originalCommit: commit("X", "absent") }),
      opener("mine", { author: { login: "ME", __typename: "User" }, pullRequestReview: { id: "first" } }),
    ]),
  };
  const fake = fakeGh(({ operation, vars }) => {
    if (operation === "Viewer") return { data: { viewer: { login: "me" } } };
    if (operation === "Search") return { data: { search: page([hit(2, "b/two"), hit(1, "a/one"), hit(3, "a/one")]) } };
    const n = Number(vars.number);
    if (n === 3) return dataPull(pull(n, { reviewThreads: page([opener("unlisted")]) }));
    return dataPull(pull(n, { ...history, author: { login: n === 1 ? "author" : "me" } }));
  });
  const report = await readReport(window, fake.reader);
  assert.deepEqual(report.diagnostics, []);
  assert.deepEqual([report.complete, report.read, report.found], [true, 3, 3]);
  const [reviewed, own] = report.pullRequests;
  assert.equal(report.pullRequests.length, 2);
  assert.deepEqual([reviewed.role, own.role, reviewed.size, reviewed.url], ["reviewed", "own", 12, "https://example.test/123/456/pull/1"]);
  assert.deepEqual(reviewed.reviews.map(r => r.id), ["range", "first", "merge"]);
  const rows = (entry: typeof reviewed) => entry.threads.map(row => [row.id, row.class]);
  assert.deepEqual(rows(reviewed), [
    ["boundary", "commit-unknown"], ["covered", "at-reviewed-head"], ["divergent", "commit-unknown"],
    ["missing", "commit-unknown"], ["merge", "at-reviewed-head"],
  ]);
  assert.deepEqual(rows(own), [["before", "before-first-review"], ...rows(reviewed).slice(0, 4), ["newer", "newer-commit"], ["merge", "at-reviewed-head"]]);
  const dir = mkdtempSync(join(tmpdir(), "agents-kit-review-misses-page-"));
  try {
    const misses = join(dir, "misses.json"), findings = join(dir, "findings.json");
    writeFileSync(misses, JSON.stringify(report));
    writeFileSync(findings, JSON.stringify({
      date: "2026-03-12", period: { since: "2026-03-10T00:00:00Z", until: "2026-03-11T00:00:00Z", source: "1d" },
      coverage: { conversations: 0, scripted: 0, scouted: 0, marked: { kit: 0, workflow: 0, mistake: 0, cost: 0, other: 0 }, markedConversations: 0, deepRead: 0 },
      findings: [], unread: [], unscouted: [], uncertain: [], notes: [], reviewMisses: { window: "w" },
    }));
    const page = spawnSync(process.execPath, [join(REPO_DIR, "scripts", "session-report.ts"), "render", findings, "--dir", dir, "--review-misses", misses], { encoding: "utf8" });
    assert.deepEqual([page.status, page.stderr], [0, ""]);
    assert.match(readFileSync(page.stdout.trim(), "utf8"), /https:\/\/example\.test\/c\/covered/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const shared = { "before-first-review": 1, "at-reviewed-head": 2, "newer-commit": 1, "commit-unknown": 3 };
  assert.deepEqual(report.totals.threads, { reviewed: { ...shared, "before-first-review": 2 }, own: shared });
  assert.deepEqual([report.totals.atReviewedHead, report.totals.afterApproval, report.totals.ownThreads], [2, 2, 7]);
  assert.deepEqual(report.repositories.map(r => r.repository), ["a/one", "b/two"]);
  for (const timing of Object.keys(shared) as (keyof typeof shared)[]) {
    for (const role of ["own", "reviewed"] as const) {
      assert.equal(report.totals.threads[role][timing], report.repositories.reduce((sum, repo) => sum + repo.totals.threads[role][timing], 0));
    }
  }
  assert.ok(!JSON.stringify(report).includes(secret));
});

test("overlap uses published coordinates and approval uses strict earlier submissions and original dismissed state", async () => {
  const approval = "2026-02-01T10:00:00Z";
  const myAuthor = { login: "me", __typename: "User" };
  const threads = [
    opener("mine", { publishedAt: before, author: myAuthor }, { line: 10 }),
    opener("prior", { publishedAt: window.since }), opener("equal", { publishedAt: approval }),
    opener("equal-mine", { author: myAuthor }, { path: "other", line: 10 }),
    opener("foreign", {}, { path: "other", line: 10 }),
    opener("not-yet", { publishedAt: "2026-02-03T00:00:00Z", author: myAuthor }, { path: "other", line: 8 }),
    opener("fifteen", { author: { login: "robot", __typename: "Bot" } }, { line: null, originalLine: 25 }),
    opener("sixteen", {}, { line: 26 }), opener("no-line", {}, { line: null, originalLine: null }),
  ];
  const initial = pull(1, { author: { login: "me" }, reviews: page([review("dismissed", { state: "DISMISSED", submittedAt: approval })]),
    reviewThreads: page(threads) });
  const fake = fixture(initial, ({ vars, operation }) => {
    assert.equal(operation, "Pulldismissals");
    return dataPull({ dismissals: vars.cursor ? events([{ id: "e", review: { id: "dismissed" }, previousReviewState: "APPROVED" }]) : events([], 1, "d") });
  });
  const report = await readReport(window, fake.reader);
  assert.deepEqual(report.diagnostics, []);
  const rows = new Map(report.pullRequests[0].threads.map(row => [row.id, row]));
  assert.equal(rows.get("prior")?.afterApproval, false);
  assert.equal(rows.get("equal")?.afterApproval, false);
  assert.equal(rows.get("equal")?.class, "before-first-review");
  assert.equal(rows.get("foreign")?.class, "at-reviewed-head");
  assert.equal(rows.get("foreign")?.overlap, false);
  assert.equal(rows.get("fifteen")?.afterApproval, true);
  assert.equal(rows.get("fifteen")?.bot, true);
  assert.equal(rows.get("fifteen")?.overlap, true);
  assert.equal(rows.get("fifteen")?.line, 25);
  assert.equal(rows.get("sixteen")?.bot, false);
  assert.equal(rows.get("sixteen")?.overlap, false);
  assert.equal(rows.get("no-line")?.line, null);
  assert.equal(rows.get("no-line")?.overlap, null);
  assert.equal(rows.get("no-line")?.overlapReason, "missing display line");
  const missing = await readReport(window, fixture(initial, () => dataPull({ dismissals: events() })).reader);
  assert.equal(missing.complete, false);
  assert.ok(missing.diagnostics.includes("123/456#1: thread fifteen: incomplete approval history"));
  assert.equal(missing.pullRequests[0].threads.find(r => r.id === "fifteen")?.afterApproval, null);
});

test("dismissal reads count filtered events instead of the whole timeline", async () => {
  const initial = pull(1, { author: { login: "me" }, reviews: page([review("dismissed", { state: "DISMISSED" })]),
    reviewThreads: page([opener("later")]) });
  const fake = fixture(initial, ({ operation, query }) => {
    assert.equal(operation, "Pulldismissals");
    assert.match(query, /itemTypes:\[REVIEW_DISMISSED_EVENT\]/);
    return dataPull({ dismissals: events([{ id: "e", review: { id: "dismissed" }, previousReviewState: "APPROVED" }]) });
  });
  const report = await readReport(window, fake.reader);
  assert.deepEqual(report.diagnostics, []);
  assert.equal(report.complete, true);
  assert.equal(report.pullRequests[0].threads[0].afterApproval, true);
  const short = await readReport(window, fixture(initial, ({ vars }) => dataPull({ dismissals: vars.cursor ?
    events([{ id: "e", review: { id: "dismissed" }, previousReviewState: "APPROVED" }], 2) :
    events([{ id: "f", review: { id: "other" }, previousReviewState: "COMMENTED" }], 3, "d") })).reader);
  assert.deepEqual(short.diagnostics, ["123/456#1: dismissals: read 2 of 3"]);
  assert.equal(short.complete, false);
});

test("incomplete histories preserve proven ancestry and approvals without guessing missing identities or negative walks", async () => {
  const root = commit("A"), merged = commit("M", "A", "outside"), unknown = commit("U", "boundary");
  const fake = fixture(pull(1, { author: { login: "me" }, reviews: page([review("approved", { commit: merged, state: "APPROVED" })], 2),
    reviewThreads: page([opener("positive", { originalCommit: root }), opener("unknown", { originalCommit: unknown }),
      opener("ghost", { author: null }), opener("missing-date", { publishedAt: null })], 5) }));
  const report = await readReport(window, fake.reader);
  assert.equal(report.complete, false);
  assert.deepEqual(report.pullRequests[0].threads.map(row => [row.id, row.class, row.afterApproval, row.overlap]), [
    ["positive", "at-reviewed-head", true, null], ["unknown", "commit-unknown", true, null],
  ]);
  assert.ok(report.diagnostics.includes("123/456#1: thread thread-ghost: missing opener identity or fields"));
  assert.ok(report.diagnostics.includes("123/456#1: thread thread-missing-date: missing or invalid publication time"));
  const absent = await readReport(window, fixture(pull(1, { author: null })).reader);
  assert.deepEqual([absent.complete, absent.read, absent.pullRequests.length], [false, 0, 0]);
  for (const reviews of [page([], 1), page([review("missing-head", { commit: null })])]) {
    const report = await readReport(window, fixture(pull(1, { reviews, reviewThreads: page([opener("thread")]) })).reader);
    assert.equal(report.pullRequests[0].threads[0].class, "commit-unknown");
  }
});

test("repository-local ancestry uses direct paths, complete negatives and strict reverse paths; cycles and conflicts are partial", async () => {
  const node = (oid: string, parents: string[], complete = true) => ({ oid, parents, complete, date: null });
  const graph = commitGraph([node("A", []), node("B", ["A"]), node("C", ["A"]), node("M", ["B", "C", "boundary"]),
    node("child", ["M"]), node("U", ["unexpanded"], false)]);
  assert.equal(graph.ancestor("B", "C"), false);
  assert.equal(graph.ancestor("B", "M"), true);
  assert.equal(graph.ancestor("U", "M"), null);
  assert.equal(graph.ancestor("child", "M"), false);
  assert.equal(graph.ancestor("unexpanded", "U"), true);
  assert.equal(graph.ancestor(null, "B"), null);
  for (const nodes of [[commit("A", "B"), commit("B", "A")], [commit("A", "B")]]) {
    const report = await readReport(window, fixture(pull(1, {
      commits: page(nodes.map(commit => ({ commit }))), reviews: page([review("rewritten")]), reviewThreads: page([opener("o")]),
    })).reader);
    assert.equal(report.complete, false);
    assert.ok(report.diagnostics.includes("123/456#1: malformed commit graph at A"));
    assert.equal(report.pullRequests[0].threads[0].class, "commit-unknown");
  }
});

test("a timed out gh child cannot release its partial stdout or diagnostics", async t => {
  let observed: { timeout?: number; maxBuffer?: number } | undefined;
  const mocked = t.mock.method(childProcess, "execFile", (_file, _args, options, callback) => {
    observed = options;
    callback(Object.assign(new Error(secret), { killed: true }), JSON.stringify({ data: { body: secret }, errors: [secret] }));
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(new Reader().query("query Viewer { viewer { login } }"), { message: "gh timed out" });
    assert.equal(observed?.timeout, 60000);
    assert.equal(observed?.maxBuffer, 64 * 1024 * 1024);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});

test("a rewritten review head outside PR membership still proves coverage and PR-author threads are excluded", async () => {
  const rewritten = commit("rewritten", "earlier");
  const report = await readReport(window, fixture(pull(1, { commits: page([{ commit: commit("current") }]),
    reviewThreads: page([opener("eligible", { originalCommit: commit("earlier") }), opener("by-author", { author: { login: "AUTHOR", __typename: "User" } })]),
    reviews: page([review("review", { commit: rewritten })]) })).reader);
  assert.deepEqual(report.diagnostics, []);
  assert.deepEqual(report.pullRequests[0].threads.map(row => [row.id, row.class]), [["eligible", "at-reviewed-head"]]);
});

test("every earlier head must precede a newer thread, but one covering head establishes coverage", async () => {
  const reviews = page([review("z", { commit: null }), review("a", { state: "APPROVED" })]);
  const threads = page([opener("covered"), opener("descendant", { originalCommit: commit("B", "A") })]);
  for (const login of ["me", "author"]) {
    const report = await readReport(window, fixture(pull(1, { author: { login }, reviews, reviewThreads: threads })).reader);
    const entry = report.pullRequests[0];
    assert.deepEqual(entry.reviews.map(review => review.id), ["a", "z"]);
    assert.deepEqual(entry.threads.map(row => [row.id, row.class, row.afterApproval]), [
      ["covered", "at-reviewed-head", true], ["descendant", "commit-unknown", true],
    ]);
  }
});

test("overlap stays unknown for an unplaced earlier opener until a comparable line proves a match", async () => {
  const author = { login: "me", __typename: "User" };
  const reviewThreads = page([
    opener("unplaced", { author, publishedAt: before }, { line: null, originalLine: null }),
    opener("placed", { author, publishedAt: window.since }, { line: null, originalLine: 60 }),
    opener("unknown", {}, { line: 20 }), opener("match", {}, { line: 45 }),
    opener("other-path", {}, { path: "other.ts" }),
  ]);
  const report = await readReport(window, fixture(pull(1, { author: { login: "me" }, reviewThreads })).reader);
  assert.equal(report.complete, true);
  assert.deepEqual(report.pullRequests[0].threads.map(row => [row.id, row.overlap]), [
    ["match", true], ["other-path", false], ["unknown", null],
  ]);
  assert.ok(report.pullRequests[0].threads.find(row => row.id === "unknown")?.overlapReason);
});

test("an unidentified later opener cannot affect overlap for an earlier row", async () => {
  const reviewThreads = page([
    opener("earlier", { publishedAt: window.since }), opener("later", { author: null, publishedAt: during }),
    opener("after-both", { publishedAt: "2026-02-03T00:00:00Z" }),
  ]);
  const report = await readReport(window, fixture(pull(1, { author: { login: "me" }, reviewThreads })).reader);
  assert.equal(report.complete, false);
  assert.ok(report.diagnostics.some(message => message.includes("123/456#1") && message.includes("later")));
  assert.deepEqual(report.pullRequests[0].threads.map(row => [row.id, row.overlap]), [
    ["earlier", false], ["after-both", null],
  ]);
});

test("a review with a missing author introduces uncertainty only after its submission", async () => {
  const reviews = page([review("unidentified", { author: null, state: "APPROVED", submittedAt: during })]);
  const reviewThreads = page([
    opener("earlier", { publishedAt: window.since }), opener("equal", { publishedAt: during }),
    opener("later", { publishedAt: "2026-02-03T00:00:00Z" }),
  ]);
  const report = await readReport(window, fixture(pull(1, { author: { login: "me" }, reviews, reviewThreads })).reader);
  assert.equal(report.complete, false);
  assert.ok(report.diagnostics.some(message => message.includes("123/456#1") && message.includes("unidentified")));
  assert.deepEqual(report.pullRequests[0].threads.map(row => [row.id, row.class, row.afterApproval]), [
    ["earlier", "before-first-review", false], ["equal", "before-first-review", false], ["later", "commit-unknown", null],
  ]);
});

test("GraphQL errors on individual authors preserve known submission times and overlap coordinates", async () => {
  const late = "2026-02-03T00:00:00Z";
  const fake = fakeGh(({ operation }) => {
    if (operation === "Viewer") return { data: { viewer: { login: "me" } } };
    if (operation === "Search") return { data: { search: page([hit(1)]) } };
    return { ...dataPull(pull(1, { author: { login: "me" },
      reviews: page([review("unknown", { author: null, submittedAt: during })]),
      reviewThreads: page([opener("early", { publishedAt: during }), opener("unknown", { author: null }),
        opener("near", { publishedAt: late }), opener("far", { publishedAt: late }, { line: 100 })]),
    })), errors: [
      { path: ["repository", "pullRequest", "reviews", "nodes", 0, "author"] },
      { path: ["repository", "pullRequest", "reviewThreads", "nodes", 1, "comments", "nodes", 0, "author"] },
    ] };
  });
  const report = await readReport(window, fake.reader);
  assert.equal(report.complete, false);
  assert.ok(report.diagnostics.includes("123/456#1: reviews: GraphQL error"));
  assert.ok(report.diagnostics.includes("123/456#1: reviewThreads: GraphQL error"));
  assert.deepEqual(report.pullRequests[0].threads.map(row => [row.id, row.class, row.afterApproval, row.overlap]), [
    ["early", "before-first-review", false, false], ["far", "commit-unknown", false, false], ["near", "commit-unknown", false, null],
  ]);
});

const firstSubmission = "2026-01-10T00:00:00Z";
const secondSubmission = "2026-01-20T00:00:00Z";
const h1 = commit("H1", "base", "boundary"), h2 = commit("H2", "H1"), h3 = commit("H3", "H2");
const rounds = [
  review("first", { commit: h1, submittedAt: firstSubmission }),
  review("second", { commit: h2, submittedAt: secondSubmission }),
  review("repeat", { commit: h2, submittedAt: window.since }),
  review("third", { commit: h3, submittedAt: window.since }),
  review("range", { commit: commit("outside"), body: "Coverage: commit range; base a; head b" }),
];
const mine = (id: string, reviewId: string, fields: Row = {}, anchor: Row = {}) =>
  opener(id, { author: { login: "ME", __typename: "User" }, pullRequestReview: { id: reviewId }, originalCommit: h3, ...fields }, anchor);
const blameData = (ranges: unknown) => ({ data: { repository: { object: { blame: { ranges } } } } });
const range = (start: number, end: number, commit: Row) => ({ startingLine: start, endingLine: end, commit });
const prHistory = { reviews: page(rounds), commits: page([h2, h3].map(commit => ({ commit }))) };

test("rounds follow the publishing review while blame and overlap use their respective original and displayed lines", async () => {
  const comments = [mine("prior", "first", { publishedAt: secondSubmission }, { line: 30 }),
    mine("range", "range", {}, { path: "other.ts" }), mine("first", "first", {}, { path: "other.ts" }),
    mine("second", "second", { originalCommit: h1, body: "🟡 Major (Pre-existing) " + secret }, { line: 45, originalLine: 1 }),
    mine("repeated", "repeat", { originalCommit: h1, body: "🔵 FYI " + secret }, { line: 46, originalLine: 9 })];
  const fake = fakeGh(({ operation, vars }) => {
    if (operation === "Viewer") return { data: { viewer: { login: "me" } } };
    if (operation === "Search") return { data: { search: page([hit(1, "x/a"), hit(2, "x/a"), hit(3, "x/b"), hit(4, "x/a")]) } };
    if (operation === "Blame") {
      assert.deepEqual([vars.oid, vars.path], ["H1", "file.ts"]);
      return blameData([range(1, 9, h1)]);
    }
    const n = Number(vars.number);
    return dataPull(pull(n, { ...prHistory, author: { login: n === 4 ? "me" : "author" }, reviewThreads: page(comments) }));
  });
  const report = await readReport(window, fake.reader);
  assert.deepEqual(report.diagnostics, []);
  assert.deepEqual(report.pullRequests.map(entry => entry.number), [1, 2, 3]);
  assert.deepEqual(fake.calls.filter(call => call.operation === "Blame").map(call => call.vars.repo).sort(), ["a", "b"]);
  assert.deepEqual(report.pullRequests[0].findings.map(row => [row.id, row.class, row.round, row.line, row.overlap, row.preExisting, row.severity]), [
    ["repeated", "present-at-round-1", 2, 46, false, false, "fyi"], ["second", "present-at-round-1", 2, 45, true, true, "major"],
  ]);
  assert.deepEqual(report.repositories.map(r => r.totals.oldLineFindings), [4, 2]);
  assert.deepEqual([report.totals.oldLineFindings, report.totals.laterRoundFindings], [6, 6]);
  assert.ok(!JSON.stringify(report).includes(secret));
});

test("fixed-cutoff acquisition counts each blame and timing class before row selection for only the chosen repositories", async () => {
  const cutoff = "2026-02-03T00:00:00Z";
  const oldWindow = reportWindow(window.since, cutoff), nextWindow = reportWindow(cutoff, window.until);
  const dates = (oid: string, committedDate: string) => ({ ...commit(oid, "unexpanded"), committedDate });
  const blamed = [commit("base"), h1, h2, h3, dates("estimated-old", before),
    dates("estimated-new", secondSubmission), dates("between", "2026-01-15T00:00:00Z")];
  const expected = { "before-round-1": 1, "present-at-round-1": 1, "present-at-earlier-round": 1, "new-code": 1,
    "approximate-before-round-1": 1, "approximate-new-code": 1, "blame-unavailable": 1 };
  const timing = { "before-first-review": 1, "at-reviewed-head": 1, "newer-commit": 1, "commit-unknown": 1 };
  for (const [interval, side] of [[oldWindow, "left"], [nextWindow, "right"]] as const) {
    const started = Date.now();
    const fake = fakeGh(async ({ operation, vars }) => {
      if (operation === "Viewer") {
        await delay(5);
        assert.ok(Date.now() > started);
        return { data: { viewer: { login: "me" } } };
      }
      if (operation === "Search") return { data: { search: page([hit(1, "x/a"), hit(2, "x/a"), hit(3, "x/a"), hit(4, "x/excluded")]) } };
      if (operation === "Blame") return blameData(blamed.map((commit, i) => range(i + 1, i + 1, commit)));
      const n = Number(vars.number);
      const threads = [during, cutoff].flatMap((publishedAt, i) => {
        const prefix = i === 0 ? "left" : "right";
        if (n !== 1) return [opener(prefix, { publishedAt })];
        return [
          ...blamed.map((_, j) => mine(prefix + j, "third", { publishedAt }, { originalLine: j + 1 })),
          opener(prefix + "-covered", { publishedAt, originalCommit: h1 }),
          opener(prefix + "-newer", { publishedAt, originalCommit: commit("next", "H3") }),
          opener(prefix + "-unknown", { publishedAt, originalCommit: null }),
        ];
      });
      return dataPull(pull(n, { ...(n === 1 ? prHistory : {}), author: { login: n === 3 ? "me" : "author" }, reviewThreads: page(threads) }));
    });
    const report = await readReport(interval, fake.reader, new Set(["x/a"]));
    assert.deepEqual(report.diagnostics, []);
    assert.deepEqual([report.found, report.read], [3, 3]);
    assert.equal(fake.calls.some(call => call.vars.repo === "excluded"), false);
    assert.deepEqual(report.totals.blame, expected);
    assert.deepEqual(report.totals.threads.reviewed, timing);
    assert.deepEqual([report.totals.atReviewedHead, report.totals.ownThreads], [1, 1]);
    assert.deepEqual([report.totals.laterRoundFindings, report.totals.oldLineFindings, report.totals.approximateOldLineFindings], [7, 3, 1]);
    assert.deepEqual(report.repositories, [{ repository: "x/a", totals: report.totals }]);
    const rows = report.pullRequests[0].findings;
    assert.deepEqual(rows.map(row => row.id), [0, 1, 2, 4, 5, 6].map(i => side + i));
    assert.deepEqual(rows.map(row => row.class), Object.keys(expected).filter(kind => kind !== "new-code"));
    assert.match(rows.at(-1)!.reason!, /between/);
    assert.equal(rows.every(row => row.round === 3 && row.severity === "unmarked"), true);
    assert.ok(!JSON.stringify(report).includes(secret));
  }
});

test("date equality, incomplete PR membership, and exact ancestry take precedence over estimates", async () => {
  const one = async (blamed: Row, reviewId: string, complete = true) => {
    const fake = fixture(pull(1, { ...prHistory, commits: page([{ commit: h3 }], complete ? 1 : 2),
      reviewThreads: page([mine("finding", reviewId)]) }), () => blameData([range(10, 10, blamed)]));
    return readReport(window, fake.reader);
  };
  const atFirst = { ...commit("estimate", "unknown"), committedDate: firstSubmission };
  for (const [blamed, reviewId, complete, expected] of [
    [atFirst, "second", true, "approximate-new-code"], [atFirst, "third", true, "blame-unavailable"],
    [{ ...atFirst, committedDate: secondSubmission }, "third", true, "approximate-new-code"],
    [atFirst, "third", false, "blame-unavailable"], [commit("base"), "second", false, "present-at-round-1"],
    [h2, "third", false, "present-at-earlier-round"], [h3, "third", false, "new-code"],
  ] as const) {
    const report = await one(blamed, reviewId, complete);
    assert.equal(report.complete, complete);
    assert.equal(report.totals.blame[expected], 1);
    assert.equal(report.totals.laterRoundFindings, 1);
    assert.equal(report.pullRequests.length === 0, expected === "new-code");
  }
  const missingDate = await one({ ...atFirst, committedDate: null }, "third");
  assert.equal(missingDate.totals.blame["blame-unavailable"], 1);
  assert.equal(missingDate.complete, false);
  assert.ok(missingDate.diagnostics.some(reason => reason.includes("blame H3 file.ts: missing commit date")));
});

test("failed and malformed blame reads name the snapshot, preserve every established round and omit response bodies", async () => {
  const initial = pull(1, { ...prHistory, reviewThreads: page([mine("one", "second"), mine("two", "third")]) });
  for (const response of [null, blameData(null), blameData([range(0, 2, h1)]), blameData([range(10, 10, {})]),
    blameData([range(1, 10, h1), range(10, 20, h2)]), { ...blameData([]), errors: [{ message: secret }] }]) {
    const fake = fixture(initial, () => { if (!response) throw Error(secret); return response; });
    const report = await readReport(window, fake.reader);
    assert.equal(report.complete, false);
    assert.ok(report.diagnostics.some(reason => reason.includes("123/456#1: blame H3 file.ts:")));
    assert.deepEqual(report.pullRequests[0].findings.map(row => [row.round, row.class]), [[2, "blame-unavailable"], [3, "blame-unavailable"]]);
    assert.equal(report.totals.blame["blame-unavailable"], 2);
    assert.equal(fake.calls.filter(call => call.operation === "Blame").length, 1);
    assert.ok(!JSON.stringify(report).includes(secret));
  }
});

test("unsupported anchors and unmatched ranges are unavailable on a complete read", async () => {
  const comments = [mine("left", "second", {}, { diffSide: "LEFT" }), mine("file", "second", {}, { subjectType: "FILE" }),
    mine("line", "second", {}, { originalLine: null }), mine("snapshot", "second", { originalCommit: null }),
    mine("unmatched", "second", {}, { line: 2, originalLine: 12 })];
  const fake = fixture(pull(1, { ...prHistory, reviewThreads: page(comments) }), () => blameData([range(1, 10, h1)]));
  const report = await readReport(window, fake.reader);
  assert.deepEqual(report.diagnostics, []);
  assert.equal(report.totals.blame["blame-unavailable"], 5);
  assert.deepEqual(report.pullRequests[0].findings.map(row => [row.id, row.reason]), [
    ["file", "no line-level anchor"], ["left", "no right-side anchor"], ["line", "missing original line"],
    ["snapshot", "missing original snapshot"], ["unmatched", "no blame range contains the original line"],
  ]);
  assert.equal(fake.calls.filter(call => call.operation === "Blame").length, 1);
});

test("incomplete and simultaneous round history reports only findings whose round can be assigned", async () => {
  const unknownHead = review("missing", { commit: null, submittedAt: firstSubmission });
  for (const [reviews, finding] of [
    [page(rounds, rounds.length + 1), mine("f", "third")], [page([...rounds, unknownHead]), mine("f", "third")],
    [page(rounds), mine("f", "deleted")], [page(rounds), mine("f", "third", { pullRequestReview: null })],
    [page([...rounds, review("tie", { commit: commit("tie"), submittedAt: secondSubmission })]), mine("f", "repeat")],
  ] as const) {
    const report = await readReport(window, fixture(pull(1, { reviews, reviewThreads: page([finding]) })).reader);
    assert.equal(report.complete, false);
    assert.equal(report.totals.laterRoundFindings, 0);
    assert.ok(report.diagnostics.some(reason => reason.includes("123/456#1: finding f:")));
  }
  const laterGap = review("later", { commit: null, submittedAt: window.since });
  const fake = fixture(pull(1, { reviews: page([...rounds, laterGap]), reviewThreads: page([mine("known", "repeat")]) }),
    () => blameData([range(1, 20, h1)]));
  const report = await readReport(window, fake.reader);
  assert.deepEqual(report.diagnostics, []);
  assert.equal(report.pullRequests[0].findings[0].round, 2);
});

test("finding flags recognize only leading current or legacy markers and the attached label", () => {
  for (const [prefix, severity] of [
    ["🔴 Critical", "critical"], ["Critical:", "critical"], ["🔴 **Critical:**", "critical"], ["**Major:**", "major"],
    ["**🔴** **Critical**:", "critical"],
    ["🟡 Major", "major"], ["Major:", "major"], ["🟢 Minor", "minor"], ["Nit:", "minor"], ["Optional:", "minor"],
    ["🔵 FYI", "fyi"], ["FYI:", "fyi"], ["**FYI**:", "fyi"],
  ]) {
    assert.deepEqual(findingMarker(prefix + " (Pre-existing) " + secret), { severity, preExisting: true });
    assert.deepEqual(findingMarker(prefix + " message mentions (Pre-existing)"), { severity, preExisting: false });
  }
  for (const body of ["What about Major: this?", "Critical defect", "🔴 Criticality", "Critical:ity", "🟢 Major", secret]) {
    assert.deepEqual(findingMarker(body), { severity: "unmarked", preExisting: false });
  }
  assert.deepEqual(findingMarker("(Pre-existing) " + secret), { severity: "unmarked", preExisting: true });
});

test("shared blame keeps PR membership local and count-only findings contribute to repository totals", async () => {
  const unplaced = commit("unplaced", "unexpanded");
  const backAtFirst = review("back-at-first", { commit: h1, submittedAt: window.since });
  const fake = fakeGh(({ operation, vars }) => {
    if (operation === "Viewer") return { data: { viewer: { login: "me" } } };
    if (operation === "Search") return { data: { search: page([hit(1, "x/a"), hit(2, "x/a"), hit(3, "x/b")]) } };
    if (operation === "Blame") return blameData([range(10, 10, vars.repo === "a" ? unplaced : h3)]);
    const n = Number(vars.number);
    const commits = n === 1 ? [h2, h3, unplaced] : [h2, h3];
    return dataPull(pull(n, {
      commits: page(commits.map(commit => ({ commit }))),
      reviews: page([...rounds, backAtFirst]),
      reviewThreads: page([mine("back", "back-at-first"), mine("finding", "third")]),
    }));
  });
  const report = await readReport(window, fake.reader);
  assert.deepEqual(report.diagnostics, []);
  assert.deepEqual(report.pullRequests.map(pr => [pr.number, pr.findings.map(row => [row.id, row.class])]), [
    [1, [["finding", "blame-unavailable"]]], [2, [["finding", "approximate-before-round-1"]]],
  ]);
  assert.deepEqual(report.repositories.map(({ repository, totals }) => [
    repository, totals.laterRoundFindings, totals.approximateOldLineFindings, totals.blame["new-code"],
  ]), [["x/a", 2, 1, 0], ["x/b", 1, 0, 1]]);
  assert.deepEqual([report.totals.laterRoundFindings, report.totals.oldLineFindings,
    report.totals.approximateOldLineFindings, report.totals.blame["new-code"]], [3, 0, 1, 1]);
});

test("commits read through compare complete PR membership and graph nodes for a before-round-1 finding", async () => {
  const initial = long({
    reviews: page([review("first", { commit: chain[255], submittedAt: firstSubmission }), review("second", { commit: chain[262], submittedAt: secondSubmission })]),
    reviewThreads: page([mine("finding", "second", { originalCommit: chain[262] })]),
  });
  const run = (fail: boolean) => {
    const fake = fixture(initial, call => {
      if (call.operation === "Blame") return blameData([range(10, 10, commit(sha(0)))]);
      if (fail && call.vars.page === "2") throw Error(secret);
      return comparePage(call);
    });
    return readReport(window, fake.reader);
  };
  const report = await run(false);
  assert.deepEqual(report.diagnostics, []);
  assert.equal(report.complete, true);
  assert.deepEqual(report.pullRequests[0].findings.map(row => [row.id, row.class, row.round]), [["finding", "before-round-1", 2]]);
  const failed = await run(true);
  assert.equal(failed.complete, false);
  assert.equal(failed.totals.blame["before-round-1"], 0);
  assert.equal(failed.totals.laterRoundFindings, 1);
});
