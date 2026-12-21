import type { Deps } from "./deps.ts";
import { confirm, createImport, getImport } from "./http/handlers/imports.ts";
import { listItems } from "./http/handlers/items.ts";
import { listLowStockAlerts, reorderReport } from "./http/handlers/reorder.ts";
import { createWebhook } from "./http/handlers/webhooks.ts";
import type { Route } from "./http/router.ts";

export function routes(deps: Deps): Route[] {
  return [
    { method: "GET", path: "/health", open: true, handler: async () => ({ status: 200, body: { status: "ok" } }) },
    { method: "GET", path: "/warehouses/:code/items", handler: listItems(deps) },
    { method: "GET", path: "/warehouses/:code/reorder-report", handler: reorderReport(deps) },
    { method: "GET", path: "/warehouses/:code/low-stock-alerts", handler: listLowStockAlerts(deps) },
    { method: "POST", path: "/warehouses/:code/imports", handler: createImport(deps) },
    { method: "GET", path: "/imports/:id", handler: getImport(deps) },
    { method: "POST", path: "/imports/:id/confirm", handler: confirm(deps) },
    { method: "POST", path: "/warehouses/:code/webhooks", handler: createWebhook(deps) },
  ];
}
