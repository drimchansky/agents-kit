import assert from "node:assert/strict";
import { test } from "node:test";
import type { Item } from "../domain/types.ts";
import { MAX_WARNINGS, analyze } from "./analyze.ts";
import type { ParsedRow } from "./columns.ts";
import { fingerprintOf } from "./fingerprint.ts";

function item(sku: string, quantity: number, extra: Partial<Item> = {}): [string, Item] {
  const skuKey = sku.toLowerCase();
  return [
    skuKey,
    { id: `item-${skuKey}`, warehouseId: "w1", sku, skuKey, name: `${sku} name`, quantity, reorderPoint: null, supplierSku: null, updatedAt: "2026-01-05T08:00:00.000Z", ...extra },
  ];
}

function row(line: number, sku: string, quantity: number, extra: Partial<ParsedRow> = {}): ParsedRow {
  return { line, sku, skuKey: sku.toLowerCase(), name: null, quantity, reorderPoint: null, supplierSku: null, ...extra };
}

test("labels each row and totals the units moved", () => {
  const current = new Map([item("AB-1", 10), item("AB-2", 8), item("AB-3", 5)]);
  const { rows, summary } = analyze([row(2, "AB-1", 10), row(3, "AB-2", 3), row(4, "AB-3", 9), row(5, "AB-4", 6)], current, null);
  assert.deepEqual(
    rows.map(entry => entry.action),
    ["unchanged", "update", "update", "create"],
  );
  assert.deepEqual(
    { creates: summary.creates, updates: summary.updates, unchanged: summary.unchanged, added: summary.unitsAdded, removed: summary.unitsRemoved },
    { creates: 1, updates: 2, unchanged: 1, added: 10, removed: 5 },
  );
  assert.equal(summary.supplierChecked, false);
});

test("keeps the current name, supplier link, and reorder point when the file leaves them out", () => {
  const current = new Map([item("AB-1", 10, { name: "Tape", supplierSku: "BX-100", reorderPoint: 4 })]);
  const { rows } = analyze([row(2, "AB-1", 10), row(3, "AB-2", 1)], current, null);
  assert.deepEqual(rows[0], { line: 2, sku: "AB-1", skuKey: "ab-1", name: "Tape", quantity: 10, reorderPoint: 4, supplierSku: "BX-100", action: "unchanged" });
  assert.deepEqual(rows[1], { line: 3, sku: "AB-2", skuKey: "ab-2", name: "AB-2", quantity: 1, reorderPoint: null, supplierSku: null, action: "create" });
});

test("counts a new name, supplier link, or reorder point as an update", () => {
  const current = new Map([item("AB-1", 10), item("AB-2", 10), item("AB-3", 10, { reorderPoint: 4 }), item("AB-4", 10, { reorderPoint: 4 })]);
  const parsed = [
    row(2, "AB-1", 10, { name: "Tape" }),
    row(3, "AB-2", 10, { supplierSku: "BX-200" }),
    row(4, "AB-3", 10, { reorderPoint: 6 }),
    row(5, "AB-4", 10, { reorderPoint: 4 }),
  ];
  const { rows, summary } = analyze(parsed, current, null);
  assert.deepEqual(
    rows.map(entry => [entry.action, entry.reorderPoint]),
    [
      ["update", null],
      ["update", null],
      ["update", 6],
      ["unchanged", 4],
    ],
  );
  assert.equal(summary.updates, 3);
  assert.equal(summary.unitsAdded + summary.unitsRemoved, 0);
});

test("warns about a large drop and a discontinued item", () => {
  const current = new Map([item("AB-1", 40), item("AB-2", 19), item("AB-3", 6, { supplierSku: "BX-300" })]);
  const { summary } = analyze([row(2, "AB-1", 19), row(3, "AB-2", 1), row(4, "AB-3", 6)], current, new Set(["BX-300"]));
  assert.equal(summary.supplierChecked, true);
  assert.deepEqual(summary.warnings, [
    { line: 2, code: "large_drop", message: "AB-1 drops from 40 to 19" },
    { line: 4, code: "discontinued", message: "AB-3 is discontinued by its supplier" },
  ]);
});

test("keeps the first warnings and counts the rest", () => {
  const current = new Map(Array.from({ length: MAX_WARNINGS + 5 }, (_, index) => item(`AB-${index}`, 100)));
  const parsed = Array.from({ length: MAX_WARNINGS + 5 }, (_, index) => row(index + 2, `AB-${index}`, 1));
  const { summary } = analyze(parsed, current, null);
  assert.equal(summary.warnings.length, MAX_WARNINGS);
  assert.equal(summary.warningsOmitted, 5);
});

test("the fingerprint follows the rows, the warehouse, and its stock version", () => {
  const { rows } = analyze([row(2, "AB-1", 4), row(3, "AB-2", 7)], new Map(), null);
  const base = fingerprintOf("w1", 3, rows);
  assert.match(base, /^[0-9a-f]{64}$/);
  assert.equal(fingerprintOf("w1", 3, [rows[1], rows[0]]), base);
  assert.notEqual(fingerprintOf("w2", 3, rows), base);
  assert.notEqual(fingerprintOf("w1", 4, rows), base);
  assert.notEqual(fingerprintOf("w1", 3, [rows[0], { ...rows[1], quantity: 8 }]), base);
  assert.notEqual(fingerprintOf("w1", 3, [rows[0], { ...rows[1], supplierSku: "BX-1" }]), base);
  assert.notEqual(fingerprintOf("w1", 3, [rows[0], { ...rows[1], reorderPoint: 5 }]), base);
  assert.notEqual(fingerprintOf("w1", 3, [rows[0]]), base);
});
