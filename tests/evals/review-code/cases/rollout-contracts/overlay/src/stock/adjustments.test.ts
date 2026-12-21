import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import { FakeDb } from "../testing/fake-db.ts";
import { MAIN_ID, NOW, WAREHOUSE, WAREHOUSE_ROW, itemRow, locationId, locationRow, stockRow, testDeps } from "../testing/fixtures.ts";
import { ADJUSTMENT_REASONS, adjustStock, isAdjustmentReason } from "./adjustments.ts";

const LOCATIONS = [locationRow("MAIN"), locationRow("Q-1", { kind: "quarantine" }), locationRow("OLD", { archived_at: "2026-02-20T10:00:00.000Z" })];

function adjustDb(stock: Record<string, unknown>[] = [stockRow("AB-1", "MAIN", 10), stockRow("AB-1", "Q-1", 3)]): FakeDb {
  return new FakeDb()
    .on(/FROM warehouses WHERE id = \$1 FOR UPDATE$/, () => [WAREHOUSE_ROW])
    .on(/FROM locations WHERE warehouse_id = \$1 AND code_key = ANY/, params => LOCATIONS.filter(row => (params[1] as string[]).includes(String(row.code_key))))
    .on(/FROM items WHERE .* FOR UPDATE$/, params => ((params[1] as string[]).includes("ab-1") ? [itemRow("AB-1", 10)] : []))
    .on(/FROM item_stock s JOIN unnest/, params => stock.filter(row => (params[1] as string[]).includes(String(row.location_id))))
    .on(/^INSERT INTO item_stock /, () => 1)
    .on(/^INSERT INTO stock_movements /, () => 1)
    .on(/^UPDATE items AS i SET quantity/, () => 1)
    .on(/^UPDATE warehouses SET stock_version/, () => [{ stock_version: 5 }])
    .on(/FROM webhook_subscriptions WHERE warehouse_id = \$1/);
}

async function refusal(work: Promise<unknown>): Promise<AppError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("the adjustment succeeded");
}

test("each reason records one movement under that reason", async () => {
  for (const reason of ADJUSTMENT_REASONS) {
    const db = adjustDb();
    const adjusted = await adjustStock(testDeps(db), WAREHOUSE, { sku: "AB-1", location: "main", delta: -2, reason });
    assert.deepEqual(adjusted, { sku: "AB-1", location: "MAIN", delta: -2, reason, quantity: 8, adjustedAt: NOW.toISOString() });
    assert.deepEqual(db.matching(/^INSERT INTO stock_movements /)[0].params, ["item-ab-1", MAIN_ID, -2, reason, null, NOW]);
  }
});

test("an adjustment in storage changes the item quantity and raises the stock version", async () => {
  const db = adjustDb();
  await adjustStock(testDeps(db), WAREHOUSE, { sku: "AB-1", location: "MAIN", delta: 5, reason: "found" });
  assert.deepEqual(db.matching(/^INSERT INTO item_stock /)[0].params, ["item-ab-1", MAIN_ID, 15, NOW]);
  assert.deepEqual(db.matching(/^UPDATE items AS i SET quantity/)[0].params, [["item-ab-1"], [5], NOW]);
  assert.equal(db.matching(/^UPDATE warehouses SET stock_version/).length, 1);
  assert.deepEqual(db.matching(/FROM webhook_subscriptions/)[0].params, [WAREHOUSE.id, "stock.adjusted"]);
});

test("an adjustment in quarantine leaves the item quantity alone", async () => {
  const db = adjustDb();
  const adjusted = await adjustStock(testDeps(db), WAREHOUSE, { sku: "AB-1", location: "Q-1", delta: -3, reason: "damaged" });
  assert.equal(adjusted.quantity, 0);
  assert.deepEqual(db.matching(/^INSERT INTO item_stock /)[0].params, ["item-ab-1", locationId("Q-1"), 0, NOW]);
  assert.equal(db.matching(/^UPDATE items AS i SET quantity/).length, 0);
  assert.equal(db.matching(/^UPDATE warehouses SET stock_version/).length, 1);
});

test("an adjustment that would leave fewer than no units is refused with what the location holds", async () => {
  const db = adjustDb();
  const error = await refusal(adjustStock(testDeps(db), WAREHOUSE, { sku: "AB-1", location: "Q-1", delta: -4, reason: "damaged" }));
  assert.equal(error.code, "insufficient_stock");
  assert.deepEqual(error.details, { available: 3 });
  assert.equal(db.matching(/^INSERT|^UPDATE/).length, 0);
});

test("an adjustment may bring a location to exactly no units or exactly a million", async () => {
  const empty = await adjustStock(testDeps(adjustDb()), WAREHOUSE, { sku: "AB-1", location: "MAIN", delta: -10, reason: "correction" });
  assert.equal(empty.quantity, 0);
  const full = await adjustStock(testDeps(adjustDb()), WAREHOUSE, { sku: "AB-1", location: "MAIN", delta: 999_990, reason: "found" });
  assert.equal(full.quantity, 1_000_000);
});

test("an adjustment above a million units at the location is refused", async () => {
  const error = await refusal(adjustStock(testDeps(adjustDb()), WAREHOUSE, { sku: "AB-1", location: "MAIN", delta: 999_991, reason: "found" }));
  assert.equal(error.code, "bad_request");
});

test("an adjustment at a location the item never used starts from no units", async () => {
  const db = adjustDb([]);
  const adjusted = await adjustStock(testDeps(db), WAREHOUSE, { sku: "AB-1", location: "Q-1", delta: 2, reason: "found" });
  assert.equal(adjusted.quantity, 2);
});

test("an adjustment at an archived or unknown location, or of an unknown item, is refused", async () => {
  assert.equal((await refusal(adjustStock(testDeps(adjustDb()), WAREHOUSE, { sku: "AB-1", location: "OLD", delta: 1, reason: "found" }))).code, "location_archived");
  assert.equal((await refusal(adjustStock(testDeps(adjustDb()), WAREHOUSE, { sku: "AB-1", location: "Z-9", delta: 1, reason: "found" }))).code, "not_found");
  assert.equal((await refusal(adjustStock(testDeps(adjustDb()), WAREHOUSE, { sku: "AB-9", location: "MAIN", delta: 1, reason: "found" }))).code, "not_found");
});

test("isAdjustmentReason accepts only the three reasons", () => {
  assert.deepEqual(ADJUSTMENT_REASONS, ["damaged", "found", "correction"]);
  assert.equal(isAdjustmentReason("found"), true);
  assert.equal(isAdjustmentReason("move"), false);
  assert.equal(isAdjustmentReason("import"), false);
  assert.equal(isAdjustmentReason(null), false);
});
