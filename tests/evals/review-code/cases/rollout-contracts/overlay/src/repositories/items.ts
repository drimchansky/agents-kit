import { insertMany } from "../db/bulk.ts";
import type { Db } from "../db/handle.ts";
import { iso } from "../db/handle.ts";
import type { Item } from "../domain/types.ts";

const COLUMNS = "id, warehouse_id, sku, sku_key, name, quantity, supplier_sku, updated_at";
const WRITE_COLUMNS = ["id", "warehouse_id", "sku", "sku_key", "name", "quantity", "supplier_sku", "updated_at"] as const;

interface ItemRow {
  readonly id: string;
  readonly warehouse_id: string;
  readonly sku: string;
  readonly sku_key: string;
  readonly name: string;
  readonly quantity: number;
  readonly supplier_sku: string | null;
  readonly updated_at: Date | string;
}

export interface ItemDetails {
  readonly id: string;
  readonly warehouseId: string;
  readonly sku: string;
  readonly skuKey: string;
  readonly name: string;
  readonly supplierSku: string | null;
}

export interface QuantityChange {
  readonly id: string;
  readonly delta: number;
}

function toItem(row: ItemRow): Item {
  return {
    id: row.id,
    warehouseId: row.warehouse_id,
    sku: row.sku,
    skuKey: row.sku_key,
    name: row.name,
    quantity: row.quantity,
    supplierSku: row.supplier_sku,
    updatedAt: iso(row.updated_at),
  };
}

function byKey(rows: readonly ItemRow[]): Map<string, Item> {
  return new Map(rows.map(row => [row.sku_key, toItem(row)]));
}

export async function listPage(db: Db, warehouseId: string, afterKey: string | null, limit: number): Promise<Item[]> {
  const result = await db.query<ItemRow>(
    `SELECT ${COLUMNS} FROM items WHERE warehouse_id = $1 AND ($2::text IS NULL OR sku_key > $2) ORDER BY sku_key LIMIT $3`,
    [warehouseId, afterKey, limit],
  );
  return result.rows.map(toItem);
}

export async function findBySkuKeys(db: Db, warehouseId: string, skuKeys: readonly string[]): Promise<Map<string, Item>> {
  if (skuKeys.length === 0) return new Map();
  const result = await db.query<ItemRow>(`SELECT ${COLUMNS} FROM items WHERE warehouse_id = $1 AND sku_key = ANY($2::text[])`, [
    warehouseId,
    skuKeys,
  ]);
  return byKey(result.rows);
}

export async function lockBySkuKeys(tx: Db, warehouseId: string, skuKeys: readonly string[]): Promise<Map<string, Item>> {
  if (skuKeys.length === 0) return new Map();
  const result = await tx.query<ItemRow>(
    `SELECT ${COLUMNS} FROM items WHERE warehouse_id = $1 AND sku_key = ANY($2::text[]) ORDER BY sku_key FOR UPDATE`,
    [warehouseId, skuKeys],
  );
  return byKey(result.rows);
}

export async function upsertDetails(tx: Db, writes: readonly ItemDetails[], now: Date): Promise<number> {
  return insertMany(tx, writes, {
    table: "items",
    columns: WRITE_COLUMNS,
    values: write => [write.id, write.warehouseId, write.sku, write.skuKey, write.name, 0, write.supplierSku, now],
    suffix:
      "ON CONFLICT (warehouse_id, sku_key) DO UPDATE SET sku = EXCLUDED.sku, name = EXCLUDED.name, " +
      "supplier_sku = EXCLUDED.supplier_sku, updated_at = EXCLUDED.updated_at",
  });
}

export async function addQuantities(tx: Db, changes: readonly QuantityChange[], now: Date): Promise<number> {
  if (changes.length === 0) return 0;
  const result = await tx.query(
    "UPDATE items AS i SET quantity = i.quantity + c.delta, updated_at = $3 " +
      "FROM unnest($1::uuid[], $2::integer[]) AS c (id, delta) WHERE i.id = c.id",
    [changes.map(change => change.id), changes.map(change => change.delta), now],
  );
  return result.rowCount;
}
