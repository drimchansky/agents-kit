import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { WAREHOUSE } from "../testing/fixtures.ts";
import { listLowStock } from "./reorder.ts";

const SINCE = new Date("2026-02-02T09:30:00.000Z");

function lowRow(sku: string, quantity: number, reorderPoint: number, unitsUsed: number | string): Record<string, unknown> {
  return { id: `item-${sku.toLowerCase()}`, sku, name: `${sku} name`, quantity, reorder_point: reorderPoint, supplier_sku: null, units_used: unitsUsed };
}

test("listLowStock reads items at or below their reorder point with their recent use, the most depleted first", async () => {
  const db = new FakeDb().on(/FROM items i LEFT JOIN stock_movements m/, () => [lowRow("AB-2", 3, 10, "56"), lowRow("AB-5", 0, 4, 0)]);
  const low = await listLowStock(db, WAREHOUSE.id, SINCE, 500);
  assert.match(db.calls[0].text, /i\.quantity <= i\.reorder_point/);
  assert.match(db.calls[0].text, /GROUP BY i\.id ORDER BY i\.quantity::numeric \/ i\.reorder_point, i\.sku_key LIMIT \$3$/);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, SINCE, 500]);
  assert.deepEqual(low, [
    { id: "item-ab-2", sku: "AB-2", name: "AB-2 name", quantity: 3, reorderPoint: 10, supplierSku: null, unitsUsed: 56 },
    { id: "item-ab-5", sku: "AB-5", name: "AB-5 name", quantity: 0, reorderPoint: 4, supplierSku: null, unitsUsed: 0 },
  ]);
});

test("listLowStock keeps a low item that did not move inside the window", async () => {
  const db = new FakeDb().on(/FROM items i LEFT JOIN stock_movements m/);
  await listLowStock(db, WAREHOUSE.id, SINCE, 500);
  assert.match(db.calls[0].text, /LEFT JOIN stock_movements m ON m\.item_id = i\.id AND m\.occurred_at >= \$2 WHERE /);
});

test("listLowStock counts only removals as use", async () => {
  const db = new FakeDb().on(/FROM items i LEFT JOIN stock_movements m/);
  await listLowStock(db, WAREHOUSE.id, SINCE, 500);
  assert.match(db.calls[0].text, /SUM\(-m\.delta\) FILTER \(WHERE m\.delta < 0\)/);
});
