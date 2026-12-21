import { basename } from "node:path";
import type { Deps } from "../../deps.ts";
import { AppError } from "../../domain/errors.ts";
import type { ImportRecord, ImportRow } from "../../domain/types.ts";
import { confirmImport, previewImport } from "../../imports/service.ts";
import * as importRows from "../../repositories/import-rows.ts";
import * as imports from "../../repositories/imports.ts";
import { PAGE_LIMIT, decodeCursor, intParam, jsonBody, pageOf } from "../params.ts";
import type { Handler } from "../router.ts";
import { requireWarehouse } from "./warehouse.ts";

const MAX_FILENAME = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINE = /^[1-9]\d{0,9}$/;
const INT4_MAX = 2_147_483_647;

export function importBody(record: ImportRecord): Record<string, unknown> {
  return {
    id: record.id,
    status: record.status,
    filename: record.filename,
    rowCount: record.rowCount,
    fingerprint: record.fingerprint,
    summary: record.summary,
    createdBy: record.createdBy,
    createdAt: record.createdAt,
    confirmedAt: record.confirmedAt,
    appliedAt: record.appliedAt,
    error: record.error,
  };
}

export function rowBody(row: ImportRow): Record<string, unknown> {
  return { line: row.line, sku: row.sku, name: row.name, quantity: row.quantity, supplierSku: row.supplierSku, action: row.action };
}

function importId(raw: string): string {
  if (!UUID.test(raw)) throw new AppError("not_found", `import ${raw} does not exist`);
  return raw.toLowerCase();
}

async function requireImport(deps: Pick<Deps, "db">, rawId: string): Promise<ImportRecord> {
  const id = importId(rawId);
  const record = await imports.findById(deps.db, id);
  if (!record) throw new AppError("not_found", `import ${id} does not exist`);
  return record;
}

function lineAfter(cursor: string | null): number {
  const key = decodeCursor(cursor);
  if (key === null) return 0;
  if (!LINE.test(key) || Number(key) > INT4_MAX) throw new AppError("bad_request", "cursor is not one this API returned");
  return Number(key);
}

function uploadName(raw: string | null): string {
  const name = basename((raw ?? "").trim()).slice(0, MAX_FILENAME);
  return name === "" ? "upload.csv" : name;
}

export function createImport(deps: Deps): Handler {
  return async request => {
    const warehouse = await requireWarehouse(deps, request.params.code);
    const record = await previewImport(deps, warehouse, {
      filename: uploadName(request.query.get("filename")),
      text: request.body.toString("utf8"),
      createdBy: request.headers["x-actor"]?.trim() || "api",
    });
    return { status: 201, body: importBody(record) };
  };
}

export function getImport(deps: Pick<Deps, "db">): Handler {
  return async request => ({ status: 200, body: importBody(await requireImport(deps, request.params.id)) });
}

export function listRows(deps: Pick<Deps, "db">): Handler {
  return async request => {
    const limit = intParam(request.query, "limit", PAGE_LIMIT);
    const afterLine = lineAfter(request.query.get("cursor"));
    const record = await requireImport(deps, request.params.id);
    const page = pageOf(await importRows.listPage(deps.db, record.id, afterLine, limit + 1), limit, row => String(row.line));
    return { status: 200, body: { rows: page.shown.map(rowBody), nextCursor: page.nextCursor } };
  };
}

export function confirm(deps: Deps): Handler {
  return async request => {
    const id = importId(request.params.id);
    const { fingerprint } = jsonBody(request);
    if (typeof fingerprint !== "string" || fingerprint === "") throw new AppError("bad_request", "fingerprint is required");
    return { status: 202, body: importBody(await confirmImport(deps, id, fingerprint)) };
  };
}
