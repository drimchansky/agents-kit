import { insertMany } from "../db/bulk.ts";
import type { Db } from "../db/handle.ts";
import type { TransferLine } from "../domain/types.ts";

const WRITE_COLUMNS = ["transfer_id", "line", "sku", "sku_key", "name", "supplier_sku", "quantity"] as const;
const COLUMNS = "line, sku, sku_key, name, supplier_sku, quantity, received_quantity";

interface LineRow {
  readonly line: number;
  readonly sku: string;
  readonly sku_key: string;
  readonly name: string;
  readonly supplier_sku: string | null;
  readonly quantity: number;
  readonly received_quantity: number | null;
}

export interface ReceivedQuantity {
  readonly skuKey: string;
  readonly quantity: number;
}

function toLine(row: LineRow): TransferLine {
  return {
    line: row.line,
    sku: row.sku,
    skuKey: row.sku_key,
    name: row.name,
    supplierSku: row.supplier_sku,
    quantity: row.quantity,
    receivedQuantity: row.received_quantity,
  };
}

export async function insertAll(tx: Db, transferId: string, lines: readonly TransferLine[]): Promise<number> {
  return insertMany(tx, lines, {
    table: "transfer_lines",
    columns: WRITE_COLUMNS,
    values: line => [transferId, line.line, line.sku, line.skuKey, line.name, line.supplierSku, line.quantity],
  });
}

export async function listAll(db: Db, transferId: string): Promise<TransferLine[]> {
  const result = await db.query<LineRow>(`SELECT ${COLUMNS} FROM transfer_lines WHERE transfer_id = $1 ORDER BY line`, [transferId]);
  return result.rows.map(toLine);
}

export async function listPage(db: Db, transferId: string, afterLine: number, limit: number): Promise<TransferLine[]> {
  const result = await db.query<LineRow>(
    `SELECT ${COLUMNS} FROM transfer_lines WHERE transfer_id = $1 AND line > $2 ORDER BY line LIMIT $3`,
    [transferId, afterLine, limit],
  );
  return result.rows.map(toLine);
}

export async function setReceived(tx: Db, transferId: string, received: readonly ReceivedQuantity[]): Promise<number> {
  if (received.length === 0) return 0;
  const result = await tx.query(
    "UPDATE transfer_lines AS l SET received_quantity = r.quantity " +
      "FROM transfers AS t, unnest($2::text[], $3::integer[]) AS r (sku_key, quantity) " +
      "WHERE t.id = $1 AND t.status = 'in_transit' AND l.sku_key = r.sku_key",
    [transferId, received.map(line => line.skuKey), received.map(line => line.quantity)],
  );
  return result.rowCount;
}
