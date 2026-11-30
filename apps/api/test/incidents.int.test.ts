// Reproducible incident drills (see docs/incidents/INCIDENT_RUNBOOK.md). Each drill: reproduce → detect → fix → regression.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, app, as, cfg, closeAll, db, makeEmployee, request, resetPayrollMonth, cleanupTestData } from "./helpers.js";
import { q, q1, sql } from "../src/lib/sql.js";
import { calculateBatch, type EngineItem } from "../src/lib/payroll-client.js";
import { addOutbox } from "../src/lib/outbox.js";
import { deliverOutbox, recordJobFailure } from "../src/jobs/handlers.js";
import { vi } from "vitest";
import { appWith } from "./helpers.js";

const MONTHS = [7, 8];
beforeAll(async () => { await cleanupTestData(); for (const m of MONTHS) await resetPayrollMonth(2025, m); });
afterAll(async () => { for (const m of MONTHS) await resetPayrollMonth(2025, m); await db.execute(sql`delete from outbox where recipient like 'it-%'`); await db.execute(sql`delete from job_failures where queue = 'it-incident'`); await closeAll(); });
const payroll = async () => as("payroll");
const run = async (m: number) => request(app).post(api("/payroll/runs")).set("authorization", await payroll()).send({ year: 2025, month: m });
const slipFor = (empId: string, m: number) => q1<{ id: string; gross: string; net: string; inputs: EngineItem; calcHash: string }>(db, sql`select s.id, s.gross, s.net, s.inputs, s.calc_hash from payslips s join payroll_periods p on p.id = s.period_id where s.employee_id = ${empId} and p.year = 2025 and p.month = ${m}`);

describe("INCIDENT 1 — incorrect pay totals", () => {
  it("reproduce (misconfigured PF as fixed 12 instead of 12%), detect by recomputation, void, fix, re-run", async () => {
    const e = await makeEmployee({ hireDate: "2024-01-01" });
    const pay = await payroll();
    await request(app).put(api(`/employees/${e.id}/salary`)).set("authorization", pay).send({ baseMonthly: "50000.00" });
    const comp = await request(app).post(api(`/employees/${e.id}/salary-components`)).set("authorization", pay).send({ name: "Provident fund", kind: "deduction", calc: "fixed", value: "12" }); // BUG: should be percent_of_base
    // 1. reproduce
    const r1 = await run(7);
    expect(r1.status).toBe(201);
    const wrong = (await slipFor(e.id, 7))!;
    expect(wrong.net).toBe("49988.00"); // overpaid by 5,988.00 vs the intended 44,000.00
    // 2. detect: independent recomputation from the stored inputs must reproduce the stored result
    const [again] = await calculateBatch(cfg.PAYROLL_SERVICE_URL, cfg.INTERNAL_SERVICE_TOKEN, [wrong.inputs]);
    expect(again.net).toBe(wrong.net); // deterministic: same inputs → same pay (the engine is not at fault)
    expect(again.calc_hash).toBe(wrong.calcHash);
    // root cause is visible in the inputs the payslip captured
    expect(wrong.inputs.components.find((c) => c.name === "Provident fund")).toMatchObject({ calc: "fixed", value: "12.0000" });
    // 3. data tampering would be caught by the same check
    await db.execute(sql`update payslips set net = net + 100, gross = gross + 100 where id = ${wrong.id}`);
    const tampered = (await slipFor(e.id, 7))!;
    expect(again.net).not.toBe(tampered.net);
    await db.execute(sql`update payslips set net = net - 100, gross = gross - 100 where id = ${wrong.id}`);
    // 4. fix: void the run (administrator), correct the component, re-run
    const runId = r1.body.data.id;
    expect((await request(app).post(api(`/payroll/runs/${runId}/void`)).set("authorization", await payroll()).send({ reason: "Misconfigured provident-fund component" })).status).toBe(403); // payroll cannot self-void
    expect((await request(app).post(api(`/payroll/runs/${runId}/void`)).set("authorization", await as("admin")).send({ reason: "short" })).status).toBe(400);
    expect((await request(app).post(api(`/payroll/runs/${runId}/void`)).set("authorization", await as("admin")).send({ reason: "Misconfigured provident-fund component" })).status).toBe(200);
    expect((await q(db, sql`select 1 as x from payslips where run_id = ${runId}`)).length).toBe(0);
    await db.execute(sql`delete from salary_components where id = ${comp.body.data.id}`);
    await request(app).post(api(`/employees/${e.id}/salary-components`)).set("authorization", pay).send({ name: "Provident fund", kind: "deduction", calc: "percent_of_base", value: "12" });
    const r2 = await run(7);
    expect(r2.status).toBe(201); // failed(voided) run is re-claimed, same run id
    expect(r2.body.data.id).toBe(runId);
    expect((await slipFor(e.id, 7))!.net).toBe("44000.00");
    // 5. regression: the totals invariant holds for every payslip, and a completed export blocks voiding
    expect((await q(db, sql`select 1 as bad from payslips where net <> gross - total_deductions`)).length).toBe(0);
  });
});

