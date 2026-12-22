import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { NOW } from "../testing/fixtures.ts";
import { enqueue, enqueueMany, releaseExpired } from "./jobs.ts";

function job(id: string, deliveryId: string) {
  return { id, kind: "deliver_webhook", payload: { deliveryId }, runAt: NOW };
}

test("enqueue queues one job", async () => {
  const db = new FakeDb().on(/^INSERT INTO jobs /, () => 1);
  await enqueue(db, job("job-1", "del-1"));
  assert.deepEqual(db.calls[0].params, ["job-1", "deliver_webhook", JSON.stringify({ deliveryId: "del-1" }), NOW]);
});

test("enqueueMany queues every job in one statement", async () => {
  const db = new FakeDb().on(/^INSERT INTO jobs /, params => params.length / 4);
  assert.equal(await enqueueMany(db, [job("job-1", "del-1"), job("job-2", "del-2")]), 2);
  assert.equal(db.calls.length, 1);
  assert.match(db.calls[0].text, /^INSERT INTO jobs \(id, kind, payload, run_at\) VALUES \(\$1, \$2, \$3, \$4\), \(\$5, \$6, \$7, \$8\)$/);
  assert.deepEqual(db.calls[0].params.slice(4), ["job-2", "deliver_webhook", JSON.stringify({ deliveryId: "del-2" }), NOW]);
});

test("enqueueMany sends nothing for no jobs", async () => {
  const db = new FakeDb();
  assert.equal(await enqueueMany(db, []), 0);
  assert.equal(db.calls.length, 0);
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
