import type { Db } from "../db/handle.ts";
import { AppError } from "../domain/errors.ts";
import type { Item, Location, Warehouse } from "../domain/types.ts";
import { normalizeSku } from "../imports/columns.ts";
import { codeKey } from "../locations/codes.ts";
import * as items from "../repositories/items.ts";
import * as warehouses from "../repositories/warehouses.ts";

export async function lockWarehouse(tx: Db, warehouse: Warehouse): Promise<Warehouse> {
  const locked = await warehouses.lockById(tx, warehouse.id);
  if (!locked) throw new AppError("not_found", `warehouse ${warehouse.code} does not exist`);
  return locked;
}

export async function lockItem(tx: Db, warehouse: Warehouse, sku: string): Promise<Item> {
  const skuKey = normalizeSku(sku);
  const item = (await items.lockBySkuKeys(tx, warehouse.id, [skuKey])).get(skuKey);
  if (!item) throw new AppError("not_found", `item ${sku} does not exist in warehouse ${warehouse.code}`);
  return item;
}

export function openLocation(found: ReadonlyMap<string, Location>, code: string): Location {
  const location = found.get(codeKey(code));
  if (!location) throw new AppError("not_found", `location ${code} does not exist`);
  if (location.archivedAt !== null) throw new AppError("location_archived", `location ${location.code} is archived`);
  return location;
}

export function storageUnits(location: Location, quantity: number): number {
  return location.kind === "storage" ? quantity : 0;
}
