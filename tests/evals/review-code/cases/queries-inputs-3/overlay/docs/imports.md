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
| `reorder_point` | no | The quantity at which the item should be ordered again, a whole number from 0 to 1,000,000. Blank keeps the current reorder point; a new item with a blank cell has none. |

A file without a `reorder_point` column leaves every reorder point as it is, so exports made before the column existed still load. [reorder.md](reorder.md) describes what a reorder point does.

A file holds at most 50,000 rows, and a SKU may appear once. Blank lines are skipped. A file with a header and no rows is refused.

Row errors are reported together, up to 20, under `details.problems` with each line number; `details.total` gives the full count.

## Life of an import

1. **Preview.** `POST /warehouses/:code/imports` reads the file, compares it with current stock, and stores the rows with status `previewed`. Nothing changes in stock. The response carries a summary and a fingerprint.
2. **Confirm.** `POST /imports/:id/confirm` with that fingerprint moves the import to `confirmed` and queues the work. A preview older than 24 hours is refused, and so is one whose warehouse stock changed after the preview.
3. **Apply.** The worker writes the new quantities and reorder points, records a stock movement for every changed quantity, opens and clears low-stock alerts ([reorder.md](reorder.md)), raises the warehouse's stock version, and sets status `applied`. It reads the stored rows in pages of 2,000. If stock changed between confirm and apply, the import ends as `failed` with a reason in `error`, and nothing is written. An import whose apply still fails on the job's last attempt also becomes `failed` and sends `import.failed`. An import whose worker dies during the last attempt stays `confirmed`, as [architecture.md](architecture.md) explains.

## Reading an import

`GET /imports/:id` answers at every stage. A client that confirmed an import asks again until `status` is `applied` or `failed`; `waitForImport` in `client/index.ts` does that once a second for up to ten minutes.

`alerts` counts the low-stock alerts the import raised and how many of them are still open, for example `{ "raised": 12, "open": 9 }`. Both are 0 until the import is applied.

## Summary

| Field | Meaning |
| --- | --- |
| `rows` | Rows read from the file |
| `creates`, `updates`, `unchanged` | Rows that add an item, change one, or match it already. A new reorder point counts as a change |
| `unitsAdded`, `unitsRemoved` | Total quantity going up and going down |
| `supplierChecked` | Whether the supplier catalogue was consulted |
| `warnings` | Up to 200 notes, each with `line`, `code`, and `message` |
| `warningsOmitted` | Count of warnings beyond the first 200 |

Warning codes are `large_drop`, for an item of 20 or more units that falls below half, and `discontinued`, for an item its supplier no longer sells.

## Fingerprint

The fingerprint is a SHA-256 over the warehouse, its stock version at preview, and every stored row. A client sends it back on confirm, which proves the user approved this exact preview.
