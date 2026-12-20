import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { loadMigrations, migrate, parseMigration, rollbackLast } from "./migrate.ts";

const MIGRATIONS = join(import.meta.dirname, "..", "..", "migrations");

test("parseMigration splits the up and down parts", () => {
  const migration = parseMigration("007_add_bins.sql", "-- migrate:up\nCREATE TABLE bins (id uuid);\n\n-- migrate:down\nDROP TABLE bins;\n");
  assert.deepEqual(migration, { version: "007", name: "add_bins", up: "CREATE TABLE bins (id uuid);", down: "DROP TABLE bins;" });
});

test("parseMigration refuses a bad name and a file without both parts", () => {
  assert.throws(() => parseMigration("7-add-bins.sql", "-- migrate:up\n-- migrate:down\n"), /named like/);
  assert.throws(() => parseMigration("007_add_bins.sql", "CREATE TABLE bins (id uuid);"), /needs "-- migrate:up"/);
  assert.throws(() => parseMigration("007_add_bins.sql", "-- migrate:down\n-- migrate:up\n"), /followed by/);
});

test("the shipped migrations are numbered in order, each with an up and a down part", () => {
  const migrations = loadMigrations(MIGRATIONS);
  assert.ok(migrations.length >= 5);
  migrations.forEach((migration, index) => {
    assert.equal(migration.version, String(index + 1).padStart(3, "0"));
    assert.notEqual(migration.up, "");
    assert.notEqual(migration.down, "");
  });
});

test("migrate applies only pending migrations, each in a transaction", async () => {
  const db = new FakeDb()
    .on(/^CREATE TABLE IF NOT EXISTS schema_migrations/)
    .on(/^SELECT version FROM schema_migrations$/, () => [{ version: "001" }])
    .on(/^INSERT INTO schema_migrations/, () => 1)
    .on(/^CREATE TABLE (bins|shelves)/);
  const ran = await migrate(db, [
    { version: "001", name: "bins", up: "CREATE TABLE bins (id uuid)", down: "DROP TABLE bins" },
    { version: "002", name: "shelves", up: "CREATE TABLE shelves (id uuid)", down: "DROP TABLE shelves" },
  ]);
  assert.deepEqual(ran, ["002"]);
  assert.deepEqual(
    db.calls.slice(2).map(call => call.text),
    ["BEGIN", "CREATE TABLE shelves (id uuid)", "INSERT INTO schema_migrations (version, name) VALUES ($1, $2)", "COMMIT"],
  );
});

test("rollbackLast runs the down part of the newest applied migration", async () => {
  const db = new FakeDb()
    .on(/^SELECT version FROM schema_migrations ORDER BY version DESC/, () => [{ version: "002" }])
    .on(/^DROP TABLE shelves/)
    .on(/^DELETE FROM schema_migrations/, () => 1);
  const migrations = [
    { version: "001", name: "bins", up: "CREATE TABLE bins (id uuid)", down: "DROP TABLE bins" },
    { version: "002", name: "shelves", up: "CREATE TABLE shelves (id uuid)", down: "DROP TABLE shelves" },
  ];
  assert.equal(await rollbackLast(db, migrations), "002");
  assert.deepEqual(db.matching(/^DELETE/)[0].params, ["002"]);
});
