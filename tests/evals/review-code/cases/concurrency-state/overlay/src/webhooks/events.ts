import type { Db } from "../db/handle.ts";
import type { Deps } from "../deps.ts";
import * as jobs from "../repositories/jobs.ts";
import * as webhooks from "../repositories/webhooks.ts";

export const EVENTS = [
  "import.applied",
  "import.failed",
  "transfer.dispatched",
  "transfer.received",
  "transfer.returned",
  "transfer.cancelled",
  "transfer.failed",
] as const;
export type EventName = (typeof EVENTS)[number];

export function isEventName(value: unknown): value is EventName {
  return typeof value === "string" && (EVENTS as readonly string[]).includes(value);
}

export async function emit(
  tx: Db,
  deps: Pick<Deps, "newId" | "clock">,
  warehouseId: string,
  event: EventName,
  payload: Readonly<Record<string, unknown>>,
): Promise<number> {
  const subscriptions = await webhooks.listForEvent(tx, warehouseId, event);
  const now = deps.clock();
  for (const subscription of subscriptions) {
    const deliveryId = deps.newId();
    await webhooks.insertDelivery(tx, { id: deliveryId, subscriptionId: subscription.id, event, payload });
    await jobs.enqueue(tx, { id: deps.newId(), kind: "deliver_webhook", payload: { deliveryId }, runAt: now });
  }
  return subscriptions.length;
}
