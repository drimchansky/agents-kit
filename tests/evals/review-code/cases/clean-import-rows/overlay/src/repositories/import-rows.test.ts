import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { IMPORT_ID, storedRow } from "../testing/fixtures.ts";
import { insertAll, listPage } from "./import-rows.ts";

test("listPage reads an import's rows by keyset in line order", async () => {
  const db = new FakeDb().on(/FROM import_rows/, () => [storedRow(3, "AB-2", 15, "update", { supplier_sku: "BX-200" })]);
  const page = await listPage(db, IMPORT_ID, 2, 50);
  assert.match(db.calls[0].text, /WHERE import_id = \$1 AND line > \$2 ORDER BY line LIMIT \$3$/);
  assert.deepEqual(db.calls[0].params, [IMPORT_ID, 2, 50]);
  assert.deepEqual(page, [{ line: 3, sku: "AB-2", skuKey: "ab-2", name: "AB-2 name", quantity: 15, supplierSku: "BX-200", action: "update" }]);
});

test("insertAll writes one tuple of eight values per row", async () => {
  const db = new FakeDb().on(/^INSERT INTO import_rows /, () => 2);
  const written = await insertAll(db, IMPORT_ID, [
    { line: 2, sku: "AB-1", skuKey: "ab-1", name: "Tape", quantity: 4, supplierSku: null, action: "create" },
    { line: 3, sku: "AB-2", skuKey: "ab-2", name: "Box", quantity: 9, supplierSku: "BX-200", action: "update" },
  ]);
  assert.equal(written, 2);
  assert.deepEqual(db.calls[0].params.slice(0, 8), [IMPORT_ID, 2, "AB-1", "ab-1", "Tape", 4, null, "create"]);
  assert.deepEqual(db.calls[0].params.slice(8), [IMPORT_ID, 3, "AB-2", "ab-2", "Box", 9, "BX-200", "update"]);
});
