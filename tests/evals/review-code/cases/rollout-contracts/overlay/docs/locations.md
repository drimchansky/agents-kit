# Locations

A location is a place inside a warehouse that holds stock, such as a bin, a shelf, or a cage. Stockroom keeps a quantity for each item at each location.

## Codes

A location's code has 1 to 32 characters: letters, digits, `.`, `_`, and `-`. The code is kept as it was first written, without outer spaces. Matching ignores case and outer spaces, so `a-01` and `A-01` name the same location, and a warehouse cannot hold both. Codes are unique within a warehouse, not across warehouses.

## Kinds

| Kind | Holds |
| --- | --- |
| `storage` | Units that can be picked. This is the default. |
| `quarantine` | Units that are on hand but cannot be picked, such as returns waiting for a check or damaged goods. |

A location's kind is set when it is created and never changes. To change where units count, move them to a location of the other kind.

## What `quantity` means

An item's `quantity` in the item list counts the units in its storage locations. Units in quarantine locations are on hand but are not part of `quantity`. `GET /warehouses/:code/items/:sku/stock` reports them apart as `quarantined` and lists every location that holds the item.

Stockroom keeps `items.quantity` equal to the sum of the item's storage locations. Every change that touches a storage location changes `items.quantity` by the same amount in the same transaction.

No location holds more than 1,000,000 units of one item.

`GET /warehouses/north/items/AB-1/stock` for an item with 20 units in `MAIN`, 10 in `A-01`, and 3 in the quarantine location `Q-1` answers:

```json
{
  "sku": "AB-1",
  "name": "Packing tape",
  "quantity": 30,
  "quarantined": 3,
  "bins": [
    { "location": "A-01", "kind": "storage", "quantity": 10 },
    { "location": "MAIN", "kind": "storage", "quantity": 20 },
    { "location": "Q-1", "kind": "quarantine", "quantity": 3 }
  ]
}
```

Locations that hold none of the item are left out of `bins`. An item that no location holds has an empty `bins` list and `quantity` 0.

## The default location

Each warehouse has one default location, `MAIN`, of kind `storage`. A count row with no location goes there. The default location cannot be archived. The location list marks it with `"default": true`.

## Moves

`POST /warehouses/:code/moves` with `{"sku","from","to","quantity"}` moves units of one item between two locations of the warehouse.

- Both locations exist, are not archived, and differ.
- `quantity` is a whole number from 1 to 1,000,000, and the source holds at least that many. Otherwise the answer is 409 `insufficient_stock`, and `details.available` says how many the source holds.
- A move records two stock movements with reason `move`: minus the quantity at the source and plus the quantity at the destination.
- A move between two storage locations, or between two quarantine locations, leaves `quantity` as it is. A move from storage to quarantine lowers it, and a move from quarantine to storage raises it.

A move of 4 units from `MAIN` to `Q-1`:

```json
{ "sku": "AB-1", "from": "MAIN", "to": "Q-1", "quantity": 4 }
```

answers 201:

```json
{ "sku": "AB-1", "from": "MAIN", "to": "Q-1", "quantity": 4, "movedAt": "2026-03-02T09:30:00.000Z" }
```

When `Q-1` then holds 7 units and a move asks for 9 of them, the answer is 409:

```json
{ "error": { "code": "insufficient_stock", "message": "location Q-1 holds 7 of AB-1", "details": { "available": 7 } } }
```

## Adjustments

`POST /warehouses/:code/adjustments` with `{"sku","location","delta","reason"}` corrects the quantity at one location without a count.

| Reason | Use it for |
| --- | --- |
| `damaged` | Units that broke or spoiled |
| `found` | Units that turned up outside any count |
| `correction` | Any other fix |

`delta` is a whole number other than 0, from -1,000,000 to 1,000,000. The result may not go below 0, which is answered with 409 `insufficient_stock` and `details.available`, or above 1,000,000, which is answered with 400. An adjustment records one stock movement whose reason is the adjustment's reason. An adjustment at a storage location changes `quantity`; one at a quarantine location does not.

## Archiving

`POST /warehouses/:code/locations/:location/archive` archives a location. An archived location takes no new stock: moves, adjustments, and counts that name it are refused. It still shows in the location list with `archived=true`.

