import type { Db } from "../db/handle.ts";
import * as movements from "../repositories/movements.ts";
import { USAGE_WINDOW_DAYS } from "./suggest.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

export function windowStart(now: Date): Date {
  return new Date(now.getTime() - USAGE_WINDOW_DAYS * DAY_MS);
}

export async function unitsUsedByItem(db: Db, itemIds: readonly string[], since: Date): Promise<Map<string, number>> {
  const totals = await Promise.all(itemIds.map(itemId => movements.unitsRemovedSince(db, itemId, since)));
  return new Map(itemIds.map((itemId, index) => [itemId, totals[index]]));
}
