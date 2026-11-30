import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, app, appWith, as, closeAll, db, empId, makeEmployee, request, resetPayrollMonth, roles, cleanupTestData } from "./helpers.js";
import { q, sql } from "../src/lib/sql.js";
import { exportPayroll } from "../src/jobs/handlers.js";

afterAll(async () => { for (const m of [2, 3, 4, 5, 6]) await resetPayrollMonth(2025, m); await closeAll(); });
const run = (token: string, year: number, month: number, key?: string, a = app) => { const r = request(a).post(api("/payroll/runs")).set("authorization", token); if (key) r.set("idempotency-key", key); return r.send({ year, month }); };
const counts = async (year: number, month: number) => (await q<{ runs: number; slips: number; pays: number }>(db, sql`select (select count(*)::int from payroll_runs r join payroll_periods p on p.id = r.period_id where p.year = ${year} and p.month = ${month}) as runs, (select count(*)::int from payslips s join payroll_periods p on p.id = s.period_id where p.year = ${year} and p.month = ${month}) as slips, (select count(*)::int from payments y join payslips s on s.id = y.payslip_id join payroll_periods p on p.id = s.period_id where p.year = ${year} and p.month = ${month}) as pays`))[0];

beforeAll(async () => { await cleanupTestData(); for (const m of [2, 3, 4, 5, 6]) await resetPayrollMonth(2025, m); });

describe("authorization", () => {
  it("only payroll specialist / administrator can run, list, view or export payroll", async () => {
    for (const w of ["employee", "manager", "hr"] as const) {
      const t = await as(w);
      expect((await run(t, 2025, 2)).status).toBe(403);
      expect((await request(app).get(api("/payroll/runs")).set("authorization", t)).status).toBe(403);
      expect((await request(app).get(api("/payroll/summary")).set("authorization", t)).status).toBe(403);
      expect((await request(app).get(api("/payroll/runs/00000000-0000-4000-8000-000000000000/export")).set("authorization", t)).status).toBe(403);
    }
  });
  it("validates period input and refuses future periods", async () => {
    const t = await as("payroll");
    for (const b of [{ year: 2025, month: 13 }, { year: 2025, month: 0 }, { year: "2025", month: 2 }, { year: 1999, month: 1 }, {}]) expect((await request(app).post(api("/payroll/runs")).set("authorization", t).send(b)).status).toBe(400);
    const f = await run(t, 2099, 1);
    expect(f.status).toBe(400);
    expect(f.body.error.code).toBe("FUTURE_PERIOD");
  });
});

describe("correctness: exact Decimal results through the Python engine", () => {
  it("Feb 2025 run: 5 seeded accounts, exact totals (no float drift)", async () => {
    const r = await run(await as("payroll"), 2025, 2);
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ status: "completed", employeeCount: 5, workingDays: 20, totalGross: "371600.00", totalDeductions: "6000.00", totalNet: "365600.00" });
    const slips = (await q<{ net: string; gross: string; totalDeductions: string }>(db, sql`select s.net, s.gross, s.total_deductions from payslips s join payroll_periods p on p.id = s.period_id join employees e on e.id = s.employee_id where p.year = 2025 and p.month = 2 and e.email = 'employee@peoplecore.test'`))[0];
    expect(slips).toEqual({ gross: "71600.00", totalDeductions: "6000.00", net: "65600.00" });
    const inv = await q(db, sql`select 1 as bad from payslips where net <> gross - total_deductions`);
    expect(inv.length).toBe(0);
  });
  it("unpaid leave + overtime flow into the payslip (Mar 2025: 21 working days)", async () => {
    const e = await makeEmployee({ hireDate: "2024-01-01" });
    await request(app).put(api(`/employees/${e.id}/salary`)).set("authorization", await as("payroll")).send({ baseMonthly: "31000.00" });
    const ul = (await q<{ id: string }>(db, sql`select id from leave_types where code = 'UL'`))[0].id;
    await db.execute(sql`insert into leave_requests (employee_id, leave_type_id, start_date, end_date, days, status) values (${e.id}, ${ul}, '2025-03-03', '2025-03-04', 2, 'approved')`);
    await db.execute(sql`insert into attendance_records (employee_id, work_date, check_in, check_out, worked_minutes, overtime_minutes, status) values (${e.id}, '2025-03-10', '2025-03-10T03:30:00Z', '2025-03-10T14:00:00Z', 630, 150, 'closed'), (${e.id}, '2025-03-11', '2025-03-11T03:30:00Z', null, 0, 999, 'open')`);
    const r = await run(await as("payroll"), 2025, 3);
    expect(r.status).toBe(201);
    expect(r.body.data.workingDays).toBe(21);
    const s = (await q<{ gross: string; net: string; breakdown: { kind: string; amount: string }[] }>(db, sql`select gross, net, breakdown from payslips where employee_id = ${e.id}`))[0];
    // base 31000 + OT 150min (open record ignored) 691.96 - unpaid 2 days 2952.38 = 28739.58
    expect(s.gross).toBe("28739.58");
    expect(s.net).toBe("28739.58");
    expect(s.breakdown.find((l) => l.kind === "overtime")!.amount).toBe("691.96");
    expect(s.breakdown.find((l) => l.kind === "unpaid_leave")!.amount).toBe("-2952.38");
  });
  it("employees whose hire date is after the period are excluded", async () => {
    const hired2026 = (await q(db, sql`select 1 as x from payslips s join employees e on e.id = s.employee_id join payroll_periods p on p.id = s.period_id where p.year = 2025 and e.hire_date > '2025-03-31'`)).length;
    expect(hired2026).toBe(0);
  });
});

