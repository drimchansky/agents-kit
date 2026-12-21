import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import type { SupplierClient } from "../suppliers/client.ts";
import { FakeDb } from "../testing/fake-db.ts";
import {
  IMPORT_ID,
  MAIN_ID,
  NOW,
  UNPLACED_ROW,
  WAREHOUSE,
  WAREHOUSE_ROW,
  importDbRow,
  itemRow,
  locationId,
  locationRow,
  stockRow,
  testDeps,
} from "../testing/fixtures.ts";
import { applyImport, confirmImport, previewImport } from "./service.ts";

const UPLOAD = { filename: "count.csv", text: "sku,quantity,supplier_sku\nAB-1,10,\nAB-2,15,BX-200\nAB-3,7,BX-300\n", createdBy: "dana" };

function previewDb(
  stored: { items?: Record<string, unknown>[]; stock?: Record<string, unknown>[]; locations?: Record<string, unknown>[] } = {},
): FakeDb {
  return new FakeDb()
    .on(/FROM locations WHERE warehouse_id = \$1 AND code_key = ANY/, () => stored.locations ?? [])
    .on(/FROM items WHERE warehouse_id = \$1 AND sku_key = ANY/, () => stored.items ?? [itemRow("AB-1", 10), itemRow("AB-2", 40)])
    .on(/FROM item_stock s JOIN unnest/, () => stored.stock ?? [stockRow("AB-1", "MAIN", 10), stockRow("AB-2", "MAIN", 40)])
    .on(/^INSERT INTO imports /, () => 1)
    .on(/^INSERT INTO import_rows /, params => params.length / 9);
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
    warnings: [{ line: 3, code: "large_drop", message: "AB-2 drops from 40 to 15 at MAIN" }],
    warningsOmitted: 0,
  });
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, ["ab-1", "ab-2", "ab-3"]]);
  assert.deepEqual(db.calls[1].params, [
    ["item-ab-1", "item-ab-2"],
    [MAIN_ID, MAIN_ID],
  ]);
  assert.deepEqual(
    db.calls.slice(2).map(call => call.text.split(" ").slice(0, 3).join(" ")),
    ["BEGIN", "INSERT INTO imports", "INSERT INTO import_rows", "COMMIT"],
  );
  const stored = db.matching(/^INSERT INTO import_rows /)[0].params;
  assert.deepEqual(stored.slice(0, 9), [record.id, 2, "AB-1", "ab-1", "AB-1 name", 10, null, "unchanged", MAIN_ID]);
  assert.equal(db.matching(/items SET|INTO items|INTO item_stock|stock_movements/).length, 0);
});

test("preview reads the named locations in one query and compares each row with its location", async () => {
  const db = previewDb({
    locations: [locationRow("A-01"), locationRow("Q-1", { kind: "quarantine" })],
    items: [itemRow("AB-1", 10)],
    stock: [stockRow("AB-1", "MAIN", 10), stockRow("AB-1", "A-01", 2)],
  });
  const record = await previewImport(testDeps(db), WAREHOUSE, { ...UPLOAD, text: "sku,quantity,location\nAB-1,6,a-01\nAB-1,10,\nAB-2,3,Q-1\n" });

  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, ["a-01", "q-1"]]);
  assert.deepEqual(db.matching(/FROM item_stock/)[0].params, [
    ["item-ab-1", "item-ab-1"],
    [locationId("A-01"), MAIN_ID],
  ]);
  assert.deepEqual(
    { creates: record.summary.creates, updates: record.summary.updates, unchanged: record.summary.unchanged },
    { creates: 1, updates: 1, unchanged: 1 },
  );
  assert.deepEqual({ added: record.summary.unitsAdded, removed: record.summary.unitsRemoved }, { added: 7, removed: 0 });
  const stored = db.matching(/^INSERT INTO import_rows /)[0].params;
  assert.deepEqual([stored[8], stored[17], stored[26]], [locationId("A-01"), MAIN_ID, locationId("Q-1")]);
});

