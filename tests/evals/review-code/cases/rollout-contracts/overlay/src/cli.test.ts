import assert from "node:assert/strict";
import { test } from "node:test";
import { USAGE, readCommand } from "./cli.ts";

test("reads each command", () => {
  assert.deepEqual(readCommand(["migrate"]), { name: "migrate", to: null });
  assert.deepEqual(readCommand(["rollback"]), { name: "rollback" });
  assert.deepEqual(readCommand(["place-stock"]), { name: "place-stock" });
  assert.deepEqual(readCommand(["serve"]), { name: "serve" });
  assert.deepEqual(readCommand(["work"]), { name: "work" });
});

test("migrate takes a target version", () => {
  assert.deepEqual(readCommand(["migrate", "--to", "008"]), { name: "migrate", to: "008" });
});

test("migrate refuses a target that is not a three-digit version", () => {
  assert.throws(() => readCommand(["migrate", "--to", "8"]), /three-digit migration version such as 008, not 8/);
  assert.throws(() => readCommand(["migrate", "--to", "latest"]), /not latest/);
});

test("refuses a missing target, an unknown option, and extra arguments", () => {
  for (const args of [["migrate", "--to"], ["migrate", "--down", "008"], ["migrate", "--to", "008", "--to", "009"], ["rollback", "2"], ["serve", "--port", "80"]]) {
    assert.throws(() => readCommand(args), (error: unknown) => error instanceof Error && error.message === USAGE, args.join(" "));
  }
});

test("refuses an unknown or missing command with the usage line", () => {
  assert.throws(() => readCommand(["seed"]), (error: unknown) => error instanceof Error && error.message === USAGE);
  assert.throws(() => readCommand([]), (error: unknown) => error instanceof Error && error.message === USAGE);
  assert.match(USAGE, /migrate \[--to <version>\] \| rollback \| place-stock \| serve \| work$/);
});
