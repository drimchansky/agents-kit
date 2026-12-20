import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { NOW } from "../testing/fixtures.ts";
import { insertMany, unitsRemovedSince } from "./movements.ts";

test("insertMany writes one row per movement", async () => {
  const db = new FakeDb().on(/^INSERT INTO stock_movements /, () => 2);
  const written = await insertMany(db, [
    { itemId: "i1", delta: -3, reason: "import", importId: "imp-1", occurredAt: NOW },
    { itemId: "i2", delta: 8, reason: "import", importId: "imp-1", occurredAt: NOW },
  ]);
  assert.equal(written, 2);
  assert.deepEqual(db.calls[0].params, ["i1", -3, "import", "imp-1", NOW, "i2", 8, "import", "imp-1", NOW]);
});

test("unitsRemovedSince totals the units taken out of an item since a time", async () => {
  const db = new FakeDb().on(/FROM stock_movements/, () => [{ units: 42 }]);
  assert.equal(await unitsRemovedSince(db, "i1", NOW), 42);
  assert.match(db.calls[0].text, /WHERE item_id = \$1 AND delta < 0 AND occurred_at >= \$2$/);
  assert.deepEqual(db.calls[0].params, ["i1", NOW]);
});

test("unitsRemovedSince is zero for an item that never moved", async () => {
  const db = new FakeDb().on(/FROM stock_movements/, () => [{ units: 0 }]);
  assert.equal(await unitsRemovedSince(db, "i9", NOW), 0);
});