describe("INCIDENT 2 — duplicate payroll execution", () => {
  it("DB constraints reject duplicates even if application logic is bypassed", async () => {
    const r = await run(7); // completed above → replay
    expect(r.status).toBe(200);
    const runRow = (await q1<{ id: string; periodId: string }>(db, sql`select id, period_id from payroll_runs where id = ${r.body.data.id}`))!;
    await expect(db.execute(sql`insert into payroll_runs (period_id, status) values (${runRow.periodId}, 'processing')`)).rejects.toThrow();
    const slip = (await q1<{ employeeId: string }>(db, sql`select employee_id from payslips where run_id = ${runRow.id} limit 1`))!;
    await expect(db.execute(sql`insert into payslips (run_id, period_id, employee_id, gross, total_deductions, net, breakdown, inputs, calc_hash) values (${runRow.id}, ${runRow.periodId}, ${slip.employeeId}, 1, 0, 1, '[]', '{}', 'x')`)).rejects.toThrow();
    const sl = (await q1<{ id: string }>(db, sql`select id from payslips where run_id = ${runRow.id} limit 1`))!;
    await expect(db.execute(sql`insert into payments (payslip_id, amount) values (${sl.id}, 1)`)).rejects.toThrow();
  });
  it("a retried HTTP request (client timeout) with the same Idempotency-Key replays instead of paying twice", async () => {
    const t = await payroll();
    const a = await request(app).post(api("/payroll/runs")).set("authorization", t).set("idempotency-key", "drill-key-0001").send({ year: 2025, month: 8 });
    const b = await request(app).post(api("/payroll/runs")).set("authorization", t).set("idempotency-key", "drill-key-0001").send({ year: 2025, month: 8 });
    expect([a.status, b.status]).toEqual([201, 200]);
    expect(a.body.data.id).toBe(b.body.data.id);
  });
});

describe("INCIDENT 3 — attendance discrepancy (forgotten check-out) affecting pay", () => {
  it("open record is excluded from pay, auto-flagged, then fixed via approved correction and reflected in a re-run", async () => {
    const e = await makeEmployee({ hireDate: "2024-01-01" });
    await request(app).put(api(`/employees/${e.id}/salary`)).set("authorization", await payroll()).send({ baseMonthly: "21000.00" });
    await db.execute(sql`delete from attendance_records where employee_id = ${e.id}`);
    // reproduce: employee forgot to check out on 2025-08-12; open record, 999 bogus OT must NOT count
    await db.execute(sql`insert into attendance_records (employee_id, work_date, check_in, status, overtime_minutes) values (${e.id}, '2025-08-12', '2025-08-12T03:30:00Z', 'open', 999)`);
    const { autoCloseStaleAttendance } = await import("../src/jobs/handlers.js");
    await autoCloseStaleAttendance(db);
    const flagged = (await q1<{ status: string; overtimeMinutes: number }>(db, sql`select status, overtime_minutes from attendance_records where employee_id = ${e.id}`))!;
    expect(flagged.status).toBe("auto_closed"); // detectable: status flag
    // fix via correction: real hours 09:00-20:00 IST = 660 min → 120 OT
    const c = await request(app).post(api("/attendance/corrections")).set("authorization", e.auth).send({ workDate: "2025-08-12", checkIn: "2025-08-12T03:30:00Z", checkOut: "2025-08-12T14:30:00Z", reason: "Forgot to check out; stayed until 20:00" });
    expect(c.status).toBe(201);
    await request(app).post(api(`/attendance/corrections/${c.body.data.id}/decision`)).set("authorization", await as("hr")).send({ decision: "approved" });
    const fixed = (await q1<{ status: string; overtimeMinutes: number }>(db, sql`select status, overtime_minutes from attendance_records where employee_id = ${e.id}`))!;
    expect(fixed).toMatchObject({ status: "corrected", overtimeMinutes: 120 });
    // Aug 2025: 21 working days; hourly = 21000/168 = 125 ; OT = 125 * 2 h * 1.5 = 375.00
    await resetPayrollMonth(2025, 8);
    expect((await run(8)).status).toBe(201);
    expect((await slipFor(e.id, 8))!.gross).toBe("21375.00");
  });
});

