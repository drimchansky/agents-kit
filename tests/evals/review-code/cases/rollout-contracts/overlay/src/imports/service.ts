import type { RowProblem } from "../csv/columns.ts";
import { refuseProblems } from "../csv/columns.ts";
import { parseCsv } from "../csv/parse.ts";
import type { Db } from "../db/handle.ts";
import type { Deps } from "../deps.ts";
import { AppError } from "../domain/errors.ts";
import type { ImportRecord, Item, PlacedWarehouse, Warehouse } from "../domain/types.ts";
import { DEFAULT_LOCATION_CODE } from "../locations/codes.ts";
import type { StoredImportRow } from "../repositories/import-rows.ts";
import * as importRows from "../repositories/import-rows.ts";
import * as imports from "../repositories/imports.ts";
import type { StockPair, StockWrite } from "../repositories/item-stock.ts";
import * as itemStock from "../repositories/item-stock.ts";
import { stockKey } from "../repositories/item-stock.ts";
import type { ItemDetails } from "../repositories/items.ts";
import * as items from "../repositories/items.ts";
import * as jobs from "../repositories/jobs.ts";
import * as locations from "../repositories/locations.ts";
import type { Movement } from "../repositories/movements.ts";
import * as movements from "../repositories/movements.ts";
import * as warehouses from "../repositories/warehouses.ts";
import { ensurePlaced } from "../stock/placement.ts";
import { emit } from "../webhooks/events.ts";
import type { PlacedRow } from "./analyze.ts";
import { analyze } from "./analyze.ts";
import type { ParsedRow } from "./columns.ts";
import { readRows } from "./columns.ts";
import { fingerprintOf } from "./fingerprint.ts";

export const PREVIEW_TTL_HOURS = 24;
export const APPLY_PAGE_ROWS = 2000;
export const MAX_SUPPLIER_CHECKS = 2000;

export interface Upload {
  readonly filename: string;
  readonly text: string;
  readonly createdBy: string;
}

async function discontinuedSkus(
  deps: Pick<Deps, "suppliers" | "log">,
  rows: readonly ParsedRow[],
  current: ReadonlyMap<string, Item>,
): Promise<Set<string> | null> {
  if (!deps.suppliers) return null;
  const linked = rows.map(row => row.supplierSku ?? current.get(row.skuKey)?.supplierSku ?? null);
  const skus = [...new Set(linked.filter((sku): sku is string => sku !== null))];
  if (skus.length > MAX_SUPPLIER_CHECKS) return null;
  try {
    const found = await deps.suppliers.lookup(skus);
    return new Set([...found.values()].filter(item => item.discontinued).map(item => item.sku));
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== "supplier_unavailable") throw error;
    deps.log("import.supplier_check_skipped", { reason: error.message });
    return null;
  }
}

async function placeRows(db: Db, warehouse: PlacedWarehouse, parsed: readonly ParsedRow[]): Promise<PlacedRow[]> {
  const named = parsed.flatMap(row => (row.location === null ? [] : [row.locationKey]));
  const found = await locations.findByCodeKeys(db, warehouse.id, named);
  const problems: RowProblem[] = [];
  const placed: PlacedRow[] = [];
  for (const row of parsed) {
    if (row.location === null) {
      placed.push({ ...row, locationId: warehouse.defaultLocationId, locationCode: DEFAULT_LOCATION_CODE });
      continue;
    }
    const location = found.get(row.locationKey);
    if (!location) problems.push({ line: row.line, message: `location ${row.location} does not exist` });
    else if (location.archivedAt !== null) problems.push({ line: row.line, message: `location ${location.code} is archived` });
    else placed.push({ ...row, locationId: location.id, locationCode: location.code });
  }
  refuseProblems(problems);
  return placed;
}

