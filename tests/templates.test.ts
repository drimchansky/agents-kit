import "./fixtures/compile-cache.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { TaskState } from "../scripts/task-state.ts";

const TESTS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_DIR = resolve(TESTS_DIR, "..");
const TEMPLATES = join(REPO_DIR, "references", "templates");
const TASK_STATE = join(REPO_DIR, "scripts", "task-state.ts");
const HEALTH_CHECK = join(REPO_DIR, "scripts", "health-check.ts");
const SWEEP_SCOPE = join(REPO_DIR, "scripts", "sweep-scope.ts");
const TEST_ROOT = mkdtempSync(join(tmpdir(), "agents-kit-templates-"));
const TASK_DIR = join(TEST_ROOT, "csv-export");
const MINIMAL_DIR = join(TEST_ROOT, "cache-repair");
const REVIEW_DIR = mkdtempSync(join(tmpdir(), "agents-kit-templates-review-"));
const PARITY_ROOT = mkdtempSync(join(tmpdir(), "agents-kit-templates-parity-"));
const AWAITED = "https://example.invalid/release/1";
const STEP_SOURCE = "https://example.invalid/export-sample";
const PLACEHOLDER = /<[^<>\n]*>/g;
const FILLER = "filled in";
const DATE = "2026-01-05";
const GOAL_IDS = ["G1", "G2", "G3", "G4"];
const STEP_GOALS = [
  ["G1", "G2"],
  ["G3", "G4"],
];

after(() => {
  rmSync(TEST_ROOT, { recursive: true, force: true });
  rmSync(REVIEW_DIR, { recursive: true, force: true });
  rmSync(PARITY_ROOT, { recursive: true, force: true });
});

interface HealthReport {
  readonly findings: readonly { readonly check: string; readonly path: string; readonly detail: string }[];
  readonly scanned: number;
}

interface SweepReport {
  readonly planStatus: string | null;
  readonly deliverableCandidates: readonly string[];
  readonly citations: readonly { readonly url: string; readonly occurrences: readonly { readonly surface: string }[] }[];
}

function template(name: string): string {
  return readFileSync(join(TEMPLATES, name), "utf8");
}

function fill(text: string): string {
  let out = text.replaceAll("YYYY-MM-DD", DATE);
  while (PLACEHOLDER.test(out)) {
    PLACEHOLDER.lastIndex = 0;
    out = out.replace(PLACEHOLDER, FILLER);
  }
  PLACEHOLDER.lastIndex = 0;
  return out;
}

function planText(): string {
  let step = 0;
  const lines = template("plan.md")
    .split("\n")
    .map((line) => {
      if (line.startsWith("**Status:**")) return "**Status:** executing";
      if (line.startsWith("**Result:**")) return "**Result:** [./result.md](./result.md)";
      if (line.startsWith("- **In scope:**")) return `- **In scope:** ${GOAL_IDS.join(", ")} · ${FILLER}`;
      if (line.startsWith("- **Out of scope:**")) return "- **Out of scope:** none";
      if (line.startsWith("- **Goal:**")) return `- **Goal:** ${STEP_GOALS[step++].join(", ")}`;
      return line;
    });
  assert.equal(step, 1, "the plan template has one required step");
  const base = fill(lines.join("\n"))
    .replace("**Context:**", "**Ticket:** [./ticket.md](./ticket.md)\n**Context:**")
    .replace(
      "## Scope",
      "## Exploration Findings\n\nThe export has an existing download path.\n\n## Approach\n\nReuse that path.\n\n## Scope",
    );
  const phased = base.replace(
    "### Checkpoint after Step N",
    `### Step 2 — Check downloaded rows\n\n- [ ] **What:** Check the export against the active filter\n- **Verify:** Compare the downloaded rows with the visible count and the [sample](${STEP_SOURCE})\n- **Goal:** ${STEP_GOALS[1].join(", ")}\n- **Depends on:** Step 1\n\n### Checkpoint after Step 2`,
  );
  return `${phased}\n## Risks\n\n- The active filter may change during export.\n\n## Open Questions\n\n- Does the filter retain archived rows? [Decision](https://docs.example.invalid/export)\n`;
}

