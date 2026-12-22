# Supplier catalogue

Stockroom reads item facts from the supplier catalogue. The catalogue belongs to the purchasing team; Stockroom only reads it.

## Lookup

```
POST {SUPPLIER_BASE_URL}/v2/items/lookup
Authorization: Bearer {SUPPLIER_TOKEN}

{ "skus": ["BX-100", "BX-200"] }
```

`SUPPLIER_BASE_URL` may carry a path, such as a gateway prefix, with or without a closing slash.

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
| `packSize` | Units per pack. An item sold as single units has no `packSize`, or `0` on an entry made before the 2023 catalogue cleanup |
| `leadTimeDays` | Usual days from order to delivery; `null` while the supplier has no estimate |

A SKU the catalogue does not know is left out of `items`. The answer can therefore hold fewer entries than the request, or none.

## Failures

The catalogue answers 401 for a bad token, 429 with `retry-after` under load, and 5xx during maintenance, which runs most nights for a few minutes. `src/suppliers/client.ts` turns each of these, a timeout, and an unreadable body into `supplier_unavailable`.

Stockroom treats the catalogue as optional. A caller asks about at most 2,000 distinct supplier SKUs, and it goes on without the catalogue's facts when it has more or when the catalogue is down. [imports.md](imports.md) says what a preview does then.
