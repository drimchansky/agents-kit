import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import { FakeDb } from "../testing/fake-db.ts";
import { WAREHOUSE } from "../testing/fixtures.ts";
import { itemStockOf, totals } from "./view.ts";

test("totals counts storage bins as the quantity and quarantine bins apart", () => {
  assert.deepEqual(
    totals([
      { location: "A-01", kind: "storage", quantity: 4 },
      { location: "MAIN", kind: "storage", quantity: 6 },
      { location: "Q-1", kind: "quarantine", quantity: 2 },
    ]),
    { quantity: 10, quarantined: 2 },
  );
  assert.deepEqual(totals([]), { quantity: 0, quarantined: 0 });
});

test("an item's stock lists its bins and sums them from the same read", async () => {
  const db = new FakeDb().on(/FROM items i LEFT JOIN item_stock s/, () => [
    { sku: "AB-1", name: "Tape", location: "A-01", kind: "storage", quantity: 4 },
    { sku: "AB-1", name: "Tape", location: "Q-1", kind: "quarantine", quantity: 2 },
  ]);
  assert.deepEqual(await itemStockOf(db, WAREHOUSE, " ab-1 "), {
    sku: "AB-1",
    name: "Tape",
    quantity: 4,
    quarantined: 2,
    bins: [
      { location: "A-01", kind: "storage", quantity: 4 },
      { location: "Q-1", kind: "quarantine", quantity: 2 },
    ],
  });
  assert.equal(db.calls.length, 1);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, "ab-1"]);
});

test("an unknown item is not found", async () => {
  const db = new FakeDb().on(/FROM items i/);
  await assert.rejects(itemStockOf(db, WAREHOUSE, "AB-9"), (error: unknown) => error instanceof AppError && error.code === "not_found");
});

test("an item that no location holds has no bins and no units", async () => {
  const db = new FakeDb().on(/FROM items i LEFT JOIN item_stock s/, () => [{ sku: "AB-2", name: "Box", location: null, kind: null, quantity: null }]);
  assert.deepEqual(await itemStockOf(db, WAREHOUSE, "AB-2"), { sku: "AB-2", name: "Box", quantity: 0, quarantined: 0, bins: [] });
});

test("an item held only in quarantine has no units that can be picked", async () => {
  const db = new FakeDb().on(/FROM items i LEFT JOIN item_stock s/, () => [
    { sku: "AB-3", name: "Gloves", location: "Q-1", kind: "quarantine", quantity: 5 },
    { sku: "AB-3", name: "Gloves", location: "Q-2", kind: "quarantine", quantity: 1 },
  ]);
  const stock = await itemStockOf(db, WAREHOUSE, "AB-3");
  assert.deepEqual({ quantity: stock.quantity, quarantined: stock.quarantined, bins: stock.bins.length }, { quantity: 0, quarantined: 6, bins: 2 });
});
