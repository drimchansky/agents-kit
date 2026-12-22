# Imports

An import replaces counted quantities for the items in one file, location by location. It never touches items the file leaves out, nor the locations it does not name for an item.

## File format

The file is UTF-8 CSV with a header row. Column names ignore case, and a space or hyphen reads as an underscore. An unknown column is an error, so a typo cannot drop data without notice.

| Column | Required | Meaning |
| --- | --- | --- |
| `sku` | yes | The item's SKU. Matching ignores case and outer spaces. |
| `quantity` | yes | The counted quantity at the row's location, a whole number from 0 to 1,000,000. |
| `name` | no | The item's name. Blank keeps the current name. A new item with no name takes its SKU. |
| `supplier_sku` | no | The supplier's SKU for the item. Blank keeps the current link. |
| `location` | no | The code of the location that was counted. Blank means the warehouse's default location. |

A file holds at most 50,000 rows. Blank lines are skipped. A file with a header and no rows is refused.

A row is the counted quantity of one SKU at one location, so a SKU may appear once per location. When a SKU appears on several lines, its `name` and `supplier_sku` come from its first line. A later line must leave them blank or repeat the same value; anything else is a row error.

A location must exist in the warehouse and must not be archived. A preview never creates a location; [locations.md](locations.md) describes how to add them.

Row errors are reported together, up to 20, under `details.problems` with each line number; `details.total` gives the full count.

## Example

```csv
sku,quantity,location,name
AB-1,8,,Packing tape
AB-1,3,A-01,
AB-1,2,Q-1,
AB-4,5,Q-1,Work gloves
```

This file sets AB-1 to 8 units at `MAIN`, 3 at `A-01`, and 2 at the quarantine location `Q-1`. AB-1's `quantity` becomes 11, and its stock view reports 2 as `quarantined`. AB-4 is new to the warehouse: it is created with `quantity` 0, since all five of its units sit in quarantine. Any other location that holds AB-1 keeps what it holds.

A blank location and `main` name the same location, and a later line of a SKU may not give it a different name. This file has two row errors:

```csv
sku,quantity,location,name
AB-1,8,,Packing tape
AB-1,6,main,
AB-1,3,A-01,
AB-1,2,Q-1,Tape
```

```json
{
  "error": {
    "code": "invalid_csv",
    "message": "2 rows cannot be read",
    "details": {
      "problems": [
        { "line": 3, "message": "sku AB-1 already appears at location main on line 2" },
        { "line": 5, "message": "name differs from line 2, where sku AB-1 first appears" }
      ],
      "total": 2
    }
  }
}
```

## Life of an import

1. **Preview.** `POST /warehouses/:code/imports` reads the file, compares each row with the quantity at its location, and stores the rows with status `previewed`. Nothing changes in stock. The response carries a summary and a fingerprint. A warehouse whose stock is not placed in locations yet answers 409 `stock_not_placed`.
2. **Confirm.** `POST /imports/:id/confirm` with that fingerprint moves the import to `confirmed` and queues the work. A preview older than 24 hours is refused, and so is one whose warehouse stock changed after the preview.
3. **Apply.** The worker writes the new quantity at each row's location, records a stock movement with the location for every changed quantity, raises the warehouse's stock version, and sets status `applied`. Units counted in a storage location change the item's `quantity`; units counted in a quarantine location do not. It reads the stored rows in pages of 2,000. If stock changed between confirm and apply, the import ends as `failed` with a reason in `error`, and nothing is written. The same happens when a location the rows name was archived after the preview. An import whose apply still fails on the job's last attempt also becomes `failed` and sends `import.failed`. An import whose worker dies during the last attempt stays `confirmed`, as [architecture.md](architecture.md) explains.

Rows stored before 0.10 carry no location; the worker applies them to the default location.

## Summary

| Field | Meaning |
| --- | --- |
| `rows` | Rows read from the file |
| `creates`, `updates`, `unchanged` | Rows whose SKU is new to the warehouse, rows that change a quantity, name, or supplier link, and rows that match already |
| `unitsAdded`, `unitsRemoved` | Total quantity going up and going down, location by location |
| `supplierChecked` | Whether the supplier catalogue was consulted |
| `warnings` | Up to 200 notes, each with `line`, `code`, and `message` |
| `warningsOmitted` | Count of warnings beyond the first 200 |

Warning codes are `large_drop`, for a row whose location held 20 or more units of the item and falls below half, and `discontinued`, for an item its supplier no longer sells. An item is warned about as discontinued once, on its first line.

## Fingerprint

The fingerprint is a SHA-256 over the warehouse, its stock version at preview, and every stored row, including each row's location. A client sends it back on confirm, which proves the user approved this exact preview.
