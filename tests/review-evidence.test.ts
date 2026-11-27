import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EVIDENCE = "references/engineering/review-evidence.md";

function source(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
}

test("every approval producer cites the evidence owner", () => {
  for (const path of [
    "references/engineering/review.md",
    "skills/publish-pr-review/SKILL.md",
    "skills/review-code/SKILL.md",
    "skills/review-code-triage-verify/SKILL.md",
    "skills/review-pr-loop/SKILL.md",
  ]) {
    assert.match(source(path), /review-evidence\.md/, `${path} cites ${EVIDENCE}`);
  }
});

