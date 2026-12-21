import type { Db } from "../db/handle.ts";
import type { Deps } from "../deps.ts";
import * as jobs from "../repositories/jobs.ts";
import * as webhooks from "../repositories/webhooks.ts";

export const EVENTS = ["import.applied", "import.failed", "item.low_stock"] as const;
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

export async function emitMany(
  tx: Db,
  deps: Pick<Deps, "newId" | "clock">,
  warehouseId: string,
  event: EventName,
  payloads: readonly Readonly<Record<string, unknown>>[],
): Promise<number> {
  if (payloads.length === 0) return 0;
  const subscriptions = await webhooks.listForEvent(tx, warehouseId, event);
  if (subscriptions.length === 0) return 0;
  const now = deps.clock();
  const deliveries = payloads.flatMap(payload =>
    subscriptions.map(subscription => ({ id: deps.newId(), subscriptionId: subscription.id, event, payload })),
  );
  await webhooks.insertDeliveries(tx, deliveries);
  await jobs.enqueueMany(
    tx,
    deliveries.map(delivery => ({ id: deps.newId(), kind: "deliver_webhook", payload: { deliveryId: delivery.id }, runAt: now })),
  );
  return deliveries.length;
}
