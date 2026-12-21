import type { Db } from "../db/handle.ts";
import { iso, isoOrNull, one } from "../db/handle.ts";
import type { Transfer, TransferStatus } from "../domain/types.ts";

const COLUMNS =
  "id, source_id, destination_id, status, reference, line_count, units, received_units, created_by, created_at, dispatched_at, due_at, closed_at, error";

export type Direction = "outgoing" | "incoming";

const SIDE: Readonly<Record<Direction, string>> = { outgoing: "source_id", incoming: "destination_id" };

export interface PageKey {
  readonly createdAt: string;
  readonly id: string;
}

interface TransferRow {
  readonly id: string;
  readonly source_id: string;
  readonly destination_id: string;
  readonly status: TransferStatus;
  readonly reference: string | null;
  readonly line_count: number;
  readonly units: number;
  readonly received_units: number | null;
  readonly created_by: string;
  readonly created_at: Date | string;
  readonly dispatched_at: Date | string | null;
  readonly due_at: Date | string | null;
  readonly closed_at: Date | string | null;
  readonly error: string | null;
}

function toTransfer(row: TransferRow): Transfer {
  return {
    id: row.id,
    sourceId: row.source_id,
    destinationId: row.destination_id,
    status: row.status,
    reference: row.reference,
    lineCount: row.line_count,
    units: row.units,
    receivedUnits: row.received_units,
    createdBy: row.created_by,
    createdAt: iso(row.created_at),
    dispatchedAt: isoOrNull(row.dispatched_at),
    dueAt: isoOrNull(row.due_at),
    closedAt: isoOrNull(row.closed_at),
    error: row.error,
  };
}

async function change(tx: Db, id: string, assignments: string, params: readonly unknown[]): Promise<Transfer> {
  const row = await one<TransferRow>(tx, `UPDATE transfers SET ${assignments} WHERE id = $1 RETURNING ${COLUMNS}`, [id, ...params]);
  if (!row) throw new Error(`transfer ${id} disappeared during an update`);
  return toTransfer(row);
}

export async function insert(tx: Db, transfer: Transfer): Promise<boolean> {
  const result = await tx.query(
    "INSERT INTO transfers (id, source_id, destination_id, status, reference, line_count, units, created_by, created_at) " +
      "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (source_id, reference) WHERE reference IS NOT NULL DO NOTHING",
    [
      transfer.id,
      transfer.sourceId,
      transfer.destinationId,
      transfer.status,
      transfer.reference,
      transfer.lineCount,
      transfer.units,
      transfer.createdBy,
      transfer.createdAt,
    ],
  );
  return result.rowCount === 1;
}

export async function findById(db: Db, id: string): Promise<Transfer | null> {
  const row = await one<TransferRow>(db, `SELECT ${COLUMNS} FROM transfers WHERE id = $1`, [id]);
  return row ? toTransfer(row) : null;
}

export async function findByReference(db: Db, sourceId: string, reference: string): Promise<Transfer | null> {
  const row = await one<TransferRow>(db, `SELECT ${COLUMNS} FROM transfers WHERE source_id = $1 AND reference = $2`, [sourceId, reference]);
  return row ? toTransfer(row) : null;
}

export async function lockById(tx: Db, id: string): Promise<Transfer | null> {
  const row = await one<TransferRow>(tx, `SELECT ${COLUMNS} FROM transfers WHERE id = $1 FOR UPDATE`, [id]);
  return row ? toTransfer(row) : null;
}

export async function listPage(db: Db, warehouseId: string, direction: Direction, before: PageKey | null, limit: number): Promise<Transfer[]> {
  const result = await db.query<TransferRow>(
    `SELECT ${COLUMNS} FROM transfers WHERE ${SIDE[direction]} = $1 ` +
      "AND ($2::timestamptz IS NULL OR (created_at, id) < ($2::timestamptz, $3::uuid)) ORDER BY created_at DESC, id DESC LIMIT $4",
    [warehouseId, before?.createdAt ?? null, before?.id ?? null, limit],
  );
  return result.rows.map(toTransfer);
}

export async function claimOverdue(db: Db, now: Date, limit: number): Promise<Transfer[]> {
  const result = await db.query<TransferRow>(
    `SELECT ${COLUMNS} FROM transfers WHERE status = 'in_transit' AND due_at < $1 ORDER BY due_at, id LIMIT $2 FOR UPDATE SKIP LOCKED`,
    [now, limit],
  );
  return result.rows.map(toTransfer);
}

export async function markInTransit(tx: Db, id: string, at: Date, dueAt: Date): Promise<Transfer> {
  return change(tx, id, "status = 'in_transit', dispatched_at = $2, due_at = $3", [at, dueAt]);
}

export async function markReceiving(tx: Db, id: string): Promise<Transfer> {
  return change(tx, id, "status = 'receiving'", []);
}

export async function markReceived(tx: Db, id: string, receivedUnits: number, at: Date): Promise<Transfer> {
  return change(tx, id, "status = 'received', received_units = $2, closed_at = $3", [receivedUnits, at]);
}

export async function markReturned(tx: Db, id: string, at: Date): Promise<Transfer> {
  return change(tx, id, "status = 'returned', closed_at = $2", [at]);
}

export async function markCancelled(tx: Db, id: string, at: Date): Promise<Transfer> {
  return change(tx, id, "status = 'cancelled', closed_at = $2", [at]);
}

export async function markFailed(tx: Db, id: string, reason: string, at: Date): Promise<Transfer> {
  return change(tx, id, "status = 'failed', error = $2, closed_at = $3", [reason, at]);
}
