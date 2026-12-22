# Architecture

Stockroom is one codebase with two processes: the HTTP API (`serve`) and the job worker (`work`). Both talk to one PostgreSQL database through the `Db` handle in `src/db/handle.ts`. Nothing else is shared between them.

## Layers

Handlers in `src/http/handlers/` read and check the request, call a service or a repository, and shape the response. They hold no SQL.

Services, such as `src/imports/service.ts` and `src/transfers/service.ts`, hold the rules and own transactions. A function that must run inside a transaction takes the transaction handle as its first argument and names it `tx`.

Repositories in `src/repositories/` hold every SQL statement. Each maps rows to the types in `src/domain/types.ts`, so snake case stays inside the repository.

Tests run offline. `src/testing/fake-db.ts` answers statements by pattern and records each call, so a test can check both the result and the SQL that produced it.

## Database conventions

- Lists read by keyset: `WHERE key > $after ORDER BY key LIMIT $n`. No endpoint uses `OFFSET`.
- A lookup by many keys passes one array parameter and `= ANY($n)`.
- Bulk inserts go through `insertMany` in `src/db/bulk.ts`. It sends `DEFAULT_BATCH_ROWS` rows per statement. The widest table written this way has eight columns, so a statement stays under PostgreSQL's limit of 65,535 bind parameters.
- Rows that a transaction will change are locked first, in key order, with `FOR UPDATE`.
- A migration file has a `-- migrate:up` part and a `-- migrate:down` part. `src/db/migrate.ts` applies each pending file in its own transaction.

## Stock version

Each warehouse has a `stock_version`. Applying an import raises it by one. A preview stores the version it was computed against. Confirming or applying an import whose stored version is behind the warehouse's version is refused, because the summary the user approved no longer describes the change.

## Jobs

`jobs` is a queue table. A worker claims the oldest due job with `FOR UPDATE SKIP LOCKED`, which also counts the attempt and sets a lease. The worker renews the lease while the handler runs. Each loop first returns jobs whose lease ran out to the queue, or marks them `dead` if that was their fifth attempt. A job that goes `dead` this way has no handler left to record the failure, so a webhook delivery stays `pending` and an import stays `confirmed`.

A handler that throws sends its job back with a delay that doubles from 30 seconds up to one hour. After five attempts the job is marked `dead`. Handlers are safe to run twice: applying an import checks the import's status under a row lock, dispatching or receiving a transfer checks the transfer's status the same way, and delivering a webhook checks the delivery's status.

Work that must happen with a database change is enqueued in the same transaction. Confirming an import enqueues `apply_import`; applying one enqueues a `deliver_webhook` job per subscription. Requesting a transfer enqueues `dispatch_transfer`, and reporting its delivery enqueues `receive_transfer`.

## Sweeps

A worker also runs sweeps between jobs, each at most once per interval. A sweep that throws is logged and runs again at its next turn.

`returnOverdueTransfers` in `src/transfers/sweep.ts` is the first sweep. It claims overdue transfers with `FOR UPDATE SKIP LOCKED`, the way a worker claims a job, so two workers never return the same transfer. It returns each transfer in its own transaction, and one failure does not stop the others.

## Transfers

A transfer changes stock in two steps, each in one transaction: the dispatch at the source and the receipt at the destination ([transfers.md](transfers.md)). Each step locks the transfer, then the warehouse it changes, then that warehouse's items in key order. An import locks its warehouse before the items too, so the two never wait on each other in a cycle.

## Outside services

The supplier catalogue ([suppliers.md](suppliers.md)) is optional. A preview still succeeds when the catalogue is down; its summary then says the supplier check did not run.

Webhook targets ([webhooks.md](webhooks.md)) are called only from the worker, never inside a request or a database transaction.
