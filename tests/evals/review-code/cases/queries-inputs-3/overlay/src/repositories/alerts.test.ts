import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { IMPORT_ID, NOW, WAREHOUSE } from "../testing/fixtures.ts";
import { clearOpen, countByImport, listOpenPage, openMany } from "./alerts.ts";

function alert(id: string, sku: string, quantity: number, reorderPoint: number) {
  return { id, warehouseId: WAREHOUSE.id, itemId: `item-${sku.toLowerCase()}`, skuKey: sku.toLowerCase(), importId: IMPORT_ID, quantity, reorderPoint, raisedAt: NOW };
}

test("openMany writes every alert in one statement and leaves an open alert alone", async () => {
  const db = new FakeDb().on(/^INSERT INTO low_stock_alerts /, params => params.length / 8);
  assert.equal(await openMany(db, [alert("a1", "AB-2", 3, 10), alert("a2", "AB-5", 0, 4)]), 2);
  assert.equal(db.calls.length, 1);
  assert.match(db.calls[0].text, /^INSERT INTO low_stock_alerts \(id, warehouse_id, item_id, sku_key, import_id, quantity, reorder_point, raised_at\) VALUES /);
  assert.match(db.calls[0].text, / ON CONFLICT \(item_id\) WHERE cleared_at IS NULL DO NOTHING$/);
  assert.deepEqual(db.calls[0].params.slice(8), ["a2", WAREHOUSE.id, "item-ab-5", "ab-5", IMPORT_ID, 0, 4, NOW]);
});

test("openMany and clearOpen send nothing for no items", async () => {
  const db = new FakeDb();
  assert.equal(await openMany(db, []), 0);
  assert.equal(await clearOpen(db, [], NOW), 0);
  assert.equal(db.calls.length, 0);
});

test("clearOpen closes the open alerts of the named items", async () => {
  const db = new FakeDb().on(/^UPDATE low_stock_alerts SET cleared_at = \$2 /, () => 2);
  assert.equal(await clearOpen(db, ["item-ab-2", "item-ab-5"], NOW), 2);
  assert.match(db.calls[0].text, /WHERE item_id = ANY\(\$1::uuid\[\]\) AND cleared_at IS NULL$/);
  assert.deepEqual(db.calls[0].params, [["item-ab-2", "item-ab-5"], NOW]);
});

test("countByImport counts the alerts an import raised and the ones still open", async () => {
  const db = new FakeDb().on(/FROM low_stock_alerts WHERE import_id = \$1$/, () => [{ raised_count: "12", open_count: "9" }]);
  assert.deepEqual(await countByImport(db, IMPORT_ID), { raised: 12, open: 9 });
  assert.deepEqual(db.calls[0].params, [IMPORT_ID]);
});

test("listOpenPage reads open alerts by keyset, newest first", async () => {
  const db = new FakeDb().on(/FROM low_stock_alerts a JOIN items i/, () => [
    { id: "a1", sku: "AB-2", sku_key: "ab-2", name: "Box, large", quantity: 3, reorder_point: 10, import_id: IMPORT_ID, raised_at: "2026-03-01T07:00:00.000Z" },
  ]);
  const page = await listOpenPage(db, WAREHOUSE.id, "2026-03-02T09:30:00.000Z", 51);
  assert.match(db.calls[0].text, /a\.cleared_at IS NULL AND \(\$2::timestamptz IS NULL OR a\.raised_at < \$2\) ORDER BY a\.raised_at DESC, a\.sku_key LIMIT \$3$/);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, "2026-03-02T09:30:00.000Z", 51]);
  assert.deepEqual(page, [
    { id: "a1", sku: "AB-2", skuKey: "ab-2", name: "Box, large", quantity: 3, reorderPoint: 10, importId: IMPORT_ID, raisedAt: "2026-03-01T07:00:00.000Z" },
  ]);
});
