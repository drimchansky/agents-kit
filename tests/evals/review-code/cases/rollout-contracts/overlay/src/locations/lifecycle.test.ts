import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import { requirePlaced } from "../http/handlers/warehouse.ts";
import { applyImport, confirmImport, previewImport } from "../imports/service.ts";
import { adjustStock } from "../stock/adjustments.ts";
import { placeStock } from "../stock/placement.ts";
import { WAREHOUSE, testDeps } from "../testing/fixtures.ts";
import { MemoryStock } from "../testing/memory-stock.ts";
import { createLocations } from "./bulk.ts";
import { archiveLocation, createLocation } from "./service.ts";

async function placed() {
  const store = new MemoryStock();
  store.addItem("AB-1", 4);
  const deps = testDeps(store.db);
  await placeStock(deps, WAREHOUSE.id);
  return { store, deps, warehouse: await requirePlaced(deps, "north") };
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

test("a code is taken whatever its case, by a single create or a file", async () => {
  const { store, deps, warehouse } = await placed();
  await createLocation(deps, warehouse, { code: "A-01", kind: "storage" });
  assert.equal((await refusal(createLocation(deps, warehouse, { code: "a-01", kind: "quarantine" }))).code, "conflict");
  assert.equal((await refusal(createLocation(deps, warehouse, { code: " main ", kind: "storage" }))).code, "conflict");

  const result = await createLocations(deps, warehouse, "code,kind\nA-01,quarantine\nMain,\nB-01,quarantine\n");
  assert.deepEqual(result, { created: 1, existing: 2 });
  assert.deepEqual(
    [...store.locations.values()].map(location => [location.code, location.kind]),
    [
      ["MAIN", "storage"],
      ["A-01", "storage"],
      ["B-01", "quarantine"],
    ],
  );
});

test("sending the same location file twice creates its codes once", async () => {
  const { store, deps, warehouse } = await placed();
  const file = "code\nA-01\nA-02\nA-03\n";
  assert.deepEqual(await createLocations(deps, warehouse, file), { created: 3, existing: 0 });
  assert.deepEqual(await createLocations(deps, warehouse, file), { created: 0, existing: 3 });
  assert.equal(store.locations.size, 4);
});

test("an archived code stays taken and archiving it again changes nothing", async () => {
  const { store, deps, warehouse } = await placed();
  await createLocation(deps, warehouse, { code: "OLD", kind: "storage" });
  const first = await archiveLocation(deps, warehouse, "OLD");
  const second = await archiveLocation(deps, warehouse, "old");
  assert.deepEqual(second, first);
  assert.equal((await refusal(createLocation(deps, warehouse, { code: "old", kind: "storage" }))).code, "conflict");
  assert.equal(store.location("OLD").archivedAt, first.archivedAt);
});

test("a quarantine location that holds units cannot be archived either", async () => {
  const { deps, warehouse } = await placed();
  await createLocation(deps, warehouse, { code: "Q-1", kind: "quarantine" });
  await adjustStock(deps, WAREHOUSE, { sku: "AB-1", location: "Q-1", delta: 2, reason: "found" });
  const error = await refusal(archiveLocation(deps, warehouse, "Q-1"));
  assert.equal(error.code, "location_in_use");
  assert.deepEqual(error.details, { skus: 1 });
});

test("a location that a count set to no units can be archived, though its stock row stays", async () => {
  const { store, deps, warehouse } = await placed();
  await createLocation(deps, warehouse, { code: "A-01", kind: "storage" });
  await adjustStock(deps, WAREHOUSE, { sku: "AB-1", location: "A-01", delta: 3, reason: "found" });
  const counted = await previewImport(deps, await requirePlaced(deps, "north"), { filename: "count.csv", text: "sku,quantity,location\nAB-1,0,A-01\n", createdBy: "dana" });
  await confirmImport(deps, counted.id, counted.fingerprint);
  assert.equal((await applyImport(deps, counted.id)).status, "applied");

  assert.equal(store.stock.get(`${store.item("AB-1").id}/${store.location("A-01").id}`), 0);
  const archived = await archiveLocation(deps, warehouse, "A-01");
  assert.notEqual(archived.archivedAt, null);
  assert.equal(store.item("AB-1").quantity, 4);
  assert.deepEqual(store.unbalanced(), []);
});
