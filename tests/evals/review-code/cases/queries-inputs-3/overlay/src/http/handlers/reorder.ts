import type { Deps } from "../../deps.ts";
import { AppError } from "../../domain/errors.ts";
import type { LowStockAlert } from "../../domain/types.ts";
import { buildReorderReport } from "../../reorder/report.ts";
import * as alerts from "../../repositories/alerts.ts";
import { decodeCursor, encodeCursor, intParam } from "../params.ts";
import type { Handler } from "../router.ts";
import { DEFAULT_PAGE, MAX_PAGE } from "./items.ts";
import { requireWarehouse } from "./warehouse.ts";

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function cursorTime(raw: string | null): string | null {
  const before = decodeCursor(raw);
  if (before !== null && (!INSTANT.test(before) || Number.isNaN(Date.parse(before)))) {
    throw new AppError("bad_request", "cursor is not one this API returned");
  }
  return before;
}

export function alertBody(alert: LowStockAlert): Record<string, unknown> {
  return {
    sku: alert.sku,
    name: alert.name,
    quantity: alert.quantity,
    reorderPoint: alert.reorderPoint,
    importId: alert.importId,
    raisedAt: alert.raisedAt,
  };
}

export function reorderReport(deps: Pick<Deps, "db" | "suppliers" | "clock" | "log">): Handler {
  return async request => {
    const warehouse = await requireWarehouse(deps, request.params.code);
    return { status: 200, body: await buildReorderReport(deps, warehouse) };
  };
}

export function listLowStockAlerts(deps: Pick<Deps, "db">): Handler {
  return async request => {
    const limit = intParam(request.query, "limit", { min: 1, max: MAX_PAGE, fallback: DEFAULT_PAGE });
    const before = cursorTime(request.query.get("cursor"));
    const warehouse = await requireWarehouse(deps, request.params.code);
    const page = await alerts.listOpenPage(deps.db, warehouse.id, before, limit + 1);
    const shown = page.slice(0, limit);
    const nextCursor = page.length > limit ? encodeCursor(shown[shown.length - 1].raisedAt) : null;
    return { status: 200, body: { alerts: shown.map(alertBody), nextCursor } };
  };
}
