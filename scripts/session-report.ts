#!/usr/bin/env node
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

process.stdout.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code !== "EPIPE" && err.code !== "ENOTCONN") throw err;
});

type JsonObject = Record<string, unknown>;

const LENSES = {
  kit: "Kit usage friction",
  workflow: "Workflow tips",
  mistake: "Frequent agent mistakes",
  cost: "Speed, tokens and accuracy",
  other: "Other insights",
} as const;
const LEVELS = ["high", "medium", "low"] as const;
const MISS_TOTALS = ["atReviewedHead", "afterApproval", "ownThreads", "oldLineFindings", "laterRoundFindings", "approximateOldLineFindings"];
const MISS_CLASSES: readonly unknown[] = ["before-first-review", "at-reviewed-head", "newer-commit", "commit-unknown"];
const DATA_OPEN = '<script type="application/json" id="findings">';
const DATA_CLOSE = "</script>";
const CAVEATS = [
  "An old-line finding is only a candidate miss, because a newer change elsewhere may have caused it.",
  "A history rewrite can hide earlier coverage.",
  "Delta reviews leave fewer chances to recover older findings.",
  "A reposted finding can appear as a late one.",
];
const STYLE = `
:root { color-scheme: light dark; --page: #f7f7f5; --card: #ffffff; --text: #1d1f23; --soft: #5b6069; --line: #dcdee2; --high: #a4262c; --medium: #8a5a00; --low: #44546a; --link: #0b5cad; }
@media (prefers-color-scheme: dark) { :root { --page: #15171a; --card: #1e2125; --text: #e7e9ec; --soft: #a3a9b3; --line: #343940; --high: #ff9a9a; --medium: #f0c060; --low: #a9bcd6; --link: #8ab8f0; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--page); color: var(--text); font: 16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 60rem; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
h1 { margin: 0 0 .25rem; font-size: 1.75rem; line-height: 1.2; }
h2 { margin: 2.75rem 0 .75rem; font-size: 1.25rem; }
h3 { margin: 0 0 .6rem; font-size: 1.05rem; line-height: 1.4; overflow-wrap: anywhere; }
p { margin: .4rem 0; }
a { color: var(--link); }
.soft { color: var(--soft); }
.counts { display: grid; grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr)); gap: 1px; margin: 1.5rem 0; background: var(--line); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
.counts div { background: var(--card); padding: .7rem .9rem; }
.counts dt { color: var(--soft); font-size: .85rem; }
.counts dd { margin: 0; font-size: 1.35rem; font-variant-numeric: tabular-nums; }
nav ul { display: flex; flex-wrap: wrap; gap: .4rem 1.25rem; margin: 0; padding: 0; list-style: none; }
article { margin: 0 0 1rem; padding: 1rem 1.15rem; background: var(--card); border: 1px solid var(--line); border-radius: 8px; }
.tags { display: flex; flex-wrap: wrap; gap: .4rem .9rem; margin: 0 0 .4rem; font-size: .85rem; color: var(--soft); }
.high { color: var(--high); font-weight: 600; }
.medium { color: var(--medium); font-weight: 600; }
.low { color: var(--low); font-weight: 600; }
.repeat { font-weight: 600; color: var(--text); }
article dl { display: grid; grid-template-columns: 8rem 1fr; gap: .35rem 1rem; margin: 0; }
article dt { color: var(--soft); }
article dd { margin: 0; overflow-wrap: anywhere; }
pre { margin: .8rem 0 0; padding: .7rem .85rem; background: var(--page); border: 1px solid var(--line); border-radius: 6px; font: .85rem/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
code { font: .85em ui-monospace, SFMono-Regular, Menlo, monospace; overflow-wrap: anywhere; }
details { margin-top: .7rem; }
summary { cursor: pointer; color: var(--soft); }
section > ul, details ul, li ul { margin: .4rem 0; padding-left: 1.25rem; }
li { margin: .3rem 0; overflow-wrap: anywhere; }
@media (max-width: 36rem) { article dl { grid-template-columns: 1fr; gap: 0; } article dd { margin-bottom: .5rem; } }
`;

type Lens = keyof typeof LENSES;
type Level = typeof LEVELS[number];

interface Finding {
  readonly lens: Lens;
  readonly level: Level;
  readonly behavior: string;
  readonly cause: string;
  readonly consequence: string;
  readonly nextStep: string;
  readonly rule?: string;
  readonly locators: readonly string[];
  readonly conversations: number;
  readonly excerpt?: string;
  readonly repeatOf?: string;
}

