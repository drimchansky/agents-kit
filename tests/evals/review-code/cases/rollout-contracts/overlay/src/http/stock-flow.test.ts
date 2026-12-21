import assert from "node:assert/strict";
import { test } from "node:test";
import { routes } from "../app.ts";
import type { Job } from "../domain/types.ts";
import { jobHandlers } from "../jobs/handlers.ts";
import { queuePlacements } from "../stock/placement.ts";
import { WAREHOUSE, testDeps } from "../testing/fixtures.ts";
import { MemoryStock } from "../testing/memory-stock.ts";
import { createRouter } from "./router.ts";

const KEY = "k".repeat(24);

type Body = Record<string, any>;

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function stockroom(items: Readonly<Record<string, number>>) {
  const store = new MemoryStock();
  for (const [sku, quantity] of Object.entries(items)) store.addItem(sku, quantity);
  let ids = 0;
  const deps = testDeps(store.db, { newId: () => uuid((ids += 1)) });
  const route = createRouter(routes(deps), { apiKeys: [KEY], log: () => undefined });
  const signal = new AbortController().signal;

  async function call(method: string, path: string, body?: string | object) {
    const url = new URL(path, "http://localhost");
    const raw = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
    const response = await route({ method, path: url.pathname, query: url.searchParams, headers: { "x-api-key": KEY, "x-actor": "dana" }, body: Buffer.from(raw) });
    return { status: response.status, body: response.body as Body };
  }

  async function runJobs(kind: string): Promise<number> {
    const handler = jobHandlers(deps)[kind];
    let ran = 0;
    for (const row of store.jobs) {
      if (row.kind !== kind || row.status !== "queued") continue;
      const job: Job = { id: String(row.id), kind, payload: row.payload as Body, status: "running", attempts: 1, runAt: "2026-03-02T09:30:00.000Z", lockedBy: "worker-a", lockedUntil: null };
      await handler(job, signal);
      row.status = "done";
      ran += 1;
    }
    return ran;
  }

  async function placed() {
    await queuePlacements(deps);
    await runJobs("place_stock");
  }

  return { store, deps, call, runJobs, placed };
}

async function allPages(call: ReturnType<typeof stockroom>["call"], path: string, field: string, limit: number): Promise<unknown[][]> {
  const pages: unknown[][] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ limit: String(limit) });
    if (cursor !== null) query.set("cursor", cursor);
    const response = await call("GET", `${path}?${query}`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    pages.push(response.body[field]);
    cursor = response.body.nextCursor;
  } while (cursor !== null);
  return pages;
}

test("a warehouse answers stock routes once the place_stock job queued for it has run", async () => {
  const { store, deps, call, runJobs } = stockroom({ "AB-1": 30, "AB-2": 4 });
  const before = await call("GET", "/warehouses/north/locations");
  assert.equal(before.status, 409);
  assert.equal(before.body.error.code, "stock_not_placed");
  assert.equal((await call("POST", "/warehouses/north/imports", "sku,quantity\nAB-1,3\n")).body.error.code, "stock_not_placed");

  assert.deepEqual(await queuePlacements(deps), { queued: 1, unplaced: 1 });
  assert.deepEqual(await queuePlacements(deps), { queued: 0, unplaced: 1 });
  assert.equal(await runJobs("place_stock"), 1);
  assert.deepEqual(await queuePlacements(deps), { queued: 0, unplaced: 0 });
  assert.equal(store.jobs.length, 1);

  const after = await call("GET", "/warehouses/north/locations");
  assert.equal(after.status, 200);
  assert.deepEqual(
    after.body.locations.map((location: Body) => [location.code, location.kind, location.default]),
    [["MAIN", "storage", true]],
  );
  const stock = await call("GET", "/warehouses/north/items/ab-1/stock");
  assert.deepEqual(stock.body, { sku: "AB-1", name: "AB-1 name", quantity: 30, quarantined: 0, bins: [{ location: "MAIN", kind: "storage", quantity: 30 }] });
  assert.deepEqual(store.unbalanced(), []);
});

