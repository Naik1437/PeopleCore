import type { Db } from "../db/client.js";
import { audit } from "../lib/audit.js";
import { buildBankFile } from "../modules/payroll/payroll.service.js";
import { q, q1, sql } from "../lib/sql.js";

export class TransientProviderError extends Error {}

/** MOCK email/calendar provider. No network, no real messages. `simulateFailures` lets tests/drills force transient errors. */
export async function mockProviderSend(msg: { kind: string; recipient?: string; attempts: number; simulateFailures: number }) {
  if (msg.attempts <= msg.simulateFailures) throw new TransientProviderError("mock provider: simulated transient failure");
  return { providerRef: `mock-${msg.kind}-${Date.now().toString(36)}` };
}

/**
 * Idempotent delivery: a row already `sent` is never re-sent (safe under redelivery/restart).
 * The attempt counter is advanced atomically before the call; failures re-throw so BullMQ retries with backoff.
 */
export async function deliverOutbox(db: Db, id: string) {
  const row = await q1<{ id: string; kind: string; recipient: string; status: string; attempts: number; simulateFailures: number }>(
    db,
    sql`update outbox set attempts = attempts + 1 where id = ${id} and status <> 'sent' returning id, kind, recipient, status, attempts, simulate_failures`,
  );
  if (!row) return { skipped: true };
  try {
    const { providerRef } = await mockProviderSend(row);
    await db.execute(sql`update outbox set status = 'sent', provider_ref = ${providerRef}, sent_at = now(), last_error = null where id = ${id}`);
    return { sent: true };
  } catch (e) {
    await db.execute(sql`update outbox set status = 'failed', last_error = ${(e as Error).message.slice(0, 300)} where id = ${id}`);
    throw e;
  }
}

/** Scheduled sweep: rows still `pending` (never enqueued or enqueue lost). Failed rows are NOT swept: they surface via job_failures. */
export async function pendingOutbox(db: Db, minAgeSeconds = 0, limit = 50) {
  return q<{ id: string; attempts: number }>(db, sql`select id, attempts from outbox where status = 'pending' and created_at <= now() - make_interval(secs => ${minAgeSeconds}) order by created_at limit ${limit}`);
}

/** Idempotent mock bank-file generation (UNIQUE(run_id) in bank_exports). Marks payments exported; no money moves. */
export async function exportPayroll(db: Db, runId: string) {
  return db.transaction(async (tx) => {
    const run = await q1<{ status: string }>(tx, sql`select status from payroll_runs where id = ${runId} for update`);
    if (!run || run.status !== "completed") throw new Error("run not completed");
    if (await q1(tx, sql`select 1 as ok from bank_exports where run_id = ${runId}`)) return { skipped: true };
    const rows = await q<{ code: string; net: string }>(tx, sql`select e.code, s.net from payslips s join employees e on e.id = s.employee_id where s.run_id = ${runId} order by e.code`);
    const f = buildBankFile(runId, rows);
    await tx.execute(sql`insert into bank_exports (run_id, filename, content, checksum) values (${runId}, ${`mock-bank-${runId.slice(0, 8)}.csv`}, ${f.content}, ${f.checksum})`);
    await tx.execute(sql`update payments set status = 'exported' where payslip_id in (select id from payslips where run_id = ${runId})`);
    await audit(tx, { id: "job" }, { action: "payroll.export.generated", resource: "payroll_run", resourceId: runId, metadata: { rows: rows.length } });
    return { generated: true };
  });
}

/** Scheduled: close check-ins left open > 16h, flagged `auto_closed` for HR review (attendance discrepancy control). */
export async function autoCloseStaleAttendance(db: Db) {
  const rows = await q<{ id: string }>(db, sql`update attendance_records set check_out = check_in + interval '9 hours', worked_minutes = 540, status = 'auto_closed' where check_out is null and check_in < now() - interval '16 hours' returning id`);
  return rows.length;
}

/** Persist a permanently failed job for controlled recovery. Idempotent per (queue, jobId, attempts). */
export async function recordJobFailure(db: Db, f: { queue: string; jobId: string; name: string; attempts: number; error: string; data: unknown }) {
  const dup = await q1(db, sql`select 1 as ok from job_failures where queue = ${f.queue} and job_id = ${f.jobId} and resolved_at is null`);
  if (dup) return false;
  await db.execute(sql`insert into job_failures (queue, job_id, attempts, error, payload) values (${f.queue}, ${f.jobId}, ${f.attempts}, ${f.error.slice(0, 1000)}, ${JSON.stringify({ name: f.name, data: f.data })}::jsonb)`);
  return true;
}
