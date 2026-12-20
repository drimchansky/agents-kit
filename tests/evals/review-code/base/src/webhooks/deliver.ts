import type { Deps } from "../deps.ts";
import * as webhooks from "../repositories/webhooks.ts";
import { SIGNATURE_HEADER, sign } from "./sign.ts";

export const FAILURE_THRESHOLD = 5;
export const DISABLE_MINUTES = 15;

const TIMEOUT_MS = 10_000;

export type DeliveryOutcome = "delivered" | "skipped";

export class DeliveryFailed extends Error {
  readonly responseStatus: number | null;

  constructor(message: string, responseStatus: number | null) {
    super(message);
    this.name = "DeliveryFailed";
    this.responseStatus = responseStatus;
  }
}

async function post(deps: Pick<Deps, "fetch">, url: string, headers: Record<string, string>, body: string): Promise<number | null> {
  try {
    const response = await deps.fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "manual" });
    return response.status;
  } catch {
    return null;
  }
}

export async function deliverWebhook(
  deps: Pick<Deps, "db" | "fetch" | "clock">,
  deliveryId: string,
  lastAttempt = false,
): Promise<DeliveryOutcome> {
  const delivery = await webhooks.findDelivery(deps.db, deliveryId);
  if (!delivery || delivery.status !== "pending") return "skipped";
  const subscription = await webhooks.findSubscription(deps.db, delivery.subscriptionId);
  if (!subscription) return "skipped";

  const now = deps.clock();
  const statusAfterFailure = lastAttempt ? "abandoned" : "pending";
  if (subscription.disabledUntil !== null && new Date(subscription.disabledUntil) > now) {
    if (lastAttempt) await webhooks.recordAttempt(deps.db, delivery.id, statusAfterFailure, null, now);
    throw new DeliveryFailed(`deliveries to ${subscription.url} are paused until ${subscription.disabledUntil}`, null);
  }

  const body = JSON.stringify({ id: delivery.id, event: delivery.event, data: delivery.payload });
  const timestamp = Math.floor(now.getTime() / 1000);
  const status = await post(
    deps,
    subscription.url,
    { "content-type": "application/json", [SIGNATURE_HEADER]: sign(subscription.secret, timestamp, body) },
    body,
  );

  if (status !== null && status >= 200 && status < 300) {
    await webhooks.recordAttempt(deps.db, delivery.id, "delivered", status, now);
    await webhooks.recordSuccess(deps.db, subscription.id);
    return "delivered";
  }

  await webhooks.recordAttempt(deps.db, delivery.id, statusAfterFailure, status, now);
  await webhooks.recordFailure(deps.db, subscription.id, FAILURE_THRESHOLD, new Date(now.getTime() + DISABLE_MINUTES * 60_000));
  throw new DeliveryFailed(`${subscription.url} answered ${status ?? "nothing"}`, status);
}
