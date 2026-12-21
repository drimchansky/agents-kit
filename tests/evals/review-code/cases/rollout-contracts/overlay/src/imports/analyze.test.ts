import assert from "node:assert/strict";
import { test } from "node:test";
import type { Item } from "../domain/types.ts";
import { MAIN_ID, locationId } from "../testing/fixtures.ts";
import type { OnHand, PlacedRow } from "./analyze.ts";
import { MAX_WARNINGS, analyze } from "./analyze.ts";
import { fingerprintOf } from "./fingerprint.ts";

function item(sku: string, quantity: number, extra: Partial<Item> = {}): [string, Item] {
  const skuKey = sku.toLowerCase();
  return [
    skuKey,
    { id: `item-${skuKey}`, warehouseId: "w1", sku, skuKey, name: `${sku} name`, quantity, supplierSku: null, updatedAt: "2026-01-05T08:00:00.000Z", ...extra },
  ];
}

function row(line: number, sku: string, quantity: number, extra: Partial<PlacedRow> = {}): PlacedRow {
  return {
    line,
    sku,
    skuKey: sku.toLowerCase(),
    name: null,
    quantity,
    supplierSku: null,
    location: null,
    locationKey: "main",
    locationId: MAIN_ID,
    locationCode: "MAIN",
    ...extra,
  };
}

function at(code: string): Partial<PlacedRow> {
  return { location: code, locationKey: code.toLowerCase(), locationId: locationId(code), locationCode: code };
}

function onHand(entries: readonly [string, string, number][]): OnHand {
  const table = new Map(entries.map(([sku, code, quantity]) => [`item-${sku.toLowerCase()}/${locationId(code)}`, quantity]));
  return (itemId, location) => table.get(`${itemId}/${location}`) ?? 0;
}

