import { insertMany as insertRows } from "../db/bulk.ts";
import type { Db } from "../db/handle.ts";

export interface Movement {
  readonly itemId: string;
  readonly delta: number;
  readonly reason: string;
  readonly importId: string | null;
  readonly transferId?: string | null;
  readonly occurredAt: Date;
}

const COLUMNS = ["item_id", "delta", "reason", "import_id", "transfer_id", "occurred_at"] as const;

export async function insertMany(tx: Db, movements: readonly Movement[]): Promise<number> {
  return insertRows(tx, movements, {
    table: "stock_movements",
    columns: COLUMNS,
    values: movement => [movement.itemId, movement.delta, movement.reason, movement.importId, movement.transferId ?? null, movement.occurredAt],
  });
}
