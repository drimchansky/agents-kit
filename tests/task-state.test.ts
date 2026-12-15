import "./fixtures/compile-cache.ts";
import { deadPid, exec } from "./fixtures/process.ts";
import assert from "node:assert";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resultRecords, taskState, type TaskState } from "../scripts/task-state.ts";
import { repairTask } from "../scripts/task-repair.ts";
import { carriesStatusHeader, markdownLines, parseGoalDefinitions, scanGoalReferences } from "../scripts/goal-structure.ts";

const TESTS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_DIR = resolve(TESTS_DIR, "..");
const SCRIPT = join(REPO_DIR, "scripts", "task-state.ts");
const HEALTH_CHECK = join(REPO_DIR, "scripts", "health-check.ts");
const TEST_ROOT = mkdtempSync(join(tmpdir(), "agents-kit-task-state-"));
const HOME_ROOT = mkdtempSync(join(tmpdir(), "agents-kit-task-state-home-"));
const HELPER_HOME = join(HOME_ROOT, "default");
const HELPER_ENV = { ...process.env, HOME: HELPER_HOME };
const FENCE = "```";

mkdirSync(HELPER_HOME);
after(() => {
  rmSync(TEST_ROOT, { recursive: true, force: true });
  rmSync(HOME_ROOT, { recursive: true, force: true });
});

interface Folder {
  readonly plan?: string;
  readonly result?: string;
  readonly goals?: string;
}

