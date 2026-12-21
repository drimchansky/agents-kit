import type { Deps } from "../../deps.ts";
import { AppError } from "../../domain/errors.ts";
import type { PlacedWarehouse, Warehouse } from "../../domain/types.ts";
import * as warehouses from "../../repositories/warehouses.ts";

export async function requireWarehouse(deps: Pick<Deps, "db">, code: string): Promise<Warehouse> {
  const warehouse = await warehouses.findByCode(deps.db, code);
  if (!warehouse) throw new AppError("not_found", `warehouse ${code} does not exist`);
  return warehouse;
}

export async function requirePlaced(deps: Pick<Deps, "db">, code: string): Promise<PlacedWarehouse> {
  const warehouse = await requireWarehouse(deps, code);
  const { defaultLocationId } = warehouse;
  if (defaultLocationId === null) {
    throw new AppError("stock_not_placed", `stock in warehouse ${warehouse.code} is not placed in locations yet`);
  }
  return { ...warehouse, defaultLocationId };
}
