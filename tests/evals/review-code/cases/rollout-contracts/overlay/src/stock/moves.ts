import type { Deps } from "../deps.ts";
import { AppError } from "../domain/errors.ts";
import type { Warehouse } from "../domain/types.ts";
import { MAX_QUANTITY } from "../imports/columns.ts";
import { codeKey } from "../locations/codes.ts";
import * as itemStock from "../repositories/item-stock.ts";
import { stockKey } from "../repositories/item-stock.ts";
import * as items from "../repositories/items.ts";
import * as locations from "../repositories/locations.ts";
import * as movements from "../repositories/movements.ts";
import * as warehouses from "../repositories/warehouses.ts";
import { emit } from "../webhooks/events.ts";
import { lockItem, lockWarehouse, openLocation, storageUnits } from "./targets.ts";

export interface MoveRequest {
  readonly sku: string;
  readonly from: string;
  readonly to: string;
  readonly quantity: number;
}

export interface MoveResult {
  readonly sku: string;
  readonly from: string;
  readonly to: string;
  readonly quantity: number;
  readonly movedAt: string;
}

export async function moveStock(deps: Deps, warehouse: Warehouse, request: MoveRequest): Promise<MoveResult> {
  if (codeKey(request.from) === codeKey(request.to)) throw new AppError("bad_request", "from and to must name different locations");
  return deps.db.transaction(async tx => {
    const locked = await lockWarehouse(tx, warehouse);
    const found = await locations.findByCodeKeys(tx, locked.id, [codeKey(request.from), codeKey(request.to)]);
    const source = openLocation(found, request.from);
    const target = openLocation(found, request.to);
    const item = await lockItem(tx, locked, request.sku);

    const held = await itemStock.findQuantities(tx, [
      { itemId: item.id, locationId: source.id },
      { itemId: item.id, locationId: target.id },
    ]);
    const available = held.get(stockKey(item.id, source.id)) ?? 0;
    const atTarget = held.get(stockKey(item.id, target.id)) ?? 0;
    if (available < request.quantity) {
      throw new AppError("insufficient_stock", `location ${source.code} holds ${available} of ${item.sku}`, { available });
    }
    if (atTarget + request.quantity > MAX_QUANTITY) {
      throw new AppError("bad_request", `location ${target.code} would hold more than ${MAX_QUANTITY} of ${item.sku}`);
    }

    const now = deps.clock();
    await itemStock.upsertMany(
      tx,
      [
        { itemId: item.id, locationId: source.id, quantity: available - request.quantity },
        { itemId: item.id, locationId: target.id, quantity: atTarget + request.quantity },
      ],
      now,
    );
    await movements.insertMany(tx, [
      { itemId: item.id, locationId: source.id, delta: -request.quantity, reason: "move", importId: null, occurredAt: now },
      { itemId: item.id, locationId: target.id, delta: request.quantity, reason: "move", importId: null, occurredAt: now },
    ]);
    const storageDelta = storageUnits(target, request.quantity) - storageUnits(source, request.quantity);
    if (storageDelta !== 0) await items.addQuantities(tx, [{ id: item.id, delta: storageDelta }], now);
    await warehouses.bumpStockVersion(tx, locked.id);
    await emit(tx, deps, locked.id, "stock.moved", {
      warehouse: locked.code,
      sku: item.sku,
      from: source.code,
      to: target.code,
      quantity: request.quantity,
    });
    return { sku: item.sku, from: source.code, to: target.code, quantity: request.quantity, movedAt: now.toISOString() };
  });
}
