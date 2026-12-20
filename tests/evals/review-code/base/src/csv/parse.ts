import { AppError } from "../domain/errors.ts";

export interface CsvRecord {
  readonly line: number;
  readonly cells: readonly string[];
}

export interface CsvTable {
  readonly header: readonly string[];
  readonly records: readonly CsvRecord[];
}

export function parseCsv(input: string): CsvTable {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let recordLine = 1;

  const endRecord = (): void => {
    cells.push(cell);
    cell = "";
    if (cells.length > 1 || cells[0].trim() !== "") records.push({ line: recordLine, cells });
    cells = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        if (char === "\n") line += 1;
        cell += char;
      }
    } else if (char === '"' && cell === "") {
      quoted = true;
    } else if (char === ",") {
      cells.push(cell);
      cell = "";
    } else if (char === "\r" && text[index + 1] === "\n") {
      continue;
    } else if (char === "\n" || char === "\r") {
      endRecord();
      line += 1;
      recordLine = line;
    } else {
      cell += char;
    }
  }

  if (quoted) {
    throw new AppError("invalid_csv", `the quoted field that starts on line ${recordLine} is never closed`, { line: recordLine });
  }
  if (cell !== "" || cells.length > 0) endRecord();

  const [header, ...rest] = records;
  if (!header) throw new AppError("invalid_csv", "the file is empty");
  return { header: header.cells, records: rest };
}
