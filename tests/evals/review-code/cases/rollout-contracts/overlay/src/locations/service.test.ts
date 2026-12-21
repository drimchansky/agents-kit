import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import { FakeDb } from "../testing/fake-db.ts";
import { NOW, WAREHOUSE, WAREHOUSE_ROW, locationRow, testDeps } from "../testing/fixtures.ts";
import { archiveLocation, createLocation, newLocation } from "./service.ts";

async function refusal(work: Promise<unknown>): Promise<AppError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("the call succeeded");
}

test("newLocation keeps the code as written, trimmed, and matches it by its lower-case key", () => {
  assert.deepEqual(newLocation(testDeps(new FakeDb()), WAREHOUSE, { code: " Cold-2 ", kind: "quarantine" }), {
    id: "id-1",
    warehouseId: WAREHOUSE.id,
    code: "Cold-2",
    codeKey: "cold-2",
    kind: "quarantine",
    archivedAt: null,
    createdAt: NOW.toISOString(),
  });
});

test("createLocation stores a new location", async () => {
  const db = new FakeDb().on(/^INSERT INTO locations /, () => 1);
  const created = await createLocation(testDeps(db), WAREHOUSE, { code: "A-01", kind: "storage" });
  assert.equal(created.code, "A-01");
  assert.deepEqual(db.calls[0].params.slice(1, 5), [WAREHOUSE.id, "A-01", "a-01", "storage"]);
});

test("createLocation refuses a code the warehouse already has, in any case", async () => {
  const db = new FakeDb().on(/^INSERT INTO locations /, () => 0);
  const error = await refusal(createLocation(testDeps(db), WAREHOUSE, { code: "main", kind: "storage" }));
  assert.equal(error.code, "conflict");
  assert.equal(error.message, "location main already exists in warehouse north");
});

function archiveDb(location: Record<string, unknown> | null, stocked = 0): FakeDb {
  return new FakeDb()
    .on(/FROM warehouses WHERE id = \$1 FOR UPDATE$/, () => [WAREHOUSE_ROW])
    .on(/FROM locations WHERE warehouse_id = \$1 AND code_key = \$2$/, () => (location ? [location] : []))
    .on(/FROM item_stock WHERE location_id = \$1 AND quantity > 0$/, () => [{ skus: stocked }])
    .on(/^UPDATE locations SET archived_at/, params => [{ ...location, archived_at: params[1] }]);
}

test("archiving an empty location stamps it under the warehouse lock", async () => {
  const db = archiveDb(locationRow("A-01"));
  const archived = await archiveLocation(testDeps(db), WAREHOUSE, "a-01");
  assert.equal(archived.archivedAt, NOW.toISOString());
  assert.deepEqual(
    db.calls.map(call => call.text.split(" ").slice(0, 2).join(" ")),
    ["BEGIN", "SELECT id,", "SELECT id,", "SELECT count(*)::integer", "UPDATE locations", "COMMIT"],
  );
  assert.match(db.calls[1].text, /FROM warehouses WHERE id = \$1 FOR UPDATE$/);
});

test("archiving a location that still holds stock is refused with how many items it holds", async () => {
  const db = archiveDb(locationRow("A-01"), 2);
  const error = await refusal(archiveLocation(testDeps(db), WAREHOUSE, "A-01"));
  assert.equal(error.code, "location_in_use");
  assert.deepEqual(error.details, { skus: 2 });
  assert.equal(db.matching(/^UPDATE/).length, 0);
});

test("the default location cannot be archived", async () => {
  const db = archiveDb(locationRow("MAIN"));
  const error = await refusal(archiveLocation(testDeps(db), WAREHOUSE, "MAIN"));
  assert.equal(error.code, "conflict");
  assert.equal(db.matching(/FROM item_stock|^UPDATE/).length, 0);
});

test("archiving an archived location returns it unchanged", async () => {
  const db = archiveDb(locationRow("A-01", { archived_at: "2026-02-20T10:00:00.000Z" }));
  const archived = await archiveLocation(testDeps(db), WAREHOUSE, "A-01");
  assert.equal(archived.archivedAt, "2026-02-20T10:00:00.000Z");
  assert.equal(db.matching(/FROM item_stock|^UPDATE/).length, 0);
});

test("archiving an unknown location is not found", async () => {
  assert.equal((await refusal(archiveLocation(testDeps(archiveDb(null)), WAREHOUSE, "Z-9"))).code, "not_found");
});
