import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { IMPORT_ID, MAIN_ID, locationId } from "../testing/fixtures.ts";
import { findArchivedLocation, insertAll, listPage } from "./import-rows.ts";

test("insertAll stores each row with its location", async () => {
  const db = new FakeDb().on(/^INSERT INTO import_rows /, params => params.length / 9);
  const written = await insertAll(db, IMPORT_ID, [
    { line: 2, sku: "AB-1", skuKey: "ab-1", name: "Tape", quantity: 4, supplierSku: null, action: "update", locationId: MAIN_ID },
    { line: 3, sku: "AB-1", skuKey: "ab-1", name: "Tape", quantity: 2, supplierSku: null, action: "create", locationId: locationId("Q-1") },
  ]);
  assert.equal(written, 2);
  assert.match(db.calls[0].text, /^INSERT INTO import_rows \(import_id, line, sku, sku_key, name, quantity, supplier_sku, action, location_id\) VALUES /);
  assert.deepEqual(db.calls[0].params.slice(9), [IMPORT_ID, 3, "AB-1", "ab-1", "Tape", 2, null, "create", locationId("Q-1")]);
});

test("listPage reads a page of rows in line order with the kind of each row's location", async () => {
  const db = new FakeDb().on(/FROM import_rows r JOIN locations l/, () => [
    { line: 5, sku: "AB-1", sku_key: "ab-1", name: "Tape", quantity: 4, supplier_sku: "BX-100", action: "update", location_id: locationId("Q-1"), location_kind: "quarantine" },
  ]);
  const page = await listPage(db, IMPORT_ID, 4, 2000);
  assert.deepEqual(page, [
    { line: 5, sku: "AB-1", skuKey: "ab-1", name: "Tape", quantity: 4, supplierSku: "BX-100", action: "update", locationId: locationId("Q-1"), locationKind: "quarantine" },
  ]);
  assert.match(db.calls[0].text, /WHERE r\.import_id = \$1 AND r\.line > \$2 ORDER BY r\.line LIMIT \$3$/);
  assert.deepEqual(db.calls[0].params, [IMPORT_ID, 4, 2000]);
});

test("findArchivedLocation names the first archived location an import's rows point at", async () => {
  const db = new FakeDb().on(/^SELECT l\.code FROM import_rows r /, () => [{ code: "A-01" }]);
  assert.equal(await findArchivedLocation(db, IMPORT_ID), "A-01");
  assert.match(db.calls[0].text, /l\.archived_at IS NOT NULL ORDER BY r\.line LIMIT 1$/);
  assert.deepEqual(db.calls[0].params, [IMPORT_ID]);

  const none = new FakeDb().on(/^SELECT l\.code FROM import_rows r /);
  assert.equal(await findArchivedLocation(none, IMPORT_ID), null);
});
