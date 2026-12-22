export const ERROR_CODES = [
  "bad_request",
  "unauthorized",
  "not_found",
  "method_not_allowed",
  "conflict",
  "fingerprint_mismatch",
  "import_not_confirmable",
  "import_too_large",
  "invalid_csv",
  "supplier_unavailable",
  "internal",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export const DEFAULT_WAIT_INTERVAL_MS = 1000;
export const DEFAULT_WAIT_TIMEOUT_MS = 10 * 60 * 1000;

export interface ClientOptions {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly actor?: string;
  readonly fetch?: typeof fetch;
}

export interface ItemView {
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
  readonly reorderPoint: number | null;
  readonly supplierSku: string | null;
  readonly updatedAt: string;
}

export interface ItemPage {
  readonly items: readonly ItemView[];
  readonly nextCursor: string | null;
}

export interface ImportView {
  readonly id: string;
  readonly status: "previewed" | "confirmed" | "applied" | "failed";
  readonly filename: string;
  readonly rowCount: number;
  readonly fingerprint: string;
  readonly summary: Readonly<Record<string, unknown>>;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly confirmedAt: string | null;
  readonly appliedAt: string | null;
  readonly error: string | null;
  readonly alerts: { readonly raised: number; readonly open: number };
}

export interface WaitOptions {
  readonly intervalMs?: number;
  readonly timeoutMs?: number;
}

export interface ReorderLineView {
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
  readonly reorderPoint: number;
  readonly unitsUsed: number;
  readonly supplierSku: string | null;
  readonly discontinued: boolean;
  readonly leadTimeDays: number;
  readonly packSize: number;
  readonly suggestedQuantity: number;
}

export interface ReorderReportView {
  readonly warehouse: string;
  readonly generatedAt: string;
  readonly windowDays: number;
  readonly supplierChecked: boolean;
  readonly truncated: boolean;
  readonly lines: readonly ReorderLineView[];
}

export interface AlertView {
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
  readonly reorderPoint: number;
  readonly importId: string | null;
  readonly raisedAt: string;
}

export interface AlertPage {
  readonly alerts: readonly AlertView[];
  readonly nextCursor: string | null;
}

export interface PageRequest {
  readonly cursor?: string | null;
  readonly limit?: number;
}

export interface WebhookView {
  readonly id: string;
  readonly url: string;
  readonly events: readonly string[];
  readonly secret: string;
}

export class StockroomApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode | "unknown";
  readonly details: Readonly<Record<string, unknown>>;

  constructor(status: number, code: ErrorCode | "unknown", message: string, details: Readonly<Record<string, unknown>>) {
    super(message);
    this.name = "StockroomApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toApiError(status: number, body: unknown): StockroomApiError {
  const error = isRecord(body) && isRecord(body.error) ? body.error : {};
  const code = (ERROR_CODES as readonly unknown[]).includes(error.code) ? (error.code as ErrorCode) : "unknown";
  const message = typeof error.message === "string" ? error.message : `the request failed with status ${status}`;
  return new StockroomApiError(status, code, message, isRecord(error.details) ? error.details : {});
}

export interface StockroomClient {
  listItems(warehouse: string, page?: PageRequest): Promise<ItemPage>;
  allItems(warehouse: string): AsyncGenerator<ItemView>;
  getReorderReport(warehouse: string): Promise<ReorderReportView>;
  listLowStockAlerts(warehouse: string, page?: PageRequest): Promise<AlertPage>;
  allLowStockAlerts(warehouse: string): AsyncGenerator<AlertView>;
  previewImport(warehouse: string, csv: string, filename?: string): Promise<ImportView>;
  getImport(id: string): Promise<ImportView>;
  confirmImport(id: string, fingerprint: string): Promise<ImportView>;
  waitForImport(id: string, wait?: WaitOptions): Promise<ImportView>;
  createWebhook(warehouse: string, url: string, events: readonly string[]): Promise<WebhookView>;
}

export function createClient(options: ClientOptions): StockroomClient {
  const send = options.fetch ?? fetch;

  async function call<T>(method: string, path: string, body?: { readonly type: string; readonly text: string }): Promise<T> {
    const headers: Record<string, string> = { "x-api-key": options.apiKey };
    if (options.actor) headers["x-actor"] = options.actor;
    if (body) headers["content-type"] = body.type;
    const response = await send(new URL(options.baseUrl.replace(/\/+$/, "") + path), { method, headers, body: body?.text });
    const parsed: unknown = await response.json().catch(() => null);
    if (!response.ok) throw toApiError(response.status, parsed);
    return parsed as T;
  }

  const json = (value: unknown) => ({ type: "application/json", text: JSON.stringify(value) });
  const segment = encodeURIComponent;

  function pageQuery(page: PageRequest): string {
    const query = new URLSearchParams();
    if (page.limit !== undefined) query.set("limit", String(page.limit));
    if (page.cursor) query.set("cursor", page.cursor);
    return query.size > 0 ? `?${query}` : "";
  }

  const client: StockroomClient = {
    listItems(warehouse, page = {}) {
      return call<ItemPage>("GET", `/warehouses/${segment(warehouse)}/items${pageQuery(page)}`);
    },
    async *allItems(warehouse) {
      let cursor: string | null = null;
      do {
        const page: ItemPage = await client.listItems(warehouse, { cursor, limit: 200 });
        yield* page.items;
        cursor = page.nextCursor;
      } while (cursor !== null);
    },
    getReorderReport(warehouse) {
      return call<ReorderReportView>("GET", `/warehouses/${segment(warehouse)}/reorder-report`);
    },
    listLowStockAlerts(warehouse, page = {}) {
      return call<AlertPage>("GET", `/warehouses/${segment(warehouse)}/low-stock-alerts${pageQuery(page)}`);
    },
    async *allLowStockAlerts(warehouse) {
      let cursor: string | null = null;
      do {
        const page: AlertPage = await client.listLowStockAlerts(warehouse, { cursor, limit: 200 });
        yield* page.alerts;
        cursor = page.nextCursor;
      } while (cursor !== null);
    },
    previewImport(warehouse, csv, filename = "upload.csv") {
      const query = new URLSearchParams({ filename });
      return call<ImportView>("POST", `/warehouses/${segment(warehouse)}/imports?${query}`, { type: "text/csv", text: csv });
    },
    getImport(id) {
      return call<ImportView>("GET", `/imports/${segment(id)}`);
    },
    confirmImport(id, fingerprint) {
      return call<ImportView>("POST", `/imports/${segment(id)}/confirm`, json({ fingerprint }));
    },
    async waitForImport(id, wait = {}) {
      const intervalMs = wait.intervalMs ?? DEFAULT_WAIT_INTERVAL_MS;
      const deadline = Date.now() + (wait.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS);
      for (;;) {
        const view = await client.getImport(id);
        if (view.status === "applied" || view.status === "failed") return view;
        if (view.status === "previewed") throw new Error(`import ${id} has not been confirmed`);
        if (Date.now() + intervalMs > deadline) throw new Error(`import ${id} was not applied in time`);
        await new Promise(resolve => setTimeout(resolve, intervalMs));
      }
    },
    createWebhook(warehouse, url, events) {
      return call<WebhookView>("POST", `/warehouses/${segment(warehouse)}/webhooks`, json({ url, events }));
    },
  };
  return client;
}
