import type { Db } from "../db/handle.ts";
import type { Deps } from "../deps.ts";
import { parseCsv } from "../csv/parse.ts";
import { AppError } from "../domain/errors.ts";
import type { ImportRecord, Item, Warehouse } from "../domain/types.ts";
import * as importRows from "../repositories/import-rows.ts";
import * as imports from "../repositories/imports.ts";
import * as items from "../repositories/items.ts";
import type { ItemWrite } from "../repositories/items.ts";
import * as jobs from "../repositories/jobs.ts";
import type { Movement } from "../repositories/movements.ts";
import * as movements from "../repositories/movements.ts";
import * as warehouses from "../repositories/warehouses.ts";
import type { StockChange } from "../reorder/alerts.ts";
import { syncAlerts } from "../reorder/alerts.ts";
import { lookupOrSkip } from "../suppliers/check.ts";
import { emit } from "../webhooks/events.ts";
import { analyze } from "./analyze.ts";
import type { ParsedRow } from "./columns.ts";
import { readRows } from "./columns.ts";
import { fingerprintOf } from "./fingerprint.ts";

export const PREVIEW_TTL_HOURS = 24;
export const APPLY_PAGE_ROWS = 2000;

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
  const found = await lookupOrSkip(
    deps,
    rows.map(row => row.supplierSku ?? current.get(row.skuKey)?.supplierSku ?? null),
    "import.supplier_check_skipped",
  );
  if (found === null) return null;
  return new Set([...found.values()].filter(item => item.discontinued).map(item => item.sku));
}

export async function previewImport(deps: Deps, warehouse: Warehouse, upload: Upload): Promise<ImportRecord> {
  const parsed = readRows(parseCsv(upload.text));
  const current = await items.findBySkuKeys(
    deps.db,
    warehouse.id,
    parsed.map(row => row.skuKey),
  );
  const { rows, summary } = analyze(parsed, current, await discontinuedSkus(deps, parsed, current));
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

export async function applyImport(deps: Deps, importId: string): Promise<ImportRecord> {
  return deps.db.transaction(async tx => {
    const record = await imports.lockById(tx, importId);
    if (!record) throw new AppError("not_found", `import ${importId} does not exist`);
    if (record.status === "applied" || record.status === "failed") return record;
    if (record.status !== "confirmed") throw new AppError("conflict", `import ${importId} is ${record.status}, not confirmed`);

    const warehouse = await warehouses.lockById(tx, record.warehouseId);
    if (!warehouse) throw new AppError("not_found", `warehouse ${record.warehouseId} does not exist`);
    if (warehouse.stockVersion !== record.baseStockVersion) {
      return refuseImport(tx, deps, warehouse, importId, "stock changed after the preview; upload the count again");
    }

    const now = deps.clock();
    let afterLine = 0;
    for (;;) {
      const page = await importRows.listPage(tx, importId, afterLine, APPLY_PAGE_ROWS);
      if (page.length === 0) break;
      afterLine = page[page.length - 1].line;
      const changed = page.filter(row => row.action !== "unchanged");
      if (changed.length === 0) continue;

      const current = await items.lockBySkuKeys(
        tx,
        warehouse.id,
        changed.map(row => row.skuKey),
      );
      const writes: ItemWrite[] = [];
      const moves: Movement[] = [];
      const changes: StockChange[] = [];
      for (const row of changed) {
        const existing = current.get(row.skuKey);
        const id = existing?.id ?? deps.newId();
        const reorderPoint = row.reorderPoint ?? existing?.reorderPoint ?? null;
        writes.push({
          id,
          warehouseId: warehouse.id,
          sku: row.sku,
          skuKey: row.skuKey,
          name: row.name,
          quantity: row.quantity,
          reorderPoint,
          supplierSku: row.supplierSku,
        });
        const delta = row.quantity - (existing?.quantity ?? 0);
        if (delta !== 0) moves.push({ itemId: id, delta, reason: "import", importId, occurredAt: now });
        changes.push({
          itemId: id,
          sku: row.sku,
          skuKey: row.skuKey,
          before: existing ? { quantity: existing.quantity, reorderPoint: existing.reorderPoint } : null,
          after: { quantity: row.quantity, reorderPoint },
        });
      }
      await items.upsertMany(tx, writes, now);
      await movements.insertMany(tx, moves);
      await syncAlerts(tx, deps, warehouse, importId, changes, now);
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
