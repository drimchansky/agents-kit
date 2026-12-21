import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../../domain/errors.ts";
import { FakeDb } from "../../testing/fake-db.ts";
import { IMPORT_ID, UNPLACED_ROW, WAREHOUSE_ROW, importDbRow, testDeps } from "../../testing/fixtures.ts";
import type { HttpRequest } from "../router.ts";
import { confirm, createImport, getImport } from "./imports.ts";

function request(extra: Partial<HttpRequest>): HttpRequest {
  return { method: "POST", path: "/", query: new URLSearchParams(), headers: {}, body: Buffer.alloc(0), params: {}, ...extra };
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

test("an upload answers 201 with the preview and records who sent it", async () => {
  const db = new FakeDb()
    .on(/FROM warehouses WHERE code = \$1$/, () => [WAREHOUSE_ROW])
    .on(/FROM items WHERE warehouse_id = \$1 AND sku_key = ANY/)
    .on(/^INSERT INTO imports /, () => 1)
    .on(/^INSERT INTO import_rows /, () => 2);
  const response = await createImport(testDeps(db))(
    request({
      params: { code: "north" },
      query: new URLSearchParams({ filename: "../../counts/march.csv" }),
      headers: { "x-actor": " dana " },
      body: Buffer.from("sku,quantity\nAB-1,4\nAB-2,9\n"),
    }),
  );
  const body = response.body as Record<string, unknown>;
  assert.equal(response.status, 201);
  assert.equal(body.status, "previewed");
  assert.equal(body.filename, "march.csv");
  assert.equal(body.createdBy, "dana");
  assert.equal(body.rowCount, 2);
  assert.match(String(body.fingerprint), /^[0-9a-f]{64}$/);
  assert.equal("warehouseId" in body, false);
});

test("an upload names a default file and actor when the request gives none", async () => {
  const db = new FakeDb()
    .on(/FROM warehouses WHERE code = \$1$/, () => [WAREHOUSE_ROW])
    .on(/FROM items WHERE/)
    .on(/^INSERT INTO /, () => 1);
  const response = await createImport(testDeps(db))(request({ params: { code: "north" }, body: Buffer.from("sku,quantity\nAB-1,4\n") }));
  const body = response.body as Record<string, unknown>;
  assert.equal(body.filename, "upload.csv");
  assert.equal(body.createdBy, "api");
});

test("an upload answers 409 stock_not_placed until the warehouse's stock is placed, and stores nothing", async () => {
  const db = new FakeDb().on(/FROM warehouses WHERE code = \$1$/, () => [UNPLACED_ROW]);
  const error = await refusal(createImport(testDeps(db))(request({ params: { code: "north" }, body: Buffer.from("sku,quantity\nAB-1,4\n") })));
  assert.equal(error.code, "stock_not_placed");
  assert.equal(error.status, 409);
  assert.equal(error.message, "stock in warehouse north is not placed in locations yet");
  assert.equal(db.calls.length, 1);
});

test("reading an import answers 404 for an unknown or malformed id", async () => {
  const db = new FakeDb().on(/FROM imports WHERE id = \$1$/, params => (params[0] === IMPORT_ID ? [importDbRow()] : []));
  const handler = getImport(testDeps(db));
  const found = await handler(request({ method: "GET", params: { id: IMPORT_ID.toUpperCase() } }));
  assert.equal((found.body as Record<string, unknown>).id, IMPORT_ID);
  assert.equal((await refusal(handler(request({ params: { id: "6d0f1f0e-3c1b-4f0a-9d39-000000000000" } })))).code, "not_found");
  assert.equal((await refusal(handler(request({ params: { id: "12" } })))).code, "not_found");
  assert.equal(db.calls.length, 2);
});

test("confirm needs a JSON body with a fingerprint", async () => {
  const handler = confirm(testDeps(new FakeDb()));
  for (const body of ["", "[]", "{}", '{"fingerprint":7}']) {
    const error = await refusal(handler(request({ params: { id: IMPORT_ID }, body: Buffer.from(body) })));
    assert.equal(error.code, "bad_request", body);
  }
});

test("confirm answers 202 with the confirmed import", async () => {
  const row = importDbRow();
  const db = new FakeDb()
    .on(/FROM imports WHERE id = \$1 FOR UPDATE$/, () => [row])
    .on(/FROM warehouses WHERE id = \$1$/, () => [WAREHOUSE_ROW])
    .on(/^UPDATE imports SET status = 'confirmed'/, () => [{ ...row, status: "confirmed", confirmed_at: "2026-03-02T09:30:00.000Z" }])
    .on(/^INSERT INTO jobs /, () => 1);
  const response = await confirm(testDeps(db))(
    request({ params: { id: IMPORT_ID }, body: Buffer.from(JSON.stringify({ fingerprint: "f".repeat(64) })) }),
  );
  assert.equal(response.status, 202);
  assert.equal((response.body as Record<string, unknown>).status, "confirmed");
});
