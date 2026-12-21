import { AppError } from "../domain/errors.ts";
import type { HttpRequest } from "./router.ts";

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

export const PAGE_LIMIT: IntRange = { min: 1, max: 200, fallback: 50 };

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

export interface Page<T> {
  readonly shown: readonly T[];
  readonly nextCursor: string | null;
}

export function pageOf<T>(rows: readonly T[], limit: number, keyOf: (row: T) => string): Page<T> {
  const shown = rows.slice(0, limit);
  const nextCursor = rows.length > limit ? encodeCursor(keyOf(shown[shown.length - 1])) : null;
  return { shown, nextCursor };
}
