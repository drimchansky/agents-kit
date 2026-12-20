import type { CsvTable } from "../csv/parse.ts";
import { AppError } from "../domain/errors.ts";

export const MAX_IMPORT_ROWS = 50_000;
export const MAX_QUANTITY = 1_000_000;

const MAX_REPORTED_PROBLEMS = 20;
const REQUIRED_COLUMNS = ["sku", "quantity"] as const;
const OPTIONAL_COLUMNS = ["name", "supplier_sku", "reorder_point"] as const;
const WHOLE_NUMBER = /^\d{1,9}$/;
const COUNT_RANGE = `a whole number from 0 to ${MAX_QUANTITY}`;

export interface ParsedRow {
  readonly line: number;
  readonly sku: string;
  readonly skuKey: string;
  readonly name: string | null;
  readonly quantity: number;
  readonly reorderPoint: number | null;
  readonly supplierSku: string | null;
}

export interface RowProblem {
  readonly line: number;
  readonly message: string;
}

export function normalizeSku(sku: string): string {
  return sku.trim().toLowerCase();
}

function columnName(cell: string): string {
  return cell.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function indexColumns(header: readonly string[]): Map<string, number> {
  const known = new Set<string>([...REQUIRED_COLUMNS, ...OPTIONAL_COLUMNS]);
  const positions = new Map<string, number>();
  const unknown: string[] = [];
  header.forEach((cell, index) => {
    const name = columnName(cell);
    if (!known.has(name)) unknown.push(cell.trim());
    else if (positions.has(name)) throw new AppError("invalid_csv", `the column "${name}" appears twice`);
    else positions.set(name, index);
  });
  if (unknown.length > 0) throw new AppError("invalid_csv", `unknown columns: ${unknown.join(", ")}`, { unknown });
  const missing = REQUIRED_COLUMNS.filter(name => !positions.has(name));
  if (missing.length > 0) throw new AppError("invalid_csv", `missing columns: ${missing.join(", ")}`, { missing });
  return positions;
}

function cellAt(cells: readonly string[], index: number | undefined): string {
  return index === undefined ? "" : (cells[index] ?? "").trim();
}

function optionalText(cells: readonly string[], index: number | undefined): string | null {
  const value = cellAt(cells, index);
  return value === "" ? null : value;
}

function countCell(raw: string): number | null {
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 && value <= MAX_QUANTITY ? value : null;
}

export function readRows(table: CsvTable): ParsedRow[] {
  const columns = indexColumns(table.header);
  if (table.records.length === 0) throw new AppError("invalid_csv", "the file has a header but no rows");
  if (table.records.length > MAX_IMPORT_ROWS) {
    throw new AppError("import_too_large", `an import holds at most ${MAX_IMPORT_ROWS} rows`, { rows: table.records.length });
  }

  const reorderColumn = columns.get("reorder_point");
  const problems: RowProblem[] = [];
  const firstLineByKey = new Map<string, number>();
  const rows: ParsedRow[] = [];

  for (const record of table.records) {
    const sku = cellAt(record.cells, columns.get("sku"));
    const rawQuantity = cellAt(record.cells, columns.get("quantity"));
    const skuKey = normalizeSku(sku);
    const before = problems.length;

    if (sku === "") problems.push({ line: record.line, message: "sku is required" });
    if (rawQuantity === "") {
      problems.push({ line: record.line, message: "quantity is required" });
    } else if (!WHOLE_NUMBER.test(rawQuantity) || Number(rawQuantity) > MAX_QUANTITY) {
      problems.push({ line: record.line, message: `quantity must be ${COUNT_RANGE}` });
    }
    const reorderPoint = reorderColumn === undefined ? null : countCell(cellAt(record.cells, reorderColumn));
    if (reorderColumn !== undefined && reorderPoint === null) {
      problems.push({ line: record.line, message: `reorder_point must be ${COUNT_RANGE}` });
    }
    const firstLine = firstLineByKey.get(skuKey);
    if (sku !== "" && firstLine !== undefined) {
      problems.push({ line: record.line, message: `sku ${sku} already appears on line ${firstLine}` });
    }
    if (problems.length > before) continue;

    firstLineByKey.set(skuKey, record.line);
    rows.push({
      line: record.line,
      sku,
      skuKey,
      name: optionalText(record.cells, columns.get("name")),
      quantity: Number(rawQuantity),
      reorderPoint,
      supplierSku: optionalText(record.cells, columns.get("supplier_sku")),
    });
  }

  if (problems.length > 0) {
    throw new AppError("invalid_csv", `${problems.length} rows cannot be read`, {
      problems: problems.slice(0, MAX_REPORTED_PROBLEMS),
      total: problems.length,
    });
  }
  return rows;
}
