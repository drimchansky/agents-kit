import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import type { Transfer } from "../domain/types.ts";
import { FakeDb } from "../testing/fake-db.ts";
import {
  CODE_ROWS,
  NOW,
  SOUTH,
  SOUTH_ROW,
  TRANSFER_ID,
  WAREHOUSE,
  WAREHOUSE_ROW,
  itemRow,
  testDeps,
  transferLineRow,
  transferRow,
} from "../testing/fixtures.ts";
import { TRANSIT_DAYS, cancelTransfer, dispatchTransfer, receiveTransfer, requestReceive, requestTransfer, returnToSource } from "./service.ts";

const REQUEST = {
  destination: "south",
  reference: "PO-1182",
  lines: [
    { sku: "ab-1", skuKey: "ab-1", quantity: 5 },
    { sku: "AB-2", skuKey: "ab-2", quantity: 7 },
  ],
};

const SOUTH_SUBSCRIPTION = {
  id: "sub-south",
  warehouse_id: SOUTH.id,
  url: "https://erp.example/hooks/stock",
  secret: "s3cret",
  events: ["transfer.dispatched", "transfer.received", "transfer.returned"],
  failure_count: 0,
  disabled_until: null,
};

async function refusal(work: Promise<unknown>): Promise<AppError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("the call succeeded");
}

function changed(row: Record<string, unknown>) {
  return (params: readonly unknown[], text: string): Record<string, unknown>[] => {
    const status = /status = '(\w+)'/.exec(text)?.[1] ?? "";
    const columns: Record<string, Record<string, unknown>> = {
      in_transit: { dispatched_at: params[1], due_at: params[2] },
      received: { received_units: params[1], closed_at: params[2] },
      failed: { error: params[1], closed_at: params[2] },
      returned: { closed_at: params[1] },
      cancelled: { closed_at: params[1] },
    };
    return [{ ...row, status, ...columns[status] }];
  };
}

function stockDb(transfer: Record<string, unknown>, lines: Record<string, unknown>[], stocked: Record<string, unknown>[]): FakeDb {
  return new FakeDb()
    .on(/FROM transfers WHERE id = \$1 FOR UPDATE$/, () => [transfer])
    .on(/FROM warehouses WHERE id = \$1 FOR UPDATE$/, params => (params[0] === SOUTH.id ? [SOUTH_ROW] : [WAREHOUSE_ROW]))
    .on(/FROM transfer_lines WHERE transfer_id = \$1 ORDER BY line$/, () => lines)
    .on(/FROM items WHERE .* FOR UPDATE$/, () => stocked)
    .on(/^INSERT INTO items /, params => params.length / 8)
    .on(/^INSERT INTO stock_movements /, params => params.length / 6)
    .on(/^UPDATE transfer_lines /, () => 1)
    .on(/^UPDATE transfers SET /, changed(transfer))
    .on(/^SELECT id, code FROM warehouses /, () => CODE_ROWS)
    .on(/FROM webhook_subscriptions WHERE warehouse_id = \$1/, params => (params[0] === SOUTH.id ? [SOUTH_SUBSCRIPTION] : []))
    .on(/^INSERT INTO webhook_deliveries /, () => 1)
    .on(/^INSERT INTO jobs /, () => 1);
}

function requestDb(inserted = 1): FakeDb {
  return new FakeDb()
    .on(/FROM warehouses WHERE code = \$1$/, params => (params[0] === "south" ? [SOUTH_ROW] : params[0] === "north" ? [WAREHOUSE_ROW] : []))
    .on(/FROM items WHERE warehouse_id = \$1 AND sku_key = ANY/, () => [itemRow("AB-1", 10), itemRow("AB-2", 40, { supplier_sku: "BX-200" })])
    .on(/^INSERT INTO transfers /, () => inserted)
    .on(/FROM transfers WHERE source_id = \$1 AND reference = \$2$/, () => [transferRow({ id: "earlier-transfer", reference: "PO-1182" })])
    .on(/^INSERT INTO transfer_lines /, () => 2)
    .on(/^INSERT INTO jobs /, () => 1);
}

