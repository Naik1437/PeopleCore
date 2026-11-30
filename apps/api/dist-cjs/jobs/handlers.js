"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TransientProviderError = void 0;
exports.mockProviderSend = mockProviderSend;
exports.deliverOutbox = deliverOutbox;
exports.pendingOutbox = pendingOutbox;
exports.exportPayroll = exportPayroll;
exports.autoCloseStaleAttendance = autoCloseStaleAttendance;
exports.runsMissingExport = runsMissingExport;
exports.recordJobFailure = recordJobFailure;
exports.pendingRetryIntents = pendingRetryIntents;
exports.markRetryEnqueued = markRetryEnqueued;
exports.markFailureResolved = markFailureResolved;
exports.applyDeliveryEvent = applyDeliveryEvent;
const node_crypto_1 = require("node:crypto");
const provider_js_1 = require("./provider.js");
const audit_js_1 = require("../lib/audit.js");
const payroll_service_js_1 = require("../modules/payroll/payroll.service.js");
const sql_js_1 = require("../lib/sql.js");
const attendance_routes_js_1 = require("../modules/attendance/attendance.routes.js");
const dates_js_1 = require("../lib/dates.js");
class TransientProviderError extends Error {
}
exports.TransientProviderError = TransientProviderError;
/** MOCK email/calendar provider. No network, no real messages. Idempotent by key: the same key always yields the same provider reference
 * (like a real provider's idempotency-key header), so a crash after "send" and a replay cannot create a second message.
 * `simulateFailures` lets tests/drills force transient errors. */
async function mockProviderSend(msg) {
    if (msg.attempts <= msg.simulateFailures)
        throw new TransientProviderError("provider: simulated transient failure");
    if ((0, provider_js_1.providerMode)() === "smtp-sandbox")
        return (0, provider_js_1.sendViaSandbox)(msg);
    return { providerRef: `mock-${msg.kind}-${(0, node_crypto_1.createHash)("sha256").update(msg.idempotencyKey).digest("hex").slice(0, 16)}` };
}
const CLAIM_SECONDS = 60;
/**
 * Exactly-once-per-claim delivery: a single atomic UPDATE claims the row (status not sent AND no live claim), so two concurrent callers
 * cannot both send. A crashed claimant's claim expires after CLAIM_SECONDS and the row is redelivered; the provider call is idempotent by key.
 */
