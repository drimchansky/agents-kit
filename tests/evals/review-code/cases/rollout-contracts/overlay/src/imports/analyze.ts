import type { ImportRow, ImportSummary, ImportWarning, Item, RowAction } from "../domain/types.ts";
import type { ParsedRow } from "./columns.ts";

export const MAX_WARNINGS = 200;

const LARGE_DROP_FLOOR = 20;
const LARGE_DROP_RATIO = 0.5;

export interface PlacedRow extends ParsedRow {
  readonly locationId: string;
  readonly locationCode: string;
}

export type OnHand = (itemId: string, locationId: string) => number;

export interface Analysis {
  readonly rows: ImportRow[];
  readonly summary: ImportSummary;
}

function actionFor(existing: Item | undefined, before: number, quantity: number, name: string, supplierSku: string | null): RowAction {
  if (!existing) return "create";
  const same = before === quantity && existing.name === name && existing.supplierSku === supplierSku;
  return same ? "unchanged" : "update";
}

export function analyze(
  parsed: readonly PlacedRow[],
  current: ReadonlyMap<string, Item>,
  onHand: OnHand,
  discontinued: ReadonlySet<string> | null,
): Analysis {
  const rows: ImportRow[] = [];
  const warnings: ImportWarning[] = [];
  const counts: Record<RowAction, number> = { create: 0, update: 0, unchanged: 0 };
  const warnedDiscontinued = new Set<string>();
  let unitsAdded = 0;
  let unitsRemoved = 0;

  for (const row of parsed) {
    const existing = current.get(row.skuKey);
    const name = row.name ?? existing?.name ?? row.sku;
    const supplierSku = row.supplierSku ?? existing?.supplierSku ?? null;
    const before = existing ? onHand(existing.id, row.locationId) : 0;
    const action = actionFor(existing, before, row.quantity, name, supplierSku);
    const delta = row.quantity - before;
    if (delta > 0) unitsAdded += delta;
    else unitsRemoved -= delta;

    if (before >= LARGE_DROP_FLOOR && row.quantity < before * LARGE_DROP_RATIO) {
      warnings.push({
        line: row.line,
        code: "large_drop",
        message: `${row.sku} drops from ${before} to ${row.quantity} at ${row.locationCode}`,
      });
    }
    if (supplierSku !== null && discontinued?.has(supplierSku) && !warnedDiscontinued.has(row.skuKey)) {
      warnedDiscontinued.add(row.skuKey);
      warnings.push({ line: row.line, code: "discontinued", message: `${row.sku} is discontinued by its supplier` });
    }

    counts[action] += 1;
    rows.push({ line: row.line, sku: row.sku, skuKey: row.skuKey, name, quantity: row.quantity, supplierSku, action, locationId: row.locationId });
  }

  return {
    rows,
    summary: {
      rows: rows.length,
      creates: counts.create,
      updates: counts.update,
      unchanged: counts.unchanged,
      unitsAdded,
      unitsRemoved,
      supplierChecked: discontinued !== null,
      warnings: warnings.slice(0, MAX_WARNINGS),
      warningsOmitted: Math.max(0, warnings.length - MAX_WARNINGS),
    },
  };
}
