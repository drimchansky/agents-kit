import assert from "node:assert/strict";
import { test } from "node:test";
import { routes } from "./app.ts";
import { createRouter } from "./http/router.ts";
import { FakeDb } from "./testing/fake-db.ts";
import { UNPLACED_ROW, testDeps } from "./testing/fixtures.ts";

const KEY = "k".repeat(24);

function call(method: string, path: string) {
  const db = new FakeDb().on(/FROM warehouses WHERE code = \$1$/, () => [UNPLACED_ROW]);
  const route = createRouter(routes(testDeps(db)), { apiKeys: [KEY], log: () => undefined });
  const url = new URL(path, "http://localhost");
  return route({ method, path: url.pathname, query: url.searchParams, headers: { "x-api-key": KEY }, body: Buffer.from("{}") });
}

test("each location and stock route reaches its handler", async () => {
  const paths: [string, string][] = [
    ["GET", "/warehouses/north/items/AB-1/stock"],
    ["GET", "/warehouses/north/locations"],
    ["POST", "/warehouses/north/locations"],
    ["POST", "/warehouses/north/locations/bulk"],
    ["POST", "/warehouses/north/locations/A-01/archive"],
    ["GET", "/warehouses/north/locations/A-01/stock"],
    ["GET", "/warehouses/north/locations/A-01/movements"],
    ["POST", "/warehouses/north/moves"],
    ["POST", "/warehouses/north/adjustments"],
  ];
  for (const [method, path] of paths) {
    const response = await call(method, path);
    assert.ok(response.status === 409 || response.status === 400, `${method} ${path} answered ${response.status}`);
  }
});

test("a location named bulk is still reachable through its own routes", async () => {
  assert.equal((await call("GET", "/warehouses/north/locations/bulk/stock")).status, 409);
  const bulk = await call("GET", "/warehouses/north/locations/bulk");
  assert.equal(bulk.status, 405);
  assert.deepEqual(bulk.headers, { allow: "POST" });
});

test("the location list and creation share one path and refuse other methods", async () => {
  const response = await call("DELETE", "/warehouses/north/locations");
  assert.equal(response.status, 405);
  assert.deepEqual(response.headers, { allow: "GET, POST" });
});
