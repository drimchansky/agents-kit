import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { IMPORT_ID, NOW, WAREHOUSE, testDeps } from "../testing/fixtures.ts";
import { emit, emitMany, isEventName } from "./events.ts";

function subscriptionRow(id: string): Record<string, unknown> {
  return { id, warehouse_id: WAREHOUSE.id, url: `https://${id}.example/hook`, secret: "s", events: ["import.applied"], failure_count: 0, disabled_until: null };
}

function fanOutDb(subscriptions: readonly string[]): FakeDb {
  return new FakeDb()
    .on(/FROM webhook_subscriptions WHERE warehouse_id = \$1 AND \$2 = ANY\(events\)/, () => subscriptions.map(subscriptionRow))
    .on(/^INSERT INTO webhook_deliveries /, params => params.length / 4)
    .on(/^INSERT INTO jobs /, params => params.length / 4);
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

test("emit queues nothing when nobody subscribed", async () => {
  const db = new FakeDb().on(/FROM webhook_subscriptions/);
  assert.equal(await emit(db, testDeps(db), WAREHOUSE.id, "import.failed", {}), 0);
  assert.equal(db.calls.length, 1);
});

test("emitMany stores a delivery and queues a job for each payload and subscription, one statement each", async () => {
  const db = fanOutDb(["sub-1", "sub-2"]);
  const low = [{ sku: "AB-2" }, { sku: "AB-3" }];
  const count = await emitMany(db, testDeps(db), WAREHOUSE.id, "item.low_stock", low);

  assert.equal(count, 4);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, "item.low_stock"]);
  const stored = db.matching(/^INSERT INTO webhook_deliveries /);
  assert.equal(stored.length, 1);
  assert.deepEqual(stored[0].params, [
    "id-1", "sub-1", "item.low_stock", JSON.stringify(low[0]),
    "id-2", "sub-2", "item.low_stock", JSON.stringify(low[0]),
    "id-3", "sub-1", "item.low_stock", JSON.stringify(low[1]),
    "id-4", "sub-2", "item.low_stock", JSON.stringify(low[1]),
  ]);
  const queued = db.matching(/^INSERT INTO jobs /);
  assert.equal(queued.length, 1);
  assert.deepEqual(
    [2, 6, 10, 14].map(index => queued[0].params[index]),
    ["id-1", "id-2", "id-3", "id-4"].map(deliveryId => JSON.stringify({ deliveryId })),
  );
});

test("emitMany reads no subscriptions for no payloads and stores nothing when nobody subscribed", async () => {
  const idle = fanOutDb(["sub-1"]);
  assert.equal(await emitMany(idle, testDeps(idle), WAREHOUSE.id, "item.low_stock", []), 0);
  assert.equal(idle.calls.length, 0);

  const unheard = fanOutDb([]);
  assert.equal(await emitMany(unheard, testDeps(unheard), WAREHOUSE.id, "item.low_stock", [{ sku: "AB-2" }]), 0);
  assert.equal(unheard.calls.length, 1);
});

test("isEventName accepts only known events", () => {
  assert.equal(isEventName("import.applied"), true);
  assert.equal(isEventName("item.low_stock"), true);
  assert.equal(isEventName("import.deleted"), false);
  assert.equal(isEventName(7), false);
});
