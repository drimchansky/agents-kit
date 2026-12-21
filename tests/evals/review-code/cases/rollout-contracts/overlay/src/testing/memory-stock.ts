import { FakeDb } from "./fake-db.ts";
import { WAREHOUSE } from "./fixtures.ts";

type Row = Record<string, unknown>;

interface StoredLocation {
  readonly id: string;
  readonly code: string;
  readonly codeKey: string;
  readonly kind: string;
  archivedAt: string | null;
  readonly createdAt: string;
}

interface StoredItem {
  readonly id: string;
  sku: string;
  readonly skuKey: string;
  name: string;
  quantity: number;
  supplierSku: string | null;
}

export interface StoredMovement {
  readonly id: number;
  readonly itemId: string;
  readonly locationId: string | null;
  readonly delta: number;
  readonly reason: string;
  readonly importId: string | null;
  readonly occurredAt: string;
}

function chunks(params: readonly unknown[], width: number): unknown[][] {
  const rows: unknown[][] = [];
  for (let start = 0; start < params.length; start += width) rows.push(params.slice(start, start + width));
  return rows;
}

function pairKey(itemId: unknown, locationId: unknown): string {
  return `${String(itemId)}/${String(locationId)}`;
}

export class MemoryStock {
  readonly db = new FakeDb();
  readonly locations = new Map<string, StoredLocation>();
  readonly items = new Map<string, StoredItem>();
  readonly stock = new Map<string, number>();
  readonly movements: StoredMovement[] = [];
  readonly imports = new Map<string, Row>();
  readonly importRows: Row[] = [];
  readonly jobs: Row[] = [];
  readonly subscriptions: Row[] = [];
  readonly deliveries: { readonly event: string; readonly payload: Row }[] = [];
  stockVersion = WAREHOUSE.stockVersion;
  defaultLocationId: string | null = null;

  constructor() {
    this.#warehouses();
    this.#locationStatements();
    this.#itemStatements();
    this.#stockStatements();
    this.#importStatements();
    this.db
      .on(/FROM webhook_subscriptions WHERE warehouse_id = \$1 AND \$2 = ANY\(events\)/, params =>
        this.subscriptions.filter(subscription => (subscription.events as string[]).includes(String(params[1]))),
      )
      .on(/^INSERT INTO webhook_deliveries /, params => {
        this.deliveries.push({ event: String(params[2]), payload: JSON.parse(String(params[3])) });
        return 1;
      })
      .on(/^INSERT INTO jobs /, params => {
        for (const [id, kind, payload] of chunks(params, 4)) this.jobs.push({ id, kind, status: "queued", payload: JSON.parse(String(payload)) });
        return params.length / 4;
      })
      .on(/^SELECT DISTINCT payload ->> \$2 AS value FROM jobs WHERE kind = \$1 /, params => [
        ...new Set(this.jobs.filter(job => job.kind === params[0] && job.status === "queued").map(job => (job.payload as Row)[String(params[1])])),
      ].map(value => ({ value })));
  }

  subscribe(events: readonly string[]): void {
    this.subscriptions.push({
      id: `sub-${this.subscriptions.length + 1}`,
      warehouse_id: WAREHOUSE.id,
      url: "https://hooks.example/stock",
      secret: "s".repeat(32),
      events: [...events],
      failure_count: 0,
      disabled_until: null,
    });
  }

  recordOldMovement(sku: string, delta: number, occurredAt: string): void {
    this.movements.push({ id: this.movements.length + 1, itemId: this.item(sku).id, locationId: null, delta, reason: "import", importId: null, occurredAt });
  }

  addItem(sku: string, quantity: number): string {
    const id = `item-${sku.toLowerCase()}`;
    this.items.set(id, { id, sku, skuKey: sku.toLowerCase(), name: `${sku} name`, quantity, supplierSku: null });
    return id;
  }

  item(sku: string): StoredItem {
    const found = [...this.items.values()].find(item => item.skuKey === sku.toLowerCase());
    if (!found) throw new Error(`no item ${sku}`);
    return found;
  }

  location(code: string): StoredLocation {
    const found = [...this.locations.values()].find(location => location.codeKey === code.toLowerCase());
    if (!found) throw new Error(`no location ${code}`);
    return found;
  }

