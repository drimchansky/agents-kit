import { insertMany } from "../db/bulk.ts";
import type { Db } from "../db/handle.ts";
import type { ImportRow, RowAction } from "../domain/types.ts";

const COLUMNS = ["import_id", "line", "sku", "sku_key", "name", "quantity", "reorder_point", "supplier_sku", "action"] as const;

interface ImportRowRecord {
  readonly line: number;
  readonly sku: string;
  readonly sku_key: string;
  readonly name: string;
  readonly quantity: number;
  readonly reorder_point: number | null;
  readonly supplier_sku: string | null;
  readonly action: RowAction;
}

export async function insertAll(tx: Db, importId: string, rows: readonly ImportRow[]): Promise<number> {
  return insertMany(tx, rows, {
    table: "import_rows",
    columns: COLUMNS,
    values: row => [importId, row.line, row.sku, row.skuKey, row.name, row.quantity, row.reorderPoint, row.supplierSku, row.action],
  });
}

export async function listPage(db: Db, importId: string, afterLine: number, limit: number): Promise<ImportRow[]> {
  const result = await db.query<ImportRowRecord>(
    "SELECT line, sku, sku_key, name, quantity, reorder_point, supplier_sku, action FROM import_rows " +
      "WHERE import_id = $1 AND line > $2 ORDER BY line LIMIT $3",
    [importId, afterLine, limit],
  );
  return result.rows.map(row => ({
    line: row.line,
    sku: row.sku,
    skuKey: row.sku_key,
    name: row.name,
    quantity: row.quantity,
    reorderPoint: row.reorder_point,
    supplierSku: row.supplier_sku,
    action: row.action,
  }));
}