function build(): void {
  mkdirSync(TASK_DIR, { recursive: true });
  writeFileSync(join(TASK_DIR, "ticket.md"), fill(template("ticket.md")));
  writeFileSync(join(TASK_DIR, "CONTEXT.md"), `${fill(template("CONTEXT.md"))}\n## Recommended Direction\n\nReuse the download path.\n\n## Key Assumptions to Validate\n\n- [ ] The active filter is available at download time.\n\n## MVP Scope\n\n- **In:** current filter\n- **Out:** scheduled exports\n\n## Not Doing (and Why)\n\n- Scheduled exports require a separate flow.\n\n## Open Questions\n\n- Which rows are archived? [Issue](https://tracker.example.invalid/archive)\n\n## References\n\n- [Spec](https://docs.example.invalid/export)\n`);
  writeFileSync(join(TASK_DIR, "goals.md"), fill(template("goals.md")));
  writeFileSync(join(TASK_DIR, "plan.md"), planText());
  writeFileSync(join(TASK_DIR, "history.md"), fill(template("history.md"))
    .replace("— Step N —", "— Step 1 —")
    .replace("— Checkpoint after Step N", "— Checkpoint after Step 2"));
  writeFileSync(join(TASK_DIR, "result.md"), fill(template("result.md"))
    .replace("## Step N —", "## Step 1 —")
    .replace("## Checkpoint after Step N", "## Checkpoint after Step 2")
    .replace(/^- G3 —.*$/m, "- G3 — pending external (awaiting observed release)")
    .replace(/^- G4 —.*$/m, "- G4 — pending decision (scope unresolved)")
    .replace(/^- G[56] —.*\n?/gm, "")
    .replace(/^## In review\n[\s\S]*?(?=^## Live verification)/m, "")
    .replace(/^\*\*Completed:\*\*.*\n?/m, ""));
}

function buildMinimal(): void {
  mkdirSync(MINIMAL_DIR, { recursive: true });
  writeFileSync(join(MINIMAL_DIR, "CONTEXT.md"), fill(template("CONTEXT.md")));
  writeFileSync(join(MINIMAL_DIR, "goals.md"), fill(template("goals.md").split("\n").filter((line) => !/^- G[234]\b/.test(line)).join("\n")));
  writeFileSync(join(MINIMAL_DIR, "plan.md"), fill(template("plan.md")
    .replace(/- \*\*In scope:\*\*.*/, "- **In scope:** G1 · repair the cache")
    .replace(/- \*\*Out of scope:\*\*.*/, "- **Out of scope:** none")
    .replace(/- \*\*Goal:\*\*.*/, "- **Goal:** G1")
    .replace(/^## PR slices\n\n.*\n\n/m, "")
    .replace(/^## Shared files\n\n.*\n\n/m, "")
    .replace(/^## Phase 1 — .*\n\n.*\n/m, "## Steps\n")
    .replace(/\n### Checkpoint after Step N\n[\s\S]*$/, "")));
}

function buildInReview(): void {
  writeFileSync(join(REVIEW_DIR, "goals.md"), fill(template("goals.md")));
  writeFileSync(join(REVIEW_DIR, "plan.md"), planText().replace("**Status:** executing", "**Status:** in-review"));
  writeFileSync(join(REVIEW_DIR, "result.md"), fill(template("result.md")
    .replace("## Step N —", "## Step 1 —")
    .replace("## Checkpoint after Step N", "## Checkpoint after Step 2")
    .replace(/^## Blocked\n[\s\S]*?(?=^## Live verification)/m, "")
    .replace(/^\*\*Completed:\*\*.*\n?/m, "")
    .replace(/^- G<n> —.*$/m, `- G3 — the [release](${AWAITED}), verified by the release owner`)));
}

function run<T>(script: string, target: string): T {
  const child = spawnSync(process.execPath, [script, target], { encoding: "utf8" });
  assert.equal(child.status, 0, `expected exit 0, got ${child.status}: ${child.stderr}`);
  return JSON.parse(child.stdout) as T;
}

build();
buildMinimal();
buildInReview();

test("a folder filled from the core and history templates, evidence entries included, parses as a live task", () => {
  const history = readFileSync(join(TASK_DIR, "history.md"), "utf8");
  assert.match(history, /^## 2026-01-05 — filled in$/m);
  assert.match(history, /^## 2026-01-05 — Step 1 — filled in$/m);
  assert.match(history, /^## 2026-01-05 — Checkpoint after Step 2$/m);
  const state = run<TaskState>(TASK_STATE, TASK_DIR);
  assert.equal(state.plan.status, "executing");
  assert.deepEqual(state.goalCoverage.uncoveredGoals, []);
  assert.deepEqual(state.goalCoverage.orphanSteps, []);
  assert.deepEqual(state.goalCoverage.unknownGoalCitations, []);
  assert.deepEqual(state.goalCoverage.scopePartition.missingFromPartition, []);
  assert.deepEqual(state.goalCoverage.scopePartition.inBoth, []);
  assert.equal(state.structure.reliable, true);
  assert.notEqual(state.currentState, null);
});

test("that folder raises no health finding", () => {
  const report = run<HealthReport>(HEALTH_CHECK, TEST_ROOT);
  assert.deepEqual(report.findings, []);
  assert.equal(report.scanned, 2);
});

test("a task created without refinement keeps only filled, required sections", () => {
  const context = readFileSync(join(MINIMAL_DIR, "CONTEXT.md"), "utf8");
  const plan = readFileSync(join(MINIMAL_DIR, "plan.md"), "utf8");
  assert.deepEqual([...context.matchAll(/^## (.+)$/gm)].map((match) => match[1]), ["Problem Statement"]);
  assert.deepEqual([...plan.matchAll(/^## (.+)$/gm)].map((match) => match[1]), ["Scope", "Live verification", "Steps"]);
  assert.doesNotMatch(context + plan, /<[^<>\n]+>|\(only when|\bTODO\b|\.\.\./);
  const state = run<TaskState>(TASK_STATE, MINIMAL_DIR);
  assert.equal(state.plan.status, "to-do");
  assert.deepEqual(state.goalCoverage.uncoveredGoals, []);
  assert.deepEqual(state.goalCoverage.scopePartition.missingFromPartition, []);
  const sweep = run<SweepReport>(SWEEP_SCOPE, MINIMAL_DIR);
  assert.equal(sweep.planStatus, "to-do");
  assert.deepEqual(sweep.citations, []);
});

test("a phased plan keeps its steps and checkpoint readable", () => {
  assert.match(readFileSync(join(TASK_DIR, "plan.md"), "utf8"), /^## Phase 1 — /m);
  const state = run<TaskState>(TASK_STATE, TASK_DIR);
  assert.deepEqual(state.steps.map((step) => step.number), ["1", "2"]);
  assert.deepEqual(state.checkpoints.map((checkpoint) => checkpoint.afterStep), ["2"]);
});

test("health-check reports the same dead anchors for checked steps under a phase as under ## Steps", () => {
  const phased = planText()
    .replace("- [ ] **What:** filled in", "- [x] **What:** filled in ([result](./result.md#missing-step-record))")
    .replace("- [ ] **What:** Check the export", "- [x] **What:** Check the export");
  const flat = phased.replace(/^## Phase 1 — .*\n\n.*\n/m, "## Steps\n");
  assert.match(phased, /^## Phase 1 — /m);
  assert.match(flat, /^## Steps$/m);
  for (const [name, plan] of [["phased", phased], ["flat", flat]]) {
    const dir = join(PARITY_ROOT, name);
    mkdirSync(dir);
    for (const file of ["ticket.md", "CONTEXT.md", "goals.md", "history.md", "result.md"]) {
      writeFileSync(join(dir, file), readFileSync(join(TASK_DIR, file)));
    }
    writeFileSync(join(dir, "plan.md"), plan);
  }
  const report = run<HealthReport>(HEALTH_CHECK, PARITY_ROOT);
  const details = (name: string) => report.findings
    .filter((finding) => finding.check === "dead-anchor" && basename(finding.path) === name)
    .map((finding) => finding.detail);
  const expected = [
    "Step 1: anchor not found: #missing-step-record in ./result.md",
    "Step 2: checked step missing result link",
  ];
  assert.deepEqual(details("flat"), expected);
  assert.deepEqual(details("phased"), details("flat"));
});

test("populated optional sections and phased step citations remain swept", () => {
  const sweep = run<SweepReport>(SWEEP_SCOPE, TASK_DIR);
  assert.equal(sweep.planStatus, "executing");
  assert.deepEqual(
    sweep.citations.find((citation) => citation.url === STEP_SOURCE)?.occurrences.map((item) => item.surface),
    ["plan-step"],
  );
  assert.deepEqual(
    sweep.citations.find((citation) => citation.url === "https://docs.example.invalid/export")?.occurrences.map((item) => item.surface),
    ["context-references", "plan-open-questions"],
  );
  assert.deepEqual(
    sweep.citations.find((citation) => citation.url === "https://tracker.example.invalid/archive")?.occurrences.map((item) => item.surface),
    ["context-open-questions"],
  );
});

test("an in-review result sweeps the links its In review section awaits", () => {
  const sweep = run<SweepReport>(SWEEP_SCOPE, REVIEW_DIR);
  assert.equal(sweep.planStatus, "in-review");
  assert.deepEqual(
    sweep.citations.find((citation) => citation.url === AWAITED)?.occurrences.map((item) => item.surface),
    ["result-pause"],
  );
});

for (const decision of ["pending", "selected"]) {
  test(`a ${decision} comparison preserves task, deliverable, and sweep boundaries`, () => {
    const root = mkdtempSync(join(TEST_ROOT, `comparison-${decision}-`));
    const task = join(root, "task");
    const alone = join(root, "comparison-only");
    mkdirSync(task);
    mkdirSync(alone);
    for (const file of ["CONTEXT.md", "goals.md", "plan.md"]) {
      writeFileSync(join(task, file), readFileSync(join(MINIMAL_DIR, file)));
    }
    const source = "https://example.invalid/approach-source";
    const comparison = fill(template("approaches.md")
      .replace("**Decision:** pending", `**Decision:** ${decision}`)
      .replace("<source links and observations; distinguish inference>", `[Source](${source}) describes the existing cache.`)
      .replace("<recommendation with its reasons and unresolved deciding questions; after a reopen, also cite the dated reopen record below; once selected, cite the dated decision below>", decision === "pending"
        ? "Recommend A1 because it keeps the existing cache. Does compatibility outweigh maintenance cost for this task?"
        : "Selected A1; see [the decision](#decision--2026-01-05-cache-choice)."))
      + (decision === "selected" ? "\n## Decision — 2026-01-05: Cache choice\n\nThe engineer selected A1 to retain compatibility. No other viable option was found.\n" : "");
    assert.ok(comparison.includes(source));
    assert.ok(comparison.includes(decision === "pending" ? "Recommend A1 because it keeps the existing cache." : "#decision--2026-01-05-cache-choice"));
    assert.match(comparison, new RegExp(`^\\*\\*Decision:\\*\\* ${decision}$`, "m"));
    writeFileSync(join(task, "approaches.md"), comparison);
    writeFileSync(join(alone, "approaches.md"), comparison);
    const state = run<TaskState>(TASK_STATE, task);
    assert.equal(state.structure.reliable, true);
    assert.deepEqual(state.goalCoverage.uncoveredGoals, []);
    const health = run<HealthReport>(HEALTH_CHECK, root);
    assert.equal(health.scanned, 1);
    assert.deepEqual(health.findings, []);
    const sweep = run<SweepReport>(SWEEP_SCOPE, task);
    assert.equal(sweep.planStatus, "to-do");
    assert.deepEqual(sweep.deliverableCandidates, []);
    assert.deepEqual(sweep.citations, []);
    const rejected = spawnSync(process.execPath, [SWEEP_SCOPE, alone], { encoding: "utf8" });
    assert.equal(rejected.status, 2);
  });
}
