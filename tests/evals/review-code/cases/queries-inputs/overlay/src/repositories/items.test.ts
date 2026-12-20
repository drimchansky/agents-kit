import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { NOW, WAREHOUSE, itemRow } from "../testing/fixtures.ts";
import { findBySkuKeys, listLowStock, listPage, lockBySkuKeys, upsertMany } from "./items.ts";

test("listPage reads by keyset in SKU order", async () => {
  const db = new FakeDb().on(/FROM items/, () => [itemRow("AB-2", 9)]);
  const page = await listPage(db, WAREHOUSE.id, "ab-1", 50);
  assert.match(db.calls[0].text, /sku_key > \$2\) ORDER BY sku_key LIMIT \$3$/);
  assert.deepEqual(page, [
    { id: "item-ab-2", warehouseId: WAREHOUSE.id, sku: "AB-2", skuKey: "ab-2", name: "AB-2 name", quantity: 9, reorderPoint: null, supplierSku: null, updatedAt: "2026-01-05T08:00:00.000Z" },
  ]);
});

test("listLowStock reads items at or below their reorder point, in SKU order, up to a limit", async () => {
  const db = new FakeDb().on(/FROM items/, () => [itemRow("AB-2", 3, { reorder_point: 10 })]);
  const low = await listLowStock(db, WAREHOUSE.id, 500);
  assert.match(db.calls[0].text, /reorder_point IS NOT NULL AND quantity <= reorder_point ORDER BY sku_key LIMIT \$2$/);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, 500]);
  assert.deepEqual(
    low.map(item => [item.sku, item.quantity, item.reorderPoint]),
    [["AB-2", 3, 10]],
  );
});

test("lookups by key pass one array and skip the query for no keys", async () => {
  const db = new FakeDb().on(/FROM items/, () => [itemRow("AB-1", 4), itemRow("AB-2", 9)]);
  const found = await findBySkuKeys(db, WAREHOUSE.id, ["ab-1", "ab-2"]);
  assert.deepEqual([...found.keys()], ["ab-1", "ab-2"]);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, ["ab-1", "ab-2"]]);

  assert.equal((await findBySkuKeys(db, WAREHOUSE.id, [])).size, 0);
  assert.equal((await lockBySkuKeys(db, WAREHOUSE.id, [])).size, 0);
  assert.equal(db.calls.length, 1);
});

test("lockBySkuKeys locks rows in key order", async () => {
  const db = new FakeDb().on(/FROM items/, () => [itemRow("AB-1", 4)]);
  await lockBySkuKeys(db, WAREHOUSE.id, ["ab-1"]);
  assert.match(db.calls[0].text, /ORDER BY sku_key FOR UPDATE$/);
});

test("upsertMany writes each item and updates the row a SKU already has", async () => {
  const db = new FakeDb().on(/^INSERT INTO items /, () => 2);
  const written = await upsertMany(
    db,
    [
      { id: "i1", warehouseId: WAREHOUSE.id, sku: "AB-1", skuKey: "ab-1", name: "Tape", quantity: 4, reorderPoint: null, supplierSku: null },
      { id: "i2", warehouseId: WAREHOUSE.id, sku: "AB-2", skuKey: "ab-2", name: "Box", quantity: 9, reorderPoint: 12, supplierSku: "BX-200" },
    ],
    NOW,
  );
  assert.equal(written, 2);
  assert.match(db.calls[0].text, /ON CONFLICT \(warehouse_id, sku_key\) DO UPDATE SET /);
  assert.match(db.calls[0].text, /reorder_point = EXCLUDED\.reorder_point/);
  assert.deepEqual(db.calls[0].params.slice(9), ["i2", WAREHOUSE.id, "AB-2", "ab-2", "Box", 9, 12, "BX-200", NOW]);
});
