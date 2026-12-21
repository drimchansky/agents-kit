import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { IMPORT_ID, NOW, WAREHOUSE, testDeps } from "../testing/fixtures.ts";
import { EVENTS, emit, isEventName } from "./events.ts";

function subscriptionRow(id: string): Record<string, unknown> {
  return { id, warehouse_id: WAREHOUSE.id, url: `https://${id}.example/hook`, secret: "s", events: ["import.applied"], failure_count: 0, disabled_until: null };
}

test("emit stores a delivery and queues a job for each subscription", async () => {
  const db = new FakeDb()
    .on(/FROM webhook_subscriptions WHERE warehouse_id = \$1 AND \$2 = ANY\(events\)/, () => [subscriptionRow("sub-1"), subscriptionRow("sub-2")])
    .on(/^INSERT INTO webhook_deliveries /, () => 1)
    .on(/^INSERT INTO jobs /, () => 1);
  const count = await emit(db, testDeps(db), WAREHOUSE.id, "import.applied", { importId: IMPORT_ID });

  assert.equal(count, 2);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, "import.applied"]);
  assert.deepEqual(
    db.matching(/^INSERT INTO webhook_deliveries /).map(call => call.params),
    [
      ["id-1", "sub-1", "import.applied", JSON.stringify({ importId: IMPORT_ID })],
      ["id-3", "sub-2", "import.applied", JSON.stringify({ importId: IMPORT_ID })],
    ],
  );
  assert.deepEqual(
    db.matching(/^INSERT INTO jobs /).map(call => call.params),
    [
      ["id-2", "deliver_webhook", JSON.stringify({ deliveryId: "id-1" }), NOW],
      ["id-4", "deliver_webhook", JSON.stringify({ deliveryId: "id-3" }), NOW],
    ],
  );
});

test("emit sends stock events with the data a subscriber is told to expect", async () => {
  const db = new FakeDb()
    .on(/FROM webhook_subscriptions/, () => [subscriptionRow("sub-1")])
    .on(/^INSERT INTO webhook_deliveries /, () => 1)
    .on(/^INSERT INTO jobs /, () => 1);
  const data = { warehouse: "north", sku: "AB-1", location: "Q-1", delta: -2, reason: "damaged" };
  assert.equal(await emit(db, testDeps(db), WAREHOUSE.id, "stock.adjusted", data), 1);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, "stock.adjusted"]);
  assert.deepEqual(db.matching(/^INSERT INTO webhook_deliveries /)[0].params.slice(2), ["stock.adjusted", JSON.stringify(data)]);
});

test("emit queues nothing when nobody subscribed", async () => {
  const db = new FakeDb().on(/FROM webhook_subscriptions/);
  assert.equal(await emit(db, testDeps(db), WAREHOUSE.id, "import.failed", {}), 0);
  assert.equal(db.calls.length, 1);
});

test("isEventName accepts only known events", () => {
  assert.deepEqual(EVENTS, ["import.applied", "import.failed", "stock.moved", "stock.adjusted"]);
  assert.equal(isEventName("import.applied"), true);
  assert.equal(isEventName("stock.moved"), true);
  assert.equal(isEventName("stock.adjusted"), true);
  assert.equal(isEventName("import.deleted"), false);
  assert.equal(isEventName(7), false);
});
