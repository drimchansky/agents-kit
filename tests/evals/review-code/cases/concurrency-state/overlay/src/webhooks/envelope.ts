import type { WebhookDelivery } from "../domain/types.ts";

export interface Envelope {
  readonly body: string;
  readonly timestamp: number;
}

export function envelopeOf(delivery: WebhookDelivery): Envelope {
  const occurredAt = new Date(delivery.createdAt);
  return {
    body: JSON.stringify({ id: delivery.id, event: delivery.event, occurredAt: occurredAt.toISOString(), data: delivery.payload }),
    timestamp: Math.floor(occurredAt.getTime() / 1000),
  };
}
