import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { IMPORT_ID, NOW, WAREHOUSE, testDeps } from "../testing/fixtures.ts";
import type { StockChange, StockLevel } from "./alerts.ts";
import { isLow, syncAlerts } from "./alerts.ts";

function change(sku: string, before: StockLevel | null, after: StockLevel): StockChange {
  return { itemId: `item-${sku.toLowerCase()}`, sku, skuKey: sku.toLowerCase(), before, after };
}

function alertDb(subscriptions: readonly string[] = []): FakeDb {
  return new FakeDb()
    .on(/^UPDATE low_stock_alerts SET cleared_at/, params => (params[0] as unknown[]).length)
    .on(/^INSERT INTO low_stock_alerts /, params => params.length / 8)
    .on(/FROM webhook_subscriptions WHERE warehouse_id = \$1/, () =>
      subscriptions.map(id => ({ id, warehouse_id: WAREHOUSE.id, url: `https://${id}.example/hook`, secret: "s", events: ["item.low_stock"], failure_count: 0, disabled_until: null })),
    )
    .on(/^INSERT INTO webhook_deliveries /, params => params.length / 4)
    .on(/^INSERT INTO jobs /, () => 1);
}

test("an item is low at or below its reorder point, and never without one", () => {
  assert.equal(isLow({ quantity: 4, reorderPoint: 4 }), true);
  assert.equal(isLow({ quantity: 0, reorderPoint: 0 }), true);
  assert.equal(isLow({ quantity: 5, reorderPoint: 4 }), false);
  assert.equal(isLow({ quantity: 0, reorderPoint: null }), false);
  assert.equal(isLow(null), false);
});

test("opens an alert for each item that became low and clears it for each that recovered", async () => {
  const db = alertDb();
  const counts = await syncAlerts(
    db,
    testDeps(db),
    WAREHOUSE,
    IMPORT_ID,
    [
      change("AB-1", { quantity: 9, reorderPoint: 5 }, { quantity: 5, reorderPoint: 5 }),
      change("AB-2", { quantity: 2, reorderPoint: 5 }, { quantity: 8, reorderPoint: 5 }),
      change("AB-3", { quantity: 2, reorderPoint: 5 }, { quantity: 1, reorderPoint: 5 }),
      change("AB-4", { quantity: 9, reorderPoint: null }, { quantity: 9, reorderPoint: 12 }),
      change("AB-5", null, { quantity: 0, reorderPoint: 3 }),
      change("AB-6", null, { quantity: 6, reorderPoint: 3 }),
      change("AB-7", { quantity: 9, reorderPoint: 5 }, { quantity: 7, reorderPoint: 5 }),
    ],
    NOW,
  );

  assert.deepEqual(counts, { raised: 3, cleared: 1 });
  assert.deepEqual(db.matching(/^UPDATE low_stock_alerts/)[0].params, [["item-ab-2"], NOW]);
  assert.deepEqual(db.matching(/^INSERT INTO low_stock_alerts /)[0].params, [
    "id-1", WAREHOUSE.id, "item-ab-1", "ab-1", IMPORT_ID, 5, 5, NOW,
    "id-2", WAREHOUSE.id, "item-ab-4", "ab-4", IMPORT_ID, 9, 12, NOW,
    "id-3", WAREHOUSE.id, "item-ab-5", "ab-5", IMPORT_ID, 0, 3, NOW,
  ]);
  assert.equal(db.matching(/INTO webhook_deliveries|INTO jobs/).length, 0);
});

test("sends item.low_stock once per opened alert to each subscription", async () => {
  const db = alertDb(["sub-1"]);
  await syncAlerts(db, testDeps(db), WAREHOUSE, IMPORT_ID, [change("AB-1", { quantity: 9, reorderPoint: 5 }, { quantity: 4, reorderPoint: 5 })], NOW);

  assert.deepEqual(db.matching(/FROM webhook_subscriptions/)[0].params, [WAREHOUSE.id, "item.low_stock"]);
  assert.deepEqual(db.matching(/^INSERT INTO webhook_deliveries /)[0].params, [
    "id-2",
    "sub-1",
    "item.low_stock",
    JSON.stringify({ warehouse: "north", sku: "AB-1", quantity: 4, reorderPoint: 5, importId: IMPORT_ID }),
  ]);
  assert.equal(db.matching(/^INSERT INTO jobs /).length, 1);
});

test("writes nothing when no item crossed its reorder point", async () => {
  const db = alertDb(["sub-1"]);
  const counts = await syncAlerts(db, testDeps(db), WAREHOUSE, IMPORT_ID, [change("AB-7", { quantity: 9, reorderPoint: 5 }, { quantity: 7, reorderPoint: 5 })], NOW);
  assert.deepEqual(counts, { raised: 0, cleared: 0 });
  assert.equal(db.calls.length, 0);
});
