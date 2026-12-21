import type { Db } from "../db/handle.ts";
import { AppError } from "../domain/errors.ts";
import type { Bin, Warehouse } from "../domain/types.ts";
import { normalizeSku } from "../imports/columns.ts";
import * as itemStock from "../repositories/item-stock.ts";

export interface ItemStock {
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
  readonly quarantined: number;
  readonly bins: readonly Bin[];
}

export function totals(bins: readonly Bin[]): { quantity: number; quarantined: number } {
  let quantity = 0;
  let quarantined = 0;
  for (const bin of bins) {
    if (bin.kind === "storage") quantity += bin.quantity;
    else quarantined += bin.quantity;
  }
  return { quantity, quarantined };
}

export async function itemStockOf(db: Db, warehouse: Warehouse, sku: string): Promise<ItemStock> {
  const found = await itemStock.findItemBins(db, warehouse.id, normalizeSku(sku));
  if (!found) throw new AppError("not_found", `item ${sku} does not exist in warehouse ${warehouse.code}`);
  return { sku: found.sku, name: found.name, ...totals(found.bins), bins: found.bins };
}
