import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import { requirePlaced } from "../http/handlers/warehouse.ts";
import { APPLY_PAGE_ROWS, applyImport, confirmImport, previewImport } from "../imports/service.ts";
import { createLocations } from "../locations/bulk.ts";
import { archiveLocation } from "../locations/service.ts";
import { WAREHOUSE, testDeps } from "../testing/fixtures.ts";
import { MemoryStock } from "../testing/memory-stock.ts";
import { adjustStock } from "./adjustments.ts";
import { moveStock } from "./moves.ts";
import { placeStock } from "./placement.ts";
import { itemStockOf } from "./view.ts";

async function placedStore(items: Readonly<Record<string, number>>) {
  const store = new MemoryStock();
  for (const [sku, quantity] of Object.entries(items)) store.addItem(sku, quantity);
  const deps = testDeps(store.db);
  await placeStock(deps, WAREHOUSE.id);
  await createLocations(deps, await requirePlaced(deps, "north"), "code,kind\nA-01,\nA-02,\nQ-1,quarantine\n");
  return { store, deps, warehouse: () => requirePlaced(deps, "north") };
}

async function refusal(work: Promise<unknown>): Promise<AppError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("the call succeeded");
}

test("placing stock puts every stocked item in MAIN and changes no quantity", async () => {
  const { store } = await placedStore({ "AB-1": 30, "AB-2": 5, "AB-3": 0 });
  assert.equal(store.location("MAIN").id, store.defaultLocationId);
  assert.equal(store.held("AB-1", "MAIN"), 30);
  assert.equal(store.held("AB-2", "MAIN"), 5);
  assert.equal(store.stock.size, 2);
  assert.equal(store.stockVersion, WAREHOUSE.stockVersion);
  assert.deepEqual(store.unbalanced(), []);
});

test("moves and adjustments keep each item's quantity equal to what its storage locations hold", async () => {
  const { store, deps, warehouse } = await placedStore({ "AB-1": 30, "AB-2": 5 });
  const steps = [
    () => moveStock(deps, WAREHOUSE, { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 10 }),
    () => moveStock(deps, WAREHOUSE, { sku: "AB-1", from: "A-01", to: "Q-1", quantity: 4 }),
    () => adjustStock(deps, WAREHOUSE, { sku: "AB-1", location: "Q-1", delta: -1, reason: "damaged" }),
    () => adjustStock(deps, WAREHOUSE, { sku: "AB-2", location: "MAIN", delta: 3, reason: "found" }),
    () => moveStock(deps, WAREHOUSE, { sku: "AB-1", from: "q-1", to: "main", quantity: 3 }),
    () => adjustStock(deps, WAREHOUSE, { sku: "AB-1", location: "A-01", delta: -6, reason: "correction" }),
    () => moveStock(deps, WAREHOUSE, { sku: "AB-2", from: "MAIN", to: "Q-1", quantity: 8 }),
  ];
  for (const [index, step] of steps.entries()) {
    await step();
    assert.deepEqual(store.unbalanced(), [], `after step ${index + 1}`);
  }

  assert.equal(store.item("AB-1").quantity, 23);
  assert.equal(store.item("AB-2").quantity, 0);
  assert.deepEqual(await itemStockOf(deps.db, await warehouse(), "AB-2"), {
    sku: "AB-2",
    name: "AB-2 name",
    quantity: 0,
    quarantined: 8,
    bins: [{ location: "Q-1", kind: "quarantine", quantity: 8 }],
  });
  assert.equal(store.stockVersion, WAREHOUSE.stockVersion + steps.length);
});

test("the movements at a location add up to what it holds when all its units arrived after placement", async () => {
  const { store, deps } = await placedStore({ "AB-1": 30 });
  await moveStock(deps, WAREHOUSE, { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 12 });
  await moveStock(deps, WAREHOUSE, { sku: "AB-1", from: "A-01", to: "A-02", quantity: 5 });
  await adjustStock(deps, WAREHOUSE, { sku: "AB-1", location: "A-02", delta: -2, reason: "damaged" });
  await moveStock(deps, WAREHOUSE, { sku: "AB-1", from: "A-02", to: "Q-1", quantity: 3 });
  for (const code of ["A-01", "A-02", "Q-1"]) {
    assert.equal(store.movedAt("AB-1", code), store.held("AB-1", code), code);
  }
  assert.deepEqual(
    [store.held("AB-1", "A-01"), store.held("AB-1", "A-02"), store.held("AB-1", "Q-1")],
    [7, 0, 3],
  );
});

