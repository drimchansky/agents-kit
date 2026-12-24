import "./fixtures/compile-cache.ts";
import assert from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "session-report.ts");
const TEST_ROOT = mkdtempSync(join(tmpdir(), "agents-kit-session-report-"));

after(() => rmSync(TEST_ROOT, { recursive: true, force: true }));

function run(args: readonly string[]) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: { ...process.env, TZ: "Asia/Dubai" } });
}

function finding(extra: object = {}): object {
  return {
    lens: "mistake", level: "medium", behavior: "Edits a file it never read", cause: "The read went through a shell", consequence: "The edit failed",
    nextStep: "Read the file first", locators: ["/logs/a.jsonl:12"], conversations: 1, ...extra,
  };
}

function missed(conversation: string, extra: object = {}): object {
  return { conversation, reason: "no reader returned it", paths: ["/logs/c.jsonl"], marks: [], ...extra };
}

function findings(extra: object = {}): object {
  return {
    date: "2026-03-12", period: { since: "2026-03-10T20:00:00Z", until: "2026-03-11T20:00:00Z", source: "From the argument 1d" },
    coverage: { conversations: 9, scripted: 4, scouted: 8, marked: { kit: 1, workflow: 0, mistake: 2, cost: 0, other: 0 }, markedConversations: 3, deepRead: 2 },
    findings: [finding()], unread: [missed("c007")], unscouted: [missed("c008")], uncertain: [], notes: [], reviewMisses: { window: "Since 2026-03-01", skipped: "declined" }, ...extra,
  };
}

function missReport(extra: object = {}): object {
  return {
    until: "2026-03-12T08:00:00.000Z", complete: true, diagnostics: [],
    totals: { atReviewedHead: 3, afterApproval: 1, ownThreads: 4, oldLineFindings: 5, laterRoundFindings: 6, approximateOldLineFindings: 2 },
    pullRequests: [], ...extra,
  };
}

function store(value: unknown): { path: string; dir: string } {
  const root = mkdtempSync(join(TEST_ROOT, "run-"));
  const path = join(root, "findings.json");
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
  return { path, dir: join(root, "state") };
}

function render(value: object, misses?: object): { html: string; page: string; dir: string; path: string } {
  const { path, dir } = store(value);
  const args = ["render", path, "--dir", dir];
  if (misses) {
    writeFileSync(join(dirname(path), "misses.json"), JSON.stringify(misses));
    args.push("--review-misses", join(dirname(path), "misses.json"));
  }
  const { status, stdout, stderr } = run(args);
  assert.strictEqual(status, 0, stderr);
  const page = stdout.trim();
  return { html: readFileSync(page, "utf8"), page, dir, path };
}

function section(html: string, id: string): string {
  return new RegExp(`<section id="${id}">[\\s\\S]*?</section>`).exec(html)?.[0] ?? "";
}

test("markup and script from a transcript show as text everywhere in the page", () => {
  const hostile = `<script>alert("x")</script> & <img src=x onerror='go()'>`;
  const shown = "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;img src=x onerror=&#39;go()&#39;&gt;";
  const entry = missed(`c007 ${hostile}`, { reason: hostile, paths: [hostile], marks: [hostile] });
  const { html } = render(findings({
    period: { since: "2026-03-10T20:00:00Z", until: "2026-03-11T20:00:00Z", source: hostile },
    findings: [finding({ lens: "kit", behavior: hostile, cause: hostile, consequence: hostile, nextStep: hostile, rule: hostile, excerpt: hostile, locators: [`${hostile}:1`] })],
    unread: [entry], unscouted: [entry], uncertain: [hostile], notes: [hostile], reviewMisses: { window: hostile, skipped: hostile },
  }));
  assert.strictEqual(html.split(shown).length - 1, 20);
  assert.ok(!html.includes("<img"));
  assert.deepStrictEqual(html.match(/<script[^>]*>/g), ['<script type="application/json" id="findings">']);
});