test("locations are created one at a time and from a file, then listed page by page", async () => {
  const { call, placed } = stockroom({ "AB-1": 1 });
  await placed();
  const created = await call("POST", "/warehouses/north/locations", { code: "A-01" });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body, { code: "A-01", kind: "storage", default: false, archivedAt: null, createdAt: "2026-03-02T09:30:00.000Z" });
  const taken = await call("POST", "/warehouses/north/locations", { code: "a-01", kind: "quarantine" });
  assert.equal(taken.status, 409);
  assert.equal(taken.body.error.code, "conflict");

  const file = await call("POST", "/warehouses/north/locations/bulk", "code,kind\nA-01,\nA-02,\nA-03,storage\nQ-1,quarantine\n");
  assert.deepEqual(file, { status: 201, body: { created: 3, existing: 1 } });

  const pages = await allPages(call, "/warehouses/north/locations", "locations", 2);
  assert.deepEqual(
    pages.map(page => page.map(location => (location as Body).code)),
    [["A-01", "A-02"], ["A-03", "MAIN"], ["Q-1"]],
  );
  assert.equal((pages[2][0] as Body).kind, "quarantine");
});

test("moves show up in item stock, bin stock, and the movement lists of both locations", async () => {
  const { store, call, placed } = stockroom({ "AB-1": 30, "AB-2": 8, "AB-3": 5 });
  await placed();
  await call("POST", "/warehouses/north/locations", { code: "A-01" });
  for (const [sku, quantity] of [["AB-1", 10], ["AB-2", 8], ["AB-3", 2]] as const) {
    const moved = await call("POST", "/warehouses/north/moves", { sku, from: "MAIN", to: "A-01", quantity });
    assert.equal(moved.status, 201, JSON.stringify(moved.body));
    assert.deepEqual(moved.body, { sku, from: "MAIN", to: "A-01", quantity, movedAt: "2026-03-02T09:30:00.000Z" });
  }

  assert.deepEqual((await call("GET", "/warehouses/north/items/AB-1/stock")).body, {
    sku: "AB-1",
    name: "AB-1 name",
    quantity: 30,
    quarantined: 0,
    bins: [
      { location: "A-01", kind: "storage", quantity: 10 },
      { location: "MAIN", kind: "storage", quantity: 20 },
    ],
  });
  assert.deepEqual(await allPages(call, "/warehouses/north/locations/A-01/stock", "stock", 2), [
    [
      { sku: "AB-1", name: "AB-1 name", quantity: 10 },
      { sku: "AB-2", name: "AB-2 name", quantity: 8 },
    ],
    [{ sku: "AB-3", name: "AB-3 name", quantity: 2 }],
  ]);
  assert.deepEqual((await call("GET", "/warehouses/north/locations/main/stock")).body.stock, [
    { sku: "AB-1", name: "AB-1 name", quantity: 20 },
    { sku: "AB-3", name: "AB-3 name", quantity: 3 },
  ]);

  const atBin = (await call("GET", "/warehouses/north/locations/A-01/movements")).body.movements;
  assert.deepEqual(
    atBin.map((movement: Body) => [movement.sku, movement.delta, movement.reason, movement.location]),
    [
      ["AB-3", 2, "move", "A-01"],
      ["AB-2", 8, "move", "A-01"],
      ["AB-1", 10, "move", "A-01"],
    ],
  );
  const atMain = (await call("GET", "/warehouses/north/locations/MAIN/movements")).body.movements;
  assert.deepEqual(
    atMain.map((movement: Body) => [movement.sku, movement.delta]),
    [
      ["AB-3", -2],
      ["AB-2", -8],
      ["AB-1", -10],
    ],
  );
  assert.equal(store.stockVersion, WAREHOUSE.stockVersion + 3);
  assert.deepEqual(store.unbalanced(), []);
});

