import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import type { SupplierClient, SupplierItem } from "../suppliers/client.ts";
import { FakeDb } from "../testing/fake-db.ts";
import { NOW, WAREHOUSE, testDeps } from "../testing/fixtures.ts";
import { REPORT_MAX_LINES, buildReorderReport, windowStart } from "./report.ts";

function lowRow(sku: string, quantity: number, reorderPoint: number, unitsUsed: number, extra: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return { id: `item-${sku.toLowerCase()}`, sku, name: `${sku} name`, quantity, reorder_point: reorderPoint, supplier_sku: null, units_used: unitsUsed, ...extra };
}

const LOW = [
  lowRow("AB-2", 3, 10, 56, { name: "Box, large", supplier_sku: "BX-200" }),
  lowRow("AB-5", 0, 4, 0, { name: "Tape" }),
  lowRow("AB-7", 6, 6, 14, { name: "Labels", supplier_sku: "BX-700" }),
];

function reportDb(rows: readonly Record<string, unknown>[] = LOW): FakeDb {
  return new FakeDb().on(/FROM items i LEFT JOIN stock_movements m/, () => rows);
}

function supplierItem(sku: string, extra: Partial<SupplierItem> = {}): SupplierItem {
  return { sku, name: `${sku} name`, discontinued: false, packSize: null, leadTimeDays: null, ...extra };
}

function catalogue(items: readonly SupplierItem[], asked: string[][] = []): SupplierClient {
  return {
    async lookup(skus) {
      asked.push([...skus]);
      return new Map(items.map(item => [item.sku, item]));
    },
  };
}

test("lists low-stock items with their use, supplier terms, and suggestion", async () => {
  const asked: string[][] = [];
  const db = reportDb();
  const suppliers = catalogue([supplierItem("BX-200", { packSize: 25, leadTimeDays: 6 }), supplierItem("BX-700", { packSize: 100 })], asked);
  const report = await buildReorderReport(testDeps(db, { suppliers }), WAREHOUSE);

  assert.deepEqual(report, {
    warehouse: "north",
    generatedAt: NOW.toISOString(),
    windowDays: 28,
    supplierChecked: true,
    truncated: false,
    lines: [
      { sku: "AB-2", name: "Box, large", quantity: 3, reorderPoint: 10, unitsUsed: 56, supplierSku: "BX-200", discontinued: false, leadTimeDays: 6, packSize: 25, suggestedQuantity: 25 },
      { sku: "AB-5", name: "Tape", quantity: 0, reorderPoint: 4, unitsUsed: 0, supplierSku: null, discontinued: false, leadTimeDays: 7, packSize: 1, suggestedQuantity: 4 },
      { sku: "AB-7", name: "Labels", quantity: 6, reorderPoint: 6, unitsUsed: 14, supplierSku: "BX-700", discontinued: false, leadTimeDays: 7, packSize: 100, suggestedQuantity: 100 },
    ],
  });
  assert.deepEqual(asked, [["BX-200", "BX-700"]]);
  assert.equal(db.calls.length, 1);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, new Date("2026-02-02T09:30:00.000Z"), REPORT_MAX_LINES + 1]);
});

test("the use window ends now and starts 28 days earlier", () => {
  assert.deepEqual(windowStart(NOW), new Date("2026-02-02T09:30:00.000Z"));
});

test("plans an item sold as single units, and one the catalogue does not list, unit by unit", async () => {
  const report = await buildReorderReport(testDeps(reportDb(), { suppliers: catalogue([supplierItem("BX-700")]) }), WAREHOUSE);
  assert.equal(report.supplierChecked, true);
  assert.deepEqual(
    report.lines.map(line => [line.sku, line.packSize, line.leadTimeDays, line.suggestedQuantity]),
    [
      ["AB-2", 1, 7, 27],
      ["AB-5", 1, 7, 4],
      ["AB-7", 1, 7, 5],
    ],
  );
});

test("keeps the catalogue's lead time for an item sold as single units", async () => {
  const suppliers = catalogue([supplierItem("BX-200", { leadTimeDays: 21 }), supplierItem("BX-700", { packSize: 100 })]);
  const report = await buildReorderReport(testDeps(reportDb(), { suppliers }), WAREHOUSE);
  assert.deepEqual(
    report.lines.map(line => [line.sku, line.packSize, line.leadTimeDays, line.suggestedQuantity]),
    [
      ["AB-2", 1, 21, 55],
      ["AB-5", 1, 7, 4],
      ["AB-7", 100, 7, 100],
    ],
  );
});

test("marks a discontinued item and suggests no order for it", async () => {
  const suppliers = catalogue([supplierItem("BX-200", { discontinued: true, packSize: 25, leadTimeDays: 6 })]);
  const report = await buildReorderReport(testDeps(reportDb(), { suppliers }), WAREHOUSE);
  assert.deepEqual(
    report.lines.map(line => [line.sku, line.discontinued, line.suggestedQuantity]),
    [
      ["AB-2", true, 0],
      ["AB-5", false, 4],
      ["AB-7", false, 5],
    ],
  );
});

test("still reports, as single units, when the catalogue is not configured or is down", async () => {
  const unset = await buildReorderReport(testDeps(reportDb()), WAREHOUSE);
  assert.equal(unset.supplierChecked, false);
  assert.equal(unset.lines[0].packSize, 1);

  const suppliers: SupplierClient = {
    async lookup() {
      throw new AppError("supplier_unavailable", "the supplier catalogue answered 503");
    },
  };
  const deps = testDeps(reportDb(), { suppliers });
  const down = await buildReorderReport(deps, WAREHOUSE);
  assert.equal(down.supplierChecked, false);
  assert.deepEqual(down.lines, unset.lines);
  assert.deepEqual(
    deps.logged.map(entry => entry.event),
    ["reorder.supplier_check_skipped"],
  );
});

test("an empty report looks up no supplier SKUs", async () => {
  const asked: string[][] = [];
  const report = await buildReorderReport(testDeps(reportDb([]), { suppliers: catalogue([], asked) }), WAREHOUSE);
  assert.deepEqual(report.lines, []);
  assert.equal(report.truncated, false);
  assert.deepEqual(asked, [[]]);
});

test("keeps the first lines and says so when more items qualify", async () => {
  const many = Array.from({ length: REPORT_MAX_LINES + 1 }, (_, index) => lowRow(`AB-${String(index).padStart(5, "0")}`, 1, 2, 0));
  const report = await buildReorderReport(testDeps(reportDb(many)), WAREHOUSE);
  assert.equal(report.lines.length, REPORT_MAX_LINES);
  assert.equal(report.truncated, true);
  assert.equal(report.lines.at(-1)?.sku, "AB-04999");
});