test("a count by location is previewed, confirmed, and applied with every quantity in balance", async () => {
  const { store, deps, warehouse } = await placedStore({ "AB-1": 12, "AB-2": 4 });
  const text = "sku,quantity,location,name\nAB-1,8,,Tape\nAB-1,3,A-01,\nAB-1,2,Q-1,\nAB-4,5,Q-1,Gloves\nAB-5,6,a-02,\nAB-2,4,,\n";
  const previewed = await previewImport(deps, await warehouse(), { filename: "count.csv", text, createdBy: "dana" });
  assert.deepEqual(
    { creates: previewed.summary.creates, updates: previewed.summary.updates, unchanged: previewed.summary.unchanged },
    { creates: 2, updates: 3, unchanged: 1 },
  );
  assert.deepEqual({ added: previewed.summary.unitsAdded, removed: previewed.summary.unitsRemoved }, { added: 16, removed: 4 });

  await confirmImport(deps, previewed.id, previewed.fingerprint);
  const applied = await applyImport(deps, previewed.id);

  assert.equal(applied.status, "applied");
  assert.deepEqual(
    [store.held("AB-1", "MAIN"), store.held("AB-1", "A-01"), store.held("AB-1", "Q-1"), store.held("AB-4", "Q-1"), store.held("AB-5", "A-02")],
    [8, 3, 2, 5, 6],
  );
  assert.deepEqual(
    ["AB-1", "AB-2", "AB-4", "AB-5"].map(sku => [store.item(sku).name, store.item(sku).quantity]),
    [
      ["Tape", 11],
      ["AB-2 name", 4],
      ["Gloves", 0],
      ["AB-5", 6],
    ],
  );
  assert.deepEqual(store.unbalanced(), []);
  assert.equal(store.stockVersion, WAREHOUSE.stockVersion + 1);
  assert.deepEqual(
    store.movements.map(movement => [movement.delta, movement.reason]),
    [
      [-4, "import"],
      [3, "import"],
      [2, "import"],
      [5, "import"],
      [6, "import"],
    ],
  );
  assert.equal((await applyImport(deps, previewed.id)).status, "applied");
  assert.equal(store.movements.length, 5);
});

test("a count previewed before a move cannot be confirmed after it", async () => {
  const { deps, warehouse } = await placedStore({ "AB-1": 12 });
  const previewed = await previewImport(deps, await warehouse(), { filename: "count.csv", text: "sku,quantity\nAB-1,12\n", createdBy: "dana" });
  await moveStock(deps, WAREHOUSE, { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 2 });
  const error = await refusal(confirmImport(deps, previewed.id, previewed.fingerprint));
  assert.equal(error.code, "import_not_confirmable");
  assert.match(error.message, /stock changed after the preview/);
});

test("a location is archived once a move has emptied it, and then takes no stock", async () => {
  const { store, deps } = await placedStore({ "AB-1": 10 });
  await moveStock(deps, WAREHOUSE, { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 4 });
  assert.equal((await refusal(archiveLocation(deps, WAREHOUSE, "A-01"))).code, "location_in_use");

  await moveStock(deps, WAREHOUSE, { sku: "AB-1", from: "A-01", to: "MAIN", quantity: 4 });
  const archived = await archiveLocation(deps, WAREHOUSE, "a-01");
  assert.notEqual(archived.archivedAt, null);
  assert.equal(store.stockVersion, WAREHOUSE.stockVersion + 2);

  assert.equal((await refusal(moveStock(deps, WAREHOUSE, { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 1 }))).code, "location_archived");
  assert.equal((await refusal(adjustStock(deps, WAREHOUSE, { sku: "AB-1", location: "A-01", delta: 1, reason: "found" }))).code, "location_archived");
  assert.equal((await refusal(archiveLocation(deps, WAREHOUSE, "MAIN"))).code, "conflict");
  assert.deepEqual(store.unbalanced(), []);
});

