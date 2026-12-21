import type { Db } from "../db/handle.ts";
import { one } from "../db/handle.ts";
import type { Warehouse } from "../domain/types.ts";

const COLUMNS = "id, code, name, stock_version, default_location_id";

interface WarehouseRow {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly stock_version: number;
  readonly default_location_id: string | null;
}

function toWarehouse(row: WarehouseRow): Warehouse {
  return { id: row.id, code: row.code, name: row.name, stockVersion: row.stock_version, defaultLocationId: row.default_location_id };
}

export async function findByCode(db: Db, code: string): Promise<Warehouse | null> {
  const row = await one<WarehouseRow>(db, `SELECT ${COLUMNS} FROM warehouses WHERE code = $1`, [code.trim().toLowerCase()]);
  return row ? toWarehouse(row) : null;
}

export async function findById(db: Db, id: string): Promise<Warehouse | null> {
  const row = await one<WarehouseRow>(db, `SELECT ${COLUMNS} FROM warehouses WHERE id = $1`, [id]);
  return row ? toWarehouse(row) : null;
}

export async function lockById(tx: Db, id: string): Promise<Warehouse | null> {
  const row = await one<WarehouseRow>(tx, `SELECT ${COLUMNS} FROM warehouses WHERE id = $1 FOR UPDATE`, [id]);
  return row ? toWarehouse(row) : null;
}

export async function listUnplacedIds(db: Db): Promise<string[]> {
  const result = await db.query<{ id: string }>("SELECT id FROM warehouses WHERE default_location_id IS NULL ORDER BY id");
  return result.rows.map(row => row.id);
}

export async function setDefaultLocation(tx: Db, id: string, locationId: string): Promise<void> {
  const result = await tx.query("UPDATE warehouses SET default_location_id = $2 WHERE id = $1", [id, locationId]);
  if (result.rowCount !== 1) throw new Error(`warehouse ${id} disappeared while its stock was placed`);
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
