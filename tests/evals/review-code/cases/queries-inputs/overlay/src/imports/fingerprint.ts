import { createHash } from "node:crypto";
import type { ImportRow } from "../domain/types.ts";

export function fingerprintOf(warehouseId: string, baseStockVersion: number, rows: readonly ImportRow[]): string {
  const hash = createHash("sha256");
  hash.update(JSON.stringify([warehouseId, baseStockVersion, rows.length]));
  for (const row of [...rows].sort((left, right) => left.line - right.line)) {
    hash.update(JSON.stringify([row.line, row.sku, row.name, row.quantity, row.supplierSku, row.reorderPoint]));
  }
  return hash.digest("hex");
}
