import type { Db } from "../db/handle.ts";

export interface LowStockItem {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
  readonly reorderPoint: number;
  readonly supplierSku: string | null;
  readonly unitsUsed: number;
}

interface LowStockRow {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
  readonly reorder_point: number;
  readonly supplier_sku: string | null;
  readonly units_used: number | string;
}

export async function listLowStock(db: Db, warehouseId: string, usedSince: Date, limit: number): Promise<LowStockItem[]> {
  const result = await db.query<LowStockRow>(
    "SELECT i.id, i.sku, i.name, i.quantity, i.reorder_point, i.supplier_sku, " +
      "COALESCE(SUM(-m.delta) FILTER (WHERE m.delta < 0), 0) AS units_used " +
      "FROM items i LEFT JOIN stock_movements m ON m.item_id = i.id AND m.occurred_at >= $2 " +
      "WHERE i.warehouse_id = $1 AND i.quantity <= i.reorder_point " +
      "GROUP BY i.id ORDER BY i.quantity::numeric / i.reorder_point, i.sku_key LIMIT $3",
    [warehouseId, usedSince, limit],
  );
  return result.rows.map(row => ({
    id: row.id,
    sku: row.sku,
    name: row.name,
    quantity: row.quantity,
    reorderPoint: row.reorder_point,
    supplierSku: row.supplier_sku,
    unitsUsed: Number(row.units_used),
  }));
}
