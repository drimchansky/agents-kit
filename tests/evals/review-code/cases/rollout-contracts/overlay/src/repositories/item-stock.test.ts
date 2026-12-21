import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { MAIN_ID, NOW, WAREHOUSE, locationId, stockRow } from "../testing/fixtures.ts";
import { countStocked, findItemBins, findQuantities, listAtLocation, placeAll, stockKey, upsertMany } from "./item-stock.ts";

test("placeAll copies every item that holds units in one statement", async () => {
  const db = new FakeDb().on(/^INSERT INTO item_stock /, () => 3);
  assert.equal(await placeAll(db, WAREHOUSE.id, MAIN_ID, NOW), 3);
  assert.equal(db.calls.length, 1);
  assert.equal(
    db.calls[0].text,
    "INSERT INTO item_stock (item_id, location_id, quantity, updated_at) SELECT id, $2, quantity, $3 FROM items WHERE warehouse_id = $1 AND quantity > 0",
  );
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, MAIN_ID, NOW]);
});

test("findQuantities reads every pair in one query and skips the query for none", async () => {
  const db = new FakeDb().on(/FROM item_stock s JOIN unnest\(\$1::uuid\[\], \$2::uuid\[\]\) AS p \(item_id, location_id\)/, () => [stockRow("AB-1", "MAIN", 10), stockRow("AB-1", "Q-1", 2)]);
  const held = await findQuantities(db, [
    { itemId: "item-ab-1", locationId: MAIN_ID },
    { itemId: "item-ab-1", locationId: locationId("Q-1") },
    { itemId: "item-ab-2", locationId: MAIN_ID },
  ]);
  assert.equal(held.get(stockKey("item-ab-1", MAIN_ID)), 10);
  assert.equal(held.get(stockKey("item-ab-1", locationId("Q-1"))), 2);
  assert.equal(held.has(stockKey("item-ab-2", MAIN_ID)), false);
  assert.deepEqual(db.calls[0].params, [
    ["item-ab-1", "item-ab-1", "item-ab-2"],
    [MAIN_ID, locationId("Q-1"), MAIN_ID],
  ]);

  assert.equal((await findQuantities(db, [])).size, 0);
  assert.equal(db.calls.length, 1);
});

test("upsertMany sets the quantity of each item at each location", async () => {
  const db = new FakeDb().on(/^INSERT INTO item_stock /, params => params.length / 4);
  const written = await upsertMany(
    db,
    [
      { itemId: "item-ab-1", locationId: MAIN_ID, quantity: 0 },
      { itemId: "item-ab-1", locationId: locationId("A-01"), quantity: 7 },
    ],
    NOW,
  );
  assert.equal(written, 2);
  assert.equal(
    db.calls[0].text,
    "INSERT INTO item_stock (item_id, location_id, quantity, updated_at) VALUES ($1, $2, $3, $4), ($5, $6, $7, $8) " +
      "ON CONFLICT (item_id, location_id) DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = EXCLUDED.updated_at",
  );
  assert.deepEqual(db.calls[0].params, ["item-ab-1", MAIN_ID, 0, NOW, "item-ab-1", locationId("A-01"), 7, NOW]);
});

test("countStocked counts the items that still hold units at a location", async () => {
  const db = new FakeDb().on(/^SELECT count\(\*\)::integer AS skus FROM item_stock WHERE location_id = \$1 AND quantity > 0$/, () => [{ skus: 2 }]);
  assert.equal(await countStocked(db, locationId("A-01")), 2);
  assert.deepEqual(db.calls[0].params, [locationId("A-01")]);
});

test("findItemBins reads an item and the locations that hold it in one query", async () => {
  const db = new FakeDb().on(/FROM items i LEFT JOIN item_stock s/, () => [
    { sku: "AB-1", name: "Tape", location: "A-01", kind: "storage", quantity: 4 },
    { sku: "AB-1", name: "Tape", location: "Q-1", kind: "quarantine", quantity: 2 },
  ]);
  assert.deepEqual(await findItemBins(db, WAREHOUSE.id, "ab-1"), {
    sku: "AB-1",
    name: "Tape",
    bins: [
      { location: "A-01", kind: "storage", quantity: 4 },
      { location: "Q-1", kind: "quarantine", quantity: 2 },
    ],
  });
  assert.match(db.calls[0].text, /LEFT JOIN item_stock s ON s\.item_id = i\.id AND s\.quantity > 0 /);
  assert.match(db.calls[0].text, /WHERE i\.warehouse_id = \$1 AND i\.sku_key = \$2 ORDER BY l\.code_key$/);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, "ab-1"]);
});

test("findItemBins gives an item that holds no units an empty list, and an unknown item nothing", async () => {
  const empty = new FakeDb().on(/FROM items i/, () => [{ sku: "AB-1", name: "Tape", location: null, kind: null, quantity: null }]);
  assert.deepEqual(await findItemBins(empty, WAREHOUSE.id, "ab-1"), { sku: "AB-1", name: "Tape", bins: [] });
  const unknown = new FakeDb().on(/FROM items i/);
  assert.equal(await findItemBins(unknown, WAREHOUSE.id, "ab-9"), null);
});

test("listAtLocation reads one location's stock by keyset in SKU order", async () => {
  const db = new FakeDb().on(/FROM items i JOIN item_stock s/, () => [{ sku: "AB-2", sku_key: "ab-2", name: "Box", quantity: 3 }]);
  assert.deepEqual(await listAtLocation(db, WAREHOUSE.id, locationId("A-01"), "ab-1", 51), [{ sku: "AB-2", skuKey: "ab-2", name: "Box", quantity: 3 }]);
  assert.match(db.calls[0].text, /JOIN item_stock s ON s\.item_id = i\.id AND s\.location_id = \$2 /);
  assert.match(db.calls[0].text, /s\.quantity > 0 AND \(\$3::text IS NULL OR i\.sku_key > \$3\) ORDER BY i\.sku_key LIMIT \$4$/);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, locationId("A-01"), "ab-1", 51]);
});
