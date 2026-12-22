import assert from "node:assert/strict";
import { test } from "node:test";
import { ERROR_CODES, StockroomApiError, createClient } from "./index.ts";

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

const LOCATION = { code: "A-01", kind: "storage", default: false, archivedAt: null, createdAt: "2026-02-01T07:00:00.000Z" };

test("getItemStock reads an item's stock by bin", async () => {
  const sent: Sent[] = [];
  const stock = { sku: "AB-1", name: "Tape", quantity: 4, quarantined: 2, bins: [{ location: "A-01", kind: "storage", quantity: 4 }] };
  const answer = await clientWith([Response.json(stock)], sent).getItemStock("north", "AB 1/2");
  assert.deepEqual(answer, stock);
  assert.equal(sent[0].url, "https://stock.example/warehouses/north/items/AB%201%2F2/stock");
});

test("listLocations sends the paging query and asks for archived locations only when told", async () => {
  const sent: Sent[] = [];
  const client = clientWith([Response.json({ locations: [LOCATION], nextCursor: null }), Response.json({ locations: [], nextCursor: null })], sent);
  await client.listLocations("north", { limit: 20, cursor: "YS0wMQ", archived: true });
  await client.listLocations("north");
  assert.equal(sent[0].url, "https://stock.example/warehouses/north/locations?limit=20&cursor=YS0wMQ&archived=true");
  assert.equal(sent[1].url, "https://stock.example/warehouses/north/locations");
});

test("allLocations follows cursors with pages of 100", async () => {
  const sent: Sent[] = [];
  const client = clientWith(
    [Response.json({ locations: [LOCATION], nextCursor: "YS0wMQ" }), Response.json({ locations: [{ ...LOCATION, code: "A-02" }], nextCursor: null })],
    sent,
  );
  const codes: string[] = [];
  for await (const location of client.allLocations("north", { archived: true })) codes.push(location.code);
  assert.deepEqual(codes, ["A-01", "A-02"]);
  assert.deepEqual(
    sent.map(request => new URL(request.url).search),
    ["?limit=100&archived=true", "?limit=100&cursor=YS0wMQ&archived=true"],
  );
});

test("createLocation posts a code and a kind, and createLocations posts a CSV", async () => {
  const sent: Sent[] = [];
  const client = clientWith([Response.json(LOCATION, { status: 201 }), Response.json({ created: 2, existing: 1 }, { status: 201 })], sent);
  await client.createLocation("north", "A-01");
  assert.deepEqual(await client.createLocations("north", "code\nA-01\nA-02\nMAIN\n"), { created: 2, existing: 1 });
  assert.equal(sent[0].url, "https://stock.example/warehouses/north/locations");
  assert.deepEqual(JSON.parse(sent[0].body ?? ""), { code: "A-01", kind: "storage" });
  assert.equal(sent[1].url, "https://stock.example/warehouses/north/locations/bulk");
  assert.equal(sent[1].headers["content-type"], "text/csv");
});

test("archiveLocation posts to the location's archive path", async () => {
  const sent: Sent[] = [];
  await clientWith([Response.json({ ...LOCATION, archivedAt: "2026-03-02T09:30:00.000Z" })], sent).archiveLocation("north", "A-01");
  assert.equal(sent[0].method, "POST");
  assert.equal(sent[0].url, "https://stock.example/warehouses/north/locations/A-01/archive");
  assert.equal(sent[0].body, undefined);
});

test("allBinStock follows cursors with pages of 100 and listBinMovements reads one page", async () => {
  const sent: Sent[] = [];
  const client = clientWith(
    [
      Response.json({ stock: [{ sku: "AB-1", name: "Tape", quantity: 4 }], nextCursor: "YWItMQ" }),
      Response.json({ stock: [{ sku: "AB-2", name: "Box", quantity: 1 }], nextCursor: null }),
      Response.json({ movements: [], nextCursor: null }),
    ],
    sent,
  );
  const skus: string[] = [];
  for await (const stock of client.allBinStock("north", "A-01")) skus.push(stock.sku);
  await client.listBinMovements("north", "A-01", { cursor: "NDE" });
  assert.deepEqual(skus, ["AB-1", "AB-2"]);
  assert.deepEqual(
    sent.map(request => request.url),
    [
      "https://stock.example/warehouses/north/locations/A-01/stock?limit=100",
      "https://stock.example/warehouses/north/locations/A-01/stock?limit=100&cursor=YWItMQ",
      "https://stock.example/warehouses/north/locations/A-01/movements?cursor=NDE",
    ],
  );
});

