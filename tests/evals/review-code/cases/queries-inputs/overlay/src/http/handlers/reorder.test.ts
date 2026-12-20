import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../../domain/errors.ts";
import { FakeDb } from "../../testing/fake-db.ts";
import { WAREHOUSE_ROW, itemRow, testDeps } from "../../testing/fixtures.ts";
import type { HttpRequest } from "../router.ts";
import { reorderReport } from "./reorder.ts";

function get(code: string): HttpRequest {
  return { method: "GET", path: `/warehouses/${code}/reorder-report`, query: new URLSearchParams(), headers: {}, body: Buffer.alloc(0), params: { code } };
}

function db(): FakeDb {
  return new FakeDb()
    .on(/FROM warehouses WHERE code = \$1$/, params => (params[0] === "north" ? [WAREHOUSE_ROW] : []))
    .on(/FROM items WHERE warehouse_id = \$1 AND reorder_point IS NOT NULL/, () => [itemRow("AB-2", 3, { reorder_point: 10 })])
    .on(/FROM stock_movements WHERE item_id = \$1/, () => [{ units: 28 }]);
}

test("answers 200 with the report for the warehouse", async () => {
  const response = await reorderReport(testDeps(db()))(get("north"));
  const body = response.body as { warehouse: string; lines: { sku: string; suggestedQuantity: number }[] };
  assert.equal(response.status, 200);
  assert.equal(body.warehouse, "north");
  assert.deepEqual(
    body.lines.map(line => [line.sku, line.suggestedQuantity]),
    [["AB-2", 17]],
  );
});

test("answers not_found for an unknown warehouse", async () => {
  await assert.rejects(reorderReport(testDeps(db()))(get("south")), (error: unknown) => error instanceof AppError && error.code === "not_found");
});
