import type { Deps } from "../deps.ts";
import { applyImport } from "../imports/service.ts";
import { dispatchTransfer, receiveTransfer } from "../transfers/service.ts";
import { deliverWebhook } from "../webhooks/deliver.ts";
import type { JobHandler } from "./worker.ts";
import { MAX_ATTEMPTS } from "./worker.ts";

function textField(payload: Readonly<Record<string, unknown>>, name: string): string {
  const value = payload[name];
  if (typeof value !== "string" || value === "") throw new Error(`the job payload needs "${name}"`);
  return value;
}

export function jobHandlers(deps: Deps): Record<string, JobHandler> {
  return {
    apply_import: async job => {
      await applyImport(deps, textField(job.payload, "importId"));
    },
    deliver_webhook: async job => {
      await deliverWebhook(deps, textField(job.payload, "deliveryId"), job.attempts >= MAX_ATTEMPTS);
    },
    dispatch_transfer: async job => {
      await dispatchTransfer(deps, textField(job.payload, "transferId"));
    },
    receive_transfer: async job => {
      await receiveTransfer(deps, textField(job.payload, "transferId"));
    },
  };
}
