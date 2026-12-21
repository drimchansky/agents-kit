import type { ImportRow, ImportSummary, ImportWarning, Item, RowAction } from "../domain/types.ts";
import type { ParsedRow } from "./columns.ts";

export const MAX_WARNINGS = 200;

const LARGE_DROP_FLOOR = 20;
const LARGE_DROP_RATIO = 0.5;

export interface Analysis {
  readonly rows: ImportRow[];
  readonly summary: ImportSummary;
}

type Stored = Pick<Item, "quantity" | "name" | "supplierSku" | "reorderPoint">;

function actionFor(existing: Item | undefined, next: Stored): RowAction {
  if (!existing) return "create";
  const same =
    existing.quantity === next.quantity &&
    existing.name === next.name &&
    existing.supplierSku === next.supplierSku &&
    existing.reorderPoint === next.reorderPoint;
  return same ? "unchanged" : "update";
}

export function analyze(
  parsed: readonly ParsedRow[],
  current: ReadonlyMap<string, Item>,
  discontinued: ReadonlySet<string> | null,
): Analysis {
  const rows: ImportRow[] = [];
  const warnings: ImportWarning[] = [];
  const counts: Record<RowAction, number> = { create: 0, update: 0, unchanged: 0 };
  let unitsAdded = 0;
  let unitsRemoved = 0;

  for (const row of parsed) {
    const existing = current.get(row.skuKey);
    const name = row.name ?? existing?.name ?? row.sku;
    const supplierSku = row.supplierSku ?? existing?.supplierSku ?? null;
    const reorderPoint = row.reorderPoint ?? existing?.reorderPoint ?? null;
    const action = actionFor(existing, { quantity: row.quantity, name, supplierSku, reorderPoint });
    const delta = row.quantity - (existing?.quantity ?? 0);
    if (delta > 0) unitsAdded += delta;
    else unitsRemoved -= delta;

    if (existing && existing.quantity >= LARGE_DROP_FLOOR && row.quantity < existing.quantity * LARGE_DROP_RATIO) {
      warnings.push({
        line: row.line,
        code: "large_drop",
        message: `${row.sku} drops from ${existing.quantity} to ${row.quantity}`,
      });
    }
    if (supplierSku !== null && discontinued?.has(supplierSku)) {
      warnings.push({ line: row.line, code: "discontinued", message: `${row.sku} is discontinued by its supplier` });
    }

    counts[action] += 1;
    rows.push({ line: row.line, sku: row.sku, skuKey: row.skuKey, name, quantity: row.quantity, reorderPoint, supplierSku, action });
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
