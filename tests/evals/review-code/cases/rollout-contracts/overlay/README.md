# Stockroom

Stockroom keeps stock levels for warehouse teams, location by location. Staff upload a CSV count, check what it would change, and confirm it. A worker applies confirmed counts and tells the systems that subscribed. Staff also move stock between locations and adjust it.

## Running

Stockroom needs Node 23.6 or newer and PostgreSQL 15 or newer. There is nothing to install: Node runs the TypeScript sources as they are.

```
node --test                          # tests; offline, no database
node src/main.ts migrate             # apply every pending migration
node src/main.ts migrate --to 008    # apply pending migrations up to and including 008
node src/main.ts rollback            # undo the newest applied migration
node src/main.ts place-stock         # queue placing stock for warehouses that are not placed
node src/main.ts serve               # HTTP API
node src/main.ts work                # job worker
```

`serve` and `work` refuse to start while a migration in the build is not applied. [docs/upgrading.md](docs/upgrading.md) gives the steps from 0.9 to 0.10 and back.

The deployment supplies the database driver. `STOCKROOM_DB_ADAPTER` names a module whose default export takes `DATABASE_URL` and returns a `Db` (`src/db/handle.ts`).

| Variable | Meaning | Default |
| --- | --- | --- |
| `STOCKROOM_API_KEYS` | Comma-separated API keys, 24 characters or more each | required |
| `DATABASE_URL` | PostgreSQL connection string | required |
| `STOCKROOM_DB_ADAPTER` | Module that opens the database | required |
| `PORT` | HTTP port | `8080` |
| `SUPPLIER_BASE_URL`, `SUPPLIER_TOKEN` | Supplier catalogue; leave both unset to skip supplier checks | unset |
| `WORKER_ID` | Name a worker writes on the jobs it holds | host name and process id |
| `JOB_LEASE_SECONDS` | How long a worker holds a job before another may take it | `120` |
| `JOB_POLL_MS` | Pause between polls of an empty queue | `1000` |

## API

Every request except `GET /health` carries `x-api-key`. `x-actor` names the person behind a request and is stored with an import.

| Method and path | Success | Errors |
| --- | --- | --- |
| `GET /health` | 200 `{"status":"ok"}` | none |
| `GET /warehouses/:code/items?limit=&cursor=` | 200 `{"items":[Item],"nextCursor":string or null}` | 400 `bad_request`, 404 `not_found` |
| `GET /warehouses/:code/items/:sku/stock` | 200 `ItemStock` | 404 `not_found`, 409 `stock_not_placed` |
| `GET /warehouses/:code/locations?limit=&cursor=&archived=` | 200 `{"locations":[Location],"nextCursor":string or null}` | 400 `bad_request`, 404 `not_found`, 409 `stock_not_placed` |
| `POST /warehouses/:code/locations` with `{"code":string,"kind":string}` | 201 `Location` | 400 `bad_request`, 404 `not_found`, 409 `conflict`, 409 `stock_not_placed` |
| `POST /warehouses/:code/locations/bulk` with a CSV body | 201 `{"created":number,"existing":number}` | 404 `not_found`, 409 `stock_not_placed`, 413 `import_too_large`, 422 `invalid_csv` |
| `POST /warehouses/:code/locations/:location/archive` | 200 `Location` | 404 `not_found`, 409 `conflict`, 409 `location_in_use`, 409 `stock_not_placed` |
| `GET /warehouses/:code/locations/:location/stock?limit=&cursor=` | 200 `{"stock":[BinStock],"nextCursor":string or null}` | 400 `bad_request`, 404 `not_found`, 409 `stock_not_placed` |
| `GET /warehouses/:code/locations/:location/movements?limit=&cursor=` | 200 `{"movements":[Movement],"nextCursor":string or null}` | 400 `bad_request`, 404 `not_found`, 409 `stock_not_placed` |
| `POST /warehouses/:code/moves` with `{"sku","from","to","quantity"}` | 201 `Move` | 400 `bad_request`, 404 `not_found`, 409 `insufficient_stock`, 409 `location_archived`, 409 `stock_not_placed` |
| `POST /warehouses/:code/adjustments` with `{"sku","location","delta","reason"}` | 201 `Adjustment` | 400 `bad_request`, 404 `not_found`, 409 `insufficient_stock`, 409 `location_archived`, 409 `stock_not_placed` |
| `POST /warehouses/:code/imports?filename=` with a CSV body | 201 `Import` | 404 `not_found`, 409 `stock_not_placed`, 413 `import_too_large`, 422 `invalid_csv` |
| `GET /imports/:id` | 200 `Import` | 404 `not_found` |
| `POST /imports/:id/confirm` with `{"fingerprint":string}` | 202 `Import` | 400 `bad_request`, 404 `not_found`, 409 `fingerprint_mismatch`, 409 `import_not_confirmable` |
| `POST /warehouses/:code/webhooks` with `{"url":string,"events":[string]}` | 201 `Webhook` | 400 `bad_request`, 404 `not_found` |

