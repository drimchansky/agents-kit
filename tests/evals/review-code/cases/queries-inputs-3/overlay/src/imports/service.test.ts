import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import type { SupplierClient } from "../suppliers/client.ts";
import { FakeDb } from "../testing/fake-db.ts";
import { IMPORT_ID, NOW, WAREHOUSE, WAREHOUSE_ROW, importDbRow, itemRow, testDeps } from "../testing/fixtures.ts";
import { applyImport, confirmImport, previewImport } from "./service.ts";

const UPLOAD = {
  filename: "count.csv",
  text: "sku,quantity,supplier_sku,reorder_point\nAB-1,10,,5\nAB-2,15,BX-200,20\nAB-3,7,BX-300,2\n",
  createdBy: "dana",
};

function previewDb(): FakeDb {
  return new FakeDb()
    .on(/FROM items WHERE warehouse_id = \$1 AND sku_key = ANY/, () => [itemRow("AB-1", 10, { reorder_point: 5 }), itemRow("AB-2", 40)])
    .on(/^INSERT INTO imports /, () => 1)
    .on(/^INSERT INTO import_rows /, () => 3);
}

async function refusal(work: Promise<unknown>): Promise<AppError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("the call succeeded");
}

test("preview stores the import and its rows without touching stock", async () => {
  const db = previewDb();
  const record = await previewImport(testDeps(db), WAREHOUSE, UPLOAD);

  assert.equal(record.status, "previewed");
  assert.equal(record.baseStockVersion, WAREHOUSE.stockVersion);
  assert.equal(record.createdAt, NOW.toISOString());
  assert.deepEqual(record.summary, {
    rows: 3,
    creates: 1,
    updates: 1,
    unchanged: 1,
    unitsAdded: 7,
    unitsRemoved: 25,
    supplierChecked: false,
    warnings: [{ line: 3, code: "large_drop", message: "AB-2 drops from 40 to 15" }],
    warningsOmitted: 0,
  });
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, ["ab-1", "ab-2", "ab-3"]]);
  assert.deepEqual(
    db.calls.slice(1).map(call => call.text.split(" ").slice(0, 3).join(" ")),
    ["BEGIN", "INSERT INTO imports", "INSERT INTO import_rows", "COMMIT"],
  );
  const stored = db.matching(/^INSERT INTO import_rows /)[0].params;
  assert.equal(stored.length, 27);
  assert.deepEqual(stored.slice(0, 9), [record.id, 2, "AB-1", "ab-1", "AB-1 name", 10, 5, null, "unchanged"]);
  assert.deepEqual(stored.slice(9, 18), [record.id, 3, "AB-2", "ab-2", "AB-2 name", 15, 20, "BX-200", "update"]);
  assert.equal(db.matching(/items SET|INTO items|stock_movements/).length, 0);
});

test("preview warns about discontinued items when the supplier answers", async () => {
  const asked: string[][] = [];
  const suppliers: SupplierClient = {
    async lookup(skus) {
      asked.push([...skus]);
      return new Map([["BX-300", { sku: "BX-300", name: "Old box", discontinued: true, packSize: 10, leadTimeDays: null }]]);
    },
  };
  const record = await previewImport(testDeps(previewDb(), { suppliers }), WAREHOUSE, UPLOAD);
  assert.deepEqual(asked, [["BX-200", "BX-300"]]);
  assert.equal(record.summary.supplierChecked, true);
  assert.deepEqual(record.summary.warnings.at(-1), { line: 4, code: "discontinued", message: "AB-3 is discontinued by its supplier" });
});

test("preview checks the supplier link an item keeps when the file leaves it blank", async () => {
  const asked: string[][] = [];
  const suppliers: SupplierClient = {
    async lookup(skus) {
      asked.push([...skus]);
      return new Map([["BX-100", { sku: "BX-100", name: "Old tape", discontinued: true, packSize: null, leadTimeDays: null }]]);
    },
  };
  const db = new FakeDb()
    .on(/FROM items WHERE warehouse_id = \$1 AND sku_key = ANY/, () => [itemRow("AB-1", 10, { supplier_sku: "BX-100" })])
    .on(/^INSERT INTO imports /, () => 1)
    .on(/^INSERT INTO import_rows /, () => 3);
  const record = await previewImport(testDeps(db, { suppliers }), WAREHOUSE, UPLOAD);
  assert.deepEqual(asked, [["BX-100", "BX-200", "BX-300"]]);
  assert.deepEqual(record.summary.warnings, [{ line: 2, code: "discontinued", message: "AB-1 is discontinued by its supplier" }]);
});

test("preview still succeeds when the supplier catalogue is down", async () => {
  const suppliers: SupplierClient = {
    async lookup() {
      throw new AppError("supplier_unavailable", "the supplier catalogue answered 503");
    },
  };
  const deps = testDeps(previewDb(), { suppliers });
  const record = await previewImport(deps, WAREHOUSE, UPLOAD);
  assert.equal(record.summary.supplierChecked, false);
  assert.deepEqual(
    deps.logged.map(entry => entry.event),
    ["import.supplier_check_skipped"],
  );
});

