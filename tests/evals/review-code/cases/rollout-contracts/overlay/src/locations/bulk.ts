import type { RowProblem } from "../csv/columns.ts";
import { cellAt, extraCells, indexColumns, refuseProblems, requireRecords } from "../csv/columns.ts";
import type { CsvTable } from "../csv/parse.ts";
import { parseCsv } from "../csv/parse.ts";
import type { Deps } from "../deps.ts";
import type { Warehouse } from "../domain/types.ts";
import * as locations from "../repositories/locations.ts";
import { KIND_PROBLEM, codeKey, codeProblem, readKind } from "./codes.ts";
import type { NewLocation } from "./service.ts";
import { newLocation } from "./service.ts";

export const MAX_BULK_LOCATIONS = 2000;

const COLUMNS = { required: ["code"], optional: ["kind"] };

export interface BulkResult {
  readonly created: number;
  readonly existing: number;
}

export function readLocations(table: CsvTable): NewLocation[] {
  const columns = indexColumns(table.header, COLUMNS);
  requireRecords(table, MAX_BULK_LOCATIONS, "a location file");

  const problems: RowProblem[] = [];
  const firstLineByKey = new Map<string, number>();
  const rows: NewLocation[] = [];

  for (const record of table.records) {
    const tooWide = extraCells(table.header, record);
    if (tooWide !== null) {
      problems.push(tooWide);
      continue;
    }

    const code = cellAt(record.cells, columns.get("code"));
    const kind = readKind(cellAt(record.cells, columns.get("kind")));
    const before = problems.length;

    const badCode = codeProblem(code);
    if (badCode !== null) problems.push({ line: record.line, message: badCode });
    if (kind === null) problems.push({ line: record.line, message: KIND_PROBLEM });
    const firstLine = firstLineByKey.get(codeKey(code));
    if (badCode === null && firstLine !== undefined) {
      problems.push({ line: record.line, message: `code ${code} already appears on line ${firstLine}` });
    }
    if (kind === null || problems.length > before) continue;

    firstLineByKey.set(codeKey(code), record.line);
    rows.push({ code, kind });
  }

  refuseProblems(problems);
  return rows;
}

export async function createLocations(deps: Pick<Deps, "db" | "newId" | "clock">, warehouse: Warehouse, text: string): Promise<BulkResult> {
  const rows = readLocations(parseCsv(text));
  const created = await deps.db.transaction(tx =>
    locations.insertMany(
      tx,
      rows.map(row => newLocation(deps, warehouse, row)),
    ),
  );
  return { created, existing: rows.length - created };
}
