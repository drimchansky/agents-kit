import { hostname } from "node:os";

export interface Config {
  readonly port: number;
  readonly apiKeys: readonly string[];
  readonly databaseUrl: string;
  readonly dbAdapter: string;
  readonly supplierBaseUrl: string | null;
  readonly supplierToken: string | null;
  readonly workerId: string;
  readonly leaseSeconds: number;
  readonly pollMs: number;
}

type Env = Readonly<Record<string, string | undefined>>;

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function optional(env: Env, name: string): string | null {
  const value = env[name]?.trim();
  return value ? value : null;
}

function whole(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  return value;
}

export function readConfig(env: Env): Config {
  const apiKeys = required(env, "STOCKROOM_API_KEYS")
    .split(",")
    .map(key => key.trim())
    .filter(key => key !== "");
  if (apiKeys.some(key => key.length < 24)) throw new Error("each key in STOCKROOM_API_KEYS needs 24 or more characters");
  const supplierBaseUrl = optional(env, "SUPPLIER_BASE_URL");
  const supplierToken = optional(env, "SUPPLIER_TOKEN");
  if ((supplierBaseUrl === null) !== (supplierToken === null)) {
    throw new Error("SUPPLIER_BASE_URL and SUPPLIER_TOKEN are set together or not at all");
  }
  return {
    port: whole(env, "PORT", 8080, 1, 65535),
    apiKeys,
    databaseUrl: required(env, "DATABASE_URL"),
    dbAdapter: required(env, "STOCKROOM_DB_ADAPTER"),
    supplierBaseUrl,
    supplierToken,
    workerId: optional(env, "WORKER_ID") ?? `${hostname()}-${process.pid}`,
    leaseSeconds: whole(env, "JOB_LEASE_SECONDS", 120, 15, 3600),
    pollMs: whole(env, "JOB_POLL_MS", 1000, 100, 60_000),
  };
}
