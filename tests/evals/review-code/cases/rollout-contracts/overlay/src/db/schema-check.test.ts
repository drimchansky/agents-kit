import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { assertSchema } from "./schema-check.ts";

const BUNDLED = ["001", "002", "003", "004"].map(version => ({ version, name: `step_${version}`, up: "SELECT 1", down: "SELECT 1" }));

function appliedDb(versions: readonly string[]): FakeDb {
  return new FakeDb()
    .on(/^CREATE TABLE IF NOT EXISTS schema_migrations/)
    .on(/^SELECT version FROM schema_migrations$/, () => versions.map(version => ({ version })));
}

test("passes when every migration is applied", async () => {
  const db = appliedDb(["001", "002", "003", "004"]);
  await assertSchema(db, BUNDLED);
  assert.equal(db.matching(/^SELECT version FROM schema_migrations$/).length, 1);
});

test("names the missing versions", async () => {
  await assert.rejects(assertSchema(appliedDb(["001", "002"]), BUNDLED), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, 'the database lacks migration 003, 004; run "node src/main.ts migrate" before starting this version');
    return true;
  });
});

test("treats a database that was never migrated as missing every version", async () => {
  const db = appliedDb([]);
  await assert.rejects(assertSchema(db, BUNDLED), /lacks migration 001, 002, 003, 004;/);
  assert.match(db.calls[0].text, /^CREATE TABLE IF NOT EXISTS schema_migrations/);
});

test("ignores versions the database has that the build does not bundle", async () => {
  await assertSchema(appliedDb(["001", "002", "003", "004", "005"]), BUNDLED);
});

test("makes no change to the database while it checks", async () => {
  const db = appliedDb(["001", "002", "003", "004"]);
  await assertSchema(db, BUNDLED);
  assert.equal(db.matching(/^(INSERT|UPDATE|DELETE|DROP|ALTER|BEGIN)/).length, 0);
});
