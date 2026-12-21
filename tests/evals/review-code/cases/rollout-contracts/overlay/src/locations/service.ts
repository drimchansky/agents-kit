import type { Deps } from "../deps.ts";
import { AppError } from "../domain/errors.ts";
import type { Location, LocationKind, Warehouse } from "../domain/types.ts";
import * as itemStock from "../repositories/item-stock.ts";
import * as locations from "../repositories/locations.ts";
import { lockWarehouse } from "../stock/targets.ts";
import { codeKey } from "./codes.ts";

export interface NewLocation {
  readonly code: string;
  readonly kind: LocationKind;
}

export function newLocation(deps: Pick<Deps, "newId" | "clock">, warehouse: Warehouse, request: NewLocation): Location {
  const code = request.code.trim();
  return {
    id: deps.newId(),
    warehouseId: warehouse.id,
    code,
    codeKey: codeKey(code),
    kind: request.kind,
    archivedAt: null,
    createdAt: deps.clock().toISOString(),
  };
}

export async function createLocation(deps: Pick<Deps, "db" | "newId" | "clock">, warehouse: Warehouse, request: NewLocation): Promise<Location> {
  const location = newLocation(deps, warehouse, request);
  if (!(await locations.insert(deps.db, location))) {
    throw new AppError("conflict", `location ${location.code} already exists in warehouse ${warehouse.code}`);
  }
  return location;
}

export async function archiveLocation(deps: Pick<Deps, "db" | "clock">, warehouse: Warehouse, code: string): Promise<Location> {
  return deps.db.transaction(async tx => {
    const locked = await lockWarehouse(tx, warehouse);
    const location = await locations.findByCode(tx, locked.id, code);
    if (!location) throw new AppError("not_found", `location ${code} does not exist`);
    if (location.id === locked.defaultLocationId) {
      throw new AppError("conflict", `location ${location.code} is the default location and cannot be archived`);
    }
    if (location.archivedAt !== null) return location;
    const skus = await itemStock.countStocked(tx, location.id);
    if (skus > 0) {
      throw new AppError("location_in_use", `location ${location.code} still holds stock of ${skus} items`, { skus });
    }
    return locations.archive(tx, location.id, deps.clock());
  });
}
