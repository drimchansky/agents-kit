import assert from "node:assert/strict";
import { test } from "node:test";
import { StockroomApiError, createClient } from "./index.ts";

interface Sent {
  readonly method: string;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: string | undefined;
}

function clientWith(answers: Response[], sent: Sent[] = []) {
  const fetchFake: typeof fetch = async (url, init) => {
    sent.push({ method: init?.method ?? "GET", url: String(url), headers: init?.headers as Record<string, string>, body: init?.body as string | undefined });
    const answer = answers.shift();
    if (!answer) throw new Error("no answer left");
    return answer;
  };
  return createClient({ baseUrl: "https://stock.example", apiKey: "k".repeat(24), actor: "dana", fetch: fetchFake });
}

const ITEM = { sku: "AB-1", name: "Tape", quantity: 4, reorderPoint: null, supplierSku: null, updatedAt: "2026-01-05T08:00:00.000Z" };

test("listItems sends the key, the actor, and the paging query", async () => {
  const sent: Sent[] = [];
  const page = await clientWith([Response.json({ items: [ITEM], nextCursor: null })], sent).listItems("north depot", { limit: 20, cursor: "YWItMQ" });
  assert.deepEqual(page, { items: [ITEM], nextCursor: null });
  assert.equal(sent[0].url, "https://stock.example/warehouses/north%20depot/items?limit=20&cursor=YWItMQ");
  assert.deepEqual(sent[0].headers, { "x-api-key": "k".repeat(24), "x-actor": "dana" });
});

test("a path in the base URL is kept, with or without a closing slash", async () => {
  for (const baseUrl of ["https://gw.example/stock", "https://gw.example/stock/"]) {
    const urls: string[] = [];
    const fetchFake: typeof fetch = async url => {
      urls.push(String(url));
      return Response.json({ items: [], nextCursor: null });
    };
    await createClient({ baseUrl, apiKey: "k".repeat(24), fetch: fetchFake }).listItems("north", { limit: 20 });
    assert.deepEqual(urls, ["https://gw.example/stock/warehouses/north/items?limit=20"]);
  }
});

test("allItems follows cursors to the last page", async () => {
  const sent: Sent[] = [];
  const client = clientWith(
    [Response.json({ items: [ITEM], nextCursor: "YWItMQ" }), Response.json({ items: [{ ...ITEM, sku: "AB-2" }], nextCursor: null })],
    sent,
  );
  const skus: string[] = [];
  for await (const item of client.allItems("north")) skus.push(item.sku);
  assert.deepEqual(skus, ["AB-1", "AB-2"]);
  assert.deepEqual(
    sent.map(request => new URL(request.url).search),
    ["?limit=200", "?limit=200&cursor=YWItMQ"],
  );
});

test("getReorderReport reads the report for one warehouse", async () => {
  const sent: Sent[] = [];
  const report = { warehouse: "north", generatedAt: "2026-03-02T09:30:00.000Z", windowDays: 28, supplierChecked: true, truncated: false, lines: [] };
  assert.deepEqual(await clientWith([Response.json(report)], sent).getReorderReport("north"), report);
  assert.equal(sent[0].method, "GET");
  assert.equal(sent[0].url, "https://stock.example/warehouses/north/reorder-report");
});

test("listLowStockAlerts pages like the item list, and allLowStockAlerts follows cursors", async () => {
  const sent: Sent[] = [];
  const alert = { sku: "AB-2", name: "Box, large", quantity: 3, reorderPoint: 10, importId: "imp-1", raisedAt: "2026-03-01T07:00:00.000Z" };
  const client = clientWith(
    [
      Response.json({ alerts: [alert], nextCursor: null }),
      Response.json({ alerts: [alert], nextCursor: "YWItMg" }),
      Response.json({ alerts: [{ ...alert, sku: "AB-5" }], nextCursor: null }),
    ],
    sent,
  );
  assert.deepEqual(await client.listLowStockAlerts("north", { limit: 10 }), { alerts: [alert], nextCursor: null });
  const skus: string[] = [];
  for await (const open of client.allLowStockAlerts("north")) skus.push(open.sku);
  assert.deepEqual(skus, ["AB-2", "AB-5"]);
  assert.deepEqual(
    sent.map(request => request.url.replace("https://stock.example/warehouses/north", "")),
    ["/low-stock-alerts?limit=10", "/low-stock-alerts?limit=200", "/low-stock-alerts?limit=200&cursor=YWItMg"],
  );
});

test("previewImport posts the CSV and confirmImport posts the fingerprint", async () => {
  const sent: Sent[] = [];
  const client = clientWith([Response.json({ id: "imp-1", status: "previewed" }, { status: 201 }), Response.json({ id: "imp-1", status: "confirmed" }, { status: 202 })], sent);
  await client.previewImport("north", "sku,quantity\nAB-1,4\n", "march count.csv");
  await client.confirmImport("imp-1", "f".repeat(64));
  assert.equal(sent[0].url, "https://stock.example/warehouses/north/imports?filename=march+count.csv");
  assert.equal(sent[0].headers["content-type"], "text/csv");
  assert.equal(sent[0].body, "sku,quantity\nAB-1,4\n");
  assert.equal(sent[1].url, "https://stock.example/imports/imp-1/confirm");
  assert.deepEqual(JSON.parse(sent[1].body ?? ""), { fingerprint: "f".repeat(64) });
});

test("waitForImport asks again until the import is applied or has failed", async () => {
  const sent: Sent[] = [];
  const view = { id: "imp-1", status: "confirmed", alerts: { raised: 0, open: 0 } };
  const client = clientWith(
    [Response.json(view), Response.json(view), Response.json({ ...view, status: "applied", alerts: { raised: 3, open: 3 } }), Response.json({ ...view, status: "failed" })],
    sent,
  );
  const applied = await client.waitForImport("imp-1", { intervalMs: 1 });
  assert.equal(applied.status, "applied");
  assert.deepEqual(applied.alerts, { raised: 3, open: 3 });
  assert.equal(sent.length, 3);
  assert.equal((await client.waitForImport("imp-1", { intervalMs: 1 })).status, "failed");
});

test("waitForImport gives up on an import nobody confirmed and on one that takes too long", async () => {
  const client = clientWith([Response.json({ id: "imp-1", status: "previewed" }), Response.json({ id: "imp-1", status: "confirmed" })]);
  await assert.rejects(client.waitForImport("imp-1"), /has not been confirmed/);
  await assert.rejects(client.waitForImport("imp-1", { intervalMs: 5, timeoutMs: 1 }), /was not applied in time/);
});

test("an error response becomes a StockroomApiError with its code and details", async () => {
  const client = clientWith([
    Response.json({ error: { code: "invalid_csv", message: "2 rows cannot be read", details: { total: 2 } } }, { status: 422 }),
    Response.json({ error: { code: "teapot", message: "short and stout" } }, { status: 418 }),
    new Response("<html>bad gateway</html>", { status: 502 }),
  ]);
  const known = await client.getImport("imp-1").catch((error: unknown) => error);
  assert.ok(known instanceof StockroomApiError);
  assert.deepEqual({ status: known.status, code: known.code, details: known.details }, { status: 422, code: "invalid_csv", details: { total: 2 } });

  const unknown = await client.getImport("imp-1").catch((error: unknown) => error);
  assert.ok(unknown instanceof StockroomApiError);
  assert.equal(unknown.code, "unknown");

  const html = await client.getImport("imp-1").catch((error: unknown) => error);
  assert.ok(html instanceof StockroomApiError);
  assert.equal(html.message, "the request failed with status 502");
});
