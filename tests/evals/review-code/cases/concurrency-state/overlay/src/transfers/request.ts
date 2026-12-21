import { AppError } from "../domain/errors.ts";
import { MAX_QUANTITY, normalizeSku } from "../imports/columns.ts";

export const MAX_TRANSFER_LINES = 2000;
export const MAX_REFERENCE = 120;
export const MAX_REPORTED_PROBLEMS = 20;

export interface RequestedLine {
  readonly sku: string;
  readonly skuKey: string;
  readonly quantity: number;
}

export interface TransferRequest {
  readonly destination: string;
  readonly reference: string | null;
  readonly lines: readonly RequestedLine[];
}

export interface LineProblem {
  readonly index: number;
  readonly message: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function lineProblems(problems: readonly LineProblem[], summary: string): AppError {
  return new AppError("invalid_transfer", `${problems.length} ${summary}`, {
    problems: problems.slice(0, MAX_REPORTED_PROBLEMS),
    total: problems.length,
  });
}

function readLines(raw: unknown, minQuantity: number): RequestedLine[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new AppError("bad_request", "lines must be a list with one or more entries");
  if (raw.length > MAX_TRANSFER_LINES) {
    throw new AppError("invalid_transfer", `a transfer holds at most ${MAX_TRANSFER_LINES} lines`, { lines: raw.length });
  }

  const problems: LineProblem[] = [];
  const firstIndexByKey = new Map<string, number>();
  const lines: RequestedLine[] = [];

  raw.forEach((entry: unknown, index) => {
    const sku = isRecord(entry) && typeof entry.sku === "string" ? entry.sku.trim() : "";
    const quantity = isRecord(entry) ? entry.quantity : undefined;
    const skuKey = normalizeSku(sku);
    const firstIndex = firstIndexByKey.get(skuKey);

    let problem: string | null = null;
    if (sku === "") {
      problem = "sku is required";
    } else if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < minQuantity || quantity > MAX_QUANTITY) {
      problem = `quantity must be a whole number from ${minQuantity} to ${MAX_QUANTITY}`;
    } else if (firstIndex !== undefined) {
      problem = `sku ${sku} already appears at index ${firstIndex}`;
    }
    if (problem !== null) {
      problems.push({ index, message: problem });
      return;
    }

    firstIndexByKey.set(skuKey, index);
    lines.push({ sku, skuKey, quantity: quantity as number });
  });

  if (problems.length > 0) throw lineProblems(problems, "lines cannot be read");
  return lines;
}

export function readTransferRequest(body: Readonly<Record<string, unknown>>): TransferRequest {
  const destination = typeof body.destination === "string" ? body.destination.trim() : "";
  if (destination === "") throw new AppError("bad_request", "destination must name a warehouse");
  if (body.reference !== undefined && body.reference !== null && typeof body.reference !== "string") {
    throw new AppError("bad_request", "reference must be text");
  }
  const reference = typeof body.reference === "string" ? body.reference.trim() : "";
  if (reference.length > MAX_REFERENCE) throw new AppError("bad_request", `reference holds at most ${MAX_REFERENCE} characters`);
  return { destination, reference: reference === "" ? null : reference, lines: readLines(body.lines, 1) };
}

export function readReceipt(body: Readonly<Record<string, unknown>>): RequestedLine[] | null {
  if (body.lines === undefined || body.lines === null) return null;
  return readLines(body.lines, 0);
}