async function deliverOutbox(db, id) {
    const token = (0, node_crypto_1.randomUUID)();
    const row = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `update outbox set attempts = attempts + 1, claimed_at = now(), claim_token = ${token}
        where id = ${id} and status <> 'sent' and (claimed_at is null or claimed_at < now() - make_interval(secs => ${CLAIM_SECONDS}))
        returning id, kind, recipient, subject, body, idempotency_key, attempts, simulate_failures`);
    if (!row)
        return { skipped: true };
    try {
        const { providerRef } = await mockProviderSend(row);
        // Fenced completion: only the current claim holder may write the result (an expired claimant that was superseded is a no-op).
        const done = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `update outbox set status = 'sent', provider_ref = ${providerRef}, sent_at = now(), last_error = null, claimed_at = null where id = ${id} and claim_token = ${token} returning id`);
        return done ? { sent: true } : { fenced: true };
    }
    catch (e) {
        await db.execute((0, sql_js_1.sql) `update outbox set status = 'failed', last_error = ${e.message.slice(0, 300)}, claimed_at = null where id = ${id} and claim_token = ${token}`);
        throw e;
    }
}
/** Scheduled sweep: rows still `pending` (never enqueued or enqueue lost). Failed rows are NOT swept: they surface via job_failures. */
async function pendingOutbox(db, minAgeSeconds = 0, limit = 50) {
    return (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select id, attempts from outbox where status = 'pending' and created_at <= now() - make_interval(secs => ${minAgeSeconds}) order by created_at limit ${limit}`);
}
/** Idempotent mock bank-file generation (UNIQUE(run_id) in bank_exports). Marks payments exported; no money moves. */
async function exportPayroll(db, runId) {
    return db.transaction(async (tx) => {
        const run = await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `select status from payroll_runs where id = ${runId} for update`);
        if (!run || run.status !== "completed")
            throw new Error("run not completed");
        if (await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `select 1 as ok from bank_exports where run_id = ${runId}`))
            return { skipped: true };
        const rows = await (0, sql_js_1.q)(tx, (0, sql_js_1.sql) `select e.code, s.net from payslips s join employees e on e.id = s.employee_id where s.run_id = ${runId} order by e.code`);
        const f = (0, payroll_service_js_1.buildBankFile)(runId, rows);
        await tx.execute((0, sql_js_1.sql) `insert into bank_exports (run_id, filename, content, checksum) values (${runId}, ${`mock-bank-${runId.slice(0, 8)}.csv`}, ${f.content}, ${f.checksum})`);
        await tx.execute((0, sql_js_1.sql) `update payments set status = 'exported' where payslip_id in (select id from payslips where run_id = ${runId})`);
        await (0, audit_js_1.audit)(tx, { id: "job" }, { action: "payroll.export.generated", resource: "payroll_run", resourceId: runId, metadata: { rows: rows.length } });
        return { generated: true };
    });
}
/** Scheduled: close check-ins left open > 16h at the SCHEDULED shift end (no invented hours), late recomputed, overtime 0, status `auto_closed`
 * so HR reviews it; employees correct via the correction workflow. */
async function autoCloseStaleAttendance(db) {
    const stale = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select id, employee_id, work_date, check_in, is_holiday from attendance_records where check_out is null and check_in < now() - interval '16 hours'`);
    let n = 0;
    let skipped = 0;
    for (const r of stale) {
        const shift = await (0, attendance_routes_js_1.shiftFor)(db, r.employeeId, r.workDate);
        const end = (0, dates_js_1.shiftWindow)(r.workDate, shift).end;
        if (end <= new Date(r.checkIn)) {
            skipped++;
            continue;
        } // checked in after the scheduled end: no honest closing time exists -> leave OPEN for a manual correction
        const out = end;
        const m = (0, dates_js_1.computeAttendance)(new Date(r.checkIn), out, r.workDate, shift, false);
        const u = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `update attendance_records set check_out = ${out.toISOString()}, worked_minutes = ${m.workedMinutes}, late_minutes = ${m.lateMinutes}, overtime_minutes = 0, status = 'auto_closed' where id = ${r.id} and check_out is null returning id`);
        if (u)
            n++;
    }
    return n + 0 * skipped;
}
/** Completed payroll runs that never got a bank export (lost enqueue / crash): re-enqueued by the scheduled sweep. */
async function runsMissingExport(db) {
    return (await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select r.id from payroll_runs r where r.status = 'completed' and not exists (select 1 from bank_exports b where b.run_id = r.id) and r.completed_at < now() - interval '30 seconds'`)).map((x) => x.id);
}
/** Persist a permanently failed job for controlled recovery. Idempotent per (queue, jobId, attempts). */
async function recordJobFailure(db, f) {
    const dup = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `select 1 as ok from job_failures where queue = ${f.queue} and job_id = ${f.jobId} and resolved_at is null`);
    if (dup)
        return false;
    await db.execute((0, sql_js_1.sql) `insert into job_failures (queue, job_id, attempts, error, payload) values (${f.queue}, ${f.jobId}, ${f.attempts}, ${f.error.slice(0, 1000)}, ${JSON.stringify({ name: f.name, data: f.data })}::jsonb)`);
    return true;
}
/** Durable retry intents: failures whose retry was requested but never enqueued (Redis outage / crash between the two steps). */
async function pendingRetryIntents(db) {
    return (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select id, payload from job_failures where resolved_at is null and retry_requested_at is not null and retry_enqueued_at is null order by retry_requested_at limit 20`);
}
async function markRetryEnqueued(db, id) {
    await db.execute((0, sql_js_1.sql) `update job_failures set retry_enqueued_at = now() where id = ${id}`);
}
/** Called by the worker only after the replayed job COMPLETED successfully. */
async function markFailureResolved(db, id) {
    await db.execute((0, sql_js_1.sql) `update job_failures set resolved_at = now() where id = ${id} and resolved_at is null`);
}
/** Webhook delivery-state update: dedup record and outbox update commit atomically (an interruption rolls back both, so a replay re-applies). */
async function applyDeliveryEvent(db, evt, faultAfterDedup = false) {
    return db.transaction(async (tx) => {
        const ins = await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `insert into webhook_events (event_id) values (${evt.eventId}) on conflict do nothing returning event_id`);
        if (!ins)
            return { duplicate: true };
        if (faultAfterDedup)
            throw new Error("injected fault");
        await tx.execute((0, sql_js_1.sql) `update outbox set delivery_status = ${evt.status} where id = ${evt.outboxId}`);
        return { duplicate: false };
    });
}
