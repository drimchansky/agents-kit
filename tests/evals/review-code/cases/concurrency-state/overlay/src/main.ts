import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { routes } from "./app.ts";
import type { Config } from "./config.ts";
import { readConfig } from "./config.ts";
import type { Db } from "./db/handle.ts";
import { loadMigrations, migrate } from "./db/migrate.ts";
import type { Deps, Logger } from "./deps.ts";
import { createRouter } from "./http/router.ts";
import { createHttpServer } from "./http/server.ts";
import { jobHandlers } from "./jobs/handlers.ts";
import { runWorker } from "./jobs/worker.ts";
import { createSupplierClient } from "./suppliers/client.ts";
import { SWEEP_EVERY_MS, returnOverdueTransfers } from "./transfers/sweep.ts";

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

async function main(command: string | undefined): Promise<void> {
  const config = readConfig(process.env);
  const db = await openDb(config);
  if (command === "migrate") {
    const ran = await migrate(db, loadMigrations(join(import.meta.dirname, "..", "migrations")));
    log("migrate.done", { ran });
  } else if (command === "serve") {
    const deps = buildDeps(config, db);
    const server = createHttpServer(createRouter(routes(deps), { apiKeys: config.apiKeys, log }));
    stopSignal().addEventListener("abort", () => server.close());
    server.listen(config.port, () => log("http.listening", { port: config.port }));
  } else if (command === "work") {
    const deps = buildDeps(config, db);
    const options = {
      workerId: config.workerId,
      leaseSeconds: config.leaseSeconds,
      handlers: jobHandlers(deps),
      sweeps: [{ name: "overdue_transfers", everyMs: SWEEP_EVERY_MS, run: () => returnOverdueTransfers(deps) }],
    };
    log("worker.started", { workerId: config.workerId });
    await runWorker(deps, options, stopSignal(), config.pollMs);
  } else {
    throw new Error("usage: node src/main.ts migrate|serve|work");
  }
}

main(process.argv[2]).catch(error => {
  log("fatal", { error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
});
