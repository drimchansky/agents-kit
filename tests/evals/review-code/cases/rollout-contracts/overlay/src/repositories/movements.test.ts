import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { IMPORT_ID, MAIN_ID, NOW, WAREHOUSE, locationId } from "../testing/fixtures.ts";
import { insertMany, listAtLocation } from "./movements.ts";

function movementRow(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, sku: "AB-1", delta: -2, reason: "move", location: "A-01", import_id: null, occurred_at: "2026-03-01T12:00:00.000Z", ...extra };
}

test("insertMany records the location of every movement", async () => {
  const db = new FakeDb().on(/^INSERT INTO stock_movements /, params => params.length / 6);
  await insertMany(db, [
    { itemId: "item-ab-1", locationId: MAIN_ID, delta: -2, reason: "move", importId: null, occurredAt: NOW },
    { itemId: "item-ab-1", locationId: locationId("A-01"), delta: 2, reason: "move", importId: null, occurredAt: NOW },
  ]);
  assert.match(db.calls[0].text, /^INSERT INTO stock_movements \(item_id, location_id, delta, reason, import_id, occurred_at\) VALUES /);
  assert.deepEqual(db.calls[0].params, ["item-ab-1", MAIN_ID, -2, "move", null, NOW, "item-ab-1", locationId("A-01"), 2, "move", null, NOW]);
});

test("listAtLocation reads newest first by keyset on the movement id", async () => {
  const db = new FakeDb().on(/FROM stock_movements m/, () => [movementRow("41"), movementRow("40", { delta: 6, reason: "import", import_id: IMPORT_ID })]);
  const listed = await listAtLocation(db, WAREHOUSE.id, { locationId: locationId("A-01"), withUnplaced: false, beforeId: "42", limit: 3 });
  assert.deepEqual(listed, [
    { id: "41", sku: "AB-1", delta: -2, reason: "move", location: "A-01", importId: null, occurredAt: "2026-03-01T12:00:00.000Z" },
    { id: "40", sku: "AB-1", delta: 6, reason: "import", location: "A-01", importId: IMPORT_ID, occurredAt: "2026-03-01T12:00:00.000Z" },
  ]);
  assert.match(db.calls[0].text, /AND \(\$4::bigint IS NULL OR m\.id < \$4\) ORDER BY m\.id DESC LIMIT \$5$/);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, locationId("A-01"), false, "42", 3]);
});

test("listAtLocation shows movements recorded before locations existed without a location", async () => {
  const db = new FakeDb().on(/FROM stock_movements m/, () => [movementRow("12", { location: null, delta: 30, reason: "import", import_id: IMPORT_ID })]);
  const listed = await listAtLocation(db, WAREHOUSE.id, { locationId: MAIN_ID, withUnplaced: true, beforeId: null, limit: 51 });
  assert.equal(listed[0].location, null);
  assert.match(db.calls[0].text, /LEFT JOIN locations l ON l\.id = m\.location_id/);
  assert.match(db.calls[0].text, /\(m\.location_id = \$2 OR \(\$3::boolean AND m\.location_id IS NULL\)\)/);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, MAIN_ID, true, null, 51]);
});

test("listAtLocation turns a numeric id into text", async () => {
  const db = new FakeDb().on(/FROM stock_movements m/, () => [{ ...movementRow("0"), id: 7 }]);
  const [movement] = await listAtLocation(db, WAREHOUSE.id, { locationId: MAIN_ID, withUnplaced: true, beforeId: null, limit: 1 });
  assert.equal(movement.id, "7");
});
