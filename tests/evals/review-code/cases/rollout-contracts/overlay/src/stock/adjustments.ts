import type { Deps } from "../deps.ts";
import { AppError } from "../domain/errors.ts";
import type { AdjustmentReason, Warehouse } from "../domain/types.ts";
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

export const ADJUSTMENT_REASONS: readonly AdjustmentReason[] = ["damaged", "found", "correction"];

export interface AdjustmentRequest {
  readonly sku: string;
  readonly location: string;
  readonly delta: number;
  readonly reason: AdjustmentReason;
}

export interface AdjustmentResult {
  readonly sku: string;
  readonly location: string;
  readonly delta: number;
  readonly reason: AdjustmentReason;
  readonly quantity: number;
  readonly adjustedAt: string;
}

export function isAdjustmentReason(value: unknown): value is AdjustmentReason {
  return typeof value === "string" && (ADJUSTMENT_REASONS as readonly string[]).includes(value);
}

export async function adjustStock(deps: Deps, warehouse: Warehouse, request: AdjustmentRequest): Promise<AdjustmentResult> {
  return deps.db.transaction(async tx => {
    const locked = await lockWarehouse(tx, warehouse);
    const found = await locations.findByCodeKeys(tx, locked.id, [codeKey(request.location)]);
    const location = openLocation(found, request.location);
    const item = await lockItem(tx, locked, request.sku);

    const held = await itemStock.findQuantities(tx, [{ itemId: item.id, locationId: location.id }]);
    const available = held.get(stockKey(item.id, location.id)) ?? 0;
    const quantity = available + request.delta;
    if (quantity < 0) {
      throw new AppError("insufficient_stock", `location ${location.code} holds ${available} of ${item.sku}`, { available });
    }
    if (quantity > MAX_QUANTITY) {
      throw new AppError("bad_request", `location ${location.code} would hold more than ${MAX_QUANTITY} of ${item.sku}`);
    }

    const now = deps.clock();
    await itemStock.upsertMany(tx, [{ itemId: item.id, locationId: location.id, quantity }], now);
    await movements.insertMany(tx, [
      { itemId: item.id, locationId: location.id, delta: request.delta, reason: request.reason, importId: null, occurredAt: now },
    ]);
    const storageDelta = storageUnits(location, request.delta);
    if (storageDelta !== 0) await items.addQuantities(tx, [{ id: item.id, delta: storageDelta }], now);
    await warehouses.bumpStockVersion(tx, locked.id);
    await emit(tx, deps, locked.id, "stock.adjusted", {
      warehouse: locked.code,
      sku: item.sku,
      location: location.code,
      delta: request.delta,
      reason: request.reason,
    });
    return { sku: item.sku, location: location.code, delta: request.delta, reason: request.reason, quantity, adjustedAt: now.toISOString() };
  });
}