- A location that still holds units is refused with 409 `location_in_use`; `details.skus` counts the items it holds.
- The default location is refused with 409 `conflict`.
- Archiving an archived location returns it unchanged.

To empty a location before archiving it, list what it holds with `GET /warehouses/:code/locations/:location/stock`. Then move each item elsewhere, or adjust it to 0 with reason `correction` when the units are gone.

## Creating many locations

`POST /warehouses/:code/locations/bulk` takes a UTF-8 CSV file with a header row.

| Column | Required | Meaning |
| --- | --- | --- |
| `code` | yes | The location's code |
| `kind` | no | `storage` or `quarantine`. Blank means `storage`. |

Column names follow the rules of count files ([imports.md](imports.md)), and an unknown column is an error. A file holds at most 2,000 rows. A code that appears twice in the file is a row error. Row errors are reported together, up to 20, with `details.total`.

A code that the warehouse already has is left as it is, whatever kind the file gives, and is counted in `existing`. The answer is 201 `{"created":number,"existing":number}`.

## Errors

| Code | Status | When |
| --- | --- | --- |
| `stock_not_placed` | 409 | The warehouse's stock is not placed in locations yet |
| `insufficient_stock` | 409 | A move or adjustment would leave a location with fewer than 0 units |
| `location_archived` | 409 | A move or adjustment names an archived location |
| `location_in_use` | 409 | An archive names a location that still holds units |
| `conflict` | 409 | A new location's code is taken, or an archive names the default location |
| `not_found` | 404 | The warehouse, item, or location does not exist |
| `bad_request` | 400 | A field is missing or out of range, or a move names one location twice |
| `invalid_csv` | 422 | A location file has a bad header or row errors |
| `import_too_large` | 413 | A location file holds more than 2,000 rows |

## Placement

Placing a warehouse's stock creates its `MAIN` location and puts every item's current quantity there. It runs once per warehouse, in the `place_stock` job or when the worker applies a count for a warehouse that is not placed yet. Placing stock changes no quantity.

Until a warehouse is placed, every location and stock route, and every new count, answers 409 `stock_not_placed`. Upgrading to 0.10 places every warehouse; [upgrading.md](upgrading.md) gives the steps.

## Stock version

A preview stores its warehouse's stock version, and a count whose warehouse's version moved on cannot be confirmed or applied ([imports.md](imports.md)).

| Raises the stock version | Leaves it alone |
| --- | --- |
| Applying a count | Placing stock |
| A move | Creating a location |
| An adjustment | Archiving a location |

## Movements

`GET /warehouses/:code/locations/:location/movements` lists the stock movements at one location, newest first. Each carries the location's code. The default location's list also shows the movements recorded before locations existed; those have `"location": null`.

```json
{
  "movements": [
    { "id": "1042", "sku": "AB-1", "delta": -4, "reason": "move", "location": "MAIN", "importId": null, "occurredAt": "2026-03-02T09:30:00.000Z" },
    { "id": "877", "sku": "AB-1", "delta": 30, "reason": "import", "location": null, "importId": "6b1f2e7c-0a44-4d19-b3a8-5e9c2d7f1a60", "occurredAt": "2026-01-04T10:00:00.000Z" }
  ],
  "nextCursor": null
}
```

`GET /warehouses/:code/locations/:location/stock` lists the items a location holds, in SKU order, and leaves out items it holds none of. Both lists page with `limit` and `cursor`.

## Adding a warehouse

A warehouse and its `MAIN` location are inserted in one transaction. The foreign key from `warehouses.default_location_id` is checked at commit, so the warehouse row may name a location that the next statement inserts.

```sql
BEGIN;
INSERT INTO warehouses (id, code, name, default_location_id)
  VALUES ('9d2c41f6-0b8e-4c55-a6f0-6c0d2b1e7a31', 'east', 'East depot', '2f6b8c1a-7d44-4e0b-9a5e-3c1f0e8d6b22');
INSERT INTO locations (id, warehouse_id, code, code_key, kind, created_at)
  VALUES ('2f6b8c1a-7d44-4e0b-9a5e-3c1f0e8d6b22', '9d2c41f6-0b8e-4c55-a6f0-6c0d2b1e7a31', 'MAIN', 'main', 'storage', now());
COMMIT;
```
