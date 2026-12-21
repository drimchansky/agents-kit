import type { Deps } from "../deps.ts";
import type { ImportSummary, Location, PlacedWarehouse, Warehouse } from "../domain/types.ts";
import type { FakeDb } from "./fake-db.ts";

export const NOW = new Date("2026-03-02T09:30:00.000Z");

export const MAIN_ID = "5a3c1e0d-8b7f-4f2a-9c61-2d4e8f0a1b01";

export const WAREHOUSE: PlacedWarehouse = {
  id: "0b54b6f2-6f0c-4d6e-9f43-0a1e5c1d7a10",
  code: "north",
  name: "North depot",
  stockVersion: 4,
  defaultLocationId: MAIN_ID,
};

export const UNPLACED: Warehouse = { ...WAREHOUSE, defaultLocationId: null };

export const WAREHOUSE_ROW = {
  id: WAREHOUSE.id,
  code: WAREHOUSE.code,
  name: WAREHOUSE.name,
  stock_version: WAREHOUSE.stockVersion,
  default_location_id: WAREHOUSE.defaultLocationId,
};

export const UNPLACED_ROW = { ...WAREHOUSE_ROW, default_location_id: null };

export function locationId(code: string): string {
  return code.toLowerCase() === "main" ? MAIN_ID : `loc-${code.toLowerCase()}`;
}

export function locationRow(code: string, extra: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: locationId(code),
    warehouse_id: WAREHOUSE.id,
    code,
    code_key: code.toLowerCase(),
    kind: "storage",
    archived_at: null,
    created_at: "2026-02-01T07:00:00.000Z",
    ...extra,
  };
}

export function location(code: string, extra: Partial<Location> = {}): Location {
  return {
    id: locationId(code),
    warehouseId: WAREHOUSE.id,
    code,
    codeKey: code.toLowerCase(),
    kind: "storage",
    archivedAt: null,
    createdAt: "2026-02-01T07:00:00.000Z",
    ...extra,
  };
}

export function stockRow(sku: string, code: string, quantity: number): Record<string, unknown> {
  return { item_id: `item-${sku.toLowerCase()}`, location_id: locationId(code), quantity };
}

export const IMPORT_ID = "6d0f1f0e-3c1b-4f0a-9d39-5f2f6f1c9b77";

export const EMPTY_SUMMARY: ImportSummary = {
  rows: 0,
  creates: 0,
  updates: 0,
  unchanged: 0,
  unitsAdded: 0,
  unitsRemoved: 0,
  supplierChecked: false,
  warnings: [],
  warningsOmitted: 0,
};

export function itemRow(sku: string, quantity: number, extra: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: `item-${sku.toLowerCase()}`,
    warehouse_id: WAREHOUSE.id,
    sku,
    sku_key: sku.toLowerCase(),
    name: `${sku} name`,
    quantity,
    supplier_sku: null,
    updated_at: "2026-01-05T08:00:00.000Z",
    ...extra,
  };
}

export function importDbRow(extra: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: IMPORT_ID,
    warehouse_id: WAREHOUSE.id,
    status: "previewed",
    filename: "count.csv",
    row_count: 2,
    fingerprint: "f".repeat(64),
    base_stock_version: WAREHOUSE.stockVersion,
    summary: EMPTY_SUMMARY,
    created_by: "dana",
    created_at: "2026-03-02T08:00:00.000Z",
    confirmed_at: null,
    applied_at: null,
    error: null,
    ...extra,
  };
}

export interface LogEntry {
  readonly event: string;
  readonly fields: Readonly<Record<string, unknown>> | undefined;
}

export interface TestDeps extends Deps {
  readonly logged: LogEntry[];
}

export function testDeps(db: FakeDb, overrides: Partial<Deps> = {}): TestDeps {
  let ids = 0;
  const logged: LogEntry[] = [];
  return {
    db,
    suppliers: null,
    clock: () => NOW,
    newId: () => {
      ids += 1;
      return `id-${ids}`;
    },
    fetch: async () => {
      throw new Error("tests make no network calls");
    },
    log: (event, fields) => {
      logged.push({ event, fields });
    },
    ...overrides,
    logged,
  };
}
