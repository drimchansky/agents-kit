import type { Deps } from "../../deps.ts";
import { AppError } from "../../domain/errors.ts";
import { MAX_QUANTITY } from "../../imports/columns.ts";
import { codeProblem } from "../../locations/codes.ts";
import { ADJUSTMENT_REASONS, adjustStock, isAdjustmentReason } from "../../stock/adjustments.ts";
import { moveStock } from "../../stock/moves.ts";
import { itemStockOf } from "../../stock/view.ts";
import { jsonBody } from "../params.ts";
import type { Handler } from "../router.ts";
import { requirePlaced } from "./warehouse.ts";

function skuField(body: Record<string, unknown>): string {
  const sku = body.sku;
  if (typeof sku !== "string" || sku.trim() === "") throw new AppError("bad_request", "sku is required");
  return sku.trim();
}

function codeField(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  if (typeof value !== "string") throw new AppError("bad_request", `${name} is required`);
  const problem = codeProblem(value, name);
  if (problem !== null) throw new AppError("bad_request", problem);
  return value.trim();
}

function wholeField(body: Record<string, unknown>, name: string, min: number, max: number): number {
  const value = body[name];
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new AppError("bad_request", `${name} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

export function getItemStock(deps: Pick<Deps, "db">): Handler {
  return async request => {
    const warehouse = await requirePlaced(deps, request.params.code);
    const stock = await itemStockOf(deps.db, warehouse, request.params.sku);
    return { status: 200, body: { sku: stock.sku, name: stock.name, quantity: stock.quantity, quarantined: stock.quarantined, bins: stock.bins } };
  };
}

export function postMove(deps: Deps): Handler {
  return async request => {
    const body = jsonBody(request);
    const move = {
      sku: skuField(body),
      from: codeField(body, "from"),
      to: codeField(body, "to"),
      quantity: wholeField(body, "quantity", 1, MAX_QUANTITY),
    };
    const warehouse = await requirePlaced(deps, request.params.code);
    return { status: 201, body: await moveStock(deps, warehouse, move) };
  };
}

export function postAdjustment(deps: Deps): Handler {
  return async request => {
    const body = jsonBody(request);
    const sku = skuField(body);
    const location = codeField(body, "location");
    const delta = wholeField(body, "delta", -MAX_QUANTITY, MAX_QUANTITY);
    if (delta === 0) throw new AppError("bad_request", "delta must not be 0");
    if (!isAdjustmentReason(body.reason)) throw new AppError("bad_request", `reason must be one of: ${ADJUSTMENT_REASONS.join(", ")}`);
    const warehouse = await requirePlaced(deps, request.params.code);
    return { status: 201, body: await adjustStock(deps, warehouse, { sku, location, delta, reason: body.reason }) };
  };
}
