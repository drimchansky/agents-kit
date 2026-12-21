# Transfers

A transfer moves units of items from one warehouse to another. The source gives the units up when the worker dispatches the transfer. The destination gets them when it reports the delivery.

## Requesting a transfer

`POST /warehouses/:code/transfers` asks for a transfer out of the warehouse in the path:

```json
{ "destination": "south", "reference": "PO-1182", "lines": [{ "sku": "AB-1", "quantity": 40 }] }
```

- `destination` is the code of another warehouse.
- `reference` is optional text of up to 120 characters. A source warehouse can use a reference once; a second request with it answers 409 `conflict`, and `details.transferId` names the first transfer. A client that repeats a request after a timeout therefore cannot move the stock twice.
- `lines` holds 1 to 2,000 entries. A SKU may appear once, matching ignores case and outer spaces, and a quantity is a whole number from 1 to 1,000,000.
- Every SKU must be an item of the source. Line errors are reported together, up to 20, under `details.problems` with each entry's index; `details.total` gives the full count.

The request does not look at quantities. Stock is checked when the worker dispatches the transfer, with the source warehouse locked. Each line stores the item's SKU, name, and supplier link as the source has them at that moment.

## Life of a transfer

| Status | Meaning |
| --- | --- |
| `requested` | The transfer is stored and a `dispatch_transfer` job is queued. |
| `in_transit` | The worker took the units from the source. `dueAt` is 14 days after the dispatch. |
| `receiving` | The destination reported the delivery and a `receive_transfer` job is queued. |
| `received` | The worker added the units at the destination. |
| `returned` | Nobody reported the delivery by `dueAt`, and the units went back to the source. |
| `cancelled` | The transfer was cancelled before the worker dispatched it. |
| `failed` | The source held too little of one or more items at dispatch. `error` names up to five of them. Nothing was moved. |

`received`, `returned`, `cancelled`, and `failed` are final, and `closedAt` says when the transfer got there.

`POST /transfers/:id/cancel` works only while the status is `requested`. Later it answers 409 `transfer_not_cancellable`.

## Reporting a delivery

`POST /transfers/:id/receive` reports that the goods arrived. With no body, every line arrived in full. A body names the lines that arrived short:

```json
{ "lines": [{ "sku": "AB-1", "quantity": 36 }, { "sku": "AB-7", "quantity": 0 }] }
```

A line the body leaves out arrived in full. A quantity may be 0, and it may not exceed the quantity sent. The call answers 409 `transfer_not_receivable` unless the transfer is `in_transit`, so a delivery can be reported once.

The worker then adds the received quantities at the destination. An item the destination did not have is created from the line's SKU, name, and supplier link. Units that did not arrive are added nowhere: `receivedUnits` on the transfer shows what arrived, and the `transfer.received` event carries `shortUnits`.

`GET /transfers/:id/lines` lists the lines in order, with `receivedQuantity` set on each line a report named.

## Overdue transfers

A transfer can still be reported after `dueAt`, as long as it is `in_transit`. Once a minute each worker looks for transfers past `dueAt`, up to 20 at a time, puts their units back at the source, and sets the status `returned`.

## Stock movements

Every quantity a transfer changes writes a stock movement that carries the transfer's id. The reason is `transfer_out` at dispatch, `transfer_in` at the destination, and `transfer_return` for an overdue transfer.
