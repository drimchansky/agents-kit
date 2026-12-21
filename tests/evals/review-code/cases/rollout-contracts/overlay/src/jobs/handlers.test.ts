import assert from "node:assert/strict";
import { test } from "node:test";
import type { Job } from "../domain/types.ts";
import { FakeDb } from "../testing/fake-db.ts";
import { UNPLACED_ROW, WAREHOUSE, testDeps } from "../testing/fixtures.ts";
import { jobHandlers } from "./handlers.ts";

function job(kind: string, payload: Record<string, unknown>): Job {
  return { id: "job-1", kind, payload, status: "running", attempts: 1, runAt: "2026-03-02T09:29:00.000Z", lockedBy: "worker-a", lockedUntil: null };
}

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
