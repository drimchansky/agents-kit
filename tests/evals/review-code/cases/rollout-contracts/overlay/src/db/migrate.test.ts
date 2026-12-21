import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { appliedVersions, loadMigrations, migrate, migrationsUpTo, parseMigration, rollbackLast } from "./migrate.ts";

const MIGRATIONS = join(import.meta.dirname, "..", "..", "migrations");

const THREE = [
  { version: "001", name: "bins", up: "CREATE TABLE bins (id uuid)", down: "DROP TABLE bins" },
  { version: "002", name: "shelves", up: "CREATE TABLE shelves (id uuid)", down: "DROP TABLE shelves" },
  { version: "003", name: "racks", up: "CREATE TABLE racks (id uuid)", down: "DROP TABLE racks" },
];

function migrationDb(applied: readonly string[]): FakeDb {
  return new FakeDb()
    .on(/^CREATE TABLE IF NOT EXISTS schema_migrations/)
    .on(/^SELECT version FROM schema_migrations$/, () => applied.map(version => ({ version })))
    .on(/^INSERT INTO schema_migrations/, () => 1)
    .on(/^CREATE TABLE (bins|shelves|racks)/);
}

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
  assert.ok(migrations.length >= 9);
  migrations.forEach((migration, index) => {
    assert.equal(migration.version, String(index + 1).padStart(3, "0"));
    assert.notEqual(migration.up, "");
    assert.notEqual(migration.down, "");
  });
});

test("the location migrations come in the order the upgrade runs them", () => {
  const names = loadMigrations(MIGRATIONS)
    .slice(5, 9)
    .map(migration => `${migration.version}_${migration.name}`);
  assert.deepEqual(names, ["006_create_locations", "007_create_item_stock", "008_add_location_columns", "009_require_default_location"]);
});

test("appliedVersions creates the bookkeeping table when it is missing and reads every version", async () => {
  const db = migrationDb(["001", "002"]);
  assert.deepEqual([...(await appliedVersions(db))], ["001", "002"]);
  assert.deepEqual(
    db.calls.map(call => call.text.split(" (")[0]),
    ["CREATE TABLE IF NOT EXISTS schema_migrations", "SELECT version FROM schema_migrations"],
  );
});

test("migrate applies only pending migrations, each in a transaction", async () => {
  const db = migrationDb(["001"]);
  const ran = await migrate(db, THREE.slice(0, 2));
  assert.deepEqual(ran, ["002"]);
  assert.deepEqual(
    db.calls.slice(2).map(call => call.text),
    ["BEGIN", "CREATE TABLE shelves (id uuid)", "INSERT INTO schema_migrations (version, name) VALUES ($1, $2)", "COMMIT"],
  );
});

test("migrate with a target stops after that version", async () => {
  const db = migrationDb(["001"]);
  assert.deepEqual(await migrate(db, THREE, "002"), ["002"]);
  assert.equal(db.matching(/^CREATE TABLE racks/).length, 0);
  assert.deepEqual(db.matching(/^INSERT INTO schema_migrations/)[0].params, ["002", "shelves"]);
});

test("migrate without a target applies everything pending, including what a target left out", async () => {
  const db = migrationDb(["001", "002"]);
  assert.deepEqual(await migrate(db, THREE), ["003"]);
});

test("migrate refuses an unknown target before it touches the database", async () => {
  const db = migrationDb([]);
  await assert.rejects(migrate(db, THREE, "004"), /no migration has version 004/);
  await assert.rejects(migrate(db, THREE, "2"), /no migration has version 2/);
  assert.equal(db.calls.length, 0);
});

test("migrate reports nothing when nothing is pending", async () => {
  const db = migrationDb(["001", "002", "003"]);
  assert.deepEqual(await migrate(db, THREE), []);
  assert.deepEqual(await migrate(db, THREE, "002"), []);
  assert.equal(db.matching(/^BEGIN$/).length, 0);
});

test("migrationsUpTo keeps the list whole without a target", () => {
  assert.equal(migrationsUpTo(THREE, null), THREE);
  assert.deepEqual(
    migrationsUpTo(THREE, "001").map(migration => migration.version),
    ["001"],
  );
});

test("rollbackLast runs the down part of the newest applied migration", async () => {
  const db = new FakeDb()
    .on(/^SELECT version FROM schema_migrations ORDER BY version DESC/, () => [{ version: "002" }])
    .on(/^DROP TABLE shelves/)
    .on(/^DELETE FROM schema_migrations/, () => 1);
  assert.equal(await rollbackLast(db, THREE.slice(0, 2)), "002");
  assert.deepEqual(db.matching(/^DELETE/)[0].params, ["002"]);
  assert.deepEqual(
    db.calls.slice(1).map(call => call.text),
    ["BEGIN", "DROP TABLE shelves", "DELETE FROM schema_migrations WHERE version = $1", "COMMIT"],
  );
});

test("rollbackLast does nothing when no migration is applied and refuses a version it has no file for", async () => {
  const empty = new FakeDb().on(/^SELECT version FROM schema_migrations ORDER BY version DESC/);
  assert.equal(await rollbackLast(empty, THREE), null);
  assert.equal(empty.calls.length, 1);

  const unknown = new FakeDb().on(/^SELECT version FROM schema_migrations ORDER BY version DESC/, () => [{ version: "010" }]);
  await assert.rejects(rollbackLast(unknown, THREE), /no migration file for applied version 010/);
  assert.equal(unknown.matching(/^BEGIN$/).length, 0);
});
