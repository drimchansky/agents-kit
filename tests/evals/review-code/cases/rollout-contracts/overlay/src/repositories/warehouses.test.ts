import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { MAIN_ID, UNPLACED, UNPLACED_ROW, WAREHOUSE, WAREHOUSE_ROW } from "../testing/fixtures.ts";
import { bumpStockVersion, findByCode, findById, listUnplacedIds, lockById, setDefaultLocation } from "./warehouses.ts";

test("reads a warehouse with its default location, or none before its stock is placed", async () => {
  const db = new FakeDb().on(/FROM warehouses WHERE code = \$1$/, params => (params[0] === "north" ? [WAREHOUSE_ROW] : [UNPLACED_ROW]));
  assert.deepEqual(await findByCode(db, " North "), WAREHOUSE);
  assert.deepEqual(await findByCode(db, "south"), UNPLACED);
  assert.match(db.calls[0].text, /^SELECT id, code, name, stock_version, default_location_id FROM warehouses/);
  assert.deepEqual(db.calls[0].params, ["north"]);
});

test("findById reads and lockById locks one warehouse", async () => {
  const db = new FakeDb().on(/FROM warehouses WHERE id = \$1/, () => [WAREHOUSE_ROW]);
  assert.deepEqual(await findById(db, WAREHOUSE.id), WAREHOUSE);
  assert.deepEqual(await lockById(db, WAREHOUSE.id), WAREHOUSE);
  assert.match(db.calls[1].text, /WHERE id = \$1 FOR UPDATE$/);

  const none = new FakeDb().on(/FROM warehouses/);
  assert.equal(await lockById(none, WAREHOUSE.id), null);
});

test("listUnplacedIds lists the warehouses that have no default location", async () => {
  const db = new FakeDb().on(/^SELECT id FROM warehouses WHERE default_location_id IS NULL ORDER BY id$/, () => [{ id: "w-1" }, { id: "w-2" }]);
  assert.deepEqual(await listUnplacedIds(db), ["w-1", "w-2"]);
});

test("setDefaultLocation records the default location and refuses a warehouse that is gone", async () => {
  const db = new FakeDb().on(/^UPDATE warehouses SET default_location_id = \$2 WHERE id = \$1$/, () => 1);
  await setDefaultLocation(db, WAREHOUSE.id, MAIN_ID);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, MAIN_ID]);

  const gone = new FakeDb().on(/^UPDATE warehouses/, () => 0);
  await assert.rejects(setDefaultLocation(gone, WAREHOUSE.id, MAIN_ID), /disappeared while its stock was placed/);
});

test("bumpStockVersion returns the new version", async () => {
  const db = new FakeDb().on(/^UPDATE warehouses SET stock_version/, () => [{ stock_version: 5 }]);
  assert.equal(await bumpStockVersion(db, WAREHOUSE.id), 5);
  const gone = new FakeDb().on(/^UPDATE warehouses SET stock_version/);
  await assert.rejects(bumpStockVersion(gone, WAREHOUSE.id), /disappeared while its stock changed/);
});