test("moveStock and adjustStock post their requests as JSON", async () => {
  const sent: Sent[] = [];
  const client = clientWith(
    [
      Response.json({ sku: "AB-1", from: "MAIN", to: "A-01", quantity: 2, movedAt: "2026-03-02T09:30:00.000Z" }, { status: 201 }),
      Response.json({ sku: "AB-1", location: "Q-1", delta: -1, reason: "damaged", quantity: 1, adjustedAt: "2026-03-02T09:30:00.000Z" }, { status: 201 }),
    ],
    sent,
  );
  const moved = await client.moveStock("north", { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 2 });
  const adjusted = await client.adjustStock("north", { sku: "AB-1", location: "Q-1", delta: -1, reason: "damaged" });
  assert.equal(moved.movedAt, "2026-03-02T09:30:00.000Z");
  assert.equal(adjusted.quantity, 1);
  assert.equal(sent[0].url, "https://stock.example/warehouses/north/moves");
  assert.deepEqual(JSON.parse(sent[0].body ?? ""), { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 2 });
  assert.equal(sent[1].url, "https://stock.example/warehouses/north/adjustments");
  assert.deepEqual(JSON.parse(sent[1].body ?? ""), { sku: "AB-1", location: "Q-1", delta: -1, reason: "damaged" });
});

test("the location and stock error codes keep their code and details", async () => {
  const answers = [
    Response.json({ error: { code: "insufficient_stock", message: "location Q-1 holds 1 of AB-1", details: { available: 1 } } }, { status: 409 }),
    Response.json({ error: { code: "location_archived", message: "location OLD is archived", details: {} } }, { status: 409 }),
    Response.json({ error: { code: "location_in_use", message: "location A-01 still holds stock of 2 items", details: { skus: 2 } } }, { status: 409 }),
    Response.json({ error: { code: "stock_not_placed", message: "stock in warehouse north is not placed in locations yet", details: {} } }, { status: 409 }),
  ];
  const client = clientWith(answers);
  const seen: [string, Readonly<Record<string, unknown>>][] = [];
  for (let index = 0; index < 4; index += 1) {
    const error = await client.moveStock("north", { sku: "AB-1", from: "Q-1", to: "MAIN", quantity: 2 }).catch((failure: unknown) => failure);
    assert.ok(error instanceof StockroomApiError);
    assert.equal(error.status, 409);
    seen.push([error.code, error.details]);
  }
  assert.deepEqual(seen, [
    ["insufficient_stock", { available: 1 }],
    ["location_archived", {}],
    ["location_in_use", { skus: 2 }],
    ["stock_not_placed", {}],
  ]);
  assert.ok(ERROR_CODES.includes("stock_not_placed"));
});

test("location codes are encoded as one path segment each", async () => {
  const sent: Sent[] = [];
  const client = clientWith(
    [
      Response.json({ stock: [], nextCursor: null }),
      Response.json({ movements: [], nextCursor: null }),
      Response.json({ ...LOCATION, code: "A 01" }),
    ],
    sent,
  );
  await client.listBinStock("north", "A-01?x", { limit: 5 });
  await client.listBinMovements("north", "B/2");
  await client.archiveLocation("north", "A 01");
  assert.deepEqual(
    sent.map(request => request.url),
    [
      "https://stock.example/warehouses/north/locations/A-01%3Fx/stock?limit=5",
      "https://stock.example/warehouses/north/locations/B%2F2/movements",
      "https://stock.example/warehouses/north/locations/A%2001/archive",
    ],
  );
});
