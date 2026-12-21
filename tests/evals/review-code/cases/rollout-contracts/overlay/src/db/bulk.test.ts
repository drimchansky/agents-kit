import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { DEFAULT_BATCH_ROWS, chunk, insertMany, valuesClause } from "./bulk.ts";

const MAX_BIND_PARAMETERS = 65_535;
const WIDEST_BULK_TABLE_COLUMNS = 9;

test("chunk splits rows in order and refuses a bad size", () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 2), []);
  assert.throws(() => chunk([1], 0), RangeError);
});

test("the default batch keeps the widest bulk insert under PostgreSQL's bind parameter limit", () => {
  assert.ok(DEFAULT_BATCH_ROWS * WIDEST_BULK_TABLE_COLUMNS <= MAX_BIND_PARAMETERS);
  const rows = Array.from({ length: DEFAULT_BATCH_ROWS + 1 }, (_, index) => index);
  assert.deepEqual(
    chunk(rows).map(batch => batch.length),
    [DEFAULT_BATCH_ROWS, 1],
  );
});

test("valuesClause numbers placeholders row by row", () => {
  assert.equal(valuesClause(2, 3), "($1, $2, $3), ($4, $5, $6)");
});

test("insertMany sends one statement per batch and totals the rows written", async () => {
  const db = new FakeDb().on(/^INSERT INTO things/, params => params.length / 2);
  const written = await insertMany(db, [1, 2, 3, 4, 5], {
    table: "things",
    columns: ["id", "label"],
    values: id => [id, `thing ${id}`],
    suffix: "ON CONFLICT DO NOTHING",
    batchRows: 2,
  });
  assert.equal(written, 5);
  assert.deepEqual(
    db.calls.map(call => call.text),
    [
      "INSERT INTO things (id, label) VALUES ($1, $2), ($3, $4) ON CONFLICT DO NOTHING",
      "INSERT INTO things (id, label) VALUES ($1, $2), ($3, $4) ON CONFLICT DO NOTHING",
      "INSERT INTO things (id, label) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    ],
  );
  assert.deepEqual(db.calls[2].params, [5, "thing 5"]);
});

test("insertMany sends nothing for no rows and refuses a row of the wrong width", async () => {
  const db = new FakeDb();
  assert.equal(await insertMany(db, [], { table: "things", columns: ["id"], values: () => [1] }), 0);
  assert.equal(db.calls.length, 0);
  await assert.rejects(insertMany(db, [1], { table: "things", columns: ["id", "label"], values: id => [id] }), /expected 2 values/);
});
