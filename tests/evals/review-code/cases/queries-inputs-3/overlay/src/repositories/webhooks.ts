import { insertMany } from "../db/bulk.ts";
import type { Db } from "../db/handle.ts";
import { isoOrNull, one } from "../db/handle.ts";
import type { DeliveryStatus, WebhookDelivery, WebhookSubscription } from "../domain/types.ts";

const SUBSCRIPTION_COLUMNS = "id, warehouse_id, url, secret, events, failure_count, disabled_until";
const DELIVERY_COLUMNS = "id, subscription_id, event, payload, status, attempts";
const DELIVERY_WRITE_COLUMNS = ["id", "subscription_id", "event", "payload"] as const;

export type NewDelivery = Pick<WebhookDelivery, "id" | "subscriptionId" | "event" | "payload">;

interface SubscriptionRow {
  readonly id: string;
  readonly warehouse_id: string;
  readonly url: string;
  readonly secret: string;
  readonly events: string[];
  readonly failure_count: number;
  readonly disabled_until: Date | string | null;
}

interface DeliveryRow {
  readonly id: string;
  readonly subscription_id: string;
  readonly event: string;
  readonly payload: Record<string, unknown>;
  readonly status: DeliveryStatus;
  readonly attempts: number;
}

function toSubscription(row: SubscriptionRow): WebhookSubscription {
  return {
    id: row.id,
    warehouseId: row.warehouse_id,
    url: row.url,
    secret: row.secret,
    events: row.events,
    failureCount: row.failure_count,
    disabledUntil: isoOrNull(row.disabled_until),
  };
}

function toDelivery(row: DeliveryRow): WebhookDelivery {
  return {
    id: row.id,
    subscriptionId: row.subscription_id,
    event: row.event,
    payload: row.payload,
    status: row.status,
    attempts: row.attempts,
  };
}

export async function insertSubscription(db: Db, subscription: WebhookSubscription): Promise<void> {
  await db.query("INSERT INTO webhook_subscriptions (id, warehouse_id, url, secret, events) VALUES ($1, $2, $3, $4, $5)", [
    subscription.id,
    subscription.warehouseId,
    subscription.url,
    subscription.secret,
    subscription.events,
  ]);
}

export async function listForEvent(db: Db, warehouseId: string, event: string): Promise<WebhookSubscription[]> {
  const result = await db.query<SubscriptionRow>(
    `SELECT ${SUBSCRIPTION_COLUMNS} FROM webhook_subscriptions WHERE warehouse_id = $1 AND $2 = ANY(events) ORDER BY id`,
    [warehouseId, event],
  );
  return result.rows.map(toSubscription);
}

export async function findSubscription(db: Db, id: string): Promise<WebhookSubscription | null> {
  const row = await one<SubscriptionRow>(db, `SELECT ${SUBSCRIPTION_COLUMNS} FROM webhook_subscriptions WHERE id = $1`, [id]);
  return row ? toSubscription(row) : null;
}

export async function insertDelivery(db: Db, delivery: NewDelivery): Promise<void> {
  await db.query("INSERT INTO webhook_deliveries (id, subscription_id, event, payload) VALUES ($1, $2, $3, $4)", [
    delivery.id,
    delivery.subscriptionId,
    delivery.event,
    JSON.stringify(delivery.payload),
  ]);
}

export async function insertDeliveries(db: Db, deliveries: readonly NewDelivery[]): Promise<number> {
  return insertMany(db, deliveries, {
    table: "webhook_deliveries",
    columns: DELIVERY_WRITE_COLUMNS,
    values: delivery => [delivery.id, delivery.subscriptionId, delivery.event, JSON.stringify(delivery.payload)],
  });
}

export async function findDelivery(db: Db, id: string): Promise<WebhookDelivery | null> {
  const row = await one<DeliveryRow>(db, `SELECT ${DELIVERY_COLUMNS} FROM webhook_deliveries WHERE id = $1`, [id]);
  return row ? toDelivery(row) : null;
}

export async function recordAttempt(db: Db, id: string, status: DeliveryStatus, responseStatus: number | null, at: Date): Promise<void> {
  await db.query(
    "UPDATE webhook_deliveries SET attempts = attempts + 1, status = $2, response_status = $3, " +
      "delivered_at = CASE WHEN $2 = 'delivered' THEN $4::timestamptz ELSE delivered_at END WHERE id = $1",
    [id, status, responseStatus, at],
  );
}

export async function recordSuccess(db: Db, subscriptionId: string): Promise<void> {
  await db.query("UPDATE webhook_subscriptions SET failure_count = 0, disabled_until = NULL WHERE id = $1", [subscriptionId]);
}

export async function recordFailure(db: Db, subscriptionId: string, threshold: number, disabledUntil: Date): Promise<void> {
  await db.query(
    "UPDATE webhook_subscriptions SET failure_count = failure_count + 1, " +
      "disabled_until = CASE WHEN failure_count + 1 >= $2 THEN $3::timestamptz ELSE disabled_until END WHERE id = $1",
    [subscriptionId, threshold, disabledUntil],
  );
}
