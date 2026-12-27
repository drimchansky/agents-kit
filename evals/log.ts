import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

type Counts = readonly [found: number, highOrMedium: number, high: number, valid: number, findings: number];
type Known = readonly [all: number, highOrMedium: number, high: number];
interface Run {
  readonly run: number; readonly date: string; readonly skill: string; readonly host: string; readonly hostVersion: string;
  readonly reviewer: string; readonly passes: number; readonly kit: string | null; readonly attempts: number;
  readonly usd: number | null; readonly tokens: number | null; readonly judgingUsd: number | null;
  readonly minutes: number; readonly longest: number; readonly notes: string; readonly counts: readonly Counts[];
}
interface Log { readonly kits: Readonly<Record<string, string>>; readonly pulls: readonly { readonly pr: string; readonly known: Known }[]; readonly runs: Run[] }

const FILE = join(import.meta.dirname, "runs.json");
const SMALLEST_GAP = 7;
const RESAMPLES = 10_000;
const HOSTS: Record<string, string> = { claude: "Claude Code", codex: "Codex" };
const MODELS: Record<string, string> = { "claude-opus-5-6": "Opus 5.6", "gpt-6.2-sol": "GPT-6.2 Sol", "gpt-6.3-astra": "GPT-6.3 Astra" };

const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const mean = (values: readonly number[]) => sum(values) / values.length;
const commandOf = (run: Run) => `\`/${run.skill}${run.passes > 1 ? ` -n ${run.passes}` : ""}\``;
const reviewerOf = (run: Run) => run.reviewer.replace(/^\S+/, model => MODELS[model] ?? model);
const kitOf = (log: Log, run: Run) => run.kit === null ? "none" : log.kits[run.kit] ?? `\`${run.kit}\``;
const placeOf = (run: Run) => `${HOSTS[run.host]}${run.kit === null ? `'s own ${commandOf(run)}` : ""}, ${reviewerOf(run)}`;
const setupOf = (log: Log, run: Run) => [commandOf(run), "on", HOSTS[run.host], "with", reviewerOf(run), "and kit", kitOf(log, run)].join(" ");

export function save(log: Log): void {
  const pulls = log.pulls.map(pull => `    ${JSON.stringify(pull)}`).join(",\n");
  const runs = log.runs.map(({ counts, ...about }) => {
    const fields = Object.entries(about).map(([name, value]) => `      ${JSON.stringify(name)}: ${JSON.stringify(value)}`);
    return `    {\n${fields.join(",\n")},\n      "counts": ${JSON.stringify(counts)}\n    }`;
  }).join(",\n");
  writeFileSync(FILE, `{\n  "kits": ${JSON.stringify(log.kits)},\n  "countsPerPull": ["found", "found, high or medium", "found, high", "valid findings", "findings"],\n  "pulls": [\n${pulls}\n  ],\n  "runs": [\n${runs}\n  ]\n}\n`);
}

function judgingCost(folder: string): number | null {
  const calls = join(folder, "judged", "calls.jsonl");
  const conversion = join(folder, "conversion.json");
  if (!existsSync(calls)) return null;
  const last = new Map<string, number>();
  for (const line of readFileSync(calls, "utf8").split("\n").filter(Boolean)) {
    const { session, usd } = JSON.parse(line);
    if (usd !== undefined) last.set(session, usd);
  }
  return sum([...last.values()]) + (existsSync(conversion) ? readJson(conversion).usd ?? 0 : 0);
}

