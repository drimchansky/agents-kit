import type { Deps } from "../../deps.ts";
import type { Item } from "../../domain/types.ts";
import * as items from "../../repositories/items.ts";
import { decodeCursor, encodeCursor, intParam } from "../params.ts";
import type { Handler } from "../router.ts";
import { requireWarehouse } from "./warehouse.ts";

export const MAX_PAGE = 200;
export const DEFAULT_PAGE = 50;

export function itemBody(item: Item): Record<string, unknown> {
  return {
    sku: item.sku,
    name: item.name,
    quantity: item.quantity,
    reorderPoint: item.reorderPoint,
    supplierSku: item.supplierSku,
    updatedAt: item.updatedAt,
  };
}

export function listItems(deps: Pick<Deps, "db">): Handler {
  return async request => {
    const limit = intParam(request.query, "limit", { min: 1, max: MAX_PAGE, fallback: DEFAULT_PAGE });
    const afterKey = decodeCursor(request.query.get("cursor"));
    const warehouse = await requireWarehouse(deps, request.params.code);
    const page = await items.listPage(deps.db, warehouse.id, afterKey, limit + 1);
    const shown = page.slice(0, limit);
    const nextCursor = page.length > limit ? encodeCursor(shown[shown.length - 1].skuKey) : null;
    return { status: 200, body: { items: shown.map(itemBody), nextCursor } };
  };
}
