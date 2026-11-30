import { createHash, randomUUID } from "node:crypto";

export const leaseSeconds = () => Number(process.env.PAYROLL_LEASE_SECONDS ?? 300);
import type { Queue } from "bullmq";
import type { Config } from "../../config.js";
import type { Db } from "../../db/client.js";
import { HttpError } from "../../errors.js";
import { audit } from "../../lib/audit.js";
import { monthBounds, workingDays } from "../../lib/dates.js";
import { enqueue } from "../../lib/outbox.js";
import { calculateBatch, type EngineItem } from "../../lib/payroll-client.js";
import { isUniqueViolation, q, q1, sql } from "../../lib/sql.js";
import { logger } from "../../logger.js";

interface Actor { id: string; auth?: { userId: string } }
export interface RunOutcome { run: Record<string, unknown>; replayed: boolean }

/**
 * Idempotent, concurrency-safe payroll run for one (year, month).
 *
 * Guarantees:
 *  - payroll_runs has a UNIQUE(period_id): only one request can ever claim a period (INSERT ... ON CONFLICT DO NOTHING).
 *  - Losers: completed → replay (200); processing → 409 RUN_IN_PROGRESS; failed → atomically re-claimed (UPDATE ... WHERE status='failed').
 *  - payslips UNIQUE(run_id, employee_id) and UNIQUE(period_id, employee_id); payments UNIQUE(payslip_id) → no duplicate entries/payments
 *    even if application logic were bypassed.
 *  - All payslips, payments, and totals are written in ONE transaction → all-or-nothing; failure marks the run `failed` for retry.
 *  - Calculation inputs are read from authoritative tables only; arithmetic is done in the Python Decimal engine, never in JS.
 */
