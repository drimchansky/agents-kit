import type { Deps } from "../deps.ts";
import type { ImportSummary, RowAction, Warehouse } from "../domain/types.ts";
import type { FakeDb } from "./fake-db.ts";

export const NOW = new Date("2026-03-02T09:30:00.000Z");

export const WAREHOUSE: Warehouse = {
  id: "0b54b6f2-6f0c-4d6e-9f43-0a1e5c1d7a10",
  code: "north",
  name: "North depot",
  stockVersion: 4,
};

export const WAREHOUSE_ROW = { id: WAREHOUSE.id, code: WAREHOUSE.code, name: WAREHOUSE.name, stock_version: WAREHOUSE.stockVersion };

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

export function storedRow(
  line: number,
  sku: string,
  quantity: number,
  action: RowAction,
  extra: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return { line, sku, sku_key: sku.toLowerCase(), name: `${sku} name`, quantity, supplier_sku: null, action, ...extra };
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
