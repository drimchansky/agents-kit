import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../../domain/errors.ts";
import { FakeDb } from "../../testing/fake-db.ts";
import { WAREHOUSE, WAREHOUSE_ROW, testDeps } from "../../testing/fixtures.ts";
import type { HttpRequest } from "../router.ts";
import { createWebhook } from "./webhooks.ts";

function post(body: unknown): HttpRequest {
  return { method: "POST", path: "/warehouses/north/webhooks", query: new URLSearchParams(), headers: {}, body: Buffer.from(JSON.stringify(body)), params: { code: "north" } };
}

function db(): FakeDb {
  return new FakeDb().on(/FROM warehouses WHERE code = \$1$/, () => [WAREHOUSE_ROW]).on(/^INSERT INTO webhook_subscriptions /, () => 1);
}

test("creates a subscription and shows its secret once", async () => {
  const store = db();
  const response = await createWebhook(testDeps(store))(post({ url: "https://erp.example/hooks/stock", events: ["import.applied", "import.applied"] }));
  const body = response.body as { id: string; url: string; events: string[]; secret: string };
  assert.equal(response.status, 201);
  assert.deepEqual(body.events, ["import.applied"]);
  assert.ok(body.secret.length >= 32);
  assert.deepEqual(store.matching(/^INSERT INTO webhook_subscriptions /)[0].params, [body.id, WAREHOUSE.id, "https://erp.example/hooks/stock", body.secret, ["import.applied"]]);
});

test("refuses a URL that is not plain https and an unknown or empty event list", async () => {
  const handler = createWebhook(testDeps(db()));
  const bad = [
    { url: "http://erp.example/hooks", events: ["import.applied"] },
    { url: "https://user:pass@erp.example/hooks", events: ["import.applied"] },
    { url: "not a url", events: ["import.applied"] },
    { url: "https://erp.example/hooks", events: [] },
    { url: "https://erp.example/hooks", events: ["import.deleted"] },
    { url: "https://erp.example/hooks" },
  ];
  for (const body of bad) {
    await assert.rejects(handler(post(body)), (error: unknown) => error instanceof AppError && error.code === "bad_request", JSON.stringify(body));
  }
});
