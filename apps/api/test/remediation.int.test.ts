// Regression tests for the independent audit findings (see AUDIT_REMEDIATION.md).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, app, as, bearer, cfg, closeAll, db, empId, makeEmployee, request, resetPayrollMonth, roles, tokenFor } from "./helpers.js";
import { q, q1, sql } from "../src/lib/sql.js";
import { deliverOutbox, autoCloseStaleAttendance, runsMissingExport, exportPayroll } from "../src/jobs/handlers.js";
import { addOutbox } from "../src/lib/outbox.js";

beforeAll(async () => { for (const m of [9, 10]) await resetPayrollMonth(2025, m); });
afterAll(async () => { for (const m of [9, 10]) await resetPayrollMonth(2025, m); await closeAll(); });
const post = (t: string, p: string, b: object = {}) => request(app).post(api(p)).set("authorization", t).send(b);

describe("F1 privilege escalation via account provisioning", () => {
  it("HR cannot create accounts with any privileged role; administrator can", async () => {
    const hr = await as("hr");
    for (const role of ["payroll_specialist", "hr_officer", "administrator"]) {
      const r = await post(hr, "/employees", { fullName: "Escalate Me", email: `it-esc-${role}-${Date.now()}@peoplecore.test`, hireDate: "2026-01-01", account: { role, initialPassword: "Long-Enough-Pass-1" } });
      expect(r.status, role).toBe(403);
    }
    expect((await post(hr, "/employees", { fullName: "Plain Person", email: `it-plain-${Date.now()}@peoplecore.test`, hireDate: "2026-01-01", account: { role: "manager", initialPassword: "Long-Enough-Pass-1" } })).status).toBe(201);
    const ok = await post(await as("admin"), "/employees", { fullName: "Pay Person", email: `it-payacct-${Date.now()}@peoplecore.test`, hireDate: "2026-01-01", account: { role: "payroll_specialist", initialPassword: "Long-Enough-Pass-1" } });
    expect(ok.status).toBe(201);
  });
  it("role management is administrator-only, audited, self-change blocked, and revokes existing tokens immediately", async () => {
    const e = await makeEmployee();
    for (const w of ["hr", "payroll", "manager", "employee"] as const) expect((await request(app).patch(api(`/accounts/${e.id}/role`)).set("authorization", await as(w)).send({ role: "payroll_specialist" })).status).toBe(403);
    expect((await request(app).get(api("/auth/me")).set("authorization", e.auth)).status).toBe(200);
    const ch = await request(app).patch(api(`/accounts/${e.id}/role`)).set("authorization", await as("admin")).send({ role: "manager" });
    expect(ch.status).toBe(200);
    expect((await request(app).get(api("/auth/me")).set("authorization", e.auth)).status).toBe(401); // old token (role employee) rejected
    expect((await request(app).post(api("/auth/refresh")).send({ refreshToken: "x".repeat(30) })).status).toBe(401);
    expect((await q(db, sql`select 1 as x from audit_logs where action = 'account.role.change' and resource_id = ${e.id}`)).length).toBe(1);
    const adminId = await empId(roles.admin);
    expect((await request(app).patch(api(`/accounts/${adminId}/role`)).set("authorization", await as("admin")).send({ role: "employee" })).status).toBe(409);
    expect((await request(app).patch(api(`/accounts/${e.id}/role`)).set("authorization", await as("admin")).send({ role: "root" })).status).toBe(400);
  });
});

describe("F6 access-token revocation on termination", () => {
  it("a terminated employee's already-issued access token stops working immediately (salary/documents included)", async () => {
    const e = await makeEmployee();
    const hr = await as("hr");
    expect((await request(app).get(api(`/employees/${e.id}/salary`)).set("authorization", e.auth)).status).toBe(200);
    await post(hr, `/employees/${e.id}/transition`, { to: "offboarding" });
    await post(hr, `/employees/${e.id}/transition`, { to: "terminated" });
    for (const p of [`/employees/${e.id}/salary`, "/documents", "/auth/me"]) expect((await request(app).get(api(p)).set("authorization", e.auth)).status, p).toBe(401);
  });
});

