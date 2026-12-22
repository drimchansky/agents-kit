import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCsv } from "../csv/parse.ts";
import { AppError } from "../domain/errors.ts";
import { MAX_IMPORT_ROWS, readRows } from "./columns.ts";

function refusal(text: string): AppError {
  try {
    readRows(parseCsv(text));
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("the file was accepted");
}

test("reads required and optional columns in any order and case", () => {
  const rows = readRows(parseCsv("Quantity,Supplier SKU,SKU,Name,Location\n12, BX-100 , ab-1 ,Tape, a-01 \n0,,AB-2,,\n"));
  assert.deepEqual(rows, [
    { line: 2, sku: "ab-1", skuKey: "ab-1", name: "Tape", quantity: 12, supplierSku: "BX-100", location: "a-01", locationKey: "a-01" },
    { line: 3, sku: "AB-2", skuKey: "ab-2", name: null, quantity: 0, supplierSku: null, location: null, locationKey: "main" },
  ]);
});

test("reads a file that has only the required columns", () => {
  assert.deepEqual(readRows(parseCsv("sku,quantity\nAB-1,3\n")), [
    { line: 2, sku: "AB-1", skuKey: "ab-1", name: null, quantity: 3, supplierSku: null, location: null, locationKey: "main" },
  ]);
});

test("a SKU may appear once per location", () => {
  const rows = readRows(parseCsv("sku,quantity,location\nAB-1,3,A-01\nab-1,4,A-02\nAB-1,5,\n"));
  assert.deepEqual(
    rows.map(row => [row.line, row.locationKey, row.quantity]),
    [
      [2, "a-01", 3],
      [3, "a-02", 4],
      [4, "main", 5],
    ],
  );
});

test("refuses a SKU repeated at one location, whatever the spelling of the code", () => {
  const error = refusal("sku,quantity,location\nAB-1,3,A-01\nab-1,4,a-01\nAB-2,1,\nAB-2,2,Main\n");
  assert.equal(error.details.total, 2);
  assert.deepEqual(error.details.problems, [
    { line: 3, message: "sku ab-1 already appears at location a-01 on line 2" },
    { line: 5, message: "sku AB-2 already appears at location Main on line 4" },
  ]);
});

test("later lines of a SKU take the name and supplier SKU of its first line", () => {
  const rows = readRows(parseCsv("sku,quantity,name,supplier_sku,location\nAB-1,3,Tape,BX-100,A-01\nAB-1,4,,,A-02\nAB-1,5,Tape,BX-100,A-03\n"));
  assert.deepEqual(
    rows.map(row => [row.line, row.name, row.supplierSku]),
    [
      [2, "Tape", "BX-100"],
      [3, "Tape", "BX-100"],
      [4, "Tape", "BX-100"],
    ],
  );
});

test("refuses a later line that gives a SKU another name or supplier SKU", () => {
  const error = refusal("sku,quantity,name,supplier_sku,location\nAB-1,3,Tape,,A-01\nAB-1,4,Tape clear,BX-100,A-02\nAB-2,1,,,A-01\nAB-2,1,Box,,A-02\n");
  assert.deepEqual(error.details.problems, [
    { line: 3, message: "name differs from line 2, where sku AB-1 first appears" },
    { line: 3, message: "supplier_sku differs from line 2, where sku AB-1 first appears" },
    { line: 5, message: "name differs from line 4, where sku AB-2 first appears" },
  ]);
  assert.equal(error.details.total, 3);
});

test("refuses a location code that no location could have", () => {
  const error = refusal("sku,quantity,location\nAB-1,3,A 01\nAB-2,3,shelf/2\n");
  assert.deepEqual(error.details.problems, [
    { line: 2, message: 'location must be 1 to 32 letters, digits, ".", "_", or "-"' },
    { line: 3, message: 'location must be 1 to 32 letters, digits, ".", "_", or "-"' },
  ]);
});

test("refuses unknown, repeated, and missing columns", () => {
  assert.deepEqual(refusal("sku,quantity,colour\nAB-1,3,red\n").details, { unknown: ["colour"] });
  assert.match(refusal("sku,quantity,SKU\nAB-1,3,AB-1\n").message, /"sku" appears twice/);
  assert.match(refusal("sku,quantity,location,Location\nAB-1,3,A,A\n").message, /"location" appears twice/);
  assert.deepEqual(refusal("sku,name\nAB-1,Tape\n").details, { missing: ["quantity"] });
});

test("refuses a file with a header and no rows", () => {
  const error = refusal("sku,quantity\n");
  assert.equal(error.code, "invalid_csv");
  assert.match(error.message, /no rows/);
});

test("reports every unreadable row with its line", () => {
  const error = refusal("sku,quantity\nAB-1,3\n,4\nAB-3,-1\nAB-4,\nab-1,9\nAB-6,2.5\nAB-7,1000001\n");
  assert.equal(error.code, "invalid_csv");
  assert.equal(error.details.total, 6);
  assert.deepEqual(error.details.problems, [
    { line: 3, message: "sku is required" },
    { line: 4, message: "quantity must be a whole number from 0 to 1000000" },
    { line: 5, message: "quantity is required" },
    { line: 6, message: "sku ab-1 already appears at location MAIN on line 2" },
    { line: 7, message: "quantity must be a whole number from 0 to 1000000" },
    { line: 8, message: "quantity must be a whole number from 0 to 1000000" },
  ]);
});

test("refuses a row with more cells than the header", () => {
  const error = refusal("sku,quantity\nAB-1,1,000\n");
  assert.equal(error.code, "invalid_csv");
  assert.deepEqual(error.details, { problems: [{ line: 2, message: "the row has 3 cells but the header has 2" }], total: 1 });
});

test("reports a row with more cells than the header once, whatever else is wrong with it", () => {
  const error = refusal("sku,quantity\nAB-1,3\nAB-2,4,\n,x,9,9\n");
  assert.equal(error.code, "invalid_csv");
  assert.equal(error.details.total, 2);
  assert.deepEqual(error.details.problems, [
    { line: 3, message: "the row has 3 cells but the header has 2" },
    { line: 4, message: "the row has 4 cells but the header has 2" },
  ]);
});

test("counts a row with several problems once in the message", () => {
  const error = refusal("sku,quantity\n,\nAB-2,x\n");
  assert.equal(error.message, "2 rows cannot be read");
  assert.equal(error.details.total, 3);
});

test("caps the reported problems and keeps the full count", () => {
  const lines = Array.from({ length: 30 }, (_, index) => `AB-${index},x`);
  const error = refusal(`sku,quantity\n${lines.join("\n")}\n`);
  assert.equal(error.details.total, 30);
  assert.equal((error.details.problems as unknown[]).length, 20);
});

test("refuses more rows than an import may hold", () => {
  const lines = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, index) => `AB-${index},1`);
  const error = refusal(`sku,quantity\n${lines.join("\n")}\n`);
  assert.equal(error.code, "import_too_large");
  assert.equal(error.message, `an import holds at most ${MAX_IMPORT_ROWS} rows`);
  assert.equal(error.details.rows, MAX_IMPORT_ROWS + 1);
});

test("reports a repeated location and a renamed SKU in one file together", () => {
  const error = refusal("sku,quantity,location,name\nAB-1,8,,Packing tape\nAB-1,6,main,\nAB-1,3,A-01,\nAB-1,2,Q-1,Tape\n");
  assert.equal(error.code, "invalid_csv");
  assert.equal(error.message, "2 rows cannot be read");
  assert.deepEqual(error.details, {
    problems: [
      { line: 3, message: "sku AB-1 already appears at location main on line 2" },
      { line: 5, message: "name differs from line 2, where sku AB-1 first appears" },
    ],
    total: 2,
  });
});
