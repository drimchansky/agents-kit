export type Command =
  | { readonly name: "migrate"; readonly to: string | null }
  | { readonly name: "rollback" }
  | { readonly name: "place-stock" }
  | { readonly name: "serve" }
  | { readonly name: "work" };

export const USAGE = "usage: node src/main.ts migrate [--to <version>] | rollback | place-stock | serve | work";

const VERSION = /^\d{3}$/;

function readMigrate(options: readonly string[]): Command {
  if (options.length === 0) return { name: "migrate", to: null };
  const [flag, version, ...rest] = options;
  if (flag !== "--to" || version === undefined || rest.length > 0) throw new Error(USAGE);
  if (!VERSION.test(version)) throw new Error(`--to takes a three-digit migration version such as 008, not ${version}`);
  return { name: "migrate", to: version };
}

export function readCommand(args: readonly string[]): Command {
  const [name, ...options] = args;
  if (name === "migrate") return readMigrate(options);
  if (options.length > 0) throw new Error(USAGE);
  if (name === "rollback" || name === "place-stock" || name === "serve" || name === "work") return { name };
  throw new Error(USAGE);
}