  held(sku: string, code: string): number {
    return this.stock.get(pairKey(this.item(sku).id, this.location(code).id)) ?? 0;
  }

  storageSum(itemId: string): number {
    let total = 0;
    for (const [key, quantity] of this.stock) {
      const [stockItem, locationId] = key.split("/");
      if (stockItem === itemId && this.locations.get(locationId)?.kind === "storage") total += quantity;
    }
    return total;
  }

  unbalanced(): string[] {
    return [...this.items.values()]
      .filter(item => item.quantity !== this.storageSum(item.id))
      .map(item => `${item.sku}: quantity ${item.quantity}, storage ${this.storageSum(item.id)}`);
  }

  movedAt(sku: string, code: string): number {
    const itemId = this.item(sku).id;
    const locationId = this.location(code).id;
    return this.movements.filter(movement => movement.itemId === itemId && movement.locationId === locationId).reduce((sum, movement) => sum + movement.delta, 0);
  }

  #warehouseRow(): Row {
    return { id: WAREHOUSE.id, code: WAREHOUSE.code, name: WAREHOUSE.name, stock_version: this.stockVersion, default_location_id: this.defaultLocationId };
  }

  #locationRow(location: StoredLocation): Row {
    return {
      id: location.id,
      warehouse_id: WAREHOUSE.id,
      code: location.code,
      code_key: location.codeKey,
      kind: location.kind,
      archived_at: location.archivedAt,
      created_at: location.createdAt,
    };
  }

  #itemRow(item: StoredItem): Row {
    return {
      id: item.id,
      warehouse_id: WAREHOUSE.id,
      sku: item.sku,
      sku_key: item.skuKey,
      name: item.name,
      quantity: item.quantity,
      supplier_sku: item.supplierSku,
      updated_at: "2026-01-05T08:00:00.000Z",
    };
  }

  #warehouses(): void {
    this.db
      .on(/FROM warehouses WHERE (code|id) = \$1( FOR UPDATE)?$/, params => (params[0] === WAREHOUSE.code || params[0] === WAREHOUSE.id ? [this.#warehouseRow()] : []))
      .on(/^SELECT id FROM warehouses WHERE default_location_id IS NULL/, () => (this.defaultLocationId === null ? [{ id: WAREHOUSE.id }] : []))
      .on(/^UPDATE warehouses SET stock_version = stock_version \+ 1 /, () => {
        this.stockVersion += 1;
        return [{ stock_version: this.stockVersion }];
      })
      .on(/^UPDATE warehouses SET default_location_id = \$2 /, params => {
        this.defaultLocationId = String(params[1]);
        return 1;
      });
  }

  #locationStatements(): void {
    this.db
      .on(/^INSERT INTO locations /, params => {
        let inserted = 0;
        for (const [id, , code, codeKey, kind, archivedAt, createdAt] of chunks(params, 7)) {
          if ([...this.locations.values()].some(location => location.codeKey === codeKey)) continue;
          this.locations.set(String(id), {
            id: String(id),
            code: String(code),
            codeKey: String(codeKey),
            kind: String(kind),
            archivedAt: archivedAt === null ? null : String(archivedAt),
            createdAt: String(createdAt),
          });
          inserted += 1;
        }
        return inserted;
      })
      .on(/FROM locations WHERE warehouse_id = \$1 AND code_key = \$2$/, params =>
        [...this.locations.values()].filter(location => location.codeKey === params[1]).map(location => this.#locationRow(location)),
      )
      .on(/FROM locations WHERE warehouse_id = \$1 AND code_key = ANY/, params =>
        [...this.locations.values()].filter(location => (params[1] as string[]).includes(location.codeKey)).map(location => this.#locationRow(location)),
      )
      .on(/FROM locations WHERE warehouse_id = \$1 AND \(\$2::boolean OR archived_at IS NULL\)/, params =>
        [...this.locations.values()]
          .filter(location => (params[1] === true || location.archivedAt === null) && (params[2] === null || location.codeKey > String(params[2])))
          .sort((left, right) => left.codeKey.localeCompare(right.codeKey))
          .slice(0, Number(params[3]))
          .map(location => this.#locationRow(location)),
      )
      .on(/^UPDATE locations SET archived_at = \$2 WHERE id = \$1/, params => {
        const location = this.locations.get(String(params[0]));
        if (!location) return [];
        location.archivedAt = (params[1] as Date).toISOString();
        return [this.#locationRow(location)];
      });
  }

  #itemStatements(): void {
    this.db
      .on(/FROM items WHERE warehouse_id = \$1 AND sku_key = ANY/, params =>
        [...this.items.values()]
          .filter(item => (params[1] as string[]).includes(item.skuKey))
          .sort((left, right) => left.skuKey.localeCompare(right.skuKey))
          .map(item => this.#itemRow(item)),
      )
      .on(/^INSERT INTO items /, params => {
        const rows = chunks(params, 8);
        const keys = new Set(rows.map(row => row[3]));
        if (keys.size !== rows.length) throw new Error("ON CONFLICT DO UPDATE command cannot affect row a second time");
        for (const [id, , sku, skuKey, name, quantity, supplierSku] of rows) {
          const existing = [...this.items.values()].find(item => item.skuKey === skuKey);
          if (existing) {
            existing.sku = String(sku);
            existing.name = String(name);
            existing.supplierSku = supplierSku === null ? null : String(supplierSku);
          } else {
            this.items.set(String(id), {
              id: String(id),
              sku: String(sku),
              skuKey: String(skuKey),
              name: String(name),
              quantity: Number(quantity),
              supplierSku: supplierSku === null ? null : String(supplierSku),
            });
          }
        }
        return rows.length;
      })
      .on(/^UPDATE items AS i SET quantity = i\.quantity \+ c\.delta/, params => {
        const ids = params[0] as string[];
        const deltas = params[1] as number[];
        ids.forEach((id, index) => {
          const item = this.items.get(id);
          if (!item) return;
          if (item.quantity + deltas[index] < 0) throw new Error(`items.quantity of ${item.sku} would fall below 0`);
          item.quantity += deltas[index];
        });
        return ids.length;
      });
  }

  #stockStatements(): void {
    this.db
      .on(/^INSERT INTO item_stock \(item_id, location_id, quantity, updated_at\) SELECT /, params => {
        let placed = 0;
        for (const item of this.items.values()) {
          if (item.quantity <= 0) continue;
          this.stock.set(pairKey(item.id, params[1]), item.quantity);
          placed += 1;
        }
        return placed;
      })
      .on(/^INSERT INTO item_stock /, params => {
        const rows = chunks(params, 4);
        if (new Set(rows.map(([itemId, locationId]) => pairKey(itemId, locationId))).size !== rows.length) {
          throw new Error("ON CONFLICT DO UPDATE command cannot affect row a second time");
        }
        for (const [itemId, locationId, quantity] of rows) {
          if (Number(quantity) < 0) throw new Error("item_stock.quantity would fall below 0");
          this.stock.set(pairKey(itemId, locationId), Number(quantity));
        }
        return rows.length;
      })
      .on(/FROM item_stock s JOIN unnest/, params => {
        const itemIds = params[0] as string[];
        const locationIds = params[1] as string[];
        return itemIds.flatMap((itemId, index) => {
          const quantity = this.stock.get(pairKey(itemId, locationIds[index]));
          return quantity === undefined ? [] : [{ item_id: itemId, location_id: locationIds[index], quantity }];
        });
      })
      .on(/^SELECT count\(\*\)::integer AS skus FROM item_stock WHERE location_id = \$1 AND quantity > 0$/, params => [
        { skus: [...this.stock].filter(([key, quantity]) => key.endsWith(`/${String(params[0])}`) && quantity > 0).length },
      ])
      .on(/FROM items i LEFT JOIN item_stock s/, params => {
        const item = [...this.items.values()].find(candidate => candidate.skuKey === params[1]);
        if (!item) return [];
        const bins = [...this.locations.values()]
          .filter(location => (this.stock.get(pairKey(item.id, location.id)) ?? 0) > 0)
          .sort((left, right) => left.codeKey.localeCompare(right.codeKey))
          .map(location => ({ sku: item.sku, name: item.name, location: location.code, kind: location.kind, quantity: this.stock.get(pairKey(item.id, location.id)) }));
        return bins.length > 0 ? bins : [{ sku: item.sku, name: item.name, location: null, kind: null, quantity: null }];
      })
      .on(/FROM items i JOIN item_stock s ON s\.item_id = i\.id AND s\.location_id = \$2 /, params =>
        [...this.items.values()]
          .filter(item => (this.stock.get(pairKey(item.id, params[1])) ?? 0) > 0 && (params[2] === null || item.skuKey > String(params[2])))
          .sort((left, right) => left.skuKey.localeCompare(right.skuKey))
          .slice(0, Number(params[3]))
          .map(item => ({ sku: item.sku, sku_key: item.skuKey, name: item.name, quantity: this.stock.get(pairKey(item.id, params[1])) })),
      )
      .on(/FROM stock_movements m JOIN items i ON i\.id = m\.item_id /, params =>
        this.movements
          .filter(movement => movement.locationId === params[1] || (params[2] === true && movement.locationId === null))
          .filter(movement => params[3] === null || movement.id < Number(params[3]))
          .sort((left, right) => right.id - left.id)
          .slice(0, Number(params[4]))
          .map(movement => ({
            id: String(movement.id),
            sku: this.items.get(movement.itemId)?.sku,
            delta: movement.delta,
            reason: movement.reason,
            location: movement.locationId === null ? null : this.locations.get(movement.locationId)?.code,
            import_id: movement.importId,
            occurred_at: movement.occurredAt,
          })),
      )
      .on(/^INSERT INTO stock_movements /, params => {
        for (const [itemId, locationId, delta, reason, importId, occurredAt] of chunks(params, 6)) {
          if (delta === 0) throw new Error("stock_movements.delta must not be 0");
          this.movements.push({
            id: this.movements.length + 1,
            itemId: String(itemId),
            locationId: locationId === null ? null : String(locationId),
            delta: Number(delta),
            reason: String(reason),
            importId: importId === null ? null : String(importId),
            occurredAt: (occurredAt as Date).toISOString(),
          });
        }
        return params.length / 6;
      });
  }

  #importStatements(): void {
    this.db
      .on(/^INSERT INTO imports /, params => {
        const [id, warehouseId, status, filename, rowCount, fingerprint, baseStockVersion, summary, createdBy, createdAt] = params;
        this.imports.set(String(id), {
          id,
          warehouse_id: warehouseId,
          status,
          filename,
          row_count: rowCount,
          fingerprint,
          base_stock_version: baseStockVersion,
          summary: JSON.parse(String(summary)),
          created_by: createdBy,
          created_at: createdAt,
          confirmed_at: null,
          applied_at: null,
          error: null,
        });
        return 1;
      })
      .on(/^INSERT INTO import_rows /, params => {
        for (const [importId, line, sku, skuKey, name, quantity, supplierSku, action, locationId] of chunks(params, 9)) {
          this.importRows.push({ import_id: importId, line, sku, sku_key: skuKey, name, quantity, supplier_sku: supplierSku, action, location_id: locationId });
        }
        return params.length / 9;
      })
      .on(/FROM imports WHERE id = \$1( FOR UPDATE)?$/, params => {
        const found = this.imports.get(String(params[0]));
        return found ? [found] : [];
      })
      .on(/^UPDATE imports SET status = '(confirmed|applied|failed)'/, (params, text) => {
        const found = this.imports.get(String(params[0]));
        if (!found) return [];
        const status = /status = '(\w+)'/.exec(text)?.[1];
        const changes: Row = { status };
        if (status === "confirmed") changes.confirmed_at = params[1];
        if (status === "applied") changes.applied_at = params[1];
        if (status === "failed") changes.error = params[1];
        Object.assign(found, changes);
        return [found];
      })
      .on(/^SELECT l\.code FROM import_rows r /, params => {
        const archived = this.importRows
          .filter(row => row.import_id === params[0])
          .map(row => this.locations.get(String(row.location_id)))
          .find(location => location?.archivedAt);
        return archived ? [{ code: archived.code }] : [];
      })
      .on(/FROM import_rows r .* WHERE r\.import_id = \$1 AND r\.line > \$2 /, params =>
        this.importRows
          .filter(row => row.import_id === params[0] && Number(row.line) > Number(params[1]))
          .sort((left, right) => Number(left.line) - Number(right.line))
          .slice(0, Number(params[2]))
          .map(row => ({ ...row, location_kind: this.#kindOf(row.location_id) })),
      );
  }

  #kindOf(locationId: unknown): string {
    const location = this.locations.get(String(locationId));
    if (!location) throw new Error(`no location ${String(locationId)}`);
    return location.kind;
  }
}