describe("F2 database least privilege (real runtime roles)", () => {
  const as_ = (user: string, pw: string) => new pg.Client({ connectionString: cfg.DATABASE_URL.replace(/\/\/[^@]+@/, `//${user}:${pw}@`) });
  it("application role: DML ok; DDL, role management, superuser all denied", async () => {
    const c = as_("peoplecore_app", process.env.APP_DB_PASSWORD!);
    await c.connect();
    expect((await c.query("select rolsuper, rolcreaterole, rolcreatedb from pg_roles where rolname = current_user")).rows[0]).toEqual({ rolsuper: false, rolcreaterole: false, rolcreatedb: false });
    expect((await c.query("select count(*)::int as n from employees")).rows[0].n).toBeGreaterThan(30);
    await expect(c.query("create table hack(x int)")).rejects.toThrow(/permission denied/);
    await expect(c.query("drop table audit_logs")).rejects.toThrow(/must be owner/);
    await expect(c.query("create role evil superuser")).rejects.toThrow(/permission denied/);
    await c.end();
  });
  it("analytics role: SELECT on workforce tables only; no salary/users/documents; no writes", async () => {
    const c = as_("peoplecore_analytics", process.env.ANALYTICS_DB_PASSWORD!);
    await c.connect();
    expect((await c.query("select count(*)::int as n from attendance_records")).rows[0].n).toBeGreaterThan(0);
    for (const bad of ["select * from employee_salaries", "select * from users", "select * from documents", "select * from payslips", "update employees set job_title = 'x'", "delete from holidays", "create table t(x int)"]) await expect(c.query(bad), bad).rejects.toThrow(/permission denied|read-only/);
    await c.end();
  });
});

describe("F3 payroll crash recovery (fenced lease)", () => {
  it("a fresh in-progress run blocks (409); a stale (crashed) run is re-claimed with a new fence token and completes once", async () => {
    await db.execute(sql`insert into payroll_periods (year, month, working_days) values (2025, 9, 22) on conflict do nothing`);
    const p = (await q1<{ id: string }>(db, sql`select id from payroll_periods where year = 2025 and month = 9`))!;
    const old = "11111111-1111-4111-8111-111111111111";
    await db.execute(sql`insert into payroll_runs (period_id, status, claim_token, started_at) values (${p.id}, 'processing', ${old}, now())`);
    const t = await as("payroll");
    expect((await post(t, "/payroll/runs", { year: 2025, month: 9 })).status).toBe(409);
    await db.execute(sql`update payroll_runs set started_at = now() - interval '1 hour' where period_id = ${p.id}`);
    const r = await post(t, "/payroll/runs", { year: 2025, month: 9 });
    expect(r.status).toBe(201);
    const run = (await q1<{ claimToken: string; status: string }>(db, sql`select claim_token, status from payroll_runs where period_id = ${p.id}`))!;
    expect(run.status).toBe("completed");
    expect(run.claimToken).not.toBe(old); // zombie holding the old token can no longer commit
    expect((await q<{ n: number }>(db, sql`select count(*)::int as n from payslips where period_id = ${p.id}`))[0].n).toBeGreaterThanOrEqual(5);
    expect((await q(db, sql`select employee_id from payslips where period_id = ${p.id} group by 1 having count(*) > 1`)).length).toBe(0);
  });
});

describe("F4 export intent is durable (reconciliation)", () => {
  it("completed runs without an export are found by the sweep reconciler and exported exactly once", async () => {
    const run = (await q1<{ id: string }>(db, sql`select r.id from payroll_runs r join payroll_periods p on p.id = r.period_id where p.year = 2025 and p.month = 9`))!;
    await db.execute(sql`update payroll_runs set completed_at = now() - interval '5 minutes' where id = ${run.id}`);
    expect(await runsMissingExport(db)).toContain(run.id);
    expect(await exportPayroll(db, run.id)).toEqual({ generated: true });
    expect(await runsMissingExport(db)).not.toContain(run.id);
  });
});

describe("F5 outbox delivery under concurrency", () => {
  it("concurrent deliveries send exactly once; others are skipped (no throw, no double attempt)", async () => {
    const id = (await addOutbox(db, { kind: "email", to: "it-conc@peoplecore.test", subject: "s", body: "b", key: `it:conc:${Date.now()}` }))!.id;
    const rs = await Promise.all(Array.from({ length: 6 }, () => deliverOutbox(db, id)));
    expect(rs.filter((r) => "sent" in r).length).toBe(1);
    expect(rs.filter((r) => "skipped" in r).length).toBe(5);
    expect((await q1<{ attempts: number }>(db, sql`select attempts from outbox where id = ${id}`))!.attempts).toBe(1);
  });
  it("provider reference is deterministic per idempotency key (replay after crash cannot create a second message)", async () => {
    const key = `it:ref:${Date.now()}`;
    const id = (await addOutbox(db, { kind: "email", to: "it-ref@peoplecore.test", subject: "s", body: "b", key }))!.id;
    await deliverOutbox(db, id);
    const first = (await q1<{ providerRef: string }>(db, sql`select provider_ref from outbox where id = ${id}`))!.providerRef;
    await db.execute(sql`update outbox set status = 'pending' where id = ${id}`); // simulate crash after send, before ack
    await deliverOutbox(db, id);
    expect((await q1<{ providerRef: string }>(db, sql`select provider_ref from outbox where id = ${id}`))!.providerRef).toBe(first);
  });
  it("a dead claimant's claim expires and the row is redelivered", async () => {
    const id = (await addOutbox(db, { kind: "email", to: "it-claim@peoplecore.test", subject: "s", body: "b", key: `it:claim:${Date.now()}` }))!.id;
    await db.execute(sql`update outbox set claimed_at = now() where id = ${id}`);
    expect(await deliverOutbox(db, id)).toEqual({ skipped: true });
    await db.execute(sql`update outbox set claimed_at = now() - interval '5 minutes' where id = ${id}`);
    expect(await deliverOutbox(db, id)).toEqual({ sent: true });
  });
});

