import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import { MAX_REPORTED_PROBLEMS, cellAt, columnName, extraCells, indexColumns, optionalText, refuseProblems, requireRecords } from "./columns.ts";
import { parseCsv } from "./parse.ts";

const SPEC = { required: ["code"], optional: ["kind", "shelf_note"] };

function refusal(work: () => unknown): AppError {
  try {
    work();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("the call succeeded");
}

test("columnName ignores case and outer spaces and reads spaces and hyphens as underscores", () => {
  assert.equal(columnName(" Shelf Note "), "shelf_note");
  assert.equal(columnName("SHELF-NOTE"), "shelf_note");
  assert.equal(columnName("shelf -  note"), "shelf_note");
});

test("indexColumns maps each known column to its position", () => {
  assert.deepEqual([...indexColumns(["Kind", "CODE"], SPEC)], [
    ["kind", 0],
    ["code", 1],
  ]);
});

test("indexColumns refuses unknown, repeated, and missing columns", () => {
  assert.deepEqual(refusal(() => indexColumns(["code", "colour"], SPEC)).details, { unknown: ["colour"] });
  assert.match(refusal(() => indexColumns(["code", "Code"], SPEC)).message, /"code" appears twice/);
  assert.deepEqual(refusal(() => indexColumns(["kind"], SPEC)).details, { missing: ["code"] });
});

test("requireRecords refuses a file with no rows and one with too many", () => {
  assert.match(refusal(() => requireRecords(parseCsv("code\n"), 2, "a list")).message, /no rows/);
  const large = refusal(() => requireRecords(parseCsv("code\nA\nB\nC\n"), 2, "a list"));
  assert.equal(large.code, "import_too_large");
  assert.equal(large.message, "a list holds at most 2 rows");
  assert.deepEqual(large.details, { rows: 3 });
  requireRecords(parseCsv("code\nA\nB\n"), 2, "a list");
});

test("extraCells reports a row with more cells than the header and passes the others", () => {
  const { header, records } = parseCsv("code,kind\nA-1\nA-2,bin\nA-3,bin,\n");
  assert.deepEqual(
    records.map(record => extraCells(header, record)),
    [null, null, { line: 4, message: "the row has 3 cells but the header has 2" }],
  );
});

test("refuseProblems counts a row with several problems once in the message", () => {
  const error = refusal(() =>
    refuseProblems([
      { line: 2, message: "code is required" },
      { line: 2, message: "kind is not one a location may have" },
      { line: 4, message: "code is required" },
    ]),
  );
  assert.equal(error.message, "2 rows cannot be read");
  assert.equal(error.details.total, 3);
});

test("cellAt and optionalText trim cells and read a missing column as blank", () => {
  assert.equal(cellAt([" A-1 ", "x"], 0), "A-1");
  assert.equal(cellAt(["A-1"], 3), "");
  assert.equal(cellAt(["A-1"], undefined), "");
  assert.equal(optionalText(["  "], 0), null);
  assert.equal(optionalText([" note "], 0), "note");
});

test("refuseProblems passes no problems and reports the first ones with the full count", () => {
  refuseProblems([]);
  const problems = Array.from({ length: MAX_REPORTED_PROBLEMS + 3 }, (_, index) => ({ line: index + 2, message: "code is required" }));
  const error = refusal(() => refuseProblems(problems));
  assert.equal(error.code, "invalid_csv");
  assert.equal(error.message, `${MAX_REPORTED_PROBLEMS + 3} rows cannot be read`);
  assert.equal((error.details.problems as unknown[]).length, MAX_REPORTED_PROBLEMS);
  assert.equal(error.details.total, MAX_REPORTED_PROBLEMS + 3);
});
