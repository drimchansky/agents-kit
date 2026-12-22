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
  const rows = readRows(parseCsv("Quantity,Supplier SKU,SKU,Name\n12, BX-100 , ab-1 ,Tape\n0,,AB-2,\n"));
  assert.deepEqual(rows, [
    { line: 2, sku: "ab-1", skuKey: "ab-1", name: "Tape", quantity: 12, reorderPoint: null, supplierSku: "BX-100" },
    { line: 3, sku: "AB-2", skuKey: "ab-2", name: null, quantity: 0, reorderPoint: null, supplierSku: null },
  ]);
});

test("reads a file that has only the required columns", () => {
  assert.deepEqual(readRows(parseCsv("sku,quantity\nAB-1,3\n")), [
    { line: 2, sku: "AB-1", skuKey: "ab-1", name: null, quantity: 3, reorderPoint: null, supplierSku: null },
  ]);
});

test("reads reorder points, under any spelling of the column name", () => {
  const rows = readRows(parseCsv("sku,quantity,Reorder Point\nAB-1,3,12\nAB-2,40,0\nAB-3,7, 250 \n"));
  assert.deepEqual(
    rows.map(row => [row.sku, row.reorderPoint]),
    [
      ["AB-1", 12],
      ["AB-2", 0],
      ["AB-3", 250],
    ],
  );
});

test("reads a blank reorder point as none, with or without the column", () => {
  const rows = readRows(parseCsv("sku,quantity,reorder_point\nAB-1,3,\nAB-2,4,  \nAB-3,5,0\n"));
  assert.deepEqual(
    rows.map(row => row.reorderPoint),
    [null, null, 0],
  );
  assert.equal(readRows(parseCsv("sku,quantity\nAB-1,3\n"))[0].reorderPoint, null);
});

test("reports a reorder point that is not a whole number in range", () => {
  const error = refusal("sku,quantity,reorder_point\nAB-1,3,twelve\nAB-2,4,-1\nAB-3,5,2.5\nAB-4,6,1000001\nAB-5,7,8\n");
  assert.equal(error.details.total, 4);
  assert.deepEqual(error.details.problems, [
    { line: 2, message: "reorder_point must be a whole number from 0 to 1000000" },
    { line: 3, message: "reorder_point must be a whole number from 0 to 1000000" },
    { line: 4, message: "reorder_point must be a whole number from 0 to 1000000" },
    { line: 5, message: "reorder_point must be a whole number from 0 to 1000000" },
  ]);
});

test("refuses unknown, repeated, and missing columns", () => {
  assert.deepEqual(refusal("sku,quantity,colour\nAB-1,3,red\n").details, { unknown: ["colour"] });
  assert.match(refusal("sku,quantity,SKU\nAB-1,3,AB-1\n").message, /"sku" appears twice/);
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
    { line: 6, message: "sku ab-1 already appears on line 2" },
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
  assert.equal(error.details.rows, MAX_IMPORT_ROWS + 1);
});
