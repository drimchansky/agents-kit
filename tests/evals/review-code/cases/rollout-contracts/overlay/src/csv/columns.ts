import { AppError } from "../domain/errors.ts";
import type { CsvRecord, CsvTable } from "./parse.ts";

export const MAX_REPORTED_PROBLEMS = 20;

export interface RowProblem {
  readonly line: number;
  readonly message: string;
}

export interface ColumnSpec {
  readonly required: readonly string[];
  readonly optional: readonly string[];
}

export function columnName(cell: string): string {
  return cell.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

export function indexColumns(header: readonly string[], spec: ColumnSpec): Map<string, number> {
  const known = new Set<string>([...spec.required, ...spec.optional]);
  const positions = new Map<string, number>();
  const unknown: string[] = [];
  header.forEach((cell, index) => {
    const name = columnName(cell);
    if (!known.has(name)) unknown.push(cell.trim());
    else if (positions.has(name)) throw new AppError("invalid_csv", `the column "${name}" appears twice`);
    else positions.set(name, index);
  });
  if (unknown.length > 0) throw new AppError("invalid_csv", `unknown columns: ${unknown.join(", ")}`, { unknown });
  const missing = spec.required.filter(name => !positions.has(name));
  if (missing.length > 0) throw new AppError("invalid_csv", `missing columns: ${missing.join(", ")}`, { missing });
  return positions;
}

export function requireRecords(table: CsvTable, maxRows: number, noun: string): void {
  if (table.records.length === 0) throw new AppError("invalid_csv", "the file has a header but no rows");
  if (table.records.length > maxRows) {
    throw new AppError("import_too_large", `${noun} holds at most ${maxRows} rows`, { rows: table.records.length });
  }
}

export function extraCells(header: readonly string[], record: CsvRecord): RowProblem | null {
  if (record.cells.length <= header.length) return null;
  return { line: record.line, message: `the row has ${record.cells.length} cells but the header has ${header.length}` };
}

export function cellAt(cells: readonly string[], index: number | undefined): string {
  return index === undefined ? "" : (cells[index] ?? "").trim();
}

export function optionalText(cells: readonly string[], index: number | undefined): string | null {
  const value = cellAt(cells, index);
  return value === "" ? null : value;
}

export function refuseProblems(problems: readonly RowProblem[]): void {
  if (problems.length === 0) return;
  const unreadable = new Set(problems.map(problem => problem.line)).size;
  throw new AppError("invalid_csv", `${unreadable} rows cannot be read`, {
    problems: problems.slice(0, MAX_REPORTED_PROBLEMS),
    total: problems.length,
  });
}
