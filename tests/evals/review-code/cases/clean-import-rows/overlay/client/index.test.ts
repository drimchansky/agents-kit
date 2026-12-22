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

const ITEM = { sku: "AB-1", name: "Tape", quantity: 4, supplierSku: null, updatedAt: "2026-01-05T08:00:00.000Z" };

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

const ROW = { line: 2, sku: "AB-1", name: "Tape", quantity: 4, supplierSku: null, action: "update" };

test("listImportRows asks for one page of an import's rows", async () => {
  const sent: Sent[] = [];
  const page = await clientWith([Response.json({ rows: [ROW], nextCursor: "Mg" })], sent).listImportRows("imp 1", { limit: 20, cursor: "MQ" });
  assert.deepEqual(page, { rows: [ROW], nextCursor: "Mg" });
  assert.equal(sent[0].method, "GET");
  assert.equal(sent[0].url, "https://stock.example/imports/imp%201/rows?limit=20&cursor=MQ");
  assert.deepEqual(sent[0].headers, { "x-api-key": "k".repeat(24), "x-actor": "dana" });
});

test("listImportRows sends no query when the caller names no page", async () => {
  const sent: Sent[] = [];
  await clientWith([Response.json({ rows: [], nextCursor: null })], sent).listImportRows("imp-1");
  assert.equal(sent[0].url, "https://stock.example/imports/imp-1/rows");
});

test("allImportRows follows cursors to the last page", async () => {
  const sent: Sent[] = [];
  const client = clientWith(
    [Response.json({ rows: [ROW], nextCursor: "Mg" }), Response.json({ rows: [{ ...ROW, line: 3, sku: "AB-2" }], nextCursor: null })],
    sent,
  );
  const lines: number[] = [];
  for await (const row of client.allImportRows("imp-1")) lines.push(row.line);
  assert.deepEqual(lines, [2, 3]);
  assert.deepEqual(
    sent.map(request => new URL(request.url).search),
    ["?limit=200", "?limit=200&cursor=Mg"],
  );
});