describe("idempotency and concurrency (capstone challenge)", () => {
  it("re-running a completed period replays (200) and creates NO duplicate runs, payslips or payments", async () => {
    const before = await counts(2025, 2);
    const again = await run(await as("payroll"), 2025, 2);
    expect(again.status).toBe(200);
    expect(again.body.meta.replayed).toBe(true);
    expect(await counts(2025, 2)).toEqual(before);
  });
  it("CONCURRENT requests for one period: exactly one run, one payslip per employee, one payment per payslip", async () => {
    const t = await as("payroll");
    const rs = await Promise.all([run(t, 2025, 4), run(t, 2025, 4), run(t, 2025, 4, "idem-key-aaaa"), run(await as("admin"), 2025, 4), run(t, 2025, 4), run(t, 2025, 4)]);
    const codes = rs.map((r) => r.status);
    expect(codes.filter((c) => c === 201).length).toBe(1);
    expect(codes.every((c) => [200, 201, 409].includes(c))).toBe(true);
    const c = await counts(2025, 4);
    expect(c.runs).toBe(1);
    expect(c.slips).toBeGreaterThanOrEqual(5);
    expect(c.pays).toBe(c.slips);
    const dups = await q(db, sql`select employee_id from payslips s join payroll_periods p on p.id = s.period_id where p.year = 2025 and p.month = 4 group by employee_id having count(*) > 1`);
    expect(dups.length).toBe(0);
    expect((await run(t, 2025, 4)).body.meta.replayed).toBe(true);
  });
  it("idempotency key cannot be reused for a different period", async () => {
    const t = await as("payroll");
    expect((await run(t, 2025, 5, "reused-key-0001")).status).toBe(201);
    const r = await run(t, 2025, 6, "reused-key-0001");
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect((await counts(2025, 6)).slips).toBe(0);
  });
});

