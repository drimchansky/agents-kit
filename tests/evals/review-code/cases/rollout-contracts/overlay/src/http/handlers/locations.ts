import type { Deps } from "../../deps.ts";
import { AppError } from "../../domain/errors.ts";
import type { BinStock, Location, MovementEntry, PlacedWarehouse } from "../../domain/types.ts";
import { createLocations } from "../../locations/bulk.ts";
import { DEFAULT_LOCATION_KIND, KIND_PROBLEM, codeProblem, isLocationKind } from "../../locations/codes.ts";
import { archiveLocation, createLocation } from "../../locations/service.ts";
import * as itemStock from "../../repositories/item-stock.ts";
import * as locations from "../../repositories/locations.ts";
import * as movements from "../../repositories/movements.ts";
import { flagParam, jsonBody, pageOf, pageParams } from "../params.ts";
import type { Handler } from "../router.ts";
import { requirePlaced } from "./warehouse.ts";

const MOVEMENT_ID = /^\d{1,18}$/;

export function locationBody(location: Location, warehouse: PlacedWarehouse): Record<string, unknown> {
  return {
    code: location.code,
    kind: location.kind,
    default: location.id === warehouse.defaultLocationId,
    archivedAt: location.archivedAt,
    createdAt: location.createdAt,
  };
}

export function binStockBody(stock: BinStock): Record<string, unknown> {
  return { sku: stock.sku, name: stock.name, quantity: stock.quantity };
}

export function movementBody(movement: MovementEntry): Record<string, unknown> {
  return {
    id: movement.id,
    sku: movement.sku,
    delta: movement.delta,
    reason: movement.reason,
    location: movement.location,
    importId: movement.importId,
    occurredAt: movement.occurredAt,
  };
}

async function requireLocation(deps: Pick<Deps, "db">, warehouse: PlacedWarehouse, code: string): Promise<Location> {
  const location = await locations.findByCode(deps.db, warehouse.id, code);
  if (!location) throw new AppError("not_found", `location ${code} does not exist`);
  return location;
}

function movementCursor(after: string | null): string | null {
  if (after !== null && !MOVEMENT_ID.test(after)) throw new AppError("bad_request", "cursor is not one this API returned");
  return after;
}

export function listLocations(deps: Pick<Deps, "db">): Handler {
  return async request => {
    const page = pageParams(request.query);
    const includeArchived = flagParam(request.query, "archived");
    const warehouse = await requirePlaced(deps, request.params.code);
    const rows = await locations.listPage(deps.db, warehouse.id, { afterKey: page.after, includeArchived, limit: page.limit + 1 });
    const { shown, nextCursor } = pageOf(rows, page.limit, location => location.codeKey);
    return { status: 200, body: { locations: shown.map(location => locationBody(location, warehouse)), nextCursor } };
  };
}

export function postLocation(deps: Pick<Deps, "db" | "newId" | "clock">): Handler {
  return async request => {
    const body = jsonBody(request);
    if (typeof body.code !== "string") throw new AppError("bad_request", "code is required");
    const badCode = codeProblem(body.code);
    if (badCode !== null) throw new AppError("bad_request", badCode);
    const kind = body.kind === undefined ? DEFAULT_LOCATION_KIND : body.kind;
    if (!isLocationKind(kind)) throw new AppError("bad_request", KIND_PROBLEM);
    const warehouse = await requirePlaced(deps, request.params.code);
    const location = await createLocation(deps, warehouse, { code: body.code, kind });
    return { status: 201, body: locationBody(location, warehouse) };
  };
}

export function postLocationFile(deps: Pick<Deps, "db" | "newId" | "clock">): Handler {
  return async request => {
    const warehouse = await requirePlaced(deps, request.params.code);
    const result = await createLocations(deps, warehouse, request.body.toString("utf8"));
    return { status: 201, body: { created: result.created, existing: result.existing } };
  };
}

export function postArchive(deps: Pick<Deps, "db" | "clock">): Handler {
  return async request => {
    const warehouse = await requirePlaced(deps, request.params.code);
    const location = await archiveLocation(deps, warehouse, request.params.location);
    return { status: 200, body: locationBody(location, warehouse) };
  };
}

export function listBinStock(deps: Pick<Deps, "db">): Handler {
  return async request => {
    const page = pageParams(request.query);
    const warehouse = await requirePlaced(deps, request.params.code);
    const location = await requireLocation(deps, warehouse, request.params.location);
    const rows = await itemStock.listAtLocation(deps.db, warehouse.id, location.id, page.after, page.limit + 1);
    const { shown, nextCursor } = pageOf(rows, page.limit, stock => stock.skuKey);
    return { status: 200, body: { stock: shown.map(binStockBody), nextCursor } };
  };
}

export function listBinMovements(deps: Pick<Deps, "db">): Handler {
  return async request => {
    const page = pageParams(request.query);
    const beforeId = movementCursor(page.after);
    const warehouse = await requirePlaced(deps, request.params.code);
    const location = await requireLocation(deps, warehouse, request.params.location);
    const rows = await movements.listAtLocation(deps.db, warehouse.id, {
      locationId: location.id,
      withUnplaced: location.id === warehouse.defaultLocationId,
      beforeId,
      limit: page.limit + 1,
    });
    const { shown, nextCursor } = pageOf(rows, page.limit, movement => movement.id);
    return { status: 200, body: { movements: shown.map(movementBody), nextCursor } };
  };
}