test("preview refuses a location that does not exist or is archived, before it reads stock", async () => {
  const db = previewDb({ locations: [locationRow("A-01", { archived_at: "2026-02-20T10:00:00.000Z" })] });
  const error = await refusal(previewImport(testDeps(db), WAREHOUSE, { ...UPLOAD, text: "sku,quantity,location\nAB-1,6,A-01\nAB-2,3,B-07\nAB-3,1,\n" }));
  assert.equal(error.code, "invalid_csv");
  assert.deepEqual(error.details, {
    problems: [
      { line: 2, message: "location A-01 is archived" },
      { line: 3, message: "location B-07 does not exist" },
    ],
    total: 2,
  });
  assert.equal(db.calls.length, 1);
});

test("preview never creates a location", async () => {
  const db = previewDb({ locations: [] });
  await refusal(previewImport(testDeps(db), WAREHOUSE, { ...UPLOAD, text: "sku,quantity,location\nAB-1,6,NEW-1\n" }));
  assert.equal(db.matching(/INSERT INTO locations/).length, 0);
});

test("two previews that differ only in a row's location have different fingerprints", async () => {
  const locations = [locationRow("A-01"), locationRow("A-02")];
  const first = await previewImport(testDeps(previewDb({ locations, items: [], stock: [] })), WAREHOUSE, { ...UPLOAD, text: "sku,quantity,location\nAB-1,5,A-01\n" });
  const second = await previewImport(testDeps(previewDb({ locations, items: [], stock: [] })), WAREHOUSE, { ...UPLOAD, text: "sku,quantity,location\nAB-1,5,A-02\n" });
  assert.deepEqual(first.summary, second.summary);
  assert.notEqual(first.fingerprint, second.fingerprint);
});

