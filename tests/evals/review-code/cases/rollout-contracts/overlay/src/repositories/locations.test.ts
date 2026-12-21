import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { NOW, WAREHOUSE, location, locationRow } from "../testing/fixtures.ts";
import { archive, findByCode, findByCodeKeys, insert, insertMany, listPage } from "./locations.ts";

test("insert writes one location and reports whether its code was free", async () => {
  const db = new FakeDb().on(/^INSERT INTO locations /, params => (params[3] === "a-01" ? 1 : 0));
  assert.equal(await insert(db, location("A-01")), true);
  assert.equal(await insert(db, location("A-02")), false);
  assert.equal(
    db.calls[0].text,
    "INSERT INTO locations (id, warehouse_id, code, code_key, kind, archived_at, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7) " +
      "ON CONFLICT (warehouse_id, code_key) DO NOTHING",
  );
  assert.deepEqual(db.calls[0].params, ["loc-a-01", WAREHOUSE.id, "A-01", "a-01", "storage", null, "2026-02-01T07:00:00.000Z"]);
});

test("insertMany writes every location in one statement and counts the ones it created", async () => {
  const db = new FakeDb().on(/^INSERT INTO locations /, () => 1);
  const created = await insertMany(db, [location("A-01"), location("Q-1", { kind: "quarantine" })]);
  assert.equal(created, 1);
  assert.equal(db.calls.length, 1);
  assert.match(db.calls[0].text, /VALUES \(\$1, .*\$14\) ON CONFLICT \(warehouse_id, code_key\) DO NOTHING$/);
  assert.deepEqual(db.calls[0].params.slice(7), ["loc-q-1", WAREHOUSE.id, "Q-1", "q-1", "quarantine", null, "2026-02-01T07:00:00.000Z"]);
});

test("findByCode matches the code whatever its case and outer spaces", async () => {
  const db = new FakeDb().on(/FROM locations WHERE warehouse_id = \$1 AND code_key = \$2$/, params => (params[1] === "a-01" ? [locationRow("A-01")] : []));
  assert.deepEqual(await findByCode(db, WAREHOUSE.id, " a-01 "), location("A-01"));
  assert.equal(await findByCode(db, WAREHOUSE.id, "B-01"), null);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, "a-01"]);
});

test("findByCodeKeys reads every key once in one query and skips the query for none", async () => {
  const db = new FakeDb().on(/FROM locations WHERE warehouse_id = \$1 AND code_key = ANY\(\$2::text\[\]\)$/, () => [locationRow("A-01"), locationRow("Q-1", { kind: "quarantine" })]);
  const found = await findByCodeKeys(db, WAREHOUSE.id, ["a-01", "q-1", "a-01"]);
  assert.deepEqual([...found.keys()], ["a-01", "q-1"]);
  assert.equal(found.get("q-1")?.kind, "quarantine");
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, ["a-01", "q-1"]]);

  assert.equal((await findByCodeKeys(db, WAREHOUSE.id, [])).size, 0);
  assert.equal(db.calls.length, 1);
});

test("listPage reads by keyset in code order and leaves archived locations out unless asked", async () => {
  const db = new FakeDb().on(/FROM locations WHERE/, () => [locationRow("A-02"), locationRow("B-01", { archived_at: "2026-02-20T10:00:00.000Z" })]);
  const page = await listPage(db, WAREHOUSE.id, { afterKey: "a-01", includeArchived: true, limit: 51 });
  assert.deepEqual(
    page.map(entry => [entry.code, entry.archivedAt]),
    [
      ["A-02", null],
      ["B-01", "2026-02-20T10:00:00.000Z"],
    ],
  );
  assert.match(db.calls[0].text, /AND \(\$2::boolean OR archived_at IS NULL\) AND \(\$3::text IS NULL OR code_key > \$3\) ORDER BY code_key LIMIT \$4$/);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, true, "a-01", 51]);
});

test("archive stamps the location and returns it", async () => {
  const db = new FakeDb().on(/^UPDATE locations SET archived_at = \$2 WHERE id = \$1 RETURNING /, params => [locationRow("A-01", { archived_at: params[1] })]);
  const archived = await archive(db, "loc-a-01", NOW);
  assert.equal(archived.archivedAt, NOW.toISOString());
  assert.deepEqual(db.calls[0].params, ["loc-a-01", NOW]);

  const gone = new FakeDb().on(/^UPDATE locations/);
  await assert.rejects(archive(gone, "loc-a-01", NOW), /disappeared while it was archived/);
});
