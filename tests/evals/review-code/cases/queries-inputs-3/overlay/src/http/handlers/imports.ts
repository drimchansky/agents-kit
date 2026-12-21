import { basename } from "node:path";
import type { Deps } from "../../deps.ts";
import { AppError } from "../../domain/errors.ts";
import type { ImportRecord } from "../../domain/types.ts";
import { confirmImport, previewImport } from "../../imports/service.ts";
import type { ImportAlerts } from "../../repositories/alerts.ts";
import * as alerts from "../../repositories/alerts.ts";
import * as imports from "../../repositories/imports.ts";
import { jsonBody } from "../params.ts";
import type { Handler } from "../router.ts";
import { requireWarehouse } from "./warehouse.ts";

const MAX_FILENAME = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_ALERTS: ImportAlerts = { raised: 0, open: 0 };

export function importBody(record: ImportRecord, raisedAlerts: ImportAlerts = NO_ALERTS): Record<string, unknown> {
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
    alerts: raisedAlerts,
  };
}

function importId(raw: string): string {
  if (!UUID.test(raw)) throw new AppError("not_found", `import ${raw} does not exist`);
  return raw.toLowerCase();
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
  return async request => {
    const id = importId(request.params.id);
    const record = await imports.findById(deps.db, id);
    if (!record) throw new AppError("not_found", `import ${id} does not exist`);
    return { status: 200, body: importBody(record, await alerts.countByImport(deps.db, id)) };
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