test("a count into a location archived after its preview fails and leaves stock as it was", async () => {
  const { store, deps, warehouse } = await placedStore({ "AB-1": 10 });
  const previewed = await previewImport(deps, await warehouse(), { filename: "count.csv", text: "sku,quantity,location\nAB-1,9,\nAB-1,5,A-01\n", createdBy: "dana" });
  await archiveLocation(deps, WAREHOUSE, "A-01");
  await confirmImport(deps, previewed.id, previewed.fingerprint);
  const failed = await applyImport(deps, previewed.id);

  assert.equal(failed.status, "failed");
  assert.equal(failed.error, "location A-01 was archived after the preview; upload the count again");
  assert.equal(store.held("AB-1", "MAIN"), 10);
  assert.equal(store.held("AB-1", "A-01"), 0);
  assert.equal(store.movements.length, 0);
  assert.equal(store.stockVersion, WAREHOUSE.stockVersion);
});

test("an upload that names an archived location is refused at preview", async () => {
  const { deps, warehouse } = await placedStore({ "AB-1": 10 });
  await archiveLocation(deps, WAREHOUSE, "A-02");
  const error = await refusal(previewImport(deps, await warehouse(), { filename: "count.csv", text: "sku,quantity,location\nAB-1,5,A-02\n", createdBy: "dana" }));
  assert.equal(error.code, "invalid_csv");
  assert.deepEqual(error.details.problems, [{ line: 2, message: "location A-02 is archived" }]);
});

test("a count longer than one apply page keeps every item in balance, with a SKU split across the pages", async () => {
  const skus = Array.from({ length: 1200 }, (_, index) => `SKU-${String(index + 1).padStart(4, "0")}`);
  const { store, deps, warehouse } = await placedStore(Object.fromEntries(skus.map(sku => [sku, 10])));
  const lines = ["sku,quantity,location", "NEW-1,5,", ...skus.flatMap(sku => [`${sku},6,`, `${sku},4,A-01`])];
  assert.equal(lines.length - 1 > APPLY_PAGE_ROWS, true);
  assert.equal(lines[APPLY_PAGE_ROWS].split(",")[0], lines[APPLY_PAGE_ROWS + 1].split(",")[0]);

  const previewed = await previewImport(deps, await warehouse(), { filename: "count.csv", text: `${lines.join("\n")}\n`, createdBy: "dana" });
  await confirmImport(deps, previewed.id, previewed.fingerprint);
  const applied = await applyImport(deps, previewed.id);

  assert.equal(applied.status, "applied");
  assert.equal(store.held("NEW-1", "MAIN"), 5);
  assert.deepEqual(
    skus.filter(sku => store.held(sku, "MAIN") !== 6 || store.held(sku, "A-01") !== 4 || store.item(sku).quantity !== 10),
    [],
  );
  assert.deepEqual(store.unbalanced(), []);
  assert.equal(store.movements.length, 1 + skus.length * 2);
  assert.equal(store.stockVersion, WAREHOUSE.stockVersion + 1);
});

test("each move, adjustment, and applied count tells the subscribers with location codes", async () => {
  const { store, deps, warehouse } = await placedStore({ "AB-1": 12 });
  store.subscribe(["stock.moved", "stock.adjusted", "import.applied"]);
  store.subscribe(["stock.moved"]);

  await moveStock(deps, WAREHOUSE, { sku: "ab-1", from: "main", to: "q-1", quantity: 2 });
  await adjustStock(deps, WAREHOUSE, { sku: "AB-1", location: "q-1", delta: -1, reason: "damaged" });
  const previewed = await previewImport(deps, await warehouse(), { filename: "count.csv", text: "sku,quantity,location\nAB-1,4,A-01\n", createdBy: "dana" });
  await confirmImport(deps, previewed.id, previewed.fingerprint);
  await applyImport(deps, previewed.id);

  assert.deepEqual(store.deliveries, [
    { event: "stock.moved", payload: { warehouse: "north", sku: "AB-1", from: "MAIN", to: "Q-1", quantity: 2 } },
    { event: "stock.moved", payload: { warehouse: "north", sku: "AB-1", from: "MAIN", to: "Q-1", quantity: 2 } },
    { event: "stock.adjusted", payload: { warehouse: "north", sku: "AB-1", location: "Q-1", delta: -1, reason: "damaged" } },
    { event: "import.applied", payload: { importId: previewed.id, warehouse: "north", rows: 1 } },
  ]);
  assert.equal(store.jobs.filter(job => job.kind === "deliver_webhook").length, 4);
  assert.deepEqual(store.unbalanced(), []);
});

