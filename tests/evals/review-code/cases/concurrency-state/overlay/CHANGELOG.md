# Changelog

## 0.10.0

- Stock transfers between warehouses: request, dispatch, receive in full or in part, cancel, and return of a transfer nobody reports within 14 days.
- Webhook events `transfer.dispatched`, `transfer.received`, `transfer.returned`, `transfer.cancelled`, and `transfer.failed`, sent to the subscriptions of both warehouses.
- Deliveries carry `occurredAt`, and a retry repeats the first attempt byte for byte.
- The worker runs sweeps between jobs. The first one returns overdue transfers.
- `client/index.ts`: `requestTransfer`, `getTransfer`, `listTransfers`, `allTransferLines`, `receiveTransfer`, and `cancelTransfer`.

## 0.9.0

- Webhook subscriptions pause for 15 minutes after five failed deliveries in a row.
- A preview with more than 2,000 distinct supplier SKUs skips the supplier check.

## 0.8.0

- Imports store the warehouse's stock version; a stale preview can no longer be confirmed or applied.
- `import.failed` webhook event.

## 0.7.0

- Row errors are reported together, up to 20 per upload.
- `client/index.ts`: `allItems` reads every page.

## 0.6.0

- First version with the job worker. Imports are applied in the background.
