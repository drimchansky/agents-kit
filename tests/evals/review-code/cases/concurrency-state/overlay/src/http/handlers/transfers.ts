import type { Deps } from "../../deps.ts";
import { AppError } from "../../domain/errors.ts";
import type { Transfer, TransferLine } from "../../domain/types.ts";
import * as transferLines from "../../repositories/transfer-lines.ts";
import type { Direction, PageKey } from "../../repositories/transfers.ts";
import * as transfers from "../../repositories/transfers.ts";
import * as warehouses from "../../repositories/warehouses.ts";
import { readReceipt, readTransferRequest } from "../../transfers/request.ts";
import { cancelTransfer, requestReceive, requestTransfer } from "../../transfers/service.ts";
import { decodeCursor, encodeCursor, idParam, intParam, isUuid, jsonBody } from "../params.ts";
import type { Handler, HttpResponse } from "../router.ts";
import { requireWarehouse } from "./warehouse.ts";

export const MAX_PAGE = 100;
export const DEFAULT_PAGE = 25;
export const MAX_LINE_PAGE = 500;
export const DEFAULT_LINE_PAGE = 200;

const FOREIGN_CURSOR = "cursor is not one this API returned";

export function transferBody(transfer: Transfer, codes: ReadonlyMap<string, string>): Record<string, unknown> {
  return {
    id: transfer.id,
    status: transfer.status,
    source: codes.get(transfer.sourceId),
    destination: codes.get(transfer.destinationId),
    reference: transfer.reference,
    lineCount: transfer.lineCount,
    units: transfer.units,
    receivedUnits: transfer.receivedUnits,
    createdBy: transfer.createdBy,
    createdAt: transfer.createdAt,
    dispatchedAt: transfer.dispatchedAt,
    dueAt: transfer.dueAt,
    closedAt: transfer.closedAt,
    error: transfer.error,
  };
}

export function lineBody(line: TransferLine): Record<string, unknown> {
  return { line: line.line, sku: line.sku, name: line.name, quantity: line.quantity, receivedQuantity: line.receivedQuantity };
}

async function answer(deps: Pick<Deps, "db">, status: number, transfer: Transfer): Promise<HttpResponse> {
  const codes = await warehouses.codesById(deps.db, [transfer.sourceId, transfer.destinationId]);
  return { status, body: transferBody(transfer, codes) };
}

function directionParam(query: URLSearchParams): Direction {
  const raw = query.get("direction") ?? "outgoing";
  if (raw !== "outgoing" && raw !== "incoming") throw new AppError("bad_request", "direction must be outgoing or incoming");
  return raw;
}

function pageKey(cursor: string | null): PageKey | null {
  const key = decodeCursor(cursor);
  if (key === null) return null;
  const [createdAt, id, ...rest] = key.split("|");
  const instant = new Date(createdAt);
  if (rest.length > 0 || id === undefined || !isUuid(id) || Number.isNaN(instant.getTime()) || instant.toISOString() !== createdAt) {
    throw new AppError("bad_request", FOREIGN_CURSOR);
  }
  return { createdAt, id };
}

function lineKey(cursor: string | null): number {
  const key = decodeCursor(cursor);
  if (key === null) return 0;
  if (!/^[1-9]\d{0,5}$/.test(key)) throw new AppError("bad_request", FOREIGN_CURSOR);
  return Number(key);
}

export function createTransfer(deps: Deps): Handler {
  return async request => {
    const wanted = readTransferRequest(jsonBody(request));
    const source = await requireWarehouse(deps, request.params.code);
    const transfer = await requestTransfer(deps, source, wanted, request.headers["x-actor"]?.trim() || "api");
    return answer(deps, 202, transfer);
  };
}

export function listTransfers(deps: Pick<Deps, "db">): Handler {
  return async request => {
    const limit = intParam(request.query, "limit", { min: 1, max: MAX_PAGE, fallback: DEFAULT_PAGE });
    const direction = directionParam(request.query);
    const before = pageKey(request.query.get("cursor"));
    const warehouse = await requireWarehouse(deps, request.params.code);
    const page = await transfers.listPage(deps.db, warehouse.id, direction, before, limit + 1);
    const shown = page.slice(0, limit);
    const last = shown[shown.length - 1];
    const nextCursor = page.length > limit ? encodeCursor(`${last.createdAt}|${last.id}`) : null;
    const codes = await warehouses.codesById(
      deps.db,
      shown.flatMap(transfer => [transfer.sourceId, transfer.destinationId]),
    );
    return { status: 200, body: { transfers: shown.map(transfer => transferBody(transfer, codes)), nextCursor } };
  };
}

export function getTransfer(deps: Pick<Deps, "db">): Handler {
  return async request => {
    const id = idParam(request.params.id, "transfer");
    const transfer = await transfers.findById(deps.db, id);
    if (!transfer) throw new AppError("not_found", `transfer ${id} does not exist`);
    return answer(deps, 200, transfer);
  };
}

export function listLines(deps: Pick<Deps, "db">): Handler {
  return async request => {
    const id = idParam(request.params.id, "transfer");
    const limit = intParam(request.query, "limit", { min: 1, max: MAX_LINE_PAGE, fallback: DEFAULT_LINE_PAGE });
    const afterLine = lineKey(request.query.get("cursor"));
    if (!(await transfers.findById(deps.db, id))) throw new AppError("not_found", `transfer ${id} does not exist`);
    const page = await transferLines.listPage(deps.db, id, afterLine, limit + 1);
    const shown = page.slice(0, limit);
    const nextCursor = page.length > limit ? encodeCursor(String(shown[shown.length - 1].line)) : null;
    return { status: 200, body: { lines: shown.map(lineBody), nextCursor } };
  };
}

export function receive(deps: Deps): Handler {
  return async request => {
    const id = idParam(request.params.id, "transfer");
    const receipt = readReceipt(request.body.length === 0 ? {} : jsonBody(request));
    return answer(deps, 202, await requestReceive(deps, id, receipt));
  };
}

export function cancel(deps: Deps): Handler {
  return async request => {
    const id = idParam(request.params.id, "transfer");
    return answer(deps, 200, await cancelTransfer(deps, id));
  };
}