test("preview refuses an unreadable file before it reads stock", async () => {
  const db = new FakeDb();
  const error = await refusal(previewImport(testDeps(db), WAREHOUSE, { ...UPLOAD, text: "sku,quantity\n" }));
  assert.equal(error.code, "invalid_csv");
  assert.equal(db.calls.length, 0);
});

function confirmDb(importRow: Record<string, unknown>, warehouseRow: Record<string, unknown> = WAREHOUSE_ROW): FakeDb {
  return new FakeDb()
    .on(/FROM imports WHERE id = \$1 FOR UPDATE$/, () => [importRow])
    .on(/FROM warehouses WHERE id = \$1$/, () => [warehouseRow])
    .on(/^UPDATE imports SET status = 'confirmed'/, params => [{ ...importRow, status: "confirmed", confirmed_at: params[1] }])
    .on(/^INSERT INTO jobs /, () => 1);
}

test("confirm marks the import and queues the apply job in one transaction", async () => {
  const db = confirmDb(importDbRow());
  const record = await confirmImport(testDeps(db), IMPORT_ID, "f".repeat(64));
  assert.equal(record.status, "confirmed");
  assert.equal(record.confirmedAt, NOW.toISOString());
  const job = db.matching(/^INSERT INTO jobs /)[0];
  assert.deepEqual(job.params.slice(1), ["apply_import", JSON.stringify({ importId: IMPORT_ID }), NOW]);
  assert.equal(db.calls.at(-1)?.text, "COMMIT");
});

test("confirm refuses a wrong fingerprint, a second confirm, an old preview, and changed stock", async () => {
  const wrong = confirmDb(importDbRow());
  assert.equal((await refusal(confirmImport(testDeps(wrong), IMPORT_ID, "0".repeat(64)))).code, "fingerprint_mismatch");
  assert.equal(wrong.calls.at(-1)?.text, "ROLLBACK");
  assert.equal(wrong.matching(/^INSERT INTO jobs /).length, 0);

  const again = confirmDb(importDbRow({ status: "confirmed" }));
  assert.equal((await refusal(confirmImport(testDeps(again), IMPORT_ID, "f".repeat(64)))).code, "import_not_confirmable");

  const old = confirmDb(importDbRow({ created_at: "2026-03-01T09:00:00.000Z" }));
  assert.match((await refusal(confirmImport(testDeps(old), IMPORT_ID, "f".repeat(64)))).message, /older than 24 hours/);

  const moved = confirmDb(importDbRow(), { ...WAREHOUSE_ROW, stock_version: 5 });
  assert.match((await refusal(confirmImport(testDeps(moved), IMPORT_ID, "f".repeat(64)))).message, /stock changed/);
  assert.equal(moved.matching(/^UPDATE imports/).length, 0);

  const missing = new FakeDb().on(/FROM imports WHERE id = \$1 FOR UPDATE$/);
  assert.equal((await refusal(confirmImport(testDeps(missing), IMPORT_ID, "f".repeat(64)))).code, "not_found");
});

function storedRow(line: number, sku: string, quantity: number, action: string, reorderPoint: number | null = line * 10): Record<string, unknown> {
  return { line, sku, sku_key: sku.toLowerCase(), name: `${sku} name`, quantity, reorder_point: reorderPoint, supplier_sku: null, action };
}

interface Stock {
  readonly rows: readonly Record<string, unknown>[];
  readonly locked: readonly Record<string, unknown>[];
}

const COUNT: Stock = {
  rows: [storedRow(2, "AB-1", 10, "unchanged"), storedRow(3, "AB-2", 15, "update"), storedRow(4, "AB-3", 7, "create")],
  locked: [itemRow("AB-2", 40)],
};

function applyDb(importRow: Record<string, unknown>, warehouseRow: Record<string, unknown> = WAREHOUSE_ROW, stock: Stock = COUNT): FakeDb {
  const pages = [stock.rows, []];
  return new FakeDb()
    .on(/FROM imports WHERE id = \$1 FOR UPDATE$/, () => [importRow])
    .on(/FROM warehouses WHERE id = \$1 FOR UPDATE$/, () => [warehouseRow])
    .on(/FROM import_rows WHERE import_id = \$1 AND line > \$2/, () => pages.shift() ?? [])
    .on(/FROM items WHERE .* FOR UPDATE$/, () => stock.locked)
    .on(/^INSERT INTO items /, params => params.length / 9)
    .on(/^INSERT INTO stock_movements /, params => params.length / 5)
    .on(/^UPDATE low_stock_alerts SET cleared_at/, params => (params[0] as unknown[]).length)
    .on(/^INSERT INTO low_stock_alerts /, params => params.length / 8)
    .on(/^UPDATE warehouses SET stock_version/, () => [{ stock_version: 5 }])
    .on(/^UPDATE imports SET status = 'applied'/, params => [{ ...importRow, status: "applied", applied_at: params[1] }])
    .on(/^UPDATE imports SET status = 'failed'/, params => [{ ...importRow, status: "failed", error: params[1] }])
    .on(/FROM webhook_subscriptions WHERE warehouse_id = \$1/);
}

