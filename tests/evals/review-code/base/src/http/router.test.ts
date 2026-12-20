import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import type { HttpRequest, IncomingRequest, Route } from "./router.ts";
import { createRouter } from "./router.ts";

const KEY = "k".repeat(24);

function request(method: string, path: string, headers: Record<string, string> = { "x-api-key": KEY }): IncomingRequest {
  const url = new URL(path, "http://localhost");
  return { method, path: url.pathname, query: url.searchParams, headers, body: Buffer.alloc(0) };
}

function router(routes: readonly Route[], logged: string[] = []) {
  return createRouter(routes, { apiKeys: [KEY, "second-key-second-key-second"], log: event => logged.push(event) });
}

const echo: Route = {
  method: "GET",
  path: "/warehouses/:code/items",
  handler: async (incoming: HttpRequest) => ({ status: 200, body: { code: incoming.params.code, limit: incoming.query.get("limit") } }),
};

test("routes by method and path and decodes path parameters", async () => {
  const response = await router([echo])(request("GET", "/warehouses/north%20depot/items?limit=5"));
  assert.deepEqual(response, { status: 200, body: { code: "north depot", limit: "5" } });
});

test("answers 404 for an unknown path and 405 with the allowed methods", async () => {
  const route = router([echo, { ...echo, method: "DELETE" }]);
  const missing = await route(request("GET", "/warehouses/north"));
  assert.equal(missing.status, 404);
  assert.equal((missing.body as { error: { code: string } }).error.code, "not_found");

  const wrongMethod = await route(request("POST", "/warehouses/north/items"));
  assert.equal(wrongMethod.status, 405);
  assert.deepEqual(wrongMethod.headers, { allow: "GET, DELETE" });
});

test("requires an API key except on open routes", async () => {
  const route = router([echo, { method: "GET", path: "/health", open: true, handler: async () => ({ status: 200, body: { status: "ok" } }) }]);
  assert.equal((await route(request("GET", "/warehouses/north/items", {}))).status, 401);
  assert.equal((await route(request("GET", "/warehouses/north/items", { "x-api-key": "k".repeat(23) }))).status, 401);
  assert.equal((await route(request("GET", "/warehouses/north/items", { "x-api-key": "second-key-second-key-second" }))).status, 200);
  assert.equal((await route(request("GET", "/health", {}))).status, 200);
});

test("turns an AppError into the error envelope", async () => {
  const failing: Route = {
    ...echo,
    handler: async () => {
      throw new AppError("invalid_csv", "2 rows cannot be read", { total: 2 });
    },
  };
  assert.deepEqual(await router([failing])(request("GET", "/warehouses/north/items")), {
    status: 422,
    body: { error: { code: "invalid_csv", message: "2 rows cannot be read", details: { total: 2 } } },
  });
});

test("hides and logs an unexpected failure", async () => {
  const logged: string[] = [];
  const failing: Route = {
    ...echo,
    handler: async () => {
      throw new Error("connection string: postgres://stockroom:hunter2@db");
    },
  };
  const response = await router([failing], logged)(request("GET", "/warehouses/north/items"));
  assert.equal(response.status, 500);
  assert.doesNotMatch(JSON.stringify(response.body), /hunter2/);
  assert.deepEqual(logged, ["http.unhandled"]);
});

test("refuses a path with broken percent-encoding", async () => {
  const response = await router([echo])({ ...request("GET", "/"), path: "/warehouses/%E0%A4%A/items" });
  assert.equal(response.status, 400);
});