function record(log: Log, dir: string, run: number): void {
  if (log.runs.some(other => other.run === run)) throw new Error(`run ${run} is in the log already`);
  const about = readJson(join(dir, "set.json"));
  const folders = readdirSync(dir).map(name => join(dir, name)).filter(folder => existsSync(join(folder, "judged", "score.json")));
  const byPull = new Map(folders.map(folder => {
    const review = readJson(join(folder, "run.json"));
    return [`${review.pr}#${review.number}`, { folder, review }] as const;
  }));
  const missing = log.pulls.filter(pull => !byPull.has(pull.pr));
  if (missing.length > 0) throw new Error(`not judged: ${missing.map(pull => pull.pr).join(", ")}`);
  const pulls = log.pulls.map(pull => byPull.get(pull.pr)!);
  const counts = pulls.map(({ folder }): Counts => {
    const { overall, by_severity: { high, medium } } = readJson(join(folder, "judged", "score.json")).per_pr[0].metrics;
    const highs = high?.golden_covered_count ?? 0;
    return [overall.golden_covered_count, highs + (medium?.golden_covered_count ?? 0), highs, overall.matched_tp_count + overall.unmatched_tp_count, overall.candidate_count];
  });
  const reviews = pulls.map(({ review }) => review);
  const usage = (field: string) => reviews.every(({ usage }) => usage?.[field] !== undefined) ? sum(reviews.map(({ usage }) => usage[field])) : null;
  const judging = pulls.map(({ folder }) => judgingCost(folder));
  const [first] = reviews;
  const reviewers = new Set(reviews.map(({ model, effort }) => `${model} at ${effort}`));
  if (reviewers.size > 1) throw new Error(`the reviews ran on different reviewers: ${[...reviewers].join(", ")}`);
  log.runs.push({
    run, date: String(first.startedAt ?? "").slice(0, 10), skill: about.skill, host: about.host, hostVersion: /\d+(\.\d+)+/.exec(first.cli)?.[0] ?? "",
    reviewer: [...reviewers][0], passes: about.passes ?? 1, kit: about.kit?.slice(0, 8) ?? null, attempts: folders.length,
    usd: usage("usd") === null ? null : Number(usage("usd")!.toFixed(2)), tokens: usage("tokens"),
    judgingUsd: judging.includes(null) ? null : Number(sum(judging as number[]).toFixed(2)),
    minutes: Math.round(sum(reviews.map(({ minutes }) => minutes))), longest: Math.max(...reviews.map(({ minutes }) => minutes)),
    notes: "", counts,
  });
  log.runs.sort((one, other) => one.run - other.run);
  save(log);
}

const known = (log: Log, column: 0 | 1 | 2) => sum(log.pulls.map(pull => pull.known[column]));
const total = (run: Run, column: 0 | 1 | 2 | 3 | 4) => sum(run.counts.map(counts => counts[column]));
const found = (log: Log, run: Run, column: 0 | 1 | 2) => 100 * total(run, column) / known(log, column);
const valid = (run: Run) => 100 * total(run, 3) / total(run, 4);
const spread = (values: readonly number[]) => {
  const [average, low, high] = [mean(values), Math.min(...values), Math.max(...values)].map(value => Math.round(value));
  return low === high ? `${average}%` : `${average}% (${low} to ${high})`;
};
const cost = (runs: readonly Run[], pulls: number) => runs.every(run => run.usd !== null)
  ? `$${(mean(runs.map(run => run.usd!)) / pulls).toFixed(2)}` : `${(mean(runs.map(run => run.tokens!)) / pulls / 1e6).toFixed(1)}M tokens`;

function table(titles: readonly string[], rows: readonly (readonly string[])[]): string {
  const widths = titles.map((title, column) => Math.max(title.length, ...rows.map(row => row[column].length)));
  const line = (row: readonly string[]) => `| ${row.map((cell, column) => cell.padEnd(widths[column])).join(" | ")} |`;
  return [line(titles), line(widths.map(width => "-".repeat(width))), ...rows.map(line)].join("\n");
}

function fill(page: string, parts: Readonly<Record<string, string>>): void {
  const path = join(import.meta.dirname, page);
  writeFileSync(path, Object.entries(parts).reduce((text, [name, part]) => {
    const block = new RegExp(`(<!-- ${name} -->)[^]*?(<!-- /${name} -->)`);
    if (!block.test(text)) throw new Error(`${page} has no ${name} block`);
    return text.replace(block, (_, open, close) => `${open}\n\n${part}\n\n${close}`);
  }, readFileSync(path, "utf8")));
}

