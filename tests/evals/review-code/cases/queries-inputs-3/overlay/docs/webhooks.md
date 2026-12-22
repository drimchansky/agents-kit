# Webhooks

A subscription names an `https` URL and the events it wants for one warehouse.

| Event | Sent when | `data` |
| --- | --- | --- |
| `import.applied` | An import finished writing stock | `{importId, warehouse, rows}` |
| `import.failed` | An import was refused at apply time, or its apply still failed on the job's last attempt | `{importId, warehouse, reason}` |
| `item.low_stock` | An import took an item to or below its reorder point | `{warehouse, sku, quantity, reorderPoint, importId}` |

`item.low_stock` is sent once for each alert that opens ([reorder.md](reorder.md)), so a count that takes many items low sends one event per item. An item that stays low through later counts sends nothing more until it has recovered.

## Delivery

Each delivery is a `POST` with a JSON body `{id, event, data}`. `id` stays the same across retries, so a receiver can drop repeats.

The `x-stockroom-signature` header is `t=<unix seconds>,v1=<hex>`. The hex value is an HMAC-SHA256, keyed with the subscription's secret, over `<t>.<body>`. `verify` in `src/webhooks/sign.ts` shows the check, including a five-minute limit on the age of `t`.

Any 2xx answer within 10 seconds counts as delivered. Redirects are not followed.

## Retries and pauses

A failed delivery is retried by the job queue, up to five attempts, with a delay that doubles from 30 seconds. After the last attempt the delivery is marked `abandoned`. A delivery whose worker dies during the last attempt stays `pending`, as [architecture.md](architecture.md) explains.

Five failures in a row pause a subscription for 15 minutes. Attempts during the pause fail without a request. The first success clears the count and the pause.
