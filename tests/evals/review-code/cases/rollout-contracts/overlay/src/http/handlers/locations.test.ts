import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../../domain/errors.ts";
import { FakeDb } from "../../testing/fake-db.ts";
import { IMPORT_ID, MAIN_ID, NOW, UNPLACED_ROW, WAREHOUSE, WAREHOUSE_ROW, locationId, locationRow, testDeps } from "../../testing/fixtures.ts";
import { encodeCursor } from "../params.ts";
import type { HttpRequest } from "../router.ts";
import { listBinMovements, listBinStock, listLocations, postArchive, postLocation, postLocationFile } from "./locations.ts";

function request(extra: Partial<HttpRequest> & { query?: URLSearchParams }): HttpRequest {
  return { method: "GET", path: "/", query: new URLSearchParams(), headers: {}, body: Buffer.alloc(0), params: { code: "north" }, ...extra };
}

function json(body: unknown, params: Record<string, string> = { code: "north" }): HttpRequest {
  return request({ method: "POST", body: Buffer.from(JSON.stringify(body)), params });
}

function warehouseDb(row: Record<string, unknown> = WAREHOUSE_ROW): FakeDb {
  return new FakeDb().on(/FROM warehouses WHERE code = \$1$/, params => (params[0] === "north" ? [row] : []));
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

test("lists locations by page, marks the default, and returns a cursor when more follow", async () => {
  const db = warehouseDb().on(/FROM locations WHERE warehouse_id/, () => [locationRow("A-01"), locationRow("MAIN"), locationRow("Q-1", { kind: "quarantine" })]);
  const response = await listLocations(testDeps(db))(request({ query: new URLSearchParams("limit=2") }));
  assert.deepEqual(response, {
    status: 200,
    body: {
      locations: [
        { code: "A-01", kind: "storage", default: false, archivedAt: null, createdAt: "2026-02-01T07:00:00.000Z" },
        { code: "MAIN", kind: "storage", default: true, archivedAt: null, createdAt: "2026-02-01T07:00:00.000Z" },
      ],
      nextCursor: encodeCursor("main"),
    },
  });
  assert.deepEqual(db.matching(/FROM locations/)[0].params, [WAREHOUSE.id, false, null, 3]);
});

test("lists archived locations too when asked, from the cursor", async () => {
  const db = warehouseDb().on(/FROM locations WHERE warehouse_id/, () => [locationRow("OLD", { archived_at: "2026-02-20T10:00:00.000Z" })]);
  const response = await listLocations(testDeps(db))(request({ query: new URLSearchParams(`archived=true&cursor=${encodeCursor("main")}`) }));
  assert.deepEqual((response.body as { locations: unknown[] }).locations, [
    { code: "OLD", kind: "storage", default: false, archivedAt: "2026-02-20T10:00:00.000Z", createdAt: "2026-02-01T07:00:00.000Z" },
  ]);
  assert.equal((response.body as { nextCursor: string | null }).nextCursor, null);
  assert.deepEqual(db.matching(/FROM locations/)[0].params, [WAREHOUSE.id, true, "main", 51]);
});

test("every location route answers 409 stock_not_placed for a warehouse whose stock is not placed", async () => {
  const deps = testDeps(warehouseDb(UNPLACED_ROW));
  const calls = [
    listLocations(deps)(request({})),
    postLocation(deps)(json({ code: "A-01" })),
    postLocationFile(deps)(request({ method: "POST", body: Buffer.from("code\nA-01\n") })),
    postArchive(deps)(request({ method: "POST", params: { code: "north", location: "A-01" } })),
    listBinStock(deps)(request({ params: { code: "north", location: "MAIN" } })),
    listBinMovements(deps)(request({ params: { code: "north", location: "MAIN" } })),
  ];
  for (const call of calls) {
    const error = await refusal(call);
    assert.equal(error.code, "stock_not_placed");
    assert.equal(error.status, 409);
  }
});

test("creating a location answers 201 and takes storage as the default kind", async () => {
  const db = warehouseDb().on(/^INSERT INTO locations /, () => 1);
  const response = await postLocation(testDeps(db))(json({ code: " Cold-2 " }));
  assert.deepEqual(response, {
    status: 201,
    body: { code: "Cold-2", kind: "storage", default: false, archivedAt: null, createdAt: NOW.toISOString() },
  });
  const quarantine = await postLocation(testDeps(db))(json({ code: "Q-1", kind: "quarantine" }));
  assert.equal((quarantine.body as { kind: string }).kind, "quarantine");
});

test("creating a location refuses a bad body before it reads the warehouse", async () => {
  const db = new FakeDb();
  const handler = postLocation(testDeps(db));
  for (const body of [{}, { code: 7 }, { code: "" }, { code: "A 01" }, { code: "x".repeat(33) }, { code: "A-01", kind: "cold" }, { code: "A-01", kind: null }]) {
    const error = await refusal(handler(json(body)));
    assert.equal(error.code, "bad_request", JSON.stringify(body));
  }
  assert.equal(db.calls.length, 0);
});

test("creating a location that exists answers 409 conflict", async () => {
  const db = warehouseDb().on(/^INSERT INTO locations /, () => 0);
  assert.equal((await refusal(postLocation(testDeps(db))(json({ code: "MAIN" })))).code, "conflict");
});

test("a location file answers 201 with how many codes were new", async () => {
  const db = warehouseDb().on(/^INSERT INTO locations /, () => 1);
  const response = await postLocationFile(testDeps(db))(request({ method: "POST", body: Buffer.from("code,kind\nA-01,\nQ-1,quarantine\n") }));
  assert.deepEqual(response, { status: 201, body: { created: 1, existing: 1 } });
});

test("archiving answers 200 with the archived location", async () => {
  const db = warehouseDb()
    .on(/FROM warehouses WHERE id = \$1 FOR UPDATE$/, () => [WAREHOUSE_ROW])
    .on(/FROM locations WHERE warehouse_id = \$1 AND code_key = \$2$/, () => [locationRow("A-01")])
    .on(/FROM item_stock WHERE location_id/, () => [{ skus: 0 }])
    .on(/^UPDATE locations SET archived_at/, params => [locationRow("A-01", { archived_at: params[1] })]);
  const response = await postArchive(testDeps(db))(request({ method: "POST", params: { code: "north", location: "a-01" } }));
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { code: "A-01", kind: "storage", default: false, archivedAt: NOW.toISOString(), createdAt: "2026-02-01T07:00:00.000Z" });
});

