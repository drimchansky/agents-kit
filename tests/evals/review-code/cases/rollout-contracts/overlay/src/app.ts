import type { Deps } from "./deps.ts";
import { confirm, createImport, getImport } from "./http/handlers/imports.ts";
import { listItems } from "./http/handlers/items.ts";
import { listBinMovements, listBinStock, listLocations, postArchive, postLocation, postLocationFile } from "./http/handlers/locations.ts";
import { getItemStock, postAdjustment, postMove } from "./http/handlers/stock.ts";
import { createWebhook } from "./http/handlers/webhooks.ts";
import type { Route } from "./http/router.ts";

export function routes(deps: Deps): Route[] {
  return [
    { method: "GET", path: "/health", open: true, handler: async () => ({ status: 200, body: { status: "ok" } }) },
    { method: "GET", path: "/warehouses/:code/items", handler: listItems(deps) },
    { method: "GET", path: "/warehouses/:code/items/:sku/stock", handler: getItemStock(deps) },
    { method: "GET", path: "/warehouses/:code/locations", handler: listLocations(deps) },
    { method: "POST", path: "/warehouses/:code/locations", handler: postLocation(deps) },
    { method: "POST", path: "/warehouses/:code/locations/bulk", handler: postLocationFile(deps) },
    { method: "POST", path: "/warehouses/:code/locations/:location/archive", handler: postArchive(deps) },
    { method: "GET", path: "/warehouses/:code/locations/:location/stock", handler: listBinStock(deps) },
    { method: "GET", path: "/warehouses/:code/locations/:location/movements", handler: listBinMovements(deps) },
    { method: "POST", path: "/warehouses/:code/moves", handler: postMove(deps) },
    { method: "POST", path: "/warehouses/:code/adjustments", handler: postAdjustment(deps) },
    { method: "POST", path: "/warehouses/:code/imports", handler: createImport(deps) },
    { method: "GET", path: "/imports/:id", handler: getImport(deps) },
    { method: "POST", path: "/imports/:id/confirm", handler: confirm(deps) },
    { method: "POST", path: "/warehouses/:code/webhooks", handler: createWebhook(deps) },
  ];
}
