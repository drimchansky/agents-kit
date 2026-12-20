# Supplier catalogue

Stockroom reads item facts from the supplier catalogue. The catalogue belongs to the purchasing team; Stockroom only reads it.

## Lookup

```
POST {SUPPLIER_BASE_URL}/v2/items/lookup
Authorization: Bearer {SUPPLIER_TOKEN}

{ "skus": ["BX-100", "BX-200"] }
```

A request names 1 to 100 SKUs. An empty list is answered with 400.

```json
{
  "items": [
    { "sku": "BX-100", "name": "Box, small", "packSize": 25, "leadTimeDays": 6 },
    { "sku": "BX-200", "name": "Box, large", "discontinued": true, "leadTimeDays": null }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `sku` | The supplier's SKU, as sent |
| `name` | The supplier's name for the item |
| `discontinued` | Present and `true` when the supplier no longer sells the item; left out otherwise |
| `packSize` | Units per pack. Left out for an item sold as single units |
| `leadTimeDays` | Usual days from order to delivery; `null` while the supplier has no estimate |

A SKU the catalogue does not know is left out of `items`. The answer can therefore hold fewer entries than the request, or none.

## Failures

The catalogue answers 401 for a bad token, 429 with `retry-after` under load, and 5xx during maintenance, which runs most nights for a few minutes. `src/suppliers/client.ts` turns each of these, a timeout, and an unreadable body into `supplier_unavailable`.

Stockroom uses the catalogue during an import preview, to warn about discontinued items. A preview with more than 2,000 distinct supplier SKUs skips the check, and so does one made while the catalogue is down.
