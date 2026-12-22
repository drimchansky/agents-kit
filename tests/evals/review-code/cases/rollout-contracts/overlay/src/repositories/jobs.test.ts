import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { NOW } from "../testing/fixtures.ts";
import { enqueue, enqueueMany, pendingPayloadValues, releaseExpired } from "./jobs.ts";

test("enqueue writes one job with its payload as JSON", async () => {
  const db = new FakeDb().on(/^INSERT INTO jobs /, () => 1);
  await enqueue(db, { id: "job-1", kind: "place_stock", payload: { warehouseId: "w-1" }, runAt: NOW });
  assert.equal(db.calls[0].text, "INSERT INTO jobs (id, kind, payload, run_at) VALUES ($1, $2, $3, $4)");
  assert.deepEqual(db.calls[0].params, ["job-1", "place_stock", '{"warehouseId":"w-1"}', NOW]);
});

test("enqueueMany writes every job in one statement and sends nothing for none", async () => {
  const db = new FakeDb().on(/^INSERT INTO jobs /, params => params.length / 4);
  const queued = await enqueueMany(db, [
    { id: "job-1", kind: "place_stock", payload: { warehouseId: "w-1" }, runAt: NOW },
    { id: "job-2", kind: "place_stock", payload: { warehouseId: "w-2" }, runAt: NOW },
  ]);
  assert.equal(queued, 2);
  assert.equal(db.calls[0].text, "INSERT INTO jobs (id, kind, payload, run_at) VALUES ($1, $2, $3, $4), ($5, $6, $7, $8)");
  assert.deepEqual(db.calls[0].params.slice(4), ["job-2", "place_stock", '{"warehouseId":"w-2"}', NOW]);

  assert.equal(await enqueueMany(db, []), 0);
  assert.equal(db.calls.length, 1);
});

test("pendingPayloadValues reads one payload field of the queued and running jobs of a kind", async () => {
  const db = new FakeDb().on(/^SELECT DISTINCT payload ->> \$2 AS value FROM jobs WHERE kind = \$1 AND status IN \('queued', 'running'\)$/, () => [
    { value: "w-1" },
    { value: null },
  ]);
  assert.deepEqual([...(await pendingPayloadValues(db, "place_stock", "warehouseId"))], ["w-1"]);
  assert.deepEqual(db.calls[0].params, ["place_stock", "warehouseId"]);
});

test("releaseExpired requeues a job with attempts left and marks one at the limit dead", async () => {
  const db = new FakeDb().on(/^UPDATE jobs /, () => 2);
  assert.equal(await releaseExpired(db, 5), 2);
  assert.equal(
    db.calls[0].text,
    "UPDATE jobs SET status = CASE WHEN attempts >= $1 THEN 'dead' ELSE 'queued' END, " +
      "locked_by = NULL, locked_until = NULL, last_error = CASE WHEN attempts >= $1 THEN $2 ELSE last_error END " +
      "WHERE status = 'running' AND locked_until < now()",
  );
  assert.deepEqual(db.calls[0].params, [5, "the lease ran out on the last attempt"]);
});
