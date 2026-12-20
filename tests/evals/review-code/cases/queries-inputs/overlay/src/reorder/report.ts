import type { Deps } from "../deps.ts";
import type { Item, Warehouse } from "../domain/types.ts";
import * as items from "../repositories/items.ts";
import { lookupOrSkip } from "../suppliers/check.ts";
import type { SupplierItem } from "../suppliers/client.ts";
import type { SupplyTerms } from "./suggest.ts";
import { DEFAULT_LEAD_TIME_DAYS, SINGLE_UNIT_TERMS, USAGE_WINDOW_DAYS, suggestQuantity } from "./suggest.ts";
import { unitsUsedByItem, windowStart } from "./usage.ts";

export const REPORT_MAX_LINES = 5000;

export interface ReorderLine {
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
  readonly reorderPoint: number;
  readonly unitsUsed: number;
  readonly supplierSku: string | null;
  readonly leadTimeDays: number;
  readonly packSize: number;
  readonly suggestedQuantity: number;
}

export interface ReorderReport {
  readonly warehouse: string;
  readonly generatedAt: string;
  readonly windowDays: number;
  readonly supplierChecked: boolean;
  readonly truncated: boolean;
  readonly lines: readonly ReorderLine[];
}

function termsFor(item: Item, supplied: ReadonlyMap<string, SupplierItem> | null): SupplyTerms {
  const known = item.supplierSku === null ? undefined : supplied?.get(item.supplierSku);
  if (!known) return SINGLE_UNIT_TERMS;
  return { packSize: known.packSize, leadTimeDays: known.leadTimeDays ?? DEFAULT_LEAD_TIME_DAYS };
}

function toLine(item: Item, unitsUsed: number, terms: SupplyTerms): ReorderLine {
  const reorderPoint = item.reorderPoint ?? 0;
  return {
    sku: item.sku,
    name: item.name,
    quantity: item.quantity,
    reorderPoint,
    unitsUsed,
    supplierSku: item.supplierSku,
    leadTimeDays: terms.leadTimeDays,
    packSize: terms.packSize,
    suggestedQuantity: suggestQuantity({ quantity: item.quantity, reorderPoint, unitsUsed }, terms),
  };
}

export async function buildReorderReport(
  deps: Pick<Deps, "db" | "suppliers" | "clock" | "log">,
  warehouse: Warehouse,
): Promise<ReorderReport> {
  const now = deps.clock();
  const lowStock = await items.listLowStock(deps.db, warehouse.id, REPORT_MAX_LINES + 1);
  const shown = lowStock.slice(0, REPORT_MAX_LINES);
  const [used, supplied] = await Promise.all([
    unitsUsedByItem(
      deps.db,
      shown.map(item => item.id),
      windowStart(now),
    ),
    lookupOrSkip(
      deps,
      shown.map(item => item.supplierSku),
      "reorder.supplier_check_skipped",
    ),
  ]);
  return {
    warehouse: warehouse.code,
    generatedAt: now.toISOString(),
    windowDays: USAGE_WINDOW_DAYS,
    supplierChecked: supplied !== null,
    truncated: lowStock.length > REPORT_MAX_LINES,
    lines: shown.map(item => toLine(item, used.get(item.id) ?? 0, termsFor(item, supplied))),
  };
}
