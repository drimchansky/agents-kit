import assert from "node:assert/strict";
import { test } from "node:test";
import type { Job } from "../domain/types.ts";
import { FakeDb } from "../testing/fake-db.ts";
import { IMPORT_ID, UNPLACED_ROW, WAREHOUSE, WAREHOUSE_ROW, importDbRow, testDeps } from "../testing/fixtures.ts";
import { jobHandlers } from "./handlers.ts";
import { MAX_ATTEMPTS } from "./worker.ts";

function job(kind: string, payload: Record<string, unknown>, attempts = 1): Job {
  return { id: "job-1", kind, payload, status: "running", attempts, runAt: "2026-03-02T09:29:00.000Z", lockedBy: "worker-a", lockedUntil: null };
}

const LOCK_TIMEOUT = new Error("canceling statement due to lock timeout");

const SUBSCRIPTION_ROW = {
  id: "sub-1",
  warehouse_id: WAREHOUSE.id,
  url: "https://sub-1.example/hook",
  secret: "s",
  events: ["import.failed"],
  failure_count: 0,
  disabled_until: null,
};

function stuckApplyDb(status = "confirmed"): FakeDb {
  const importRow = importDbRow({ status });
  return new FakeDb()
    .on(/FROM imports WHERE id = \$1 FOR UPDATE$/, () => [importRow])
    .on(/FROM warehouses WHERE id = \$1 FOR UPDATE$/, () => {
      throw LOCK_TIMEOUT;
    })
    .on(/FROM warehouses WHERE id = \$1$/, () => [WAREHOUSE_ROW])
    .on(/^UPDATE imports SET status = 'failed'/, params => [{ ...importRow, status: "failed", error: params[1] }])
    .on(/FROM webhook_subscriptions WHERE warehouse_id = \$1/, () => [SUBSCRIPTION_ROW])
    .on(/^INSERT INTO webhook_deliveries /, () => 1)
    .on(/^INSERT INTO jobs /, () => 1);
}

async function applyError(db: FakeDb, attempts: number, deps = testDeps(db)): Promise<unknown> {
  const handler = jobHandlers(deps).apply_import;
  return handler(job("apply_import", { importId: IMPORT_ID }, attempts), new AbortController().signal).then(
    () => undefined,
    error => error,
  );
}

test("apply_import fails the import and tells subscribers when its last attempt fails", async () => {
  const db = stuckApplyDb();
  assert.equal(await applyError(db, MAX_ATTEMPTS), LOCK_TIMEOUT);

  const updates = db.matching(/^UPDATE imports/);
  assert.equal(updates.length, 1, "the import stays confirmed");
  const [id, reason] = updates[0].params;
  assert.equal(id, IMPORT_ID);
  assert.match(String(reason), /upload the count again$/);

  const deliveries = db.matching(/^INSERT INTO webhook_deliveries /);
  assert.equal(deliveries.length, 1);
  assert.deepEqual(deliveries[0].params.slice(1), [
    "sub-1",
    "import.failed",
    JSON.stringify({ importId: IMPORT_ID, warehouse: WAREHOUSE.code, reason }),
  ]);
  assert.deepEqual(
    db.matching(/^(BEGIN|COMMIT|ROLLBACK)$/).map(call => call.text),
    ["BEGIN", "ROLLBACK", "BEGIN", "COMMIT"],
  );
});

test("apply_import leaves the import confirmed while attempts remain", async () => {
  const db = stuckApplyDb();
  assert.equal(await applyError(db, MAX_ATTEMPTS - 1), LOCK_TIMEOUT);
  assert.equal(db.matching(/^UPDATE imports|webhook_/).length, 0);
});

test("apply_import reports the apply error even when the import cannot be marked failed", async () => {
  const db = new FakeDb().on(/FROM imports WHERE id = \$1 FOR UPDATE$/, () => {
    throw db.matching(/FROM imports/).length === 1 ? LOCK_TIMEOUT : new Error("connection terminated");
  });
  const deps = testDeps(db);
  assert.equal(await applyError(db, MAX_ATTEMPTS, deps), LOCK_TIMEOUT);
  assert.deepEqual(deps.logged, [{ event: "import.settle_failed", fields: { id: IMPORT_ID, error: "Error: connection terminated" } }]);
});

test("apply_import changes an import on its last attempt only if it is still confirmed", async () => {
  const db = stuckApplyDb("previewed");
  assert.match(String(await applyError(db, MAX_ATTEMPTS)), /is previewed, not confirmed/);
  assert.equal(db.matching(/^UPDATE imports|webhook_/).length, 0);
});

test("apply_import refuses a payload without an import id", async () => {
  const db = new FakeDb();
  const handler = jobHandlers(testDeps(db)).apply_import;
  await assert.rejects(handler(job("apply_import", {}, MAX_ATTEMPTS), new AbortController().signal), /the job payload needs "importId"/);
  assert.equal(db.calls.length, 0);
});

test("the worker knows how to apply imports, deliver webhooks, and place stock", () => {
  assert.deepEqual(Object.keys(jobHandlers(testDeps(new FakeDb()))).sort(), ["apply_import", "deliver_webhook", "place_stock"]);
});

test("place_stock places the warehouse named in its payload", async () => {
  const db = new FakeDb()
    .on(/FROM warehouses WHERE id = \$1 FOR UPDATE$/, () => [UNPLACED_ROW])
    .on(/^INSERT INTO locations /, () => 1)
    .on(/^INSERT INTO item_stock /, () => 2)
    .on(/^UPDATE warehouses SET default_location_id /, () => 1);
  const signal = new AbortController().signal;
  await jobHandlers(testDeps(db)).place_stock(job("place_stock", { warehouseId: WAREHOUSE.id }), signal);
  assert.deepEqual(db.calls[1].params, [WAREHOUSE.id]);
  assert.equal(db.matching(/^UPDATE warehouses SET default_location_id /).length, 1);
  assert.equal(db.calls.at(-1)?.text, "COMMIT");
});

test("a handler refuses a payload without the id it needs", async () => {
  const handlers = jobHandlers(testDeps(new FakeDb()));
  const signal = new AbortController().signal;
  await assert.rejects(handlers.place_stock(job("place_stock", {}), signal), /the job payload needs "warehouseId"/);
  await assert.rejects(handlers.apply_import(job("apply_import", { importId: "" }), signal), /the job payload needs "importId"/);
  await assert.rejects(handlers.deliver_webhook(job("deliver_webhook", { deliveryId: 7 }), signal), /the job payload needs "deliveryId"/);
});