function folder(name: string, files: Folder): string {
  const dir = join(TEST_ROOT, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  if (files.plan !== undefined) writeFileSync(join(dir, "plan.md"), files.plan);
  if (files.result !== undefined) writeFileSync(join(dir, "result.md"), files.result);
  if (files.goals !== undefined) writeFileSync(join(dir, "goals.md"), files.goals);
  return dir;
}

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

async function run(args: readonly string[], env = HELPER_ENV): Promise<Run> {
  const result = await exec(process.execPath, [SCRIPT, ...args], { env, encoding: "utf8" });
  assert.ifError(result.error);
  return result;
}

async function report(dir: string): Promise<TaskState> {
  const child = await run([dir]);
  assert.strictEqual(child.status, 0, `expected exit 0, got ${child.status}: ${child.stderr}`);
  return JSON.parse(child.stdout) as TaskState;
}

async function git(cwd: string, args: readonly string[]): Promise<string> {
  const child = await exec("git", ["-C", cwd, ...args], { encoding: "utf8" });
  assert.ifError(child.error);
  assert.strictEqual(child.status, 0, `git ${args.join(" ")} failed: ${child.stderr}`);
  return child.stdout;
}

async function checkout(name: string): Promise<string> {
  const dir = join(TEST_ROOT, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const init = await exec("git", ["-c", "init.defaultBranch=main", "init", "-q", dir], { encoding: "utf8" });
  assert.ifError(init.error);
  assert.strictEqual(init.status, 0, `git init failed: ${init.stderr}`);
  appendFileSync(join(dir, ".git", "config"), "[user]\n\temail = test@example.invalid\n\tname = agents-kit test\n[commit]\n\tgpgsign = false\n");
  return dir;
}

async function historicalRepairFolder(name: string, nested = false): Promise<string> {
  const root = await checkout(name);
  const dir = nested ? join(root, "Tasks", "Hub", "feature") : root;
  if (nested) mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n- G9 — retired\n");
  await git(dir, ["add", "goals.md"]);
  await git(dir, ["commit", "-qm", "record old goals"]);
  writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n- G4a — new outcome\n");
  writeFileSync(join(dir, "plan.md"), "## Scope\n- delivered: G1, G4a\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G4a\n");
  writeFileSync(join(dir, "CONTEXT.md"), "The outcome is G4a.\r\n`G4a` is an example.\r\n> G4a is quoted.\r\n“G4a” is quoted inline.\r\n");
  writeFileSync(join(dir, "result.md"), "## Current state\nG4a was pending.\n\nSee G4a. [G4a](./plan.md) is local. https://example.test/G4a remains.\n");
  return dir;
}

function parse(planText: string, resultText: string | null = null, goalsText: string | null = null): TaskState {
  return taskState({ taskDir: "/fixture", planText, resultText, goalsText });
}

const GOALS = `# Goals: fixture
**Plan:** [./plan.md](./plan.md)

## Goals
- G1 — the first outcome
- G2 — the second outcome
- G3 (external) — the third outcome
`;

const MIXED_PLAN = `# Plan: fixture

**Status:** executing

## Scope

- **In scope:** delivered G1, G2 · the fixture tree
- **Out of scope:** deferred G3 · everything else
- **Boundaries:** none

## Steps

### Step 1 — First thing

- [x] **What:** do the first thing ([result](./result.md#step-1--first-thing))
- **Verify:** it happened
- **Goal:** G1
- **Depends on:** none

### Step 2 — Second thing

- [ ] **What:** do the second thing
- **Verify:** it happens
- **Goal:** G2
- **Depends on:** Step 1

### Checkpoint after Step 2

- End-to-end: the fixture holds together
`;

const MIXED_RESULT = `# Result: fixture

## Current state

_Updated:_ 2026-01-01

---

## Step 1 — First thing

**Commit:** \`abc1234\`

---
`;

describe("concurrent", { concurrency: 6 }, () => {
test("a fixed-shape result has no shape diagnostics", async () => {
  const result = MIXED_RESULT + "\n## Checkpoint after Step 2\n\n**Outcome:** passed\n**Commit:** `def5678`\n";
  const state = parse(MIXED_PLAN, result, GOALS);
  assert.deepStrictEqual(state.structure.diagnostics, []);
  assert.strictEqual(state.structure.reliable, true);
  assert.deepStrictEqual(state.checkpoints, [{ afterStep: "2", outcome: "passed" }]);
});

test("result keys normalize step suffixes while preserving heading keyword case", async () => {
  const plan = [
    "### Step 3A — Verify",
    "- [x] **What:** verify ([result](./result.md#step-3a--verify-1))",
    "- **Goal:** none (infra/refactor)",
    "### Checkpoint after Step 3a",
  ].join("\n");
  const result = [
    "## Step 3a — Verify",
    "## Step 3A — Verify",
    "## Checkpoint after Step 3a",
    "**Outcome:** failed",
    "## Checkpoint after Step 3A",
    "**Outcome:** passed",
    "## step 3A — Verify",
    "## Checkpoint after step 3A",
    "**Outcome:** failed",
  ].join("\n");
  const state = parse(plan, result, "## Goals\n");
  assert.deepStrictEqual(state.steps.map(({ number, anchorResolves }) => [number, anchorResolves]), [["3a", true]]);
  assert.deepStrictEqual(state.checkpoints, [{ afterStep: "3a", outcome: "passed" }]);
  assert.deepStrictEqual(state.structure.diagnostics.map(({ code, detail }) => [code, detail]), [
    ["duplicate-result-record", "Step 3a"],
    ["duplicate-result-record", "Checkpoint after Step 3a"],
    ["unknown-result-section", "step 3A — Verify"],
    ["unknown-result-section", "Checkpoint after step 3A"],
  ]);
});

test("a checkpoint keeps the latest nested retry until the next top-level record or document heading", async () => {
  for (const boundary of ["## Acceptance", "# Appendix"]) {
    const result = [
      MIXED_RESULT,
      "## Checkpoint after Step 2",
      "**Outcome:** passed",
      "### Retry",
      "#### Checks",
      "**Outcome:** failed",
      boundary,
      "**Outcome:** passed",
    ].join("\n");
    assert.deepStrictEqual(parse(MIXED_PLAN, result, GOALS).checkpoints, [{ afterStep: "2", outcome: "failed" }]);
  }
});

test("result shape reports unsupported headings and repeated section keys", async () => {
  const extra = [
    "## Step 1 — Renamed step",
    "## Acceptance",
    "## Acceptance",
    "## Checkpoint after Step 2",
    "## Reconciliation — 2026-01-01",
    "## Decision log",
    "## Final implementation commit — 2026-01-01",
    "## In review — 2026-01-01",
    "### Nested notes",
    FENCE, "## Example heading", FENCE,
    "<!--", "## Hidden heading", "-->",
  ].join("\n");
  const state = parse(MIXED_PLAN, `${MIXED_RESULT}\n## Checkpoint after Step 2\n${extra}\n`, GOALS);
  assert.deepStrictEqual(state.structure.diagnostics.map(({ code, file, detail }) => [code, file, detail]), [
    ["duplicate-result-record", "result.md", "Step 1"],
    ["duplicate-result-record", "result.md", "Acceptance"],
    ["duplicate-result-record", "result.md", "Checkpoint after Step 2"],
    ["unknown-result-section", "result.md", "Reconciliation — 2026-01-01"],
    ["unknown-result-section", "result.md", "Decision log"],
    ["unknown-result-section", "result.md", "Final implementation commit — 2026-01-01"],
    ["unknown-result-section", "result.md", "In review — 2026-01-01"],
  ]);
  assert.strictEqual(state.structure.reliable, false);
});

test("result shape accepts one Group evidence section and checks only its heading", () => {
  const proof = JSON.stringify({
    key: ["Step", "1", "it happened"], outcome: "passed at abc1234", launch: null,
    verification: { task: "fixture", root: "/fixture", steps: ["1 do the first thing"], sources: ["GROUP_CONTEXT.md absent"], rules: [] },
  });
  const result = [
    MIXED_RESULT,
    "## Checkpoint after Step 2",
    "**Outcome:** passed",
    "## Group evidence",
    FENCE + "jsonl",
    proof,
    FENCE,
  ].join("\n");
  const state = parse(MIXED_PLAN, result, GOALS);
  assert.deepStrictEqual(state.structure, { reliable: true, diagnostics: [] });
  assert.deepStrictEqual(state.checkpoints, [{ afterStep: "2", outcome: "passed" }]);
  const malformed = result.replace(proof, "invalid");
  assert.deepStrictEqual(parse(MIXED_PLAN, malformed, GOALS).structure, { reliable: true, diagnostics: [] });
  const repeated = parse(MIXED_PLAN, `${result}\n## Group evidence\n`, GOALS);
  assert.deepStrictEqual(repeated.structure, {
    reliable: false,
    diagnostics: [{ code: "duplicate-result-record", file: "result.md", line: result.split("\n").length + 1, detail: "Group evidence" }],
  });
});

test("result shape recognizes one Settled choices section", async () => {
  const settled = "## Open findings\n\n## Settled choices\n\n- Batching: stream, not pages; pages rescan rows\n";
  const state = parse(MIXED_PLAN, `${MIXED_RESULT}\n${settled}`, GOALS);
  assert.deepStrictEqual(state.structure, { reliable: true, diagnostics: [] });
  const repeated = parse(MIXED_PLAN, `${MIXED_RESULT}\n${settled}\n## Settled choices\n`, GOALS);
  assert.deepStrictEqual(repeated.structure.diagnostics.map(({ code, detail }) => [code, detail]), [
    ["duplicate-result-record", "Settled choices"],
  ]);
});

test("result shape checks required sections without requiring Current state or Completed", async () => {
  const result = MIXED_RESULT.replace(/## Current state[\s\S]*?(?=## Step 1)/, "");
  for (const [status, detail] of [["done", "Acceptance"], ["in-review", "In review"], ["blocked", "Blocked"]]) {
    const plan = MIXED_PLAN.replace("**Status:** executing", `**Status:** ${status}`);
    assert.deepStrictEqual(parse(plan, result, GOALS).structure.diagnostics, [
      { code: "missing-result-section", file: "result.md", line: 0, detail },
    ]);
    const withRequiredSection = parse(plan, `${result}\n## ${detail}\n`, GOALS);
    assert.deepStrictEqual(withRequiredSection.structure.diagnostics, []);
    assert.strictEqual(withRequiredSection.currentState, null);
  }
});

test("result shape holds one pending-wait section across In review and Blocked", async () => {
  for (const [status, sections, expected] of [
    ["done", "## Acceptance\n## In review\n## Blocked\n",
      [["stale-result-wait", "In review"], ["duplicate-result-record", "Blocked"], ["stale-result-wait", "Blocked"]]],
    ["in-review", "## Blocked\n## In review\n", [["stale-result-wait", "Blocked"], ["duplicate-result-record", "In review"]]],
    ["blocked", "## In review\n## Blocked\n", [["stale-result-wait", "In review"], ["duplicate-result-record", "Blocked"]]],
  ] as const) {
    const plan = MIXED_PLAN.replace("**Status:** executing", `**Status:** ${status}`);
    const state = parse(plan, `${MIXED_RESULT}\n${sections}`, GOALS);
    assert.deepStrictEqual(state.structure.diagnostics.map(({ code, detail }) => [code, detail]), expected, status);
    assert.strictEqual(state.structure.reliable, false, status);
  }

  const blocked = MIXED_PLAN.replace("**Status:** executing", "**Status:** blocked");
  assert.deepStrictEqual(parse(blocked, `${MIXED_RESULT}\n## In review\n`, GOALS).structure.diagnostics, [
    { code: "stale-result-wait", file: "result.md", line: 15, detail: "In review" },
    { code: "missing-result-section", file: "result.md", line: 0, detail: "Blocked" },
  ]);
});

test("result shape reports a wait section a recognized plan status does not call for", async () => {
  const executing = parse(MIXED_PLAN, `${MIXED_RESULT}\n## Blocked\n`, GOALS);
  assert.deepStrictEqual(executing.structure.diagnostics, [
    { code: "stale-result-wait", file: "result.md", line: 15, detail: "Blocked" },
  ]);
  assert.strictEqual(executing.structure.reliable, false);

  for (const status of ["to-do", "skipped"]) {
    const plan = MIXED_PLAN.replace("**Status:** executing", `**Status:** ${status}`);
    assert.deepStrictEqual(parse(plan, `${MIXED_RESULT}\n## In review\n`, GOALS).structure.diagnostics
      .map(({ code, detail }) => [code, detail]), [["stale-result-wait", "In review"]], status);
  }

  for (const header of ["", "**Status:** shipped"]) {
    const plan = MIXED_PLAN.replace("**Status:** executing", header);
    const state = parse(plan, `${MIXED_RESULT}\n## Blocked\n`, GOALS);
    assert.deepStrictEqual(state.structure.diagnostics, [], header);
    assert.strictEqual(state.structure.reliable, true, header);
  }
});

const FULL_RECORDS = `# Result: fixture

## Current state

_Updated:_ 2026-01-01

---

## Step 1 — First thing

**Verified:** executor \`node --test\` passed
**Health:** passed on the step's tree
**Commit:** \`abc1234\`
**Shipped:**

- scripts/thing.ts — added the thing

**Sources:** none
**Executed:** default launch
**Deviations from plan:** none
**Settled choices:** - Batching: stream, not pages; pages rescan rows
**Grounding corrected:** none
**Notes:** none

---

## Checkpoint after Step 2

**Asserted:** the fixture holds together
**Outcome:** passed
**Commit:** \`def5678\`

---
`;

const UNCHECKED_PLAN = MIXED_PLAN.replace("- [x]", "- [ ]");

test("a full step record and a checkpoint with an Asserted line are each reported by heading, leaving structure reliable", async () => {
  assert.deepStrictEqual(parse(MIXED_PLAN, FULL_RECORDS, GOALS).structure, {
    reliable: true,
    diagnostics: [
      { code: "overfull-result-record", file: "result.md", line: 9, detail: "Step 1 — First thing" },
      { code: "overfull-result-record", file: "result.md", line: 27, detail: "Checkpoint after Step 2" },
    ],
  });
  assert.deepStrictEqual(resultRecords(FULL_RECORDS), [
    { heading: "Step 1 — First thing", line: 9, extraLines: [11, 12, 14, 16, 18, 19, 20, 21, 22, 23], commentLines: [] },
    { heading: "Checkpoint after Step 2", line: 27, extraLines: [29], commentLines: [] },
  ]);
});

test("thin step and checkpoint sections raise no record diagnostic", async () => {
  for (const [label, sections] of [
    ["a step with one Commit line", "## Step 1 — First thing\n\n**Commit:** `abc1234`\n"],
    ["a step with a bare heading", "## Step 1 — First thing\n"],
    ["a checkpoint with Outcome and Commit lines", "## Checkpoint after Step 2\n\n**Outcome:** passed\n**Commit:** `abc1234`\n"],
    ["a pending checkpoint with a bare heading", "## Checkpoint after Step 2\n"],
    ["blank lines and separators", "## Step 1 — First thing\n\n \n---\n\n**Commit:** `abc1234`\n\n---\n---\n\n## Checkpoint after Step 2\n\t\n---\n**Outcome:** passed\n\n---\n"],
  ] as const) {
    assert.deepStrictEqual(parse(UNCHECKED_PLAN, `# Result: fixture\n\n${sections}`, GOALS).structure, { reliable: true, diagnostics: [] }, label);
  }
});

test("the closing Completed line ends the last checkpoint record", async () => {
  const result = [
    MIXED_RESULT,
    "## Checkpoint after Step 1",
    "**Outcome:** passed",
    "**Commit:** `abc1234`",
    "---",
    "**Completed:** 2026-01-01",
  ].join("\n");
  const plan = MIXED_PLAN.replace("**Status:** executing", "**Status:** done");
  for (const text of [result, result + "\nTrailing prose."]) {
    const records = resultRecords(text);
    assert.deepStrictEqual(records.map(({ heading, extraLines }) => [heading, extraLines]), [
      ["Step 1 — First thing", []],
      ["Checkpoint after Step 1", []],
    ]);
    const { diagnostics } = parse(plan, text, GOALS).structure;
    assert.deepStrictEqual(diagnostics.filter(({ code }) => code === "overfull-result-record"), []);
  }
});

test("an Outcome line after the closing Completed line counts toward neither the checkpoint outcome nor its record", async () => {
  const result = [
    MIXED_RESULT,
    "## Checkpoint after Step 2",
    "**Outcome:** passed",
    "**Completed:** 2026-01-01",
    "**Outcome:** failed",
  ].join("\n");
  const state = parse(MIXED_PLAN.replace("**Status:** executing", "**Status:** done"), result, GOALS);
  assert.deepStrictEqual(state.checkpoints, [{ afterStep: "2", outcome: "passed" }]);
  assert.deepStrictEqual(state.structure.diagnostics.filter(({ code }) => code === "overfull-result-record"), []);
});

test("a second Commit or Outcome line is reported while readers keep the last one", async () => {
  const result = "## Step 1 — First thing\n\n**Commit:** `abc1234`\n**Commit:** `def5678`\n\n## Checkpoint after Step 2\n\n**Outcome:** failed\n**Outcome:** passed\n";
  const state = parse(UNCHECKED_PLAN, result, GOALS);
  assert.deepStrictEqual(state.structure, {
    reliable: true,
    diagnostics: [
      { code: "overfull-result-record", file: "result.md", line: 1, detail: "Step 1 — First thing" },
      { code: "overfull-result-record", file: "result.md", line: 6, detail: "Checkpoint after Step 2" },
    ],
  });
  assert.deepStrictEqual(state.checkpoints, [{ afterStep: "2", outcome: "passed" }]);
  assert.deepStrictEqual(resultRecords(result).map(({ line, extraLines }) => [line, extraLines]), [[1, [3]], [6, [8]]]);
});

for (const [label, trailingLine] of [
  ["empty", "**Outcome:**"],
  ["comment-only", "**Outcome:** <!-- pending rerun -->"],
]) {
  test(`moving the ${label} Outcome line preserves the checkpoint outcome`, async () => {
    const lines = ["## Checkpoint after Step 2", "", "**Outcome:** passed", trailingLine];
    const result = lines.join("\n");
    const before = parse(UNCHECKED_PLAN, result, GOALS).checkpoints;
    assert.deepStrictEqual(before, [{ afterStep: "2", outcome: "passed" }]);
    const [{ extraLines, commentLines }] = resultRecords(result);
    assert.deepStrictEqual(extraLines, [4]);
    assert.deepStrictEqual(commentLines, []);
    const kept = lines.filter((_, index) => !extraLines.includes(index + 1)).join("\n");
    assert.deepStrictEqual(parse(UNCHECKED_PLAN, kept, GOALS).checkpoints, before);
  });
}

test("fenced, commented, and deeper-heading lines and a step's Outcome line sit outside a record's state lines", async () => {
  const result = [
    "## Step 1 — First thing",
    "**Outcome:** passed",
    "### Retry",
    "<!-- **Commit:** `abc1234` -->",
    FENCE,
    "",
    "**Commit:** `abc1234`",
    FENCE,
    "**Commit:** `def5678`",
  ].join("\n");
  assert.deepStrictEqual(resultRecords(result), [{ heading: "Step 1 — First thing", line: 1, extraLines: [2, 3, 4, 5, 6, 7, 8], commentLines: [] }]);
});

test("a multiline comment includes its blank and separator lines in extraLines", async () => {
  const result = [
    "## Step 1 — First thing",
    "",
    "<!--",
    "old evidence",
    "",
    "---",
    "more",
    "-->",
    "**Commit:** `abc1234`",
    "",
    "---",
  ].join("\n");
  assert.deepStrictEqual(resultRecords(result)[0].extraLines, [3, 4, 5, 6, 7, 8]);
});

test("a kept Commit or Outcome line with a trailing comment stays the state line and is reported for stripping", async () => {
  const result = [
    "## Step 1 — First thing",
    "",
    "**Commit:** SHA `aaaaaaa`",
    "**Commit:** SHA `bbbbbbb` <!-- landed at checkpoint -->",
    "",
    "## Checkpoint after Step 2",
    "",
    "**Outcome:** passed",
    "**Outcome:** failed <!-- rerun after flake -->",
    "**Commit:** `ccccccc`",
  ].join("\n");
  const state = parse(UNCHECKED_PLAN, result, GOALS);
  assert.deepStrictEqual(state.structure, {
    reliable: true,
    diagnostics: [
      { code: "overfull-result-record", file: "result.md", line: 1, detail: "Step 1 — First thing" },
      { code: "overfull-result-record", file: "result.md", line: 6, detail: "Checkpoint after Step 2" },
    ],
  });
  assert.deepStrictEqual(state.checkpoints, [{ afterStep: "2", outcome: "failed" }]);
  assert.deepStrictEqual(resultRecords(result), [
    { heading: "Step 1 — First thing", line: 1, extraLines: [3], commentLines: [4] },
    { heading: "Checkpoint after Step 2", line: 6, extraLines: [8], commentLines: [9] },
  ]);
});

test("a lone commented Outcome line is the only overfull cause and the outcome readers keep", async () => {
  const result = "## Checkpoint after Step 2\n\n**Outcome:** passed <!-- rerun after flake -->\n";
  const state = parse(UNCHECKED_PLAN, result, GOALS);
  assert.deepStrictEqual(state.structure.diagnostics, [
    { code: "overfull-result-record", file: "result.md", line: 1, detail: "Checkpoint after Step 2" },
  ]);
  assert.deepStrictEqual(state.checkpoints, [{ afterStep: "2", outcome: "passed" }]);
  assert.deepStrictEqual(resultRecords(result), [{ heading: "Checkpoint after Step 2", line: 1, extraLines: [], commentLines: [3] }]);
});

test("a full record keeps the CLI report reliable and --repair at exit 0", async () => {
  const dir = folder("overfull-record", { plan: MIXED_PLAN, result: FULL_RECORDS, goals: GOALS });
  const state = await report(dir);
  assert.strictEqual(state.structure.reliable, true);
  assert.deepStrictEqual(state.structure.diagnostics.map(({ code, detail }) => [code, detail]), [
    ["overfull-result-record", "Step 1 — First thing"],
    ["overfull-result-record", "Checkpoint after Step 2"],
  ]);
  const repaired = await run(["--repair", dir]);
  assert.strictEqual(repaired.status, 0, repaired.stderr + repaired.stdout);
  const output = JSON.parse(repaired.stdout);
  assert.deepStrictEqual(output.unresolved, []);
  assert.deepStrictEqual(output.state.structure, state.structure);
});

test("reports steps, statuses, next pending step, and coverage for a mixed plan", async () => {
  const state = await report(folder("mixed", { plan: MIXED_PLAN, result: MIXED_RESULT, goals: GOALS }));

  assert.deepStrictEqual(state.plan, { file: "plan.md", status: "executing", statusRaw: "executing" });
  assert.deepStrictEqual(state.result, { file: "result.md", legacyStatus: null });
  assert.strictEqual(state.goalsFile, "goals.md");
  assert.deepStrictEqual(state.steps, [
    {
      number: "1",
      title: "First thing",
      checked: true,
      anchor: "step-1--first-thing",
      anchorResolves: true,
      goals: ["G1"],
      goalEscape: false,
      dependsOn: [],
    },
    {
      number: "2",
      title: "Second thing",
      checked: false,
      anchor: null,
      anchorResolves: null,
      goals: ["G2"],
      goalEscape: false,
      dependsOn: ["1"],
    },
  ]);
  assert.strictEqual(state.nextPendingStep, "2");
  assert.deepStrictEqual(state.goalCoverage.goals, [
    { id: "G1", steps: ["1"] },
    { id: "G2", steps: ["2"] },
    { id: "G3", steps: [] },
  ]);
  assert.deepStrictEqual(state.goalCoverage.uncoveredGoals, ["G3"]);
  assert.deepStrictEqual(state.goalCoverage.orphanSteps, []);
  assert.deepStrictEqual(state.goalCoverage.unknownGoalCitations, []);
  assert.deepStrictEqual(state.goalCoverage.scopePartition, {
    delivered: ["G1", "G2"],
    deferred: ["G3"],
    missingFromPartition: [],
    inBoth: [],
  });
});

test("a fully checked plan has no next pending step", async () => {
  const state = parse(MIXED_PLAN.replace("- [ ] **What:** do the second thing", "- [x] **What:** do the second thing"));
  assert.deepStrictEqual(state.steps.map((step) => step.checked), [true, true]);
  assert.strictEqual(state.nextPendingStep, null);
});

test("the last result link outside inline code supplies the checked step's anchor", async () => {
  const link = "([result](./result.md#step-1--first-thing))";
  const example = "``one ` " + link + "``";
  const onlyExample = parse(MIXED_PLAN.replace(link, example), MIXED_RESULT).steps[0];
  assert.strictEqual(onlyExample.anchor, null);
  assert.strictEqual(onlyExample.anchorResolves, false);
  const withEvidence = parse(MIXED_PLAN.replace(link, link + " " + example.replace("first-thing", "example")), MIXED_RESULT).steps[0];
  assert.strictEqual(withEvidence.anchorResolves, true);
});

test("an untouched plan reports its first step as pending", async () => {
  const state = parse(MIXED_PLAN.replace("- [x] **What:** do the first thing", "- [ ] **What:** do the first thing"));
  assert.deepStrictEqual(state.steps.map((step) => step.checked), [false, false]);
  assert.strictEqual(state.nextPendingStep, "1");
});

test("the next pending step carries its What and Verify lines", async () => {
  const pending = parse(MIXED_PLAN, MIXED_RESULT, GOALS);
  assert.strictEqual(pending.nextPendingStep, "2");
  assert.deepStrictEqual(pending.nextPendingStepBody, { what: "do the second thing", verify: "it happens" });

  const noVerify = parse(MIXED_PLAN.replace("- **Verify:** it happens\n", ""));
  assert.deepStrictEqual(noVerify.nextPendingStepBody, { what: "do the second thing", verify: null });

  const finished = parse(
    MIXED_PLAN.replace("- [ ] **What:** do the second thing", "- [x] **What:** do the second thing"),
  );
  assert.strictEqual(finished.nextPendingStep, null);
  assert.strictEqual(finished.nextPendingStepBody, null);
});

test("currentState is the result's Current state block, null without a result or a block", async () => {
  const state = parse(MIXED_PLAN, MIXED_RESULT, GOALS);
  assert.strictEqual(state.currentState, "## Current state\n\n_Updated:_ 2026-01-01\n\n---");

  assert.strictEqual(parse(MIXED_PLAN, null, GOALS).currentState, null);
  assert.strictEqual(parse(MIXED_PLAN, "# Result: fixture\n\n## Step 1 — First thing\n", GOALS).currentState, null);
});

test("the Current state block ends at its closing rule, or at the next section heading", async () => {
  const unclosed = parse(MIXED_PLAN, "# Result: unclosed\n\n## Current state\n\nstill open\n\n## Step 1 — After\n\nlog\n");
  assert.strictEqual(unclosed.currentState, "## Current state\n\nstill open");

  const nested = parse(MIXED_PLAN, "# Result: nested\n\n## Step 1 — After\n\n### Current state\n\nnot the block\n");
  assert.strictEqual(nested.currentState, null);
});

test("the CLI reports a committed fixture's Current state block", async () => {
  const state = await report(join(REPO_DIR, "tests", "fixtures", "health", "anchors", "dead-anchor"));
  const block = state.currentState ?? "";
  assert.match(block, /^## Current state\n/);
  assert.match(block, /\*\*Next:\*\* none\n\n---$/);
  assert.ok(!block.includes("## Step 1"), "the block stops at its closing rule");
});

test("checkpoints carry the result outcome, or null until they run", async () => {
  const plan = `# Plan: checkpoints

**Status:** executing

## Steps

### Step 1 — One

- [x] **What:** one
- **Goal:** none (infra/refactor)

### Checkpoint after Step 1

- End-to-end: one works

### Step 2 — Two

- [x] **What:** two
- **Goal:** none (infra/refactor)

### Checkpoint after Step 2

- End-to-end: two works

### Step 3 — Three

- [ ] **What:** three
- **Goal:** none (infra/refactor)

### Checkpoint after Step 3

- End-to-end: three works
`;
  const result = `# Result: checkpoints

## Checkpoint after Step 1

**Outcome:** passed
**Commit:** \`abc1234\`

---

## Checkpoint after Step 2

**Outcome:** failed
**Commit:** not run — checkpoint failed

---
`;
  const state = await report(folder("checkpoints", { plan, result }));
  assert.deepStrictEqual(state.checkpoints, [
    { afterStep: "1", outcome: "passed" },
    { afterStep: "2", outcome: "failed" },
    { afterStep: "3", outcome: null },
  ]);

  assert.deepStrictEqual(state.steps.map((step) => step.number), ["1", "2", "3"]);
  assert.deepStrictEqual(state.goalCoverage.orphanSteps, []);
});

test("result anchors resolve only against live step records", async () => {
  const plan = `# Plan: anchors

**Status:** executing

## Steps

### Step 1 — Live section

- [x] **What:** one ([result](./result.md#step-1--live-section))
- **Goal:** G1

### Step 2 — Nested duplicate heading

- [x] **What:** two ([result](./result.md#flag_live_mode-2))
- **Goal:** G1

### Step 3 — Missing section

- [x] **What:** three ([result](./result.md#step-3--missing-section))
- **Goal:** G1

### Step 4 — No link at all

- [x] **What:** four
- **Goal:** G1

### Step 5 — Link outside the result file

- [x] **What:** five ([result](./notes.md#step-5--link-outside-the-result-file))
- **Goal:** G1
`;
  const result = `# Result: anchors

## Step 1 — Live section

**Commit:** \`abc1234\`

---

### FLAG_LIVE_MODE
#### FLAG_LIVE_MODE-1
##### FLAG_LIVE_MODE

---

${FENCE}markdown
## Step 3 — Missing section
${FENCE}
`;
  const state = await report(folder("anchors", { plan, result, goals: GOALS }));
  assert.deepStrictEqual(
    state.steps.map((step) => [step.number, step.anchor, step.anchorResolves]),
    [
      ["1", "step-1--live-section", true],
      ["2", "flag_live_mode-2", false],
      ["3", "step-3--missing-section", false],
      ["4", null, false],
      ["5", "step-5--link-outside-the-result-file", false],
    ],
  );
});

test("checked steps require their own level-2 record at the allocated anchor", async () => {
  const state = await report(join(REPO_DIR, "tests", "fixtures", "health", "anchors", "step-records"));
  assert.deepStrictEqual(state.steps.map((step) => [step.number, step.anchorResolves]), [
    ["1", false], ["2", false], ["2a", true], ["3", false], ["4", true],
  ]);
  assert.deepStrictEqual(state.structure.diagnostics.filter((item) => item.code === "missing-result-anchor").map((item) => item.detail), [
    "Step 1", "Step 2", "Step 3",
  ]);
});

test("a folder with no result file resolves no anchor", async () => {
  const state = parse(MIXED_PLAN, null, GOALS);
  assert.strictEqual(state.result, null);
  assert.deepStrictEqual(
    state.steps.map((step) => step.anchorResolves),
    [false, null],
  );
  assert.deepStrictEqual(state.checkpoints, [{ afterStep: "2", outcome: null }]);
});

test("orphan steps, the infra escape, and citations of unknown goal IDs are separated", async () => {
  const plan = `# Plan: coverage

**Status:** to-do

## Scope

- **In scope:** delivered G1, G2, G3

## Steps

### Step 1 — Cites a goal

- [ ] **What:** one
- **Goal:** G1

### Step 2 — Infra escape

- [ ] **What:** two
- **Goal:** none (infra/refactor)

### Step 3 — Cites nothing

- [ ] **What:** three
- **Verify:** it happens

### Step 4 — Cites a retired ID

- [ ] **What:** four
- **Goal:** G2, G9
`;
  const state = parse(plan, null, GOALS);
  assert.deepStrictEqual(state.goalCoverage.orphanSteps, ["3"]);
  assert.deepStrictEqual(state.goalCoverage.unknownGoalCitations, [{ step: "4", goals: ["G9"] }]);
  assert.deepStrictEqual(state.goalCoverage.uncoveredGoals, ["G3"]);
  assert.deepStrictEqual(state.steps[1].goals, []);
  assert.strictEqual(state.steps[1].goalEscape, true);
  assert.strictEqual(state.steps[2].goalEscape, false);
});

test("only the escape's own spelling clears a step out of orphanSteps", async () => {
  const plan = `# Plan: near misses

**Status:** to-do

## Steps

### Step 1 — Bare none

- [ ] **What:** one
- **Goal:** none

### Step 2 — Hedged none

- [ ] **What:** two
- **Goal:** none yet

### Step 3 — The escape

- [ ] **What:** three
- **Goal:** none (infra/refactor)
`;
  const state = parse(plan, null, GOALS);
  assert.deepStrictEqual(state.goalCoverage.orphanSteps, ["1", "2"]);
  assert.deepStrictEqual(state.steps.map((step) => step.goalEscape), [false, false, true]);
});

test("a fence closer carrying an info string does not end the block", async () => {
  const plan = `# Plan: fenced example

**Status:** executing

${FENCE}
Here is how a plan header looks:
${FENCE}md
**Status:** done
${FENCE}

## Steps

### Step 1 — Real step

- [ ] **What:** one
- **Goal:** G1
`;
  const state = parse(plan, null, GOALS);
  assert.strictEqual(state.plan.status, "executing", "the fenced example is illustration, not the header");
  assert.deepStrictEqual(state.steps.map((step) => step.number), ["1"], "no heading inside the fence became a step");
});

test("a folder with no goals file leaves every coverage list empty", async () => {
  const state = parse(MIXED_PLAN);
  assert.strictEqual(state.goalsFile, null);
  assert.deepStrictEqual(state.goalCoverage.goals, []);
  assert.deepStrictEqual(state.goalCoverage.uncoveredGoals, []);
  assert.deepStrictEqual(state.goalCoverage.unknownGoalCitations, []);
  assert.deepStrictEqual(state.goalCoverage.scopePartition.missingFromPartition, []);
});

test("a malformed goal and its citations make coverage unreliable", async () => {
  const goals = "## Goals\n- G1 — first\n- G4a — second\n";
  const plan = "## Scope\n- delivered: G1, G4a\n## Steps\n### Step 1 — First\n- [ ] **What:** first\n- **Goal:** G1\n### Step 2 — Second\n- [ ] **What:** second\n- **Goal:** G4a\n";
  const state = await report(folder("malformed-coverage", { goals, plan }));
  assert.strictEqual(state.structure.reliable, false);
  assert.ok(state.structure.diagnostics.some((item) => item.code === "malformed-goal-id"));
  assert.ok(state.structure.diagnostics.some((item) => item.code === "malformed-goal-reference"));
});

test("ID-like vocabulary in the ticket or the deliverable is not a structural defect", async () => {
  const dir = folder("upstream-vocabulary", {
    goals: "## Goals\n- G1 — first\n",
    plan: "## Scope\n- delivered: G1\n## Steps\n### Step 1 — First\n- [ ] **What:** first\n- **Goal:** G1\n",
  });
  writeFileSync(join(dir, "ticket.md"), "# Tune pauses\n\n## Acceptance Criteria\n- p99 pause drops after switching from CMS to G1GC.\n- G711 audio still plays.\n");
  writeFileSync(join(dir, "adr.md"), "# Collector choice\n\n**Status:** proposed\n\n## Decision\nUse G1GC; G20 hosts stay on CMS.\n");
  assert.deepStrictEqual((await report(dir)).structure, { reliable: true, diagnostics: [] });
  writeFileSync(join(dir, "notes.md"), "G1GC tuning notes.\n");
  assert.deepStrictEqual((await report(dir)).structure.diagnostics.map((item) => [item.code, item.file]), [["malformed-goal-reference", "notes.md"]]);
});

test("a stray status header leaves approach goal references diagnosed", async () => {
  const text = "# Notes\n\n**Status:** draft\n\n## Findings\n\nOption A1 covers G9.\n";
  const dir = folder("stray-status-approaches", {
    goals: "## Goals\n- G1 — first\n",
    plan: "## Scope\n- delivered: G1\n## Steps\n### Step 1 — First\n- [ ] **What:** first\n- **Goal:** G1\n",
  });
  writeFileSync(join(dir, "approaches.md"), text);
  writeFileSync(join(dir, "adr.md"), text);
  assert.deepStrictEqual((await report(dir)).structure, {
    reliable: false,
    diagnostics: [{ code: "unknown-goal-reference", file: "approaches.md", line: 7, detail: "G9" }],
  });
});

test("load and identifier repair skip the task observations ledger", async () => {
  const dir = folder("observations-ledger", { goals: "## Goals\n- G1 — first\n", plan: "## Scope\n- delivered: G1\n" });
  const before = await report(dir);
  const repair = await run(["--repair", dir]);
  const text = "**Status:** draft\nG999 is mentioned in an old title.\n";
  writeFileSync(join(dir, "observations.md"), text);
  assert.deepStrictEqual(await report(dir), before);
  assert.deepStrictEqual(await run(["--repair", dir]), repair);
  assert.deepStrictEqual(scanGoalReferences("observations.md", text), []);
  assert.ok(scanGoalReferences("evidence/observations.md", text).length > 0);
});

test("structural validation covers duplicates, anchors, and every task Markdown reference", async () => {
  const dir = folder("structural-references", {
    goals: "## Goals\n- G1 — first\n- G1 — conflicting first\n- G3 (external) — deferred\n",
    plan: "## Scope\n- delivered: G1 · deferred: G3\n## Steps\n### Step 1 — First\n- [x] **What:** first\n- **Goal:** G1\n",
    result: "## Current state\nDelivered G1.\n",
  });
  writeFileSync(join(dir, "CONTEXT.md"), "See G9. `G8` and [example](https://example.test/G7) are samples.\n> G6 is quoted.\n");
  writeFileSync(join(dir, "notes.md"), "~~~\nG5 is code\n~~~\nG4a is an old reference.\n");
  const state = await report(dir);
  assert.deepStrictEqual(state.goalCoverage.goals, [{ id: "G1", steps: ["1"] }, { id: "G3", steps: [] }]);
  assert.deepStrictEqual(state.goalCoverage.uncoveredGoals, ["G3"]);
  assert.deepStrictEqual(state.goalCoverage.scopePartition.missingFromPartition, []);
  assert.strictEqual(state.structure.reliable, false);
  assert.deepStrictEqual(state.structure.diagnostics.map((item) => item.code), [
    "duplicate-goal-id", "unknown-goal-reference", "malformed-goal-reference", "missing-result-anchor",
  ]);
  assert.deepStrictEqual(state.structure.diagnostics.map((item) => item.file), [
    "goals.md", "CONTEXT.md", "notes.md", "plan.md",
  ]);
});

test("sparse goals and deliberate deferral can have reliable coverage", async () => {
  const state = await report(folder("sparse-deferred", {
    goals: "## Goals\n- G1 — delivered\n- G3 (external) — later\n",
    plan: "## Scope\n- delivered: G1 · deferred: G3\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G1\n",
  }));
  assert.strictEqual(state.structure.reliable, true);
  assert.deepStrictEqual(state.structure.diagnostics, []);
  assert.deepStrictEqual(state.goalCoverage.uncoveredGoals, ["G3"]);
});

test("unknown IDs in step Goal and Scope fields are diagnosed once, even inside inline code", async () => {
  const cases: readonly { scope: string; goal: string; unknown: string; line: number }[] = [
    { scope: "G1", goal: "G1, `G9`", unknown: "G9", line: 6 },
    { scope: "G1", goal: "G1, G8", unknown: "G8", line: 6 },
    { scope: "G1, `G7`", goal: "G1", unknown: "G7", line: 2 },
    { scope: "G1 · deferred: G6", goal: "G1", unknown: "G6", line: 2 },
  ];
  for (const { scope, goal, unknown, line } of cases) {
    const plan = `## Scope\n- delivered: ${scope}\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** ${goal}\n`;
    const state = parse(plan, null, "## Goals\n- G1 — first\n");
    assert.strictEqual(state.structure.reliable, false, plan);
    assert.deepStrictEqual(state.structure.diagnostics, [{ code: "unknown-goal-reference", file: "plan.md", line, detail: unknown }], plan);
  }
});

test("CRLF goals and plan retain structural IDs, offsets, and line endings through repair", async () => {
  const dir = await historicalRepairFolder("repair-crlf");
  const goals = "## Goals\r\n- G1 — first\r\n- G4a — new outcome\r\n";
  const plan = "## Scope\r\n- delivered: G1, G4a\r\n## Steps\r\n### Step 1 — Work\r\n- [ ] **What:** work\r\n- **Goal:** G4a\r\n";
  writeFileSync(join(dir, "goals.md"), goals);
  writeFileSync(join(dir, "plan.md"), plan);
  assert.deepStrictEqual(parseGoalDefinitions(goals).definitions.map((item) => item.id), ["G1"]);
  const before = await report(dir);
  assert.deepStrictEqual(before.goalCoverage.goals.map((item) => item.id), ["G1"]);
  assert.deepStrictEqual(before.steps.map((item) => item.number), ["1"]);
  assert.ok(before.structure.diagnostics.some((item) => item.code === "malformed-goal-id" && item.line === 3));
  const repaired = await run(["--repair", dir]);
  assert.strictEqual(repaired.status, 0, repaired.stderr + repaired.stdout);
  assert.deepStrictEqual(JSON.parse(repaired.stdout).mappings, [{ from: "G4a", to: "G10" }]);
  assert.strictEqual(readFileSync(join(dir, "goals.md"), "utf8"), "## Goals\r\n- G1 — first\r\n- G10 — new outcome\r\n");
  assert.strictEqual(readFileSync(join(dir, "plan.md"), "utf8"), plan.replaceAll("G4a", "G10"));
  assert.strictEqual((await report(dir)).structure.reliable, true);
});

test("CRLF plan and result resolve checked-step anchors, fences, and the current state", async () => {
  const crlf = (lines: readonly string[]) => lines.join("\r\n") + "\r\n";
  const currentState = ["## Current state", "", `${FENCE}md`, "## Step 1 — Work", FENCE, "", "---"];
  const dir = folder("crlf-checked-step", {
    goals: crlf(["## Goals", "- G1 — first"]),
    plan: crlf(["## Scope", "- delivered: G1", "## Steps", "### Step 1 — Work", "- [x] **What:** work ([result](./result.md#step-1--work))", "- **Goal:** G1"]),
    result: crlf([...currentState, "", "## Step 1 — Work", "", "**Commit:** `abc1234`"]),
  });
  const state = await report(dir);
  assert.deepStrictEqual(state.steps.map((step) => [step.number, step.checked, step.anchor, step.anchorResolves]), [["1", true, "step-1--work", true]]);
  assert.deepStrictEqual(state.structure, { reliable: true, diagnostics: [] });
  assert.strictEqual(state.currentState, currentState.join("\n"));
  const repaired = await run(["--repair", dir]);
  assert.strictEqual(repaired.status, 0, repaired.stderr + repaired.stdout);
  assert.deepStrictEqual(JSON.parse(repaired.stdout).unresolved, []);
});

test("repair normalizes an unambiguous decorated goal without a plan and is idempotent", async () => {
  const dir = folder("repair-no-plan", { goals: "## Goals\n- G1: — delivered\n" });
  const first = await run(["--repair", dir]);
  assert.strictEqual(first.status, 0, first.stderr + first.stdout);
  assert.deepStrictEqual(JSON.parse(first.stdout).applied.map((item: { file: string }) => item.file), ["goals.md"]);
  assert.strictEqual(readFileSync(join(dir, "goals.md"), "utf8"), "## Goals\n- G1 — delivered\n");
  const second = await run(["--repair", dir]);
  assert.strictEqual(second.status, 0, second.stderr);
  assert.deepStrictEqual(JSON.parse(second.stdout).applied, []);
});

test("repair reports every diagnostic sharing one line, with or without a plan", async () => {
  const unknown = [
    { code: "unknown-goal-reference", file: "CONTEXT.md", line: 1, detail: "G8" },
    { code: "unknown-goal-reference", file: "CONTEXT.md", line: 1, detail: "G9" },
  ];
  const cases: readonly { plan?: string; unresolved: readonly object[] }[] = [
    { unresolved: unknown },
    {
      plan: "## Scope\n- delivered: G1\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G1\n",
      unresolved: [
        ...unknown,
        { code: "missing-goal-partition", file: "plan.md", line: 0, detail: "G2" },
        { code: "missing-goal-partition", file: "plan.md", line: 0, detail: "G3" },
      ],
    },
  ];
  for (const { plan, unresolved } of cases) {
    const dir = folder(plan === undefined ? "repair-shared-line-no-plan" : "repair-shared-line-plan", {
      goals: "## Goals\n- G1 — first\n- G2 — second\n- G3 — third\n",
      plan,
    });
    writeFileSync(join(dir, "CONTEXT.md"), "Mentioned G8 and G9.\n");
    const result = await run(["--repair", dir]);
    assert.strictEqual(result.status, 1, result.stderr + result.stdout);
    const repaired = JSON.parse(result.stdout);
    assert.deepStrictEqual(repaired.unresolved, unresolved, String(plan));
    if (plan === undefined) assert.strictEqual(repaired.state, null);
  }
});

test("comment-contained fences preserve live goal references and original UTF-16 offsets", async () => {
  for (const marker of [FENCE, "~~~"]) for (const eol of ["\n", "\r\n"]) {
    const lines = [
      "<!-- hidden G4a", marker, "## Hidden G4a", "--> 😀 G4a is live.",
      `${marker}text`, "<!-- G4a is fenced.", marker,
      "`<!-- G4a` and “<!-- G4a” are illustrative.",
      "> quoted <!-- G4a", "G4a stays in the quote.", "", "G4a is live again.",
      "<!-- another comment", "> --> G4a is live after the boundary.",
    ];
    const text = lines.join(eol);
    const references = scanGoalReferences("CONTEXT.md", text);
    assert.deepStrictEqual(references.map(({ id, line, linkedScope }) => [id, line, linkedScope]), [["G4a", 4, null], ["G4a", 12, null], ["G4a", 14, null]]);
    for (const reference of references) {
      assert.strictEqual(text.slice(reference.start, reference.end), "G4a");
      assert.strictEqual(reference.start, lines.slice(0, reference.line - 1).join(eol).length + eol.length + lines[reference.line - 1].indexOf("G4a"));
    }
    assert.deepStrictEqual([...markdownLines(text)].map(({ text, offset }) => [text, offset]),
      lines.map((line, index) => [line, index === 0 ? 0 : lines.slice(0, index).join(eol).length + eol.length]));
  }
});

test("comment delimiters in real fence info strings leave later task structure and original offsets intact", async () => {
  for (const marker of [FENCE, "~~~"]) for (const info of ["<!--", "-->", "text <!--", "text -->", "<!-- -->", '"<!--"']) for (const eol of ["\n", "\r\n"]) {
    const lines = [
      `${marker} ${info}`, "illustrative G99", marker, "**Status:** done",
      "## Scope", "- delivered: G1", "## Steps", "### Step 1 — Work",
      "- [ ] **What:** work", "- **Goal:** G1", "",
    ];
    const planText = lines.join(eol);
    const label = `${marker} ${info}, EOL length ${eol.length}`;
    const state = taskState({ taskDir: "/fixture", planText, resultText: null, goalsText: "## Goals\n- G1 — work\n" });
    assert.strictEqual(state.plan.status, "done", label);
    assert.deepStrictEqual(state.steps.map((step) => [step.number, step.goals]), [["1", ["G1"]]], label);
    assert.deepStrictEqual(state.structure, { reliable: true, diagnostics: [] }, label);
    const scanned = [...markdownLines(planText)];
    assert.deepStrictEqual(scanned.map(({ text, offset }) => [text, offset]),
      lines.map((line, index) => [line, index === 0 ? 0 : lines.slice(0, index).join(eol).length + eol.length]), label);
    assert.deepStrictEqual(scanned.slice(0, 3).map((line) => line.live), [false, false, false], label);
    assert.deepStrictEqual(scanned.slice(3).map(({ visible, live }) => [visible, live]), lines.slice(3).map((line) => [line, true]), label);
    const references = scanGoalReferences("plan.md", planText);
    assert.deepStrictEqual(references.map((reference) => reference.id), ["G1", "G1"], label);
    for (const reference of references) {
      assert.strictEqual(planText.slice(reference.start, reference.end), "G1", label);
    }
  }
});

test("commented fences leave checked anchors and lifecycle status aligned", async () => {
  for (const marker of [FENCE, "~~~"]) for (const eol of ["\n", "\r\n"]) {
    const comment = `<!-- illustrative\n${marker}\n**Status:** done\n## Blocked\n## Step 1 — Work\n-->\n`;
    const planText = (comment + "**Status:** blocked\n## Scope\n- delivered: G1\n## Steps\n### Step 1 — Work\n- [x] **What:** done ([result](./result.md#step-1--work-1))\n- **Goal:** G1\n").replaceAll("\n", eol);
    const resultText = ("## Current state\nWaiting.\n" + comment + "## Step 1 — Work\n### Blocked\n## Blocked\n**Blocked:** old\n" + comment + "## Step 1 — Work\n## Blocked\n**Blocked:** active\n").replaceAll("\n", eol);
    const state = taskState({ taskDir: "/fixture", planText, resultText, goalsText: "## Goals\n- G1 — done\n" });
    assert.strictEqual(state.plan.status, "blocked");
    assert.deepStrictEqual(state.structure.diagnostics.map(({ code, detail }) => [code, detail]), [
      ["overfull-result-record", "Step 1 — Work"],
      ["duplicate-result-record", "Step 1"],
      ["duplicate-result-record", "Blocked"],
    ]);
    assert.deepStrictEqual(state.steps.map((step) => [step.number, step.anchor, step.anchorResolves]), [["1", "step-1--work-1", true]]);
    assert.strictEqual(state.currentState, "## Current state\nWaiting.\n" + comment.trimEnd());
  }
});

test("historical repair remaps every live core reference following a commented fence and keeps illustrative bytes", async () => {
  for (const marker of [FENCE, "~~~"]) for (const eol of ["\n", "\r\n"]) {
    const dir = await historicalRepairFolder(`repair-comment-fence-${marker[0]}-${eol.length}`);
    const illustrative = ["<!-- illustrative G4a", marker, "G4a", "-->", "`G4a` and “G4a” stay literal.", ""].join(eol);
    const live = {
      "goals.md": "## Goals\n- G1 — first\n- G4a — new outcome\n",
      "plan.md": "## Scope\n- delivered: G1, G4a\n## Steps\n### Step 1 — Work\n- [ ] **What:** deliver G4a\n- **Goal:** G4a\n",
      "CONTEXT.md": "😀 G4a is the outcome.\nSee [G4a](./plan.md).\n",
      "result.md": "## Current state\nG4a was pending.\n\nSee G4a.\n",
    };
    for (const [file, text] of Object.entries(live)) writeFileSync(join(dir, file), illustrative + text.replaceAll("\n", eol));
    const attempted = await run(["--repair", dir]);
    assert.strictEqual(attempted.status, 0, attempted.stderr + attempted.stdout);
    const repaired = JSON.parse(attempted.stdout);
    assert.deepStrictEqual(repaired.mappings, [{ from: "G4a", to: "G10" }]);
    assert.strictEqual(repaired.state.structure.reliable, true);
    for (const [file, text] of Object.entries(live)) assert.strictEqual(readFileSync(join(dir, file), "utf8"), illustrative + text.replaceAll("G4a", "G10").replaceAll("\n", eol), file);
    assert.strictEqual((await report(dir)).structure.reliable, true);
  }
});

test("a supplementary live reference following a commented fence blocks historical remapping", async () => {
  for (const marker of [FENCE, "~~~"]) {
    const dir = await historicalRepairFolder(`repair-comment-fence-supplementary-${marker[0]}`);
    writeFileSync(join(dir, "notes.md"), `<!-- illustrative\n${marker}\nG4a\n-->\nThe author requires G4a.\n`);
    const files = ["goals.md", "plan.md", "CONTEXT.md", "result.md", "notes.md"];
    const before = files.map((file) => readFileSync(join(dir, file)));
    const attempted = await run(["--repair", dir]);
    assert.strictEqual(attempted.status, 1, attempted.stderr + attempted.stdout);
    const repaired = JSON.parse(attempted.stdout);
    assert.deepStrictEqual(repaired.mappings, []);
    assert.deepStrictEqual(repaired.applied, []);
    assert.ok(repaired.unresolved.some((item: { code: string; file: string; line: number }) => item.code === "blocked-goal-remap" && item.file === "notes.md" && item.line === 5));
    for (const [index, file] of files.entries()) assert.ok(readFileSync(join(dir, file)).equals(before[index]), file);
  }
});

test("fresh IDs reserve decorated numeric identities in either definition order", async () => {
  for (const [label, decorated] of [["bold", "**G10**"], ["code", "`G10`"], ["colon", "G10:"], ["period", "G10."]] as const) {
    for (const order of ["malformed-first", "numeric-first"] as const) {
      const dir = await historicalRepairFolder(`repair-reserve-${label}-${order}`);
      const outcomes = order === "malformed-first"
        ? ["- G4a — first outcome", `- ${decorated} — second outcome`]
        : [`- ${decorated} — second outcome`, "- G4a — first outcome"];
      writeFileSync(join(dir, "goals.md"), `## Goals\n- G1 — first\n${outcomes.join("\n")}\n`);
      writeFileSync(join(dir, "plan.md"), "## Scope\n- delivered: G1, G4a, G10\n## Steps\n### Step 1 — First outcome\n- [ ] **What:** first\n- **Goal:** G4a\n### Step 2 — Second outcome\n- [ ] **What:** second\n- **Goal:** G10\n");
      writeFileSync(join(dir, "result.md"), "The first outcome is G4a. The second outcome is G10.\n");

      const first = await run(["--repair", dir]);
      assert.strictEqual(first.status, 0, `${label} ${order}: ${first.stderr}${first.stdout}`);
      const repaired = JSON.parse(first.stdout);
      assert.deepStrictEqual(repaired.unresolved, []);
      assert.deepStrictEqual(repaired.mappings, order === "malformed-first"
        ? [{ from: "G4a", to: "G11" }, { from: decorated, to: "G10" }]
        : [{ from: decorated, to: "G10" }, { from: "G4a", to: "G11" }]);
      assert.strictEqual(readFileSync(join(dir, "goals.md"), "utf8"), `## Goals\n- G1 — first\n${outcomes.map((line) => line.replace("G4a", "G11").replace(decorated, "G10")).join("\n")}\n`);
      assert.match(readFileSync(join(dir, "plan.md"), "utf8"), /delivered: G1, G11, G10/);
      assert.match(readFileSync(join(dir, "plan.md"), "utf8"), /\*\*Goal:\*\* G11[\s\S]*\*\*Goal:\*\* G10/);
      assert.strictEqual(readFileSync(join(dir, "result.md"), "utf8"), "The first outcome is G11. The second outcome is G10.\n");
      const fresh = await report(dir);
      assert.strictEqual(fresh.structure.reliable, true, `${label} ${order}: ${JSON.stringify(fresh.structure.diagnostics)}`);
      assert.deepStrictEqual(fresh.goalCoverage.goals.find((goal) => goal.id === "G11")?.steps, ["1"]);
      assert.deepStrictEqual(fresh.goalCoverage.goals.find((goal) => goal.id === "G10")?.steps, ["2"]);
      const inode = statSync(join(dir, "goals.md")).ino;
      const second = await run(["--repair", dir]);
      assert.strictEqual(second.status, 0, `${label} ${order}: ${second.stderr}${second.stdout}`);
      assert.deepStrictEqual(JSON.parse(second.stdout).applied, []);
      assert.strictEqual(statSync(join(dir, "goals.md")).ino, inode);
    }
  }
});

test("fresh IDs skip numeric IDs the task Markdown already references", async () => {
  const upstream = await historicalRepairFolder("repair-reserve-referenced-upstream");
  writeFileSync(join(upstream, "notes.md"), "Upstream note mentions G10 which is not one of our goals.\n");
  const sibling = await checkout("repair-reserve-referenced-sibling");
  writeFileSync(join(sibling, "goals.md"), "## Goals\n- G1 — first\n- G4a — new outcome\n");
  await git(sibling, ["add", "goals.md"]);
  await git(sibling, ["commit", "-qm", "record goals"]);
  writeFileSync(join(sibling, "plan.md"), "## Scope\n- delivered: G1, G4a\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G4a\n");
  writeFileSync(join(sibling, "CONTEXT.md"), "Depends on the sibling export task delivering G2 first.\n");

  for (const [dir, file, stray, fresh] of [[upstream, "notes.md", "G10", "G11"], [sibling, "CONTEXT.md", "G2", "G3"]] as const) {
    const strayReported = (diagnostics: readonly { code: string; file: string; detail: string }[]) =>
      diagnostics.some((item) => item.code === "unknown-goal-reference" && item.file === file && item.detail === stray);
    const text = readFileSync(join(dir, file), "utf8");
    assert.ok(strayReported((await report(dir)).structure.diagnostics), stray);
    const result = await run(["--repair", dir]);
    assert.strictEqual(result.status, 1, `${stray}: ${result.stderr}${result.stdout}`);
    const repaired = JSON.parse(result.stdout);
    assert.deepStrictEqual(repaired.mappings, [{ from: "G4a", to: fresh }], stray);
    assert.ok(strayReported(repaired.unresolved), `${stray}: ${JSON.stringify(repaired.unresolved)}`);
    assert.strictEqual(repaired.state.structure.reliable, false, stray);
    assert.match(readFileSync(join(dir, "goals.md"), "utf8"), new RegExp(`^- ${fresh} — new outcome$`, "m"));
    assert.strictEqual(readFileSync(join(dir, file), "utf8"), text, stray);
    assert.ok(strayReported((await report(dir)).structure.diagnostics), stray);
  }
});

test("fresh IDs skip a numeric ID written inside underscore emphasis", async () => {
  const dir = await checkout("repair-reserve-underscore-emphasis");
  writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n");
  await git(dir, ["add", "goals.md"]);
  await git(dir, ["commit", "-qm", "record goals"]);
  writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n- G4a — new outcome\n");
  writeFileSync(join(dir, "plan.md"), "## Scope\n- delivered: G1, G4a\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G4a\n");
  writeFileSync(join(dir, "CONTEXT.md"), "Depends on the sibling task delivering _its G2_ first.\n");
  const context = readFileSync(join(dir, "CONTEXT.md"));
  const result = await run(["--repair", dir]);
  const repaired = JSON.parse(result.stdout);
  assert.deepStrictEqual(repaired.mappings, [{ from: "G4a", to: "G3" }], result.stderr + result.stdout);
  assert.match(readFileSync(join(dir, "goals.md"), "utf8"), /^- G3 — new outcome$/m);
  assert.ok(readFileSync(join(dir, "CONTEXT.md")).equals(context));
});

test("fresh IDs skip numbers written in code, quotes, comments, and link targets", async () => {
  const dir = await checkout("repair-reserve-hidden");
  writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n- G4a — new outcome\n");
  await git(dir, ["add", "goals.md"]);
  await git(dir, ["commit", "-qm", "record goals"]);
  writeFileSync(join(dir, "plan.md"), "## Scope\n- delivered: G1, G4a\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G4a\n### Step 2 — Other\n- [ ] **What:** other\n- **Goal:** G1, `G2`\n");
  writeFileSync(join(dir, "CONTEXT.md"), "\"G3\" <!-- G4 --> [spec](./G5.md)\n");
  const cited = (state: TaskState) => state.structure.diagnostics.some((item) => item.code === "unknown-goal-reference" && item.detail === "G2");
  assert.ok(cited(await report(dir)));
  const result = await run(["--repair", dir]);
  const repaired = JSON.parse(result.stdout);
  assert.deepStrictEqual(repaired.mappings, [{ from: "G4a", to: "G6" }], result.stderr + result.stdout);
  assert.ok(cited(repaired.state));
});

test("apostrophes and inch marks never hide a live reference from repair", async () => {
  for (const [label, line] of [
    ["code possessive", "The `exporter`'s G4a path doesn't handle archived rows."],
    ["bold possessive", "**Deliverable**'s G4a section isn't done."],
    ["elision", "Since the '90s, G4a has been blocked, and we don't know why."],
    ["inch marks", "On a 13\" laptop G4a keeps the layout, and on a 27\" monitor too."],
  ] as const) {
    const dir = await historicalRepairFolder(`repair-apostrophe-${label.replace(/ /g, "-")}`);
    writeFileSync(join(dir, "CONTEXT.md"), `${line}\n'G4a' stays quoted.\n`);
    const result = await run(["--repair", dir]);
    assert.strictEqual(result.status, 0, `${label}: ${result.stderr}${result.stdout}`);
    assert.deepStrictEqual(JSON.parse(result.stdout).mappings, [{ from: "G4a", to: "G10" }], label);
    assert.strictEqual(readFileSync(join(dir, "CONTEXT.md"), "utf8"), `${line.replace("G4a", "G10")}\n'G4a' stays quoted.\n`, label);
  }
});

test("a digit-leading straight quotation stays literal during repair", async () => {
  const dir = await historicalRepairFolder("repair-digit-leading-quotation");
  writeFileSync(join(dir, "CONTEXT.md"), "He wrote '2026 G4a' in the note.\n");
  const before = readFileSync(join(dir, "CONTEXT.md"));
  const attempted = await run(["--repair", dir]);
  assert.strictEqual(attempted.status, 0, attempted.stderr + attempted.stdout);
  assert.deepStrictEqual(JSON.parse(attempted.stdout).mappings, [{ from: "G4a", to: "G10" }]);
  assert.ok(readFileSync(join(dir, "CONTEXT.md")).equals(before));
});

test("a multi-line digit-leading straight quotation blocks repair without changing core files", async () => {
  const dir = await historicalRepairFolder("repair-multiline-digit-leading-quotation");
  writeFileSync(join(dir, "CONTEXT.md"), "He wrote '2026\nG4a' in the note.\n");
  const files = ["goals.md", "plan.md", "CONTEXT.md", "result.md"];
  const before = files.map((name) => readFileSync(join(dir, name)));
  const attempted = await run(["--repair", dir]);
  assert.strictEqual(attempted.status, 1, attempted.stderr + attempted.stdout);
  const repaired = JSON.parse(attempted.stdout);
  assert.deepStrictEqual(repaired.applied, []);
  assert.ok(repaired.unresolved.some((item: { code: string; file: string; line: number; detail: string }) =>
    item.code === "ambiguous-goal-reference" && item.file === "CONTEXT.md" && item.line === 2 && item.detail === "G4a"));
  for (const [index, name] of files.entries()) assert.ok(readFileSync(join(dir, name)).equals(before[index]), name);
});

test("link destinations with balanced or escaped parentheses, or a title, stay out of repair", async () => {
  const dir = await historicalRepairFolder("repair-parenthesized-destination");
  const links = "[spec](./a(b)G4a.md) and [spec](./a\\)G4a.md) stay linked.\n[spec](G4a.md \"the spec\") and [notes](./notes.md (G4a notes)) keep their titles.\n";
  writeFileSync(join(dir, "CONTEXT.md"), `The outcome is G4a.\n${links}`);
  const result = await run(["--repair", dir]);
  assert.strictEqual(result.status, 0, result.stderr + result.stdout);
  const repaired = JSON.parse(result.stdout);
  assert.deepStrictEqual(repaired.mappings, [{ from: "G4a", to: "G10" }]);
  assert.deepStrictEqual(repaired.unresolved, []);
  assert.strictEqual(readFileSync(join(dir, "CONTEXT.md"), "utf8"), `The outcome is G10.\n${links}`);
});

test("URI identifiers stay literal while nearby local and colon-separated goal references repair", async () => {
  const dir = await historicalRepairFolder("repair-bare-uri");
  const context = "mailto:G4a@example.invalid\nurn:example:G4a\nGoal: G4a\nThe outcome is G4a.\n";
  writeFileSync(join(dir, "CONTEXT.md"), context);
  const result = await run(["--repair", dir]);
  assert.strictEqual(result.status, 0, result.stderr + result.stdout);
  assert.deepStrictEqual(JSON.parse(result.stdout).mappings, [{ from: "G4a", to: "G10" }]);
  assert.strictEqual(readFileSync(join(dir, "CONTEXT.md"), "utf8"),
    "mailto:G4a@example.invalid\nurn:example:G4a\nGoal: G10\nThe outcome is G10.\n");
});

test("a code-spanned identity in a Scope or Goal field blocks its remap", async () => {
  for (const [label, plan, line] of [
    ["goal field", "## Scope\n- delivered: G1, G4a\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G1, `G4a`\n", 6],
    ["scope", "## Scope\n- delivered: G1, `G4a`\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G4a\n", 2],
  ] as const) {
    const dir = await historicalRepairFolder(`repair-field-code-${label.replace(/ /g, "-")}`);
    writeFileSync(join(dir, "plan.md"), plan);
    const before = new Map(["goals.md", "plan.md", "CONTEXT.md", "result.md"].map((file) => [file, readFileSync(join(dir, file), "utf8")]));
    const result = await run(["--repair", dir]);
    assert.strictEqual(result.status, 1, `${label}: ${result.stderr}${result.stdout}`);
    const repaired = JSON.parse(result.stdout);
    assert.deepStrictEqual(repaired.mappings, [], label);
    assert.ok(repaired.unresolved.some((item: { code: string; file: string; line: number; detail: string }) =>
      item.code === "blocked-goal-remap" && item.file === "plan.md" && item.line === line && item.detail === "G4a"), label);
    for (const [file, text] of before) assert.strictEqual(readFileSync(join(dir, file), "utf8"), text, `${label}: ${file}`);
  }
});

test("an indented block after a blank line blocks a remap instead of rewriting evidence", async () => {
  const dir = await historicalRepairFolder("repair-indented-evidence");
  const result = "## Current state\nG4a was pending.\n\n    ERROR goal G4a missing\n";
  writeFileSync(join(dir, "result.md"), result);
  const repaired = await run(["--repair", dir]);
  assert.strictEqual(repaired.status, 1, repaired.stderr + repaired.stdout);
  const report = JSON.parse(repaired.stdout);
  assert.deepStrictEqual(report.mappings, []);
  assert.ok(report.unresolved.some((item: { code: string; file: string; line: number }) => item.code === "blocked-goal-remap" && item.file === "result.md" && item.line === 4));
  assert.strictEqual(readFileSync(join(dir, "result.md"), "utf8"), result);
});

test("a reference definition continued on the next line keeps its label out of local remaps", async () => {
  const dir = await historicalRepairFolder("repair-definition-continuation");
  const context = "[G4a]:\n  ../other/goals.md\n\nSee [G4a] upstream.\n";
  writeFileSync(join(dir, "CONTEXT.md"), context);
  const blocked = await run(["--repair", dir]);
  assert.strictEqual(blocked.status, 1, blocked.stderr + blocked.stdout);
  assert.deepStrictEqual(JSON.parse(blocked.stdout).mappings, []);
  assert.ok(JSON.parse(blocked.stdout).unresolved.some((item: { code: string; file: string; line: number }) => item.code === "outside-goal-reference" && item.file === "CONTEXT.md" && item.line === 4));
  assert.strictEqual(readFileSync(join(dir, "CONTEXT.md"), "utf8"), context);

  writeFileSync(join(dir, "CONTEXT.md"), "The outcome is G4a.\n[spec]:\n  G4a.md\n");
  const repaired = await run(["--repair", dir]);
  assert.strictEqual(repaired.status, 0, repaired.stderr + repaired.stdout);
  assert.strictEqual(readFileSync(join(dir, "CONTEXT.md"), "utf8"), "The outcome is G10.\n[spec]:\n  G4a.md\n");
});

test("footnote bodies are prose: validated and remapped like any other line", async () => {
  const dir = await historicalRepairFolder("repair-footnote");
  writeFileSync(join(dir, "CONTEXT.md"), "Archived rows matter.[^1]\n\n[^1]: G4a covers archived rows.\n");
  const repaired = await run(["--repair", dir]);
  assert.strictEqual(repaired.status, 0, repaired.stderr + repaired.stdout);
  assert.strictEqual(readFileSync(join(dir, "CONTEXT.md"), "utf8"), "Archived rows matter.[^1]\n\n[^1]: G10 covers archived rows.\n");
  writeFileSync(join(dir, "CONTEXT.md"), "[^1]: G7 is unknown.\n");
  assert.ok((await report(dir)).structure.diagnostics.some((item) => item.code === "unknown-goal-reference" && item.file === "CONTEXT.md" && item.detail === "G7"));
});

test("a normalization that would open a scope-partition gap writes nothing", async () => {
  const dir = folder("repair-partition-gap", {
    goals: "## Goals\n- G1 — a\n- G2: — b\n",
    plan: "## Scope\n- delivered: G1\n## Steps\n### Step 1 — A\n- [ ] **What:** a\n- **Goal:** G1\n",
  });
  const repaired = await run(["--repair", dir]);
  assert.strictEqual(repaired.status, 1, repaired.stderr + repaired.stdout);
  const report = JSON.parse(repaired.stdout);
  assert.deepStrictEqual(report.applied, []);
  assert.ok(report.unresolved.some((item: { code: string; detail: string }) => item.code === "missing-goal-partition" && item.detail === "G2"));
  assert.strictEqual(readFileSync(join(dir, "goals.md"), "utf8"), "## Goals\n- G1 — a\n- G2: — b\n");
});

test("repair uses the retired historical maximum and updates all proven task references", async () => {
  const dir = await historicalRepairFolder("repair-historical", true);
  assert.match(await git(dir, ["ls-files", "--error-unmatch", "--", "goals.md"]), /goals\.md/);
  assert.match(await git(resolve(dir, "../../.."), ["log", "--all", "--follow", "--format=", "--patch", "--", "Tasks/Hub/feature/goals.md"]), /^new file mode /m);
  const before = await report(dir);
  assert.strictEqual(before.structure.reliable, false);
  const result = await run(["--repair", dir]);
  assert.strictEqual(result.status, 0, result.stderr + result.stdout);
  const repaired = JSON.parse(result.stdout);
  assert.deepStrictEqual(repaired.mappings, [{ from: "G4a", to: "G10" }]);
  assert.deepStrictEqual(repaired.applied.map((item: { file: string }) => item.file).sort(), ["CONTEXT.md", "goals.md", "plan.md", "result.md"]);
  assert.deepStrictEqual(repaired.unresolved, []);
  assert.strictEqual(repaired.state.structure.reliable, true);
  assert.match(readFileSync(join(dir, "goals.md"), "utf8"), /^- G10 — new outcome$/m);
  assert.match(readFileSync(join(dir, "plan.md"), "utf8"), /delivered: G1, G10/);
  assert.strictEqual(readFileSync(join(dir, "CONTEXT.md"), "utf8"), "The outcome is G10.\r\n`G4a` is an example.\r\n> G4a is quoted.\r\n“G4a” is quoted inline.\r\n");
  assert.strictEqual(readFileSync(join(dir, "result.md"), "utf8"), "## Current state\nG10 was pending.\n\nSee G10. [G10](./plan.md) is local. https://example.test/G4a remains.\n");
  const inode = statSync(join(dir, "goals.md")).ino;
  const second = await run(["--repair", dir]);
  assert.strictEqual(second.status, 0);
  assert.deepStrictEqual(JSON.parse(second.stdout).applied, []);
  assert.strictEqual(statSync(join(dir, "goals.md")).ino, inode);
});

test("repair leaves a lazy blockquote continuation literal", async () => {
  const dir = await historicalRepairFolder("repair-lazy-quote");
  writeFileSync(join(dir, "result.md"), "> Quoted example:\nG4a must remain literal.\n\nG4a resumes after the quote.\n");
  const result = await run(["--repair", dir]);
  assert.strictEqual(result.status, 0, result.stderr + result.stdout);
  assert.deepStrictEqual(JSON.parse(result.stdout).mappings, [{ from: "G4a", to: "G10" }]);
  assert.strictEqual(readFileSync(join(dir, "result.md"), "utf8"), "> Quoted example:\nG4a must remain literal.\n\nG10 resumes after the quote.\n");
});

test("a reference definition in a lazy blockquote continuation defines no label", async () => {
  const [reference] = scanGoalReferences("notes.md", "> Quoted example:\n[x]: https://example.test/\n\n[G4a][x]\n");
  assert.strictEqual(reference.linkedScope, "ambiguous");
});

test("fresh IDs skip a retired decorated historical definition", async () => {
  for (const [label, decorated] of [["bold", "**G2**"], ["code", "`G2`"]] as const) {
    const dir = await checkout(`repair-retired-decorated-${label}`);
    writeFileSync(join(dir, "goals.md"), `## Goals\n- G1 — first\n- ${decorated} — retired later\n`);
    await git(dir, ["add", "goals.md"]);
    await git(dir, ["commit", "-qm", "record decorated goal"]);
    writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n");
    await git(dir, ["commit", "-qam", "retire decorated goal"]);
    writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n- G4a — new outcome\n");
    writeFileSync(join(dir, "plan.md"), "## Scope\n- delivered: G1, G4a\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G4a\n");

    const result = await run(["--repair", dir]);
    assert.strictEqual(result.status, 0, `${label}: ${result.stderr}${result.stdout}`);
    assert.deepStrictEqual(JSON.parse(result.stdout).mappings, [{ from: "G4a", to: "G3" }], label);
    assert.strictEqual(readFileSync(join(dir, "goals.md"), "utf8"), "## Goals\n- G1 — first\n- G3 — new outcome\n", label);
    assert.match(readFileSync(join(dir, "plan.md"), "utf8"), /delivered: G1, G3\n[\s\S]*\*\*Goal:\*\* G3\n/, label);
  }
});

test("repair sweeps staging files whose writer is gone and keeps a live writer's", async () => {
  const dir = await historicalRepairFolder("repair-staging-sweep");
  const dead = await deadPid();
  const stale = `goals.md.agents-kit-repair.${dead}.abc123`;
  const live = `notes.md.agents-kit-repair.${process.pid}.def456`;
  writeFileSync(join(dir, stale), "partial");
  writeFileSync(join(dir, live), "in flight");
  const result = await run(["--repair", dir]);
  assert.strictEqual(result.status, 0, result.stderr + result.stdout);
  assert.deepStrictEqual(JSON.parse(result.stdout).swept, [stale]);
  assert.ok(!existsSync(join(dir, stale)));
  assert.strictEqual(readFileSync(join(dir, live), "utf8"), "in flight");
});

test("a staging write that fails after creating its file leaves no staging file behind", async () => {
  const dir = folder("repair-staging-write-failure", { goals: `## Goals\n- G1: — ${"delivered ".repeat(1024)}\n` });
  const original = readFileSync(join(dir, "goals.md"));
  const limited = await exec("/bin/sh", ["-c", 'ulimit -f 1 && exec "$0" "$@"', process.execPath, SCRIPT, "--repair", dir], { env: HELPER_ENV, encoding: "utf8" });
  assert.ifError(limited.error);
  assert.strictEqual(limited.status, 2, limited.stderr + limited.stdout);
  const repaired = JSON.parse(limited.stdout);
  assert.match(repaired.error, /EFBIG/);
  assert.deepStrictEqual(repaired.applied, []);
  assert.deepStrictEqual(repaired.unrecovered, []);
  assert.deepStrictEqual(readdirSync(dir).filter((name) => name.includes(".agents-kit-repair.")), []);
  assert.ok(readFileSync(join(dir, "goals.md")).equals(original));
});

test("goal history reads only the task's own path when its name holds glob characters", async () => {
  const root = await checkout("repair-literal-pathspec");
  const sibling = join(root, "Tasks", "x");
  const dir = join(root, "Tasks", "[x]");
  mkdirSync(sibling, { recursive: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(sibling, "goals.md"), "## Goals\n- G1 — first\n- G30 — sibling outcome\n");
  writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n- G4a — new outcome\n");
  await git(root, ["add", "Tasks"]);
  await git(root, ["commit", "-qm", "record both tasks"]);
  writeFileSync(join(dir, "plan.md"), "## Scope\n- delivered: G1, G4a\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G4a\n");
  const result = await run(["--repair", dir]);
  assert.strictEqual(result.status, 0, result.stderr + result.stdout);
  assert.deepStrictEqual(JSON.parse(result.stdout).mappings, [{ from: "G4a", to: "G2" }]);
});

test("commented goal bullets are neither definitions nor repair targets", async () => {
  const goals = "## Goals\n- G1 — first\n<!-- example:\n- G2: — example outcome\n-->\n<!-- - G4a — inline example -->\n";
  const parsed = parseGoalDefinitions(goals);
  assert.deepStrictEqual(parsed.definitions.map((goal) => goal.id), ["G1"]);
  assert.deepStrictEqual(parsed.diagnostics, []);
  const dir = folder("repair-commented-definitions", { goals, plan: "## Scope\n- delivered: G1\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G1\n" });
  const result = await run(["--repair", dir]);
  assert.strictEqual(result.status, 0, result.stderr + result.stdout);
  assert.deepStrictEqual(JSON.parse(result.stdout).applied, []);
  assert.strictEqual(readFileSync(join(dir, "goals.md"), "utf8"), goals);
});

test("repair leaves the ticket, deliverables, and supplementary documents unchanged", async () => {
  for (const file of ["ticket.md", "adr.md", "approaches.md", "docs/notes.md"]) {
    const dir = await historicalRepairFolder(`repair-guarded-${file.replace(/\W/g, "-")}`);
    mkdirSync(join(dir, "docs"), { recursive: true });
    writeFileSync(join(dir, file), "Deliver G4a.\n");
    const files = ["goals.md", "plan.md", "CONTEXT.md", "result.md", file];
    const before = files.map((name) => readFileSync(join(dir, name)));
    const result = await run(["--repair", dir]);
    assert.strictEqual(result.status, 1, `${file}: ${result.stderr}${result.stdout}`);
    const repaired = JSON.parse(result.stdout);
    assert.deepStrictEqual(repaired.applied, [], file);
    assert.ok(repaired.unresolved.some((item: { code: string; file: string; line: number; detail: string }) =>
      item.code === "blocked-goal-remap" && item.file === file && item.line === 1 && item.detail === "G4a"), `${file}: ${JSON.stringify(repaired.unresolved)}`);
    for (const [index, name] of files.entries()) assert.ok(readFileSync(join(dir, name)).equals(before[index]), `${file}: ${name}`);
  }
});

test("a remap inside a heading that defines an anchor writes nothing", async () => {
  const dir = await historicalRepairFolder("repair-anchor-heading");
  writeFileSync(join(dir, "result.md"), "## Current state\nPending.\n\n---\n\n## Step 1 — Deliver G4a\nDone.\n");
  writeFileSync(join(dir, "plan.md"), "## Scope\n- delivered: G1, G4a\n## Steps\n### Step 1 — Work\n- [x] **What:** work ([result](./result.md#step-1--deliver-g4a))\n- **Goal:** G4a\n");
  const files = ["goals.md", "plan.md", "CONTEXT.md", "result.md"];
  const before = files.map((name) => readFileSync(join(dir, name)));
  const attempted = await run(["--repair", dir]);
  assert.strictEqual(attempted.status, 1, attempted.stderr + attempted.stdout);
  const repaired = JSON.parse(attempted.stdout);
  assert.deepStrictEqual(repaired.applied, []);
  assert.ok(repaired.unresolved.some((item: { code: string; file: string; line: number }) =>
    item.code === "blocked-goal-remap" && item.file === "result.md" && item.line === 6), JSON.stringify(repaired.unresolved));
  for (const [index, name] of files.entries()) assert.ok(readFileSync(join(dir, name)).equals(before[index]), name);
  assert.strictEqual((await report(dir)).steps[0].anchorResolves, true);
});

test("a mention the scan skips because a slash, hyphen, or underscore joins it blocks a fresh remap", async () => {
  for (const [label, context] of [
    ["slash-after", "G4a/G1 share the export path.\n"],
    ["slash-before", "G1/G4a share the export path.\n"],
    ["hyphen", "The G4a-only path stays.\n"],
    ["underscore", "Status: _waiting on G4a_.\n"],
  ] as const) {
    const dir = await historicalRepairFolder(`repair-adjacent-${label}`);
    writeFileSync(join(dir, "CONTEXT.md"), context);
    const files = ["goals.md", "plan.md", "CONTEXT.md", "result.md"];
    const before = files.map((name) => readFileSync(join(dir, name)));
    const attempted = await run(["--repair", dir]);
    assert.strictEqual(attempted.status, 1, `${label}: ${attempted.stderr}${attempted.stdout}`);
    const repaired = JSON.parse(attempted.stdout);
    assert.deepStrictEqual(repaired.applied, [], label);
    assert.ok(repaired.unresolved.some((item: { code: string; file: string; line: number; detail: string }) =>
      item.code === "blocked-goal-remap" && item.file === "CONTEXT.md" && item.line === 1 && item.detail === "G4a"), `${label}: ${JSON.stringify(repaired.unresolved)}`);
    for (const [index, name] of files.entries()) assert.ok(readFileSync(join(dir, name)).equals(before[index]), `${label}: ${name}`);
  }
});

test("a filename mention blocks repair without changing the attachment or core files", async () => {
  const dir = await historicalRepairFolder("repair-filename-mention");
  const context = "See G4a.md for the attachment.\n";
  writeFileSync(join(dir, "CONTEXT.md"), context);
  writeFileSync(join(dir, "G4a.md"), "Attachment content.\n");
  assert.deepStrictEqual(scanGoalReferences("CONTEXT.md", context), []);
  const files = ["goals.md", "plan.md", "CONTEXT.md", "result.md", "G4a.md"];
  const before = files.map((name) => readFileSync(join(dir, name)));
  const attempted = await run(["--repair", dir]);
  assert.strictEqual(attempted.status, 1, attempted.stderr + attempted.stdout);
  const repaired = JSON.parse(attempted.stdout);
  assert.deepStrictEqual(repaired.applied, []);
  assert.ok(repaired.unresolved.some((item: { code: string; file: string; line: number; detail: string }) =>
    item.code === "blocked-goal-remap" && item.file === "CONTEXT.md" && item.line === 1 && item.detail === "G4a"));
  for (const [index, name] of files.entries()) assert.ok(readFileSync(join(dir, name)).equals(before[index]), name);
  assert.ok(existsSync(join(dir, "G4a.md")));
});

test("sentence-final goal punctuation remains a repairable reference", async () => {
  const dir = await historicalRepairFolder("repair-sentence-final-goal");
  const context = "The outcome is G4a.\n";
  writeFileSync(join(dir, "CONTEXT.md"), context);
  assert.deepStrictEqual(scanGoalReferences("CONTEXT.md", context).map(({ id, linkedScope }) => [id, linkedScope]), [["G4a", null]]);
  const result = await run(["--repair", dir]);
  assert.strictEqual(result.status, 0, result.stderr + result.stdout);
  assert.deepStrictEqual(JSON.parse(result.stdout).mappings, [{ from: "G4a", to: "G10" }]);
  assert.strictEqual(readFileSync(join(dir, "CONTEXT.md"), "utf8"), "The outcome is G10.\n");
});

test("wrapped link labels, nested labels, and multi-line code or quotations never become local remaps", async () => {
  for (const [label, context, code, line] of [
    ["wrapped-inline", "This task depends on [the export task's\nG4a outcome](../other/goals.md) landing first.\n", "ambiguous-goal-reference", 2],
    ["wrapped-first-line", "Depends on [the export G4a\noutcome](../other/goals.md).\n", "ambiguous-goal-reference", 1],
    ["wrapped-reference", "See [the export task's\nG4a outcome][consumer].\n\n[consumer]: ../consumer/goals.md\n", "ambiguous-goal-reference", 2],
    ["nested", "See [the [G4a] outcome](../other/goals.md).\n", "outside-goal-reference", 1],
    ["code-span", "Use `the G1\nG4a` literal.\n", "ambiguous-goal-reference", 2],
    ["quotation", "He wrote “the G1\nG4a outcome” yesterday.\n", "ambiguous-goal-reference", 2],
    ["straight-quotation-first-line", "He wrote 'G4a is the export\noutcome' yesterday.\n", "ambiguous-goal-reference", 1],
    ["straight-quotation-continuation", "He wrote 'the old goal\nG4a' yesterday.\n", "ambiguous-goal-reference", 2],
  ] as const) {
    const dir = await historicalRepairFolder(`repair-multiline-${label}`);
    writeFileSync(join(dir, "CONTEXT.md"), context);
    const diagnosed = (diagnostics: readonly { code: string; file: string; line: number; detail: string }[]) =>
      diagnostics.some((item) => item.code === code && item.file === "CONTEXT.md" && item.line === line && item.detail === "G4a");
    const ordinary = (await report(dir)).structure.diagnostics;
    assert.ok(diagnosed(ordinary), `${label}: ${JSON.stringify(ordinary)}`);
    const files = ["goals.md", "plan.md", "CONTEXT.md", "result.md"];
    const before = files.map((name) => readFileSync(join(dir, name)));
    const attempted = await run(["--repair", dir]);
    assert.strictEqual(attempted.status, 1, `${label}: ${attempted.stderr}${attempted.stdout}`);
    const repaired = JSON.parse(attempted.stdout);
    assert.deepStrictEqual(repaired.applied, [], label);
    assert.ok(diagnosed(repaired.unresolved), `${label}: ${JSON.stringify(repaired.unresolved)}`);
    for (const [index, name] of files.entries()) assert.ok(readFileSync(join(dir, name)).equals(before[index]), `${label}: ${name}`);
  }
});

test("a shorter backtick run inside multi-line code blocks repair until the matching run closes", async () => {
  const dir = await historicalRepairFolder("repair-multiline-mixed-backticks");
  const context = "Use ``historical code\n` G4a remains code\n`` closes it; G1 stays local.\n";
  writeFileSync(join(dir, "CONTEXT.md"), context);
  assert.deepStrictEqual(
    scanGoalReferences("CONTEXT.md", context).map(({ id, linkedScope }) => [id, linkedScope]),
    [["G4a", "ambiguous"], ["G1", null]],
  );
  const files = ["goals.md", "plan.md", "CONTEXT.md", "result.md"];
  const before = files.map((name) => readFileSync(join(dir, name)));
  const attempted = await run(["--repair", dir]);
  assert.strictEqual(attempted.status, 1, attempted.stderr + attempted.stdout);
  const repaired = JSON.parse(attempted.stdout);
  assert.deepStrictEqual(repaired.applied, []);
  assert.ok(repaired.unresolved.some((item: { code: string; file: string; line: number; detail: string }) =>
    item.code === "ambiguous-goal-reference" && item.file === "CONTEXT.md" && item.line === 2 && item.detail === "G4a"));
  for (const [index, name] of files.entries()) assert.ok(readFileSync(join(dir, name)).equals(before[index]), name);
});

test("a goal after a wrapped link label, code span, or quotation closes is a plain reference", async () => {
  for (const [label, opening, closing] of [
    ["link", "See the [export", "spec](https://example.test/spec) for G1.\n"],
    ["quotation", "He wrote “the export", "spec” for G1.\n"],
    ["straight-quotation", "He wrote 'the export", "spec' for G1.\n"],
    ["code-span", "Run `npm", "test` before G1.\n"],
  ] as const) {
    const dir = folder(`wrapped-closed-${label}`, {
      goals: "## Goals\n- G1 — first\n",
      plan: "## Scope\n- delivered: G1\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G1\n",
    });
    writeFileSync(join(dir, "CONTEXT.md"), `${opening}\n${closing}`);
    assert.deepStrictEqual((await report(dir)).structure, { reliable: true, diagnostics: [] }, label);
    const repaired = await run(["--repair", dir]);
    assert.strictEqual(repaired.status, 0, `${label}: ${repaired.stderr}${repaired.stdout}`);
    assert.deepStrictEqual(JSON.parse(repaired.stdout).unresolved, [], label);
    const scanned = scanGoalReferences("CONTEXT.md", `${opening}\nG2 ${closing}`).map((item) => [item.id, item.linkedScope]);
    assert.deepStrictEqual(scanned, [["G2", "ambiguous"], ["G1", null]], label);
  }
  const unclosed = scanGoalReferences("CONTEXT.md", "See the [export\nspec `npm](https://example.test/spec) for G1.\n");
  assert.deepStrictEqual(unclosed.map((item) => [item.id, item.linkedScope]), [["G1", "ambiguous"]]);
});

test("comment markers inside multiline code or quotations do not hide live references during repair", async () => {
  for (const [label, open, close] of [
    ["code", "`", "`"],
    ["double-code", "``", "``"],
    ["curly-quote", "“", "”"],
    ["single-quote", "'", "'"],
    ["double-quote", '"', '"'],
  ] as const) {
    for (const [index, [marker, after]] of [["example <!--\n", ""], ["example\n<!--\n", ""], ["example\n<!--\n", "\n<!-- unrelated -->\n"]].entries()) {
      const dir = await historicalRepairFolder(`repair-span-comment-${label}-${index}`);
      const context = `Use ${open}${marker}${close} closes the example; G4a is live.\n${after}`;
      writeFileSync(join(dir, "CONTEXT.md"), context);
      assert.deepStrictEqual(
        scanGoalReferences("CONTEXT.md", context).map(({ id, linkedScope }) => [id, linkedScope]),
        [["G4a", null]],
        `${label}: ${context}`,
      );
      const result = await run(["--repair", dir]);
      assert.strictEqual(result.status, 0, `${label}: ${result.stderr}${result.stdout}`);
      const repaired = JSON.parse(result.stdout);
      assert.deepStrictEqual(repaired.mappings, [{ from: "G4a", to: "G10" }], label);
      assert.deepStrictEqual(repaired.unresolved, [], label);
      assert.strictEqual(repaired.state.structure.reliable, true, label);
      assert.strictEqual(readFileSync(join(dir, "CONTEXT.md"), "utf8"), context.replace("G4a", "G10"), label);
    }
  }
});

test("reference definitions inside multiline examples do not classify live shortcut goal labels", async () => {
  for (const [label, open, close] of [
    ["code", "`", "`"],
    ["double-code", "``", "``"],
    ["curly-quote", "“", "”"],
    ["single-quote", "'", "'"],
    ["double-quote", '"', '"'],
  ] as const) {
    const dir = folder(`example-reference-definition-${label}`, {
      goals: "## Goals\n- G1 — first\n",
      plan: "## Scope\n- delivered: G1\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G1\n",
    });
    const context = `Use ${open}example\n[g1]: ../outside/goals.md\n${close} closes the example.\n\nThe local goal [G1] is pending.\n`;
    writeFileSync(join(dir, "CONTEXT.md"), context);
    assert.deepStrictEqual((await report(dir)).structure, { reliable: true, diagnostics: [] }, label);
    const result = await run(["--repair", dir]);
    assert.strictEqual(result.status, 0, `${label}: ${result.stderr}${result.stdout}`);
    const repaired = JSON.parse(result.stdout);
    assert.deepStrictEqual(repaired.applied, [], label);
    assert.deepStrictEqual(repaired.unresolved, [], label);
    assert.strictEqual(readFileSync(join(dir, "CONTEXT.md"), "utf8"), context, label);
    const withDefinition = `${context}\n[g1]: ../actual/goals.md\n`;
    assert.deepStrictEqual(
      scanGoalReferences("CONTEXT.md", withDefinition).map(({ id, linkedScope }) => [id, linkedScope]),
      [["G1", "outside"]],
      label,
    );
  }
});

test("an escaped bracket inside a foreign link label never exposes its goal to a local remap", async () => {
  for (const [label, context, code, line] of [
    ["before", "See [upstream \\] G4a](../other/goals.md).\n", "outside-goal-reference", 1],
    ["after", "See [G4a \\] upstream](../other/goals.md).\n", "outside-goal-reference", 1],
    ["wrapped", "See [upstream \\]\nG4a](../other/goals.md).\n", "ambiguous-goal-reference", 2],
  ] as const) {
    const dir = await historicalRepairFolder(`repair-escaped-bracket-${label}`);
    writeFileSync(join(dir, "CONTEXT.md"), context);
    const diagnosed = (diagnostics: readonly { code: string; file: string; line: number; detail: string }[]) =>
      diagnostics.some((item) => item.code === code && item.file === "CONTEXT.md" && item.line === line && item.detail === "G4a");
    const ordinary = (await report(dir)).structure.diagnostics;
    assert.ok(diagnosed(ordinary), `${label}: ${JSON.stringify(ordinary)}`);
    const files = ["goals.md", "plan.md", "CONTEXT.md", "result.md"];
    const before = files.map((name) => readFileSync(join(dir, name)));
    const attempted = await run(["--repair", dir]);
    assert.strictEqual(attempted.status, 1, `${label}: ${attempted.stderr}${attempted.stdout}`);
    const repaired = JSON.parse(attempted.stdout);
    assert.deepStrictEqual(repaired.mappings, [], label);
    assert.deepStrictEqual(repaired.applied, [], label);
    assert.ok(diagnosed(repaired.unresolved), `${label}: ${JSON.stringify(repaired.unresolved)}`);
    for (const [index, name] of files.entries()) assert.ok(readFileSync(join(dir, name)).equals(before[index]), `${label}: ${name}`);
  }
});

test("a reference definition line still opens and closes an HTML comment for scanning and repair", async () => {
  for (const [label, context, line, repairedContext] of [
    ["closing", "<!--\n[x]: ./goals.md -->\nG4a is live.\n", 3, "<!--\n[x]: ./goals.md -->\nG10 is live.\n"],
    ["opening", "[x]: ./goals.md <!--\nG4a hidden\n-->\nG4a live\n", 4, "[x]: ./goals.md <!--\nG4a hidden\n-->\nG10 live\n"],
  ] as const) {
    const dir = await historicalRepairFolder(`repair-definition-comment-${label}`);
    writeFileSync(join(dir, "CONTEXT.md"), context);
    const mentions = (await report(dir)).structure.diagnostics.filter((item) => item.file === "CONTEXT.md" && item.detail === "G4a");
    assert.deepStrictEqual(mentions.map((item) => [item.code, item.line]), [["malformed-goal-reference", line]], label);
    const result = await run(["--repair", dir]);
    assert.strictEqual(result.status, 0, `${label}: ${result.stderr}${result.stdout}`);
    const repaired = JSON.parse(result.stdout);
    assert.deepStrictEqual(repaired.mappings, [{ from: "G4a", to: "G10" }], label);
    assert.deepStrictEqual(repaired.unresolved, [], label);
    assert.strictEqual(repaired.state.structure.reliable, true, label);
    assert.match(readFileSync(join(dir, "goals.md"), "utf8"), /^- G10 — new outcome$/m, label);
    assert.strictEqual(readFileSync(join(dir, "CONTEXT.md"), "utf8"), repairedContext, label);
  }
});

test("an HTML comment crossing a blockquote marker neither hides later prose nor leaks out of the quote", async () => {
  for (const [label, context, line, repairedContext] of [
    ["closed on a quote line", "<!-- note\n> quoted -->\nIntro line.\n\nG4a is the export outcome.\n", 5, "<!-- note\n> quoted -->\nIntro line.\n\nG10 is the export outcome.\n"],
    ["opened on a quote line", "> quoted <!-- note\nG4a stays quoted.\n\nG4a is the export outcome.\n", 4, "> quoted <!-- note\nG4a stays quoted.\n\nG10 is the export outcome.\n"],
  ] as const) {
    const dir = await historicalRepairFolder(`repair-quoted-comment-${label.replace(/ /g, "-")}`);
    writeFileSync(join(dir, "CONTEXT.md"), context);
    const mentions = (await report(dir)).structure.diagnostics.filter((item) => item.file === "CONTEXT.md" && item.detail === "G4a");
    assert.deepStrictEqual(mentions.map((item) => [item.code, item.line]), [["malformed-goal-reference", line]], label);
    const result = await run(["--repair", dir]);
    assert.strictEqual(result.status, 0, `${label}: ${result.stderr}${result.stdout}`);
    const repaired = JSON.parse(result.stdout);
    assert.deepStrictEqual(repaired.mappings, [{ from: "G4a", to: "G10" }], label);
    assert.deepStrictEqual(repaired.unresolved, [], label);
    assert.strictEqual(repaired.state.structure.reliable, true, label);
    assert.strictEqual(readFileSync(join(dir, "CONTEXT.md"), "utf8"), repairedContext, label);
  }
});

test("a goal label linked into a nested task folder is outside the task", async () => {
  const dir = await historicalRepairFolder("repair-nested-link");
  mkdirSync(join(dir, "child-task"));
  writeFileSync(join(dir, "child-task", "goals.md"), "## Goals\n- G4a — child outcome\n");
  writeFileSync(join(dir, "CONTEXT.md"), "The child delivers [G4a](./child-task/goals.md).\n");
  const files = ["goals.md", "CONTEXT.md", "child-task/goals.md"];
  const before = files.map((name) => readFileSync(join(dir, name)));
  assert.ok((await report(dir)).structure.diagnostics.some((item) => item.code === "outside-goal-reference" && item.file === "CONTEXT.md" && item.detail === "G4a"));
  const attempted = await run(["--repair", dir]);
  assert.strictEqual(attempted.status, 1, attempted.stderr + attempted.stdout);
  assert.deepStrictEqual(JSON.parse(attempted.stdout).applied, []);
  for (const [index, name] of files.entries()) assert.ok(readFileSync(join(dir, name)).equals(before[index]), name);
});

test("fresh IDs require historical non-reuse proof", async () => {
  const dir = folder("repair-unproved", { goals: "## Goals\n- G1 — first\n- G4a — new\n", plan: "## Scope\n- delivered: G1, G4a\n" });
  const original = readFileSync(join(dir, "goals.md"));
  const result = await run(["--repair", dir]);
  assert.strictEqual(result.status, 1, result.stderr + result.stdout);
  assert.deepStrictEqual(JSON.parse(result.stdout).applied, []);
  assert.ok(readFileSync(join(dir, "goals.md")).equals(original));
});

test("fresh IDs refuse a shallow clone, whose history cannot show a goal removed before its boundary", async () => {
  const upstream = await checkout("repair-shallow-upstream");
  writeFileSync(join(upstream, "goals.md"), "## Goals\n- G1 — first\n- G2 — removed later\n");
  await git(upstream, ["add", "goals.md"]);
  await git(upstream, ["commit", "-qm", "record goals"]);
  writeFileSync(join(upstream, "goals.md"), "## Goals\n- G1 — first\n");
  await git(upstream, ["commit", "-qam", "remove G2"]);
  const clone = join(TEST_ROOT, "repair-shallow-clone");
  rmSync(clone, { recursive: true, force: true });
  await git(TEST_ROOT, [
    "clone", "-q", "--depth", "1",
    "--config", "user.email=test@example.invalid", "--config", "user.name=agents-kit test", "--config", "commit.gpgsign=false",
    pathToFileURL(upstream).href, clone,
  ]);
  assert.strictEqual((await git(clone, ["rev-parse", "--is-shallow-repository"])).trim(), "true");
  const files = ["goals.md", "plan.md"];
  for (const dir of [upstream, clone]) {
    writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n- G4a — new outcome\n");
    writeFileSync(join(dir, "plan.md"), "## Scope\n- delivered: G1, G4a\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G4a\n");
  }
  const before = files.map((name) => readFileSync(join(clone, name)));
  const refused = await run(["--repair", clone]);
  assert.strictEqual(refused.status, 1, refused.stderr + refused.stdout);
  const output = JSON.parse(refused.stdout);
  assert.deepStrictEqual(output.mappings, []);
  assert.deepStrictEqual(output.applied, []);
  for (const [index, name] of files.entries()) assert.ok(readFileSync(join(clone, name)).equals(before[index]), name);
  const full = await run(["--repair", upstream]);
  assert.strictEqual(full.status, 0, full.stderr + full.stdout);
  assert.deepStrictEqual(JSON.parse(full.stdout).mappings, [{ from: "G4a", to: "G3" }]);
});

test("ambiguous duplicate definitions are reported without writes", async () => {
  const dir = folder("repair-duplicate", { goals: "## Goals\n- G1 — first\n- G1 — conflicting\n", plan: "## Scope\n- delivered: G1\n" });
  const original = readFileSync(join(dir, "goals.md"));
  const result = await run(["--repair", dir]);
  assert.strictEqual(result.status, 1, result.stderr + result.stdout);
  assert.deepStrictEqual(JSON.parse(result.stdout).applied, []);
  assert.ok(JSON.parse(result.stdout).unresolved.some((item: { code: string }) => item.code === "duplicate-goal-id"));
  assert.ok(readFileSync(join(dir, "goals.md")).equals(original));
});

test("partial replacement remains visible on a fresh read without repair state", async () => {
  const dir = await historicalRepairFolder("repair-partial-load");
  writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n- G10 — new outcome\n");
  writeFileSync(join(dir, "plan.md"), "## Scope\n- delivered: G1, G10\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G10\n");
  const ordinary = await report(dir);
  assert.strictEqual(ordinary.structure.reliable, false);
  assert.ok(ordinary.structure.diagnostics.some((item) => item.file === "CONTEXT.md" && item.detail === "G4a"));
  const attempted = await run(["--repair", dir]);
  assert.strictEqual(attempted.status, 1, attempted.stderr + attempted.stdout);
  assert.deepStrictEqual(JSON.parse(attempted.stdout).applied, []);
  assert.strictEqual((await report(dir)).structure.reliable, false);
});

test("every intermediate replacement boundary remains detectable after restart", async () => {
  const repairedDir = await historicalRepairFolder("repair-boundary-final");
  const completed = await run(["--repair", repairedDir]);
  assert.strictEqual(completed.status, 0, completed.stderr + completed.stdout);
  const files = JSON.parse(completed.stdout).applied.map((item: { file: string }) => item.file) as string[];
  for (let replaced = 1; replaced < files.length; replaced++) {
    const dir = await historicalRepairFolder(`repair-boundary-${replaced}`);
    for (const file of files.slice(0, replaced)) writeFileSync(join(dir, file), readFileSync(join(repairedDir, file)));
    const state = await report(dir);
    assert.strictEqual(state.structure.reliable, false, `boundary ${replaced}`);
    assert.ok(state.structure.diagnostics.some((issue) => issue.code === "malformed-goal-reference"), `boundary ${replaced}`);
    const readOnly = await run([dir]);
    assert.strictEqual(readOnly.status, 0);
    assert.strictEqual(JSON.parse(readOnly.stdout).structure.reliable, false);
    const attempted = await run(["--repair", dir]);
    assert.strictEqual(attempted.status, 1, attempted.stderr + attempted.stdout);
    assert.deepStrictEqual(JSON.parse(attempted.stdout).applied, []);
  }
});

test("a symlinked Markdown file blocks every repair edit and reports an incomplete scan", async () => {
  const dir = folder("repair-symlink", { goals: "## Goals\n- G1: — first\n", plan: "## Scope\n- delivered: G1\n" });
  const outside = join(TEST_ROOT, "external-goal-note.md");
  writeFileSync(outside, "G2 outside\n");
  symlinkSync(outside, join(dir, "notes.md"));
  const original = readFileSync(join(dir, "goals.md"));
  const audit = await report(dir);
  assert.strictEqual(audit.structure.reliable, false);
  assert.ok(audit.structure.diagnostics.some((issue) => issue.code === "incomplete-reference-scan" && issue.file === "notes.md"));
  const repaired = await run(["--repair", dir]);
  assert.strictEqual(repaired.status, 1, repaired.stderr + repaired.stdout);
  const output = JSON.parse(repaired.stdout);
  assert.deepStrictEqual(output.applied, []);
  assert.deepStrictEqual(output.mappings, []);
  assert.strictEqual(output.error, null);
  assert.ok(output.unresolved.some((issue: { code: string; file: string }) => issue.code === "incomplete-reference-scan" && issue.file === "notes.md"));
  assert.strictEqual(output.state.structure.reliable, false);
  assert.ok(readFileSync(join(dir, "goals.md")).equals(original));
  assert.strictEqual(readFileSync(outside, "utf8"), "G2 outside\n");
});

test("non-Markdown symlinks and nested task folders stay outside the task's scan", async () => {
  const dir = await historicalRepairFolder("repair-walk-outside");
  symlinkSync(join(TEST_ROOT, "missing-image.png"), join(dir, "mock.png"));
  const child = join(dir, "child-task");
  mkdirSync(child);
  writeFileSync(join(child, "goals.md"), "## Goals\n- G1 — child\n- G4a — child outcome\n");
  writeFileSync(join(child, "plan.md"), "## Scope\n- delivered: G1, G4a\n");
  const childBefore = ["goals.md", "plan.md"].map((name) => readFileSync(join(child, name)));
  const diagnostics = (await report(dir)).structure.diagnostics;
  assert.ok(!diagnostics.some((issue) => issue.code === "incomplete-reference-scan"), JSON.stringify(diagnostics));
  assert.ok(!diagnostics.some((issue) => issue.file.startsWith("child-task/")), JSON.stringify(diagnostics));
  const repaired = await run(["--repair", dir]);
  assert.strictEqual(repaired.status, 0, repaired.stderr + repaired.stdout);
  const output = JSON.parse(repaired.stdout);
  assert.deepStrictEqual(output.mappings, [{ from: "G4a", to: "G10" }]);
  assert.ok(!output.applied.some((item: { file: string }) => item.file.startsWith("child-task/")));
  for (const [index, name] of ["goals.md", "plan.md"].entries()) assert.ok(readFileSync(join(child, name)).equals(childBefore[index]), name);
});

test("dot directories and node_modules stay outside the task's scan", async () => {
  const dir = await historicalRepairFolder("repair-walk-pruned");
  const pruned = ["node_modules/pkg/notes.md", ".cache/notes.md"];
  for (const file of pruned) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), "Deliver G4a.\n");
  }
  const diagnostics = (await report(dir)).structure.diagnostics;
  assert.ok(!diagnostics.some((issue) => pruned.includes(issue.file)), JSON.stringify(diagnostics));
  const repaired = await run(["--repair", dir]);
  assert.strictEqual(repaired.status, 0, repaired.stderr + repaired.stdout);
  const output = JSON.parse(repaired.stdout);
  assert.deepStrictEqual(output.mappings, [{ from: "G4a", to: "G10" }]);
  assert.ok(!output.applied.some((item: { file: string }) => pruned.includes(item.file)));
  for (const file of pruned) assert.strictEqual(readFileSync(join(dir, file), "utf8"), "Deliver G4a.\n", file);
});

test("unreadable and non-UTF-8 task Markdown are scan gaps that block every repair edit", { skip: process.getuid?.() === 0 && "root reads paths whose bits deny it" }, async () => {
  const dir = await historicalRepairFolder("repair-walk-gaps");
  writeFileSync(join(dir, "latin1.md"), Buffer.from([0x47, 0x34, 0x61, 0x20, 0xe9, 0x0a]));
  mkdirSync(join(dir, "locked"));
  writeFileSync(join(dir, "locked", "notes.md"), "G4a\n");
  chmodSync(join(dir, "locked"), 0o000);
  chmodSync(join(dir, "result.md"), 0o000);
  const goals = readFileSync(join(dir, "goals.md"));
  try {
    const gaps = (diagnostics: readonly { code: string; file: string }[]) =>
      diagnostics.filter((issue) => issue.code === "incomplete-reference-scan").map((issue) => issue.file).sort();
    const audit = await report(dir);
    assert.strictEqual(audit.structure.reliable, false);
    assert.deepStrictEqual(gaps(audit.structure.diagnostics), ["latin1.md", "locked", "result.md"]);
    const repaired = await run(["--repair", dir]);
    assert.strictEqual(repaired.status, 1, repaired.stderr + repaired.stdout);
    const output = JSON.parse(repaired.stdout);
    assert.deepStrictEqual(output.applied, []);
    assert.deepStrictEqual(gaps(output.unresolved), ["latin1.md", "locked", "result.md"]);
    assert.ok(readFileSync(join(dir, "goals.md")).equals(goals));
  } finally {
    chmodSync(join(dir, "locked"), 0o755);
    chmodSync(join(dir, "result.md"), 0o644);
  }
});

test("read-only and repair loads report coverage through symlinks and non-UTF-8 goals, marking the scan incomplete", async () => {
  const goals = "## Goals\n- G1 — first\n";
  const plan = "## Scope\n- delivered: G1\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G1\n";
  const real = folder("read-only-real", { goals, plan });
  const linked = join(TEST_ROOT, "read-only-linked");
  rmSync(linked, { force: true });
  symlinkSync(real, linked);
  const linkedGoals = folder("read-only-linked-goals", { plan });
  writeFileSync(join(TEST_ROOT, "read-only-goals.md"), goals);
  symlinkSync(join(TEST_ROOT, "read-only-goals.md"), join(linkedGoals, "goals.md"));
  const latin = folder("read-only-latin-goals", { plan });
  writeFileSync(join(latin, "goals.md"), Buffer.concat([Buffer.from(goals), Buffer.from([0xff, 0x0a])]));

  for (const [dir, gap] of [[linked, "."], [linkedGoals, "goals.md"], [latin, "goals.md"]] as const) {
    const state = await report(dir);
    assert.deepStrictEqual(state.goalCoverage.goals, [{ id: "G1", steps: ["1"] }], dir);
    assert.strictEqual(state.structure.reliable, false, dir);
    assert.ok(state.structure.diagnostics.some((item) => item.code === "incomplete-reference-scan" && item.file === gap), `${dir}: ${JSON.stringify(state.structure.diagnostics)}`);
  }
  const repaired = await run(["--repair", linked]);
  assert.strictEqual(repaired.status, 2, repaired.stderr + repaired.stdout);

  for (const dir of [linkedGoals, latin]) {
    const child = await run(["--repair", dir]);
    assert.strictEqual(child.status, 1, child.stderr + child.stdout);
    const output = JSON.parse(child.stdout);
    assert.deepStrictEqual(output.applied, [], dir);
    assert.notStrictEqual(output.state, null, dir);
    assert.deepStrictEqual(output.state.goalCoverage.goals, [{ id: "G1", steps: ["1"] }], dir);
    assert.strictEqual(output.state.goalsFile, "goals.md", dir);
    assert.strictEqual(output.state.structure.reliable, false, dir);
    assert.ok(output.unresolved.some((item: { code: string; file: string }) => item.code === "incomplete-reference-scan" && item.file === "goals.md"), `${dir}: ${JSON.stringify(output.unresolved)}`);
    assert.ok(!output.unresolved.some((item: { code: string }) => item.code === "missing-goals-file"), `${dir}: ${JSON.stringify(output.unresolved)}`);
  }
});

test("repair loads read a non-UTF-8 plan or result directly for state, marking the scan incomplete", async () => {
  const goals = "## Goals\n- G1 — first\n";
  const latinResult = folder("repair-latin-result", {
    goals,
    plan: "## Scope\n- delivered: G1\n## Steps\n### Step 1 — Work\n- [x] **What:** work ([result](./result.md#step-1--work))\n- **Goal:** G1\n",
  });
  writeFileSync(join(latinResult, "result.md"), Buffer.concat([Buffer.from("## Step 1 — Work\nDone.\n"), Buffer.from([0xe9])]));
  const latinPlan = folder("repair-latin-plan", { goals });
  writeFileSync(join(latinPlan, "plan.md"), Buffer.concat([
    Buffer.from("## Scope\n- delivered: G1\n## Steps\n### Step 1 — Work\n- [ ] **What:** work "),
    Buffer.from([0xe9]),
    Buffer.from("\n- **Goal:** G1\n"),
  ]));

  const repairState = async (dir: string, gap: string): Promise<TaskState> => {
    const child = await run(["--repair", dir]);
    assert.strictEqual(child.status, 1, child.stderr + child.stdout);
    const output = JSON.parse(child.stdout);
    assert.deepStrictEqual(output.applied, [], dir);
    assert.strictEqual(output.error, null, dir);
    assert.notStrictEqual(output.state, null, dir);
    assert.deepStrictEqual(output.state.goalCoverage.goals, [{ id: "G1", steps: ["1"] }], dir);
    assert.ok(output.unresolved.some((item: { code: string; file: string }) => item.code === "incomplete-reference-scan" && item.file === gap), `${dir}: ${JSON.stringify(output.unresolved)}`);
    assert.ok(!output.unresolved.some((item: { code: string }) => item.code === "missing-result-anchor"), `${dir}: ${JSON.stringify(output.unresolved)}`);
    return output.state;
  };
  const resultState = await repairState(latinResult, "result.md");
  assert.notStrictEqual(resultState.result, null);
  assert.strictEqual(resultState.steps[0].anchorResolves, true);
  assert.strictEqual((await repairState(latinPlan, "plan.md")).steps.length, 1);
});

test("the read-only CLI leaves artifact bytes unchanged", async () => {
  const dir = folder("repair-audit", {
    goals: "## Goals\n- G1: — first\n",
    plan: "**Status:** to-do\n## Scope\n- delivered: G1\n",
    result: "## Current state\nG1 is pending.\n",
  });
  const before = ["goals.md", "plan.md", "result.md"].map((file) => readFileSync(join(dir, file)));
  assert.strictEqual((await run([dir])).status, 0);
  for (const [index, file] of ["goals.md", "plan.md", "result.md"].entries()) {
    assert.ok(readFileSync(join(dir, file)).equals(before[index]));
  }
});

test("changed inputs and failed rollback never report a successful repair", async () => {
  const changed = await historicalRepairFolder("repair-changed-input");
  const changedResult = repairTask(changed, { beforeReplace: () => writeFileSync(join(changed, "notes.md"), "concurrent change\n") });
  assert.strictEqual(changedResult.failed, true);
  assert.deepStrictEqual(changedResult.report.applied, []);
  assert.strictEqual(changedResult.report.recovery, "none");
  assert.match(readFileSync(join(changed, "goals.md"), "utf8"), /G4a/);

  const restored = await historicalRepairFolder("repair-restored");
  const originalGoals = readFileSync(join(restored, "goals.md"));
  const restoredResult = repairTask(restored, {
    beforeReplace: (_file, index) => { if (index === 1) throw new Error("injected replacement failure"); },
  });
  assert.strictEqual(restoredResult.failed, true);
  assert.strictEqual(restoredResult.report.recovery, "restored");
  assert.ok(readFileSync(join(restored, "goals.md")).equals(originalGoals));

  const partial = await historicalRepairFolder("repair-rollback-failure");
  const partialResult = repairTask(partial, {
    beforeReplace: (_file, index) => { if (index === 1) throw new Error("injected replacement failure"); },
    beforeRollback: () => { throw new Error("injected rollback failure"); },
  });
  assert.strictEqual(partialResult.failed, true);
  assert.deepStrictEqual(partialResult.report.applied, []);
  assert.strictEqual(partialResult.report.recovery, "partial");
  assert.strictEqual((await report(partial)).structure.reliable, false);
});

test("a new Markdown reference during repair prevents a successful mapping", async () => {
  const dir = await historicalRepairFolder("repair-added-reference");
  const original = readFileSync(join(dir, "goals.md"));
  const result = repairTask(dir, {
    beforeReplace: (_file, index) => {
      if (index === 1) writeFileSync(join(dir, "late.md"), "The old goal is G4a.\n");
    },
  });
  assert.strictEqual(result.failed, true);
  assert.deepStrictEqual(result.report.applied, []);
  assert.deepStrictEqual(result.report.mappings, []);
  assert.ok(readFileSync(join(dir, "goals.md")).equals(original), JSON.stringify(result.report));
  assert.strictEqual((await report(dir)).structure.reliable, false);
});

test("the final disk read rejects a Markdown reference added after the last replacement", async () => {
  const dir = await historicalRepairFolder("repair-late-final-reference");
  const original = readFileSync(join(dir, "goals.md"));
  const result = repairTask(dir, {
    afterReplace: (_file, index) => {
      if (index === 3) writeFileSync(join(dir, "late.md"), "G4a remained here.\n");
    },
  });
  assert.strictEqual(result.failed, true);
  assert.deepStrictEqual(result.report.applied, []);
  assert.strictEqual(result.report.recovery, "restored");
  assert.ok(readFileSync(join(dir, "goals.md")).equals(original));
  assert.strictEqual((await report(dir)).structure.reliable, false);
});

test("a repair proposal with overlapping edits reports its error as JSON and writes nothing", async () => {
  const dir = await checkout("repair-overlapping-edits");
  writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n");
  await git(dir, ["add", "goals.md"]);
  await git(dir, ["commit", "-qm", "record goals"]);
  writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n## Goals:x\n- G4a — x\n");
  writeFileSync(join(dir, "plan.md"), "## Scope\n- delivered: G1, G4a\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G4a\n");
  const goals = readFileSync(join(dir, "goals.md"));
  const plan = readFileSync(join(dir, "plan.md"));

  const result = await run(["--repair", dir]);

  assert.strictEqual(result.status, 2, result.stderr + result.stdout);
  const repaired = JSON.parse(result.stdout);
  assert.strictEqual(repaired.error, "overlapping repair edits");
  assert.deepStrictEqual(repaired.applied, []);
  assert.strictEqual(repaired.state, null);
  assert.ok(readFileSync(join(dir, "goals.md")).equals(goals));
  assert.ok(readFileSync(join(dir, "plan.md")).equals(plan));
});

test("definitions with the same normalized identity remain unchanged", async () => {
  const dir = await historicalRepairFolder("repair-normalized-duplicate");
  writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n- G4a — new outcome\n- **G4a** — conflicting outcome\n");
  const original = readFileSync(join(dir, "goals.md"));
  const result = await run(["--repair", dir]);
  assert.strictEqual(result.status, 1, result.stderr + result.stdout);
  assert.deepStrictEqual(JSON.parse(result.stdout).applied, []);
  assert.ok(readFileSync(join(dir, "goals.md")).equals(original));

  const decorated = folder("repair-decorated-duplicate", { goals: "## Goals\n- G1 — first\n- **G1** — conflicting first\n" });
  const decoratedResult = await run(["--repair", decorated]);
  assert.strictEqual(decoratedResult.status, 1, decoratedResult.stderr + decoratedResult.stdout);
  assert.deepStrictEqual(JSON.parse(decoratedResult.stdout).applied, []);
  assert.match(readFileSync(join(decorated, "goals.md"), "utf8"), /\*\*G1\*\*/);
});

test("an outside linked goal reference blocks remapping and is visible to read-only loads", async () => {
  const dir = await historicalRepairFolder("repair-outside-link");
  writeFileSync(join(dir, "notes.md"), "See [G4a](../other-task/goals.md).\n");
  const before = ["goals.md", "plan.md", "notes.md"].map((file) => readFileSync(join(dir, file)));
  const ordinary = await report(dir);
  assert.ok(ordinary.structure.diagnostics.some((item) => item.code === "outside-goal-reference"));
  const repaired = await run(["--repair", dir]);
  assert.strictEqual(repaired.status, 1, repaired.stderr + repaired.stdout);
  assert.deepStrictEqual(JSON.parse(repaired.stdout).applied, []);
  for (const [index, file] of ["goals.md", "plan.md", "notes.md"].entries()) {
    assert.ok(readFileSync(join(dir, file)).equals(before[index]));
  }
});

test("an anchored link with an unresolved target blocks the same remap", async () => {
  const dir = await historicalRepairFolder("repair-ambiguous-link");
  writeFileSync(join(dir, "notes.md"), "See [G4a](./goals.md#g4a).\n");
  assert.ok((await report(dir)).structure.diagnostics.some((item) => item.code === "ambiguous-goal-reference"));
  const result = await run(["--repair", dir]);
  assert.strictEqual(result.status, 1, result.stderr + result.stdout);
  assert.deepStrictEqual(JSON.parse(result.stdout).applied, []);
  assert.match(readFileSync(join(dir, "goals.md"), "utf8"), /G4a/);
});

test("a foreign reference-style goal label blocks repair and remains diagnostic on read-only load", async () => {
  const dir = await historicalRepairFolder("repair-reference-style");
  writeFileSync(join(dir, "notes.md"), "See [G4a][consumer].\n\n[consumer]: ../consumer/goals.md\n");
  const original = readFileSync(join(dir, "goals.md"));
  const state = await report(dir);
  assert.ok(state.structure.diagnostics.some((item) => item.code === "outside-goal-reference" && item.file === "notes.md"));
  const attempted = await run(["--repair", dir]);
  assert.strictEqual(attempted.status, 1, attempted.stderr + attempted.stdout);
  assert.deepStrictEqual(JSON.parse(attempted.stdout).applied, []);
  assert.ok(readFileSync(join(dir, "goals.md")).equals(original));
});

test("a defined shortcut label keeps its foreign target and blocks repair; an undefined one is plain text", async () => {
  const dir = await historicalRepairFolder("repair-reference-shortcut");
  const note = "See [G4a].\n\n[G4a]: ../consumer/goals.md\n";
  writeFileSync(join(dir, "notes.md"), note);
  const goals = readFileSync(join(dir, "goals.md"));
  assert.ok((await report(dir)).structure.diagnostics.some((item) => item.code === "outside-goal-reference" && item.file === "notes.md"));
  const attempted = await run(["--repair", dir]);
  assert.strictEqual(attempted.status, 1, attempted.stderr + attempted.stdout);
  assert.deepStrictEqual(JSON.parse(attempted.stdout).applied, []);
  assert.ok(readFileSync(join(dir, "goals.md")).equals(goals));
  assert.strictEqual(readFileSync(join(dir, "notes.md"), "utf8"), note);

  rmSync(join(dir, "notes.md"));
  writeFileSync(join(dir, "result.md"), "See [G4a] and [G1, G4a].\n");
  assert.ok(!(await report(dir)).structure.diagnostics.some((item) => item.code === "ambiguous-goal-reference"));
  const plain = await run(["--repair", dir]);
  assert.strictEqual(plain.status, 0, plain.stderr + plain.stdout);
  assert.strictEqual(readFileSync(join(dir, "result.md"), "utf8"), "See [G10] and [G1, G10].\n");
});

test("an unproved reference-style target remains ambiguous", async () => {
  const dir = await historicalRepairFolder("repair-reference-style-ambiguous");
  writeFileSync(join(dir, "notes.md"), "See [G4a][local].\n\n[local]: ./missing.md\n");
  assert.ok((await report(dir)).structure.diagnostics.some((item) => item.code === "ambiguous-goal-reference" && item.file === "notes.md"));
  const attempted = await run(["--repair", dir]);
  assert.strictEqual(attempted.status, 1, attempted.stderr + attempted.stdout);
  assert.deepStrictEqual(JSON.parse(attempted.stdout).applied, []);
});

test("goals listed under Retired stay valid in task history without Git", async () => {
  const goals = "## Goals\n- G1 — current\n\n## Retired\n- G2 — earlier outcome (retired 2026-01-02: folded into G1)\n";
  const plan = "## Decision log\n- 2026-01-02 — G2 was folded into G1.\n\n## Scope\n- delivered: G1\n## Steps\n### Step 1 — Work\n- [x] **What:** work ([result](./result.md#step-1--work))\n- **Goal:** G1\n";
  const result = "## Current state\nG1 replaced G2.\n\n---\n\n## Step 1 — Work\nChecked G2 before retiring it.\n\n## Acceptance\n- G2 — met in the original delivery.\n";
  const walkRoot = join(TEST_ROOT, "retired-list-root");
  const dir = folder("retired-list-root/retired-list", { goals, plan, result });
  writeFileSync(join(dir, "CONTEXT.md"), "## Decisions\nG2 had an earlier acceptance path.\n");

  const accepted = await report(dir);
  assert.strictEqual(accepted.structure.reliable, true, JSON.stringify(accepted.structure.diagnostics));
  assert.deepStrictEqual(accepted.goalCoverage.goals, [{ id: "G1", steps: ["1"] }]);
  const health = await exec(process.execPath, [HEALTH_CHECK, walkRoot], { env: HELPER_ENV, encoding: "utf8" });
  assert.ifError(health.error);
  assert.strictEqual(health.status, 0, health.stderr);
  assert.deepStrictEqual((JSON.parse(health.stdout).findings as { check: string; path: string }[])
    .filter((item) => item.check === "goal-id" && item.path.endsWith("retired-list")), []);

  writeFileSync(join(dir, "plan.md"), plan.replace("delivered: G1", "delivered: G1, G2").replace("**Goal:** G1", "**Goal:** G1, G2"));
  assert.deepStrictEqual((await report(dir)).structure.diagnostics.filter((item) => item.detail === "G2"), [
    { code: "retired-goal-reference", file: "plan.md", line: 5, detail: "G2" },
    { code: "retired-goal-reference", file: "plan.md", line: 9, detail: "G2" },
  ]);
  const retiredCited = await exec(process.execPath, [HEALTH_CHECK, walkRoot], { env: HELPER_ENV, encoding: "utf8" });
  assert.ifError(retiredCited.error);
  assert.strictEqual(retiredCited.status, 0, retiredCited.stderr);
  assert.deepStrictEqual((JSON.parse(retiredCited.stdout).findings as { check: string; path: string; detail: string }[])
    .filter((item) => item.check === "goal-id" && item.path.endsWith("retired-list")).map((item) => item.detail), [
    "retired-goal-reference G2 in plan.md:5",
    "retired-goal-reference G2 in plan.md:9",
  ]);
  writeFileSync(join(dir, "plan.md"), plan.replace("**Goal:** G1", "**Goal:** G1, `G9`"));
  const codeCited = await exec(process.execPath, [HEALTH_CHECK, walkRoot], { env: HELPER_ENV, encoding: "utf8" });
  assert.ifError(codeCited.error);
  assert.strictEqual(codeCited.status, 0, codeCited.stderr);
  assert.deepStrictEqual((JSON.parse(codeCited.stdout).findings as { check: string; path: string; detail: string }[])
    .filter((item) => item.check === "goal-id" && item.path.endsWith("retired-list")).map((item) => item.detail), [
    "unknown-goal-reference G9 in plan.md:9",
  ]);
  writeFileSync(join(dir, "plan.md"), plan);
  writeFileSync(join(dir, "result.md"), result.replace("met in the original", "met alongside G3 in the original"));
  assert.ok((await report(dir)).structure.diagnostics.some((item) => item.code === "unknown-goal-reference" && item.detail === "G3"));
});

test("a goal listed as both current and retired is a duplicate definition", async () => {
  const state = await report(folder("retired-duplicate", {
    goals: "## Goals\n- G1 — current\n- G2 — current\n\n## Retired\n- G2 — retired\n",
    plan: "## Scope\n- delivered: G1, G2\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n- **Goal:** G1, G2\n",
  }));
  assert.deepStrictEqual(state.structure.diagnostics, [{ code: "duplicate-goal-id", file: "goals.md", line: 6, detail: "G2" }]);
});

test("fresh IDs skip IDs listed as retired", async () => {
  const dir = await historicalRepairFolder("repair-retired-list");
  writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n- G4a — new outcome\n\n## Retired\n- G12 — earlier outcome\n");
  const result = await run(["--repair", dir]);
  assert.strictEqual(result.status, 0, result.stderr + result.stdout);
  assert.deepStrictEqual(JSON.parse(result.stdout).mappings, [{ from: "G4a", to: "G13" }]);
  assert.match(readFileSync(join(dir, "goals.md"), "utf8"), /^- G13 — new outcome\n\n## Retired\n- G12 — earlier outcome\n$/m);
});

test("rollback refuses a changed task-directory identity and names unrecovered files", async () => {
  const dir = await historicalRepairFolder("repair-rollback-symlink", true);
  const moved = `${dir}-moved`;
  const result = repairTask(dir, {
    beforeReplace: (_file, index) => { if (index === 1) throw new Error("injected replacement failure"); },
    beforeRollback: () => {
      renameSync(dir, moved);
      symlinkSync(moved, dir, "dir");
    },
  });
  assert.strictEqual(result.failed, true);
  assert.strictEqual(result.report.recovery, "partial");
  assert.deepStrictEqual(result.report.unrecovered, ["goals.md"]);
  assert.match(readFileSync(join(moved, "goals.md"), "utf8"), /G10/);
});

test("rollback preserves permissions changed after replacement and reports partial recovery", async () => {
  const dir = await historicalRepairFolder("repair-rollback-changed-mode");
  const goals = join(dir, "goals.md");
  chmodSync(goals, 0o644);
  const result = repairTask(dir, {
    afterReplace: (file) => { if (file === "goals.md") chmodSync(goals, 0o600); },
    beforeReplace: (_file, index) => { if (index === 1) throw new Error("injected replacement failure"); },
  });
  assert.strictEqual(result.failed, true);
  assert.strictEqual(statSync(goals).mode & 0o7777, 0o600);
  assert.match(readFileSync(goals, "utf8"), /G10/);
  assert.strictEqual(result.report.recovery, "partial");
  assert.deepStrictEqual(result.report.unrecovered, ["goals.md"]);
  assert.deepStrictEqual(result.report.recoveryErrors, [{ file: "goals.md", error: "changed repaired file goals.md" }]);
  assert.ok(!readdirSync(dir).some((name) => name.includes(".agents-kit-repair.")));
});

test("the scope partition is total only when no goal is missing from it or in both halves", async () => {
  const total = parse(MIXED_PLAN, null, GOALS).goalCoverage.scopePartition;
  assert.deepStrictEqual(total.missingFromPartition, []);
  assert.deepStrictEqual(total.inBoth, []);

  const missing = parse(MIXED_PLAN.replace("deferred G3 · everything else", "deferred nothing"), null, GOALS);
  assert.deepStrictEqual(missing.goalCoverage.scopePartition.deferred, []);
  assert.deepStrictEqual(missing.goalCoverage.scopePartition.missingFromPartition, ["G3"]);
  assert.strictEqual(missing.structure.reliable, false);

  const both = parse(MIXED_PLAN.replace("deferred G3 · everything else", "deferred G2, G3"), null, GOALS);
  assert.deepStrictEqual(both.goalCoverage.scopePartition.deferred, ["G2", "G3"]);
  assert.deepStrictEqual(both.goalCoverage.scopePartition.inBoth, ["G2"]);
  assert.strictEqual(both.structure.reliable, false);
});

test("the scope partition reads the single-line delivered/deferred spelling", async () => {
  const plan = MIXED_PLAN.replace(
    `- **In scope:** delivered G1, G2 · the fixture tree
- **Out of scope:** deferred G3 · everything else`,
    "- delivered: G1, G2 · deferred: G3",
  );
  assert.deepStrictEqual(parse(plan, null, GOALS).goalCoverage.scopePartition, {
    delivered: ["G1", "G2"],
    deferred: ["G3"],
    missingFromPartition: [],
    inBoth: [],
  });
});

test("revision-inserted step numbers keep their letter suffix", async () => {
  const plan = `# Plan: insertions

**Status:** executing

## Steps

### Step 3 — Original

- [x] **What:** three ([result](./result.md#step-3--original))
- **Goal:** G1

### Step 3a — Inserted after the review

- [ ] **What:** the repair
- **Goal:** G2
- **Depends on:** Step 3

### Step 3b — Inserted beside it

- [ ] **What:** the other repair
- **Goal:** G2
- **Depends on:** Step 3a
`;
  const state = parse(plan, null, GOALS);
  assert.deepStrictEqual(state.steps.map((step) => step.number), ["3", "3a", "3b"]);
  assert.strictEqual(state.nextPendingStep, "3a");
  assert.deepStrictEqual(state.steps[2].dependsOn, ["3a"]);
  assert.deepStrictEqual(state.goalCoverage.goals[1], { id: "G2", steps: ["3a", "3b"] });
});

function dependsOnPlan(lines: readonly string[]): string {
  return `# Plan: sibling citations

**Status:** executing

## Steps
${lines.map((line, index) => `
### Step ${index + 1} — Case ${index + 1}

- [ ] **What:** case
- **Goal:** G1
- **Depends on:** ${line}
`).join("")}`;
}

test("dependsOn excludes group citations and keeps local steps on either side", () => {
  const plan = dependsOnPlan([
    "GQ7: see 01-Design/GROUP_CONTEXT.md",
    "Step 1; GQ7: see 01-Design/GROUP_CONTEXT.md",
    "GQ12: answered, see /Work/Step 9/04 Team/GROUP_CONTEXT.md; 1",
    "Step 1; GQ7: see 01-Design/GROUP_CONTEXT.md; Step 2; GQ8: answered, see Groups 3/GROUP_CONTEXT.md",
  ]);
  assert.deepStrictEqual(parse(plan).steps.map((step) => step.dependsOn), [[], ["1"], ["1"], ["1", "2"]]);
});

test("dependsOn keeps the plan's own steps and drops a cited sibling task and the step after its name", async () => {
  const cases: readonly (readonly [string, readonly string[]])[] = [
    ["02-history-upload-api Step 5", []],
    ["02-history-upload-api", []],
    ["schema-migration Step 3", []],
    ["Schema-Migration Step 3", []],
    ["schema Step 3", []],
    ["1, schema Step 3", ["1"]],
    ["GQ8; 1; GQ7: see 01-schema/03 Team/GROUP_CONTEXT.md; 2; 01-schema Step 4", ["1", "2"]],
    ["after Step 3", ["3"]],
    ["Step 2 and 01-schema Step 3", ["2"]],
    ["01-schema Steps 2-3", ["2", "3"]],
    ["Step 2, 01-schema Steps 3-4", ["2", "3", "4"]],
    ["01-schema Step 3 and 4", []],
    ["01-schema Step 3 (merged 2026-11-13)", []],
    ["`02-history-upload-api` Step 5 (PR #509)", []],
    ["02-history-upload-api (PR #509)", []],
    ["`02-history-upload-api` (merged 2026-11-13)", []],
    ["2, 01-schema (PR #509)", ["2"]],
    ["01-schema Step 2, LAM-5414", []],
    ["01-schema's Step 3", ["3"]],
    ["Step 1; `04-sync-group-sources` Step 2", ["1"]],
    ["3, after 02-history-upload-api lands", ["3"]],
    ["Step 2 and the follow-up Step 3", ["2", "3"]],
    ["Step 1, plus end-to-end Step 2", ["1", "2"]],
    ["Step 2; re-run Step 3 first", ["2", "3"]],
    ["Step 1 and 01-schema-v2 Step 4", ["1", "4"]],
    ["Steps 1-2", ["1", "2"]],
    ["Step 2 and Steps 3-4", ["2", "3", "4"]],
    ["Step 1", ["1"]],
    ["1", ["1"]],
    ["none", []],
    ["none. It merges with Step 9b.", []],
  ];
  const state = taskState({
    taskDir: "/fixture/03-current",
    planText: dependsOnPlan(cases.map(([line]) => line)),
    resultText: null,
    goalsText: null,
    siblingTasks: ["02-history-upload-api", "schema-migration", "01-schema", "04-sync-group-sources", "schema"],
  });
  assert.deepStrictEqual(state.steps.map((step) => step.dependsOn), cases.map(([, expected]) => expected));
});

test("dependsOn treats leading none as empty even with a sibling named none", async () => {
  const state = taskState({
    taskDir: "/fixture/03-current",
    planText: dependsOnPlan(["none; Step 2"]),
    resultText: null,
    goalsText: null,
    siblingTasks: ["none"],
  });
  assert.deepStrictEqual(state.steps[0].dependsOn, []);
});

test("dependsOn keeps step references beside unknown sibling names", async () => {
  const plan = dependsOnPlan(["Step 2 and 01-schema Step 3"]);
  assert.deepStrictEqual(parse(plan).steps.map((step) => step.dependsOn), [["2", "3"]]);
});

test("the CLI reads sibling task folders from the parent and its Archive container", async () => {
  const parent = join(TEST_ROOT, "sibling-citations");
  rmSync(parent, { recursive: true, force: true });
  const dir = join(parent, "03-current");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(parent, "01-schema"));
  mkdirSync(join(parent, "Archive", "02-history-upload-api"), { recursive: true });
  writeFileSync(join(parent, "follow-up"), "");
  writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n");
  writeFileSync(join(dir, "plan.md"), dependsOnPlan([
    "none",
    "Step 1 and 01-schema Step 3",
    "Step 2; `02-history-upload-api` Step 5",
    "Step 1 and the follow-up Step 2",
  ]).replace("## Steps", "## Scope\n- delivered: G1\n\n## Steps"));
  const expected = [[], ["1"], ["2"], ["1", "2"]];
  assert.deepStrictEqual((await report(dir)).steps.map((step) => step.dependsOn), expected);
  const repaired = await run(["--repair", dir]);
  assert.strictEqual(repaired.status, 0, repaired.stderr + repaired.stdout);
  assert.deepStrictEqual((JSON.parse(repaired.stdout).state as TaskState).steps.map((step) => step.dependsOn), expected);
});

test("the CLI drops citations of sibling task folders inside Backlog", async () => {
  const parent = join(TEST_ROOT, "backlog-sibling-citations");
  const dir = join(parent, "03-current");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(parent, "Backlog", "05-parked"), { recursive: true });
  writeFileSync(join(dir, "plan.md"), dependsOnPlan(["05-parked Step 2"]));
  assert.deepStrictEqual((await report(dir)).steps.map((step) => step.dependsOn), [[]]);
});

test("a sibling step stays external after archiving in a registered root named Backlog", async () => {
  const root = join(TEST_ROOT, "registered-sibling-root", "Backlog");
  const dir = join(root, "consumer");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n");
  writeFileSync(join(dir, "plan.md"), dependsOnPlan(["schema Step 3"]).replace("## Steps", "## Scope\n- delivered: G1\n\n## Steps"));
  const schema = join(root, "schema");
  mkdirSync(schema);
  writeFileSync(join(schema, "plan.md"), "**Status:** done\n");
  const home = join(HOME_ROOT, "registered-sibling-root");
  const config = join(home, ".config", "agents-kit");
  mkdirSync(config, { recursive: true });
  writeFileSync(join(config, "config.json"), JSON.stringify({ taskRoots: [{ path: root }] }));
  const env = { ...process.env, HOME: home };

  const before = await run([dir], env);
  assert.strictEqual(before.status, 0, before.stderr);
  assert.deepStrictEqual(JSON.parse(before.stdout).steps[0].dependsOn, []);
  const move = await exec(process.execPath, [join(REPO_DIR, "scripts", "task-move.ts"), schema, "--to", "archive"], { env, encoding: "utf8" });
  assert.ifError(move.error);
  assert.strictEqual(move.status, 0, move.stderr);
  assert.ok(existsSync(join(root, "Archive", "schema", "plan.md")));
  const state = await run([dir], env);
  const repair = await run(["--repair", dir], env);
  assert.strictEqual(state.status, 0, state.stderr);
  assert.strictEqual(repair.status, 0, repair.stderr + repair.stdout);
  assert.deepStrictEqual(JSON.parse(state.stdout).steps[0].dependsOn, []);
  assert.deepStrictEqual(JSON.parse(repair.stdout).state.steps[0].dependsOn, []);
});

test("read-only and repair keep local dependencies across nested store boundaries", async () => {
  const root = join(TEST_ROOT, "nested-sibling-roots", "Backlog");
  const dir = join(root, "consumer");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "goals.md"), "## Goals\n- G1 — first\n");
  writeFileSync(join(dir, "plan.md"), dependsOnPlan(["none", "after Step 1", "before Step 2", "schema Step 3"])
    .replace("## Steps", "## Scope\n- delivered: G1\n\n## Steps"));
  const archive = join(root, "Archive");
  mkdirSync(join(archive, "after"), { recursive: true });
  writeFileSync(join(archive, "after", "plan.md"), "**Status:** done\n");
  const parkedStore = join(root, "Backlog", "before");
  mkdirSync(parkedStore, { recursive: true });
  mkdirSync(join(root, "Backlog", "schema"));
  const archiveAlias = join(TEST_ROOT, "nested-archive-alias");
  symlinkSync(archive, archiveAlias, "dir");
  const home = join(HOME_ROOT, "nested-sibling-roots");
  const config = join(home, ".config", "agents-kit");
  mkdirSync(config, { recursive: true });
  writeFileSync(join(config, "config.json"), JSON.stringify({ taskRoots: [root, archiveAlias, parkedStore].map((path) => ({ path })) }));
  const env = { ...process.env, HOME: home };

  for (const args of [[dir], ["--repair", dir]]) {
    const child = await run(args, env);
    assert.strictEqual(child.status, 0, child.stderr + child.stdout);
    const output = JSON.parse(child.stdout);
    const state: TaskState = output.state ?? output;
    assert.deepStrictEqual(state.steps.map((step) => step.dependsOn), [[], ["1"], ["2"], []]);
  }
});

test("the CLI keeps own step references when a group folder is named like a step number", async () => {
  const parent = join(TEST_ROOT, "step-number-sibling-folders");
  const dir = join(parent, "03-current");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(parent, "1"));
  mkdirSync(join(parent, "3A"));
  writeFileSync(join(dir, "plan.md"), dependsOnPlan(["none", "Step 1", "1, 2", "Step 3a"]));
  assert.deepStrictEqual((await report(dir)).steps.map((step) => step.dependsOn), [[], ["1"], ["1", "2"], ["3a"]]);
});

