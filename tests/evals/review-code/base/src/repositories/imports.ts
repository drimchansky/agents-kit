import type { Db } from "../db/handle.ts";
import { iso, isoOrNull, one } from "../db/handle.ts";
import type { ImportRecord, ImportStatus, ImportSummary } from "../domain/types.ts";

const COLUMNS =
  "id, warehouse_id, status, filename, row_count, fingerprint, base_stock_version, summary, created_by, created_at, confirmed_at, applied_at, error";

interface ImportDbRow {
  readonly id: string;
  readonly warehouse_id: string;
  readonly status: ImportStatus;
  readonly filename: string;
  readonly row_count: number;
  readonly fingerprint: string;
  readonly base_stock_version: number;
  readonly summary: ImportSummary;
  readonly created_by: string;
  readonly created_at: Date | string;
  readonly confirmed_at: Date | string | null;
  readonly applied_at: Date | string | null;
  readonly error: string | null;
}

function toRecord(row: ImportDbRow): ImportRecord {
  return {
    id: row.id,
    warehouseId: row.warehouse_id,
    status: row.status,
    filename: row.filename,
    rowCount: row.row_count,
    fingerprint: row.fingerprint,
    baseStockVersion: row.base_stock_version,
    summary: row.summary,
    createdBy: row.created_by,
    createdAt: iso(row.created_at),
    confirmedAt: isoOrNull(row.confirmed_at),
    appliedAt: isoOrNull(row.applied_at),
    error: row.error,
  };
}

function required(row: ImportDbRow | undefined, id: string): ImportRecord {
  if (!row) throw new Error(`import ${id} disappeared during an update`);
  return toRecord(row);
}

export async function insert(tx: Db, record: ImportRecord): Promise<void> {
  await tx.query(
    "INSERT INTO imports (id, warehouse_id, status, filename, row_count, fingerprint, base_stock_version, summary, created_by, created_at) " +
      "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
    [
      record.id,
      record.warehouseId,
      record.status,
      record.filename,
      record.rowCount,
      record.fingerprint,
      record.baseStockVersion,
      JSON.stringify(record.summary),
      record.createdBy,
      record.createdAt,
    ],
  );
}

export async function findById(db: Db, id: string): Promise<ImportRecord | null> {
  const row = await one<ImportDbRow>(db, `SELECT ${COLUMNS} FROM imports WHERE id = $1`, [id]);
  return row ? toRecord(row) : null;
}

export async function lockById(tx: Db, id: string): Promise<ImportRecord | null> {
  const row = await one<ImportDbRow>(tx, `SELECT ${COLUMNS} FROM imports WHERE id = $1 FOR UPDATE`, [id]);
  return row ? toRecord(row) : null;
}

export async function markConfirmed(tx: Db, id: string, at: Date): Promise<ImportRecord> {
  const row = await one<ImportDbRow>(
    tx,
    `UPDATE imports SET status = 'confirmed', confirmed_at = $2 WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, at],
  );
  return required(row, id);
}

export async function markApplied(tx: Db, id: string, at: Date): Promise<ImportRecord> {
  const row = await one<ImportDbRow>(
    tx,
    `UPDATE imports SET status = 'applied', applied_at = $2, error = NULL WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, at],
  );
  return required(row, id);
}

export async function markFailed(tx: Db, id: string, reason: string): Promise<ImportRecord> {
  const row = await one<ImportDbRow>(tx, `UPDATE imports SET status = 'failed', error = $2 WHERE id = $1 RETURNING ${COLUMNS}`, [
    id,
    reason,
  ]);
  return required(row, id);
}