test("labels each row and totals the units moved", () => {
  const current = new Map([item("AB-1", 10), item("AB-2", 8), item("AB-3", 5)]);
  const held = onHand([
    ["AB-1", "MAIN", 10],
    ["AB-2", "MAIN", 8],
    ["AB-3", "MAIN", 5],
  ]);
  const { rows, summary } = analyze([row(2, "AB-1", 10), row(3, "AB-2", 3), row(4, "AB-3", 9), row(5, "AB-4", 6)], current, held, null);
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

test("compares each row with the quantity at its own location", () => {
  const current = new Map([item("AB-1", 12)]);
  const held = onHand([
    ["AB-1", "MAIN", 12],
    ["AB-1", "A-01", 7],
  ]);
  const { rows, summary } = analyze([row(2, "AB-1", 12), row(3, "AB-1", 4, at("A-01")), row(4, "AB-1", 2, at("A-02"))], current, held, null);
  assert.deepEqual(
    rows.map(entry => [entry.line, entry.action, entry.locationId]),
    [
      [2, "unchanged", MAIN_ID],
      [3, "update", locationId("A-01")],
      [4, "update", locationId("A-02")],
    ],
  );
  assert.deepEqual({ added: summary.unitsAdded, removed: summary.unitsRemoved }, { added: 2, removed: 3 });
});

test("counts every row of a SKU that is new to the warehouse as a create", () => {
  const { rows, summary } = analyze([row(2, "AB-9", 4, at("A-01")), row(3, "AB-9", 6, at("Q-1"))], new Map(), onHand([]), null);
  assert.deepEqual(
    rows.map(entry => entry.action),
    ["create", "create"],
  );
  assert.equal(summary.creates, 2);
  assert.equal(summary.unitsAdded, 10);
});

test("keeps the current name and supplier link when the file leaves them blank", () => {
  const current = new Map([item("AB-1", 10, { name: "Tape", supplierSku: "BX-100" })]);
  const { rows } = analyze([row(2, "AB-1", 10), row(3, "AB-2", 1)], current, onHand([["AB-1", "MAIN", 10]]), null);
  assert.deepEqual(rows[0], { line: 2, sku: "AB-1", skuKey: "ab-1", name: "Tape", quantity: 10, supplierSku: "BX-100", action: "unchanged", locationId: MAIN_ID });
  assert.deepEqual(rows[1], { line: 3, sku: "AB-2", skuKey: "ab-2", name: "AB-2", quantity: 1, supplierSku: null, action: "create", locationId: MAIN_ID });
});

test("counts a new name or supplier link as an update at every location of the SKU", () => {
  const current = new Map([item("AB-1", 10), item("AB-2", 10)]);
  const held = onHand([
    ["AB-1", "MAIN", 10],
    ["AB-1", "A-01", 3],
    ["AB-2", "MAIN", 10],
  ]);
  const parsed = [row(2, "AB-1", 10, { name: "Tape" }), row(3, "AB-1", 3, { ...at("A-01"), name: "Tape" }), row(4, "AB-2", 10, { supplierSku: "BX-200" })];
  const { rows } = analyze(parsed, current, held, null);
  assert.deepEqual(
    rows.map(entry => entry.action),
    ["update", "update", "update"],
  );
});

test("warns about a large drop at a location and about a discontinued item once", () => {
  const current = new Map([item("AB-1", 45), item("AB-2", 19), item("AB-3", 6, { supplierSku: "BX-300" })]);
  const held = onHand([
    ["AB-1", "MAIN", 5],
    ["AB-1", "A-01", 40],
    ["AB-2", "MAIN", 19],
    ["AB-3", "MAIN", 4],
    ["AB-3", "A-01", 2],
  ]);
  const parsed = [row(2, "AB-1", 19, at("A-01")), row(3, "AB-1", 1), row(4, "AB-2", 1), row(5, "AB-3", 4), row(6, "AB-3", 2, at("A-01"))];
  const { summary } = analyze(parsed, current, held, new Set(["BX-300"]));
  assert.equal(summary.supplierChecked, true);
  assert.deepEqual(summary.warnings, [
    { line: 2, code: "large_drop", message: "AB-1 drops from 40 to 19 at A-01" },
    { line: 5, code: "discontinued", message: "AB-3 is discontinued by its supplier" },
  ]);
});

test("keeps the first warnings and counts the rest", () => {
  const current = new Map(Array.from({ length: MAX_WARNINGS + 5 }, (_, index) => item(`AB-${index}`, 100)));
  const held: OnHand = () => 100;
  const parsed = Array.from({ length: MAX_WARNINGS + 5 }, (_, index) => row(index + 2, `AB-${index}`, 1));
  const { summary } = analyze(parsed, current, held, null);
  assert.equal(summary.warnings.length, MAX_WARNINGS);
  assert.equal(summary.warningsOmitted, 5);
});

test("the fingerprint follows the rows, their locations, the warehouse, and its stock version", () => {
  const { rows } = analyze([row(2, "AB-1", 4), row(3, "AB-2", 7, at("A-01"))], new Map(), onHand([]), null);
  const base = fingerprintOf("w1", 3, rows);
  assert.match(base, /^[0-9a-f]{64}$/);
  assert.equal(fingerprintOf("w1", 3, [rows[1], rows[0]]), base);
  assert.notEqual(fingerprintOf("w2", 3, rows), base);
  assert.notEqual(fingerprintOf("w1", 4, rows), base);
  assert.notEqual(fingerprintOf("w1", 3, [rows[0], { ...rows[1], quantity: 8 }]), base);
  assert.notEqual(fingerprintOf("w1", 3, [rows[0], { ...rows[1], supplierSku: "BX-1" }]), base);
  assert.notEqual(fingerprintOf("w1", 3, [rows[0], { ...rows[1], locationId: locationId("A-02") }]), base);
  assert.notEqual(fingerprintOf("w1", 3, [rows[0]]), base);
});

test("judges a large drop against the location's own quantity, not the item's total", () => {
  const current = new Map([item("AB-1", 40)]);
  const held = onHand([
    ["AB-1", "MAIN", 30],
    ["AB-1", "A-01", 10],
  ]);
  const { summary } = analyze([row(2, "AB-1", 14), row(3, "AB-1", 0, at("A-01"))], current, held, null);
  assert.deepEqual(summary.warnings, [{ line: 2, code: "large_drop", message: "AB-1 drops from 30 to 14 at MAIN" }]);
  assert.deepEqual({ added: summary.unitsAdded, removed: summary.unitsRemoved }, { added: 0, removed: 26 });
});

test("counts rows rather than SKUs, so a SKU at three locations counts three times", () => {
  const current = new Map([item("AB-1", 9)]);
  const held = onHand([
    ["AB-1", "MAIN", 5],
    ["AB-1", "A-01", 4],
  ]);
  const { rows, summary } = analyze([row(2, "AB-1", 5), row(3, "AB-1", 4, at("A-01")), row(4, "AB-1", 1, at("Q-1"))], current, held, null);
  assert.equal(summary.rows, 3);
  assert.deepEqual(
    rows.map(entry => entry.action),
    ["unchanged", "unchanged", "update"],
  );
  assert.deepEqual({ added: summary.unitsAdded, removed: summary.unitsRemoved }, { added: 1, removed: 0 });
});
