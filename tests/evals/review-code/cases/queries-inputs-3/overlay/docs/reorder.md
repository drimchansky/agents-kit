# Reorder points

An item can carry a reorder point: the quantity at which it should be ordered again. Reorder points arrive through imports ([imports.md](imports.md)). An item without one is never low: it appears in no report and opens no alert.

An item is low while its quantity is at or below its reorder point. A reorder point of 0 is allowed: the item is low only once it has run out.

## Reorder report

`GET /warehouses/:code/reorder-report` lists the low items of one warehouse, the most depleted first: by quantity as a share of the reorder point, then by SKU.

```json
{
  "warehouse": "north",
  "generatedAt": "2026-03-02T09:30:00.000Z",
  "windowDays": 28,
  "supplierChecked": true,
  "truncated": false,
  "lines": [
    {
      "sku": "AB-2",
      "name": "Box, large",
      "quantity": 3,
      "reorderPoint": 10,
      "unitsUsed": 56,
      "supplierSku": "BX-200",
      "discontinued": false,
      "leadTimeDays": 6,
      "packSize": 25,
      "suggestedQuantity": 25
    }
  ]
}
```

Every low item has a line, whether or not it moved lately. `unitsUsed` is the quantity removed from the item over the last 28 days, from its stock movements, and is 0 for an item with no removal in that time.

### Suggested quantity

The suggestion brings an item back to its reorder point and adds what the warehouse is expected to use before the order arrives.

1. Cover is `unitsUsed` times the lead time plus three safety days, divided by 28 and rounded up.
2. The shortfall is the reorder point plus cover, minus the current quantity.
3. The suggestion is the shortfall rounded up to whole packs, and never less than one pack.

Pack size and lead time come from the supplier catalogue ([suppliers.md](suppliers.md)):

| Catalogue says | `packSize` | `leadTimeDays` |
| --- | --- | --- |
| Pack size and lead time | as given | as given |
| No pack size, because the item is sold as single units | 1 | as given |
| No estimate of the lead time | as given | 7 |
| Nothing: the item has no supplier link, or the catalogue does not list it | 1 | 7 |

A line whose supplier no longer sells the item has `discontinued` set and a `suggestedQuantity` of 0.

### Limits

The report holds at most 5,000 lines, the most depleted ones. `truncated` is `true` when more items qualified; raise reorder points less eagerly or split the warehouse.

`supplierChecked` is `false` when the catalogue was not consulted: it is not configured, it is down, or the report names more than 2,000 distinct supplier SKUs. Every line is then planned as single units with the seven-day lead time, and none is marked discontinued.

## Low-stock alerts

Applying an import opens an alert for each item the import leaves low that was not low before: its quantity fell to the reorder point, its reorder point rose to the quantity, or it is new and starts low. The alert records the quantity and the reorder point at that moment. When a later import takes the item back above its reorder point, the alert is cleared. An item has at most one open alert, and an item that stays low keeps the alert it has. A cleared alert is kept with the time it was cleared; no endpoint lists it yet.

`GET /warehouses/:code/low-stock-alerts?limit=&cursor=` lists the open alerts of one warehouse, newest first, paged like the item list.

```json
{
  "alerts": [
    { "sku": "AB-2", "name": "Box, large", "quantity": 3, "reorderPoint": 10, "importId": "6d0f1f0e-3c1b-4f0a-9d39-5f2f6f1c9b77", "raisedAt": "2026-03-01T07:00:00.000Z" }
  ],
  "nextCursor": null
}
```

Each alert that opens also sends the `item.low_stock` webhook ([webhooks.md](webhooks.md)). An import's own answer counts the alerts it raised ([imports.md](imports.md)).
