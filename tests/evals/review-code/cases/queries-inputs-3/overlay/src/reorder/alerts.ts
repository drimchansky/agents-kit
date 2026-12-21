import type { Db } from "../db/handle.ts";
import type { Deps } from "../deps.ts";
import type { Warehouse } from "../domain/types.ts";
import * as alerts from "../repositories/alerts.ts";
import { emitMany } from "../webhooks/events.ts";

export interface StockLevel {
  readonly quantity: number;
  readonly reorderPoint: number | null;
}

export interface StockChange {
  readonly itemId: string;
  readonly sku: string;
  readonly skuKey: string;
  readonly before: StockLevel | null;
  readonly after: StockLevel;
}

export interface AlertCounts {
  readonly raised: number;
  readonly cleared: number;
}

interface Raised {
  readonly change: StockChange;
  readonly reorderPoint: number;
}

export function isLow(level: StockLevel | null): boolean {
  return level !== null && level.reorderPoint !== null && level.quantity <= level.reorderPoint;
}

function newlyLow(changes: readonly StockChange[]): Raised[] {
  const raised: Raised[] = [];
  for (const change of changes) {
    const reorderPoint = change.after.reorderPoint;
    if (reorderPoint !== null && isLow(change.after) && !isLow(change.before)) raised.push({ change, reorderPoint });
  }
  return raised;
}

export async function syncAlerts(
  tx: Db,
  deps: Pick<Deps, "newId" | "clock">,
  warehouse: Warehouse,
  importId: string,
  changes: readonly StockChange[],
  now: Date,
): Promise<AlertCounts> {
  const raised = newlyLow(changes);
  const recovered = changes.filter(change => isLow(change.before) && !isLow(change.after));

  const cleared = await alerts.clearOpen(
    tx,
    recovered.map(change => change.itemId),
    now,
  );
  await alerts.openMany(
    tx,
    raised.map(({ change, reorderPoint }) => ({
      id: deps.newId(),
      warehouseId: warehouse.id,
      itemId: change.itemId,
      skuKey: change.skuKey,
      importId,
      quantity: change.after.quantity,
      reorderPoint,
      raisedAt: now,
    })),
  );
  await emitMany(
    tx,
    deps,
    warehouse.id,
    "item.low_stock",
    raised.map(({ change, reorderPoint }) => ({
      warehouse: warehouse.code,
      sku: change.sku,
      quantity: change.after.quantity,
      reorderPoint,
      importId,
    })),
  );
  return { raised: raised.length, cleared };
}
