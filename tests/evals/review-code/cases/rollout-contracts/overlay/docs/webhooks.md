# Webhooks

A subscription names an `https` URL and the events it wants for one warehouse.

| Event | Sent when | `data` |
| --- | --- | --- |
| `import.applied` | An import finished writing stock | `{importId, warehouse, rows}` |
| `import.failed` | An import was refused at apply time, or its apply still failed on the job's last attempt | `{importId, warehouse, reason}` |
| `stock.moved` | Units moved between two locations | `{warehouse, sku, from, to, quantity}` |
| `stock.adjusted` | The quantity at a location was adjusted | `{warehouse, sku, location, delta, reason}` |

`from`, `to`, and `location` are location codes. A `stock.adjusted` event's `reason` is `damaged`, `found`, or `correction`.

A move of 4 units of AB-1 from `MAIN` to `Q-1` sends:

```json
{
  "id": "3f0c9a52-6d1e-4b7a-8e25-91c4d7f0b6a3",
  "event": "stock.moved",
  "data": { "warehouse": "north", "sku": "AB-1", "from": "MAIN", "to": "Q-1", "quantity": 4 }
}
```

A move or an adjustment that is refused sends nothing.

## Delivery

Each delivery is a `POST` with a JSON body `{id, event, data}`. `id` stays the same across retries, so a receiver can drop repeats.

The `x-stockroom-signature` header is `t=<unix seconds>,v1=<hex>`. The hex value is an HMAC-SHA256, keyed with the subscription's secret, over `<t>.<body>`. `verify` in `src/webhooks/sign.ts` shows the check, including a five-minute limit on the age of `t`.

Any 2xx answer within 10 seconds counts as delivered. Redirects are not followed.

## Retries and pauses

A failed delivery is retried by the job queue, up to five attempts, with a delay that doubles from 30 seconds. After the last attempt the delivery is marked `abandoned`. A delivery whose worker dies during the last attempt stays `pending`, as [architecture.md](architecture.md) explains.

Five failures in a row pause a subscription for 15 minutes. Attempts during the pause fail without a request. The first success clears the count and the pause.
