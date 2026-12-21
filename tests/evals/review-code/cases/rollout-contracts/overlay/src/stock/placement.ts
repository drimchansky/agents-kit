import type { Db } from "../db/handle.ts";
import type { Deps } from "../deps.ts";
import { AppError } from "../domain/errors.ts";
import type { Location, Warehouse } from "../domain/types.ts";
import { DEFAULT_LOCATION_CODE, DEFAULT_LOCATION_KIND, codeKey } from "../locations/codes.ts";
import * as itemStock from "../repositories/item-stock.ts";
import * as jobs from "../repositories/jobs.ts";
import * as locations from "../repositories/locations.ts";
import * as warehouses from "../repositories/warehouses.ts";

export const PLACE_STOCK_JOB = "place_stock";

export interface PlacementQueue {
  readonly queued: number;
  readonly unplaced: number;
}

export async function ensurePlaced(tx: Db, warehouse: Warehouse, deps: Pick<Deps, "newId" | "clock">): Promise<string> {
  if (warehouse.defaultLocationId !== null) return warehouse.defaultLocationId;
  const now = deps.clock();
  const location: Location = {
    id: deps.newId(),
    warehouseId: warehouse.id,
    code: DEFAULT_LOCATION_CODE,
    codeKey: codeKey(DEFAULT_LOCATION_CODE),
    kind: DEFAULT_LOCATION_KIND,
    archivedAt: null,
    createdAt: now.toISOString(),
  };
  if (!(await locations.insert(tx, location))) {
    throw new Error(`warehouse ${warehouse.code} already has a location ${DEFAULT_LOCATION_CODE} but no default location`);
  }
  await itemStock.placeAll(tx, warehouse.id, location.id, now);
  await warehouses.setDefaultLocation(tx, warehouse.id, location.id);
  return location.id;
}

export async function placeStock(deps: Deps, warehouseId: string): Promise<string> {
  return deps.db.transaction(async tx => {
    const warehouse = await warehouses.lockById(tx, warehouseId);
    if (!warehouse) throw new AppError("not_found", `warehouse ${warehouseId} does not exist`);
    return ensurePlaced(tx, warehouse, deps);
  });
}

export async function queuePlacements(deps: Pick<Deps, "db" | "newId" | "clock">): Promise<PlacementQueue> {
  const unplaced = await warehouses.listUnplacedIds(deps.db);
  const pending = await jobs.pendingPayloadValues(deps.db, PLACE_STOCK_JOB, "warehouseId");
  const now = deps.clock();
  const queued = await jobs.enqueueMany(
    deps.db,
    unplaced
      .filter(warehouseId => !pending.has(warehouseId))
      .map(warehouseId => ({ id: deps.newId(), kind: PLACE_STOCK_JOB, payload: { warehouseId }, runAt: now })),
  );
  return { queued, unplaced: unplaced.length };
}