test("preview warns about discontinued items when the supplier answers", async () => {
  const asked: string[][] = [];
  const suppliers: SupplierClient = {
    async lookup(skus) {
      asked.push([...skus]);
      return new Map([["BX-300", { sku: "BX-300", name: "Old box", discontinued: true }]]);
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
      return new Map([["BX-100", { sku: "BX-100", name: "Old tape", discontinued: true }]]);
    },
  };
  const db = previewDb({ items: [itemRow("AB-1", 10, { supplier_sku: "BX-100" })], stock: [stockRow("AB-1", "MAIN", 10)] });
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

test("confirm accepts a preview made before the warehouse's stock was placed", async () => {
  const db = confirmDb(importDbRow(), UNPLACED_ROW);
  assert.equal((await confirmImport(testDeps(db), IMPORT_ID, "f".repeat(64))).status, "confirmed");
});

function storedRow(line: number, sku: string, quantity: number, action: string, code = "MAIN", kind = "storage"): Record<string, unknown> {
  return {
    line,
    sku,
    sku_key: sku.toLowerCase(),
    name: `${sku} name`,
    quantity,
    supplier_sku: null,
    action,
    location_id: locationId(code),
    location_kind: kind,
  };
}

interface ApplyStore {
  readonly pages: Record<string, unknown>[][];
  readonly items?: () => Record<string, unknown>[];
  readonly stock?: Record<string, unknown>[];
  readonly warehouse?: Record<string, unknown>;
  readonly archived?: string;
  readonly onItemInsert?: (params: readonly unknown[]) => void;
}

function applyDb(importRow: Record<string, unknown>, store: ApplyStore): FakeDb {
  const pages = [...store.pages];
  return new FakeDb()
    .on(/FROM imports WHERE id = \$1 FOR UPDATE$/, () => [importRow])
    .on(/FROM warehouses WHERE id = \$1 FOR UPDATE$/, () => [store.warehouse ?? WAREHOUSE_ROW])
    .on(/^INSERT INTO locations /, () => 1)
    .on(/^INSERT INTO item_stock \(item_id, location_id, quantity, updated_at\) SELECT /, () => 3)
    .on(/^UPDATE warehouses SET default_location_id /, () => 1)
    .on(/^SELECT l\.code FROM import_rows r /, () => (store.archived ? [{ code: store.archived }] : []))
    .on(/FROM import_rows r JOIN locations l .* AND r\.line > \$2 /, () => pages.shift() ?? [])
    .on(/FROM items WHERE .* FOR UPDATE$/, () => store.items?.() ?? [])
    .on(/^INSERT INTO items /, params => {
      store.onItemInsert?.(params);
      return params.length / 8;
    })
    .on(/FROM item_stock s JOIN unnest/, () => store.stock ?? [])
    .on(/^INSERT INTO item_stock /, params => params.length / 4)
    .on(/^INSERT INTO stock_movements /, params => params.length / 6)
    .on(/^UPDATE items AS i SET quantity/, params => (params[0] as unknown[]).length)
    .on(/^UPDATE warehouses SET stock_version/, () => [{ stock_version: 5 }])
    .on(/^UPDATE imports SET status = 'applied'/, params => [{ ...importRow, status: "applied", applied_at: params[1] }])
    .on(/^UPDATE imports SET status = 'failed'/, params => [{ ...importRow, status: "failed", error: params[1] }])
    .on(/FROM webhook_subscriptions WHERE warehouse_id = \$1/);
}

const CONFIRMED = importDbRow({ status: "confirmed" });

test("apply writes changed rows, records movements, and raises the stock version", async () => {
  const db = applyDb(CONFIRMED, {
    pages: [[storedRow(2, "AB-1", 10, "unchanged"), storedRow(3, "AB-2", 15, "update"), storedRow(4, "AB-3", 7, "create")]],
    items: () => [itemRow("AB-2", 40)],
    stock: [stockRow("AB-2", "MAIN", 40)],
  });
  const record = await applyImport(testDeps(db), IMPORT_ID);

  assert.equal(record.status, "applied");
  assert.deepEqual(db.matching(/FROM items WHERE .* FOR UPDATE$/)[0].params, [WAREHOUSE.id, ["ab-2", "ab-3"]]);
  assert.deepEqual(db.matching(/^INSERT INTO items /)[0].params, ["id-1", WAREHOUSE.id, "AB-3", "ab-3", "AB-3 name", 0, null, NOW]);
  assert.deepEqual(db.matching(/FROM item_stock s JOIN unnest/)[0].params, [
    ["item-ab-2", "id-1"],
    [MAIN_ID, MAIN_ID],
  ]);
  assert.deepEqual(db.matching(/^INSERT INTO item_stock /)[0].params, ["item-ab-2", MAIN_ID, 15, NOW, "id-1", MAIN_ID, 7, NOW]);
  assert.deepEqual(db.matching(/^INSERT INTO stock_movements /)[0].params, [
    "item-ab-2", MAIN_ID, -25, "import", IMPORT_ID, NOW,
    "id-1", MAIN_ID, 7, "import", IMPORT_ID, NOW,
  ]);
  assert.deepEqual(db.matching(/^UPDATE items AS i SET quantity/)[0].params, [["item-ab-2", "id-1"], [-25, 7], NOW]);
  assert.equal(db.matching(/^UPDATE warehouses SET stock_version/).length, 1);
  assert.deepEqual(
    db.matching(/FROM import_rows r JOIN locations l .* AND r\.line > \$2 /).map(call => call.params[1]),
    [0, 4],
  );
  assert.equal(db.calls.at(-1)?.text, "COMMIT");
});

test("apply writes each location of a SKU and adds only storage units to the item", async () => {
  const db = applyDb(CONFIRMED, {
    pages: [[storedRow(2, "AB-1", 8, "update"), storedRow(3, "AB-1", 5, "update", "Q-1", "quarantine"), storedRow(4, "AB-1", 0, "update", "A-01")]],
    items: () => [itemRow("AB-1", 12)],
    stock: [stockRow("AB-1", "MAIN", 10), stockRow("AB-1", "A-01", 2)],
  });
  await applyImport(testDeps(db), IMPORT_ID);

  assert.equal(db.matching(/^INSERT INTO items /).length, 0);
  assert.deepEqual(db.matching(/^INSERT INTO item_stock /)[0].params, [
    "item-ab-1", MAIN_ID, 8, NOW,
    "item-ab-1", locationId("Q-1"), 5, NOW,
    "item-ab-1", locationId("A-01"), 0, NOW,
  ]);
  assert.deepEqual(
    db.matching(/^INSERT INTO stock_movements /)[0].params.filter((_, index) => index % 6 === 2),
    [-2, 5, -2],
  );
  assert.deepEqual(db.matching(/^UPDATE items AS i SET quantity/)[0].params, [["item-ab-1"], [-4], NOW]);
});

test("apply inserts a new SKU once with no units, then adds what its storage rows hold", async () => {
  const db = applyDb(CONFIRMED, {
    pages: [[storedRow(2, "AB-9", 4, "create", "A-01"), storedRow(3, "AB-9", 6, "create", "Q-1", "quarantine")]],
  });
  await applyImport(testDeps(db), IMPORT_ID);

  const inserts = db.matching(/^INSERT INTO items /);
  assert.equal(inserts.length, 1);
  assert.deepEqual(inserts[0].params, ["id-1", WAREHOUSE.id, "AB-9", "ab-9", "AB-9 name", 0, null, NOW]);
  assert.deepEqual(db.matching(/^INSERT INTO item_stock /)[0].params, ["id-1", locationId("A-01"), 4, NOW, "id-1", locationId("Q-1"), 6, NOW]);
  assert.deepEqual(db.matching(/^UPDATE items AS i SET quantity/)[0].params, [["id-1"], [4], NOW]);
});

test("apply leaves the item quantity alone for rows counted only in quarantine", async () => {
  const db = applyDb(CONFIRMED, {
    pages: [[storedRow(2, "AB-8", 6, "create", "Q-1", "quarantine")]],
  });
  await applyImport(testDeps(db), IMPORT_ID);
  assert.equal(db.matching(/^INSERT INTO item_stock /).length, 1);
  assert.equal(db.matching(/^UPDATE items AS i SET quantity/).length, 0);
});

test("apply writes a SKU whose rows span two pages, inserting the item only once", async () => {
  const inserted: Record<string, unknown>[] = [];
  const db = applyDb(CONFIRMED, {
    pages: [[storedRow(2, "AB-7", 3, "create", "A-01")], [storedRow(3, "AB-7", 4, "create", "A-02")]],
    items: () => inserted,
    onItemInsert: params => inserted.push(itemRow("AB-7", 0, { id: params[0] })),
  });
  const record = await applyImport(testDeps(db), IMPORT_ID);

  assert.equal(record.status, "applied");
  assert.equal(db.matching(/^INSERT INTO items /).length, 1);
  assert.deepEqual(
    db.matching(/^UPDATE items AS i SET quantity/).map(call => call.params.slice(0, 2)),
    [
      [["id-1"], [3]],
      [["id-1"], [4]],
    ],
  );
  assert.deepEqual(
    db.matching(/FROM import_rows r JOIN locations l .* AND r\.line > \$2 /).map(call => call.params[1]),
    [0, 2, 3],
  );
});

test("applies rows stored before 0.10 to the default location", async () => {
  const legacy = { ...storedRow(2, "AB-1", 6, "update"), location_id: null, location_kind: null };
  const db = applyDb(CONFIRMED, { pages: [[legacy]], items: () => [itemRow("AB-1", 10)], stock: [stockRow("AB-1", "MAIN", 10)] });
  const record = await applyImport(testDeps(db), IMPORT_ID);

  assert.equal(record.status, "applied");
  assert.deepEqual(db.matching(/FROM item_stock s JOIN unnest/)[0].params, [["item-ab-1"], [MAIN_ID]]);
  assert.deepEqual(db.matching(/^INSERT INTO item_stock /)[0].params, ["item-ab-1", MAIN_ID, 6, NOW]);
  assert.deepEqual(db.matching(/^INSERT INTO stock_movements /)[0].params, ["item-ab-1", MAIN_ID, -4, "import", IMPORT_ID, NOW]);
  assert.deepEqual(db.matching(/^UPDATE items AS i SET quantity/)[0].params, [["item-ab-1"], [-4], NOW]);
});

test("apply places a warehouse's stock first when its place_stock job has not run yet", async () => {
  const db = applyDb(CONFIRMED, { warehouse: UNPLACED_ROW, pages: [[]] });
  const record = await applyImport(testDeps(db), IMPORT_ID);

  assert.equal(record.status, "applied");
  assert.deepEqual(
    db.calls.slice(3, 6).map(call => call.text.split(" ").slice(0, 3).join(" ")),
    ["INSERT INTO locations", "INSERT INTO item_stock", "UPDATE warehouses SET"],
  );
  assert.deepEqual(db.matching(/SELECT id, \$2, quantity, \$3 FROM items/)[0].params, [WAREHOUSE.id, "id-1", NOW]);
  assert.deepEqual(db.matching(/^UPDATE warehouses SET default_location_id /)[0].params, [WAREHOUSE.id, "id-1"]);
  assert.equal(db.matching(/^UPDATE warehouses SET stock_version/).length, 1);
});

test("apply fails the import, and writes no stock, when stock changed after the preview", async () => {
  const db = applyDb(CONFIRMED, { warehouse: { ...WAREHOUSE_ROW, stock_version: 5 }, pages: [[storedRow(2, "AB-1", 4, "update")]] });
  const record = await applyImport(testDeps(db), IMPORT_ID);
  assert.equal(record.status, "failed");
  assert.match(record.error ?? "", /stock changed/);
  assert.equal(db.matching(/INTO items|INTO item_stock|stock_movements|SET stock_version|UPDATE items/).length, 0);
  assert.deepEqual(db.matching(/FROM webhook_subscriptions/)[0].params, [WAREHOUSE.id, "import.failed"]);
});

test("apply fails the import before any write when a location was archived after the preview", async () => {
  const db = applyDb(CONFIRMED, { archived: "A-01", pages: [[storedRow(2, "AB-1", 4, "update", "A-01")]] });
  const record = await applyImport(testDeps(db), IMPORT_ID);
  assert.equal(record.status, "failed");
  assert.equal(record.error, "location A-01 was archived after the preview; upload the count again");
  assert.deepEqual(db.matching(/^SELECT l\.code FROM import_rows r /)[0].params, [IMPORT_ID]);
  assert.equal(db.matching(/FROM import_rows r JOIN locations l .* AND r\.line > \$2 /).length, 0);
  assert.equal(db.matching(/INTO items|INTO item_stock|stock_movements|SET stock_version|UPDATE items/).length, 0);
  assert.deepEqual(db.matching(/FROM webhook_subscriptions/)[0].params, [WAREHOUSE.id, "import.failed"]);
});

test("apply does nothing for an import that is already applied and refuses one that was never confirmed", async () => {
  const done = applyDb(importDbRow({ status: "applied" }), { pages: [] });
  assert.equal((await applyImport(testDeps(done), IMPORT_ID)).status, "applied");
  assert.equal(done.matching(/FROM warehouses|INTO items/).length, 0);

  const early = applyDb(importDbRow({ status: "previewed" }), { pages: [] });
  assert.equal((await refusal(applyImport(testDeps(early), IMPORT_ID))).code, "conflict");
});