test("the CLI reads active and parked siblings for a task inside Backlog", async () => {
  const parent = join(TEST_ROOT, "parked-task-sibling-citations");
  const dir = join(parent, "Backlog", "03-current");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(parent, "01-active"));
  mkdirSync(join(parent, "Backlog", "05-parked"));
  writeFileSync(join(dir, "plan.md"), dependsOnPlan([
    "01-active Step 3",
    "05-parked Step 2",
    "03-current Step 1",
  ]));
  assert.deepStrictEqual((await report(dir)).steps.map((step) => step.dependsOn), [[], [], ["1"]]);
});

test("the CLI warns about an unreadable Archive and keeps its sibling step references", { skip: process.getuid?.() === 0 && "root reads paths whose bits deny it" }, async () => {
  const parent = join(TEST_ROOT, "unreadable-archive-sibling-citations");
  const dir = join(parent, "03-current");
  const archive = join(parent, "Archive");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(archive, "02-api"), { recursive: true });
  writeFileSync(join(dir, "plan.md"), dependsOnPlan(["1; 02-api Step 4"]));
  chmodSync(archive, 0o000);
  try {
    const child = await run([dir]);
    assert.strictEqual(child.status, 0, child.stderr + child.stdout);
    assert.match(child.stderr, /\[task-state\] cannot list sibling tasks in .*Archive: EACCES/);
    assert.deepStrictEqual((JSON.parse(child.stdout) as TaskState).steps[0].dependsOn, ["4"]);
  } finally {
    chmodSync(archive, 0o755);
  }
});