test("markup in a review-miss report shows as text", () => {
  const hostile = "<img src=x onerror='go()'>";
  const { html } = render(findings({ reviewMisses: { window: "Since 2026-03-01" } }), missReport({
    complete: false, diagnostics: [hostile],
    pullRequests: [{ repository: hostile, number: 7, role: hostile, url: `https://x/"${hostile}`, size: 1, threads: [
      { url: `https://x/"${hostile}`, path: hostile, line: 1, class: "at-reviewed-head" }, { url: null, path: hostile, line: 1, class: "at-reviewed-head" },
    ] }],
  }));
  assert.ok(!html.includes("<img"));
  assert.strictEqual(html.split("&lt;img src=x onerror=&#39;go()&#39;&gt;").length - 1, 9);
});

test("the page blocks scripts and every external load, and its policy admits only its own style", () => {
  const { html } = render(findings());
  const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1] ?? "";
  const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
  assert.strictEqual(policy, `default-src 'none'; style-src 'sha256-${createHash("sha256").update(style).digest("base64")}'; base-uri 'none'; form-action 'none'`);
  assert.doesNotMatch(html, /<(?:link|img|iframe|object|embed)\b|\ssrc=|@import|url\(|\sstyle=|\son\w+=/i);
});

test("findings rank by level and then by conversations under their lens, with repeats dated", () => {
  const { html } = render(findings({
    findings: [
      finding({ level: "low", behavior: "low nine", conversations: 9 }), finding({ level: "high", behavior: "high one" }),
      finding({ behavior: "medium two", conversations: 2, repeatOf: "2026-03-02" }), finding({ behavior: "medium five", conversations: 5 }),
      finding({ lens: "cost", behavior: "cost one" }),
    ],
  }));
  const titles = (id: string) => [...section(html, id).matchAll(/<h3>(.*?)<\/h3>/g)].map((match) => match[1]);
  assert.deepStrictEqual(titles("mistake"), ["high one", "medium five", "medium two", "low nine"]);
  assert.deepStrictEqual(titles("cost"), ["cost one"]);
  assert.match(section(html, "kit"), /No finding\./);
  assert.match(section(html, "mistake"), /Repeats a finding from 2026-03-02<\/span><\/p>\n<h3>medium two/);
  assert.strictEqual(html.match(/Repeats a finding/g)?.length, 1);
});

test("unread and unscouted conversations are listed with their marks and paths", () => {
  const { html } = render(findings({
    unread: [missed("c007", { reason: "beyond the cap of 20", marks: ["kit, high: asked twice"] })],
    unscouted: [missed("c008", { reason: "no scout returned it", paths: ["/logs/d.jsonl"] })],
  }));
  for (const text of ["c007", "beyond the cap of 20", "/logs/c.jsonl", "kit, high: asked twice"]) assert.ok(section(html, "unread").includes(text), text);
  for (const text of ["c008", "no scout returned it", "/logs/d.jsonl"]) assert.ok(section(html, "unscouted").includes(text), text);
});