function eventPayload(db: FakeDb): unknown {
  return JSON.parse(String(db.matching(/^INSERT INTO webhook_deliveries /)[0].params[3]));
}

test("a request stores the transfer, its lines, and the dispatch job in one transaction", async () => {
  const db = requestDb();
  const transfer = await requestTransfer(testDeps(db), WAREHOUSE, REQUEST, "dana");

  assert.deepEqual(transfer, {
    id: "id-1",
    sourceId: WAREHOUSE.id,
    destinationId: SOUTH.id,
    status: "requested",
    reference: "PO-1182",
    lineCount: 2,
    units: 12,
    receivedUnits: null,
    createdBy: "dana",
    createdAt: NOW.toISOString(),
    dispatchedAt: null,
    dueAt: null,
    closedAt: null,
    error: null,
  });
  assert.deepEqual(db.calls[1].params, [WAREHOUSE.id, ["ab-1", "ab-2"]]);
  assert.deepEqual(
    db.calls.slice(2).map(call => call.text.split(" ").slice(0, 3).join(" ")),
    ["BEGIN", "INSERT INTO transfers", "INSERT INTO transfer_lines", "INSERT INTO jobs", "COMMIT"],
  );
  assert.deepEqual(db.matching(/^INSERT INTO transfer_lines /)[0].params, [
    "id-1", 1, "AB-1", "ab-1", "AB-1 name", null, 5,
    "id-1", 2, "AB-2", "ab-2", "AB-2 name", "BX-200", 7,
  ]);
  assert.deepEqual(db.matching(/^INSERT INTO jobs /)[0].params, ["id-2", "dispatch_transfer", JSON.stringify({ transferId: "id-1" }), NOW]);
  assert.equal(db.matching(/INTO items|stock_movements/).length, 0);
});

test("a request names every line the source does not stock", async () => {
  const lines = [...REQUEST.lines, { sku: "ZZ-9", skuKey: "zz-9", quantity: 1 }];
  const db = requestDb();
  const error = await refusal(requestTransfer(testDeps(db), WAREHOUSE, { ...REQUEST, lines }, "dana"));
  assert.equal(error.code, "invalid_transfer");
  assert.deepEqual(error.details, { problems: [{ index: 2, message: "north does not stock ZZ-9" }], total: 1 });
  assert.equal(db.matching(/^BEGIN|^INSERT/).length, 0);
});

test("a request needs a second warehouse that exists", async () => {
  const same = await refusal(requestTransfer(testDeps(requestDb()), WAREHOUSE, { ...REQUEST, destination: "north" }, "dana"));
  assert.equal(same.code, "invalid_transfer");
  const unknown = await refusal(requestTransfer(testDeps(requestDb()), WAREHOUSE, { ...REQUEST, destination: "east" }, "dana"));
  assert.equal(unknown.code, "not_found");
});

test("a reference the source used before is a conflict that names the first transfer", async () => {
  const db = requestDb(0);
  const error = await refusal(requestTransfer(testDeps(db), WAREHOUSE, REQUEST, "dana"));
  assert.equal(error.code, "conflict");
  assert.deepEqual(error.details, { transferId: "earlier-transfer" });
  assert.deepEqual(db.matching(/reference = \$2$/)[0].params, [WAREHOUSE.id, "PO-1182"]);
  assert.equal(db.matching(/^INSERT INTO transfer_lines|^INSERT INTO jobs/).length, 0);
  assert.equal(db.calls.at(-1)?.text, "ROLLBACK");
});

