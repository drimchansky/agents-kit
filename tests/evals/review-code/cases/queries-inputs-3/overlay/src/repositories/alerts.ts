import { insertMany } from "../db/bulk.ts";
import type { Db } from "../db/handle.ts";
import { iso, one } from "../db/handle.ts";
import type { LowStockAlert } from "../domain/types.ts";

const WRITE_COLUMNS = ["id", "warehouse_id", "item_id", "sku_key", "import_id", "quantity", "reorder_point", "raised_at"] as const;

export interface NewAlert {
  readonly id: string;
  readonly warehouseId: string;
  readonly itemId: string;
  readonly skuKey: string;
  readonly importId: string;
  readonly quantity: number;
  readonly reorderPoint: number;
  readonly raisedAt: Date;
}

interface AlertRow {
  readonly id: string;
  readonly sku: string;
  readonly sku_key: string;
  readonly name: string;
  readonly quantity: number;
  readonly reorder_point: number;
  readonly import_id: string | null;
  readonly raised_at: Date | string;
}

export interface ImportAlerts {
  readonly raised: number;
  readonly open: number;
}

interface CountRow {
  readonly raised_count: number | string;
  readonly open_count: number | string;
}

function toAlert(row: AlertRow): LowStockAlert {
  return {
    id: row.id,
    sku: row.sku,
    skuKey: row.sku_key,
    name: row.name,
    quantity: row.quantity,
    reorderPoint: row.reorder_point,
    importId: row.import_id,
    raisedAt: iso(row.raised_at),
  };
}

export async function openMany(tx: Db, alerts: readonly NewAlert[]): Promise<number> {
  return insertMany(tx, alerts, {
    table: "low_stock_alerts",
    columns: WRITE_COLUMNS,
    values: alert => [
      alert.id,
      alert.warehouseId,
      alert.itemId,
      alert.skuKey,
      alert.importId,
      alert.quantity,
      alert.reorderPoint,
      alert.raisedAt,
    ],
    suffix: "ON CONFLICT (item_id) WHERE cleared_at IS NULL DO NOTHING",
  });
}

export async function clearOpen(tx: Db, itemIds: readonly string[], clearedAt: Date): Promise<number> {
  if (itemIds.length === 0) return 0;
  const result = await tx.query("UPDATE low_stock_alerts SET cleared_at = $2 WHERE item_id = ANY($1::uuid[]) AND cleared_at IS NULL", [
    itemIds,
    clearedAt,
  ]);
  return result.rowCount;
}

export async function listOpenPage(db: Db, warehouseId: string, before: string | null, limit: number): Promise<LowStockAlert[]> {
  const result = await db.query<AlertRow>(
    "SELECT a.id, i.sku, a.sku_key, i.name, a.quantity, a.reorder_point, a.import_id, a.raised_at " +
      "FROM low_stock_alerts a JOIN items i ON i.id = a.item_id " +
      "WHERE a.warehouse_id = $1 AND a.cleared_at IS NULL AND ($2::timestamptz IS NULL OR a.raised_at < $2) " +
      "ORDER BY a.raised_at DESC, a.sku_key LIMIT $3",
    [warehouseId, before, limit],
  );
  return result.rows.map(toAlert);
}

export async function countByImport(db: Db, importId: string): Promise<ImportAlerts> {
  const row = await one<CountRow>(
    db,
    "SELECT count(*) AS raised_count, count(*) FILTER (WHERE cleared_at IS NULL) AS open_count FROM low_stock_alerts WHERE import_id = $1",
    [importId],
  );
  return { raised: Number(row?.raised_count ?? 0), open: Number(row?.open_count ?? 0) };
}
