import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import { LIST_PAGE, decodeCursor, encodeCursor, flagParam, pageOf, pageParams } from "./params.ts";

function badRequest(work: () => unknown): string {
  try {
    work();
  } catch (error) {
    if (error instanceof AppError && error.code === "bad_request") return error.message;
    throw error;
  }
  throw new Error("the value was accepted");
}

test("pageParams defaults to 50 rows from the start", () => {
  assert.deepEqual(pageParams(new URLSearchParams()), { limit: 50, after: null });
  assert.deepEqual(pageParams(new URLSearchParams("limit=")), { limit: 50, after: null });
});

test("pageParams reads a limit and a cursor", () => {
  assert.deepEqual(pageParams(new URLSearchParams(`limit=100&cursor=${encodeCursor("a-01")}`)), { limit: 100, after: "a-01" });
  assert.deepEqual(pageParams(new URLSearchParams("limit=1")), { limit: 1, after: null });
});

test("pageParams refuses a limit outside 1 to 100 and a cursor it did not issue", () => {
  assert.deepEqual(LIST_PAGE, { min: 1, max: 100, fallback: 50 });
  for (const query of ["limit=0", "limit=101", "limit=-1", "limit=2.5", "limit=all"]) {
    assert.equal(badRequest(() => pageParams(new URLSearchParams(query))), "limit must be a whole number from 1 to 100", query);
  }
  assert.equal(badRequest(() => pageParams(new URLSearchParams("cursor=%%%"))), "cursor is not one this API returned");
});

test("pageOf shows the first rows and a cursor from the last shown row when more follow", () => {
  assert.deepEqual(pageOf(["a", "b", "c"], 2, row => row.toUpperCase()), { shown: ["a", "b"], nextCursor: encodeCursor("B") });
  assert.deepEqual(pageOf(["a", "b"], 2, row => row), { shown: ["a", "b"], nextCursor: null });
  assert.deepEqual(pageOf([], 2, row => row), { shown: [], nextCursor: null });
  assert.equal(decodeCursor(pageOf(["x", "y"], 1, row => row).nextCursor), "x");
});

test("flagParam reads true and false and refuses anything else", () => {
  assert.equal(flagParam(new URLSearchParams(), "archived"), false);
  assert.equal(flagParam(new URLSearchParams("archived="), "archived"), false);
  assert.equal(flagParam(new URLSearchParams("archived=false"), "archived"), false);
  assert.equal(flagParam(new URLSearchParams("archived=true"), "archived"), true);
  assert.equal(badRequest(() => flagParam(new URLSearchParams("archived=yes"), "archived")), "archived must be true or false");
});
