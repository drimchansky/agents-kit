export interface Warehouse {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly stockVersion: number;
}

export interface Item {
  readonly id: string;
  readonly warehouseId: string;
  readonly sku: string;
  readonly skuKey: string;
  readonly name: string;
  readonly quantity: number;
  readonly reorderPoint: number | null;
  readonly supplierSku: string | null;
  readonly updatedAt: string;
}

export interface LowStockAlert {
  readonly id: string;
  readonly sku: string;
  readonly skuKey: string;
  readonly name: string;
  readonly quantity: number;
  readonly reorderPoint: number;
  readonly importId: string | null;
  readonly raisedAt: string;
}

export type ImportStatus = "previewed" | "confirmed" | "applied" | "failed";
export type RowAction = "create" | "update" | "unchanged";
export type WarningCode = "discontinued" | "large_drop";

export interface ImportWarning {
  readonly line: number;
  readonly code: WarningCode;
  readonly message: string;
}

export interface ImportSummary {
  readonly rows: number;
  readonly creates: number;
  readonly updates: number;
  readonly unchanged: number;
  readonly unitsAdded: number;
  readonly unitsRemoved: number;
  readonly supplierChecked: boolean;
  readonly warnings: readonly ImportWarning[];
  readonly warningsOmitted: number;
}

export interface ImportRow {
  readonly line: number;
  readonly sku: string;
  readonly skuKey: string;
  readonly name: string;
  readonly quantity: number;
  readonly reorderPoint: number | null;
  readonly supplierSku: string | null;
  readonly action: RowAction;
}

export interface ImportRecord {
  readonly id: string;
  readonly warehouseId: string;
  readonly status: ImportStatus;
  readonly filename: string;
  readonly rowCount: number;
  readonly fingerprint: string;
  readonly baseStockVersion: number;
  readonly summary: ImportSummary;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly confirmedAt: string | null;
  readonly appliedAt: string | null;
  readonly error: string | null;
}

export type JobStatus = "queued" | "running" | "done" | "dead";

export interface Job {
  readonly id: string;
  readonly kind: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly status: JobStatus;
  readonly attempts: number;
  readonly runAt: string;
  readonly lockedBy: string | null;
  readonly lockedUntil: string | null;
}

export interface WebhookSubscription {
  readonly id: string;
  readonly warehouseId: string;
  readonly url: string;
  readonly secret: string;
  readonly events: readonly string[];
  readonly failureCount: number;
  readonly disabledUntil: string | null;
}

export type DeliveryStatus = "pending" | "delivered" | "abandoned";

export interface WebhookDelivery {
  readonly id: string;
  readonly subscriptionId: string;
  readonly event: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly status: DeliveryStatus;
  readonly attempts: number;
}
