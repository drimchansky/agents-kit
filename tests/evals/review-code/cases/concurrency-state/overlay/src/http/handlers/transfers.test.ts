import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../../domain/errors.ts";
import { FakeDb } from "../../testing/fake-db.ts";
import { CODE_ROWS, SOUTH, SOUTH_ROW, TRANSFER_ID, WAREHOUSE, WAREHOUSE_ROW, itemRow, testDeps, transferLineRow, transferRow } from "../../testing/fixtures.ts";
import { encodeCursor } from "../params.ts";
import type { HttpRequest } from "../router.ts";
import { cancel, createTransfer, getTransfer, listLines, listTransfers, receive } from "./transfers.ts";

const OLDER_ID = "0a0b0c0d-1e1f-4a2b-8c3d-4e5f60718293";

function request(extra: Partial<HttpRequest>): HttpRequest {
  return { method: "POST", path: "/", query: new URLSearchParams(), headers: {}, body: Buffer.alloc(0), params: {}, ...extra };
}

function json(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value));
}

async function refusal(work: Promise<unknown>): Promise<AppError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("the request succeeded");
}

function transferDb(row: Record<string, unknown> = transferRow()): FakeDb {
  return new FakeDb()
    .on(/FROM warehouses WHERE code = \$1$/, params => (params[0] === "north" ? [WAREHOUSE_ROW] : params[0] === "south" ? [SOUTH_ROW] : []))
    .on(/^SELECT id, code FROM warehouses /, () => CODE_ROWS)
    .on(/FROM items WHERE warehouse_id = \$1 AND sku_key = ANY/, () => [itemRow("AB-1", 10)])
    .on(/FROM transfers WHERE id = \$1( FOR UPDATE)?$/, params => (params[0] === TRANSFER_ID ? [row] : []))
    .on(/FROM transfer_lines WHERE transfer_id = \$1 ORDER BY line$/, () => [transferLineRow(1, "AB-1", 5)])
    .on(/^UPDATE transfer_lines /, () => 1)
    .on(/^UPDATE transfers SET status = '(\w+)'/, (_params, text) => [{ ...row, status: /status = '(\w+)'/.exec(text)?.[1] }])
    .on(/FROM webhook_subscriptions/)
    .on(/^INSERT INTO /, () => 1);
}

test("a request answers 202 with the transfer and the warehouse codes", async () => {
  const db = transferDb();
  const response = await createTransfer(testDeps(db))(
    request({
      params: { code: "north" },
      headers: { "x-actor": " dana " },
      body: json({ destination: "south", reference: "PO-1182", lines: [{ sku: "ab-1", quantity: 5 }] }),
    }),
  );
  assert.equal(response.status, 202);
  assert.deepEqual(response.body, {
    id: "id-1",
    status: "requested",
    source: "north",
    destination: "south",
    reference: "PO-1182",
    lineCount: 1,
    units: 5,
    receivedUnits: null,
    createdBy: "dana",
    createdAt: "2026-03-02T09:30:00.000Z",
    dispatchedAt: null,
    dueAt: null,
    closedAt: null,
    error: null,
  });
});

test("a request names the actor api when none is given, and checks the body before the warehouse", async () => {
  const db = transferDb();
  const handler = createTransfer(testDeps(db));
  const response = await handler(request({ params: { code: "north" }, body: json({ destination: "south", lines: [{ sku: "AB-1", quantity: 1 }] }) }));
  assert.equal((response.body as Record<string, unknown>).createdBy, "api");

  const before = db.calls.length;
  assert.equal((await refusal(handler(request({ params: { code: "north" }, body: Buffer.from("not json") })))).code, "bad_request");
  assert.equal((await refusal(handler(request({ params: { code: "north" }, body: json({ destination: "south", lines: [{ sku: "", quantity: 1 }] }) })))).code, "invalid_transfer");
  assert.equal(db.calls.length, before);
  assert.equal((await refusal(handler(request({ params: { code: "west" }, body: json({ destination: "south", lines: [{ sku: "AB-1", quantity: 1 }] }) })))).code, "not_found");
});

test("reading a transfer answers 404 for an unknown or malformed id", async () => {
  const handler = getTransfer(testDeps(transferDb(transferRow({ status: "in_transit" }))));
  const found = await handler(request({ method: "GET", params: { id: TRANSFER_ID.toUpperCase() } }));
  assert.equal(found.status, 200);
  assert.equal((found.body as Record<string, unknown>).status, "in_transit");
  assert.equal((await refusal(handler(request({ params: { id: OLDER_ID } })))).code, "not_found");
  assert.equal((await refusal(handler(request({ params: { id: "12" } })))).code, "not_found");
});

