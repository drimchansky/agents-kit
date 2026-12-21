# Stockroom

Stockroom keeps stock levels for warehouse teams. Staff upload a CSV count, check what it would change, and confirm it. A worker applies confirmed counts and tells the systems that subscribed. Teams also move stock between warehouses with transfers.

## Running

Stockroom needs Node 23.6 or newer and PostgreSQL 15 or newer. There is nothing to install: Node runs the TypeScript sources as they are.

```
node --test                 # tests; offline, no database
node src/main.ts migrate    # apply migrations
node src/main.ts serve      # HTTP API
node src/main.ts work       # job worker
```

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

Every request except `GET /health` carries `x-api-key`. `x-actor` names the person behind a request and is stored with an import or a transfer.

| Method and path | Success | Errors |
| --- | --- | --- |
| `GET /health` | 200 `{"status":"ok"}` | none |
| `GET /warehouses/:code/items?limit=&cursor=` | 200 `{"items":[Item],"nextCursor":string or null}` | 400 `bad_request`, 404 `not_found` |
| `POST /warehouses/:code/imports?filename=` with a CSV body | 201 `Import` | 404 `not_found`, 413 `import_too_large`, 422 `invalid_csv` |
| `GET /imports/:id` | 200 `Import` | 404 `not_found` |
| `POST /imports/:id/confirm` with `{"fingerprint":string}` | 202 `Import` | 400 `bad_request`, 404 `not_found`, 409 `fingerprint_mismatch`, 409 `import_not_confirmable` |
| `POST /warehouses/:code/webhooks` with `{"url":string,"events":[string]}` | 201 `Webhook` | 400 `bad_request`, 404 `not_found` |
| `POST /warehouses/:code/transfers` with `{"destination":string,"reference"?:string,"lines":[{"sku":string,"quantity":number}]}` | 202 `Transfer` | 400 `bad_request`, 404 `not_found`, 409 `conflict`, 422 `invalid_transfer` |
| `GET /warehouses/:code/transfers?direction=&limit=&cursor=` | 200 `{"transfers":[Transfer],"nextCursor":string or null}` | 400 `bad_request`, 404 `not_found` |
| `GET /transfers/:id` | 200 `Transfer` | 404 `not_found` |
| `GET /transfers/:id/lines?limit=&cursor=` | 200 `{"lines":[TransferLine],"nextCursor":string or null}` | 400 `bad_request`, 404 `not_found` |
| `POST /transfers/:id/receive`, with no body or `{"lines":[{"sku":string,"quantity":number}]}` | 202 `Transfer` | 400 `bad_request`, 404 `not_found`, 409 `transfer_not_receivable`, 422 `invalid_transfer` |
| `POST /transfers/:id/cancel` | 200 `Transfer` | 404 `not_found`, 409 `transfer_not_cancellable` |

Any route can also answer 401 `unauthorized`, 405 `method_not_allowed`, and 500 `internal`. An error has one shape:

```json
{ "error": { "code": "invalid_csv", "message": "2 rows cannot be read", "details": {} } }
```

`Item` is `{sku, name, quantity, supplierSku, updatedAt}`. `limit` runs from 1 to 200 and defaults to 50. Pass `nextCursor` back as `cursor` to read the next page; items come in SKU order.

`Import` is `{id, status, filename, rowCount, fingerprint, summary, createdBy, createdAt, confirmedAt, appliedAt, error}`. Its `status` is `previewed`, `confirmed`, `applied`, or `failed`. [docs/imports.md](docs/imports.md) describes the file format, the summary, and the life of an import.

`Transfer` is `{id, status, source, destination, reference, lineCount, units, receivedUnits, createdBy, createdAt, dispatchedAt, dueAt, closedAt, error}`, where `source` and `destination` are warehouse codes. `TransferLine` is `{line, sku, name, quantity, receivedQuantity}`. Transfers come newest first: `direction` is `outgoing`, the default, or `incoming`, and `limit` runs from 1 to 100 and defaults to 25. Lines come in line order, with `limit` from 1 to 500 and a default of 200. [docs/transfers.md](docs/transfers.md) describes the statuses, partial deliveries, and overdue transfers.

`Webhook` is `{id, url, events, secret}`. The secret is shown once. [docs/webhooks.md](docs/webhooks.md) describes events, signatures, and retries.

`client/index.ts` is a small typed client for this API. It turns an error response into a `StockroomApiError` that carries the status, code, and details.

## Layout

| Path | Holds |
| --- | --- |
| `src/http/` | Router, request parsing, and one handler module per resource |
| `src/imports/` | Column reading, analysis, fingerprint, and the preview, confirm, and apply steps |
| `src/repositories/` | Every SQL statement, one module per table group |
| `src/transfers/` | Request reading, the request, dispatch, receive, and cancel steps, and the sweep for overdue transfers |
| `src/jobs/` | The worker loop, leases, retries, sweeps, and job handlers |
| `src/webhooks/` | Event fan-out, signing, and delivery |
| `src/suppliers/` | Client for the supplier catalogue |
| `src/db/` | The `Db` handle, bulk inserts, and the migration runner |
| `migrations/` | Numbered SQL files with an up and a down part |
| `client/` | API client for other services |

[docs/architecture.md](docs/architecture.md) explains how the parts fit.
