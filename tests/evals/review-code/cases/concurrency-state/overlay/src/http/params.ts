import { AppError } from "../domain/errors.ts";
import type { HttpRequest } from "./router.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface IntRange {
  readonly min: number;
  readonly max: number;
  readonly fallback: number;
}

export function intParam(query: URLSearchParams, name: string, range: IntRange): number {
  const raw = query.get(name);
  if (raw === null || raw === "") return range.fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < range.min || value > range.max) {
    throw new AppError("bad_request", `${name} must be a whole number from ${range.min} to ${range.max}`);
  }
  return value;
}

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

export function idParam(raw: string, noun: string): string {
  if (!isUuid(raw)) throw new AppError("not_found", `${noun} ${raw} does not exist`);
  return raw.toLowerCase();
}

export function jsonBody(request: HttpRequest): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(request.body.toString("utf8"));
  } catch {
    throw new AppError("bad_request", "the body must be JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new AppError("bad_request", "the body must be a JSON object");
  }
  return value as Record<string, unknown>;
}

export function encodeCursor(key: string): string {
  return Buffer.from(key, "utf8").toString("base64url");
}

export function decodeCursor(cursor: string | null): string | null {
  if (cursor === null || cursor === "") return null;
  const key = Buffer.from(cursor, "base64url").toString("utf8");
  if (key === "" || encodeCursor(key) !== cursor) throw new AppError("bad_request", "cursor is not one this API returned");
  return key;
}
