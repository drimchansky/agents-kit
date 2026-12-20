import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import { parseCsv } from "./parse.ts";

test("reads a header and records with their line numbers", () => {
  const table = parseCsv("sku,quantity\nAB-1,4\nAB-2,9\n");
  assert.deepEqual(table.header, ["sku", "quantity"]);
  assert.deepEqual(table.records, [
    { line: 2, cells: ["AB-1", "4"] },
    { line: 3, cells: ["AB-2", "9"] },
  ]);
});

test("accepts CRLF line ends, a byte order mark, and a missing final newline", () => {
  const table = parseCsv("\ufeffsku,quantity\r\nAB-1,4\r\nAB-2,9");
  assert.deepEqual(table.header, ["sku", "quantity"]);
  assert.deepEqual(
    table.records.map(record => record.cells),
    [
      ["AB-1", "4"],
      ["AB-2", "9"],
    ],
  );
});

test("keeps commas, doubled quotes, and line breaks inside a quoted field", () => {
  const table = parseCsv('sku,name,quantity\nAB-1,"Tape, ""clear""\n48 mm",4\nAB-2,Plain,9\n');
  assert.deepEqual(table.records, [
    { line: 2, cells: ["AB-1", 'Tape, "clear"\n48 mm', "4"] },
    { line: 4, cells: ["AB-2", "Plain", "9"] },
  ]);
});

test("skips blank lines and keeps empty cells", () => {
  const table = parseCsv("sku,name,quantity\n\nAB-1,,4\n   \n");
  assert.deepEqual(table.records, [{ line: 3, cells: ["AB-1", "", "4"] }]);
});

test("refuses an empty file and an open quote", () => {
  assert.throws(
    () => parseCsv(""),
    (error: unknown) => error instanceof AppError && error.code === "invalid_csv",
  );
  assert.throws(
    () => parseCsv('sku,name\nAB-1,"never closed\n'),
    (error: unknown) => error instanceof AppError && error.details.line === 2,
  );
});
