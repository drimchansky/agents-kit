import type { Deps } from "../deps.ts";
import { AppError } from "../domain/errors.ts";
import type { SupplierItem } from "./client.ts";

export const MAX_SUPPLIER_CHECKS = 2000;

export async function lookupOrSkip(
  deps: Pick<Deps, "suppliers" | "log">,
  supplierSkus: readonly (string | null)[],
  skippedEvent: string,
): Promise<Map<string, SupplierItem> | null> {
  if (!deps.suppliers) return null;
  const skus = [...new Set(supplierSkus.filter((sku): sku is string => sku !== null))];
  if (skus.length > MAX_SUPPLIER_CHECKS) return null;
  try {
    return await deps.suppliers.lookup(skus);
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== "supplier_unavailable") throw error;
    deps.log(skippedEvent, { reason: error.message });
    return null;
  }
}