test("fenced content is illustration, not structure", async () => {
  const plan = `# Plan: fenced

${FENCE}
**Status:** blocked
${FENCE}

**Status:** executing

## Scope

- **In scope:** delivered G1

## Steps

### Step 1 — Real step

- [ ] **What:** the real one
- **Goal:** G1

${FENCE}markdown
### Step 2 — Illustrative step

- [x] **What:** never counted ([result](./result.md#step-2--illustrative-step))
- **Goal:** G2
${FENCE}
`;
  const state = parse(plan, null, GOALS);
  assert.strictEqual(state.plan.status, "executing");
  assert.deepStrictEqual(state.steps.map((step) => step.number), ["1"]);
  assert.strictEqual(state.nextPendingStep, "1");
  assert.deepStrictEqual(state.goalCoverage.goals, [
    { id: "G1", steps: ["1"] },
    { id: "G2", steps: [] },
    { id: "G3", steps: [] },
  ]);
});

test("an unpaired comment opener leaves later task structure live", async () => {
  const goalsText = "## Goals\n- G1 — work\n- G2 — more\n";
  const resultText = "## Current state\nWorking.\n## Step 1 — Work\nDone.\n";
  const plan = (note: string, closer = ""): string =>
    `**Status:** executing\n## Scope\n- delivered: G1, G2\n## Steps\n### Step 1 — Work\n- [x] **What:** work ([result](./result.md#step-1--work))\n- **Goal:** G1\n${note}\n\n### Step 2 — More\n- [ ] **What:** more\n- **Goal:** G2\n${closer}`;
  for (const [note, closer] of [
    ["The parser stops at a bare <!-- marker."],
    ["- **Note:** keep <!-- literal"],
    ["<!-- line-start with no closer"],
    ["    <!-- indented example"],
    ["- **Verify:** no <!-- markers", "- **Verify:** arrows --> stay\n"],
  ] as const) for (const eol of ["\n", "\r\n"]) {
    const planText = plan(note, closer).replaceAll("\n", eol);
    const state = taskState({ taskDir: "/fixture", planText, resultText, goalsText });
    assert.deepStrictEqual(state.steps.map((step) => step.number), ["1", "2"], note);
    assert.strictEqual(state.nextPendingStep, "2", note);
    assert.strictEqual(state.structure.reliable, true, note);
  }
});

