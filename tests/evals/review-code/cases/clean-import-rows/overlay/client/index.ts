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
  readonly supplierSku: string | null;
  readonly updatedAt: string;
}

export interface ItemPage {
  readonly items: readonly ItemView[];
  readonly nextCursor: string | null;
}

export interface PageRequest {
  readonly cursor?: string | null;
  readonly limit?: number;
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
}

export interface ImportRowView {
  readonly line: number;
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
  readonly supplierSku: string | null;
  readonly action: "create" | "update" | "unchanged";
}

export interface ImportRowPage {
  readonly rows: readonly ImportRowView[];
  readonly nextCursor: string | null;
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

function pageQuery(page: PageRequest): string {
  const query = new URLSearchParams();
  if (page.limit !== undefined) query.set("limit", String(page.limit));
  if (page.cursor) query.set("cursor", page.cursor);
  return query.size > 0 ? `?${query}` : "";
}

export interface StockroomClient {
  listItems(warehouse: string, page?: PageRequest): Promise<ItemPage>;
  allItems(warehouse: string): AsyncGenerator<ItemView>;
  previewImport(warehouse: string, csv: string, filename?: string): Promise<ImportView>;
  getImport(id: string): Promise<ImportView>;
  listImportRows(id: string, page?: PageRequest): Promise<ImportRowPage>;
  allImportRows(id: string): AsyncGenerator<ImportRowView>;
  confirmImport(id: string, fingerprint: string): Promise<ImportView>;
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
    previewImport(warehouse, csv, filename = "upload.csv") {
      const query = new URLSearchParams({ filename });
      return call<ImportView>("POST", `/warehouses/${segment(warehouse)}/imports?${query}`, { type: "text/csv", text: csv });
    },
    getImport(id) {
      return call<ImportView>("GET", `/imports/${segment(id)}`);
    },
    listImportRows(id, page = {}) {
      return call<ImportRowPage>("GET", `/imports/${segment(id)}/rows${pageQuery(page)}`);
    },
    async *allImportRows(id) {
      let cursor: string | null = null;
      do {
        const page: ImportRowPage = await client.listImportRows(id, { cursor, limit: 200 });
        yield* page.rows;
        cursor = page.nextCursor;
      } while (cursor !== null);
    },
    confirmImport(id, fingerprint) {
      return call<ImportView>("POST", `/imports/${segment(id)}/confirm`, json({ fingerprint }));
    },
    createWebhook(warehouse, url, events) {
      return call<WebhookView>("POST", `/warehouses/${segment(warehouse)}/webhooks`, json({ url, events }));
    },
  };
  return client;
}
