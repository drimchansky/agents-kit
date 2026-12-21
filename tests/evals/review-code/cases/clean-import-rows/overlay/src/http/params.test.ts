import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import { PAGE_LIMIT, decodeCursor, encodeCursor, intParam, pageOf } from "./params.ts";

function badRequest(error: unknown): boolean {
  return error instanceof AppError && error.code === "bad_request";
}

test("intParam falls back for a missing value and refuses one outside the range", () => {
  assert.equal(intParam(new URLSearchParams(""), "limit", PAGE_LIMIT), 50);
  assert.equal(intParam(new URLSearchParams("limit="), "limit", PAGE_LIMIT), 50);
  assert.equal(intParam(new URLSearchParams("limit=1"), "limit", PAGE_LIMIT), 1);
  assert.equal(intParam(new URLSearchParams("limit=200"), "limit", PAGE_LIMIT), 200);
  for (const raw of ["0", "201", "-1", "2.5", "1e2", " 7", "ten"]) {
    assert.throws(() => intParam(new URLSearchParams({ limit: raw }), "limit", PAGE_LIMIT), badRequest, raw);
  }
});

test("a cursor decodes to the key it was made from", () => {
  assert.equal(decodeCursor(encodeCursor("ab-2")), "ab-2");
  assert.equal(decodeCursor(encodeCursor("412")), "412");
  assert.equal(decodeCursor(null), null);
  assert.equal(decodeCursor(""), null);
});

test("a cursor this API did not return is refused", () => {
  for (const cursor of ["%%%", `${encodeCursor("ab-2")}==`, "ab 2"]) {
    assert.throws(() => decodeCursor(cursor), badRequest, cursor);
  }
});

test("pageOf shows one page and points at its last row when more rows follow", () => {
  assert.deepEqual(pageOf(["a", "b", "c"], 2, key => key), { shown: ["a", "b"], nextCursor: encodeCursor("b") });
  assert.deepEqual(pageOf([4, 9, 12], 1, String), { shown: [4], nextCursor: encodeCursor("4") });
});

test("pageOf ends without a cursor when the rows fit the page", () => {
  assert.deepEqual(pageOf(["a", "b"], 2, key => key), { shown: ["a", "b"], nextCursor: null });
  assert.deepEqual(pageOf<string>([], 2, key => key), { shown: [], nextCursor: null });
});
