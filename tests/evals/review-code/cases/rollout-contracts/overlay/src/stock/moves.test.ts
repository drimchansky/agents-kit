import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import { FakeDb } from "../testing/fake-db.ts";
import { MAIN_ID, NOW, WAREHOUSE, WAREHOUSE_ROW, itemRow, locationId, locationRow, stockRow, testDeps } from "../testing/fixtures.ts";
import { moveStock } from "./moves.ts";

const LOCATIONS = [
  locationRow("MAIN"),
  locationRow("A-01"),
  locationRow("Q-1", { kind: "quarantine" }),
  locationRow("Q-2", { kind: "quarantine" }),
  locationRow("OLD", { archived_at: "2026-02-20T10:00:00.000Z" }),
];

const SUBSCRIBER = {
  id: "sub-1",
  warehouse_id: WAREHOUSE.id,
  url: "https://erp.example/hooks/stock",
  secret: "s3cret",
  events: ["stock.moved"],
  failure_count: 0,
  disabled_until: null,
};

function moveDb(stock: Record<string, unknown>[] = [stockRow("AB-1", "MAIN", 10), stockRow("AB-1", "Q-1", 3)]): FakeDb {
  return new FakeDb()
    .on(/FROM warehouses WHERE id = \$1 FOR UPDATE$/, () => [WAREHOUSE_ROW])
    .on(/FROM locations WHERE warehouse_id = \$1 AND code_key = ANY/, params => LOCATIONS.filter(row => (params[1] as string[]).includes(String(row.code_key))))
    .on(/FROM items WHERE .* FOR UPDATE$/, params => ((params[1] as string[]).includes("ab-1") ? [itemRow("AB-1", 10)] : []))
    .on(/FROM item_stock s JOIN unnest/, () => stock)
    .on(/^INSERT INTO item_stock /, params => params.length / 4)
    .on(/^INSERT INTO stock_movements /, params => params.length / 6)
    .on(/^UPDATE items AS i SET quantity/, () => 1)
    .on(/^UPDATE warehouses SET stock_version/, () => [{ stock_version: 5 }])
    .on(/FROM webhook_subscriptions WHERE warehouse_id = \$1/, () => [SUBSCRIBER])
    .on(/^INSERT INTO webhook_deliveries /, () => 1)
    .on(/^INSERT INTO jobs /, () => 1);
}

async function refusal(work: Promise<unknown>): Promise<AppError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("the move succeeded");
}

test("a move writes both locations, two movements, and raises the stock version in one transaction", async () => {
  const db = moveDb();
  const moved = await moveStock(testDeps(db), WAREHOUSE, { sku: "ab-1", from: "main", to: "A-01", quantity: 4 });

  assert.deepEqual(moved, { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 4, movedAt: NOW.toISOString() });
  assert.deepEqual(
    db.calls.slice(0, 5).map(call => call.text.split(" ").slice(0, 2).join(" ")),
    ["BEGIN", "SELECT id,", "SELECT id,", "SELECT id,", "SELECT s.item_id,"],
  );
  assert.match(db.calls[1].text, /FROM warehouses WHERE id = \$1 FOR UPDATE$/);
  assert.deepEqual(db.calls[2].params, [WAREHOUSE.id, ["main", "a-01"]]);
  assert.deepEqual(db.matching(/FROM item_stock s JOIN unnest/)[0].params, [
    ["item-ab-1", "item-ab-1"],
    [MAIN_ID, locationId("A-01")],
  ]);
  assert.deepEqual(db.matching(/^INSERT INTO item_stock /)[0].params, ["item-ab-1", MAIN_ID, 6, NOW, "item-ab-1", locationId("A-01"), 4, NOW]);
  assert.deepEqual(db.matching(/^INSERT INTO stock_movements /)[0].params, [
    "item-ab-1", MAIN_ID, -4, "move", null, NOW,
    "item-ab-1", locationId("A-01"), 4, "move", null, NOW,
  ]);
  assert.equal(db.matching(/^UPDATE warehouses SET stock_version/).length, 1);
  assert.deepEqual(JSON.parse(String(db.matching(/^INSERT INTO webhook_deliveries /)[0].params[3])), {
    warehouse: "north",
    sku: "AB-1",
    from: "MAIN",
    to: "A-01",
    quantity: 4,
  });
  assert.equal(db.calls.at(-1)?.text, "COMMIT");
});

