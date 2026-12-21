import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import { FakeDb } from "../testing/fake-db.ts";
import { MAIN_ID, NOW, UNPLACED, UNPLACED_ROW, WAREHOUSE, WAREHOUSE_ROW, testDeps } from "../testing/fixtures.ts";
import { PLACE_STOCK_JOB, ensurePlaced, placeStock, queuePlacements } from "./placement.ts";

function placementDb(insertedLocation = 1, placedItems = 3): FakeDb {
  return new FakeDb()
    .on(/FROM warehouses WHERE id = \$1 FOR UPDATE$/, () => [UNPLACED_ROW])
    .on(/^INSERT INTO locations /, () => insertedLocation)
    .on(/^INSERT INTO item_stock /, () => placedItems)
    .on(/^UPDATE warehouses SET default_location_id /, () => 1);
}

test("placing a warehouse adds MAIN and copies every stocked item into it with one statement", async () => {
  const db = placementDb();
  assert.equal(await ensurePlaced(db, UNPLACED, testDeps(db)), "id-1");

  assert.deepEqual(
    db.calls.map(call => call.text.split(" ").slice(0, 3).join(" ")),
    ["INSERT INTO locations", "INSERT INTO item_stock", "UPDATE warehouses SET"],
  );
  assert.deepEqual(db.calls[0].params, ["id-1", WAREHOUSE.id, "MAIN", "main", "storage", null, NOW.toISOString()]);
  assert.match(db.calls[1].text, /SELECT id, \$2, quantity, \$3 FROM items WHERE warehouse_id = \$1 AND quantity > 0$/);
  assert.deepEqual(db.calls[1].params, [WAREHOUSE.id, "id-1", NOW]);
  assert.deepEqual(db.calls[2].params, [WAREHOUSE.id, "id-1"]);
});

test("placing a warehouse that is already placed returns its default location and writes nothing", async () => {
  const db = new FakeDb();
  assert.equal(await ensurePlaced(db, WAREHOUSE, testDeps(db)), MAIN_ID);
  assert.equal(db.calls.length, 0);
});

test("placing an empty warehouse still gives it a default location", async () => {
  const db = placementDb(1, 0);
  assert.equal(await ensurePlaced(db, UNPLACED, testDeps(db)), "id-1");
  assert.equal(db.matching(/^UPDATE warehouses SET default_location_id /).length, 1);
});

test("placing stock changes no quantity and leaves the stock version alone", async () => {
  const db = placementDb();
  await ensurePlaced(db, UNPLACED, testDeps(db));
  assert.equal(db.matching(/UPDATE items|stock_version|stock_movements/).length, 0);
});

test("placing refuses a warehouse that already has a MAIN location without a default", async () => {
  const db = placementDb(0);
  await assert.rejects(ensurePlaced(db, UNPLACED, testDeps(db)), /already has a location MAIN but no default location/);
  assert.equal(db.matching(/^INSERT INTO item_stock /).length, 0);
});

test("the place_stock job locks the warehouse, places it, and is safe to run twice", async () => {
  const first = placementDb();
  assert.equal(await placeStock(testDeps(first), WAREHOUSE.id), "id-1");
  assert.deepEqual(
    first.calls.slice(0, 2).map(call => call.text),
    ["BEGIN", "SELECT id, code, name, stock_version, default_location_id FROM warehouses WHERE id = $1 FOR UPDATE"],
  );
  assert.equal(first.calls.at(-1)?.text, "COMMIT");

  const again = new FakeDb().on(/FROM warehouses WHERE id = \$1 FOR UPDATE$/, () => [WAREHOUSE_ROW]);
  assert.equal(await placeStock(testDeps(again), WAREHOUSE.id), MAIN_ID);
  assert.equal(again.matching(/^INSERT|^UPDATE/).length, 0);
});

test("the place_stock job refuses a warehouse that does not exist", async () => {
  const db = new FakeDb().on(/FROM warehouses WHERE id = \$1 FOR UPDATE$/);
  await assert.rejects(placeStock(testDeps(db), WAREHOUSE.id), (error: unknown) => error instanceof AppError && error.code === "not_found");
});

function queueDb(unplaced: readonly string[], pending: readonly string[]): FakeDb {
  return new FakeDb()
    .on(/^SELECT id FROM warehouses WHERE default_location_id IS NULL/, () => unplaced.map(id => ({ id })))
    .on(/^SELECT DISTINCT payload ->> \$2 AS value FROM jobs/, () => pending.map(value => ({ value })))
    .on(/^INSERT INTO jobs /, params => params.length / 4);
}

test("queuePlacements queues one job per unplaced warehouse in one statement", async () => {
  const db = queueDb(["w-1", "w-2"], []);
  assert.deepEqual(await queuePlacements(testDeps(db)), { queued: 2, unplaced: 2 });
  assert.deepEqual(db.matching(/FROM jobs/)[0].params, [PLACE_STOCK_JOB, "warehouseId"]);
  assert.deepEqual(db.matching(/^INSERT INTO jobs /)[0].params, [
    "id-1", PLACE_STOCK_JOB, '{"warehouseId":"w-1"}', NOW,
    "id-2", PLACE_STOCK_JOB, '{"warehouseId":"w-2"}', NOW,
  ]);
});

test("queuePlacements skips warehouses whose job is still queued or running", async () => {
  const db = queueDb(["w-1", "w-2", "w-3"], ["w-2"]);
  assert.deepEqual(await queuePlacements(testDeps(db)), { queued: 2, unplaced: 3 });
  assert.deepEqual(
    db.matching(/^INSERT INTO jobs /)[0].params.filter((_, index) => index % 4 === 2),
    ['{"warehouseId":"w-1"}', '{"warehouseId":"w-3"}'],
  );
});

test("queuePlacements reports nothing left once every warehouse is placed", async () => {
  const db = queueDb([], []);
  assert.deepEqual(await queuePlacements(testDeps(db)), { queued: 0, unplaced: 0 });
  assert.equal(db.matching(/^INSERT INTO jobs /).length, 0);
});
