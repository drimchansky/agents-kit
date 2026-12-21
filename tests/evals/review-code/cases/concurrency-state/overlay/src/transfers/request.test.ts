import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import { MAX_REFERENCE, MAX_TRANSFER_LINES, readReceipt, readTransferRequest } from "./request.ts";

function refusal(work: () => unknown): AppError {
  try {
    work();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("the body was accepted");
}

test("a request reads the destination, the reference, and the lines", () => {
  const request = readTransferRequest({
    destination: " south ",
    reference: " PO-1182 ",
    lines: [
      { sku: " AB-1 ", quantity: 40 },
      { sku: "ab-2", quantity: 1 },
    ],
  });
  assert.deepEqual(request, {
    destination: "south",
    reference: "PO-1182",
    lines: [
      { sku: "AB-1", skuKey: "ab-1", quantity: 40 },
      { sku: "ab-2", skuKey: "ab-2", quantity: 1 },
    ],
  });
});

test("a blank or missing reference is stored as none", () => {
  for (const reference of [undefined, null, "", "   "]) {
    assert.equal(readTransferRequest({ destination: "south", reference, lines: [{ sku: "AB-1", quantity: 1 }] }).reference, null);
  }
});

test("a request with a bad shape is a bad request", () => {
  const line = { sku: "AB-1", quantity: 1 };
  const bodies: Record<string, unknown>[] = [
    { lines: [line] },
    { destination: 7, lines: [line] },
    { destination: "south", reference: 12, lines: [line] },
    { destination: "south", reference: "x".repeat(MAX_REFERENCE + 1), lines: [line] },
    { destination: "south" },
    { destination: "south", lines: [] },
    { destination: "south", lines: "AB-1" },
  ];
  for (const body of bodies) assert.equal(refusal(() => readTransferRequest(body)).code, "bad_request", JSON.stringify(body));
});

test("line errors are reported together with their indexes", () => {
  const error = refusal(() =>
    readTransferRequest({
      destination: "south",
      lines: [{ sku: "AB-1", quantity: 2 }, { sku: "", quantity: 2 }, { sku: "ab-1 ", quantity: 3 }, { sku: "AB-2", quantity: 0 }, { sku: "AB-3", quantity: 1.5 }, { sku: "AB-4", quantity: "4" }, "AB-5"],
    }),
  );
  assert.equal(error.code, "invalid_transfer");
  assert.equal(error.message, "6 lines cannot be read");
  assert.deepEqual(error.details, {
    problems: [
      { index: 1, message: "sku is required" },
      { index: 2, message: "sku ab-1 already appears at index 0" },
      { index: 3, message: "quantity must be a whole number from 1 to 1000000" },
      { index: 4, message: "quantity must be a whole number from 1 to 1000000" },
      { index: 5, message: "quantity must be a whole number from 1 to 1000000" },
      { index: 6, message: "sku is required" },
    ],
    total: 6,
  });
});

test("a transfer holds a limited number of lines and reports at most 20 problems", () => {
  const many = Array.from({ length: MAX_TRANSFER_LINES + 1 }, (_, index) => ({ sku: `AB-${index}`, quantity: 1 }));
  const tooMany = refusal(() => readTransferRequest({ destination: "south", lines: many }));
  assert.equal(tooMany.code, "invalid_transfer");
  assert.deepEqual(tooMany.details, { lines: MAX_TRANSFER_LINES + 1 });

  const bad = Array.from({ length: 30 }, () => ({ sku: "", quantity: 1 }));
  const details = refusal(() => readTransferRequest({ destination: "south", lines: bad })).details as { problems: unknown[]; total: number };
  assert.equal(details.problems.length, 20);
  assert.equal(details.total, 30);
});

test("a receipt is optional, and its quantities may be zero", () => {
  assert.equal(readReceipt({}), null);
  assert.equal(readReceipt({ lines: null }), null);
  assert.deepEqual(readReceipt({ lines: [{ sku: "AB-1", quantity: 0 }] }), [{ sku: "AB-1", skuKey: "ab-1", quantity: 0 }]);
  assert.equal(refusal(() => readReceipt({ lines: [] })).code, "bad_request");
  assert.equal(refusal(() => readReceipt({ lines: [{ sku: "AB-1", quantity: -1 }] })).code, "invalid_transfer");
});
