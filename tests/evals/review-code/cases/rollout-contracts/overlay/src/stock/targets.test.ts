import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import { FakeDb } from "../testing/fake-db.ts";
import { WAREHOUSE, WAREHOUSE_ROW, itemRow, location } from "../testing/fixtures.ts";
import { lockItem, lockWarehouse, openLocation, storageUnits } from "./targets.ts";

function refusal(work: () => unknown): AppError {
  try {
    work();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("the call succeeded");
}

test("lockWarehouse locks the warehouse row by id and returns what it read", async () => {
  const db = new FakeDb().on(/FROM warehouses WHERE id = \$1 FOR UPDATE$/, () => [{ ...WAREHOUSE_ROW, stock_version: 9 }]);
  const locked = await lockWarehouse(db, WAREHOUSE);
  assert.equal(locked.stockVersion, 9);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id]);
});

test("lockWarehouse answers not_found for a warehouse that was removed", async () => {
  const db = new FakeDb().on(/FROM warehouses WHERE id = \$1 FOR UPDATE$/);
  await assert.rejects(lockWarehouse(db, WAREHOUSE), { code: "not_found", message: "warehouse north does not exist" });
});

test("lockItem locks one item by its normalized SKU", async () => {
  const db = new FakeDb().on(/FROM items WHERE warehouse_id = \$1 AND sku_key = ANY/, () => [itemRow("AB-1", 7)]);
  const item = await lockItem(db, WAREHOUSE, " ab-1 ");
  assert.equal(item.sku, "AB-1");
  assert.match(db.calls[0].text, /FOR UPDATE$/);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, ["ab-1"]]);
});

test("lockItem answers not_found with the SKU as it was asked for", async () => {
  const db = new FakeDb().on(/FROM items WHERE warehouse_id = \$1 AND sku_key = ANY/);
  await assert.rejects(lockItem(db, WAREHOUSE, "zz-9"), { code: "not_found", message: "item zz-9 does not exist in warehouse north" });
});

test("openLocation finds a location by code whatever its case", () => {
  const found = new Map([["a-01", location("A-01")]]);
  assert.equal(openLocation(found, " a-01 ").code, "A-01");
  assert.equal(openLocation(found, "A-01").code, "A-01");
});

test("openLocation refuses an unknown location and an archived one", () => {
  const found = new Map([["old", location("OLD", { archivedAt: "2026-02-20T10:00:00.000Z" })]]);
  const missing = refusal(() => openLocation(found, "A-09"));
  assert.equal(missing.code, "not_found");
  assert.equal(missing.message, "location A-09 does not exist");
  const archived = refusal(() => openLocation(found, "old"));
  assert.equal(archived.code, "location_archived");
  assert.equal(archived.message, "location OLD is archived");
});

test("storageUnits counts units in storage and none in quarantine", () => {
  assert.equal(storageUnits(location("A-01"), 12), 12);
  assert.equal(storageUnits(location("A-01"), -3), -3);
  assert.equal(storageUnits(location("Q-1", { kind: "quarantine" }), 12), 0);
  assert.equal(storageUnits(location("Q-1", { kind: "quarantine" }), -3), 0);
});
