import { readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ensurePrivate } from "./watchdog.mts";

export interface Fact {
  readonly at: number;
  readonly value: any;
}

export type Facts = ReadonlyMap<string, Fact>;

const directory = join(homedir(), ".local/state/agents-kit/progress");
const UNUSED_AFTER_MS = 30 * 24 * 60 * 60 * 1_000;
const READ_ATTEMPTS = 3;

const nameOf = (file: string) => file.slice(0, file.indexOf("~"));
const timeOf = (file: string) => Number(file.split("~")[1]);
const isMissing = (error: unknown) => error instanceof Error && "code" in error && error.code === "ENOENT";

function latestFirst(folder: string): string[] {
  try {
    return readdirSync(folder).filter((file) => !file.startsWith(".")).sort().reverse();
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

function readFacts(folder: string): Facts {
  const facts = new Map<string, Fact>();
  for (const file of latestFirst(folder)) {
    const name = nameOf(file);
    if (!facts.has(name)) facts.set(name, { at: timeOf(file), value: JSON.parse(readFileSync(join(folder, file), "utf8")) });
  }
  return facts;
}

export function records(kind: "conversations" | "terminals", id: string) {
  const folder = join(directory, kind, id);
  return {
    read(): Facts {
      for (let attempt = 1; ; attempt += 1) {
        try {
          return readFacts(folder);
        } catch (error) {
          if (!isMissing(error) || attempt === READ_ATTEMPTS) throw error;
        }
      }
    },
    put(name: string, value: unknown, at: number) {
      ensurePrivate(folder);
      const file = `${name}~${String(at).padStart(17, "0")}~${process.pid}`;
      writeFileSync(join(folder, "." + file), JSON.stringify(value), { mode: 0o600 });
      renameSync(join(folder, "." + file), join(folder, file));
      for (const older of latestFirst(folder).filter((other) => nameOf(other) === name).slice(1)) rmSync(join(folder, older), { force: true });
    },
    remove(names: (name: string) => boolean, before: number) {
      for (const file of latestFirst(folder)) if (names(nameOf(file)) && timeOf(file) < before) rmSync(join(folder, file), { force: true });
    },
  };
}

export type Records = ReturnType<typeof records>;

export function removeUnused() {
  for (const kind of ["conversations", "terminals"]) {
    for (const id of latestFirst(join(directory, kind))) {
      const folder = join(directory, kind, id);
      if (Date.now() - statSync(folder).mtimeMs > UNUSED_AFTER_MS) rmSync(folder, { recursive: true, force: true });
    }
  }
}
