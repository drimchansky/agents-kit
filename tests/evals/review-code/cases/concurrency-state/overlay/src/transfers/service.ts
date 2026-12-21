import type { Db } from "../db/handle.ts";
import type { Deps } from "../deps.ts";
import { AppError } from "../domain/errors.ts";
import type { Item, Transfer, TransferLine, Warehouse } from "../domain/types.ts";
import * as items from "../repositories/items.ts";
import type { ItemWrite } from "../repositories/items.ts";
import * as jobs from "../repositories/jobs.ts";
import type { Movement } from "../repositories/movements.ts";
import * as movements from "../repositories/movements.ts";
import * as transferLines from "../repositories/transfer-lines.ts";
import * as transfers from "../repositories/transfers.ts";
import * as warehouses from "../repositories/warehouses.ts";
import type { EventName } from "../webhooks/events.ts";
import { emit } from "../webhooks/events.ts";
import type { LineProblem, RequestedLine, TransferRequest } from "./request.ts";
import { lineProblems } from "./request.ts";

export const TRANSIT_DAYS = 14;

const DAY_MS = 86_400_000;
const MAX_SHORT_LINES_NAMED = 5;

interface Arrival {
  readonly line: TransferLine;
  readonly quantity: number;
}

async function lockTransfer(tx: Db, id: string): Promise<Transfer> {
  const transfer = await transfers.lockById(tx, id);
  if (!transfer) throw new AppError("not_found", `transfer ${id} does not exist`);
  return transfer;
}

async function lockWarehouse(tx: Db, id: string): Promise<Warehouse> {
  const warehouse = await warehouses.lockById(tx, id);
  if (!warehouse) throw new AppError("not_found", `warehouse ${id} does not exist`);
  return warehouse;
}

async function notify(
  tx: Db,
  deps: Pick<Deps, "newId" | "clock">,
  transfer: Transfer,
  event: EventName,
  extra: Readonly<Record<string, unknown>> = {},
): Promise<void> {
  const codes = await warehouses.codesById(tx, [transfer.sourceId, transfer.destinationId]);
  const payload = {
    transferId: transfer.id,
    source: codes.get(transfer.sourceId),
    destination: codes.get(transfer.destinationId),
    reference: transfer.reference,
    units: transfer.units,
    ...extra,
  };
  for (const warehouseId of [transfer.sourceId, transfer.destinationId]) await emit(tx, deps, warehouseId, event, payload);
}

function withQuantity(item: Item, quantity: number): ItemWrite {
  return { id: item.id, warehouseId: item.warehouseId, sku: item.sku, skuKey: item.skuKey, name: item.name, quantity, supplierSku: item.supplierSku };
}

function shortage(source: Warehouse, lineCount: number, short: readonly TransferLine[], stocked: ReadonlyMap<string, Item>): string {
  const named = short
    .slice(0, MAX_SHORT_LINES_NAMED)
    .map(line => `${line.sku} needs ${line.quantity} and has ${stocked.get(line.skuKey)?.quantity ?? 0}`);
  const more = short.length > named.length ? `; and ${short.length - named.length} more` : "";
  return `${short.length} of ${lineCount} lines exceed stock at ${source.code}: ${named.join("; ")}${more}`;
}

async function addStock(
  tx: Db,
  deps: Pick<Deps, "newId">,
  warehouse: Warehouse,
  arrivals: readonly Arrival[],
  reason: string,
  transferId: string,
  now: Date,
): Promise<number> {
  const stocked = await items.lockBySkuKeys(
    tx,
    warehouse.id,
    arrivals.map(arrival => arrival.line.skuKey),
  );
  const writes: ItemWrite[] = [];
  const moves: Movement[] = [];
  for (const { line, quantity } of arrivals) {
    const item = stocked.get(line.skuKey);
    const write: ItemWrite = item
      ? withQuantity(item, item.quantity + quantity)
      : { id: deps.newId(), warehouseId: warehouse.id, sku: line.sku, skuKey: line.skuKey, name: line.name, quantity, supplierSku: line.supplierSku };
    writes.push(write);
    moves.push({ itemId: write.id, delta: quantity, reason, importId: null, transferId, occurredAt: now });
  }
  await items.upsertMany(tx, writes, now);
  await movements.insertMany(tx, moves);
  return moves.reduce((sum, move) => sum + move.delta, 0);
}