test("the default location's movement list also pages through movements recorded before stock had locations", async () => {
  const { store, call, placed } = stockroom({ "AB-1": 30 });
  store.recordOldMovement("AB-1", 30, "2026-01-04T10:00:00.000Z");
  await placed();
  await call("POST", "/warehouses/north/locations", { code: "A-01" });
  await call("POST", "/warehouses/north/moves", { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 4 });

  const pages = await allPages(call, "/warehouses/north/locations/MAIN/movements", "movements", 1);
  assert.deepEqual(
    pages.map(page => page.map(movement => [(movement as Body).delta, (movement as Body).location, (movement as Body).occurredAt])),
    [[[-4, "MAIN", "2026-03-02T09:30:00.000Z"]], [[30, null, "2026-01-04T10:00:00.000Z"]]],
  );
  const atBin = await allPages(call, "/warehouses/north/locations/A-01/movements", "movements", 50);
  assert.deepEqual(
    atBin.map(page => page.map(movement => (movement as Body).delta)),
    [[4]],
  );
  const badCursor = await call("GET", `/warehouses/north/locations/MAIN/movements?cursor=${Buffer.from("main").toString("base64url")}`);
  assert.equal(badCursor.status, 400);
});

test("adjustments and quarantine moves through the API keep the counts consistent", async () => {
  const { store, call, placed } = stockroom({ "AB-1": 30 });
  await placed();
  await call("POST", "/warehouses/north/locations", { code: "Q-1", kind: "quarantine" });

  const damaged = await call("POST", "/warehouses/north/adjustments", { sku: "AB-1", location: "MAIN", delta: -2, reason: "damaged" });
  assert.equal(damaged.status, 201);
  assert.deepEqual(damaged.body, { sku: "AB-1", location: "MAIN", delta: -2, reason: "damaged", quantity: 28, adjustedAt: "2026-03-02T09:30:00.000Z" });
  assert.equal((await call("POST", "/warehouses/north/moves", { sku: "AB-1", from: "MAIN", to: "Q-1", quantity: 3 })).status, 201);
  const found = await call("POST", "/warehouses/north/adjustments", { sku: "AB-1", location: "Q-1", delta: 1, reason: "found" });
  assert.equal(found.body.quantity, 4);

  assert.deepEqual((await call("GET", "/warehouses/north/items/AB-1/stock")).body, {
    sku: "AB-1",
    name: "AB-1 name",
    quantity: 25,
    quarantined: 4,
    bins: [
      { location: "MAIN", kind: "storage", quantity: 25 },
      { location: "Q-1", kind: "quarantine", quantity: 4 },
    ],
  });
  assert.deepEqual(store.unbalanced(), []);

  const tooMany = await call("POST", "/warehouses/north/moves", { sku: "AB-1", from: "Q-1", to: "MAIN", quantity: 5 });
  assert.equal(tooMany.status, 409);
  assert.deepEqual(tooMany.body.error, { code: "insufficient_stock", message: "location Q-1 holds 4 of AB-1", details: { available: 4 } });
  assert.equal((await call("POST", "/warehouses/north/adjustments", { sku: "AB-1", location: "MAIN", delta: 0, reason: "found" })).status, 400);
  assert.equal((await call("POST", "/warehouses/north/adjustments", { sku: "AB-1", location: "MAIN", delta: 1, reason: "stolen" })).status, 400);
  assert.equal((await call("GET", "/warehouses/north/items/AB-9/stock")).status, 404);
});