test("an escaped comment opener leaves later task structure live", async () => {
  for (const closer of ["", "-->\n"]) {
    const state = parse(`Literal opener: \\<!--\n**Status:** done\n## Steps\n### Step 1 — Work\n- [x] **What:** work\n${closer}`);
    assert.strictEqual(state.plan.status, "done");
    assert.deepStrictEqual(state.steps.map((step) => step.number), ["1"]);
  }
});

test("an escaped backtick opens no span, so a following comment stays masked", async () => {
  assert.deepStrictEqual(scanGoalReferences("plan.md", "Escaped \\` tick <!-- G9 sits in a comment -->\n"), []);
});

test("an escaped backtick leaves a later goal reference unambiguous", async () => {
  for (const text of ["Escaped \\` tick G9 here\n", "Escaped \\` tick\nG9 here\n"]) {
    assert.deepStrictEqual(scanGoalReferences("plan.md", text).map(({ id, linkedScope }) => [id, linkedScope]), [["G9", null]]);
  }
});

test("text after a line-start comment stays out of structural reading", async () => {
  for (const marker of [FENCE, "~~~"]) for (const eol of ["\n", "\r\n"]) {
    const single = `<!-- note --> ${marker}\n\nG4a is live.\n## Goals\n- G1 — one\n`.replaceAll("\n", eol);
    const closing = `<!-- note\n--> ${marker}\n\nG4a is live.\n## Goals\n- G1 — one\n`.replaceAll("\n", eol);
    for (const text of [single, closing]) {
      assert.deepStrictEqual(scanGoalReferences("goals.md", text).map(({ id }) => id), ["G4a"]);
      assert.deepStrictEqual(parseGoalDefinitions(text).definitions.map(({ id }) => id), ["G1"]);
      assert.ok([...markdownLines(text)].every((line) => line.live));
    }
  }
  assert.strictEqual(carriesStatusHeader("# Task\n\n<!-- note --> **Status:** done\n"), false);
  const state = parse("**Status:** executing\n## Steps\n### Step 1 — Work\n<!-- note --> - [x] **What:** work\n");
  assert.strictEqual(state.steps[0].checked, false);
});

