import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import type { SupplierClient, SupplierItem } from "../suppliers/client.ts";
import { FakeDb } from "../testing/fake-db.ts";
import { NOW, WAREHOUSE, itemRow, testDeps } from "../testing/fixtures.ts";
import { REPORT_MAX_LINES, buildReorderReport } from "./report.ts";

const LOW = [
  itemRow("AB-2", 3, { name: "Box, large", reorder_point: 10, supplier_sku: "BX-200" }),
  itemRow("AB-5", 0, { name: "Tape", reorder_point: 4 }),
  itemRow("AB-7", 6, { name: "Labels", reorder_point: 6, supplier_sku: "BX-700" }),
];

const USED: Readonly<Record<string, number>> = { "item-ab-2": 56, "item-ab-7": 14 };

function reportDb(rows: readonly Record<string, unknown>[] = LOW): FakeDb {
  return new FakeDb()
    .on(/FROM items WHERE warehouse_id = \$1 AND reorder_point IS NOT NULL/, () => rows)
    .on(/FROM stock_movements WHERE item_id = \$1/, params => [{ units: USED[String(params[0])] ?? 0 }]);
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
  const suppliers = catalogue(
    [
      { sku: "BX-200", name: "Box, large", discontinued: false, packSize: 25, leadTimeDays: 6 },
      { sku: "BX-700", name: "Labels", discontinued: false, packSize: 100, leadTimeDays: null },
    ],
    asked,
  );
  const report = await buildReorderReport(testDeps(db, { suppliers }), WAREHOUSE);

  assert.deepEqual(report, {
    warehouse: "north",
    generatedAt: NOW.toISOString(),
    windowDays: 28,
    supplierChecked: true,
    truncated: false,
    lines: [
      { sku: "AB-2", name: "Box, large", quantity: 3, reorderPoint: 10, unitsUsed: 56, supplierSku: "BX-200", leadTimeDays: 6, packSize: 25, suggestedQuantity: 25 },
      { sku: "AB-5", name: "Tape", quantity: 0, reorderPoint: 4, unitsUsed: 0, supplierSku: null, leadTimeDays: 7, packSize: 1, suggestedQuantity: 4 },
      { sku: "AB-7", name: "Labels", quantity: 6, reorderPoint: 6, unitsUsed: 14, supplierSku: "BX-700", leadTimeDays: 7, packSize: 100, suggestedQuantity: 100 },
    ],
  });
  assert.deepEqual(asked, [["BX-200", "BX-700"]]);
  assert.deepEqual(db.calls[0].params, [WAREHOUSE.id, REPORT_MAX_LINES + 1]);
  assert.deepEqual(db.matching(/FROM stock_movements/)[0].params, ["item-ab-2", new Date("2026-02-02T09:30:00.000Z")]);
});

test("plans an item the catalogue does not know as single units", async () => {
  const report = await buildReorderReport(testDeps(reportDb(), { suppliers: catalogue([]) }), WAREHOUSE);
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
  const many = Array.from({ length: REPORT_MAX_LINES + 1 }, (_, index) => itemRow(`AB-${String(index).padStart(5, "0")}`, 1, { reorder_point: 2 }));
  const report = await buildReorderReport(testDeps(reportDb(many)), WAREHOUSE);
  assert.equal(report.lines.length, REPORT_MAX_LINES);
  assert.equal(report.truncated, true);
  assert.equal(report.lines.at(-1)?.sku, "AB-04999");
});
