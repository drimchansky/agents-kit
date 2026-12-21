import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../../domain/errors.ts";
import { FakeDb } from "../../testing/fake-db.ts";
import { IMPORT_ID, WAREHOUSE, WAREHOUSE_ROW, testDeps } from "../../testing/fixtures.ts";
import { encodeCursor } from "../params.ts";
import type { HttpRequest } from "../router.ts";
import { listLowStockAlerts, reorderReport } from "./reorder.ts";

function get(resource: string, code: string, query = ""): HttpRequest {
  return { method: "GET", path: `/warehouses/${code}/${resource}`, query: new URLSearchParams(query), headers: {}, body: Buffer.alloc(0), params: { code } };
}

function alertRow(sku: string, quantity: number, reorderPoint: number, raisedAt: string): Record<string, unknown> {
  return { id: `alert-${sku.toLowerCase()}`, sku, sku_key: sku.toLowerCase(), name: `${sku} name`, quantity, reorder_point: reorderPoint, import_id: IMPORT_ID, raised_at: raisedAt };
}

function db(alerts: readonly Record<string, unknown>[] = []): FakeDb {
  return new FakeDb()
    .on(/FROM warehouses WHERE code = \$1$/, params => (params[0] === "north" ? [WAREHOUSE_ROW] : []))
    .on(/FROM items i LEFT JOIN stock_movements m/, () => [
      { id: "item-ab-2", sku: "AB-2", name: "AB-2 name", quantity: 3, reorder_point: 10, supplier_sku: null, units_used: 28 },
    ])
    .on(/FROM low_stock_alerts a JOIN items i/, () => alerts);
}

test("answers 200 with the report for the warehouse", async () => {
  const response = await reorderReport(testDeps(db()))(get("reorder-report", "north"));
  const body = response.body as { warehouse: string; lines: { sku: string; suggestedQuantity: number }[] };
  assert.equal(response.status, 200);
  assert.equal(body.warehouse, "north");
  assert.deepEqual(
    body.lines.map(line => [line.sku, line.suggestedQuantity]),
    [["AB-2", 17]],
  );
});

test("lists a page of open alerts and returns a cursor when more follow", async () => {
  const store = db([
    alertRow("AB-7", 6, 6, "2026-03-02T09:30:00.000Z"),
    alertRow("AB-2", 3, 10, "2026-03-01T07:00:00.000Z"),
    alertRow("AB-5", 0, 4, "2026-02-24T16:45:00.000Z"),
  ]);
  const response = await listLowStockAlerts(testDeps(store))(get("low-stock-alerts", "north", "limit=2"));
  assert.deepEqual(response, {
    status: 200,
    body: {
      alerts: [
        { sku: "AB-7", name: "AB-7 name", quantity: 6, reorderPoint: 6, importId: IMPORT_ID, raisedAt: "2026-03-02T09:30:00.000Z" },
        { sku: "AB-2", name: "AB-2 name", quantity: 3, reorderPoint: 10, importId: IMPORT_ID, raisedAt: "2026-03-01T07:00:00.000Z" },
      ],
      nextCursor: encodeCursor("2026-03-01T07:00:00.000Z"),
    },
  });
  assert.deepEqual(store.matching(/FROM low_stock_alerts/)[0].params, [WAREHOUSE.id, null, 3]);
});

test("reads alerts from the cursor and ends without one on the last page", async () => {
  const store = db([alertRow("AB-5", 0, 4, "2026-02-24T16:45:00.000Z")]);
  const cursor = encodeCursor("2026-03-01T07:00:00.000Z");
  const response = await listLowStockAlerts(testDeps(store))(get("low-stock-alerts", "north", `cursor=${cursor}`));
  assert.equal((response.body as { nextCursor: string | null }).nextCursor, null);
  assert.deepEqual(store.matching(/FROM low_stock_alerts/)[0].params, [WAREHOUSE.id, "2026-03-01T07:00:00.000Z", 51]);
});

test("refuses a bad limit or cursor, and answers not_found for an unknown warehouse", async () => {
  const handler = listLowStockAlerts(testDeps(db()));
  for (const query of ["limit=0", "limit=201", "cursor=%%%", `cursor=${encodeCursor("ab-5")}`]) {
    await assert.rejects(handler(get("low-stock-alerts", "north", query)), (error: unknown) => error instanceof AppError && error.code === "bad_request", query);
  }
  const unknown = (error: unknown) => error instanceof AppError && error.code === "not_found";
  await assert.rejects(handler(get("low-stock-alerts", "south")), unknown);
  await assert.rejects(reorderReport(testDeps(db()))(get("reorder-report", "south")), unknown);
});
