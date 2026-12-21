import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { TRANSFER_ID, transferLineRow } from "../testing/fixtures.ts";
import { insertAll, listAll, listPage, setReceived } from "./transfer-lines.ts";

test("insertAll writes one row per line", async () => {
  const db = new FakeDb().on(/^INSERT INTO transfer_lines /, () => 2);
  const written = await insertAll(db, TRANSFER_ID, [
    { line: 1, sku: "AB-1", skuKey: "ab-1", name: "Tape", supplierSku: null, quantity: 5, receivedQuantity: null },
    { line: 2, sku: "AB-2", skuKey: "ab-2", name: "Box", supplierSku: "BX-200", quantity: 7, receivedQuantity: null },
  ]);
  assert.equal(written, 2);
  assert.match(db.calls[0].text, /^INSERT INTO transfer_lines \(transfer_id, line, sku, sku_key, name, supplier_sku, quantity\) VALUES /);
  assert.deepEqual(db.calls[0].params, [TRANSFER_ID, 1, "AB-1", "ab-1", "Tape", null, 5, TRANSFER_ID, 2, "AB-2", "ab-2", "Box", "BX-200", 7]);
});

test("lines read in line order, whole or by keyset", async () => {
  const db = new FakeDb().on(/FROM transfer_lines/, () => [transferLineRow(3, "AB-3", 2, { received_quantity: 0 })]);
  const all = await listAll(db, TRANSFER_ID);
  const page = await listPage(db, TRANSFER_ID, 2, 201);

  assert.deepEqual(all, [{ line: 3, sku: "AB-3", skuKey: "ab-3", name: "AB-3 name", supplierSku: null, quantity: 2, receivedQuantity: 0 }]);
  assert.deepEqual(page, all);
  assert.match(db.calls[0].text, /WHERE transfer_id = \$1 ORDER BY line$/);
  assert.match(db.calls[1].text, /WHERE transfer_id = \$1 AND line > \$2 ORDER BY line LIMIT \$3$/);
  assert.deepEqual(db.calls[1].params, [TRANSFER_ID, 2, 201]);
});

test("setReceived sends the reported quantities as two arrays in one statement", async () => {
  const db = new FakeDb().on(/^UPDATE transfer_lines /, () => 2);
  const updated = await setReceived(db, TRANSFER_ID, [
    { skuKey: "ab-1", quantity: 3 },
    { skuKey: "ab-7", quantity: 0 },
  ]);
  assert.equal(updated, 2);
  assert.match(db.calls[0].text, /SET received_quantity = r\.quantity FROM transfers AS t, unnest\(\$2::text\[\], \$3::integer\[\]\) AS r \(sku_key, quantity\)/);
  assert.match(db.calls[0].text, /WHERE t\.id = \$1 AND t\.status = 'in_transit'/);
  assert.deepEqual(db.calls[0].params, [TRANSFER_ID, ["ab-1", "ab-7"], [3, 0]]);

  assert.equal(await setReceived(db, TRANSFER_ID, []), 0);
  assert.equal(db.calls.length, 1);
});
