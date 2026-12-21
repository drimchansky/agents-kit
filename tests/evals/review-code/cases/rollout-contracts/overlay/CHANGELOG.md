# Changelog

## 0.10.0

Upgrade with docs/upgrading.md.

- Stock is kept by location. Each warehouse gets a default location, `MAIN`, that holds its stock from before the upgrade.
- An item's `quantity` counts the units in storage locations. Units in quarantine locations are on hand but cannot be picked.
- Routes to list, create, bulk create, and archive locations, to read a location's stock and movements, and to read an item's stock by location.
- `POST /warehouses/:code/moves` and `POST /warehouses/:code/adjustments`, with the webhook events `stock.moved` and `stock.adjusted`.
- Count files take an optional `location` column, and a SKU may appear once per location.
- Error codes `insufficient_stock`, `location_archived`, `location_in_use`, and `stock_not_placed`.
- `migrate --to <version>`, `rollback`, and `place-stock` commands. `serve` and `work` refuse to start while a migration is not applied.
- `client/index.ts`: `getItemStock`, `listLocations`, `allLocations`, `createLocation`, `createLocations`, `archiveLocation`, `listBinStock`, `allBinStock`, `listBinMovements`, `moveStock`, and `adjustStock`.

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
