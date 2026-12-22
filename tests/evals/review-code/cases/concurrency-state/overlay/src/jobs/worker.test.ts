import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { NOW, testDeps } from "../testing/fixtures.ts";
import type { JobHandler } from "./worker.ts";
import { MAX_ATTEMPTS, retryDelaySeconds, runNext, runSweeps, runWorker } from "./worker.ts";

function jobRow(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "job-1",
    kind: "apply_import",
    payload: { importId: "imp-1" },
    status: "running",
    attempts: 1,
    run_at: "2026-03-02T09:29:00.000Z",
    locked_by: "worker-a",
    locked_until: "2026-03-02T09:32:00.000Z",
    ...extra,
  };
}

function queueDb(job: Record<string, unknown> | null, settled = 1): FakeDb {
  return new FakeDb()
    .on(/locked_until < now\(\)$/, () => 0)
    .on(/^UPDATE jobs SET status = 'running'/, () => (job ? [job] : []))
    .on(/^UPDATE jobs SET locked_until/, () => 1)
    .on(/^UPDATE jobs SET status = 'done'/, () => settled)
    .on(/^UPDATE jobs SET status = CASE/, () => settled);
}

function options(handler: JobHandler, leaseSeconds = 120) {
  return { workerId: "worker-a", leaseSeconds, handlers: { apply_import: handler } };
}

test("an empty queue is idle", async () => {
  const db = queueDb(null);
  assert.equal(await runNext(testDeps(db), options(async () => undefined)), "idle");
  assert.deepEqual(db.calls[0].params, ["worker-a", 120]);
});

test("a handler that returns completes its job", async () => {
  const db = queueDb(jobRow());
  const seen: unknown[] = [];
  const outcome = await runNext(
    testDeps(db),
    options(async job => {
      seen.push(job.payload);
    }),
  );
  assert.equal(outcome, "done");
  assert.deepEqual(seen, [{ importId: "imp-1" }]);
  assert.deepEqual(db.matching(/status = 'done'/)[0].params, ["job-1", "worker-a"]);
});

test("a handler that throws sends its job back with a delay", async () => {
  const db = queueDb(jobRow({ attempts: 2 }));
  const deps = testDeps(db);
  const outcome = await runNext(
    deps,
    options(async () => {
      throw new Error("database went away");
    }),
  );
  assert.equal(outcome, "retry");
  assert.deepEqual(db.matching(/status = CASE/)[0].params, ["job-1", "worker-a", "database went away", new Date(NOW.getTime() + 60_000)]);
  assert.equal(deps.logged[0].event, "job.failed");
});

test("the last attempt marks the job dead", async () => {
  const db = queueDb(jobRow({ attempts: MAX_ATTEMPTS }));
  const outcome = await runNext(
    testDeps(db),
    options(async () => {
      throw new Error("still failing");
    }),
  );
  assert.equal(outcome, "dead");
  assert.equal(db.matching(/status = CASE/)[0].params[3], null);
});

test("a job with no handler fails like any other", async () => {
  const db = queueDb(jobRow({ kind: "unknown_kind" }));
  assert.equal(await runNext(testDeps(db), options(async () => undefined)), "retry");
  assert.match(String(db.matching(/status = CASE/)[0].params[2]), /no handler for job kind unknown_kind/);
});

test("a job another worker took over is reported lost", async () => {
  const db = queueDb(jobRow(), 0);
  assert.equal(await runNext(testDeps(db), options(async () => undefined)), "lost");
});

test("the lease is renewed while the handler runs, and a lost lease aborts it", async () => {
  let renewals = 0;
  const db = new FakeDb()
    .on(/^UPDATE jobs SET status = 'running'/, () => [jobRow()])
    .on(/^UPDATE jobs SET locked_until/, () => {
      renewals += 1;
      return renewals < 2 ? 1 : 0;
    })
    .on(/^UPDATE jobs SET status = CASE/, () => 0);
  const outcome = await runNext(
    testDeps(db),
    options(
      (_job, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
      0.03,
    ),
  );
  assert.equal(outcome, "lost");
  assert.equal(renewals, 2);
  assert.match(String(db.matching(/status = CASE/)[0].params[2]), /lease on job job-1 was lost/);
});

test("a sweep runs when its interval has passed and not before", async () => {
  let time = NOW.getTime();
  let runs = 0;
  const deps = testDeps(new FakeDb(), { clock: () => new Date(time) });
  const sweeps = [
    {
      name: "tidy",
      everyMs: 60_000,
      run: async () => {
        runs += 1;
      },
    },
  ];
  const lastRun = new Map<string, number>();

  await runSweeps(deps, sweeps, lastRun);
  time += 59_999;
  await runSweeps(deps, sweeps, lastRun);
  assert.equal(runs, 1);
  time += 1;
  await runSweeps(deps, sweeps, lastRun);
  assert.equal(runs, 2);
});

test("a sweep that throws is logged, and the next sweep still runs", async () => {
  const ran: string[] = [];
  const deps = testDeps(new FakeDb());
  await runSweeps(
    deps,
    [
      {
        name: "broken",
        everyMs: 1000,
        run: async () => {
          throw new Error("database went away");
        },
      },
      {
        name: "tidy",
        everyMs: 1000,
        run: async () => {
          ran.push("tidy");
        },
      },
    ],
    new Map(),
  );
  assert.deepEqual(ran, ["tidy"]);
  assert.deepEqual(deps.logged, [{ event: "worker.sweep_failed", fields: { sweep: "broken", error: "database went away" } }]);
});

test("the worker runs its sweeps after it returns expired jobs and before it takes one", async () => {
  const stop = new AbortController();
  const db = queueDb(null);
  const order: string[] = [];
  const sweeps = [
    {
      name: "tidy",
      everyMs: 60_000,
      run: async () => {
        order.push(`sweep after ${db.calls.length} statements`);
        stop.abort();
      },
    },
  ];
  await runWorker(testDeps(db), { ...options(async () => undefined), sweeps }, stop.signal, 5);

  assert.deepEqual(order, ["sweep after 1 statements"]);
  assert.equal(db.calls.length, 2);
  assert.match(db.calls[0].text, /locked_until < now\(\)$/);
  assert.match(db.calls[1].text, /^UPDATE jobs SET status = 'running'/);
});

test("each loop first releases expired jobs, and one on its last attempt goes dead", async () => {
  const stop = new AbortController();
  const db = queueDb(jobRow());
  await runWorker(
    testDeps(db),
    options(async () => stop.abort()),
    stop.signal,
    5,
  );
  assert.match(db.calls[0].text, /^UPDATE jobs SET status = CASE WHEN attempts >= \$1 THEN 'dead' ELSE 'queued' END, .* AND locked_until < now\(\)$/);
  assert.deepEqual(db.calls[0].params, [MAX_ATTEMPTS, "the lease ran out on the last attempt"]);
  assert.match(db.calls[1].text, /^UPDATE jobs SET status = 'running'/);
});

test("retry delays double from 30 seconds up to an hour", () => {
  assert.deepEqual([1, 2, 3, 4, 8, 12].map(retryDelaySeconds), [30, 60, 120, 240, 3600, 3600]);
});
