import type { Db } from "./handle.ts";

export const DEFAULT_BATCH_ROWS = 7000;

export interface BulkInsert<T> {
  readonly table: string;
  readonly columns: readonly string[];
  readonly values: (row: T) => readonly unknown[];
  readonly suffix?: string;
  readonly batchRows?: number;
}

export function chunk<T>(rows: readonly T[], size: number = DEFAULT_BATCH_ROWS): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new RangeError(`batch size must be a positive whole number: ${size}`);
  const batches: T[][] = [];
  for (let start = 0; start < rows.length; start += size) batches.push(rows.slice(start, start + size));
  return batches;
}

export function valuesClause(rowCount: number, columnCount: number): string {
  const tuples: string[] = [];
  for (let row = 0; row < rowCount; row += 1) {
    const cells: string[] = [];
    for (let column = 0; column < columnCount; column += 1) cells.push(`$${row * columnCount + column + 1}`);
    tuples.push(`(${cells.join(", ")})`);
  }
  return tuples.join(", ");
}

export async function insertMany<T>(db: Db, rows: readonly T[], spec: BulkInsert<T>): Promise<number> {
  let written = 0;
  for (const batch of chunk(rows, spec.batchRows)) {
    const params: unknown[] = [];
    for (const row of batch) {
      const cells = spec.values(row);
      if (cells.length !== spec.columns.length) {
        throw new Error(`${spec.table}: expected ${spec.columns.length} values for a row, got ${cells.length}`);
      }
      params.push(...cells);
    }
    const suffix = spec.suffix ? ` ${spec.suffix}` : "";
    const text = `INSERT INTO ${spec.table} (${spec.columns.join(", ")}) VALUES ${valuesClause(batch.length, spec.columns.length)}${suffix}`;
    written += (await db.query(text, params)).rowCount;
  }
  return written;
}
