import { AppError } from "../domain/errors.ts";

export const LOOKUP_BATCH = 100;

const TIMEOUT_MS = 5000;

export interface SupplierItem {
  readonly sku: string;
  readonly name: string;
  readonly discontinued: boolean;
  readonly packSize: number | null;
  readonly leadTimeDays: number | null;
}

export interface SupplierClient {
  lookup(skus: readonly string[]): Promise<Map<string, SupplierItem>>;
}

export interface SupplierOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly fetch: typeof fetch;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function wholeNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function toSupplierItem(raw: unknown): SupplierItem | null {
  if (!isRecord(raw) || typeof raw.sku !== "string" || typeof raw.name !== "string") return null;
  return {
    sku: raw.sku,
    name: raw.name,
    discontinued: raw.discontinued === true,
    packSize: wholeNumber(raw.packSize),
    leadTimeDays: wholeNumber(raw.leadTimeDays),
  };
}

export function createSupplierClient(options: SupplierOptions): SupplierClient {
  async function lookupBatch(skus: readonly string[]): Promise<SupplierItem[]> {
    let response: Response;
    try {
      response = await options.fetch(new URL(options.baseUrl.replace(/\/+$/, "") + "/v2/items/lookup"), {
        method: "POST",
        headers: { authorization: `Bearer ${options.token}`, "content-type": "application/json" },
        body: JSON.stringify({ skus }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new AppError("supplier_unavailable", "the supplier catalogue did not answer", { cause: String(error) });
    }
    if (!response.ok) {
      throw new AppError("supplier_unavailable", `the supplier catalogue answered ${response.status}`, { status: response.status });
    }
    const body: unknown = await response.json().catch(() => null);
    if (!isRecord(body) || !Array.isArray(body.items)) {
      throw new AppError("supplier_unavailable", "the supplier catalogue sent an answer that cannot be read");
    }
    return body.items.map(toSupplierItem).filter((item): item is SupplierItem => item !== null);
  }

  return {
    async lookup(skus) {
      const found = new Map<string, SupplierItem>();
      const unique = [...new Set(skus)];
      for (let start = 0; start < unique.length; start += LOOKUP_BATCH) {
        for (const item of await lookupBatch(unique.slice(start, start + LOOKUP_BATCH))) found.set(item.sku, item);
      }
      return found;
    },
  };
}
