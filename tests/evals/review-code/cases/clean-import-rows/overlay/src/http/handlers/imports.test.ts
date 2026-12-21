import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../../domain/errors.ts";
import { FakeDb } from "../../testing/fake-db.ts";
import { IMPORT_ID, WAREHOUSE_ROW, importDbRow, storedRow, testDeps } from "../../testing/fixtures.ts";
import { encodeCursor } from "../params.ts";
import type { HttpRequest } from "../router.ts";
import { confirm, createImport, getImport, listRows } from "./imports.ts";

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

function rowsDb(rows: readonly Record<string, unknown>[]): FakeDb {
  return new FakeDb()
    .on(/FROM imports WHERE id = \$1$/, params => (params[0] === IMPORT_ID ? [importDbRow()] : []))
    .on(/FROM import_rows WHERE import_id = \$1 AND line > \$2/, () => rows);
}

function rowsRequest(query = "", id = IMPORT_ID): HttpRequest {
  return request({ method: "GET", path: `/imports/${id}/rows`, query: new URLSearchParams(query), params: { id } });
}

test("lists an import's rows in file order with a cursor when more follow", async () => {
  const db = rowsDb([
    storedRow(2, "AB-1", 10, "unchanged"),
    storedRow(3, "AB-2", 15, "update", { supplier_sku: "BX-200" }),
    storedRow(5, "AB-3", 7, "create"),
  ]);
  const response = await listRows(testDeps(db))(rowsRequest("limit=2"));
  assert.deepEqual(response, {
    status: 200,
    body: {
      rows: [
        { line: 2, sku: "AB-1", name: "AB-1 name", quantity: 10, supplierSku: null, action: "unchanged" },
        { line: 3, sku: "AB-2", name: "AB-2 name", quantity: 15, supplierSku: "BX-200", action: "update" },
      ],
      nextCursor: encodeCursor("3"),
    },
  });
  assert.deepEqual(db.matching(/FROM import_rows/)[0].params, [IMPORT_ID, 0, 3]);
});

test("reads rows after the cursor and ends without one on the last page", async () => {
  const db = rowsDb([storedRow(5, "AB-3", 7, "create")]);
  const response = await listRows(testDeps(db))(rowsRequest(`cursor=${encodeCursor("3")}`, IMPORT_ID.toUpperCase()));
  const body = response.body as { rows: readonly { line: number }[]; nextCursor: string | null };
  assert.deepEqual(body.rows.map(row => row.line), [5]);
  assert.equal(body.nextCursor, null);
  assert.deepEqual(db.matching(/FROM import_rows/)[0].params, [IMPORT_ID, 3, 51]);
});

test("answers an empty page when no row follows the cursor", async () => {
  const db = rowsDb([]);
  const response = await listRows(testDeps(db))(rowsRequest(`limit=200&cursor=${encodeCursor("2147483647")}`));
  assert.deepEqual(response, { status: 200, body: { rows: [], nextCursor: null } });
  assert.deepEqual(db.matching(/FROM import_rows/)[0].params, [IMPORT_ID, 2147483647, 201]);
});

test("listing rows refuses a bad limit or cursor before it reads anything", async () => {
  const db = rowsDb([]);
  const handler = listRows(testDeps(db));
  const cursors = ["0", "-3", "1.5", "007", "abc", "2147483648", "99999999999"].map(key => `cursor=${encodeCursor(key)}`);
  for (const query of ["limit=0", "limit=201", "limit=ten", "cursor=%%%", ...cursors]) {
    assert.equal((await refusal(handler(rowsRequest(query)))).code, "bad_request", query);
  }
  assert.equal(db.calls.length, 0);
});

test("listing rows answers 404 for an unknown or malformed import id", async () => {
  const db = rowsDb([]);
  const handler = listRows(testDeps(db));
  assert.equal((await refusal(handler(rowsRequest("", "6d0f1f0e-3c1b-4f0a-9d39-000000000000")))).code, "not_found");
  assert.equal((await refusal(handler(rowsRequest("", "12")))).code, "not_found");
  assert.equal(db.matching(/FROM import_rows/).length, 0);
});
