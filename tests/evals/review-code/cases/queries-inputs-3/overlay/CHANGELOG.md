# Changelog

## 0.10.0

- Items carry an optional reorder point, set through the `reorder_point` import column.
- `GET /warehouses/:code/reorder-report` lists items at or below their reorder point, the most depleted first, with a suggested order quantity.
- Low-stock alerts: applying an import opens an alert for each item that becomes low and clears it when the item recovers. `GET /warehouses/:code/low-stock-alerts` lists the open ones, newest first.
- `GET /imports/:id` counts the alerts the import raised and the ones still open, under `alerts`.
- `item.low_stock` webhook event, sent once for each alert that opens.
- `Item` responses include `reorderPoint`.
- Bulk inserts send 7,000 rows per statement, down from 8,000, because `items` and `import_rows` now have nine columns.
- `client/index.ts`: `getReorderReport`, `listLowStockAlerts`, `allLowStockAlerts`, `waitForImport`.
- Deploy in this order: run migrations 006 and 007, update the worker, then update the API. A worker from 0.9 would apply a preview made by this version without its reorder points and alerts; this version's worker applies an older preview unchanged.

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