test("dispatch takes the units from the source and puts the transfer in transit", async () => {
  const db = stockDb(
    transferRow(),
    [transferLineRow(1, "AB-1", 5), transferLineRow(2, "AB-2", 7)],
    [itemRow("AB-1", 10), itemRow("AB-2", 7, { supplier_sku: "BX-200" })],
  );
  const transfer = await dispatchTransfer(testDeps(db), TRANSFER_ID);

  assert.equal(transfer.status, "in_transit");
  assert.equal(transfer.dispatchedAt, NOW.toISOString());
  assert.equal(transfer.dueAt, new Date(NOW.getTime() + TRANSIT_DAYS * 86_400_000).toISOString());
  assert.deepEqual(
    db.matching(/FOR UPDATE$/).map(call => /FROM (\w+)/.exec(call.text)?.[1]),
    ["transfers", "warehouses", "items"],
  );
  assert.deepEqual(db.matching(/FROM items/)[0].params, [WAREHOUSE.id, ["ab-1", "ab-2"]]);
  assert.deepEqual(db.matching(/^INSERT INTO items /)[0].params, [
    "item-ab-1", WAREHOUSE.id, "AB-1", "ab-1", "AB-1 name", 5, null, NOW,
    "item-ab-2", WAREHOUSE.id, "AB-2", "ab-2", "AB-2 name", 0, "BX-200", NOW,
  ]);
  assert.deepEqual(db.matching(/^INSERT INTO stock_movements /)[0].params, [
    "item-ab-1", -5, "transfer_out", null, TRANSFER_ID, NOW,
    "item-ab-2", -7, "transfer_out", null, TRANSFER_ID, NOW,
  ]);
  assert.deepEqual(
    db.matching(/FROM webhook_subscriptions/).map(call => call.params),
    [
      [WAREHOUSE.id, "transfer.dispatched"],
      [SOUTH.id, "transfer.dispatched"],
    ],
  );
  assert.deepEqual(eventPayload(db), {
    transferId: TRANSFER_ID,
    source: "north",
    destination: "south",
    reference: null,
    units: 12,
    dueAt: transfer.dueAt,
  });
  assert.equal(db.calls.at(-1)?.text, "COMMIT");
});

test("dispatch fails the transfer, and moves nothing, when the source is short", async () => {
  const db = stockDb(transferRow(), [transferLineRow(1, "AB-1", 5), transferLineRow(2, "AB-2", 7)], [itemRow("AB-1", 3)]);
  const transfer = await dispatchTransfer(testDeps(db), TRANSFER_ID);

  assert.equal(transfer.status, "failed");
  assert.equal(transfer.error, "2 of 2 lines exceed stock at north: AB-1 needs 5 and has 3; AB-2 needs 7 and has 0");
  assert.equal(transfer.closedAt, NOW.toISOString());
  assert.equal(db.matching(/INTO items|stock_movements/).length, 0);
  assert.deepEqual(db.matching(/FROM webhook_subscriptions/)[0].params, [WAREHOUSE.id, "transfer.failed"]);
  assert.equal(db.calls.at(-1)?.text, "COMMIT");
});

test("dispatch does nothing for a transfer that is cancelled or already on its way", async () => {
  for (const status of ["cancelled", "in_transit", "received"]) {
    const db = stockDb(transferRow({ status }), [], []);
    assert.equal((await dispatchTransfer(testDeps(db), TRANSFER_ID)).status, status);
    assert.equal(db.matching(/FROM warehouses|INTO items|^UPDATE/).length, 0);
  }
});

test("reporting a delivery stores the short quantities and queues the receipt", async () => {
  const db = stockDb(transferRow({ status: "in_transit" }), [transferLineRow(1, "AB-1", 5), transferLineRow(2, "AB-2", 7)], []);
  const transfer = await requestReceive(testDeps(db), TRANSFER_ID, [{ sku: "AB-1", skuKey: "ab-1", quantity: 3 }]);

  assert.equal(transfer.status, "receiving");
  assert.deepEqual(db.matching(/^UPDATE transfer_lines /)[0].params, [TRANSFER_ID, ["ab-1"], [3]]);
  assert.deepEqual(db.matching(/^INSERT INTO jobs /)[0].params, ["id-1", "receive_transfer", JSON.stringify({ transferId: TRANSFER_ID }), NOW]);
  assert.equal(db.matching(/INTO items|stock_movements/).length, 0);
  assert.equal(db.calls.at(-1)?.text, "COMMIT");
});

