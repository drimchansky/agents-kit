import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import { FakeDb } from "../testing/fake-db.ts";
import { testDeps } from "../testing/fixtures.ts";
import { MAX_SUPPLIER_CHECKS, lookupOrSkip } from "./check.ts";
import type { SupplierClient } from "./client.ts";

function recording(asked: string[][]): SupplierClient {
  return {
    async lookup(skus) {
      asked.push([...skus]);
      return new Map(skus.map(sku => [sku, { sku, name: sku, discontinued: false, packSize: null, leadTimeDays: null }]));
    },
  };
}

test("asks once for each distinct supplier SKU and ignores items without one", async () => {
  const asked: string[][] = [];
  const found = await lookupOrSkip(testDeps(new FakeDb(), { suppliers: recording(asked) }), ["BX-1", null, "BX-2", "BX-1"], "check.skipped");
  assert.deepEqual(asked, [["BX-1", "BX-2"]]);
  assert.deepEqual([...(found?.keys() ?? [])], ["BX-1", "BX-2"]);
});

test("skips the check when no catalogue is configured or too many SKUs are named", async () => {
  assert.equal(await lookupOrSkip(testDeps(new FakeDb()), ["BX-1"], "check.skipped"), null);

  const asked: string[][] = [];
  const skus = Array.from({ length: MAX_SUPPLIER_CHECKS + 1 }, (_, index) => `BX-${index}`);
  assert.equal(await lookupOrSkip(testDeps(new FakeDb(), { suppliers: recording(asked) }), skus, "check.skipped"), null);
  assert.equal(asked.length, 0);
});

test("logs and skips when the catalogue is unavailable, and passes other failures on", async () => {
  const down: SupplierClient = {
    async lookup() {
      throw new AppError("supplier_unavailable", "the supplier catalogue answered 503");
    },
  };
  const deps = testDeps(new FakeDb(), { suppliers: down });
  assert.equal(await lookupOrSkip(deps, ["BX-1"], "check.skipped"), null);
  assert.deepEqual(deps.logged, [{ event: "check.skipped", fields: { reason: "the supplier catalogue answered 503" } }]);

  const broken: SupplierClient = {
    async lookup() {
      throw new TypeError("skus.map is not a function");
    },
  };
  await assert.rejects(lookupOrSkip(testDeps(new FakeDb(), { suppliers: broken }), ["BX-1"], "check.skipped"), TypeError);
});