Any route can also answer 401 `unauthorized`, 405 `method_not_allowed`, and 500 `internal`. An error has one shape:

```json
{ "error": { "code": "invalid_csv", "message": "2 rows cannot be read", "details": {} } }
```

`Item` is `{sku, name, quantity, supplierSku, updatedAt}`. `limit` runs from 1 to 200 and defaults to 50. Pass `nextCursor` back as `cursor` to read the next page; items come in SKU order.

The location, bin stock, and movement lists page the same way, with `limit` from 1 to 100.

An item's `quantity` counts the units in storage locations, the ones that can be picked.

`Location` is `{code, kind, default, archivedAt, createdAt}`. `kind` is `storage` or `quarantine`, and `kind` in a create request defaults to `storage`. Locations come in code order; `archived=true` lists archived ones too.

`ItemStock` is `{sku, name, quantity, quarantined, bins}`. `bins` lists `{location, kind, quantity}` for each location that holds the item, in location code order. `quarantined` counts the units in quarantine locations, which `quantity` leaves out.

`BinStock` is `{sku, name, quantity}`; a location's stock lists the items it holds, in SKU order.

`Movement` is `{id, sku, delta, reason, location, importId, occurredAt}`. Movements come newest first. `reason` is `import`, `move`, `damaged`, `found`, or `correction`.

`Move` is `{sku, from, to, quantity, movedAt}`. `Adjustment` is `{sku, location, delta, reason, quantity, adjustedAt}`, where `quantity` is the new quantity at the location. [docs/locations.md](docs/locations.md) describes locations, moves, adjustments, archiving, and the bulk file.

`Import` is `{id, status, filename, rowCount, fingerprint, summary, createdBy, createdAt, confirmedAt, appliedAt, error}`. Its `status` is `previewed`, `confirmed`, `applied`, or `failed`. [docs/imports.md](docs/imports.md) describes the file format, the summary, and the life of an import.

`Webhook` is `{id, url, events, secret}`. The secret is shown once. [docs/webhooks.md](docs/webhooks.md) describes events, signatures, and retries.

`client/index.ts` is a small typed client for this API. It turns an error response into a `StockroomApiError` that carries the status, code, and details.

## Layout

| Path | Holds |
| --- | --- |
| `src/http/` | Router, request parsing, and one handler module per resource |
| `src/imports/` | Column reading, analysis, fingerprint, and the preview, confirm, and apply steps |
| `src/locations/` | Location codes, creating and archiving locations, and the bulk location file |
| `src/stock/` | Placing stock, moves, adjustments, and an item's stock by location |
| `src/repositories/` | Every SQL statement, one module per table group |
| `src/jobs/` | The worker loop, leases, retries, and job handlers |
| `src/webhooks/` | Event fan-out, signing, and delivery |
| `src/suppliers/` | Client for the supplier catalogue |
| `src/db/` | The `Db` handle, bulk inserts, the migration runner, and the startup check |
| `migrations/` | Numbered SQL files with an up and a down part |
| `client/` | API client for other services |

[docs/architecture.md](docs/architecture.md) explains how the parts fit.
