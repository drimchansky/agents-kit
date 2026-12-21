import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../../domain/errors.ts";
import { FakeDb } from "../../testing/fake-db.ts";
import { NOW, UNPLACED_ROW, WAREHOUSE, WAREHOUSE_ROW, itemRow, locationRow, stockRow, testDeps } from "../../testing/fixtures.ts";
import type { HttpRequest } from "../router.ts";
import { getItemStock, postAdjustment, postMove } from "./stock.ts";

function post(body: unknown): HttpRequest {
  return { method: "POST", path: "/", query: new URLSearchParams(), headers: {}, body: Buffer.from(JSON.stringify(body)), params: { code: "north" } };
}

function get(sku: string): HttpRequest {
  return { method: "GET", path: "/", query: new URLSearchParams(), headers: {}, body: Buffer.alloc(0), params: { code: "north", sku } };
}

function stockDb(warehouse: Record<string, unknown> = WAREHOUSE_ROW): FakeDb {
  const locations = [locationRow("MAIN"), locationRow("A-01"), locationRow("Q-1", { kind: "quarantine" })];
  return new FakeDb()
    .on(/FROM warehouses WHERE code = \$1$/, () => [warehouse])
    .on(/FROM warehouses WHERE id = \$1 FOR UPDATE$/, () => [warehouse])
    .on(/FROM items i LEFT JOIN item_stock s/, params =>
      params[1] === "ab-1"
        ? [
            { sku: "AB-1", name: "AB-1 name", location: "A-01", kind: "storage", quantity: 4 },
            { sku: "AB-1", name: "AB-1 name", location: "MAIN", kind: "storage", quantity: 6 },
            { sku: "AB-1", name: "AB-1 name", location: "Q-1", kind: "quarantine", quantity: 2 },
          ]
        : [],
    )
    .on(/FROM locations WHERE warehouse_id = \$1 AND code_key = ANY/, params => locations.filter(row => (params[1] as string[]).includes(String(row.code_key))))
    .on(/FROM items WHERE .* FOR UPDATE$/, () => [itemRow("AB-1", 10)])
    .on(/FROM item_stock s JOIN unnest/, () => [stockRow("AB-1", "MAIN", 6), stockRow("AB-1", "A-01", 4)])
    .on(/^INSERT INTO item_stock /, () => 1)
    .on(/^INSERT INTO stock_movements /, () => 1)
    .on(/^UPDATE items AS i SET quantity/, () => 1)
    .on(/^UPDATE warehouses SET stock_version/, () => [{ stock_version: 5 }])
    .on(/FROM webhook_subscriptions WHERE warehouse_id = \$1/);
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

test("an item's stock shows what can be picked, what is quarantined, and each bin", async () => {
  const response = await getItemStock(testDeps(stockDb()))(get("ab-1"));
  assert.deepEqual(response, {
    status: 200,
    body: {
      sku: "AB-1",
      name: "AB-1 name",
      quantity: 10,
      quarantined: 2,
      bins: [
        { location: "A-01", kind: "storage", quantity: 4 },
        { location: "MAIN", kind: "storage", quantity: 6 },
        { location: "Q-1", kind: "quarantine", quantity: 2 },
      ],
    },
  });
});

test("an item's stock answers 404 for an unknown item and 409 before placement", async () => {
  assert.equal((await refusal(getItemStock(testDeps(stockDb()))(get("AB-9")))).code, "not_found");
  assert.equal((await refusal(getItemStock(testDeps(stockDb(UNPLACED_ROW)))(get("AB-1")))).code, "stock_not_placed");
});

test("a move answers 201 with the move", async () => {
  const response = await postMove(testDeps(stockDb()))(post({ sku: "AB-1", from: "MAIN", to: "A-01", quantity: 2 }));
  assert.deepEqual(response, { status: 201, body: { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 2, movedAt: NOW.toISOString() } });
});

test("a move refuses a bad body before it reads the warehouse", async () => {
  const db = new FakeDb();
  const handler = postMove(testDeps(db));
  const bad = [
    {},
    { sku: "", from: "MAIN", to: "A-01", quantity: 1 },
    { sku: "AB-1", from: "MAIN", quantity: 1 },
    { sku: "AB-1", from: "MAIN", to: "A 01", quantity: 1 },
    { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 0 },
    { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 1.5 },
    { sku: "AB-1", from: "MAIN", to: "A-01", quantity: "3" },
    { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 1_000_001 },
  ];
  for (const body of bad) {
    assert.equal((await refusal(handler(post(body)))).code, "bad_request", JSON.stringify(body));
  }
  assert.equal(db.calls.length, 0);
});

test("a move within one location answers 400 and writes nothing", async () => {
  const db = stockDb();
  const error = await refusal(postMove(testDeps(db))(post({ sku: "AB-1", from: "MAIN", to: "main", quantity: 1 })));
  assert.equal(error.code, "bad_request");
  assert.equal(error.message, "from and to must name different locations");
  assert.equal(db.matching(/^INSERT|^UPDATE/).length, 0);
});

test("a move answers 409 stock_not_placed before placement", async () => {
  const error = await refusal(postMove(testDeps(stockDb(UNPLACED_ROW)))(post({ sku: "AB-1", from: "MAIN", to: "A-01", quantity: 1 })));
  assert.equal(error.code, "stock_not_placed");
});

test("an adjustment answers 201 with the new quantity at the location", async () => {
  const response = await postAdjustment(testDeps(stockDb()))(post({ sku: "AB-1", location: "A-01", delta: -1, reason: "damaged" }));
  assert.deepEqual(response, {
    status: 201,
    body: { sku: "AB-1", location: "A-01", delta: -1, reason: "damaged", quantity: 3, adjustedAt: NOW.toISOString() },
  });
});

test("an adjustment refuses a bad body before it reads the warehouse", async () => {
  const db = new FakeDb();
  const handler = postAdjustment(testDeps(db));
  const bad = [
    { location: "A-01", delta: 1, reason: "found" },
    { sku: "AB-1", delta: 1, reason: "found" },
    { sku: "AB-1", location: "A-01", delta: 0, reason: "found" },
    { sku: "AB-1", location: "A-01", delta: 1_000_001, reason: "found" },
    { sku: "AB-1", location: "A-01", delta: -1_000_001, reason: "found" },
    { sku: "AB-1", location: "A-01", delta: 2, reason: "move" },
    { sku: "AB-1", location: "A-01", delta: 2 },
  ];
  for (const body of bad) {
    assert.equal((await refusal(handler(post(body)))).code, "bad_request", JSON.stringify(body));
  }
  assert.equal(db.calls.length, 0);
});
