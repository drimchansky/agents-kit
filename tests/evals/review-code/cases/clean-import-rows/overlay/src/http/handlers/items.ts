import type { Deps } from "../../deps.ts";
import type { Item } from "../../domain/types.ts";
import * as items from "../../repositories/items.ts";
import { PAGE_LIMIT, decodeCursor, intParam, pageOf } from "../params.ts";
import type { Handler } from "../router.ts";
import { requireWarehouse } from "./warehouse.ts";

export function itemBody(item: Item): Record<string, unknown> {
  return { sku: item.sku, name: item.name, quantity: item.quantity, supplierSku: item.supplierSku, updatedAt: item.updatedAt };
}

export function listItems(deps: Pick<Deps, "db">): Handler {
  return async request => {
    const limit = intParam(request.query, "limit", PAGE_LIMIT);
    const afterKey = decodeCursor(request.query.get("cursor"));
    const warehouse = await requireWarehouse(deps, request.params.code);
    const page = pageOf(await items.listPage(deps.db, warehouse.id, afterKey, limit + 1), limit, item => item.skuKey);
    return { status: 200, body: { items: page.shown.map(itemBody), nextCursor: page.nextCursor } };
  };
}
