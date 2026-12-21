import { insertMany as insertRows } from "../db/bulk.ts";
import type { Db } from "../db/handle.ts";
import { iso } from "../db/handle.ts";
import type { MovementEntry } from "../domain/types.ts";

export interface Movement {
  readonly itemId: string;
  readonly locationId: string;
  readonly delta: number;
  readonly reason: string;
  readonly importId: string | null;
  readonly occurredAt: Date;
}

export interface MovementListing {
  readonly locationId: string;
  readonly withUnplaced: boolean;
  readonly beforeId: string | null;
  readonly limit: number;
}

interface MovementRow {
  readonly id: string;
  readonly sku: string;
  readonly delta: number;
  readonly reason: string;
  readonly location: string | null;
  readonly import_id: string | null;
  readonly occurred_at: Date | string;
}

const COLUMNS = ["item_id", "location_id", "delta", "reason", "import_id", "occurred_at"] as const;

export async function insertMany(tx: Db, movements: readonly Movement[]): Promise<number> {
  return insertRows(tx, movements, {
    table: "stock_movements",
    columns: COLUMNS,
    values: movement => [movement.itemId, movement.locationId, movement.delta, movement.reason, movement.importId, movement.occurredAt],
  });
}

export async function listAtLocation(db: Db, warehouseId: string, listing: MovementListing): Promise<MovementEntry[]> {
  const result = await db.query<MovementRow>(
    "SELECT m.id, i.sku, m.delta, m.reason, l.code AS location, m.import_id, m.occurred_at FROM stock_movements m " +
      "JOIN items i ON i.id = m.item_id LEFT JOIN locations l ON l.id = m.location_id " +
      "WHERE i.warehouse_id = $1 AND (m.location_id = $2 OR ($3::boolean AND m.location_id IS NULL)) " +
      "AND ($4::bigint IS NULL OR m.id < $4) ORDER BY m.id DESC LIMIT $5",
    [warehouseId, listing.locationId, listing.withUnplaced, listing.beforeId, listing.limit],
  );
  return result.rows.map(row => ({
    id: String(row.id),
    sku: row.sku,
    delta: row.delta,
    reason: row.reason,
    location: row.location,
    importId: row.import_id,
    occurredAt: iso(row.occurred_at),
  }));
}
