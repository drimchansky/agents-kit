import type { Deps } from "../deps.ts";
import type { ImportSummary, Warehouse } from "../domain/types.ts";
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

export const SOUTH: Warehouse = {
  id: "5a1e0c9d-2b7f-4c38-8e64-b0d3f6a7c221",
  code: "south",
  name: "South depot",
  stockVersion: 9,
};

export const SOUTH_ROW = { id: SOUTH.id, code: SOUTH.code, name: SOUTH.name, stock_version: SOUTH.stockVersion };

export const CODE_ROWS = [
  { id: WAREHOUSE.id, code: WAREHOUSE.code },
  { id: SOUTH.id, code: SOUTH.code },
];

export const TRANSFER_ID = "9c2b7e44-0d5a-4b1f-8a3e-7f6d5c4b3a21";

export function transferRow(extra: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: TRANSFER_ID,
    source_id: WAREHOUSE.id,
    destination_id: SOUTH.id,
    status: "requested",
    reference: null,
    line_count: 2,
    units: 12,
    received_units: null,
    created_by: "dana",
    created_at: "2026-03-02T09:00:00.000Z",
    dispatched_at: null,
    due_at: null,
    closed_at: null,
    error: null,
    ...extra,
  };
}

export function transferLineRow(line: number, sku: string, quantity: number, extra: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return { line, sku, sku_key: sku.toLowerCase(), name: `${sku} name`, supplier_sku: null, quantity, received_quantity: null, ...extra };
}