test("apply writes changed rows, records movements, and raises the stock version", async () => {
  const db = applyDb(importDbRow({ status: "confirmed" }));
  const record = await applyImport(testDeps(db), IMPORT_ID);

  assert.equal(record.status, "applied");
  assert.deepEqual(db.matching(/FROM items WHERE .* FOR UPDATE$/)[0].params, [WAREHOUSE.id, ["ab-2", "ab-3"]]);
  assert.deepEqual(db.matching(/^INSERT INTO items /)[0].params, [
    "item-ab-2", WAREHOUSE.id, "AB-2", "ab-2", "AB-2 name", 15, 30, null, NOW,
    "id-1", WAREHOUSE.id, "AB-3", "ab-3", "AB-3 name", 7, 40, null, NOW,
  ]);
  assert.deepEqual(db.matching(/^INSERT INTO stock_movements /)[0].params, [
    "item-ab-2", -25, "import", IMPORT_ID, NOW,
    "id-1", 7, "import", IMPORT_ID, NOW,
  ]);
  assert.equal(db.matching(/^UPDATE warehouses SET stock_version/).length, 1);
  assert.deepEqual(db.matching(/FROM import_rows/).map(call => call.params[1]), [0, 4]);
  assert.equal(db.calls.at(-1)?.text, "COMMIT");
});

test("apply opens an alert for each item the count leaves low, after the item rows are written", async () => {
  const db = applyDb(importDbRow({ status: "confirmed" }));
  await applyImport(testDeps(db), IMPORT_ID);

  assert.deepEqual(db.matching(/^INSERT INTO low_stock_alerts /)[0].params, [
    "id-2", WAREHOUSE.id, "item-ab-2", "ab-2", IMPORT_ID, 15, 30, NOW,
    "id-3", WAREHOUSE.id, "id-1", "ab-3", IMPORT_ID, 7, 40, NOW,
  ]);
  assert.equal(db.matching(/^UPDATE low_stock_alerts/).length, 0);
  const order = db.calls.map(call => call.text.split(" ").slice(0, 3).join(" "));
  assert.ok(order.indexOf("INSERT INTO items") < order.indexOf("INSERT INTO low_stock_alerts"));
  assert.deepEqual(db.matching(/FROM webhook_subscriptions/).map(call => call.params[1]), ["item.low_stock", "import.applied"]);
});

test("apply keeps the reorder point of a row stored without one, and clears the alert of an item that recovered", async () => {
  const stock: Stock = { rows: [storedRow(2, "AB-2", 50, "update", null)], locked: [itemRow("AB-2", 4, { reorder_point: 12 })] };
  const db = applyDb(importDbRow({ status: "confirmed" }), WAREHOUSE_ROW, stock);
  await applyImport(testDeps(db), IMPORT_ID);

  assert.deepEqual(db.matching(/^INSERT INTO items /)[0].params, ["item-ab-2", WAREHOUSE.id, "AB-2", "ab-2", "AB-2 name", 50, 12, null, NOW]);
  assert.deepEqual(db.matching(/^UPDATE low_stock_alerts/)[0].params, [["item-ab-2"], NOW]);
  assert.equal(db.matching(/^INSERT INTO low_stock_alerts /).length, 0);
});

test("apply fails the import, and writes no stock, when stock changed after the preview", async () => {
  const db = applyDb(importDbRow({ status: "confirmed" }), { ...WAREHOUSE_ROW, stock_version: 5 });
  const record = await applyImport(testDeps(db), IMPORT_ID);
  assert.equal(record.status, "failed");
  assert.match(record.error ?? "", /stock changed/);
  assert.equal(db.matching(/INTO items|stock_movements|SET stock_version/).length, 0);
  assert.deepEqual(db.matching(/FROM webhook_subscriptions/)[0].params, [WAREHOUSE.id, "import.failed"]);
});

test("apply does nothing for an import that is already applied and refuses one that was never confirmed", async () => {
  const done = applyDb(importDbRow({ status: "applied" }));
  assert.equal((await applyImport(testDeps(done), IMPORT_ID)).status, "applied");
  assert.equal(done.matching(/FROM warehouses|INTO items/).length, 0);

  const early = applyDb(importDbRow({ status: "previewed" }));
  assert.equal((await refusal(applyImport(testDeps(early), IMPORT_ID))).code, "conflict");
});