test("the review-miss section shows totals, PR lines and caveats, or the reason it was skipped", () => {
  const misses = missReport({
    complete: false, diagnostics: ["o/r#7: reviews: page limit"],
    pullRequests: [{
      repository: "o/r", number: 7, role: "reviewed", url: "https://github.com/o/r/pull/7", size: 120,
      threads: [
        { url: "https://github.com/o/r/pull/7#t1", path: "a.ts", line: 9, class: "at-reviewed-head" },
        { url: "https://github.com/o/r/pull/7#t2", path: "b.ts", line: 2, class: "commit-unknown" },
        { url: "javascript:go()", path: "c.ts", line: null, class: "at-reviewed-head" },
      ],
    }],
  });
  const read = section(render(findings({ reviewMisses: { window: "Since 2026-03-01" } }), misses).html, "review-misses");
  assert.match(read, /reviewed: 3, of which 1 followed/);
  assert.match(read, /own PRs: 4</);
  assert.match(read, /covered: 5 of 6, plus 2 estimated/);
  assert.match(read, /<a href="https:\/\/github\.com\/o\/r\/pull\/7" rel="noreferrer">o\/r#7<\/a>, reviewed, 120 changed lines/);
  assert.match(read, /#t1" rel="noreferrer">a\.ts:9<\/a>, reviewed PR/);
  assert.ok(!read.includes("b.ts") && !read.includes("javascript:"), "only reviewed-head threads and https links appear");
  assert.match(read, /provisional[\s\S]*o\/r#7: reviews: page limit/);
  assert.match(read, /candidate miss/);
  const complete = section(render(findings({ reviewMisses: { window: "Since 2026-03-01" } }), { ...misses, complete: true, diagnostics: [] }).html, "review-misses");
  assert.ok(!complete.includes("provisional"));
  assert.match(section(render(findings()).html, "review-misses"), /<p>skipped \(declined\)<\/p>/);
});

test("embedded data reads back equal to its input, even when an excerpt closes a script", () => {
  const input = findings({ findings: [finding({ excerpt: 'a</script><!-- <script type="application/json" id="findings">{} \u2028 é' })] });
  const { page } = render(input);
  const { status, stdout } = run(["data", page]);
  assert.strictEqual(status, 0);
  assert.deepStrictEqual(JSON.parse(stdout), input);
});

test("a second page on one date adds its time and keeps the first", () => {
  const { path, dir, page, html } = render(findings());
  assert.strictEqual(page, join(dir, "session-findings-2026-03-12.html"));
  assert.strictEqual(statSync(page).mode & 0o777, 0o600);
  const second = run(["render", path, "--dir", dir]).stdout.trim();
  assert.match(second, /\/session-findings-2026-03-12-\d{4}\.html$/);
  assert.strictEqual(readFileSync(page, "utf8"), html);
  assert.deepStrictEqual(readdirSync(dir).sort(), [second.split("/").at(-1), "session-findings-2026-03-12.html"].sort());
});

test("an invalid findings file leaves no page and exits 1 with its problems", () => {
  const period = (since: string, until = "2026-03-11T20:00:00Z") => findings({ period: { since, until, source: "From the argument 1d" } });
  const located = (locator: string) => findings({ findings: [finding(), finding({ locators: ["/logs/a.jsonl:12", locator] })] });
  const covered = (extra: object) => ({ ...(findings() as { coverage: object }).coverage, ...extra });
  const twice = covered({ markedConversations: 4 });
  const cases: [unknown, RegExp][] = [
    ["{", /is not JSON/],
    [{}, /date must be[\s\S]*findings must be a list/],
    [findings({ date: "2026-02-30" }), /date must be/],
    [findings({ findings: [finding({ lens: "speed" })] }), /findings\[0\]\.lens/],
    [findings({ findings: [finding({ lens: ["mistake"] })] }), /findings\[0\]\.lens/],
    [findings({ findings: [finding({ level: "urgent" })] }), /findings\[0\]\.level/],
    [findings({ findings: [finding({ lens: "kit" })] }), /findings\[0\]\.rule/],
    [findings({ findings: [finding({ locators: ["/logs/a.jsonl"] })] }), /findings\[0\]\.locators/],
    [findings({ unread: [{ conversation: "c1" }] }), /unread\[0\]\.reason/],
    [findings({ reviewMisses: { window: "Since 2026-03-01" } }), /either reviewMisses\.skipped or --review-misses/],
    [findings({ unscouted: [] }), /unscouted must list 1 conversation/],
    [findings({ unread: [missed("c1"), missed("c2")] }), /unread must list 1 conversation/],
    [findings({ coverage: twice, unread: [missed("c007"), missed("c007, the parser fix")] }), /unread names c007 more than once/],
    [findings({ unread: [missed("the parser fix")] }), /unread\[0\]\.conversation must start with the index's ID/],
    [findings({ coverage: twice, unread: [missed("c007"), missed("The parser fix, c007")] }), /unread\[1\]\.conversation must start with the index's ID/],
    [findings({ coverage: covered({ scripted: 10 }) }), /coverage\.scripted must not be above coverage\.conversations/],
    [findings({ coverage: covered({ markedConversations: 10, deepRead: 9 }) }), /coverage\.markedConversations must not be above coverage\.conversations/],
    [findings({ coverage: covered({ scouted: 10 }) }), /^(?!.*must list)[^\n]*coverage\.scouted must not be above coverage\.conversations/s],
    [findings({ coverage: covered({ deepRead: 4 }) }), /^(?!.*must list)[^\n]*coverage\.deepRead must not be above coverage\.markedConversations/s],
    [findings({ coverage: covered({ marked: { kit: 1, workflow: 0, mistake: 4, cost: 0, other: 0 } }) }), /coverage\.marked\.mistake must not be above coverage\.markedConversations/],
    [findings({ findings: [finding(), finding({ conversations: 10 })] }), /findings\[1\]\.conversations must not be above coverage\.conversations/],
    [period("2026-03-12T20:00:00Z"), /period\.since must be before period\.until/], [period("2026-03-11T20:00:00Z"), /period\.since must be before period\.until/],
    [period("2026-03-10"), /period\.since must be a real date and time with its zone/], [period("2026-03-10T20:00:00"), /period\.since must be a real date/],
    [period("2026-02-30T20:00:00Z"), /period\.since must be a real date/], [period("2026-03-10T20:00:00Z", "March 11, 2026"), /period\.until must be a real date/],
    [located(":12"), /findings\[1\]\.locators/], [located("/logs/a.jsonl:0"), /findings\[1\]\.locators/], [located("f2:140"), /findings\[1\]\.locators/],
  ];
  for (const [value, problem] of cases) {
    const { path, dir } = store(value);
    const { status, stdout, stderr } = run(["render", path, "--dir", dir]);
    assert.deepStrictEqual([status, stdout, existsSync(dir)], [1, "", false], String(problem));
    assert.match(stderr, problem);
  }
});

test("a malformed review-miss report leaves no page and exits 1 with each problem", () => {
  const listing = (thread: unknown) => missReport({ pullRequests: [{ repository: "o/r", number: 7, role: "own", size: 3, threads: [thread] }] });
  const cases: [unknown, RegExp][] = [
    [[], /until[\s\S]*complete[\s\S]*totals\.atReviewedHead[\s\S]*totals\.approximateOldLineFindings[\s\S]*pullRequests/],
    [missReport({ until: "soon" }), /until/], [missReport({ complete: "yes" }), /complete/], [missReport({ diagnostics: [7] }), /diagnostics/],
    [missReport({ totals: { atReviewedHead: 3 } }), /totals\.afterApproval/], [missReport({ pullRequests: [{ repository: "o/r", number: 7, role: "own", threads: [] }] }), /pullRequests/],
    [listing(null), /pullRequests/], [listing({ class: "late" }), /pullRequests/], [missReport({ diagnostics: ["o/r#7: reviews: page limit"] }), /is complete but lists diagnostics/],
  ];
  for (const [value, problem] of cases) {
    const { path, dir } = store(findings({ reviewMisses: { window: "Since 2026-03-01" } }));
    const misses = store(value).path;
    const { status, stdout, stderr } = run(["render", path, "--dir", dir, "--review-misses", misses]);
    assert.deepStrictEqual([status, stdout, existsSync(dir)], [1, "", false], String(problem));
    assert.match(stderr, problem);
  }
});

test("an earlier page that render would refuse today still gives its data", () => {
  const { page, html } = render(findings());
  const changes = [['"scouted":8', '"scouted":6'], ['"/logs/a.jsonl:12"', '"f2:12"'], ['"until":"2026-03-11T20:00:00Z"', '"until":"2026-03-09"'], ['"scripted":4', '"scripted":40'], ['"c007"', '"the parser fix"']];
  writeFileSync(page, changes.reduce((text, [from, to]) => text.replace(from, to), html));
  const { status, stdout } = run(["data", page]);
  const { coverage, findings: [{ locators }], period, unread: [{ conversation }] } = JSON.parse(stdout);
  assert.deepStrictEqual([status, coverage.scouted, coverage.scripted, locators, period.until, conversation], [0, 6, 40, ["f2:12"], "2026-03-09", "the parser fix"]);
});

test("a page without findings data exits 1, and bad usage or an unreadable file exits 2", () => {
  const { path } = store("<html></html>");
  assert.strictEqual(run(["data", path]).status, 1);
  for (const args of [[], ["render", path], ["data"], ["data", path, "--dir", "x"], ["print", path], ["data", join(TEST_ROOT, "absent.html")]]) {
    assert.strictEqual(run(args).status, 2, args.join(" "));
  }
});
