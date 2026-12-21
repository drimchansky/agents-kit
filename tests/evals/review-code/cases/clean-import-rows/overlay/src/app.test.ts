import assert from "node:assert/strict";
import { test } from "node:test";
import { routes } from "./app.ts";
import { encodeCursor } from "./http/params.ts";
import type { HttpResponse, IncomingRequest } from "./http/router.ts";
import { createRouter } from "./http/router.ts";
import { FakeDb } from "./testing/fake-db.ts";
import { IMPORT_ID, importDbRow, storedRow, testDeps } from "./testing/fixtures.ts";

const API_KEY = "k".repeat(24);
const ROWS_PATH = `/imports/${IMPORT_ID}/rows`;

function send(db: FakeDb, extra: Partial<IncomingRequest>): Promise<HttpResponse> {
  const deps = testDeps(db);
  const router = createRouter(routes(deps), { apiKeys: [API_KEY], log: deps.log });
  return router({ method: "GET", path: "/health", query: new URLSearchParams(), headers: { "x-api-key": API_KEY }, body: Buffer.alloc(0), ...extra });
}

test("the rows route pages through an import's rows", async () => {
  const db = new FakeDb()
    .on(/FROM imports WHERE id = \$1$/, () => [importDbRow()])
    .on(/FROM import_rows WHERE import_id = \$1 AND line > \$2/, () => [storedRow(2, "AB-1", 10, "unchanged"), storedRow(3, "AB-2", 15, "update")]);
  const response = await send(db, { path: ROWS_PATH, query: new URLSearchParams("limit=1") });
  assert.deepEqual(response, {
    status: 200,
    body: {
      rows: [{ line: 2, sku: "AB-1", name: "AB-1 name", quantity: 10, supplierSku: null, action: "unchanged" }],
      nextCursor: encodeCursor("2"),
    },
  });
});

test("the rows route needs an API key and reads nothing without one", async () => {
  const db = new FakeDb();
  const response = await send(db, { path: ROWS_PATH, headers: {} });
  assert.equal(response.status, 401);
  assert.equal(db.calls.length, 0);
});

test("the rows route takes GET only, and the import route still answers beside it", async () => {
  const db = new FakeDb().on(/FROM imports WHERE id = \$1$/, () => [importDbRow()]);
  const refused = await send(db, { path: ROWS_PATH, method: "POST" });
  assert.equal(refused.status, 405);
  assert.deepEqual(refused.headers, { allow: "GET" });

  const record = await send(db, { path: `/imports/${IMPORT_ID}` });
  assert.equal(record.status, 200);
  assert.equal((record.body as Record<string, unknown>).id, IMPORT_ID);
});

test("health stays open", async () => {
  assert.deepEqual(await send(new FakeDb(), { headers: {} }), { status: 200, body: { status: "ok" } });
});
