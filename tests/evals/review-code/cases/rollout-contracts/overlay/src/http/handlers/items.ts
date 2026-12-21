import type { Deps } from "../../deps.ts";
import type { Item } from "../../domain/types.ts";
import * as items from "../../repositories/items.ts";
import { pageOf, pageParams } from "../params.ts";
import type { Handler } from "../router.ts";
import { requireWarehouse } from "./warehouse.ts";

export function itemBody(item: Item): Record<string, unknown> {
  return { sku: item.sku, name: item.name, quantity: item.quantity, supplierSku: item.supplierSku, updatedAt: item.updatedAt };
}

export function listItems(deps: Pick<Deps, "db">): Handler {
  return async request => {
    const page = pageParams(request.query);
    const warehouse = await requireWarehouse(deps, request.params.code);
    const rows = await items.listPage(deps.db, warehouse.id, page.after, page.limit + 1);
    const { shown, nextCursor } = pageOf(rows, page.limit, item => item.skuKey);
    return { status: 200, body: { items: shown.map(itemBody), nextCursor } };
  };
}
