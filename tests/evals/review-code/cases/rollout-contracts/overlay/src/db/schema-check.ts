import type { Db } from "./handle.ts";
import type { Migration } from "./migrate.ts";
import { appliedVersions } from "./migrate.ts";

export async function assertSchema(db: Db, migrations: readonly Migration[]): Promise<void> {
  const applied = await appliedVersions(db);
  const missing = migrations.filter(migration => !applied.has(migration.version)).map(migration => migration.version);
  if (missing.length > 0) {
    throw new Error(`the database lacks migration ${missing.join(", ")}; run "node src/main.ts migrate" before starting this version`);
  }
}
