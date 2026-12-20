import type { Deps } from "../../deps.ts";
import { AppError } from "../../domain/errors.ts";
import type { WebhookSubscription } from "../../domain/types.ts";
import * as webhooks from "../../repositories/webhooks.ts";
import { EVENTS, isEventName } from "../../webhooks/events.ts";
import { newSecret } from "../../webhooks/sign.ts";
import { jsonBody } from "../params.ts";
import type { Handler } from "../router.ts";
import { requireWarehouse } from "./warehouse.ts";

const MAX_URL = 2000;

function targetUrl(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > MAX_URL) throw new AppError("bad_request", "url must be an https URL");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError("bad_request", "url must be an https URL");
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") {
    throw new AppError("bad_request", "url must be an https URL without credentials");
  }
  return url.toString();
}

function eventList(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0 || !raw.every(isEventName)) {
    throw new AppError("bad_request", `events must list one or more of: ${EVENTS.join(", ")}`);
  }
  return [...new Set(raw)];
}

export function createWebhook(deps: Pick<Deps, "db" | "newId">): Handler {
  return async request => {
    const body = jsonBody(request);
    const url = targetUrl(body.url);
    const events = eventList(body.events);
    const warehouse = await requireWarehouse(deps, request.params.code);
    const subscription: WebhookSubscription = {
      id: deps.newId(),
      warehouseId: warehouse.id,
      url,
      secret: newSecret(),
      events,
      failureCount: 0,
      disabledUntil: null,
    };
    await webhooks.insertSubscription(deps.db, subscription);
    return { status: 201, body: { id: subscription.id, url, events, secret: subscription.secret } };
  };
}
