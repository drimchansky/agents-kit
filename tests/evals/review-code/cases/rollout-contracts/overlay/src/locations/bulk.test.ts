import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCsv } from "../csv/parse.ts";
import { AppError } from "../domain/errors.ts";
import { FakeDb } from "../testing/fake-db.ts";
import { WAREHOUSE, testDeps } from "../testing/fixtures.ts";
import { MAX_BULK_LOCATIONS, createLocations, readLocations } from "./bulk.ts";

function refusal(text: string): AppError {
  try {
    readLocations(parseCsv(text));
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("the file was accepted");
}

test("reads codes and kinds, and a blank kind as storage", () => {
  assert.deepEqual(readLocations(parseCsv("Kind,Code\nquarantine,Q-1\n, A-01 \n")), [
    { code: "Q-1", kind: "quarantine" },
    { code: "A-01", kind: "storage" },
  ]);
  assert.deepEqual(readLocations(parseCsv("code\nA-01\n")), [{ code: "A-01", kind: "storage" }]);
});

test("reports bad codes, bad kinds, and repeated codes together", () => {
  const error = refusal("code,kind\nA-01,\n,storage\nA 02,\nB-01,returns\na-01,quarantine\n");
  assert.equal(error.code, "invalid_csv");
  assert.equal(error.details.total, 4);
  assert.deepEqual(error.details.problems, [
    { line: 3, message: "code is required" },
    { line: 4, message: 'code must be 1 to 32 letters, digits, ".", "_", or "-"' },
    { line: 5, message: "kind must be one of: storage, quarantine" },
    { line: 6, message: "code a-01 already appears on line 2" },
  ]);
});

test("refuses a row with more cells than the header", () => {
  const error = refusal("code\nA-01\nA-02,quarantine\n");
  assert.equal(error.code, "invalid_csv");
  assert.deepEqual(error.details, { problems: [{ line: 3, message: "the row has 2 cells but the header has 1" }], total: 1 });
});

test("reports a row with more cells than the header once, whatever else is wrong with it", () => {
  const error = refusal("code\nA-01\nB 01,\n");
  assert.deepEqual(error.details, { problems: [{ line: 3, message: "the row has 2 cells but the header has 1" }], total: 1 });
});

test("refuses unknown and missing columns, an empty list, and a list that is too long", () => {
  assert.deepEqual(refusal("code,zone\nA-01,north\n").details, { unknown: ["zone"] });
  assert.deepEqual(refusal("kind\nstorage\n").details, { missing: ["code"] });
  assert.match(refusal("code\n").message, /no rows/);
  const lines = Array.from({ length: MAX_BULK_LOCATIONS + 1 }, (_, index) => `B-${index}`);
  const large = refusal(`code\n${lines.join("\n")}\n`);
  assert.equal(large.code, "import_too_large");
  assert.equal(large.message, "a location file holds at most 2000 rows");
});

test("creates the new codes in one statement and counts the ones that already exist", async () => {
  const db = new FakeDb().on(/^INSERT INTO locations /, () => 2);
  const result = await createLocations(testDeps(db), WAREHOUSE, "code,kind\nA-01,\nA-02,\nMAIN,\n");
  assert.deepEqual(result, { created: 2, existing: 1 });
  assert.deepEqual(
    db.calls.map(call => call.text.split(" ").slice(0, 3).join(" ")),
    ["BEGIN", "INSERT INTO locations", "COMMIT"],
  );
  assert.match(db.calls[1].text, /ON CONFLICT \(warehouse_id, code_key\) DO NOTHING$/);
  assert.deepEqual(db.calls[1].params.slice(14, 19), ["id-3", WAREHOUSE.id, "MAIN", "main", "storage"]);
});

test("writes nothing when a row cannot be read", async () => {
  const db = new FakeDb();
  await assert.rejects(createLocations(testDeps(db), WAREHOUSE, "code\nA-01\nA-01\n"), (error: unknown) => error instanceof AppError && error.code === "invalid_csv");
  assert.equal(db.calls.length, 0);
});
