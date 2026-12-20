import type { Deps } from "../../deps.ts";
import { buildReorderReport } from "../../reorder/report.ts";
import type { Handler } from "../router.ts";
import { requireWarehouse } from "./warehouse.ts";

export function reorderReport(deps: Pick<Deps, "db" | "suppliers" | "clock" | "log">): Handler {
  return async request => {
    const warehouse = await requireWarehouse(deps, request.params.code);
    return { status: 200, body: await buildReorderReport(deps, warehouse) };
  };
}
