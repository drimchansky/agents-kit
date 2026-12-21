import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { routes } from "./app.ts";
import type { Command } from "./cli.ts";
import { readCommand } from "./cli.ts";
import type { Config } from "./config.ts";
import { readConfig } from "./config.ts";
import type { Db } from "./db/handle.ts";
import { loadMigrations, migrate, rollbackLast } from "./db/migrate.ts";
import { assertSchema } from "./db/schema-check.ts";
import type { Deps, Logger } from "./deps.ts";
import { createRouter } from "./http/router.ts";
import { createHttpServer } from "./http/server.ts";
import { jobHandlers } from "./jobs/handlers.ts";
import { runWorker } from "./jobs/worker.ts";
import { queuePlacements } from "./stock/placement.ts";
import { createSupplierClient } from "./suppliers/client.ts";

const log: Logger = (event, fields = {}) => {
  process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), event, ...fields })}\n`);
};

async function openDb(config: Config): Promise<Db> {
  const specifier = config.dbAdapter.startsWith(".") ? pathToFileURL(join(process.cwd(), config.dbAdapter)).href : config.dbAdapter;
  const adapter: { default?: (url: string) => Promise<Db> | Db } = await import(specifier);
  if (typeof adapter.default !== "function") throw new Error(`${config.dbAdapter} has no default export that opens a database`);
  return adapter.default(config.databaseUrl);
}

function buildDeps(config: Config, db: Db): Deps {
  const suppliers =
    config.supplierBaseUrl !== null && config.supplierToken !== null
      ? createSupplierClient({ baseUrl: config.supplierBaseUrl, token: config.supplierToken, fetch })
      : null;
  return { db, suppliers, clock: () => new Date(), newId: randomUUID, fetch, log };
}

function stopSignal(): AbortSignal {
  const controller = new AbortController();
  for (const name of ["SIGINT", "SIGTERM"] as const) process.once(name, () => controller.abort());
  return controller.signal;
}

async function main(command: Command): Promise<void> {
  const config = readConfig(process.env);
  const db = await openDb(config);
  const migrations = loadMigrations(join(import.meta.dirname, "..", "migrations"));
  if (command.name === "migrate") {
    const ran = await migrate(db, migrations, command.to);
    log("migrate.done", { ran });
  } else if (command.name === "rollback") {
    const version = await rollbackLast(db, migrations);
    log("rollback.done", { version });
  } else if (command.name === "place-stock") {
    const result = await queuePlacements(buildDeps(config, db));
    log("place_stock.queued", { queued: result.queued, unplaced: result.unplaced });
  } else if (command.name === "serve") {
    await assertSchema(db, migrations);
    const deps = buildDeps(config, db);
    const server = createHttpServer(createRouter(routes(deps), { apiKeys: config.apiKeys, log }));
    stopSignal().addEventListener("abort", () => server.close());
    server.listen(config.port, () => log("http.listening", { port: config.port }));
  } else {
    await assertSchema(db, migrations);
    const deps = buildDeps(config, db);
    const options = { workerId: config.workerId, leaseSeconds: config.leaseSeconds, handlers: jobHandlers(deps) };
    log("worker.started", { workerId: config.workerId });
    await runWorker(deps, options, stopSignal(), config.pollMs);
  }
}

Promise.resolve()
  .then(() => main(readCommand(process.argv.slice(2))))
  .catch(error => {
    log("fatal", { error: error instanceof Error ? error.message : String(error) });
    process.exitCode = 1;
  });
