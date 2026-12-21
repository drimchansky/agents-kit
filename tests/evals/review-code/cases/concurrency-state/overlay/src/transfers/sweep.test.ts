import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { CODE_ROWS, NOW, WAREHOUSE_ROW, itemRow, testDeps, transferLineRow, transferRow } from "../testing/fixtures.ts";
import { SWEEP_BATCH, returnOverdueTransfers } from "./sweep.ts";

const FIRST = "11111111-2222-4333-8444-555555555555";
const SECOND = "66666666-7777-4888-9999-000000000000";

function overdueRow(id: string): Record<string, unknown> {
  return transferRow({ id, status: "in_transit", dispatched_at: "2026-02-15T09:00:00.000Z", due_at: "2026-03-01T09:00:00.000Z" });
}

function sweepDb(overdue: Record<string, unknown>[], brokenId: string | null = null): FakeDb {
  return new FakeDb()
    .on(/FROM transfers WHERE status = 'in_transit' AND due_at < \$1/, () => overdue)
    .on(/FROM warehouses WHERE id = \$1 FOR UPDATE$/, () => [WAREHOUSE_ROW])
    .on(/FROM transfer_lines WHERE transfer_id = \$1 ORDER BY line$/, params => {
      if (params[0] === brokenId) throw new Error("connection reset");
      return [transferLineRow(1, "AB-1", 5)];
    })
    .on(/FROM items WHERE .* FOR UPDATE$/, () => [itemRow("AB-1", 2)])
    .on(/^INSERT INTO items /, () => 1)
    .on(/^INSERT INTO stock_movements /, () => 1)
    .on(/^UPDATE transfers SET status = 'returned'/, params => [{ ...overdueRow(String(params[0])), status: "returned", closed_at: params[1] }])
    .on(/^SELECT id, code FROM warehouses /, () => CODE_ROWS)
    .on(/FROM webhook_subscriptions WHERE warehouse_id = \$1/);
}

test("the sweep claims overdue transfers and returns each in its own transaction", async () => {
  const db = sweepDb([overdueRow(FIRST), overdueRow(SECOND)]);
  assert.equal(await returnOverdueTransfers(testDeps(db)), 2);

  assert.match(db.calls[0].text, /ORDER BY due_at, id LIMIT \$2 FOR UPDATE SKIP LOCKED$/);
  assert.deepEqual(db.calls[0].params, [NOW, SWEEP_BATCH]);
  assert.deepEqual(
    db.calls.filter(call => call.text === "BEGIN" || call.text === "COMMIT").map(call => call.text),
    ["BEGIN", "COMMIT", "BEGIN", "COMMIT"],
  );
  assert.deepEqual(
    db.matching(/^UPDATE transfers SET status = 'returned'/).map(call => call.params[0]),
    [FIRST, SECOND],
  );
  assert.deepEqual(
    db.matching(/^INSERT INTO stock_movements /).map(call => call.params.slice(0, 5)),
    [
      ["item-ab-1", 5, "transfer_return", null, FIRST],
      ["item-ab-1", 5, "transfer_return", null, SECOND],
    ],
  );
});

test("a return that fails is logged and the sweep goes on", async () => {
  const db = sweepDb([overdueRow(FIRST), overdueRow(SECOND)], FIRST);
  const deps = testDeps(db);
  assert.equal(await returnOverdueTransfers(deps), 1);
  assert.deepEqual(deps.logged, [{ event: "transfer.return_failed", fields: { id: FIRST, error: "connection reset" } }]);
  assert.deepEqual(
    db.calls.filter(call => /^(BEGIN|COMMIT|ROLLBACK)$/.test(call.text)).map(call => call.text),
    ["BEGIN", "ROLLBACK", "BEGIN", "COMMIT"],
  );
});

test("the sweep takes the batch size it is given and does nothing when no transfer is overdue", async () => {
  const db = sweepDb([]);
  assert.equal(await returnOverdueTransfers(testDeps(db), 5), 0);
  assert.deepEqual(db.calls[0].params, [NOW, 5]);
  assert.equal(db.calls.length, 1);
});