function binDb(): FakeDb {
  return warehouseDb().on(/FROM locations WHERE warehouse_id = \$1 AND code_key = \$2$/, params =>
    params[1] === "a-01" ? [locationRow("A-01")] : params[1] === "main" ? [locationRow("MAIN")] : [],
  );
}

test("bin stock lists a location's items by page in SKU order", async () => {
  const db = binDb().on(/FROM items i JOIN item_stock s/, () => [
    { sku: "AB-1", sku_key: "ab-1", name: "Tape", quantity: 4 },
    { sku: "AB-2", sku_key: "ab-2", name: "Box", quantity: 1 },
  ]);
  const response = await listBinStock(testDeps(db))(request({ params: { code: "north", location: "A-01" }, query: new URLSearchParams("limit=1") }));
  assert.deepEqual(response, { status: 200, body: { stock: [{ sku: "AB-1", name: "Tape", quantity: 4 }], nextCursor: encodeCursor("ab-1") } });
  assert.deepEqual(db.matching(/FROM items i JOIN item_stock s/)[0].params, [WAREHOUSE.id, locationId("A-01"), null, 2]);
});

test("bin stock and movements answer 404 for an unknown location", async () => {
  const deps = testDeps(binDb());
  assert.equal((await refusal(listBinStock(deps)(request({ params: { code: "north", location: "Z-9" } })))).code, "not_found");
  assert.equal((await refusal(listBinMovements(deps)(request({ params: { code: "north", location: "Z-9" } })))).code, "not_found");
});

test("movements come newest first with a cursor on the movement id", async () => {
  const db = binDb().on(/FROM stock_movements m/, () => [
    { id: "41", sku: "AB-1", delta: 3, reason: "move", location: "A-01", import_id: null, occurred_at: "2026-03-01T12:00:00.000Z" },
    { id: "40", sku: "AB-1", delta: -1, reason: "damaged", location: "A-01", import_id: null, occurred_at: "2026-03-01T11:00:00.000Z" },
  ]);
  const response = await listBinMovements(testDeps(db))(request({ params: { code: "north", location: "A-01" }, query: new URLSearchParams(`limit=1&cursor=${encodeCursor("42")}`) }));
  assert.deepEqual(response, {
    status: 200,
    body: {
      movements: [{ id: "41", sku: "AB-1", delta: 3, reason: "move", location: "A-01", importId: null, occurredAt: "2026-03-01T12:00:00.000Z" }],
      nextCursor: encodeCursor("41"),
    },
  });
  assert.deepEqual(db.matching(/FROM stock_movements m/)[0].params, [WAREHOUSE.id, locationId("A-01"), false, "42", 2]);
});

test("the default location's movements include those recorded before locations, shown without a location", async () => {
  const db = binDb().on(/FROM stock_movements m/, () => [
    { id: "12", sku: "AB-1", delta: 30, reason: "import", location: null, import_id: IMPORT_ID, occurred_at: "2026-01-05T08:00:00.000Z" },
  ]);
  const response = await listBinMovements(testDeps(db))(request({ params: { code: "north", location: "main" } }));
  const body = response.body as { movements: { location: string | null; importId: string | null }[] };
  assert.equal(body.movements[0].location, null);
  assert.equal(body.movements[0].importId, IMPORT_ID);
  assert.deepEqual(db.matching(/FROM stock_movements m/)[0].params, [WAREHOUSE.id, MAIN_ID, true, null, 51]);
});

test("movements refuse a cursor that is not a movement id", async () => {
  const error = await refusal(listBinMovements(testDeps(binDb()))(request({ params: { code: "north", location: "A-01" }, query: new URLSearchParams(`cursor=${encodeCursor("ab-1")}`) })));
  assert.equal(error.code, "bad_request");
});
