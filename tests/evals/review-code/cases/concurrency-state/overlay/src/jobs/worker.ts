import { setTimeout as delay } from "node:timers/promises";
import type { Deps } from "../deps.ts";
import type { Job } from "../domain/types.ts";
import * as jobs from "../repositories/jobs.ts";

export const MAX_ATTEMPTS = 5;

const BASE_RETRY_SECONDS = 30;
const MAX_RETRY_SECONDS = 3600;

export type JobHandler = (job: Job, signal: AbortSignal) => Promise<void>;
export type RunOutcome = "idle" | "done" | "retry" | "dead" | "lost";

export interface Sweep {
  readonly name: string;
  readonly everyMs: number;
  readonly run: () => Promise<unknown>;
}

export interface WorkerOptions {
  readonly workerId: string;
  readonly leaseSeconds: number;
  readonly handlers: Readonly<Record<string, JobHandler>>;
  readonly sweeps?: readonly Sweep[];
}

export function retryDelaySeconds(attempts: number): number {
  return Math.min(BASE_RETRY_SECONDS * 2 ** Math.max(0, attempts - 1), MAX_RETRY_SECONDS);
}

export async function runNext(deps: Pick<Deps, "db" | "clock" | "log">, options: WorkerOptions): Promise<RunOutcome> {
  const job = await jobs.claim(deps.db, options.workerId, options.leaseSeconds);
  if (!job) return "idle";

  const lease = new AbortController();
  const heartbeat = setInterval(
    () => {
      jobs.renew(deps.db, job.id, options.workerId, options.leaseSeconds).then(
        held => {
          if (!held) lease.abort(new Error(`the lease on job ${job.id} was lost`));
        },
        error => deps.log("job.renew_failed", { id: job.id, error: String(error) }),
      );
    },
    (options.leaseSeconds * 1000) / 3,
  );

  try {
    const handler = options.handlers[job.kind];
    if (!handler) throw new Error(`no handler for job kind ${job.kind}`);
    await handler(job, lease.signal);
    return (await jobs.complete(deps.db, job.id, options.workerId)) ? "done" : "lost";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const dead = job.attempts >= MAX_ATTEMPTS;
    const retryAt = dead ? null : new Date(deps.clock().getTime() + retryDelaySeconds(job.attempts) * 1000);
    const recorded = await jobs.fail(deps.db, job.id, options.workerId, message, retryAt);
    deps.log("job.failed", { id: job.id, kind: job.kind, attempts: job.attempts, error: message });
    if (!recorded) return "lost";
    return dead ? "dead" : "retry";
  } finally {
    clearInterval(heartbeat);
  }
}

export async function runSweeps(deps: Pick<Deps, "clock" | "log">, sweeps: readonly Sweep[], lastRun: Map<string, number>): Promise<void> {
  for (const sweep of sweeps) {
    const now = deps.clock().getTime();
    const last = lastRun.get(sweep.name);
    if (last !== undefined && now - last < sweep.everyMs) continue;
    lastRun.set(sweep.name, now);
    try {
      await sweep.run();
    } catch (error) {
      deps.log("worker.sweep_failed", { sweep: sweep.name, error: error instanceof Error ? error.message : String(error) });
    }
  }
}

export async function runWorker(
  deps: Pick<Deps, "db" | "clock" | "log">,
  options: WorkerOptions,
  signal: AbortSignal,
  pollMs: number,
): Promise<void> {
  const lastSweep = new Map<string, number>();
  while (!signal.aborted) {
    await jobs.releaseExpired(deps.db, MAX_ATTEMPTS);
    await runSweeps(deps, options.sweeps ?? [], lastSweep);
    const outcome = await runNext(deps, options);
    if (outcome === "idle") await delay(pollMs, undefined, { signal }).catch(() => undefined);
  }
}