test("a quoted comment opener leaves later goal definitions live", async () => {
  const goals = "## Goals\n- G1 — one\n\n> note <!-- quoted\n\n- G2 — two\n";
  assert.deepStrictEqual(parseGoalDefinitions(goals).definitions.map(({ id }) => id), ["G1", "G2"]);
});

test("a line-start comment after a blockquote ends the quote", async () => {
  for (const marker of [FENCE, "~~~"]) {
    const planText = `> Reminder\n<!-- illustrative G9\n${marker}\n-->\n**Status:** executing\n## Steps\n### Step 1 — Work\n- [ ] **What:** work\n`;
    const state = parse(planText);
    assert.strictEqual(state.plan.status, "executing");
    assert.deepStrictEqual(state.steps.map((step) => step.number), ["1"]);
    assert.deepStrictEqual(scanGoalReferences("plan.md", planText), []);
  }
});

test("a line-start comment that leaves text on its line keeps a blockquote's lazy continuation", async () => {
  for (const [index, opener] of ["<!-- note", "<!-- note --> G4a stays quoted."].entries()) {
    const text = `> Quoted example:\n${opener}\n[a](./missing.md) G4a must remain literal.\n\nG4a resumes after the quote.\n`;
    assert.deepStrictEqual(scanGoalReferences("result.md", text).map(({ line }) => line), [5], opener);
    const dir = await historicalRepairFolder(`repair-lazy-quote-comment-${index}`);
    writeFileSync(join(dir, "result.md"), text);
    const result = await run(["--repair", dir]);
    assert.strictEqual(result.status, 0, result.stderr + result.stdout);
    assert.deepStrictEqual(JSON.parse(result.stdout).mappings, [{ from: "G4a", to: "G10" }], opener);
    assert.strictEqual(readFileSync(join(dir, "result.md"), "utf8"), text.replace("G4a resumes", "G10 resumes"), opener);
  }
});

