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

const TRANSFER = {
  id: "tr-1",
  status: "requested",
  source: "north",
  destination: "south",
  reference: "PO-1182",
  lineCount: 1,
  units: 5,
  receivedUnits: null,
  createdBy: "dana",
  createdAt: "2026-03-02T09:30:00.000Z",
  dispatchedAt: null,
  dueAt: null,
  closedAt: null,
  error: null,
};

test("requestTransfer posts the request as JSON and getTransfer reads it back", async () => {
  const sent: Sent[] = [];
  const client = clientWith([Response.json(TRANSFER, { status: 202 }), Response.json(TRANSFER)], sent);
  const wanted = { destination: "south", reference: "PO-1182", lines: [{ sku: "AB-1", quantity: 5 }] };
  assert.deepEqual(await client.requestTransfer("north depot", wanted), TRANSFER);
  assert.deepEqual(await client.getTransfer("tr-1"), TRANSFER);

  assert.equal(sent[0].method, "POST");
  assert.equal(sent[0].url, "https://stock.example/warehouses/north%20depot/transfers");
  assert.equal(sent[0].headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(sent[0].body ?? ""), wanted);
  assert.equal(sent[1].url, "https://stock.example/transfers/tr-1");
});

test("listTransfers sends the direction and the paging query", async () => {
  const sent: Sent[] = [];
  const client = clientWith([Response.json({ transfers: [TRANSFER], nextCursor: "bmV4dA" }), Response.json({ transfers: [], nextCursor: null })], sent);
  const page = await client.listTransfers("north", { direction: "incoming", limit: 10, cursor: "cHJldg" });
  await client.listTransfers("north");
  assert.deepEqual(page, { transfers: [TRANSFER], nextCursor: "bmV4dA" });
  assert.deepEqual(
    sent.map(request => request.url),
    ["https://stock.example/warehouses/north/transfers?direction=incoming&limit=10&cursor=cHJldg", "https://stock.example/warehouses/north/transfers"],
  );
});

test("allTransferLines follows cursors to the last page", async () => {
  const sent: Sent[] = [];
  const line = { line: 1, sku: "AB-1", name: "Tape", quantity: 5, receivedQuantity: null };
  const client = clientWith(
    [Response.json({ lines: [line], nextCursor: "MQ" }), Response.json({ lines: [{ ...line, line: 2, sku: "AB-2" }], nextCursor: null })],
    sent,
  );
  const skus: string[] = [];
  for await (const entry of client.allTransferLines("tr-1")) skus.push(entry.sku);
  assert.deepEqual(skus, ["AB-1", "AB-2"]);
  assert.deepEqual(
    sent.map(request => new URL(request.url).pathname + new URL(request.url).search),
    ["/transfers/tr-1/lines?limit=500", "/transfers/tr-1/lines?limit=500&cursor=MQ"],
  );
});

test("receiveTransfer sends lines only when given, and cancelTransfer posts no body", async () => {
  const sent: Sent[] = [];
  const client = clientWith([Response.json(TRANSFER, { status: 202 }), Response.json(TRANSFER, { status: 202 }), Response.json(TRANSFER)], sent);
  await client.receiveTransfer("tr-1");
  await client.receiveTransfer("tr-1", [{ sku: "AB-1", quantity: 3 }]);
  await client.cancelTransfer("tr-1");

  assert.deepEqual(
    sent.map(request => [request.method, new URL(request.url).pathname, request.body]),
    [
      ["POST", "/transfers/tr-1/receive", undefined],
      ["POST", "/transfers/tr-1/receive", JSON.stringify({ lines: [{ sku: "AB-1", quantity: 3 }] })],
      ["POST", "/transfers/tr-1/cancel", undefined],
    ],
  );
  assert.equal("content-type" in sent[0].headers, false);
});

test("the client knows the transfer error codes", async () => {
  const client = clientWith([
    Response.json({ error: { code: "transfer_not_receivable", message: "transfer tr-1 is received, not in transit", details: { status: "received" } } }, { status: 409 }),
    Response.json({ error: { code: "transfer_not_cancellable", message: "too late" } }, { status: 409 }),
    Response.json({ error: { code: "invalid_transfer", message: "1 lines cannot be read", details: { total: 1 } } }, { status: 422 }),
  ]);
  const codes: string[] = [];
  for (const call of [() => client.receiveTransfer("tr-1"), () => client.cancelTransfer("tr-1"), () => client.requestTransfer("north", { destination: "south", lines: [] })]) {
    const error = await call().catch((caught: unknown) => caught);
    assert.ok(error instanceof StockroomApiError);
    codes.push(error.code);
  }
  assert.deepEqual(codes, ["transfer_not_receivable", "transfer_not_cancellable", "invalid_transfer"]);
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