describe("failure paths", () => {
  it("engine outage → 502, run marked failed, nothing partial persisted; retry later succeeds without duplicates", async () => {
    await resetPayrollMonth(2025, 6);
    const broken = appWith({ PAYROLL_SERVICE_URL: "http://127.0.0.1:1" });
    const bad = await run(await as("payroll"), 2025, 6, undefined, broken);
    expect(bad.status).toBe(502);
    expect(bad.body.error.code).toBe("PAYROLL_ENGINE_UNAVAILABLE");
    expect(JSON.stringify(bad.body)).not.toMatch(/ECONNREFUSED|stack|127\.0\.0\.1/);
    expect(await counts(2025, 6)).toEqual({ runs: 1, slips: 0, pays: 0 });
    const st = (await q<{ status: string }>(db, sql`select r.status from payroll_runs r join payroll_periods p on p.id = r.period_id where p.year = 2025 and p.month = 6`))[0].status;
    expect(st).toBe("failed");
    const ok = await run(await as("payroll"), 2025, 6);
    expect(ok.status).toBe(201);
    expect((await counts(2025, 6)).runs).toBe(1);
  });
  it("engine rejects bad inputs (deductions exceed gross) → 422, run failed and retryable", async () => {
    const e = await makeEmployee({ hireDate: "2024-01-01" });
    await resetPayrollMonth(2025, 6);
    await request(app).put(api(`/employees/${e.id}/salary`)).set("authorization", await as("payroll")).send({ baseMonthly: "1000.00" });
    await request(app).post(api(`/employees/${e.id}/salary-components`)).set("authorization", await as("payroll")).send({ name: "Huge loan", kind: "deduction", calc: "fixed", value: "5000" });
    const r = await run(await as("payroll"), 2025, 6);
    expect(r.status).toBe(422);
    expect((await counts(2025, 6)).slips).toBe(0);
    await db.execute(sql`delete from salary_components where employee_id = ${e.id}`);
    expect((await run(await as("payroll"), 2025, 6)).status).toBe(201);
  });
  it("salary component validation: percent > 100 and duplicates rejected", async () => {
    const e = await makeEmployee();
    const t = await as("payroll");
    expect((await request(app).post(api(`/employees/${e.id}/salary-components`)).set("authorization", t).send({ name: "Bad", kind: "allowance", calc: "percent_of_base", value: "150" })).status).toBe(400);
    expect((await request(app).post(api(`/employees/${e.id}/salary-components`)).set("authorization", t).send({ name: "Ok", kind: "allowance", calc: "fixed", value: "10.5" })).status).toBe(201);
    expect((await request(app).post(api(`/employees/${e.id}/salary-components`)).set("authorization", t).send({ name: "Ok", kind: "allowance", calc: "fixed", value: "10.5" })).status).toBe(409);
  });
});

describe("payslip privacy", () => {
  it("employee sees own payslips only; foreign payslip id → 404; HR/manager forbidden; payroll sees any", async () => {
    const mine = await request(app).get(api("/payslips")).set("authorization", await as("employee"));
    expect(mine.status).toBe(200);
    const id = mine.body.data[0].id;
    expect((await request(app).get(api(`/payslips/${id}`)).set("authorization", await as("employee"))).status).toBe(200);
    expect((await request(app).get(api(`/payslips/${id}`)).set("authorization", await as("manager"))).status).toBe(404);
    expect((await request(app).get(api(`/payslips/${id}`)).set("authorization", await as("hr"))).status).toBe(404);
    expect((await request(app).get(api(`/payslips/${id}`)).set("authorization", await as("payroll"))).status).toBe(200);
    const other = await empId(roles.manager);
    expect((await request(app).get(api(`/payslips?employeeId=${other}`)).set("authorization", await as("employee"))).status).toBe(403);
    expect((await request(app).get(api(`/payslips?employeeId=${other}`)).set("authorization", await as("payroll"))).status).toBe(200);
  });
});

describe("mock bank export", () => {
  it("is generated idempotently, labelled MOCK, restricted, checksummed; payments marked exported once", async () => {
    const runRow = (await q<{ id: string }>(db, sql`select r.id from payroll_runs r join payroll_periods p on p.id = r.period_id where p.year = 2025 and p.month = 2`))[0];
    expect((await request(app).get(api(`/payroll/runs/${runRow.id}/export`)).set("authorization", await as("payroll"))).status).toBe(404); // not yet generated by worker
    expect(await exportPayroll(db, runRow.id)).toEqual({ generated: true });
    expect(await exportPayroll(db, runRow.id)).toEqual({ skipped: true });
    expect((await q(db, sql`select 1 as x from bank_exports where run_id = ${runRow.id}`)).length).toBe(1);
    const f = await request(app).get(api(`/payroll/runs/${runRow.id}/export`)).set("authorization", await as("payroll"));
    expect(f.status).toBe(200);
    expect(f.text).toContain("NOT A REAL PAYMENT INSTRUCTION");
    expect(f.text.split("\n").filter((l) => l.startsWith("E0")).length).toBe(5);
    expect(f.headers["x-content-sha256"]).toMatch(/^[a-f0-9]{64}$/);
    expect((await request(app).get(api(`/payroll/runs/${runRow.id}/export`)).set("authorization", await as("hr"))).status).toBe(403);
    expect((await q<{ n: number }>(db, sql`select count(*)::int as n from payments where status = 'exported' and payslip_id in (select id from payslips where run_id = ${runRow.id})`))[0].n).toBe(5);
  });
  it("cannot export a failed/incomplete run", async () => {
    await expect(exportPayroll(db, "00000000-0000-4000-8000-000000000000")).rejects.toThrow();
  });
});
