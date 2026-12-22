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
  "invalid_transfer",
  "transfer_not_receivable",
  "transfer_not_cancellable",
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

export interface WebhookView {
  readonly id: string;
  readonly url: string;
  readonly events: readonly string[];
  readonly secret: string;
}

export interface TransferView {
  readonly id: string;
  readonly status: "requested" | "in_transit" | "receiving" | "received" | "returned" | "cancelled" | "failed";
  readonly source: string;
  readonly destination: string;
  readonly reference: string | null;
  readonly lineCount: number;
  readonly units: number;
  readonly receivedUnits: number | null;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly dispatchedAt: string | null;
  readonly dueAt: string | null;
  readonly closedAt: string | null;
  readonly error: string | null;
}

export interface TransferPage {
  readonly transfers: readonly TransferView[];
  readonly nextCursor: string | null;
}

export interface TransferLineView {
  readonly line: number;
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
  readonly receivedQuantity: number | null;
}

export interface TransferLinePage {
  readonly lines: readonly TransferLineView[];
  readonly nextCursor: string | null;
}

export interface TransferQuantity {
  readonly sku: string;
  readonly quantity: number;
}

export interface NewTransfer {
  readonly destination: string;
  readonly reference?: string;
  readonly lines: readonly TransferQuantity[];
}

export interface TransferQuery {
  readonly direction?: "outgoing" | "incoming";
  readonly cursor?: string | null;
  readonly limit?: number;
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
  listItems(warehouse: string, page?: { readonly cursor?: string | null; readonly limit?: number }): Promise<ItemPage>;
  allItems(warehouse: string): AsyncGenerator<ItemView>;
  previewImport(warehouse: string, csv: string, filename?: string): Promise<ImportView>;
  getImport(id: string): Promise<ImportView>;
  confirmImport(id: string, fingerprint: string): Promise<ImportView>;
  createWebhook(warehouse: string, url: string, events: readonly string[]): Promise<WebhookView>;
  requestTransfer(warehouse: string, transfer: NewTransfer): Promise<TransferView>;
  getTransfer(id: string): Promise<TransferView>;
  listTransfers(warehouse: string, query?: TransferQuery): Promise<TransferPage>;
  allTransferLines(id: string): AsyncGenerator<TransferLineView>;
  receiveTransfer(id: string, received?: readonly TransferQuantity[]): Promise<TransferView>;
  cancelTransfer(id: string): Promise<TransferView>;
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
      const query = new URLSearchParams();
      if (page.limit !== undefined) query.set("limit", String(page.limit));
      if (page.cursor) query.set("cursor", page.cursor);
      const suffix = query.size > 0 ? `?${query}` : "";
      return call<ItemPage>("GET", `/warehouses/${segment(warehouse)}/items${suffix}`);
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
    confirmImport(id, fingerprint) {
      return call<ImportView>("POST", `/imports/${segment(id)}/confirm`, json({ fingerprint }));
    },
    createWebhook(warehouse, url, events) {
      return call<WebhookView>("POST", `/warehouses/${segment(warehouse)}/webhooks`, json({ url, events }));
    },
    requestTransfer(warehouse, transfer) {
      return call<TransferView>("POST", `/warehouses/${segment(warehouse)}/transfers`, json(transfer));
    },
    getTransfer(id) {
      return call<TransferView>("GET", `/transfers/${segment(id)}`);
    },
    listTransfers(warehouse, query = {}) {
      const params = new URLSearchParams();
      if (query.direction !== undefined) params.set("direction", query.direction);
      if (query.limit !== undefined) params.set("limit", String(query.limit));
      if (query.cursor) params.set("cursor", query.cursor);
      const suffix = params.size > 0 ? `?${params}` : "";
      return call<TransferPage>("GET", `/warehouses/${segment(warehouse)}/transfers${suffix}`);
    },
    async *allTransferLines(id) {
      let cursor: string | null = null;
      do {
        const params = new URLSearchParams({ limit: "500" });
        if (cursor) params.set("cursor", cursor);
        const page: TransferLinePage = await call<TransferLinePage>("GET", `/transfers/${segment(id)}/lines?${params}`);
        yield* page.lines;
        cursor = page.nextCursor;
      } while (cursor !== null);
    },
    receiveTransfer(id, received) {
      return call<TransferView>("POST", `/transfers/${segment(id)}/receive`, received ? json({ lines: received }) : undefined);
    },
    cancelTransfer(id) {
      return call<TransferView>("POST", `/transfers/${segment(id)}/cancel`);
    },
  };
  return client;
}