test("a location in use cannot be archived until its stock moves out, and then leaves the default list", async () => {
  const { call, placed } = stockroom({ "AB-1": 10, "AB-2": 3 });
  await placed();
  await call("POST", "/warehouses/north/locations", { code: "A-01" });
  await call("POST", "/warehouses/north/moves", { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 2 });
  await call("POST", "/warehouses/north/moves", { sku: "AB-2", from: "MAIN", to: "A-01", quantity: 3 });

  const inUse = await call("POST", "/warehouses/north/locations/A-01/archive");
  assert.equal(inUse.status, 409);
  assert.deepEqual(inUse.body.error, { code: "location_in_use", message: "location A-01 still holds stock of 2 items", details: { skus: 2 } });

  await call("POST", "/warehouses/north/moves", { sku: "AB-1", from: "A-01", to: "MAIN", quantity: 2 });
  await call("POST", "/warehouses/north/adjustments", { sku: "AB-2", location: "A-01", delta: -3, reason: "correction" });
  const archived = await call("POST", "/warehouses/north/locations/a-01/archive");
  assert.equal(archived.status, 200);
  assert.equal(archived.body.archivedAt, "2026-03-02T09:30:00.000Z");

  assert.deepEqual(
    (await call("GET", "/warehouses/north/locations")).body.locations.map((location: Body) => location.code),
    ["MAIN"],
  );
  assert.deepEqual(
    (await call("GET", "/warehouses/north/locations?archived=true")).body.locations.map((location: Body) => [location.code, location.archivedAt]),
    [
      ["A-01", "2026-03-02T09:30:00.000Z"],
      ["MAIN", null],
    ],
  );
  const closed = await call("POST", "/warehouses/north/moves", { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 1 });
  assert.equal(closed.status, 409);
  assert.equal(closed.body.error.code, "location_archived");
  assert.equal((await call("POST", "/warehouses/north/locations/MAIN/archive")).body.error.code, "conflict");
  assert.equal((await call("GET", "/warehouses/north/locations/A-01/stock")).body.stock.length, 0);
});

test("a count with a location column is uploaded, confirmed, applied by its job, and read back", async () => {
  const { store, call, runJobs, placed } = stockroom({ "AB-1": 12, "AB-2": 6 });
  await placed();
  await call("POST", "/warehouses/north/locations/bulk", "code,kind\nA-01,storage\nQ-1,quarantine\n");

  const uploaded = await call("POST", "/warehouses/north/imports?filename=count.csv", "sku,quantity,location\nAB-1,7,\nAB-1,4,A-01\nAB-2,6,main\nAB-2,1,Q-1\n");
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
  assert.equal(uploaded.body.status, "previewed");
  assert.equal(uploaded.body.createdBy, "dana");
  assert.deepEqual(
    [uploaded.body.summary.updates, uploaded.body.summary.creates, uploaded.body.summary.unchanged],
    [3, 0, 1],
  );

  const confirmed = await call("POST", `/imports/${uploaded.body.id}/confirm`, { fingerprint: uploaded.body.fingerprint });
  assert.equal(confirmed.status, 202);
  assert.equal(confirmed.body.status, "confirmed");
  assert.equal(await runJobs("apply_import"), 1);

  const read = await call("GET", `/imports/${uploaded.body.id}`);
  assert.equal(read.body.status, "applied");
  assert.equal(read.body.error, null);
  assert.deepEqual((await call("GET", "/warehouses/north/items/AB-1/stock")).body.bins, [
    { location: "A-01", kind: "storage", quantity: 4 },
    { location: "MAIN", kind: "storage", quantity: 7 },
  ]);
  assert.deepEqual((await call("GET", "/warehouses/north/items/AB-2/stock")).body, {
    sku: "AB-2",
    name: "AB-2 name",
    quantity: 6,
    quarantined: 1,
    bins: [
      { location: "MAIN", kind: "storage", quantity: 6 },
      { location: "Q-1", kind: "quarantine", quantity: 1 },
    ],
  });
  assert.deepEqual(
    (await call("GET", "/warehouses/north/locations/A-01/movements")).body.movements.map((movement: Body) => [movement.sku, movement.delta, movement.reason, movement.importId]),
    [["AB-1", 4, "import", uploaded.body.id]],
  );
  assert.deepEqual(store.unbalanced(), []);

  const stale = await call("POST", `/imports/${uploaded.body.id}/confirm`, { fingerprint: uploaded.body.fingerprint });
  assert.equal(stale.status, 409);
});