export async function previewImport(deps: Deps, warehouse: PlacedWarehouse, upload: Upload): Promise<ImportRecord> {
  const parsed = readRows(parseCsv(upload.text));
  const placed = await placeRows(deps.db, warehouse, parsed);
  const current = await items.findBySkuKeys(deps.db, warehouse.id, [...new Set(parsed.map(row => row.skuKey))]);
  const pairs = placed.flatMap(row => {
    const item = current.get(row.skuKey);
    return item ? [{ itemId: item.id, locationId: row.locationId }] : [];
  });
  const held = await itemStock.findQuantities(deps.db, pairs);
  const onHand = (itemId: string, locationId: string): number => held.get(stockKey(itemId, locationId)) ?? 0;
  const { rows, summary } = analyze(placed, current, onHand, await discontinuedSkus(deps, parsed, current));
  const record: ImportRecord = {
    id: deps.newId(),
    warehouseId: warehouse.id,
    status: "previewed",
    filename: upload.filename,
    rowCount: rows.length,
    fingerprint: fingerprintOf(warehouse.id, warehouse.stockVersion, rows),
    baseStockVersion: warehouse.stockVersion,
    summary,
    createdBy: upload.createdBy,
    createdAt: deps.clock().toISOString(),
    confirmedAt: null,
    appliedAt: null,
    error: null,
  };
  await deps.db.transaction(async tx => {
    await imports.insert(tx, record);
    await importRows.insertAll(tx, record.id, rows);
  });
  return record;
}

export async function confirmImport(deps: Deps, importId: string, fingerprint: string): Promise<ImportRecord> {
  return deps.db.transaction(async tx => {
    const record = await imports.lockById(tx, importId);
    if (!record) throw new AppError("not_found", `import ${importId} does not exist`);
    if (record.status !== "previewed") {
      throw new AppError("import_not_confirmable", `import ${importId} is already ${record.status}`, { status: record.status });
    }
    if (record.fingerprint !== fingerprint) {
      throw new AppError("fingerprint_mismatch", "the fingerprint does not match the preview");
    }
    const now = deps.clock();
    const ageHours = (now.getTime() - new Date(record.createdAt).getTime()) / 3_600_000;
    if (ageHours > PREVIEW_TTL_HOURS) {
      throw new AppError("import_not_confirmable", `the preview is older than ${PREVIEW_TTL_HOURS} hours; upload the count again`);
    }
    const warehouse = await warehouses.findById(tx, record.warehouseId);
    if (!warehouse) throw new AppError("not_found", `warehouse ${record.warehouseId} does not exist`);
    if (warehouse.stockVersion !== record.baseStockVersion) {
      throw new AppError("import_not_confirmable", "stock changed after the preview; upload the count again");
    }
    const confirmed = await imports.markConfirmed(tx, importId, now);
    await jobs.enqueue(tx, { id: deps.newId(), kind: "apply_import", payload: { importId }, runAt: now });
    return confirmed;
  });
}

async function refuseImport(tx: Db, deps: Deps, warehouse: Warehouse, importId: string, reason: string): Promise<ImportRecord> {
  const failed = await imports.markFailed(tx, importId, reason);
  await emit(tx, deps, warehouse.id, "import.failed", { importId, warehouse: warehouse.code, reason: failed.error });
  return failed;
}

interface RowTarget {
  readonly row: StoredImportRow;
  readonly itemId: string;
  readonly locationId: string;
  readonly storage: boolean;
}

