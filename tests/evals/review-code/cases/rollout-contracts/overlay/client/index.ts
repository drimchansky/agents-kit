export const ERROR_CODES = [
  "bad_request",
  "unauthorized",
  "not_found",
  "method_not_allowed",
  "conflict",
  "fingerprint_mismatch",
  "import_not_confirmable",
  "insufficient_stock",
  "location_archived",
  "location_in_use",
  "stock_not_placed",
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

export type LocationKind = "storage" | "quarantine";

export interface LocationView {
  readonly code: string;
  readonly kind: LocationKind;
  readonly default: boolean;
  readonly archivedAt: string | null;
  readonly createdAt: string;
}

export interface LocationPage {
  readonly locations: readonly LocationView[];
  readonly nextCursor: string | null;
}

export interface BinView {
  readonly location: string;
  readonly kind: LocationKind;
  readonly quantity: number;
}

export interface ItemStockView {
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
  readonly quarantined: number;
  readonly bins: readonly BinView[];
}

export interface BinStockView {
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
}

export interface BinStockPage {
  readonly stock: readonly BinStockView[];
  readonly nextCursor: string | null;
}

export interface MovementView {
  readonly id: string;
  readonly sku: string;
  readonly delta: number;
  readonly reason: string;
  readonly location: string | null;
  readonly importId: string | null;
  readonly occurredAt: string;
}

export interface MovementPage {
  readonly movements: readonly MovementView[];
  readonly nextCursor: string | null;
}

export interface MoveInput {
  readonly sku: string;
  readonly from: string;
  readonly to: string;
  readonly quantity: number;
}

export interface MoveView extends MoveInput {
  readonly movedAt: string;
}

export type AdjustmentReason = "damaged" | "found" | "correction";

export interface AdjustmentInput {
  readonly sku: string;
  readonly location: string;
  readonly delta: number;
  readonly reason: AdjustmentReason;
}

export interface AdjustmentView extends AdjustmentInput {
  readonly quantity: number;
  readonly adjustedAt: string;
}

export interface BulkLocationsView {
  readonly created: number;
  readonly existing: number;
}

export interface PageRequest {
  readonly cursor?: string | null;
  readonly limit?: number;
}

export interface LocationPageRequest extends PageRequest {
  readonly archived?: boolean;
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

function pageQuery(page: LocationPageRequest): string {
  const query = new URLSearchParams();
  if (page.limit !== undefined) query.set("limit", String(page.limit));
  if (page.cursor) query.set("cursor", page.cursor);
  if (page.archived) query.set("archived", "true");
  return query.size > 0 ? `?${query}` : "";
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
  getItemStock(warehouse: string, sku: string): Promise<ItemStockView>;
  listLocations(warehouse: string, page?: LocationPageRequest): Promise<LocationPage>;
  allLocations(warehouse: string, options?: { readonly archived?: boolean }): AsyncGenerator<LocationView>;
  createLocation(warehouse: string, code: string, kind?: LocationKind): Promise<LocationView>;
  createLocations(warehouse: string, csv: string): Promise<BulkLocationsView>;
  archiveLocation(warehouse: string, location: string): Promise<LocationView>;
  listBinStock(warehouse: string, location: string, page?: PageRequest): Promise<BinStockPage>;
  allBinStock(warehouse: string, location: string): AsyncGenerator<BinStockView>;
  listBinMovements(warehouse: string, location: string, page?: PageRequest): Promise<MovementPage>;
  moveStock(warehouse: string, move: MoveInput): Promise<MoveView>;
  adjustStock(warehouse: string, adjustment: AdjustmentInput): Promise<AdjustmentView>;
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
    getItemStock(warehouse, sku) {
      return call<ItemStockView>("GET", `/warehouses/${segment(warehouse)}/items/${segment(sku)}/stock`);
    },
    listLocations(warehouse, page = {}) {
      return call<LocationPage>("GET", `/warehouses/${segment(warehouse)}/locations${pageQuery(page)}`);
    },
    async *allLocations(warehouse, options = {}) {
      let cursor: string | null = null;
      do {
        const page: LocationPage = await client.listLocations(warehouse, { cursor, limit: 100, archived: options.archived });
        yield* page.locations;
        cursor = page.nextCursor;
      } while (cursor !== null);
    },
    createLocation(warehouse, code, kind = "storage") {
      return call<LocationView>("POST", `/warehouses/${segment(warehouse)}/locations`, json({ code, kind }));
    },
    createLocations(warehouse, csv) {
      return call<BulkLocationsView>("POST", `/warehouses/${segment(warehouse)}/locations/bulk`, { type: "text/csv", text: csv });
    },
    archiveLocation(warehouse, location) {
      return call<LocationView>("POST", `/warehouses/${segment(warehouse)}/locations/${segment(location)}/archive`);
    },
    listBinStock(warehouse, location, page = {}) {
      return call<BinStockPage>("GET", `/warehouses/${segment(warehouse)}/locations/${segment(location)}/stock${pageQuery(page)}`);
    },
    async *allBinStock(warehouse, location) {
      let cursor: string | null = null;
      do {
        const page: BinStockPage = await client.listBinStock(warehouse, location, { cursor, limit: 100 });
        yield* page.stock;
        cursor = page.nextCursor;
      } while (cursor !== null);
    },
    listBinMovements(warehouse, location, page = {}) {
      return call<MovementPage>("GET", `/warehouses/${segment(warehouse)}/locations/${segment(location)}/movements${pageQuery(page)}`);
    },
    moveStock(warehouse, move) {
      return call<MoveView>("POST", `/warehouses/${segment(warehouse)}/moves`, json(move));
    },
    adjustStock(warehouse, adjustment) {
      return call<AdjustmentView>("POST", `/warehouses/${segment(warehouse)}/adjustments`, json(adjustment));
    },
  };
  return client;
}