export async function runPayroll(deps: { db: Db; cfg: Config; queue: Queue | null }, input: { year: number; month: number; idempotencyKey?: string }, actor: Actor): Promise<RunOutcome> {
  const { db, cfg } = deps;
  const token = randomUUID();
  const now = new Date();
  if (input.year * 12 + input.month > now.getUTCFullYear() * 12 + now.getUTCMonth() + 1) throw new HttpError(400, "FUTURE_PERIOD", "Cannot run payroll for a future period");
  const { start, end } = monthBounds(input.year, input.month);
  const hol = new Set((await q<{ date: string }>(db, sql`select date from holidays where date between ${start} and ${end}`)).map((h) => h.date));
  const wd = workingDays(start, end, hol);

  // 1) claim
  const claim = await db.transaction(async (tx) => {
    await tx.execute(sql`insert into payroll_periods (year, month, working_days) values (${input.year}, ${input.month}, ${wd}) on conflict (year, month) do nothing`);
    const period = (await q1<{ id: string; workingDays: number }>(tx, sql`select id, working_days from payroll_periods where year = ${input.year} and month = ${input.month}`))!;
    const inserted = await q1<{ id: string }>(tx, sql`insert into payroll_runs (period_id, status, idempotency_key, requested_by, claim_token) values (${period.id}, 'processing', ${input.idempotencyKey ?? null}, ${actor.auth?.userId ?? null}, ${token}) on conflict (period_id) do nothing returning id`);
    if (inserted) return { mode: "new" as const, runId: inserted.id, period };
    const ex = (await q1<{ id: string; status: string }>(tx, sql`select id, status from payroll_runs where period_id = ${period.id} for update`))!;
    if (ex.status === "completed") return { mode: "replay" as const, runId: ex.id, period };
    // Fenced recovery: a `processing` run whose lease expired (crashed process) can be re-claimed; every claim rotates claim_token
    // so a zombie original worker can no longer commit (its token no longer matches).
    const recl = await q1<{ id: string }>(tx, sql`update payroll_runs set status = 'processing', error = null, started_at = now(), claim_token = ${token}
      where id = ${ex.id} and (status = 'failed' or (status = 'processing' and started_at < now() - make_interval(secs => ${leaseSeconds()}))) returning id`);
    if (!recl) throw new HttpError(409, "RUN_IN_PROGRESS", "A payroll run for this period is already in progress");
    return { mode: "retry" as const, runId: ex.id, period };
  }).catch((e) => {
    if (isUniqueViolation(e)) throw new HttpError(409, "IDEMPOTENCY_KEY_REUSED", "Idempotency key already used for a different period");
    throw e;
  });
  if (claim.mode === "replay") { await enqueue(deps.queue, "payroll.export", { runId: claim.runId }, `payroll-export-${claim.runId}`); return { run: (await getRun(db, claim.runId))!, replayed: true }; }

  const fail = async (msg: string) => { await db.execute(sql`update payroll_runs set status = 'failed', error = ${msg.slice(0, 300)} where id = ${claim.runId} and claim_token = ${token}`); };
  try {
    // 2) gather inputs (read-only)
    // Consistent snapshot: all inputs are read in ONE repeatable-read transaction so concurrent salary/leave/attendance edits cannot mix versions.
    // A failed (not voided) attempt re-uses the versioned snapshot persisted by the earlier attempt, so retries calculate from identical inputs.
    const saved = claim.mode === "retry" ? (await q1<{ inputsSnapshot: { version: number; workingDays: number; items: EngineItem[] } | null }>(db, sql`select inputs_snapshot from payroll_runs where id = ${claim.runId}`))?.inputsSnapshot : null;
    const items: EngineItem[] = saved?.version === 1 ? saved.items : await db.transaction(async (snap) => {
      // holidays + working-day denominator are part of the snapshot too
      const holS = new Set((await q<{ date: string }>(snap, sql`select date from holidays where date between ${start} and ${end}`)).map((h) => h.date));
      const wdS = workingDays(start, end, holS);
      const emps = await q<{ id: string; code: string; base: string }>(snap, sql`select e.id, e.code, s.base_monthly as base from employees e join employee_salaries s on s.employee_id = e.id where e.status in ('active','offboarding','terminated') and e.hire_date <= ${end} and (e.terminated_at is null or e.terminated_at >= ${start}::date) order by e.code`);
      if (emps.length === 0) throw new HttpError(409, "NO_ELIGIBLE_EMPLOYEES", "No eligible employees with salaries");
      const ids = emps.map((e) => e.id);
      const idList = sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);
      const comps = await q<{ employeeId: string; name: string; kind: "allowance" | "deduction"; calc: "fixed" | "percent_of_base"; value: string }>(snap, sql`select employee_id, name, kind, calc, value from salary_components where employee_id in (${idList}) order by name`);
      const ot = await q<{ employeeId: string; m: string }>(snap, sql`select employee_id, sum(overtime_minutes)::text as m from attendance_records where employee_id in (${idList}) and work_date between ${start} and ${end} and check_out is not null group by employee_id`);
      const unpaid = await q<{ employeeId: string; d: string }>(snap, sql`
        select l.employee_id, count(*)::text as d
        from leave_requests l join leave_types t on t.id = l.leave_type_id and t.paid = false
        cross join lateral generate_series(greatest(l.start_date, ${start}::date), least(l.end_date, ${end}::date), interval '1 day') g(d)
        where l.status = 'approved' and l.employee_id in (${idList}) and l.start_date <= ${end}::date and l.end_date >= ${start}::date
          and extract(isodow from g.d) < 6 and not exists (select 1 from holidays h where h.date = g.d::date)
        group by l.employee_id`);
      const otBy = new Map(ot.map((o) => [o.employeeId, Number(o.m)]));
      const unBy = new Map(unpaid.map((u) => [u.employeeId, u.d]));
      return emps.map((e) => ({
        employee_id: e.id,
        period: { year: input.year, month: input.month, working_days: wdS },
        base_monthly: e.base,
        components: comps.filter((c) => c.employeeId === e.id).map((c) => ({ name: c.name, kind: c.kind, calc: c.calc, value: c.value })),
        overtime_minutes: otBy.get(e.id) ?? 0,
        unpaid_leave_days: unBy.get(e.id) ?? "0",
      }))
    }, { isolationLevel: "repeatable read", accessMode: "read only" });

    if (!saved) await db.execute(sql`update payroll_runs set inputs_snapshot = ${JSON.stringify({ version: 1, items })}::jsonb, input_version = 1 where id = ${claim.runId} and claim_token = ${token}`);
    if (items.length && items[0].period.working_days !== claim.period.workingDays) await db.execute(sql`update payroll_periods set working_days = ${items[0].period.working_days} where id = ${claim.period.id}`);

    // 3) calculate in Python (Decimal) - safe to retry, pure function
    const results = await calculateBatch(cfg.PAYROLL_SERVICE_URL, cfg.INTERNAL_SERVICE_TOKEN, items);
    const byId = new Map(results.map((r) => [r.employee_id, r]));
    if (byId.size !== items.length) throw new Error("engine returned an unexpected number of results");

    // 4) persist atomically
    await db.transaction(async (tx) => {
      const locked = await q1<{ status: string; claimToken: string }>(tx, sql`select status, claim_token from payroll_runs where id = ${claim.runId} for update`);
      if (locked?.status !== "processing" || locked.claimToken !== token) throw new HttpError(409, "RUN_STATE_CHANGED", "Run state changed during processing");
      for (const it of items) {
        const r = byId.get(it.employee_id)!;
        const slip = await q1<{ id: string }>(tx, sql`insert into payslips (run_id, period_id, employee_id, gross, total_deductions, net, breakdown, inputs, calc_hash) values (${claim.runId}, ${claim.period.id}, ${it.employee_id}, ${r.gross}, ${r.total_deductions}, ${r.net}, ${JSON.stringify(r.lines)}::jsonb, ${JSON.stringify(it)}::jsonb, ${r.calc_hash}) returning id`);
        await tx.execute(sql`insert into payments (payslip_id, amount) values (${slip!.id}, ${r.net})`);
      }
      // totals computed by the database from exact NUMERIC values (no JS float math)
      await tx.execute(sql`update payroll_runs set status = 'completed', completed_at = now(), error = null,
        employee_count = t.n, total_gross = t.g, total_deductions = t.d, total_net = t.net
        from (select count(*)::int n, coalesce(sum(gross),0) g, coalesce(sum(total_deductions),0) d, coalesce(sum(net),0) net from payslips where run_id = ${claim.runId}) t
        where payroll_runs.id = ${claim.runId}`);
      await audit(tx, actor, { action: "payroll.run", resource: "payroll_run", resourceId: claim.runId, metadata: { year: input.year, month: input.month, employees: items.length, retry: claim.mode === "retry" } });
    });
    await enqueue(deps.queue, "payroll.export", { runId: claim.runId }, `payroll-export-${claim.runId}`);
    return { run: (await getRun(db, claim.runId))!, replayed: false };
  } catch (e) {
    const msg = e instanceof HttpError ? e.message : "Unexpected error during payroll processing";
    logger.error({ runId: claim.runId, err: (e as Error).message }, "payroll run failed");
    await fail(msg);
    // Wrong inputs (engine 422) must not be frozen: discard the snapshot so a corrected retry re-reads them. Infrastructure failures keep it.
    if (e instanceof HttpError && e.status === 422) await db.execute(sql`update payroll_runs set inputs_snapshot = null where id = ${claim.runId} and claim_token = ${token}`);
    if (e instanceof HttpError) throw e;
    throw new HttpError(500, "PAYROLL_FAILED", "Payroll run failed and can be retried");
  }
}

export async function getRun(db: Db, id: string) {
  return q1(db, sql`select r.id, r.status, p.year, p.month, p.working_days, r.employee_count, r.total_gross, r.total_deductions, r.total_net, r.error, r.started_at, r.completed_at, (select count(*)::int from bank_exports b where b.run_id = r.id) as export_ready from payroll_runs r join payroll_periods p on p.id = r.period_id where r.id = ${id}`);
}

export function buildBankFile(runId: string, rows: { code: string; net: string }[]) {
  const header = ["# MOCK BANK FILE - SYNTHETIC DATA - NOT A REAL PAYMENT INSTRUCTION", `# run=${runId}`, "employee_code,account_ref,amount_inr"];
  const body = rows.map((r) => `${r.code},MOCK-ACCT-${r.code},${r.net}`);
  const content = [...header, ...body].join("\n") + "\n";
  return { content, checksum: createHash("sha256").update(content).digest("hex") };
}
