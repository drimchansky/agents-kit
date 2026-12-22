import { insertMany } from "../db/bulk.ts";
import type { Db } from "../db/handle.ts";
import { iso, isoOrNull, one } from "../db/handle.ts";
import type { Job, JobStatus } from "../domain/types.ts";

const COLUMNS = "id, kind, payload, status, attempts, run_at, locked_by, locked_until";
const ENQUEUE_COLUMNS = ["id", "kind", "payload", "run_at"] as const;

interface JobRow {
  readonly id: string;
  readonly kind: string;
  readonly payload: Record<string, unknown>;
  readonly status: JobStatus;
  readonly attempts: number;
  readonly run_at: Date | string;
  readonly locked_by: string | null;
  readonly locked_until: Date | string | null;
}

export interface NewJob {
  readonly id: string;
  readonly kind: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly runAt: Date;
}

function toJob(row: JobRow): Job {
  return {
    id: row.id,
    kind: row.kind,
    payload: row.payload,
    status: row.status,
    attempts: row.attempts,
    runAt: iso(row.run_at),
    lockedBy: row.locked_by,
    lockedUntil: isoOrNull(row.locked_until),
  };
}

export async function enqueue(db: Db, job: NewJob): Promise<void> {
  await db.query("INSERT INTO jobs (id, kind, payload, run_at) VALUES ($1, $2, $3, $4)", [
    job.id,
    job.kind,
    JSON.stringify(job.payload),
    job.runAt,
  ]);
}

export async function enqueueMany(db: Db, batch: readonly NewJob[]): Promise<number> {
  return insertMany(db, batch, {
    table: "jobs",
    columns: ENQUEUE_COLUMNS,
    values: job => [job.id, job.kind, JSON.stringify(job.payload), job.runAt],
  });
}

export async function pendingPayloadValues(db: Db, kind: string, field: string): Promise<Set<string>> {
  const result = await db.query<{ value: string | null }>(
    "SELECT DISTINCT payload ->> $2 AS value FROM jobs WHERE kind = $1 AND status IN ('queued', 'running')",
    [kind, field],
  );
  return new Set(result.rows.map(row => row.value).filter((value): value is string => value !== null));
}

export async function claim(db: Db, workerId: string, leaseSeconds: number): Promise<Job | null> {
  const row = await one<JobRow>(
    db,
    "UPDATE jobs SET status = 'running', attempts = attempts + 1, locked_by = $1, " +
      "locked_until = now() + make_interval(secs => $2) " +
      "WHERE id = (SELECT id FROM jobs WHERE status = 'queued' AND run_at <= now() " +
      "ORDER BY run_at, id FOR UPDATE SKIP LOCKED LIMIT 1) " +
      `RETURNING ${COLUMNS}`,
    [workerId, leaseSeconds],
  );
  return row ? toJob(row) : null;
}

export async function renew(db: Db, id: string, workerId: string, leaseSeconds: number): Promise<boolean> {
  const result = await db.query(
    "UPDATE jobs SET locked_until = now() + make_interval(secs => $3) WHERE id = $1 AND locked_by = $2 AND status = 'running'",
    [id, workerId, leaseSeconds],
  );
  return result.rowCount === 1;
}

export async function complete(db: Db, id: string, workerId: string): Promise<boolean> {
  const result = await db.query(
    "UPDATE jobs SET status = 'done', locked_by = NULL, locked_until = NULL, last_error = NULL " +
      "WHERE id = $1 AND locked_by = $2 AND status = 'running'",
    [id, workerId],
  );
  return result.rowCount === 1;
}

export async function fail(db: Db, id: string, workerId: string, error: string, retryAt: Date | null): Promise<boolean> {
  const result = await db.query(
    "UPDATE jobs SET status = CASE WHEN $4::timestamptz IS NULL THEN 'dead' ELSE 'queued' END, " +
      "run_at = COALESCE($4::timestamptz, run_at), locked_by = NULL, locked_until = NULL, last_error = $3 " +
      "WHERE id = $1 AND locked_by = $2 AND status = 'running'",
    [id, workerId, error, retryAt],
  );
  return result.rowCount === 1;
}

export async function releaseExpired(db: Db, maxAttempts: number): Promise<number> {
  const result = await db.query(
    "UPDATE jobs SET status = CASE WHEN attempts >= $1 THEN 'dead' ELSE 'queued' END, " +
      "locked_by = NULL, locked_until = NULL, last_error = CASE WHEN attempts >= $1 THEN $2 ELSE last_error END " +
      "WHERE status = 'running' AND locked_until < now()",
    [maxAttempts, "the lease ran out on the last attempt"],
  );
  return result.rowCount;
}