test("a delivery reported without lines counts every line in full", async () => {
  const db = stockDb(transferRow({ status: "in_transit" }), [transferLineRow(1, "AB-1", 5)], []);
  assert.equal((await requestReceive(testDeps(db), TRANSFER_ID, null)).status, "receiving");
  assert.equal(db.matching(/transfer_lines/).length, 0);
  assert.equal(db.matching(/^INSERT INTO jobs /).length, 1);
});

test("a report is refused for a line the transfer lacks, for more than was sent, and outside transit", async () => {
  const db = stockDb(transferRow({ status: "in_transit" }), [transferLineRow(1, "AB-1", 5)], []);
  const mismatch = await refusal(
    requestReceive(testDeps(db), TRANSFER_ID, [
      { sku: "ZZ-9", skuKey: "zz-9", quantity: 1 },
      { sku: "AB-1", skuKey: "ab-1", quantity: 6 },
    ]),
  );
  assert.equal(mismatch.code, "invalid_transfer");
  assert.deepEqual(mismatch.details, {
    problems: [
      { index: 0, message: "the transfer has no line for ZZ-9" },
      { index: 1, message: "AB-1: 6 is more than the 5 sent" },
    ],
    total: 2,
  });
  assert.equal(db.matching(/^UPDATE|^INSERT/).length, 0);
  assert.equal(db.calls.at(-1)?.text, "ROLLBACK");

  for (const status of ["requested", "receiving", "returned"]) {
    const late = await refusal(requestReceive(testDeps(stockDb(transferRow({ status }), [], [])), TRANSFER_ID, null));
    assert.equal(late.code, "transfer_not_receivable");
    assert.deepEqual(late.details, { status });
  }
});

test("the receipt adds what arrived at the destination and creates items it did not have", async () => {
  const lines = [
    transferLineRow(1, "AB-1", 5),
    transferLineRow(2, "AB-2", 7, { received_quantity: 4, supplier_sku: "BX-200" }),
    transferLineRow(3, "AB-3", 2, { received_quantity: 0 }),
  ];
  const db = stockDb(transferRow({ status: "receiving", line_count: 3, units: 14 }), lines, [
    itemRow("AB-1", 1, { id: "south-ab-1", warehouse_id: SOUTH.id }),
  ]);
  const transfer = await receiveTransfer(testDeps(db), TRANSFER_ID);

  assert.equal(transfer.status, "received");
  assert.equal(transfer.receivedUnits, 9);
  assert.deepEqual(db.matching(/FROM warehouses WHERE id = \$1 FOR UPDATE$/)[0].params, [SOUTH.id]);
  assert.deepEqual(db.matching(/FROM items/)[0].params, [SOUTH.id, ["ab-1", "ab-2"]]);
  assert.deepEqual(db.matching(/^INSERT INTO items /)[0].params, [
    "south-ab-1", SOUTH.id, "AB-1", "ab-1", "AB-1 name", 6, null, NOW,
    "id-1", SOUTH.id, "AB-2", "ab-2", "AB-2 name", 4, "BX-200", NOW,
  ]);
  assert.deepEqual(db.matching(/^INSERT INTO stock_movements /)[0].params, [
    "south-ab-1", 5, "transfer_in", null, TRANSFER_ID, NOW,
    "id-1", 4, "transfer_in", null, TRANSFER_ID, NOW,
  ]);
  assert.deepEqual(db.matching(/^UPDATE transfers SET status = 'received'/)[0].params, [TRANSFER_ID, 9, NOW]);
  assert.deepEqual(eventPayload(db), {
    transferId: TRANSFER_ID,
    source: "north",
    destination: "south",
    reference: null,
    units: 14,
    receivedUnits: 9,
    shortUnits: 5,
  });
});