test("a location file with row errors or too many rows creates nothing", async () => {
  const { store, call, placed } = stockroom({ "AB-1": 1 });
  await placed();

  const bad = await call("POST", "/warehouses/north/locations/bulk", "code,kind\nA-01,\nA 02,\nA-03,cold\na-01,storage\n");
  assert.equal(bad.status, 422);
  assert.equal(bad.body.error.code, "invalid_csv");
  assert.equal(bad.body.error.details.total, 3);
  assert.deepEqual(
    bad.body.error.details.problems.map((problem: Body) => problem.line),
    [3, 4, 5],
  );

  const rows = Array.from({ length: 2001 }, (_, index) => `B-${index}`);
  const large = await call("POST", "/warehouses/north/locations/bulk", `code\n${rows.join("\n")}\n`);
  assert.equal(large.status, 413);
  assert.deepEqual(large.body.error, { code: "import_too_large", message: "a location file holds at most 2000 rows", details: { rows: 2001 } });

  const unknown = await call("POST", "/warehouses/north/locations/bulk", "code,zone\nA-01,east\n");
  assert.equal(unknown.status, 422);
  assert.deepEqual(unknown.body.error.details, { unknown: ["zone"] });

  assert.deepEqual([...store.locations.values()].map(location => location.code), ["MAIN"]);
});

test("a count previewed before a move is refused at confirm, and a fresh upload goes through", async () => {
  const { store, call, runJobs, placed } = stockroom({ "AB-1": 12 });
  await placed();
  await call("POST", "/warehouses/north/locations", { code: "A-01" });
  const early = await call("POST", "/warehouses/north/imports", "sku,quantity\nAB-1,12\n");
  await call("POST", "/warehouses/north/moves", { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 5 });

  const refused = await call("POST", `/imports/${early.body.id}/confirm`, { fingerprint: early.body.fingerprint });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, "import_not_confirmable");
  assert.equal(store.jobs.filter(job => job.kind === "apply_import").length, 0);

  const fresh = await call("POST", "/warehouses/north/imports", "sku,quantity,location\nAB-1,7,\nAB-1,5,A-01\n");
  assert.equal(fresh.body.summary.unchanged, 2);
  assert.equal((await call("POST", `/imports/${fresh.body.id}/confirm`, { fingerprint: fresh.body.fingerprint })).status, 202);
  assert.equal(await runJobs("apply_import"), 1);
  assert.equal((await call("GET", `/imports/${fresh.body.id}`)).body.status, "applied");
  assert.equal(store.movements.filter(movement => movement.reason === "import").length, 0);
});

test("an upload that names a location the warehouse lacks is refused with its line and stores nothing", async () => {
  const { store, call, placed } = stockroom({ "AB-1": 12 });
  await placed();
  const refused = await call("POST", "/warehouses/north/imports", "sku,quantity,location\nAB-1,7,\nAB-1,5,B-09\n");
  assert.equal(refused.status, 422);
  assert.deepEqual(refused.body.error.details.problems, [{ line: 3, message: "location B-09 does not exist" }]);
  assert.equal(store.imports.size, 0);
  assert.equal(store.importRows.length, 0);
});

test("a location's stock list leaves out items whose units all moved away", async () => {
  const { call, placed } = stockroom({ "AB-1": 3, "AB-2": 2 });
  await placed();
  await call("POST", "/warehouses/north/locations", { code: "A-01" });
  await call("POST", "/warehouses/north/moves", { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 3 });
  assert.deepEqual((await call("GET", "/warehouses/north/locations/MAIN/stock")).body, {
    stock: [{ sku: "AB-2", name: "AB-2 name", quantity: 2 }],
    nextCursor: null,
  });
  assert.deepEqual((await call("GET", "/warehouses/north/items/AB-1/stock")).body.bins, [{ location: "A-01", kind: "storage", quantity: 3 }]);
});