test("a complete empty comment closes on its own line", async () => {
  assert.strictEqual(parse("<!-->\n**Status:** executing\n").plan.status, "executing");
});

test("an unpaired comment opener leaves the Current state bound intact", async () => {
  const resultText = "## Current state\nStill strips <!-- markers.\n\n---\n\n## Step 1 — Work\nFixed the <!-- parser.\n## Decision log\n- Kept it.\n## Blocked\n**Blocked:** waiting\n";
  assert.strictEqual(parse(MIXED_PLAN, resultText, GOALS).currentState, "## Current state\nStill strips <!-- markers.\n\n---");
});

test("a legacy result status is reported verbatim, and a conformant result carries none", async () => {
  const legacy = parse(
    MIXED_PLAN,
    MIXED_RESULT.replace("# Result: fixture\n", "# Result: fixture\n\n**Status:** shipped onwards\n"),
    GOALS,
  );
  assert.deepStrictEqual(legacy.result, { file: "result.md", legacyStatus: "shipped onwards" });
  assert.strictEqual(legacy.plan.status, "executing", "the plan's own status is untouched by the legacy field");

  const conformant = parse(MIXED_PLAN, MIXED_RESULT, GOALS);
  assert.deepStrictEqual(conformant.result, { file: "result.md", legacyStatus: null });
});

