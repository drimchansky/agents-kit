import type { Db } from "../db/handle.ts";
import { one } from "../db/handle.ts";
import type { Warehouse } from "../domain/types.ts";

const COLUMNS = "id, code, name, stock_version";

interface WarehouseRow {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly stock_version: number;
}

function toWarehouse(row: WarehouseRow): Warehouse {
  return { id: row.id, code: row.code, name: row.name, stockVersion: row.stock_version };
}

export async function findByCode(db: Db, code: string): Promise<Warehouse | null> {
  const row = await one<WarehouseRow>(db, `SELECT ${COLUMNS} FROM warehouses WHERE code = $1`, [code.trim().toLowerCase()]);
  return row ? toWarehouse(row) : null;
}

export async function findById(db: Db, id: string): Promise<Warehouse | null> {
  const row = await one<WarehouseRow>(db, `SELECT ${COLUMNS} FROM warehouses WHERE id = $1`, [id]);
  return row ? toWarehouse(row) : null;
}

export async function codesById(db: Db, ids: readonly string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return new Map();
  const result = await db.query<{ id: string; code: string }>("SELECT id, code FROM warehouses WHERE id = ANY($1::uuid[])", [wanted]);
  return new Map(result.rows.map(row => [row.id, row.code]));
}

export async function lockById(tx: Db, id: string): Promise<Warehouse | null> {
  const row = await one<WarehouseRow>(tx, `SELECT ${COLUMNS} FROM warehouses WHERE id = $1 FOR UPDATE`, [id]);
  return row ? toWarehouse(row) : null;
}

export async function bumpStockVersion(tx: Db, id: string): Promise<number> {
  const row = await one<{ stock_version: number }>(
    tx,
    "UPDATE warehouses SET stock_version = stock_version + 1 WHERE id = $1 RETURNING stock_version",
    [id],
  );
  if (!row) throw new Error(`warehouse ${id} disappeared while its stock changed`);
  return row.stock_version;
}
