import assert from "node:assert/strict";
import { test } from "node:test";
import type { Transfer } from "../domain/types.ts";
import { FakeDb } from "../testing/fake-db.ts";
import { NOW, SOUTH, TRANSFER_ID, WAREHOUSE, transferRow } from "../testing/fixtures.ts";
import {
  claimOverdue,
  findById,
  findByReference,
  insert,
  listPage,
  lockById,
  markCancelled,
  markFailed,
  markInTransit,
  markReceived,
  markReceiving,
  markReturned,
} from "./transfers.ts";

const TRANSFER: Transfer = {
  id: TRANSFER_ID,
  sourceId: WAREHOUSE.id,
  destinationId: SOUTH.id,
  status: "requested",
  reference: null,
  lineCount: 2,
  units: 12,
  receivedUnits: null,
  createdBy: "dana",
  createdAt: "2026-03-02T09:00:00.000Z",
  dispatchedAt: null,
  dueAt: null,
  closedAt: null,
  error: null,
};

test("a row maps to a transfer, with timestamps as ISO text", async () => {
  const db = new FakeDb().on(/FROM transfers WHERE id = \$1$/, () => [
    transferRow({ status: "in_transit", dispatched_at: new Date("2026-03-02T09:30:00.000Z"), due_at: "2026-03-16T09:30:00Z" }),
  ]);
  assert.deepEqual(await findById(db, TRANSFER_ID), {
    ...TRANSFER,
    status: "in_transit",
    dispatchedAt: "2026-03-02T09:30:00.000Z",
    dueAt: "2026-03-16T09:30:00.000Z",
  });
  assert.equal(await findById(new FakeDb().on(/FROM transfers/), TRANSFER_ID), null);
});

test("insert leaves a row alone when the source already used the reference", async () => {
  const db = new FakeDb().on(/^INSERT INTO transfers /, params => (params[4] === "PO-1" ? 0 : 1));
  assert.equal(await insert(db, TRANSFER), true);
  assert.equal(await insert(db, { ...TRANSFER, reference: "PO-1" }), false);
  assert.match(db.calls[0].text, /ON CONFLICT \(source_id, reference\) WHERE reference IS NOT NULL DO NOTHING$/);
  assert.deepEqual(db.calls[0].params, [TRANSFER_ID, WAREHOUSE.id, SOUTH.id, "requested", null, 2, 12, "dana", "2026-03-02T09:00:00.000Z"]);
});

test("a reference is looked up within its source warehouse", async () => {
  const db = new FakeDb().on(/FROM transfers WHERE source_id = \$1 AND reference = \$2$/, () => [transferRow({ reference: "PO-1" })]);
  assert.equal((await findByReference(db, WAREHOUSE.id, "PO-1"))?.reference, "PO-1");
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, "PO-1"]);
});

test("lockById locks the transfer's row", async () => {
  const db = new FakeDb().on(/FROM transfers WHERE id = \$1 FOR UPDATE$/, () => [transferRow()]);
  assert.equal((await lockById(db, TRANSFER_ID))?.id, TRANSFER_ID);
});

test("listPage reads newest first by keyset on the side asked for", async () => {
  const db = new FakeDb().on(/FROM transfers WHERE/, () => [transferRow()]);
  await listPage(db, WAREHOUSE.id, "outgoing", null, 26);
  await listPage(db, SOUTH.id, "incoming", { createdAt: "2026-03-02T09:00:00.000Z", id: TRANSFER_ID }, 26);

  assert.match(db.calls[0].text, /WHERE source_id = \$1 AND /);
  assert.match(db.calls[0].text, /\(created_at, id\) < \(\$2::timestamptz, \$3::uuid\)\) ORDER BY created_at DESC, id DESC LIMIT \$4$/);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, null, null, 26]);
  assert.match(db.calls[1].text, /WHERE destination_id = \$1 AND /);
  assert.deepEqual(db.calls[1].params, [SOUTH.id, "2026-03-02T09:00:00.000Z", TRANSFER_ID, 26]);
});

test("claimOverdue takes transfers in transit past their due time, oldest first, and skips locked rows", async () => {
  const db = new FakeDb().on(/FROM transfers WHERE status = 'in_transit'/, () => [transferRow({ status: "in_transit", due_at: "2026-03-01T09:00:00.000Z" })]);
  const overdue = await claimOverdue(db, NOW, 20);
  assert.equal(overdue[0].dueAt, "2026-03-01T09:00:00.000Z");
  assert.match(db.calls[0].text, /WHERE status = 'in_transit' AND due_at < \$1 ORDER BY due_at, id LIMIT \$2 FOR UPDATE SKIP LOCKED$/);
  assert.deepEqual(db.calls[0].params, [NOW, 20]);
});

test("each status change writes its own columns and returns the row", async () => {
  const db = new FakeDb().on(/^UPDATE transfers SET /, () => [transferRow()]);
  const due = new Date("2026-03-16T09:30:00.000Z");
  await markInTransit(db, TRANSFER_ID, NOW, due);
  await markReceiving(db, TRANSFER_ID);
  await markReceived(db, TRANSFER_ID, 9, NOW);
  await markReturned(db, TRANSFER_ID, NOW);
  await markCancelled(db, TRANSFER_ID, NOW);
  await markFailed(db, TRANSFER_ID, "north is short", NOW);

  assert.deepEqual(
    db.calls.map(call => [/SET (.*) WHERE id = \$1 RETURNING/.exec(call.text)?.[1], call.params]),
    [
      ["status = 'in_transit', dispatched_at = $2, due_at = $3", [TRANSFER_ID, NOW, due]],
      ["status = 'receiving'", [TRANSFER_ID]],
      ["status = 'received', received_units = $2, closed_at = $3", [TRANSFER_ID, 9, NOW]],
      ["status = 'returned', closed_at = $2", [TRANSFER_ID, NOW]],
      ["status = 'cancelled', closed_at = $2", [TRANSFER_ID, NOW]],
      ["status = 'failed', error = $2, closed_at = $3", [TRANSFER_ID, "north is short", NOW]],
    ],
  );
  await assert.rejects(markReceiving(new FakeDb().on(/^UPDATE transfers/), TRANSFER_ID), /disappeared during an update/);
});