async function applyPage(
  tx: Db,
  deps: Deps,
  warehouse: Warehouse,
  defaultLocationId: string,
  importId: string,
  rows: readonly StoredImportRow[],
  now: Date,
): Promise<void> {
  const current = await items.lockBySkuKeys(tx, warehouse.id, [...new Set(rows.map(row => row.skuKey))]);
  const itemIds = new Map<string, string>();
  const details: ItemDetails[] = [];
  for (const row of rows) {
    if (itemIds.has(row.skuKey)) continue;
    const existing = current.get(row.skuKey);
    const id = existing?.id ?? deps.newId();
    itemIds.set(row.skuKey, id);
    if (!existing || existing.name !== row.name || existing.supplierSku !== row.supplierSku) {
      details.push({ id, warehouseId: warehouse.id, sku: row.sku, skuKey: row.skuKey, name: row.name, supplierSku: row.supplierSku });
    }
  }
  await items.upsertDetails(tx, details, now);

  const targets: RowTarget[] = [];
  for (const row of rows) {
    const itemId = itemIds.get(row.skuKey);
    if (itemId === undefined) throw new Error(`no item id for sku ${row.sku}`);
    const locationId = row.locationId ?? defaultLocationId;
    targets.push({ row, itemId, locationId, storage: (row.locationKind ?? "storage") === "storage" });
  }
  const pairs: StockPair[] = targets.map(target => ({ itemId: target.itemId, locationId: target.locationId }));
  const held = await itemStock.findQuantities(tx, pairs);

  const writes: StockWrite[] = [];
  const moves: Movement[] = [];
  const storageDeltas = new Map<string, number>();
  for (const target of targets) {
    const delta = target.row.quantity - (held.get(stockKey(target.itemId, target.locationId)) ?? 0);
    if (delta === 0) continue;
    writes.push({ itemId: target.itemId, locationId: target.locationId, quantity: target.row.quantity });
    moves.push({ itemId: target.itemId, locationId: target.locationId, delta, reason: "import", importId, occurredAt: now });
    if (target.storage) storageDeltas.set(target.itemId, (storageDeltas.get(target.itemId) ?? 0) + delta);
  }
  await itemStock.upsertMany(tx, writes, now);
  await movements.insertMany(tx, moves);
  await items.addQuantities(
    tx,
    [...storageDeltas].filter(([, delta]) => delta !== 0).map(([id, delta]) => ({ id, delta })),
    now,
  );
}

export async function applyImport(deps: Deps, importId: string): Promise<ImportRecord> {
  return deps.db.transaction(async tx => {
    const record = await imports.lockById(tx, importId);
    if (!record) throw new AppError("not_found", `import ${importId} does not exist`);
    if (record.status === "applied" || record.status === "failed") return record;
    if (record.status !== "confirmed") throw new AppError("conflict", `import ${importId} is ${record.status}, not confirmed`);

    const warehouse = await warehouses.lockById(tx, record.warehouseId);
    if (!warehouse) throw new AppError("not_found", `warehouse ${record.warehouseId} does not exist`);
    const defaultLocationId = await ensurePlaced(tx, warehouse, deps);
    if (warehouse.stockVersion !== record.baseStockVersion) {
      return refuseImport(tx, deps, warehouse, importId, "stock changed after the preview; upload the count again");
    }
    const archived = await importRows.findArchivedLocation(tx, importId);
    if (archived !== null) {
      return refuseImport(tx, deps, warehouse, importId, `location ${archived} was archived after the preview; upload the count again`);
    }

    const now = deps.clock();
    let afterLine = 0;
    for (;;) {
      const page = await importRows.listPage(tx, importId, afterLine, APPLY_PAGE_ROWS);
      if (page.length === 0) break;
      afterLine = page[page.length - 1].line;
      const changed = page.filter(row => row.action !== "unchanged");
      if (changed.length > 0) await applyPage(tx, deps, warehouse, defaultLocationId, importId, changed, now);
    }

    await warehouses.bumpStockVersion(tx, warehouse.id);
    const applied = await imports.markApplied(tx, importId, now);
    await emit(tx, deps, warehouse.id, "import.applied", { importId, warehouse: warehouse.code, rows: record.rowCount });
    return applied;
  });
}

export async function failImport(deps: Deps, importId: string): Promise<void> {
  await deps.db.transaction(async tx => {
    const record = await imports.lockById(tx, importId);
    if (record?.status !== "confirmed") return;
    const warehouse = await warehouses.findById(tx, record.warehouseId);
    if (!warehouse) throw new AppError("not_found", `warehouse ${record.warehouseId} does not exist`);
    await refuseImport(tx, deps, warehouse, importId, "the count could not be applied after repeated attempts; upload the count again");
  });
}
