import type { Deps } from "../deps.ts";
import * as transfers from "../repositories/transfers.ts";
import { returnToSource } from "./service.ts";

export const SWEEP_BATCH = 20;
export const SWEEP_EVERY_MS = 60_000;

export async function returnOverdueTransfers(deps: Deps, limit: number = SWEEP_BATCH): Promise<number> {
  const overdue = await transfers.claimOverdue(deps.db, deps.clock(), limit);
  let returned = 0;
  for (const transfer of overdue) {
    try {
      await deps.db.transaction(tx => returnToSource(tx, deps, transfer));
      returned += 1;
    } catch (error) {
      deps.log("transfer.return_failed", { id: transfer.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return returned;
}
