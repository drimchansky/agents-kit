# Architecture

Stockroom is one codebase with two processes: the HTTP API (`serve`) and the job worker (`work`). Both talk to one PostgreSQL database through the `Db` handle in `src/db/handle.ts`. Nothing else is shared between them.

## Layers

Handlers in `src/http/handlers/` read and check the request, call a service or a repository, and shape the response. They hold no SQL.

Services, such as `src/imports/service.ts` and the modules in `src/stock/` and `src/locations/`, hold the rules and own transactions. A function that must run inside a transaction takes the transaction handle as its first argument and names it `tx`.

Repositories in `src/repositories/` hold every SQL statement. Each maps rows to the types in `src/domain/types.ts`, so snake case stays inside the repository.

Tests run offline. `src/testing/fake-db.ts` answers statements by pattern and records each call, so a test can check both the result and the SQL that produced it.

## Database conventions

- Lists read by keyset: `WHERE key > $after ORDER BY key LIMIT $n`, or `key < $before` for lists that come newest first. No endpoint uses `OFFSET`.
- A lookup by many keys passes one array parameter and `= ANY($n)`. A lookup by many pairs passes two arrays to `unnest`.
- Bulk inserts go through `insertMany` in `src/db/bulk.ts`. It sends `DEFAULT_BATCH_ROWS` rows per statement, 7,000 by default. The widest table written this way, `import_rows`, has nine columns, so a statement stays under PostgreSQL's limit of 65,535 bind parameters.
- Rows that a transaction will change are locked first, in key order, with `FOR UPDATE`.
- A migration file has a `-- migrate:up` part and a `-- migrate:down` part. `src/db/migrate.ts` applies each pending file in its own transaction. `migrate --to <version>` stops after that version, and `rollback` undoes the newest applied migration.

## Startup check

`serve` and `work` compare the migrations in the build with `schema_migrations` and exit when one has not been applied, so a process never runs against a schema older than its code. `migrate`, `rollback`, and `place-stock` skip the check.

## Stock by location

`item_stock` holds the quantity of each item at each location ([locations.md](locations.md)). `items.quantity` stays the figure that can be picked: it always equals the sum of the item's `item_stock` rows at storage locations. No code recomputes it. Every write to a storage location adds the same delta to `items.quantity` in the same transaction, and a write to a quarantine location leaves it alone.

There is one writer per warehouse at a time. Every transaction that changes stock, which means applying a count, a move, an adjustment, placing stock, and archiving a location, locks the warehouse row with `warehouses.lockById` before it reads any stock. It then locks the item rows it changes in `sku_key` order. No other lock order exists, and every read that decides a write is taken after the warehouse lock, through `tx`.

Placing stock (`ensurePlaced` in `src/stock/placement.ts`) gives a warehouse its default location and copies every item's quantity into it with one `INSERT … SELECT`. The `place_stock` job calls it, and so does applying a count, right after it locks the warehouse. The API never places stock: until a warehouse is placed, its location and stock routes and its uploads answer 409 `stock_not_placed`.

## Location tables

| Table or column | Holds |
| --- | --- |
| `locations` | One row per location: `code` as written, `code_key` for matching, `kind`, and `archived_at`. `(warehouse_id, code_key)` is unique. |
| `warehouses.default_location_id` | The warehouse's `MAIN` location. The foreign key is checked at commit, so a warehouse and its default location can be inserted in one transaction. |
| `item_stock` | The quantity of one item at one location, keyed by `(item_id, location_id)`. A quantity is never below 0. The `(location_id, item_id)` index serves a location's stock list. |
| `stock_movements.location_id` | The location a movement happened at, null for movements recorded before 0.10. The `(location_id, id)` index serves a location's movement list. |
| `import_rows.location_id` | The location a stored count row names. |

A row of `item_stock` with quantity 0 may stay after a count or a move empties it. Lists and the stock view leave such rows out, and archiving counts only rows above 0.

## Stock version

Each warehouse has a `stock_version`. Applying an import, a move, and an adjustment each raise it by one. Placing stock, creating a location, and archiving one leave it alone, because none of them changes a quantity. A preview stores the version it was computed against. Confirming or applying an import whose stored version is behind the warehouse's version is refused, because the summary the user approved no longer describes the change.

## Jobs

`jobs` is a queue table. A worker claims the oldest due job with `FOR UPDATE SKIP LOCKED`, which also counts the attempt and sets a lease. The worker renews the lease while the handler runs. Each loop first returns jobs whose lease ran out to the queue, or marks them `dead` if that was their fifth attempt. A job that goes `dead` this way has no handler left to record the failure, so a webhook delivery stays `pending` and an import stays `confirmed`.

A handler that throws sends its job back with a delay that doubles from 30 seconds up to one hour. After five attempts the job is marked `dead`. Handlers are safe to run twice: applying an import checks the import's status under a row lock, delivering a webhook checks the delivery's status, and placing stock checks the warehouse's default location under the warehouse lock.

Work that must happen with a database change is enqueued in the same transaction. Confirming an import enqueues `apply_import`; applying one enqueues a `deliver_webhook` job per subscription, and so do moves and adjustments. `node src/main.ts place-stock` enqueues one `place_stock` job for each warehouse that is not placed and has none queued or running.

## Outside services

The supplier catalogue ([suppliers.md](suppliers.md)) is optional. A preview still succeeds when the catalogue is down; its summary then says the supplier check did not run.

Webhook targets ([webhooks.md](webhooks.md)) are called only from the worker, never inside a request or a database transaction.