test("a legacy result status masks comments and reads as absent when only a comment remains", async () => {
  const withStatus = (status: string): TaskState =>
    parse(MIXED_PLAN, MIXED_RESULT.replace("# Result: fixture\n", `# Result: fixture\n\n**Status:** ${status}\n`), GOALS);
  assert.strictEqual(withStatus("shipped <!-- reviewed --> onwards").result?.legacyStatus, `shipped${" ".repeat(19)}onwards`);
  assert.strictEqual(withStatus("<!-- shipped -->").result?.legacyStatus, null);
});

test("an unrecognized status reads as unknown, an absent one as null", async () => {
  const unknown = parse(MIXED_PLAN.replace("**Status:** executing", "**Status:** halfway"));
  assert.deepStrictEqual(unknown.plan, { file: "plan.md", status: "unknown", statusRaw: "halfway" });

  const absent = parse(MIXED_PLAN.replace("**Status:** executing\n", ""));
  assert.deepStrictEqual(absent.plan, { file: "plan.md", status: null, statusRaw: null });
});

test("a folder with no plan.md reports nothing and exits 1", async () => {
  const dir = folder("no-plan", { goals: GOALS });
  const child = await run([dir]);
  assert.strictEqual(child.status, 1, `expected exit 1, got ${child.status}`);
  assert.strictEqual(child.stdout, "");
  assert.match(child.stderr, /has no readable plan\.md/);
});

test("a missing directory is the same nothing-to-report exit", async () => {
  const child = await run([join(TEST_ROOT, "nowhere")]);
  assert.strictEqual(child.status, 1, `expected exit 1, got ${child.status}`);
  assert.strictEqual(child.stdout, "");
});

test("a wrong argument count is a usage error", async () => {
  for (const args of [[], [TEST_ROOT, TEST_ROOT]]) {
    const child = await run(args);
    assert.strictEqual(child.status, 2, `expected exit 2 for ${args.length} arguments, got ${child.status}`);
    assert.match(child.stderr, /usage: node scripts\/task-state\.ts <task-dir>/);
  }
});

test("a line-start comment after an unclosed code span or quotation still hides its fence", async () => {
  const cases = ["We ship 'em after review.", "Intro with a stray ` tick.", "he said \"maybe."].flatMap((previous) => [FENCE, "~~~"].map((marker) => [previous, marker]));
  const read = cases.map(([previous, marker]) => {
    const planText = `# Plan\n${previous}\n<!-- example\n${marker}\n-->\n**Status:** done\n## Scope\n- delivered: G1\n## Steps\n### Step 1 — Work\n- [x] **What:** work\n- **Goal:** G1\n`;
    const state = parse(planText, null, "## Goals\n- G1 — work\n");
    return [previous, marker, state.plan.status, state.steps.map((step) => step.number)];
  });
  assert.deepStrictEqual(read, cases.map(([previous, marker]) => [previous, marker, "done", ["1"]]));
});

test("a mid-line comment after an unclosed code span or quotation still hides a retired status", async () => {
  const previous = ["We ship 'em after review.", "Intro with a stray ` tick.", "he said \"maybe."];
  const read = previous.map((line) => parse(`# Plan\n${line}\nSee <!-- retired header\n**Status:** done\n-->\n**Status:** blocked\n## Steps\n`).plan.status);
  assert.deepStrictEqual(read, previous.map(() => "blocked"));
});

test("a quotation left open on a heading line does not hide a comment on the next line", async () => {
  const openers = ["<!--", "See <!--"];
  const read = openers.map((opener) => {
    const planText = `# Plan: retry the "draft\n${opener} example of a finished header\n**Status:** done\n-->\n**Status:** blocked\n## Steps\n`;
    return [opener, parse(planText).plan.status];
  });
  assert.deepStrictEqual(read, openers.map((opener) => [opener, "blocked"]));
});

test("historical repair rewrites a live reference after a commented fence that follows an unclosed code span or quotation", async () => {
  for (const [label, previous] of [["tick", "Intro with a stray ` tick."], ["single", "We ship 'em after review."], ["double", "he said \"maybe."]] as const) {
    const dir = await historicalRepairFolder(`repair-comment-fence-after-stray-${label}`);
    const context = `${previous}\n<!-- illustrative\n${FENCE}\n-->\nThe outcome is G4a.\n`;
    writeFileSync(join(dir, "CONTEXT.md"), context);
    const attempted = await run(["--repair", dir]);
    assert.strictEqual(attempted.status, 0, `${label}: ${attempted.stderr}${attempted.stdout}`);
    const repaired = JSON.parse(attempted.stdout);
    assert.deepStrictEqual(repaired.mappings, [{ from: "G4a", to: "G10" }], label);
    assert.deepStrictEqual(repaired.unresolved, [], label);
    assert.strictEqual(repaired.state.structure.reliable, true, label);
    assert.strictEqual(readFileSync(join(dir, "CONTEXT.md"), "utf8"), context.replace("G4a", "G10"), label);
  }
});

test("text after a comment closer does not carry a code span or quotation into the next line's comment", async () => {
  const plans = [
    "# Plan\n<!-- example\n## Example\n--> `\nSee <!-- retired header\n**Status:** done\n-->\n**Status:** blocked\n## Steps\n",
    "# Plan\n<!-- note --> `\nSee <!-- retired header\n**Status:** done\n-->\n**Status:** blocked\n## Steps\n",
    "<!-- example\n## Example\n--> `\n<!-- retired header\n**Status:** done\n-->\n**Status:** blocked\n## Steps\n",
    "# Plan\n<!-- note --> \"maybe\nSee <!-- retired header\n**Status:** done\n-->\n**Status:** blocked\n## Steps\n",
  ];
  assert.deepStrictEqual(plans.map((planText) => parse(planText).plan.status), plans.map(() => "blocked"));
});

test("the reference scan does not carry a span opened after a comment closer into the next line's comment", async () => {
  const plans = [
    "# Plan\n<!-- note --> `\nSee <!-- retired header G9\n-->\n` closes\n**Status:** blocked\n## Steps\n",
    "# Plan\n<!-- note --> \"maybe\nSee <!-- retired header G9\n-->\n\" closes\n**Status:** blocked\n## Steps\n",
  ];
  assert.deepStrictEqual(plans.map((planText) => [parse(planText).plan.status, scanGoalReferences("plan.md", planText)]), plans.map(() => ["blocked", []]));
});

test("the reference scan still reads text after a comment closer on a structurally hidden line", async () => {
  const read = ["<!-- note --> G4a\n", "<!-- example\n## Example\n--> G4a\n"].map((text) => scanGoalReferences("CONTEXT.md", text).map(({ id, line, linkedScope }) => [id, line, linkedScope]));
  assert.deepStrictEqual(read, [[["G4a", 1, null]], [["G4a", 3, null]]]);
});

test("a heading's unclosed comment opener leaves its own line and the next one visible", async () => {
  const lines = [...markdownLines("# Plan\n## Step 2 — Notes <!-- since\n**Blocked:** awaiting approval -->\nAfter.\n")];
  assert.deepStrictEqual(lines.slice(1).map(({ text, visible, live }) => [visible === text, live]), [[true, true], [true, true], [true, true], [true, true]]);
});

test("task state and the goal-reference scan skip task history without a Status header", async () => {
  const dir = folder("skip-task-history", { plan: MIXED_PLAN, goals: GOALS });
  const before = await report(dir);
  const history = "## 2026-01-01 — Scope\n**Status:** published\n**Published:** [historical](https://history.invalid)\n- G999 — [missing](./missing.md)\n" + "x".repeat(100 * 1024);
  writeFileSync(join(dir, "history.md"), history);
  assert.deepStrictEqual(await report(dir), before);
  assert.deepStrictEqual(scanGoalReferences("history.md", history), []);
  assert.ok(scanGoalReferences("notes/history.md", "Goal G3 is required.\n").length > 0);
});

test("a task-root history file with a Status header blocks a fresh-ID remap as an incomplete scan", async () => {
  const gap = { code: "incomplete-reference-scan", file: "history.md", line: 0, detail: "task-local Markdown could not be read" };
  for (const [label, history, blocks] of [
    ["status header", "# ADR: decision\n**Status:** published\n\nThis decision delivers G4a.\n", true],
    ["fenced status", `${FENCE}\n**Status:** published\n${FENCE}\nThis log cites G4a.\n`, false],
    ["quoted status", "> **Status:** published\n\nThis log cites G4a.\n", false],
  ] as const) {
    const dir = await historicalRepairFolder(`repair-history-${label.replace(/ /g, "-")}`);
    writeFileSync(join(dir, "history.md"), history);
    const files = ["goals.md", "plan.md", "CONTEXT.md", "result.md", "history.md"];
    const before = files.map((name) => readFileSync(join(dir, name)));
    assert.deepStrictEqual((await report(dir)).structure.diagnostics.filter((item) => item.file === "history.md"), blocks ? [gap] : [], label);
    const attempted = await run(["--repair", dir]);
    assert.strictEqual(attempted.status, blocks ? 1 : 0, `${label}: ${attempted.stderr}${attempted.stdout}`);
    const repaired = JSON.parse(attempted.stdout);
    assert.deepStrictEqual(repaired.unresolved.filter((item: { file: string }) => item.file === "history.md"), blocks ? [gap] : [], label);
    assert.deepStrictEqual(repaired.mappings, blocks ? [] : [{ from: "G4a", to: "G10" }], label);
    assert.ok(readFileSync(join(dir, "history.md")).equals(before[4]), label);
    if (blocks) {
      assert.deepStrictEqual(repaired.applied, [], label);
      for (const [index, name] of files.entries()) assert.ok(readFileSync(join(dir, name)).equals(before[index]), `${label}: ${name}`);
    } else {
      assert.deepStrictEqual(repaired.unresolved, [], label);
    }
  }
});

test("a goal reference in a subfolder history file blocks a fresh-ID remap", async () => {
  for (const file of ["notes/log.md", "notes/history.md"]) {
    const dir = await historicalRepairFolder(`repair-subfolder-${file.replace(/\W/g, "-")}`);
    mkdirSync(join(dir, "notes"), { recursive: true });
    writeFileSync(join(dir, file), "The author requires G4a.\n");
    const files = ["goals.md", "plan.md", "CONTEXT.md", "result.md", file];
    const before = files.map((name) => readFileSync(join(dir, name)));
    const attempted = await run(["--repair", dir]);
    assert.strictEqual(attempted.status, 1, `${file}: ${attempted.stderr}${attempted.stdout}`);
    const repaired = JSON.parse(attempted.stdout);
    assert.deepStrictEqual(repaired.applied, [], file);
    assert.ok(repaired.unresolved.some((item: { code: string; file: string; line: number; detail: string }) =>
      item.code === "blocked-goal-remap" && item.file === file && item.line === 1 && item.detail === "G4a"), `${file}: ${JSON.stringify(repaired.unresolved)}`);
    for (const [index, name] of files.entries()) assert.ok(readFileSync(join(dir, name)).equals(before[index]), `${file}: ${name}`);
  }
});

});

describe("serial", { concurrency: false }, () => {
test("repair and rollback keep each replaced file's permission bits under a narrowing umask", async () => {
  const dir = await historicalRepairFolder("repair-mode");
  chmodSync(join(dir, "goals.md"), 0o664);
  const repaired = await exec("/bin/sh", ["-c", 'umask 077 && exec "$0" "$@"', process.execPath, SCRIPT, "--repair", dir], { env: HELPER_ENV, encoding: "utf8" });
  assert.ifError(repaired.error);
  assert.strictEqual(repaired.status, 0, repaired.stderr + repaired.stdout);
  assert.ok(JSON.parse(repaired.stdout).applied.some((item: { file: string }) => item.file === "goals.md"));
  assert.strictEqual(statSync(join(dir, "goals.md")).mode & 0o7777, 0o664);

  const restored = await historicalRepairFolder("repair-mode-restored");
  chmodSync(join(restored, "goals.md"), 0o664);
  const previous = process.umask(0o077);
  let result: ReturnType<typeof repairTask>;
  try {
    result = repairTask(restored, { beforeReplace: (_file, index) => { if (index === 1) throw new Error("injected replacement failure"); } });
  } finally {
    process.umask(previous);
  }
  assert.strictEqual(result.report.recovery, "restored", JSON.stringify(result.report));
  assert.strictEqual(statSync(join(restored, "goals.md")).mode & 0o7777, 0o664);
});
});
