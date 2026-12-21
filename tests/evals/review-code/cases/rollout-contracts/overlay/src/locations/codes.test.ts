import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_LOCATION_CODE, KIND_PROBLEM, MAX_CODE_LENGTH, codeKey, codeProblem, isLocationKind, readKind } from "./codes.ts";

test("codeKey trims and lowers a code so that spellings of one code match", () => {
  assert.equal(codeKey(" A-01.2 "), "a-01.2");
  assert.equal(codeKey("a-01.2"), codeKey("A-01.2"));
  assert.equal(codeKey(DEFAULT_LOCATION_CODE), "main");
});

test("codeProblem accepts letters, digits, dots, underscores, and hyphens up to the length limit", () => {
  for (const code of ["A", "A-01", "cold_room.2", "Q-HOLD", " B7 ", "x".repeat(MAX_CODE_LENGTH)]) {
    assert.equal(codeProblem(code), null, code);
  }
});

test("codeProblem refuses a blank code, other characters, and a code that is too long", () => {
  assert.equal(codeProblem("  "), "code is required");
  for (const code of ["A 01", "A/01", "bay#4", "Ä-1", "x".repeat(MAX_CODE_LENGTH + 1)]) {
    assert.equal(codeProblem(code), 'code must be 1 to 32 letters, digits, ".", "_", or "-"', code);
  }
});

test("codeProblem names the field it checks", () => {
  assert.equal(codeProblem("", "from"), "from is required");
  assert.equal(codeProblem("A 1", "location"), 'location must be 1 to 32 letters, digits, ".", "_", or "-"');
});

test("kinds are storage and quarantine, spelled exactly", () => {
  assert.equal(isLocationKind("storage"), true);
  assert.equal(isLocationKind("quarantine"), true);
  assert.equal(isLocationKind("Storage"), false);
  assert.equal(isLocationKind(1), false);
  assert.equal(KIND_PROBLEM, "kind must be one of: storage, quarantine");
});

test("readKind reads a blank kind as storage and refuses an unknown one", () => {
  assert.equal(readKind(""), "storage");
  assert.equal(readKind("quarantine"), "quarantine");
  assert.equal(readKind("returns"), null);
});