test("a refused move or adjustment changes nothing and tells no one", async () => {
  const { store, deps } = await placedStore({ "AB-1": 3 });
  store.subscribe(["stock.moved", "stock.adjusted"]);
  const attempts = [
    moveStock(deps, WAREHOUSE, { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 4 }),
    moveStock(deps, WAREHOUSE, { sku: "AB-1", from: "A-01", to: "MAIN", quantity: 1 }),
    moveStock(deps, WAREHOUSE, { sku: "AB-1", from: "MAIN", to: "B-07", quantity: 1 }),
    moveStock(deps, WAREHOUSE, { sku: "AB-9", from: "MAIN", to: "A-01", quantity: 1 }),
    adjustStock(deps, WAREHOUSE, { sku: "AB-1", location: "MAIN", delta: -4, reason: "correction" }),
    adjustStock(deps, WAREHOUSE, { sku: "AB-1", location: "Q-1", delta: -1, reason: "damaged" }),
  ];
  const codes: string[] = [];
  for (const attempt of attempts) codes.push((await refusal(attempt)).code);

  assert.deepEqual(codes, ["insufficient_stock", "insufficient_stock", "not_found", "not_found", "insufficient_stock", "insufficient_stock"]);
  assert.equal(store.held("AB-1", "MAIN"), 3);
  assert.equal(store.item("AB-1").quantity, 3);
  assert.equal(store.movements.length, 0);
  assert.equal(store.deliveries.length, 0);
  assert.equal(store.stockVersion, WAREHOUSE.stockVersion);
});

test("a count refused at apply tells the import.failed subscribers why", async () => {
  const { store, deps, warehouse } = await placedStore({ "AB-1": 10 });
  store.subscribe(["import.applied", "import.failed"]);
  const previewed = await previewImport(deps, await warehouse(), { filename: "count.csv", text: "sku,quantity,location\nAB-1,2,A-02\n", createdBy: "dana" });
  await confirmImport(deps, previewed.id, previewed.fingerprint);
  await archiveLocation(deps, WAREHOUSE, "A-02");
  await applyImport(deps, previewed.id);

  assert.deepEqual(store.deliveries, [
    {
      event: "import.failed",
      payload: { importId: previewed.id, warehouse: "north", reason: "location A-02 was archived after the preview; upload the count again" },
    },
  ]);
  assert.equal(store.imports.get(previewed.id)?.status, "failed");
});

test("placing stock a second time changes nothing, even after moves", async () => {
  const { store, deps } = await placedStore({ "AB-1": 9 });
  await moveStock(deps, WAREHOUSE, { sku: "AB-1", from: "MAIN", to: "A-01", quantity: 5 });
  const defaultId = store.defaultLocationId;

  assert.equal(await placeStock(deps, WAREHOUSE.id), defaultId);
  assert.equal(store.defaultLocationId, defaultId);
  assert.deepEqual([store.held("AB-1", "MAIN"), store.held("AB-1", "A-01")], [4, 5]);
  assert.equal([...store.locations.values()].filter(location => location.codeKey === "main").length, 1);
  assert.deepEqual(store.unbalanced(), []);
});

test("an item with no units gets no stock row at placement and takes its first units by adjustment", async () => {
  const { store, deps, warehouse } = await placedStore({ "AB-1": 0 });
  assert.equal(store.stock.size, 0);
  assert.deepEqual(await itemStockOf(deps.db, await warehouse(), "AB-1"), { sku: "AB-1", name: "AB-1 name", quantity: 0, quarantined: 0, bins: [] });

  const found = await adjustStock(deps, WAREHOUSE, { sku: "AB-1", location: "A-02", delta: 6, reason: "found" });
  assert.equal(found.quantity, 6);
  assert.equal(store.item("AB-1").quantity, 6);
  assert.deepEqual(store.unbalanced(), []);
});
