# Imports

An import replaces counted quantities for the items in one file. It never touches items the file leaves out.

## File format

The file is UTF-8 CSV with a header row. Column names ignore case, and a space or hyphen reads as an underscore. An unknown column is an error, so a typo cannot drop data without notice.

| Column | Required | Meaning |
| --- | --- | --- |
| `sku` | yes | The item's SKU. Matching ignores case and outer spaces. |
| `quantity` | yes | The counted quantity, a whole number from 0 to 1,000,000. |
| `name` | no | The item's name. Blank keeps the current name. A new item with no name takes its SKU. |
| `supplier_sku` | no | The supplier's SKU for the item. Blank keeps the current link. |

A file holds at most 50,000 rows, and a SKU may appear once. Blank lines are skipped. A file with a header and no rows is refused.

Row errors are reported together, up to 20, under `details.problems` with each line number; `details.total` gives the full count.

## Life of an import

1. **Preview.** `POST /warehouses/:code/imports` reads the file, compares it with current stock, and stores the rows with status `previewed`. Nothing changes in stock. The response carries a summary and a fingerprint.
2. **Confirm.** `POST /imports/:id/confirm` with that fingerprint moves the import to `confirmed` and queues the work. A preview older than 24 hours is refused, and so is one whose warehouse stock changed after the preview.
3. **Apply.** The worker writes the new quantities, records a stock movement for every changed quantity, raises the warehouse's stock version, and sets status `applied`. It reads the stored rows in pages of 2,000. If stock changed between confirm and apply, the import ends as `failed` with a reason in `error`, and nothing is written. An import whose apply still fails on the job's last attempt also becomes `failed` and sends `import.failed`. An import whose worker dies during the last attempt stays `confirmed`, as [architecture.md](architecture.md) explains.

## Rows

`GET /imports/:id/rows` returns the stored rows in file order, so a screen can show what an import changes before the user confirms it. It pages like the item list: `limit` runs from 1 to 200 and defaults to 50, and `nextCursor` goes back as `cursor`.

| Field | Meaning |
| --- | --- |
| `line` | The line of the file the row starts on |
| `sku` | The SKU as the file gives it, without outer spaces |
| `name` | The name the item gets: the file's, the current one where the file leaves it blank, or the SKU for a new item with no name |
| `quantity` | The counted quantity |
| `supplierSku` | The supplier link the item gets: the file's, or the current one where the file leaves it blank |
| `action` | `create` for a SKU the warehouse lacks, `update` for an item the row changes, and `unchanged` for an item that already matches the row |

Rows are stored once, at preview, and never change afterwards. Each `action` compares the row with stock as it was at the preview. An applied or failed import keeps its rows, so the list still shows what that import asked for.

## Summary

| Field | Meaning |
| --- | --- |
| `rows` | Rows read from the file |
| `creates`, `updates`, `unchanged` | Rows that add an item, change one, or match it already |
| `unitsAdded`, `unitsRemoved` | Total quantity going up and going down |
| `supplierChecked` | Whether the supplier catalogue was consulted |
| `warnings` | Up to 200 notes, each with `line`, `code`, and `message` |
| `warningsOmitted` | Count of warnings beyond the first 200 |

Warning codes are `large_drop`, for an item of 20 or more units that falls below half, and `discontinued`, for an item its supplier no longer sells.

## Fingerprint

The fingerprint is a SHA-256 over the warehouse, its stock version at preview, and every stored row. A client sends it back on confirm, which proves the user approved this exact preview.
