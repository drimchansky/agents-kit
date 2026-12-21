import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_TERMS, coverUnits, suggestQuantity } from "./suggest.ts";

test("cover is the expected use over the lead time plus safety days, rounded up", () => {
  assert.equal(coverUnits(56, 6), 18);
  assert.equal(coverUnits(280, 7), 100);
  assert.equal(coverUnits(1, 7), 1);
  assert.equal(coverUnits(0, 7), 0);
  assert.equal(coverUnits(116, 4), 29);
  assert.equal(coverUnits(84, 0), 9);
});

test("the suggestion restores the reorder point plus cover, in whole packs", () => {
  const demand = { quantity: 3, reorderPoint: 10, unitsUsed: 56 };
  assert.equal(suggestQuantity(demand, { packSize: 25, leadTimeDays: 6 }), 25);
  assert.equal(suggestQuantity(demand, { packSize: 12, leadTimeDays: 6 }), 36);
  assert.equal(suggestQuantity(demand, { packSize: 1, leadTimeDays: 6 }), 25);
});

test("a longer lead time raises the suggestion", () => {
  const demand = { quantity: 0, reorderPoint: 20, unitsUsed: 140 };
  assert.equal(suggestQuantity(demand, { packSize: 10, leadTimeDays: 4 }), 60);
  assert.equal(suggestQuantity(demand, { packSize: 10, leadTimeDays: 11 }), 90);
});

test("the suggestion is never less than one pack", () => {
  const idle = { quantity: 10, reorderPoint: 10, unitsUsed: 0 };
  assert.equal(suggestQuantity(idle, DEFAULT_TERMS), 1);
  assert.equal(suggestQuantity(idle, { packSize: 50, leadTimeDays: 2 }), 50);
});