interface Missed {
  readonly conversation: string;
  readonly reason: string;
  readonly paths: readonly string[];
  readonly marks: readonly string[];
}

interface Report {
  readonly date: string;
  readonly period: { readonly since: string; readonly until: string; readonly source: string };
  readonly coverage: {
    readonly conversations: number; readonly scripted: number; readonly scouted: number;
    readonly marked: Readonly<Record<Lens, number>>; readonly markedConversations: number; readonly deepRead: number;
  };
  readonly findings: readonly Finding[];
  readonly unread: readonly Missed[];
  readonly unscouted: readonly Missed[];
  readonly uncertain: readonly string[];
  readonly notes: readonly string[];
  readonly reviewMisses: { readonly window: string; readonly skipped?: string };
}

class Exit extends Error {
  code: number;
  constructor(code: number, message: string) { super(message); this.code = code; }
}

function object(value: unknown): JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().startsWith(value);
}

function isInstant(value: unknown): value is string {
  return isText(value) && Number.isFinite(Date.parse(value));
}

function problemsIn(value: unknown): string[] {
  const report = object(value);
  const problems: string[] = [];
  const need = (isValid: boolean, field: string, wanted: string) => {
    if (!isValid) problems.push(`${field} must be ${wanted}`);
  };
  const needTexts = (texts: unknown, field: string) => need(Array.isArray(texts) && texts.every(isText), field, "a list of non-empty strings");
  need(isDate(report.date), "date", "a YYYY-MM-DD date");
  const period = object(report.period);
  for (const edge of ["since", "until"]) need(isInstant(period[edge]), `period.${edge}`, "an instant");
  need(isText(period.source), "period.source", "a non-empty string");
  const coverage = object(report.coverage);
  for (const name of ["conversations", "scripted", "scouted", "markedConversations", "deepRead"]) need(isCount(coverage[name]), `coverage.${name}`, "a count");
  for (const lens of Object.keys(LENSES)) need(isCount(object(coverage.marked)[lens]), `coverage.marked.${lens}`, "a count");
  need(Array.isArray(report.findings), "findings", "a list");
  for (const [position, entry] of list(report.findings).entries()) {
    const finding = object(entry);
    const field = `findings[${position}]`;
    need(isText(finding.lens) && Object.hasOwn(LENSES, finding.lens), `${field}.lens`, `one of ${Object.keys(LENSES).join(", ")}`);
    need((LEVELS as readonly unknown[]).includes(finding.level), `${field}.level`, `one of ${LEVELS.join(", ")}`);
    for (const name of ["behavior", "cause", "consequence", "nextStep"]) need(isText(finding[name]), `${field}.${name}`, "a non-empty string");
    for (const name of ["rule", "excerpt"]) need(finding[name] === undefined || isText(finding[name]), `${field}.${name}`, "a non-empty string when present");
    need(finding.lens !== "kit" || isText(finding.rule), `${field}.rule`, "the governing kit rule of a kit finding");
    needTexts(finding.locators, `${field}.locators`);
    need(list(finding.locators).length > 0 && list(finding.locators).every((locator) => /:\d+$/.test(String(locator))), `${field}.locators`, "one or more <path>:<line> locators");
    need(isCount(finding.conversations) && finding.conversations > 0, `${field}.conversations`, "a count above zero");
    need(finding.repeatOf === undefined || isDate(finding.repeatOf), `${field}.repeatOf`, "a YYYY-MM-DD date when present");
  }
  for (const name of ["unread", "unscouted"]) {
    need(Array.isArray(report[name]), name, "a list");
    for (const [position, entry] of list(report[name]).entries()) {
      const missed = object(entry);
      for (const text of ["conversation", "reason"]) need(isText(missed[text]), `${name}[${position}].${text}`, "a non-empty string");
      for (const texts of ["paths", "marks"]) needTexts(missed[texts], `${name}[${position}].${texts}`);
    }
  }
  for (const name of ["uncertain", "notes"]) needTexts(report[name], name);
  const misses = object(report.reviewMisses);
  need(isText(misses.window), "reviewMisses.window", "a non-empty string");
  need(misses.skipped === undefined || isText(misses.skipped), "reviewMisses.skipped", "a non-empty reason when present");
  return problems;
}

function isExactInstant(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && isDate(value.slice(0, 10));
}

