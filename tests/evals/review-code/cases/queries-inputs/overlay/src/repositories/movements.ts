import { insertMany as insertRows } from "../db/bulk.ts";
import type { Db } from "../db/handle.ts";
import { one } from "../db/handle.ts";

export interface Movement {
  readonly itemId: string;
  readonly delta: number;
  readonly reason: string;
  readonly importId: string | null;
  readonly occurredAt: Date;
}

const COLUMNS = ["item_id", "delta", "reason", "import_id", "occurred_at"] as const;

export async function insertMany(tx: Db, movements: readonly Movement[]): Promise<number> {
  return insertRows(tx, movements, {
    table: "stock_movements",
    columns: COLUMNS,
    values: movement => [movement.itemId, movement.delta, movement.reason, movement.importId, movement.occurredAt],
  });
}

export async function unitsRemovedSince(db: Db, itemId: string, since: Date): Promise<number> {
  const row = await one<{ units: number }>(
    db,
    "SELECT COALESCE(SUM(-delta), 0)::integer AS units FROM stock_movements WHERE item_id = $1 AND delta < 0 AND occurred_at >= $2",
    [itemId, since],
  );
  return row?.units ?? 0;
}
