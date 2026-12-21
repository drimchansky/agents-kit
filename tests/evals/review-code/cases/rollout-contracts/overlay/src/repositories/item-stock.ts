import { insertMany } from "../db/bulk.ts";
import type { Db } from "../db/handle.ts";
import { one } from "../db/handle.ts";
import type { Bin, BinStock, ItemBins, LocationKind } from "../domain/types.ts";

const WRITE_COLUMNS = ["item_id", "location_id", "quantity", "updated_at"] as const;

export interface StockPair {
  readonly itemId: string;
  readonly locationId: string;
}

export interface StockWrite extends StockPair {
  readonly quantity: number;
}

interface QuantityRow {
  readonly item_id: string;
  readonly location_id: string;
  readonly quantity: number;
}

interface ItemBinRow {
  readonly sku: string;
  readonly name: string;
  readonly location: string | null;
  readonly kind: LocationKind | null;
  readonly quantity: number | null;
}

interface BinStockRow {
  readonly sku: string;
  readonly sku_key: string;
  readonly name: string;
  readonly quantity: number;
}

export function stockKey(itemId: string, locationId: string): string {
  return `${itemId}/${locationId}`;
}

export async function placeAll(tx: Db, warehouseId: string, locationId: string, at: Date): Promise<number> {
  const result = await tx.query(
    "INSERT INTO item_stock (item_id, location_id, quantity, updated_at) " +
      "SELECT id, $2, quantity, $3 FROM items WHERE warehouse_id = $1 AND quantity > 0",
    [warehouseId, locationId, at],
  );
  return result.rowCount;
}

export async function findQuantities(db: Db, pairs: readonly StockPair[]): Promise<Map<string, number>> {
  if (pairs.length === 0) return new Map();
  const result = await db.query<QuantityRow>(
    "SELECT s.item_id, s.location_id, s.quantity FROM item_stock s " +
      "JOIN unnest($1::uuid[], $2::uuid[]) AS p (item_id, location_id) ON p.item_id = s.item_id AND p.location_id = s.location_id",
    [pairs.map(pair => pair.itemId), pairs.map(pair => pair.locationId)],
  );
  return new Map(result.rows.map(row => [stockKey(row.item_id, row.location_id), row.quantity]));
}

export async function upsertMany(tx: Db, writes: readonly StockWrite[], at: Date): Promise<number> {
  return insertMany(tx, writes, {
    table: "item_stock",
    columns: WRITE_COLUMNS,
    values: write => [write.itemId, write.locationId, write.quantity, at],
    suffix: "ON CONFLICT (item_id, location_id) DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = EXCLUDED.updated_at",
  });
}

export async function countStocked(tx: Db, locationId: string): Promise<number> {
  const row = await one<{ skus: number }>(tx, "SELECT count(*)::integer AS skus FROM item_stock WHERE location_id = $1 AND quantity > 0", [locationId]);
  return row?.skus ?? 0;
}

export async function findItemBins(db: Db, warehouseId: string, skuKey: string): Promise<ItemBins | null> {
  const result = await db.query<ItemBinRow>(
    "SELECT i.sku, i.name, l.code AS location, l.kind, s.quantity FROM items i " +
      "LEFT JOIN item_stock s ON s.item_id = i.id AND s.quantity > 0 " +
      "LEFT JOIN locations l ON l.id = s.location_id " +
      "WHERE i.warehouse_id = $1 AND i.sku_key = $2 ORDER BY l.code_key",
    [warehouseId, skuKey],
  );
  const first = result.rows[0];
  if (!first) return null;
  const bins: Bin[] = [];
  for (const row of result.rows) {
    if (row.location !== null && row.kind !== null && row.quantity !== null) bins.push({ location: row.location, kind: row.kind, quantity: row.quantity });
  }
  return { sku: first.sku, name: first.name, bins };
}

export async function listAtLocation(db: Db, warehouseId: string, locationId: string, afterKey: string | null, limit: number): Promise<BinStock[]> {
  const result = await db.query<BinStockRow>(
    "SELECT i.sku, i.sku_key, i.name, s.quantity FROM items i " +
      "JOIN item_stock s ON s.item_id = i.id AND s.location_id = $2 " +
      "WHERE i.warehouse_id = $1 AND s.quantity > 0 AND ($3::text IS NULL OR i.sku_key > $3) ORDER BY i.sku_key LIMIT $4",
    [warehouseId, locationId, afterKey, limit],
  );
  return result.rows.map(row => ({ sku: row.sku, skuKey: row.sku_key, name: row.name, quantity: row.quantity }));
}
