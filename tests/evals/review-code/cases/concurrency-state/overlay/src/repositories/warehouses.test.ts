import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { CODE_ROWS, SOUTH, WAREHOUSE } from "../testing/fixtures.ts";
import { codesById } from "./warehouses.ts";

test("codesById reads each warehouse once and skips the query for no ids", async () => {
  const db = new FakeDb().on(/^SELECT id, code FROM warehouses WHERE id = ANY\(\$1::uuid\[\]\)$/, () => CODE_ROWS);
  const codes = await codesById(db, [WAREHOUSE.id, SOUTH.id, WAREHOUSE.id]);
  assert.deepEqual([...codes], [[WAREHOUSE.id, "north"], [SOUTH.id, "south"]]);
  assert.deepEqual(db.calls[0].params, [[WAREHOUSE.id, SOUTH.id]]);

  assert.equal((await codesById(db, [])).size, 0);
  assert.equal(db.calls.length, 1);
});
