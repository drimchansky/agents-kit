import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../../domain/errors.ts";
import { FakeDb } from "../../testing/fake-db.ts";
import { WAREHOUSE, WAREHOUSE_ROW, itemRow, testDeps } from "../../testing/fixtures.ts";
import { encodeCursor } from "../params.ts";
import type { HttpRequest } from "../router.ts";
import { listItems } from "./items.ts";

function get(query: string, code = "north"): HttpRequest {
  return { method: "GET", path: `/warehouses/${code}/items`, query: new URLSearchParams(query), headers: {}, body: Buffer.alloc(0), params: { code } };
}

function stockDb(rows: readonly Record<string, unknown>[]): FakeDb {
  return new FakeDb().on(/FROM warehouses WHERE code = \$1$/, params => (params[0] === "north" ? [WAREHOUSE_ROW] : [])).on(/FROM items WHERE warehouse_id = \$1/, () => rows);
}

test("lists a page and returns a cursor when more items follow", async () => {
  const db = stockDb([itemRow("AB-1", 4), itemRow("AB-2", 9, { supplier_sku: "BX-200", reorder_point: 12 }), itemRow("AB-3", 1)]);
  const response = await listItems(testDeps(db))(get("limit=2"));
  assert.deepEqual(response, {
    status: 200,
    body: {
      items: [
        { sku: "AB-1", name: "AB-1 name", quantity: 4, reorderPoint: null, supplierSku: null, updatedAt: "2026-01-05T08:00:00.000Z" },
        { sku: "AB-2", name: "AB-2 name", quantity: 9, reorderPoint: 12, supplierSku: "BX-200", updatedAt: "2026-01-05T08:00:00.000Z" },
      ],
      nextCursor: encodeCursor("ab-2"),
    },
  });
  assert.deepEqual(db.matching(/FROM items/)[0].params, [WAREHOUSE.id, null, 3]);
});

test("reads from the cursor and ends without one on the last page", async () => {
  const db = stockDb([itemRow("AB-3", 1)]);
  const response = await listItems(testDeps(db))(get(`cursor=${encodeCursor("ab-2")}`));
  assert.equal((response.body as { nextCursor: string | null }).nextCursor, null);
  assert.deepEqual(db.matching(/FROM items/)[0].params, [WAREHOUSE.id, "ab-2", 51]);
});

test("refuses a bad limit, a bad cursor, and an unknown warehouse", async () => {
  const handler = listItems(testDeps(stockDb([])));
  for (const query of ["limit=0", "limit=201", "limit=ten", "cursor=%%%"]) {
    await assert.rejects(handler(get(query)), (error: unknown) => error instanceof AppError && error.code === "bad_request", query);
  }
  await assert.rejects(handler(get("", "south")), (error: unknown) => error instanceof AppError && error.code === "not_found");
});