export async function requestTransfer(deps: Deps, source: Warehouse, request: TransferRequest, createdBy: string): Promise<Transfer> {
  const destination = await warehouses.findByCode(deps.db, request.destination);
  if (!destination) throw new AppError("not_found", `warehouse ${request.destination} does not exist`);
  if (destination.id === source.id) throw new AppError("invalid_transfer", "a transfer needs two different warehouses");

  const stocked = await items.findBySkuKeys(
    deps.db,
    source.id,
    request.lines.map(line => line.skuKey),
  );
  const problems: LineProblem[] = [];
  const lines: TransferLine[] = [];
  request.lines.forEach((requested, index) => {
    const item = stocked.get(requested.skuKey);
    if (!item) {
      problems.push({ index, message: `${source.code} does not stock ${requested.sku}` });
      return;
    }
    lines.push({
      line: index + 1,
      sku: item.sku,
      skuKey: item.skuKey,
      name: item.name,
      supplierSku: item.supplierSku,
      quantity: requested.quantity,
      receivedQuantity: null,
    });
  });
  if (problems.length > 0) throw lineProblems(problems, "lines name items the source does not stock");

  const now = deps.clock();
  const transfer: Transfer = {
    id: deps.newId(),
    sourceId: source.id,
    destinationId: destination.id,
    status: "requested",
    reference: request.reference,
    lineCount: lines.length,
    units: lines.reduce((sum, line) => sum + line.quantity, 0),
    receivedUnits: null,
    createdBy,
    createdAt: now.toISOString(),
    dispatchedAt: null,
    dueAt: null,
    closedAt: null,
    error: null,
  };
  await deps.db.transaction(async tx => {
    if (!(await transfers.insert(tx, transfer))) {
      const earlier = await transfers.findByReference(tx, source.id, request.reference ?? "");
      throw new AppError("conflict", `reference ${request.reference} already names a transfer from ${source.code}`, {
        transferId: earlier?.id ?? null,
      });
    }
    await transferLines.insertAll(tx, transfer.id, lines);
    await jobs.enqueue(tx, { id: deps.newId(), kind: "dispatch_transfer", payload: { transferId: transfer.id }, runAt: now });
  });
  return transfer;
}

export async function dispatchTransfer(deps: Deps, transferId: string): Promise<Transfer> {
  return deps.db.transaction(async tx => {
    const transfer = await lockTransfer(tx, transferId);
    if (transfer.status !== "requested") return transfer;

    const source = await lockWarehouse(tx, transfer.sourceId);
    const lines = await transferLines.listAll(tx, transfer.id);
    const stocked = await items.lockBySkuKeys(
      tx,
      source.id,
      lines.map(line => line.skuKey),
    );
    const now = deps.clock();

    const short = lines.filter(line => (stocked.get(line.skuKey)?.quantity ?? 0) < line.quantity);
    if (short.length > 0) {
      const failed = await transfers.markFailed(tx, transfer.id, shortage(source, lines.length, short, stocked), now);
      await notify(tx, deps, failed, "transfer.failed", { reason: failed.error });
      return failed;
    }

    const writes: ItemWrite[] = [];
    const moves: Movement[] = [];
    for (const line of lines) {
      const item = stocked.get(line.skuKey) as Item;
      writes.push(withQuantity(item, item.quantity - line.quantity));
      moves.push({ itemId: item.id, delta: -line.quantity, reason: "transfer_out", importId: null, transferId: transfer.id, occurredAt: now });
    }
    await items.upsertMany(tx, writes, now);
    await movements.insertMany(tx, moves);

    const dispatched = await transfers.markInTransit(tx, transfer.id, now, new Date(now.getTime() + TRANSIT_DAYS * DAY_MS));
    await notify(tx, deps, dispatched, "transfer.dispatched", { dueAt: dispatched.dueAt });
    return dispatched;
  });
}

