import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "./handle.ts";

export interface Migration {
  readonly version: string;
  readonly name: string;
  readonly up: string;
  readonly down: string;
}

const FILE_NAME = /^(\d{3})_([a-z0-9_]+)\.sql$/;
const UP_MARK = "-- migrate:up";
const DOWN_MARK = "-- migrate:down";

export function parseMigration(fileName: string, text: string): Migration {
  const match = FILE_NAME.exec(fileName);
  if (!match) throw new Error(`a migration file is named like 001_create_things.sql: ${fileName}`);
  const upAt = text.indexOf(UP_MARK);
  const downAt = text.indexOf(DOWN_MARK);
  if (upAt === -1 || downAt === -1 || downAt < upAt) {
    throw new Error(`${fileName} needs "${UP_MARK}" followed by "${DOWN_MARK}"`);
  }
  return {
    version: match[1],
    name: match[2],
    up: text.slice(upAt + UP_MARK.length, downAt).trim(),
    down: text.slice(downAt + DOWN_MARK.length).trim(),
  };
}

export function loadMigrations(directory: string): Migration[] {
  const migrations = readdirSync(directory)
    .filter(name => name.endsWith(".sql"))
    .sort()
    .map(name => parseMigration(name, readFileSync(join(directory, name), "utf8")));
  const versions = new Set<string>();
  for (const migration of migrations) {
    if (versions.has(migration.version)) throw new Error(`two migrations share version ${migration.version}`);
    versions.add(migration.version);
  }
  return migrations;
}

export async function appliedVersions(db: Db): Promise<Set<string>> {
  await db.query(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())",
  );
  return new Set((await db.query<{ version: string }>("SELECT version FROM schema_migrations")).rows.map(row => row.version));
}

export function migrationsUpTo(migrations: readonly Migration[], target: string | null): readonly Migration[] {
  if (target === null) return migrations;
  const last = migrations.findIndex(migration => migration.version === target);
  if (last === -1) throw new Error(`no migration has version ${target}`);
  return migrations.slice(0, last + 1);
}

export async function migrate(db: Db, migrations: readonly Migration[], target: string | null = null): Promise<string[]> {
  const selected = migrationsUpTo(migrations, target);
  const applied = await appliedVersions(db);
  const ran: string[] = [];
  for (const migration of selected) {
    if (applied.has(migration.version)) continue;
    await db.transaction(async tx => {
      await tx.query(migration.up);
      await tx.query("INSERT INTO schema_migrations (version, name) VALUES ($1, $2)", [migration.version, migration.name]);
    });
    ran.push(migration.version);
  }
  return ran;
}

export async function rollbackLast(db: Db, migrations: readonly Migration[]): Promise<string | null> {
  const last = (await db.query<{ version: string }>("SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1")).rows[0];
  if (!last) return null;
  const migration = migrations.find(candidate => candidate.version === last.version);
  if (!migration) throw new Error(`no migration file for applied version ${last.version}`);
  await db.transaction(async tx => {
    await tx.query(migration.down);
    await tx.query("DELETE FROM schema_migrations WHERE version = $1", [migration.version]);
  });
  return migration.version;
}