test("the list reads one extra row and hands back a cursor made of the last row shown", async () => {
  const rows = [
    transferRow({ created_at: "2026-03-02T09:00:00.000Z" }),
    transferRow({ id: OLDER_ID, created_at: "2026-03-02T09:00:00.000Z", source_id: SOUTH.id, destination_id: WAREHOUSE.id }),
    transferRow({ id: "ffffffff-0000-4000-8000-000000000000", created_at: "2026-03-01T10:00:00.000Z" }),
  ];
  const db = new FakeDb()
    .on(/FROM warehouses WHERE code = \$1$/, () => [WAREHOUSE_ROW])
    .on(/FROM transfers WHERE/, () => rows)
    .on(/^SELECT id, code FROM warehouses /, () => CODE_ROWS);
  const response = await listTransfers(testDeps(db))(request({ method: "GET", params: { code: "north" }, query: new URLSearchParams({ limit: "2", direction: "incoming" }) }));
  const body = response.body as { transfers: Record<string, unknown>[]; nextCursor: string };

  assert.deepEqual(
    body.transfers.map(transfer => [transfer.id, transfer.source, transfer.destination]),
    [
      [TRANSFER_ID, "north", "south"],
      [OLDER_ID, "south", "north"],
    ],
  );
  assert.equal(body.nextCursor, encodeCursor(`2026-03-02T09:00:00.000Z|${OLDER_ID}`));
  assert.match(db.calls[1].text, /WHERE destination_id = \$1 /);
  assert.deepEqual(db.calls[1].params, [WAREHOUSE.id, null, null, 3]);
  assert.deepEqual(db.calls[2].params, [[WAREHOUSE.id, SOUTH.id]]);

  const next = await listTransfers(testDeps(db))(request({ method: "GET", params: { code: "north" }, query: new URLSearchParams({ cursor: body.nextCursor }) }));
  assert.equal((next.body as { nextCursor: string | null }).nextCursor, null);
  assert.deepEqual(db.calls[4].params, [WAREHOUSE.id, "2026-03-02T09:00:00.000Z", OLDER_ID, 26]);
  assert.match(db.calls[4].text, /WHERE source_id = \$1 /);
});

test("the list refuses a direction, a limit, or a cursor it does not know", async () => {
  const handler = listTransfers(testDeps(new FakeDb()));
  const queries = [
    { direction: "sideways" },
    { limit: "0" },
    { limit: "101" },
    { cursor: "bm9wZQ" },
    { cursor: encodeCursor(`2026-03-02T09:00:00.000Z|${OLDER_ID}|x`) },
    { cursor: encodeCursor(`2026-02-30T09:00:00.000Z|${OLDER_ID}`) },
    { cursor: encodeCursor("2026-03-02T09:00:00.000Z|12") },
  ];
  for (const query of queries) {
    const error = await refusal(handler(request({ method: "GET", params: { code: "north" }, query: new URLSearchParams(query) })));
    assert.equal(error.code, "bad_request", JSON.stringify(query));
  }
});

test("lines come in pages by line number", async () => {
  const db = new FakeDb()
    .on(/FROM transfers WHERE id = \$1$/, params => (params[0] === TRANSFER_ID ? [transferRow()] : []))
    .on(/FROM transfer_lines WHERE transfer_id = \$1 AND line > \$2/, params => [transferLineRow(Number(params[1]) + 1, "AB-1", 5), transferLineRow(Number(params[1]) + 2, "AB-2", 7, { received_quantity: 6 })]);
  const handler = listLines(testDeps(db));
  const first = await handler(request({ method: "GET", params: { id: TRANSFER_ID }, query: new URLSearchParams({ limit: "1" }) }));
  assert.deepEqual(first.body, {
    lines: [{ line: 1, sku: "AB-1", name: "AB-1 name", quantity: 5, receivedQuantity: null }],
    nextCursor: encodeCursor("1"),
  });
  const second = await handler(request({ method: "GET", params: { id: TRANSFER_ID }, query: new URLSearchParams({ cursor: encodeCursor("1") }) }));
  assert.equal((second.body as { nextCursor: string | null }).nextCursor, null);
  assert.deepEqual(db.matching(/FROM transfer_lines/).map(call => call.params), [
    [TRANSFER_ID, 0, 2],
    [TRANSFER_ID, 1, 201],
  ]);

  assert.equal((await refusal(handler(request({ method: "GET", params: { id: TRANSFER_ID }, query: new URLSearchParams({ cursor: encodeCursor("0") }) })))).code, "bad_request");
  assert.equal((await refusal(handler(request({ method: "GET", params: { id: OLDER_ID } })))).code, "not_found");
});

test("a delivery is reported in full with no body, or short with lines", async () => {
  const full = transferDb(transferRow({ status: "in_transit" }));
  const response = await receive(testDeps(full))(request({ params: { id: TRANSFER_ID } }));
  assert.equal(response.status, 202);
  assert.equal((response.body as Record<string, unknown>).status, "receiving");
  assert.equal(full.matching(/^UPDATE transfer_lines /).length, 0);

  const short = transferDb(transferRow({ status: "in_transit" }));
  await receive(testDeps(short))(request({ params: { id: TRANSFER_ID }, body: json({ lines: [{ sku: " AB-1 ", quantity: 0 }] }) }));
  assert.deepEqual(short.matching(/^UPDATE transfer_lines /)[0].params, [TRANSFER_ID, ["ab-1"], [0]]);

  const late = await refusal(receive(testDeps(transferDb(transferRow({ status: "received" }))))(request({ params: { id: TRANSFER_ID } })));
  assert.equal(late.status, 409);
  assert.equal(late.code, "transfer_not_receivable");
});

test("cancel answers 200 with the cancelled transfer, or 409 once it was dispatched", async () => {
  const response = await cancel(testDeps(transferDb()))(request({ params: { id: TRANSFER_ID } }));
  assert.equal(response.status, 200);
  assert.equal((response.body as Record<string, unknown>).status, "cancelled");

  const late = await refusal(cancel(testDeps(transferDb(transferRow({ status: "in_transit" }))))(request({ params: { id: TRANSFER_ID } })));
  assert.equal(late.status, 409);
  assert.equal(late.code, "transfer_not_cancellable");
});