test("the receipt does nothing unless the delivery was reported", async () => {
  for (const status of ["in_transit", "received", "returned"]) {
    const db = stockDb(transferRow({ status }), [], []);
    assert.equal((await receiveTransfer(testDeps(db), TRANSFER_ID)).status, status);
    assert.equal(db.matching(/FROM warehouses|INTO items|^UPDATE/).length, 0);
  }
});

test("cancel stops a requested transfer and refuses any other", async () => {
  const db = stockDb(transferRow(), [], []);
  const cancelled = await cancelTransfer(testDeps(db), TRANSFER_ID);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.closedAt, NOW.toISOString());
  assert.deepEqual(db.matching(/FROM webhook_subscriptions/)[0].params, [WAREHOUSE.id, "transfer.cancelled"]);

  const late = await refusal(cancelTransfer(testDeps(stockDb(transferRow({ status: "in_transit" }), [], [])), TRANSFER_ID));
  assert.equal(late.code, "transfer_not_cancellable");
  assert.deepEqual(late.details, { status: "in_transit" });
});

test("a transfer that does not exist is not found", async () => {
  const db = new FakeDb().on(/FROM transfers WHERE id = \$1 FOR UPDATE$/);
  assert.equal((await refusal(dispatchTransfer(testDeps(db), TRANSFER_ID))).code, "not_found");
  assert.equal((await refusal(requestReceive(testDeps(db), TRANSFER_ID, null))).code, "not_found");
});

test("a return puts every line back at the source in full", async () => {
  const dueAt = "2026-03-01T09:30:00.000Z";
  const db = stockDb(
    transferRow({ status: "in_transit", due_at: dueAt }),
    [transferLineRow(1, "AB-1", 5, { received_quantity: 2 }), transferLineRow(2, "AB-2", 7)],
    [itemRow("AB-1", 2), itemRow("AB-2", 0)],
  );
  const deps = testDeps(db);
  const overdue: Transfer = {
    id: TRANSFER_ID,
    sourceId: WAREHOUSE.id,
    destinationId: SOUTH.id,
    status: "in_transit",
    reference: null,
    lineCount: 2,
    units: 12,
    receivedUnits: null,
    createdBy: "dana",
    createdAt: "2026-02-14T09:00:00.000Z",
    dispatchedAt: "2026-02-15T09:30:00.000Z",
    dueAt,
    closedAt: null,
    error: null,
  };
  const returned = await db.transaction(tx => returnToSource(tx, deps, overdue));

  assert.equal(returned.status, "returned");
  assert.equal(returned.closedAt, NOW.toISOString());
  assert.deepEqual(db.matching(/FROM warehouses WHERE id = \$1 FOR UPDATE$/)[0].params, [WAREHOUSE.id]);
  assert.deepEqual(db.matching(/^INSERT INTO items /)[0].params, [
    "item-ab-1", WAREHOUSE.id, "AB-1", "ab-1", "AB-1 name", 7, null, NOW,
    "item-ab-2", WAREHOUSE.id, "AB-2", "ab-2", "AB-2 name", 7, null, NOW,
  ]);
  assert.deepEqual(db.matching(/^INSERT INTO stock_movements /)[0].params, [
    "item-ab-1", 5, "transfer_return", null, TRANSFER_ID, NOW,
    "item-ab-2", 7, "transfer_return", null, TRANSFER_ID, NOW,
  ]);
  assert.deepEqual(db.matching(/^UPDATE transfers SET status = 'returned'/)[0].params, [TRANSFER_ID, NOW]);
  assert.deepEqual(eventPayload(db), { transferId: TRANSFER_ID, source: "north", destination: "south", reference: null, units: 12, dueAt });
});
