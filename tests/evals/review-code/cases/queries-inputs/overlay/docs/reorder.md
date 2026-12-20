# Reorder report

An item can carry a reorder point: the quantity at which it should be ordered again. Reorder points arrive through imports ([imports.md](imports.md)). An item without one never appears in the report.

`GET /warehouses/:code/reorder-report` lists the items whose quantity is at or below their reorder point, in SKU order.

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
      "leadTimeDays": 6,
      "packSize": 25,
      "suggestedQuantity": 25
    }
  ]
}
```

## Suggested quantity

The suggestion brings an item back to its reorder point and adds what the warehouse is expected to use before the order arrives.

1. `unitsUsed` is the quantity removed from the item over the last 28 days, from its stock movements.
2. Daily use is `unitsUsed / 28`.
3. Cover is daily use times the supplier's lead time plus three safety days, rounded up.
4. The shortfall is the reorder point plus cover, minus the current quantity.
5. The suggestion is the shortfall rounded up to whole packs, and never less than one pack.

Lead time and pack size come from the supplier catalogue ([suppliers.md](suppliers.md)). An item with no supplier link, or one the catalogue does not know, is planned as single units with a lead time of seven days. The same lead time stands in while the supplier has no estimate.

## Limits

The report holds at most 5,000 lines. `truncated` is `true` when more items qualified; raise reorder points less eagerly or split the warehouse.

`supplierChecked` is `false` when the catalogue was not consulted: it is not configured, it is down, or the report names more than 2,000 distinct supplier SKUs. Every line is then planned as single units with the seven-day lead time.
