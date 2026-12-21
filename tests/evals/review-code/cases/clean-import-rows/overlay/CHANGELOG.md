# Changelog

## 0.10.0

- `GET /imports/:id/rows` lists the rows stored for an import, in pages.
- `client/index.ts`: `listImportRows` reads one page of an import's rows, and `allImportRows` reads every page.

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
