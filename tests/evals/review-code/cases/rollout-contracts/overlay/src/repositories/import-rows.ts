import { insertMany } from "../db/bulk.ts";
import type { Db } from "../db/handle.ts";
import { one } from "../db/handle.ts";
import type { ImportRow, LocationKind, RowAction } from "../domain/types.ts";

const COLUMNS = ["import_id", "line", "sku", "sku_key", "name", "quantity", "supplier_sku", "action", "location_id"] as const;

export interface StoredImportRow extends ImportRow {
  readonly locationKind: LocationKind | null;
}

interface ImportRowRecord {
  readonly line: number;
  readonly sku: string;
  readonly sku_key: string;
  readonly name: string;
  readonly quantity: number;
  readonly supplier_sku: string | null;
  readonly action: RowAction;
  readonly location_id: string | null;
  readonly location_kind: LocationKind | null;
}

export async function insertAll(tx: Db, importId: string, rows: readonly ImportRow[]): Promise<number> {
  return insertMany(tx, rows, {
    table: "import_rows",
    columns: COLUMNS,
    values: row => [importId, row.line, row.sku, row.skuKey, row.name, row.quantity, row.supplierSku, row.action, row.locationId],
  });
}

export async function listPage(db: Db, importId: string, afterLine: number, limit: number): Promise<StoredImportRow[]> {
  const result = await db.query<ImportRowRecord>(
    "SELECT r.line, r.sku, r.sku_key, r.name, r.quantity, r.supplier_sku, r.action, r.location_id, l.kind AS location_kind " +
      "FROM import_rows r JOIN locations l ON l.id = r.location_id " +
      "WHERE r.import_id = $1 AND r.line > $2 ORDER BY r.line LIMIT $3",
    [importId, afterLine, limit],
  );
  return result.rows.map(row => ({
    line: row.line,
    sku: row.sku,
    skuKey: row.sku_key,
    name: row.name,
    quantity: row.quantity,
    supplierSku: row.supplier_sku,
    action: row.action,
    locationId: row.location_id,
    locationKind: row.location_kind,
  }));
}

export async function findArchivedLocation(db: Db, importId: string): Promise<string | null> {
  const row = await one<{ code: string }>(
    db,
    "SELECT l.code FROM import_rows r JOIN locations l ON l.id = r.location_id " +
      "WHERE r.import_id = $1 AND l.archived_at IS NOT NULL ORDER BY r.line LIMIT 1",
    [importId],
  );
  return row?.code ?? null;
}