describe("F8/F9/F10 leave reservation, correction dates, auto-close", () => {
  it("two disjoint concurrent leave requests cannot over-reserve the balance", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const al = (await q1<{ id: string }>(db, sql`select id from leave_types where code = 'AL'`))!.id;
    const ask = (s: string, en: string) => post(e.auth, "/leave/requests", { leaveTypeId: al, startDate: s, endDate: en });
    const rs = await Promise.all([ask("2027-05-03", "2027-05-17"), ask("2027-06-01", "2027-06-15")]); // 11 working days each, 20 entitled
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
  });
  it("correction must be consistent: workDate must match the shift-day of the check-in; no future times", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const body = (workDate: string, i: string, o: string) => ({ workDate, checkIn: i, checkOut: o, reason: "Fix mismatch" });
    const bad = await post(e.auth, "/attendance/corrections", body("2026-11-03", "2026-11-10T03:30:00Z", "2026-11-10T12:30:00Z"));
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("WORKDATE_MISMATCH");
    expect((await post(e.auth, "/attendance/corrections", body("2026-11-03", "2026-11-03T03:30:00Z", "2999-11-03T12:30:00Z"))).status).toBe(400);
    expect((await post(e.auth, "/attendance/corrections", body("2026-11-03", "2026-11-03T03:30:00Z", "2026-11-03T12:30:00Z"))).status).toBe(201);
  });
  it("auto-close uses the real shift end (night shift = 480 min), recomputes late, grants no overtime, flags for review", async () => {
    const e = await makeEmployee({ shift: "Night" });
    await db.execute(sql`insert into attendance_records (employee_id, work_date, check_in, status) values (${e.id}, '2026-11-04', '2026-11-04T16:35:00Z', 'open')`); // 22:05 IST
    await autoCloseStaleAttendance(db);
    const r = (await q1<{ workedMinutes: number; overtimeMinutes: number; status: string; lateMinutes: number }>(db, sql`select worked_minutes, overtime_minutes, late_minutes, status from attendance_records where employee_id = ${e.id}`))!;
    expect(r).toMatchObject({ status: "auto_closed", overtimeMinutes: 0, workedMinutes: 475, lateMinutes: 0 });
  });
});

describe("F7 payroll inputs: historical eligibility", () => {
  it("employees terminated before the period are excluded; those terminated within/after it are included", async () => {
    const early = await makeEmployee({ hireDate: "2024-01-01" });
    const late = await makeEmployee({ hireDate: "2024-01-01" });
    const pay = await as("payroll");
    for (const e of [early, late]) await request(app).put(api(`/employees/${e.id}/salary`)).set("authorization", pay).send({ baseMonthly: "10000.00" });
    await db.execute(sql`update employees set status = 'terminated', terminated_at = '2025-09-30' where id = ${early.id}`);
    await db.execute(sql`update employees set status = 'terminated', terminated_at = '2025-10-15' where id = ${late.id}`);
    expect((await post(pay, "/payroll/runs", { year: 2025, month: 10 })).status).toBe(201);
    const has = async (id: string) => (await q(db, sql`select 1 as x from payslips s join payroll_periods p on p.id = s.period_id where s.employee_id = ${id} and p.year = 2025 and p.month = 10`)).length;
    expect(await has(late.id)).toBe(1);
    expect(await has(early.id)).toBe(0);
  });
});

describe("F14 atomic employee code allocation", () => {
  it("parallel hires get unique codes and all succeed", async () => {
    const hr = await as("hr");
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => post(hr, "/employees", { fullName: `Parallel ${i}`, email: `it-par-${Date.now()}-${i}@peoplecore.test`, hireDate: "2026-02-01" })));
    expect(rs.every((r) => r.status === 201)).toBe(true);
    expect(new Set(rs.map((r) => r.body.data.code)).size).toBe(6);
  });
});
void bearer; void tokenFor;
