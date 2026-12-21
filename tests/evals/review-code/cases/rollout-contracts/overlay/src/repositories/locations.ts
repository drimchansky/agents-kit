import { insertMany as insertRows } from "../db/bulk.ts";
import type { Db } from "../db/handle.ts";
import { iso, isoOrNull, one } from "../db/handle.ts";
import type { Location, LocationKind } from "../domain/types.ts";
import { codeKey } from "../locations/codes.ts";

const COLUMNS = "id, warehouse_id, code, code_key, kind, archived_at, created_at";
const WRITE_COLUMNS = ["id", "warehouse_id", "code", "code_key", "kind", "archived_at", "created_at"] as const;
const ON_CODE_TAKEN = "ON CONFLICT (warehouse_id, code_key) DO NOTHING";

interface LocationRow {
  readonly id: string;
  readonly warehouse_id: string;
  readonly code: string;
  readonly code_key: string;
  readonly kind: LocationKind;
  readonly archived_at: Date | string | null;
  readonly created_at: Date | string;
}

export interface LocationListing {
  readonly afterKey: string | null;
  readonly includeArchived: boolean;
  readonly limit: number;
}

function toLocation(row: LocationRow): Location {
  return {
    id: row.id,
    warehouseId: row.warehouse_id,
    code: row.code,
    codeKey: row.code_key,
    kind: row.kind,
    archivedAt: isoOrNull(row.archived_at),
    createdAt: iso(row.created_at),
  };
}

function values(location: Location): readonly unknown[] {
  return [location.id, location.warehouseId, location.code, location.codeKey, location.kind, location.archivedAt, location.createdAt];
}

export async function insert(db: Db, location: Location): Promise<boolean> {
  const result = await db.query(`INSERT INTO locations (${WRITE_COLUMNS.join(", ")}) VALUES ($1, $2, $3, $4, $5, $6, $7) ${ON_CODE_TAKEN}`, values(location));
  return result.rowCount === 1;
}

export async function insertMany(tx: Db, locations: readonly Location[]): Promise<number> {
  return insertRows(tx, locations, { table: "locations", columns: WRITE_COLUMNS, values, suffix: ON_CODE_TAKEN });
}

export async function findByCode(db: Db, warehouseId: string, code: string): Promise<Location | null> {
  const row = await one<LocationRow>(db, `SELECT ${COLUMNS} FROM locations WHERE warehouse_id = $1 AND code_key = $2`, [warehouseId, codeKey(code)]);
  return row ? toLocation(row) : null;
}

export async function findByCodeKeys(db: Db, warehouseId: string, codeKeys: readonly string[]): Promise<Map<string, Location>> {
  if (codeKeys.length === 0) return new Map();
  const result = await db.query<LocationRow>(`SELECT ${COLUMNS} FROM locations WHERE warehouse_id = $1 AND code_key = ANY($2::text[])`, [
    warehouseId,
    [...new Set(codeKeys)],
  ]);
  return new Map(result.rows.map(row => [row.code_key, toLocation(row)]));
}

export async function listPage(db: Db, warehouseId: string, listing: LocationListing): Promise<Location[]> {
  const result = await db.query<LocationRow>(
    `SELECT ${COLUMNS} FROM locations WHERE warehouse_id = $1 AND ($2::boolean OR archived_at IS NULL) ` +
      "AND ($3::text IS NULL OR code_key > $3) ORDER BY code_key LIMIT $4",
    [warehouseId, listing.includeArchived, listing.afterKey, listing.limit],
  );
  return result.rows.map(toLocation);
}

export async function archive(tx: Db, id: string, at: Date): Promise<Location> {
  const row = await one<LocationRow>(tx, `UPDATE locations SET archived_at = $2 WHERE id = $1 RETURNING ${COLUMNS}`, [id, at]);
  if (!row) throw new Error(`location ${id} disappeared while it was archived`);
  return toLocation(row);
}
