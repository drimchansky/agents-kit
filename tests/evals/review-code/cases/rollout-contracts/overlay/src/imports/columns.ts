import type { RowProblem } from "../csv/columns.ts";
import { cellAt, extraCells, indexColumns, optionalText, refuseProblems, requireRecords } from "../csv/columns.ts";
import type { CsvTable } from "../csv/parse.ts";
import { DEFAULT_LOCATION_CODE, codeKey, codeProblem } from "../locations/codes.ts";

export const MAX_IMPORT_ROWS = 50_000;
export const MAX_QUANTITY = 1_000_000;

const COLUMNS = { required: ["sku", "quantity"], optional: ["name", "supplier_sku", "location"] };
const WHOLE_NUMBER = /^\d{1,9}$/;

export interface ParsedRow {
  readonly line: number;
  readonly sku: string;
  readonly skuKey: string;
  readonly name: string | null;
  readonly quantity: number;
  readonly supplierSku: string | null;
  readonly location: string | null;
  readonly locationKey: string;
}

interface FirstLine {
  readonly line: number;
  readonly name: string | null;
  readonly supplierSku: string | null;
  readonly locations: Map<string, number>;
}

export function normalizeSku(sku: string): string {
  return sku.trim().toLowerCase();
}

function differs(first: string | null, later: string | null): boolean {
  return later !== null && later !== first;
}

export function readRows(table: CsvTable): ParsedRow[] {
  const columns = indexColumns(table.header, COLUMNS);
  requireRecords(table, MAX_IMPORT_ROWS, "an import");

  const problems: RowProblem[] = [];
  const firstBySku = new Map<string, FirstLine>();
  const rows: ParsedRow[] = [];

  for (const record of table.records) {
    const tooWide = extraCells(table.header, record);
    if (tooWide !== null) {
      problems.push(tooWide);
      continue;
    }

    const sku = cellAt(record.cells, columns.get("sku"));
    const rawQuantity = cellAt(record.cells, columns.get("quantity"));
    const name = optionalText(record.cells, columns.get("name"));
    const supplierSku = optionalText(record.cells, columns.get("supplier_sku"));
    const location = optionalText(record.cells, columns.get("location"));
    const skuKey = normalizeSku(sku);
    const locationKey = codeKey(location ?? DEFAULT_LOCATION_CODE);
    const first = sku === "" ? undefined : firstBySku.get(skuKey);
    const before = problems.length;

    if (sku === "") problems.push({ line: record.line, message: "sku is required" });
    if (rawQuantity === "") {
      problems.push({ line: record.line, message: "quantity is required" });
    } else if (!WHOLE_NUMBER.test(rawQuantity) || Number(rawQuantity) > MAX_QUANTITY) {
      problems.push({ line: record.line, message: `quantity must be a whole number from 0 to ${MAX_QUANTITY}` });
    }
    const badLocation = location === null ? null : codeProblem(location, "location");
    if (badLocation !== null) problems.push({ line: record.line, message: badLocation });
    if (first !== undefined) {
      const sameLocation = first.locations.get(locationKey);
      if (badLocation === null && sameLocation !== undefined) {
        problems.push({ line: record.line, message: `sku ${sku} already appears at location ${location ?? DEFAULT_LOCATION_CODE} on line ${sameLocation}` });
      }
      if (differs(first.name, name)) {
        problems.push({ line: record.line, message: `name differs from line ${first.line}, where sku ${sku} first appears` });
      }
      if (differs(first.supplierSku, supplierSku)) {
        problems.push({ line: record.line, message: `supplier_sku differs from line ${first.line}, where sku ${sku} first appears` });
      }
    }
    if (problems.length > before) continue;

    if (first === undefined) {
      firstBySku.set(skuKey, { line: record.line, name, supplierSku, locations: new Map([[locationKey, record.line]]) });
    } else {
      first.locations.set(locationKey, record.line);
    }
    rows.push({
      line: record.line,
      sku,
      skuKey,
      name: first ? first.name : name,
      quantity: Number(rawQuantity),
      supplierSku: first ? first.supplierSku : supplierSku,
      location,
      locationKey,
    });
  }

  refuseProblems(problems);
  return rows;
}