function listProblems({ coverage, unscouted, unread }: Report): string[] {
  const lists: [string, readonly Missed[], number][] = [
    ["unscouted", unscouted, coverage.conversations - coverage.scouted], ["unread", unread, coverage.markedConversations - coverage.deepRead],
  ];
  return lists.flatMap(([name, listed, left]) => {
    const ids = listed.map(({ conversation }) => /^c\d+/.exec(conversation)?.[0]);
    const repeated = new Set(ids.filter((id, position) => id && ids.indexOf(id) !== position));
    return [
      ...(listed.length === left || left < 0 ? [] : [`${name} must list ${plural(left, "conversation")} to match the coverage counts (got ${listed.length})`]),
      ...ids.flatMap((id, position) => id ? [] : [`${name}[${position}].conversation must start with the index's ID, such as c012`]),
      ...[...repeated].map((id) => `${name} names ${id} more than once`),
    ];
  });
}

function countProblems({ coverage, findings }: Report): string[] {
  const { conversations, markedConversations, marked, scripted, scouted, deepRead } = coverage;
  const above = (whole: string, limit: number, counts: readonly [string, number][]) =>
    counts.filter(([, count]) => count > limit).map(([field]) => `${field} must not be above ${whole}`);
  return [
    ...above("coverage.conversations", conversations, [
      ["coverage.scripted", scripted], ["coverage.scouted", scouted], ["coverage.markedConversations", markedConversations],
      ...findings.map((finding, position): [string, number] => [`findings[${position}].conversations`, finding.conversations]),
    ]),
    ...above("coverage.markedConversations", markedConversations, [
      ["coverage.deepRead", deepRead], ...(Object.keys(LENSES) as Lens[]).map((lens): [string, number] => [`coverage.marked.${lens}`, marked[lens]]),
    ]),
  ];
}

function renderProblems(report: Report): string[] {
  const { period, findings } = report;
  const loose = [["since", period.since], ["until", period.until]].filter(([, value]) => !isExactInstant(value));
  return [
    ...loose.map(([edge]) => `period.${edge} must be a real date and time with its zone`),
    ...(loose.length === 0 && Date.parse(period.since) >= Date.parse(period.until) ? ["period.since must be before period.until"] : []),
    ...findings.flatMap(({ locators }, position) => locators.every((locator) => /[\\/].*:[1-9]\d*$/s.test(locator)) ? [] :
      [`findings[${position}].locators must give a transcript's path and a line above zero`]),
    ...countProblems(report),
    ...listProblems(report),
  ];
}

function missProblems(value: unknown): string[] {
  const { until, complete, diagnostics, totals, pullRequests } = object(value);
  const isPullRequest = ({ repository, number, role, size, threads }: JsonObject) =>
    isText(repository) && isCount(number) && isText(role) && isCount(size) && Array.isArray(threads) && threads.every((thread) => MISS_CLASSES.includes(object(thread).class));
  const checks: [string, boolean][] = [
    ["until", isInstant(until)], ["complete", typeof complete === "boolean"], ["diagnostics", Array.isArray(diagnostics) && diagnostics.every(isText)],
    ...MISS_TOTALS.map((name): [string, boolean] => [`totals.${name}`, isCount(object(totals)[name])]),
    ["pullRequests", Array.isArray(pullRequests) && pullRequests.map(object).every(isPullRequest)],
  ];
  return [
    ...checks.filter(([, isValid]) => !isValid).map(([field]) => `--review-misses has no valid ${field}`),
    ...(complete === true && list(diagnostics).length > 0 ? ["--review-misses is complete but lists diagnostics"] : []),
  ];
}