function tables(log: Log): void {
  const setups = [...Map.groupBy(log.runs, run => setupOf(log, run)).values()]
    .sort(([one, ...ones], [other, ...others]) => one.host.localeCompare(other.host) || mean([other, ...others].map(run => total(run, 0))) - mean([one, ...ones].map(run => total(run, 0))));
  fill("README.md", { setups: table(["Setup", "Kit", "Reviewers", "Real problems found", "High or medium", "Cost per PR", "Runs"], setups.map(runs => [
    placeOf(runs[0]), kitOf(log, runs[0]), runs[0].kit === null ? "" : String(runs[0].passes),
    spread(runs.map(run => found(log, run, 0))), spread(runs.map(run => found(log, run, 1))), cost(runs, log.pulls.length), runs.map(run => run.run).join(", "),
  ])) });
  fill("runs.md", {
    runs: table(["Run", "Date", "Setup", "Kit commit", `Real problems, of ${known(log, 0)}`, `High or medium, of ${known(log, 1)}`, "Findings valid", "Findings per PR", "Reviews", "Judging"], log.runs.toReversed().map(run => [
      String(run.run), run.date, `${placeOf(run)}${run.passes > 1 ? `, \`-n ${run.passes}\`` : ""}`, run.kit === null ? "none" : `\`${run.kit}\``,
      String(total(run, 0)), String(total(run, 1)), `${valid(run).toFixed(0)}%`, (total(run, 4) / log.pulls.length).toFixed(0),
      run.usd === null ? `${(run.tokens! / 1e6).toFixed(0)}M tokens` : `$${run.usd.toFixed(0)}`, run.judgingUsd === null ? "unknown" : `$${run.judgingUsd.toFixed(0)}`,
    ])),
    notes: log.runs.toReversed().filter(run => run.notes !== "").map(run => `- **Run ${run.run}:** ${run.notes}`).join("\n"),
  });
}

function randomNumbers(): (length: number) => number {
  let state = 1;
  return length => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return Math.floor(((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32 * length);
  };
}

export function gap(log: Log, sides: readonly (readonly Run[])[], column: 0 | 1, pulls = [...log.pulls.keys()]): { points: number; low: number; high: number } {
  const random = randomNumbers();
  const share = (runs: readonly Run[], picked: readonly number[]) =>
    100 * mean(runs.map(run => sum(picked.map(pull => run.counts[pull][column])))) / sum(picked.map(pull => log.pulls[pull].known[column]));
  const redraw = <T>(items: readonly T[]) => items.map(() => items[random(items.length)]);
  const gaps = Array.from({ length: RESAMPLES }, () => {
    const picked = redraw(pulls);
    return share(redraw(sides[0]), picked) - share(redraw(sides[1]), picked);
  }).sort((one, other) => one - other);
  return { points: share(sides[0], pulls) - share(sides[1], pulls), low: gaps[0.025 * RESAMPLES], high: gaps[0.975 * RESAMPLES - 1] };
}

function compare(log: Log, names: readonly string[]): void {
  const sides = names.map(name => name.split(",").map(number => {
    const run = log.runs.find(run => run.run === Number(number));
    if (run === undefined) throw new Error(`no run ${number}`);
    return run;
  }));
  for (const [index, runs] of sides.entries()) console.log(`${index === 0 ? "First" : "Second"}: ${[...new Set(runs.map(run => setupOf(log, run)))].join("; ")} (${runs.length === 1 ? "run" : "runs"} ${names[index]})`);
  const signed = (value: number) => `${value >= 0 ? "+" : ""}${value.toFixed(1)}`;
  for (const [title, column] of [["Real problems found", 0], ["High or medium", 1]] as const) {
    const { points, low, high } = gap(log, sides, column);
    console.log(`${title}: ${signed(points)} points, 95% interval ${signed(low)} to ${signed(high)}. ${(low > 0 || high < 0) && Math.abs(points) >= SMALLEST_GAP ? "Larger than chance." : "Can be chance."}`);
  }
  const pulls = log.pulls.map(({ pr }, index) => ({ pr, difference: mean(sides[0].map(run => run.counts[index][0])) - mean(sides[1].map(run => run.counts[index][0])) }))
    .sort((one, other) => Math.abs(other.difference) - Math.abs(one.difference)).slice(0, 3);
  console.log(`Largest differences in problems found: ${pulls.map(({ pr, difference }) => `${pr} ${signed(difference)}`).join(", ")}.`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  const log: Log = readJson(FILE);
  if (command === "record" && rest.length === 2) record(log, rest[0], Number(rest[1]));
  else if (command === "tables" && rest.length === 0) tables(log);
  else if (command === "compare" && rest.length === 2) compare(log, rest);
  else {
    console.error("usage: node evals/log.ts tables | compare <runs> <runs> | record <result set folder> <run>");
    process.exitCode = 2;
  }
}
