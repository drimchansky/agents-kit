import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { NOW, WAREHOUSE, itemRow } from "../testing/fixtures.ts";
import { addQuantities, findBySkuKeys, listPage, lockBySkuKeys, upsertDetails } from "./items.ts";

test("listPage reads by keyset in SKU order", async () => {
  const db = new FakeDb().on(/FROM items/, () => [itemRow("AB-2", 9)]);
  const page = await listPage(db, WAREHOUSE.id, "ab-1", 50);
  assert.match(db.calls[0].text, /sku_key > \$2\) ORDER BY sku_key LIMIT \$3$/);
  assert.deepEqual(page, [
    { id: "item-ab-2", warehouseId: WAREHOUSE.id, sku: "AB-2", skuKey: "ab-2", name: "AB-2 name", quantity: 9, supplierSku: null, updatedAt: "2026-01-05T08:00:00.000Z" },
  ]);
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

test("upsertDetails inserts new items with no units and leaves the quantity of existing ones alone", async () => {
  const db = new FakeDb().on(/^INSERT INTO items /, () => 2);
  const written = await upsertDetails(
    db,
    [
      { id: "i1", warehouseId: WAREHOUSE.id, sku: "AB-1", skuKey: "ab-1", name: "Tape", supplierSku: null },
      { id: "i2", warehouseId: WAREHOUSE.id, sku: "AB-2", skuKey: "ab-2", name: "Box", supplierSku: "BX-200" },
    ],
    NOW,
  );
  assert.equal(written, 2);
  assert.match(db.calls[0].text, /^INSERT INTO items \(id, warehouse_id, sku, sku_key, name, quantity, supplier_sku, updated_at\) VALUES /);
  assert.match(db.calls[0].text, /ON CONFLICT \(warehouse_id, sku_key\) DO UPDATE SET sku = EXCLUDED\.sku, name = EXCLUDED\.name, supplier_sku = EXCLUDED\.supplier_sku, updated_at = EXCLUDED\.updated_at$/);
  assert.doesNotMatch(db.calls[0].text, /quantity = EXCLUDED/);
  assert.deepEqual(db.calls[0].params.slice(8), ["i2", WAREHOUSE.id, "AB-2", "ab-2", "Box", 0, "BX-200", NOW]);
});

test("addQuantities adds every change in one statement and skips the query for none", async () => {
  const db = new FakeDb().on(/^UPDATE items AS i SET quantity/, () => 2);
  assert.equal(
    await addQuantities(
      db,
      [
        { id: "i1", delta: 4 },
        { id: "i2", delta: -3 },
      ],
      NOW,
    ),
    2,
  );
  assert.match(db.calls[0].text, /SET quantity = i\.quantity \+ c\.delta, updated_at = \$3 FROM unnest\(\$1::uuid\[\], \$2::integer\[\]\) AS c \(id, delta\) WHERE i\.id = c\.id$/);
  assert.deepEqual(db.calls[0].params, [["i1", "i2"], [4, -3], NOW]);

  assert.equal(await addQuantities(db, [], NOW), 0);
  assert.equal(db.calls.length, 1);
});