function escape(value: unknown): string {
  const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(value).replace(/[&<>"']/g, (character) => entities[character]);
}

function bullets(items: readonly string[]): string {
  return `<ul>\n${items.map((item) => `<li>${item}</li>`).join("\n")}\n</ul>`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function localTime(instant: string): string {
  const date = new Date(instant);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function link(url: unknown, text: string): string {
  return /^https:\/\//.test(String(url)) ? `<a href="${escape(url)}" rel="noreferrer">${escape(text)}</a>` : escape(text);
}

function rankFindings(findings: readonly Finding[], lens: Lens): Finding[] {
  return findings.filter((finding) => finding.lens === lens)
    .sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || b.conversations - a.conversations);
}

function renderFinding(finding: Finding): string {
  const level = `<span class="${finding.level}">${finding.level[0].toUpperCase()}${finding.level.slice(1)}</span>`;
  const seen = `<span>Seen in ${plural(finding.conversations, "conversation")}</span>`;
  const repeat = finding.repeatOf ? `<span class="repeat">Repeats a finding from ${escape(finding.repeatOf)}</span>` : "";
  const rows = [["Cause", finding.cause], ["Consequence", finding.consequence], ["Next step", finding.nextStep], ["Kit rule", finding.rule]];
  return `<article>
<p class="tags">${[level, seen, repeat].filter(Boolean).join("")}</p>
<h3>${escape(finding.behavior)}</h3>
<dl>
${rows.filter(([, text]) => text).map(([name, text]) => `<dt>${name}</dt><dd>${escape(text)}</dd>`).join("\n")}
</dl>
${finding.excerpt ? `<pre>${escape(finding.excerpt)}</pre>\n` : ""}<details><summary>${plural(finding.locators.length, "transcript location")}</summary>
${bullets(finding.locators.map((locator) => `<code>${escape(locator)}</code>`))}
</details>
</article>`;
}

function renderMissed(title: string, id: string, missed: readonly Missed[], empty: string): string {
  const items = missed.map(({ conversation, reason, paths, marks }) =>
    `<strong>${escape(conversation)}</strong>: ${escape(reason)}${marks.length || paths.length ? bullets([
      ...marks.map(escape), ...paths.map((path) => `<code>${escape(path)}</code>`),
    ]) : ""}`);
  return `<section id="${id}">\n<h2>${title} (${missed.length})</h2>\n${items.length ? bullets(items) : `<p class="soft">${empty}</p>`}\n</section>`;
}

function renderPullRequest(entry: unknown): string {
  const pull = object(entry);
  const size = Number(pull.size);
  const threads = list(pull.threads).map(object).filter((thread) => thread.class === "at-reviewed-head");
  const rows = threads.map((thread) =>
    `${link(thread.url, `${thread.path ?? "unknown file"}${isCount(thread.line) ? `:${thread.line}` : ""}`)}, ${escape(pull.role)} PR`);
  return `${link(pull.url, `${pull.repository}#${pull.number}`)}, ${escape(pull.role)}, ${plural(size, "changed line")}${rows.length ? bullets(rows) : ""}`;
}

function renderMisses(misses: Report["reviewMisses"], value: unknown): string {
  const lines = [`<h2>Review misses</h2>`, `<p class="soft">${escape(misses.window)}</p>`];
  if (misses.skipped) lines.push(`<p>skipped (${escape(misses.skipped)})</p>`);
  else {
    const report = object(value);
    const totals = object(report.totals);
    const isPartial = report.complete !== true;
    if (isPartial) {
      lines.push("<p><strong>Partial.</strong> The totals are provisional. Rows may repeat on the next run, and reads that keep failing can hold the start of the window in place. What was missed:</p>");
      lines.push(bullets(list(report.diagnostics).map(escape)));
    }
    lines.push(bullets([
      `Teammate threads at a head you had reviewed: ${escape(totals.atReviewedHead)}, of which ${escape(totals.afterApproval)} followed your approval`,
      `Teammate threads on your own PRs: ${escape(totals.ownThreads)}`,
      `Later-round findings on lines an earlier review had covered: ${escape(totals.oldLineFindings)} of ${escape(totals.laterRoundFindings)}, plus ${escape(totals.approximateOldLineFindings)} estimated from dates`,
    ]));
    const pulls = list(report.pullRequests).map(renderPullRequest);
    lines.push(pulls.length ? bullets(pulls) : `<p class="soft">No PR has a thread or finding to list.</p>`, bullets(CAVEATS));
  }
  return `<section id="review-misses">\n${lines.join("\n")}\n</section>`;
}

function renderPage(report: Report, misses: unknown): string {
  const { coverage, period } = report;
  const lenses = Object.keys(LENSES) as Lens[];
  const counts = [
    ["Conversations", coverage.conversations], ["Scripted", coverage.scripted], ["Scouted", coverage.scouted],
    ["Marked", coverage.markedConversations], ["Fully checked", coverage.deepRead], ["Marked but not fully checked", report.unread.length],
  ];
  const sections = lenses.map((lens) => {
    const findings = rankFindings(report.findings, lens);
    return `<section id="${lens}">\n<h2>${LENSES[lens]} (${findings.length})</h2>\n<p class="soft">Scouts marked ${plural(coverage.marked[lens], "conversation")}.</p>\n${findings.map(renderFinding).join("\n") || '<p class="soft">No finding.</p>'}\n</section>`;
  });
  const style = createHash("sha256").update(STYLE).digest("base64");
  const texts = (title: string, id: string, items: readonly string[]) => items.length ? `<section id="${id}">\n<h2>${title}</h2>\n${bullets(items.map(escape))}\n</section>` : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${style}'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Session review ${escape(report.date)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>Session review, ${escape(report.date)}</h1>
<p class="soft">${escape(localTime(period.since))} to ${escape(localTime(period.until))}. ${escape(period.source)}</p>
<dl class="counts">
${counts.map(([name, count]) => `<div><dt>${name}</dt><dd>${count}</dd></div>`).join("\n")}
</dl>
<nav><ul>
${lenses.map((lens) => `<li><a href="#${lens}">${LENSES[lens]}</a></li>`).join("\n")}
<li><a href="#review-misses">Review misses</a></li>
</ul></nav>
${sections.join("\n")}
${renderMissed("Marked but not fully checked", "unread", report.unread, "Every marked conversation was fully checked.")}
${renderMissed("Not scouted", "unscouted", report.unscouted, "Scouts read every conversation.")}
${texts("Uncertain", "uncertain", report.uncertain)}
${renderMisses(report.reviewMisses, misses)}
${texts("Coverage notes", "notes", report.notes)}
</main>
${DATA_OPEN}${JSON.stringify(report).replace(/</g, "\\u003c")}${DATA_CLOSE}
</body>
</html>
`;
}

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    throw new Exit(2, `cannot read ${path}: ${object(err).code ?? err}`);
  }
}

function readJson(path: string): unknown {
  const text = readText(path);
  try {
    return JSON.parse(text);
  } catch {
    throw new Exit(1, `${path} is not JSON`);
  }
}

function writePage(dir: string, date: string, html: string): string {
  const now = new Date();
  const time = [now.getHours(), now.getMinutes()].map((value) => String(value).padStart(2, "0")).join("");
  mkdirSync(dir, { recursive: true });
  for (const name of [`session-findings-${date}.html`, `session-findings-${date}-${time}.html`]) {
    const path = join(dir, name);
    let descriptor;
    try {
      descriptor = openSync(path, "wx", 0o600);
    } catch (err) {
      if (object(err).code === "EEXIST") continue;
      throw err;
    }
    try {
      writeFileSync(descriptor, html);
    } catch (err) {
      unlinkSync(path);
      throw err;
    } finally {
      closeSync(descriptor);
    }
    return path;
  }
  throw new Exit(2, `${dir} already holds a page for ${date} and this minute`);
}

function render(findingsPath: string, dir: string, missesPath: string | undefined): void {
  const value = readJson(findingsPath);
  const problems = problemsIn(value);
  if (problems.length === 0) problems.push(...renderProblems(value as Report));
  const misses = missesPath === undefined ? undefined : readJson(missesPath);
  const isSkipped = isText(object(object(value).reviewMisses).skipped);
  if (isSkipped === (missesPath !== undefined)) problems.push("give either reviewMisses.skipped or --review-misses");
  if (missesPath !== undefined) problems.push(...missProblems(misses));
  if (problems.length > 0) throw new Exit(1, problems.join("\n"));
  const report = value as Report;
  let page;
  try {
    page = writePage(dir, report.date, renderPage(report, misses));
  } catch (err) {
    if (err instanceof Exit) throw err;
    throw new Exit(2, `cannot write a page in ${dir}: ${object(err).code ?? err}`);
  }
  process.stdout.write(`${page}\n`);
}

function printData(path: string): void {
  const html = readText(path);
  const start = html.indexOf(DATA_OPEN);
  const end = html.indexOf(DATA_CLOSE, start);
  if (start === -1 || end === -1) throw new Exit(1, `${path} holds no findings data`);
  const data = html.slice(start + DATA_OPEN.length, end);
  if (problemsIn(parseData(data, path)).length > 0) throw new Exit(1, `${path} holds invalid findings data`);
  process.stdout.write(`${data}\n`);
}

function parseData(data: string, path: string): unknown {
  try {
    return JSON.parse(data);
  } catch {
    throw new Exit(1, `${path} holds invalid findings data`);
  }
}

function main(): void {
  let parsed;
  try {
    parsed = parseArgs({ allowPositionals: true, options: { dir: { type: "string" }, "review-misses": { type: "string" } } });
  } catch (err) {
    throw new Exit(2, err instanceof Error ? err.message : String(err));
  }
  const { values, positionals: [command, path, ...rest] } = parsed;
  if (command === "render" && path && rest.length === 0 && values.dir) return render(path, values.dir, values["review-misses"]);
  if (command === "data" && path && rest.length === 0 && Object.keys(values).length === 0) return printData(path);
  throw new Exit(2, "usage: session-report.ts render <findings.json> --dir <directory> [--review-misses <report.json>] | data <page.html>");
}

try {
  main();
} catch (err) {
  if (!(err instanceof Exit)) throw err;
  console.error(`[session-report] ${err.message}`);
  process.exitCode = err.code;
}
