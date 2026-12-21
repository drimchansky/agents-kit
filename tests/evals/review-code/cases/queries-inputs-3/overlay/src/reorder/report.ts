import type { Deps } from "../deps.ts";
import type { Warehouse } from "../domain/types.ts";
import type { LowStockItem } from "../repositories/reorder.ts";
import * as reorder from "../repositories/reorder.ts";
import { lookupOrSkip } from "../suppliers/check.ts";
import type { SupplierItem } from "../suppliers/client.ts";
import type { SupplyTerms } from "./suggest.ts";
import { DEFAULT_LEAD_TIME_DAYS, DEFAULT_TERMS, USAGE_WINDOW_DAYS, suggestQuantity } from "./suggest.ts";

export const REPORT_MAX_LINES = 5000;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ReorderLine {
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
  readonly reorderPoint: number;
  readonly unitsUsed: number;
  readonly supplierSku: string | null;
  readonly discontinued: boolean;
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

export function windowStart(now: Date): Date {
  return new Date(now.getTime() - USAGE_WINDOW_DAYS * DAY_MS);
}

function termsFor(known: SupplierItem | undefined): SupplyTerms {
  if (!known) return DEFAULT_TERMS;
  return { packSize: known.packSize ?? 1, leadTimeDays: known.leadTimeDays ?? DEFAULT_LEAD_TIME_DAYS };
}

function toLine(item: LowStockItem, known: SupplierItem | undefined): ReorderLine {
  const terms = termsFor(known);
  const discontinued = known?.discontinued === true;
  return {
    sku: item.sku,
    name: item.name,
    quantity: item.quantity,
    reorderPoint: item.reorderPoint,
    unitsUsed: item.unitsUsed,
    supplierSku: item.supplierSku,
    discontinued,
    leadTimeDays: terms.leadTimeDays,
    packSize: terms.packSize,
    suggestedQuantity: discontinued ? 0 : suggestQuantity(item, terms),
  };
}

export async function buildReorderReport(
  deps: Pick<Deps, "db" | "suppliers" | "clock" | "log">,
  warehouse: Warehouse,
): Promise<ReorderReport> {
  const now = deps.clock();
  const lowStock = await reorder.listLowStock(deps.db, warehouse.id, windowStart(now), REPORT_MAX_LINES + 1);
  const shown = lowStock.slice(0, REPORT_MAX_LINES);
  const supplied = await lookupOrSkip(
    deps,
    shown.map(item => item.supplierSku),
    "reorder.supplier_check_skipped",
  );
  return {
    warehouse: warehouse.code,
    generatedAt: now.toISOString(),
    windowDays: USAGE_WINDOW_DAYS,
    supplierChecked: supplied !== null,
    truncated: lowStock.length > REPORT_MAX_LINES,
    lines: shown.map(item => toLine(item, item.supplierSku === null ? undefined : supplied?.get(item.supplierSku))),
  };
}