test("a move between two storage locations leaves the item quantity alone", async () => {
  const db = moveDb();
  await moveStock(testDeps(db), WAREHOUSE, { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 4 });
  assert.equal(db.matching(/^UPDATE items AS i SET quantity/).length, 0);
});

test("a move from storage into quarantine lowers the item quantity", async () => {
  const db = moveDb();
  await moveStock(testDeps(db), WAREHOUSE, { sku: "AB-1", from: "MAIN", to: "Q-1", quantity: 4 });
  assert.deepEqual(db.matching(/^UPDATE items AS i SET quantity/)[0].params, [["item-ab-1"], [-4], NOW]);
});

test("a move from quarantine back into storage raises the item quantity", async () => {
  const db = moveDb();
  await moveStock(testDeps(db), WAREHOUSE, { sku: "AB-1", from: "Q-1", to: "A-01", quantity: 3 });
  assert.deepEqual(db.matching(/^UPDATE items AS i SET quantity/)[0].params, [["item-ab-1"], [3], NOW]);
  assert.deepEqual(db.matching(/^INSERT INTO item_stock /)[0].params, ["item-ab-1", locationId("Q-1"), 0, NOW, "item-ab-1", locationId("A-01"), 3, NOW]);
});

test("a move between two quarantine locations leaves the item quantity alone", async () => {
  const db = moveDb();
  await moveStock(testDeps(db), WAREHOUSE, { sku: "AB-1", from: "Q-1", to: "Q-2", quantity: 1 });
  assert.equal(db.matching(/^UPDATE items AS i SET quantity/).length, 0);
  assert.equal(db.matching(/^UPDATE warehouses SET stock_version/).length, 1);
});

test("a move of more than the source holds is refused with what it holds", async () => {
  const db = moveDb();
  const error = await refusal(moveStock(testDeps(db), WAREHOUSE, { sku: "AB-1", from: "Q-1", to: "MAIN", quantity: 4 }));
  assert.equal(error.code, "insufficient_stock");
  assert.deepEqual(error.details, { available: 3 });
  assert.equal(db.matching(/^INSERT|^UPDATE/).length, 0);
  assert.equal(db.calls.at(-1)?.text, "ROLLBACK");
});

test("a move from a location that never held the item is refused as insufficient", async () => {
  const error = await refusal(moveStock(testDeps(moveDb()), WAREHOUSE, { sku: "AB-1", from: "A-01", to: "MAIN", quantity: 1 }));
  assert.equal(error.code, "insufficient_stock");
  assert.deepEqual(error.details, { available: 0 });
});

test("a move that would put more than a million units at the destination is refused", async () => {
  const db = moveDb([stockRow("AB-1", "MAIN", 10), stockRow("AB-1", "A-01", 999_995)]);
  const error = await refusal(moveStock(testDeps(db), WAREHOUSE, { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 6 }));
  assert.equal(error.code, "bad_request");
  assert.match(error.message, /A-01 would hold more than 1000000 of AB-1/);
});

test("a move to or from an archived location is refused", async () => {
  for (const [from, to] of [["OLD", "MAIN"], ["MAIN", "old"]]) {
    const db = moveDb();
    const error = await refusal(moveStock(testDeps(db), WAREHOUSE, { sku: "AB-1", from, to, quantity: 1 }));
    assert.equal(error.code, "location_archived", `${from} to ${to}`);
    assert.equal(error.message, "location OLD is archived");
    assert.equal(db.matching(/FROM items/).length, 0);
  }
});

test("a move names an unknown location or item as not found", async () => {
  assert.equal((await refusal(moveStock(testDeps(moveDb()), WAREHOUSE, { sku: "AB-1", from: "MAIN", to: "Z-9", quantity: 1 }))).message, "location Z-9 does not exist");
  assert.equal((await refusal(moveStock(testDeps(moveDb()), WAREHOUSE, { sku: "AB-1", from: "Z-8", to: "MAIN", quantity: 1 }))).code, "not_found");
  const unknownItem = await refusal(moveStock(testDeps(moveDb()), WAREHOUSE, { sku: "AB-9", from: "MAIN", to: "A-01", quantity: 1 }));
  assert.equal(unknownItem.code, "not_found");
  assert.equal(unknownItem.message, "item AB-9 does not exist in warehouse north");
});

test("a move within one location is refused before anything is read", async () => {
  const db = moveDb();
  const error = await refusal(moveStock(testDeps(db), WAREHOUSE, { sku: "AB-1", from: "A-01", to: " a-01", quantity: 1 }));
  assert.equal(error.code, "bad_request");
  assert.equal(db.calls.length, 0);
});
