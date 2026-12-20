import assert from "node:assert/strict";
import { test } from "node:test";
import { readConfig } from "./config.ts";

const BASE = {
  STOCKROOM_API_KEYS: `${"a".repeat(24)}, ${"b".repeat(32)}`,
  DATABASE_URL: "postgres://stockroom@localhost/stockroom",
  STOCKROOM_DB_ADAPTER: "./deploy/pg-adapter.js",
};

test("reads required settings and fills defaults", () => {
  const config = readConfig(BASE);
  assert.deepEqual(config.apiKeys, ["a".repeat(24), "b".repeat(32)]);
  assert.equal(config.port, 8080);
  assert.equal(config.leaseSeconds, 120);
  assert.equal(config.pollMs, 1000);
  assert.equal(config.supplierBaseUrl, null);
  assert.match(config.workerId, /-\d+$/);
});

test("reads overrides", () => {
  const config = readConfig({ ...BASE, PORT: "9000", JOB_LEASE_SECONDS: "300", WORKER_ID: "worker-7", SUPPLIER_BASE_URL: "https://catalogue.example", SUPPLIER_TOKEN: "tok" });
  assert.deepEqual(
    { port: config.port, lease: config.leaseSeconds, worker: config.workerId, supplier: config.supplierBaseUrl },
    { port: 9000, lease: 300, worker: "worker-7", supplier: "https://catalogue.example" },
  );
});

test("refuses missing, short, out-of-range, and half-set values", () => {
  assert.throws(() => readConfig({ ...BASE, DATABASE_URL: " " }), /DATABASE_URL is required/);
  assert.throws(() => readConfig({ ...BASE, STOCKROOM_API_KEYS: "short" }), /24 or more characters/);
  assert.throws(() => readConfig({ ...BASE, JOB_LEASE_SECONDS: "5" }), /JOB_LEASE_SECONDS must be a whole number from 15 to 3600/);
  assert.throws(() => readConfig({ ...BASE, PORT: "80.5" }), /PORT must be a whole number/);
  assert.throws(() => readConfig({ ...BASE, SUPPLIER_TOKEN: "tok" }), /set together/);
});