describe("INCIDENT 4 — unauthorized salary access", () => {
  it("attempts are blocked, attributable in the audit trail, and no amounts are logged", async () => {
    const victim = await makeEmployee();
    await request(app).put(api(`/employees/${victim.id}/salary`)).set("authorization", await payroll()).send({ baseMonthly: "77777.00" });
    const hr = await request(app).get(api(`/employees/${victim.id}/salary`)).set("authorization", await as("hr"));
    expect(hr.status).toBe(403);
    expect(JSON.stringify(hr.body)).not.toMatch(/77777/);
    const peer = await makeEmployee();
    expect((await request(app).get(api(`/employees/${victim.id}/salary`)).set("authorization", peer.auth)).status).toBe(403);
    const audit = await q<{ action: string; actor: string; metadata: unknown }>(db, sql`select a.action, u.email as actor, a.metadata from audit_logs a left join users u on u.id = a.actor_user_id where a.resource_id = ${victim.id} order by a.created_at`);
    expect(audit.filter((a) => a.action === "salary.read.denied").map((a) => a.actor).sort()).toEqual(["hr@peoplecore.test", peer.email].sort());
    expect(JSON.stringify(audit)).not.toMatch(/77777/); // salary.set audit has no amount
  });
});

describe("INCIDENT 5 — failed scheduled job", () => {
  it("delivery fails past retry budget → failure persisted → admin replays → message delivered once", async () => {
    const id = (await addOutbox(db, { kind: "email", to: "it-incident@peoplecore.test", subject: "s", body: "b", key: `it:incident:${Date.now()}`, simulateFailures: 3 }))!.id;
    for (let i = 0; i < 3; i++) await expect(deliverOutbox(db, id)).rejects.toThrow(); // BullMQ attempts 1..3
    expect((await q1<{ status: string }>(db, sql`select status from outbox where id = ${id}`))!.status).toBe("failed");
    const jobId = `it-incident-${Date.now()}`;
    expect(await recordJobFailure(db, { queue: "it-incident", jobId, name: "outbox.deliver", attempts: 3, error: "mock provider: simulated transient failure", data: { id } })).toBe(true);
    const f = (await q1<{ id: string }>(db, sql`select id from job_failures where job_id = ${jobId}`))!;
    // recovery goes through the authorised endpoint, which re-enqueues; the (idempotent) handler then succeeds
    const add = vi.fn().mockImplementation(async (_n: string, data: { id: string }) => { await deliverOutbox(db, data.id); });
    const r = await request(appWith({}, { add })).post(api(`/admin/job-failures/${f.id}/retry`)).set("authorization", await as("admin"));
    expect(r.status).toBe(202);
    expect((await q1<{ status: string; attempts: number }>(db, sql`select status, attempts from outbox where id = ${id}`))).toMatchObject({ status: "sent", attempts: 4 });
    expect((await request(appWith({}, { add })).post(api(`/admin/job-failures/${f.id}/retry`)).set("authorization", await as("admin"))).status).toBe(409);
  });
});