export async function requestReceive(deps: Deps, transferId: string, receipt: readonly RequestedLine[] | null): Promise<Transfer> {
  return deps.db.transaction(async tx => {
    const transfer = await lockTransfer(tx, transferId);
    if (transfer.status !== "in_transit") {
      throw new AppError("transfer_not_receivable", `transfer ${transferId} is ${transfer.status}, not in transit`, { status: transfer.status });
    }

    if (receipt) {
      const sent = new Map((await transferLines.listAll(tx, transfer.id)).map(line => [line.skuKey, line]));
      const problems: LineProblem[] = [];
      receipt.forEach((entry, index) => {
        const line = sent.get(entry.skuKey);
        if (!line) problems.push({ index, message: `the transfer has no line for ${entry.sku}` });
        else if (entry.quantity > line.quantity) problems.push({ index, message: `${entry.sku}: ${entry.quantity} is more than the ${line.quantity} sent` });
      });
      if (problems.length > 0) throw lineProblems(problems, "lines do not match the transfer");
      await transferLines.setReceived(
        tx,
        transfer.id,
        receipt.map(entry => ({ skuKey: entry.skuKey, quantity: entry.quantity })),
      );
    }

    const receiving = await transfers.markReceiving(tx, transfer.id);
    await jobs.enqueue(tx, { id: deps.newId(), kind: "receive_transfer", payload: { transferId: transfer.id }, runAt: deps.clock() });
    return receiving;
  });
}

export async function receiveTransfer(deps: Deps, transferId: string): Promise<Transfer> {
  return deps.db.transaction(async tx => {
    const transfer = await lockTransfer(tx, transferId);
    if (transfer.status !== "receiving") return transfer;

    const destination = await lockWarehouse(tx, transfer.destinationId);
    const lines = await transferLines.listAll(tx, transfer.id);
    const arrivals = lines.map(line => ({ line, quantity: line.receivedQuantity ?? line.quantity })).filter(arrival => arrival.quantity > 0);
    const now = deps.clock();
    const receivedUnits = await addStock(tx, deps, destination, arrivals, "transfer_in", transfer.id, now);

    const received = await transfers.markReceived(tx, transfer.id, receivedUnits, now);
    await notify(tx, deps, received, "transfer.received", { receivedUnits, shortUnits: transfer.units - receivedUnits });
    return received;
  });
}

export async function cancelTransfer(deps: Deps, transferId: string): Promise<Transfer> {
  return deps.db.transaction(async tx => {
    const transfer = await lockTransfer(tx, transferId);
    if (transfer.status !== "requested") {
      throw new AppError("transfer_not_cancellable", `transfer ${transferId} is ${transfer.status}; only a requested transfer can be cancelled`, {
        status: transfer.status,
      });
    }
    const cancelled = await transfers.markCancelled(tx, transfer.id, deps.clock());
    await notify(tx, deps, cancelled, "transfer.cancelled");
    return cancelled;
  });
}

export async function returnToSource(tx: Db, deps: Pick<Deps, "newId" | "clock">, transfer: Transfer): Promise<Transfer> {
  const source = await lockWarehouse(tx, transfer.sourceId);
  const lines = await transferLines.listAll(tx, transfer.id);
  const now = deps.clock();
  await addStock(
    tx,
    deps,
    source,
    lines.map(line => ({ line, quantity: line.quantity })),
    "transfer_return",
    transfer.id,
    now,
  );

  const returned = await transfers.markReturned(tx, transfer.id, now);
  await notify(tx, deps, returned, "transfer.returned", { dueAt: transfer.dueAt });
  return returned;
}
