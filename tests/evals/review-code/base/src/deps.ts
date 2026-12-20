import type { Db } from "./db/handle.ts";
import type { SupplierClient } from "./suppliers/client.ts";

export type Logger = (event: string, fields?: Readonly<Record<string, unknown>>) => void;

export interface Deps {
  readonly db: Db;
  readonly suppliers: SupplierClient | null;
  readonly clock: () => Date;
  readonly newId: () => string;
  readonly fetch: typeof fetch;
  readonly log: Logger;
}
