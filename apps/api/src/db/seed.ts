import "../env.js";
import bcrypt from "bcryptjs";
import { createDb } from "./client.js";
import { q, q1, sql } from "../lib/sql.js";
import { addDays, computeAttendance, isWeekend, shiftWindow, type ShiftDef } from "../lib/dates.js";

// SYNTHETIC DATA ONLY. Password comes from SEED_PASSWORD (never committed). Idempotent: safe to re-run.
const password = process.env.SEED_PASSWORD;
if (!password || password.length < 12) throw new Error("SEED_PASSWORD (>=12 chars) is required");
const { pool, db } = createDb(process.env.DATABASE_URL!);
const hash = await bcrypt.hash(password, 10);
// Deterministic: all dates derive from a fixed reference date (override with SEED_REFERENCE_DATE), never the wall clock.
const today = process.env.SEED_REFERENCE_DATE ?? "2026-11-30";
const year = Number(today.slice(0, 4));

let seedState = 20260101;
const rnd = (n: number) => { seedState = (seedState * 1664525 + 1013904223) % 4294967296; return seedState % n; };

for (const name of ["Engineering", "Human Resources", "Finance", "Operations", "Sales"]) await db.execute(sql`insert into departments (name) values (${name}) on conflict do nothing`);
const dept = async (name: string) => (await q1<{ id: string }>(db, sql`select id from departments where name = ${name}`))!.id;
const D = { eng: await dept("Engineering"), hr: await dept("Human Resources"), fin: await dept("Finance"), ops: await dept("Operations"), sales: await dept("Sales") };

// leave types
for (const [code, name, paid, ent] of [["AL", "Annual leave", true, 20], ["SL", "Sick leave", true, 10], ["UL", "Unpaid leave", false, 30]] as const)
  await db.execute(sql`insert into leave_types (code, name, paid, annual_entitlement) values (${code}, ${name}, ${paid}, ${ent}) on conflict (code) do nothing`);

// shifts (day shift + overnight shift) and holidays
await db.execute(sql`insert into shifts (name, start_time, end_time, timezone, grace_minutes) values ('General', '09:00', '18:00', 'Asia/Kolkata', 10), ('Night', '22:00', '06:00', 'Asia/Kolkata', 10) on conflict (name) do nothing`);
const shiftId = async (n: string) => (await q1<{ id: string }>(db, sql`select id from shifts where name = ${n}`))!.id;
const General = await shiftId("General"), Night = await shiftId("Night");
for (const [d, n] of [[`${year}-01-26`, "Republic Day"], [`${year}-08-15`, "Independence Day"], [`${year}-10-02`, "Gandhi Jayanti"], [`${year}-12-25`, "Year-end holiday"], [`${year + 1}-01-01`, "New Year"]] as const)
  await db.execute(sql`insert into holidays (date, name) values (${d}, ${n}) on conflict (date) do nothing`);

// five demo accounts (one per role)
const people = [
  { code: "E001", fullName: "Asha Admin", email: "admin@peoplecore.test", role: "administrator", dept: D.hr, title: "System Administrator", salary: "90000.00" },
  { code: "E002", fullName: "Harish HR", email: "hr@peoplecore.test", role: "hr_officer", dept: D.hr, title: "HR Officer", salary: "60000.00" },
  { code: "E003", fullName: "Priya Payroll", email: "payroll@peoplecore.test", role: "payroll_specialist", dept: D.fin, title: "Payroll Specialist", salary: "65000.00" },
  { code: "E004", fullName: "Manoj Manager", email: "manager@peoplecore.test", role: "manager", dept: D.eng, title: "Engineering Manager", salary: "85000.00" },
  { code: "E005", fullName: "Esha Employee", email: "employee@peoplecore.test", role: "employee", dept: D.eng, title: "Software Engineer", salary: "50000.00" },
] as const;
const ids: Record<string, string> = {};
for (const p of people) {
  await db.execute(sql`insert into employees (code, full_name, email, department_id, status, hire_date, job_title) values (${p.code}, ${p.fullName}, ${p.email}, ${p.dept}, 'active', '2024-01-15', ${p.title}) on conflict (email) do nothing`);
  const e = (await q1<{ id: string }>(db, sql`select id from employees where email = ${p.email}`))!;
  ids[p.role] = e.id;
  await db.execute(sql`insert into users (email, password_hash, role, employee_id) values (${p.email}, ${hash}, ${p.role}::role, ${e.id}) on conflict (email) do nothing`);
  await db.execute(sql`insert into employee_salaries (employee_id, base_monthly) values (${e.id}, ${p.salary}) on conflict do nothing`);
}
await db.execute(sql`update employees set manager_id = ${ids.manager} where email = 'employee@peoplecore.test' and manager_id is null`);
await db.execute(sql`update employees set manager_id = ${ids.administrator} where email in ('manager@peoplecore.test','hr@peoplecore.test','payroll@peoplecore.test') and manager_id is null`);
const esha = ids.employee;
for (const [name, kind, calc, value] of [["HRA", "allowance", "percent_of_base", "40"], ["Transport", "allowance", "fixed", "1600"], ["Provident fund", "deduction", "percent_of_base", "12"]] as const)
  await db.execute(sql`insert into salary_components (employee_id, name, kind, calc, value) values (${esha}, ${name}, ${kind}::component_kind, ${calc}::component_calc, ${value}) on conflict do nothing`);
await db.execute(sql`insert into performance_reviews (employee_id, reviewer_id, period, rating, comments, status) values (${esha}, ${ids.manager}, ${`${year - 1}-H2`}, 4, 'Consistent delivery and good collaboration.', 'submitted') on conflict do nothing`);

// ---- extended synthetic workforce (only once) ----
// All-or-nothing: an interrupted run rolls back completely, so a re-run starts clean (recoverable). SEED_FAIL_INJECT is a test hook.
await db.transaction(async (db) => {
const extended = await q1(db, sql`select 1 as ok from employees where code = 'E006'`);
if (!extended) {
  const first = ["Aarav", "Diya", "Kabir", "Meera", "Rohan", "Sana", "Vikram", "Anika", "Dev", "Ishita", "Neel", "Tara", "Arjun", "Pooja", "Rahul", "Nisha", "Sameer", "Kavya", "Yash", "Riya"];
  const last = ["Sharma", "Patel", "Nair", "Reddy", "Khan", "Iyer", "Gupta", "Das", "Mehta", "Joshi"];
  const depts = [D.eng, D.eng, D.ops, D.sales, D.fin];
  for (let i = 6; i <= 40; i++) {
    const code = `E${String(i).padStart(3, "0")}`;
    const name = `${first[rnd(first.length)]} ${last[rnd(last.length)]}`;
    const d = depts[rnd(depts.length)];
    const hireOffsetDays = rnd(540) + 20; // spread hires across ~18 months
    const hire = addDays(today, -hireOffsetDays) < "2025-06-01" ? "2025-06-01" : addDays(today, -hireOffsetDays); // floor keeps history reproducible regardless of run date
    const terminated = [12, 23, 37].includes(i);
    await db.execute(sql`insert into employees (code, full_name, email, department_id, manager_id, status, hire_date, terminated_at, job_title)
      values (${code}, ${name}, ${`${code.toLowerCase()}@peoplecore.test`}, ${d}, ${d === D.eng ? ids.manager : null}, ${terminated ? "terminated" : "active"}::employee_status, ${hire}, ${terminated ? addDays(today, -(10 + rnd(120))) : null}, ${["Analyst", "Engineer", "Associate", "Specialist"][rnd(4)]})`);
  }
  if (process.env.SEED_FAIL_INJECT === "after-employees") throw new Error("injected seed interruption");
  const emps = await q<{ id: string; code: string; status: string; hireDate: string }>(db, sql`select id, code, status, hire_date from employees where code >= 'E006' order by code`);
  const [al, sl, ul] = await Promise.all(["AL", "SL", "UL"].map(async (c) => (await q1<{ id: string }>(db, sql`select id from leave_types where code = ${c}`))!.id));
  for (const e of emps) {
    await db.execute(sql`insert into employee_salaries (employee_id, base_monthly) values (${e.id}, ${(25000 + rnd(190) * 500).toFixed(2)})`);
    await db.execute(sql`insert into salary_components (employee_id, name, kind, calc, value) values (${e.id}, 'HRA', 'allowance', 'percent_of_base', '40'), (${e.id}, 'Provident fund', 'deduction', 'percent_of_base', '12')`);
  }
  const all = await q<{ id: string; code: string }>(db, sql`select id, code from employees`);
  for (const e of all) {
    await db.execute(sql`insert into leave_balances (employee_id, leave_type_id, year, entitled) select ${e.id}, id, ${year}, annual_entitlement from leave_types on conflict do nothing`);
  }
  // shifts: three night-shift workers
  const active = emps.filter((e) => e.status === "active");
  for (const e of active) await db.execute(sql`insert into shift_assignments (employee_id, shift_id, effective_from) values (${e.id}, ${["E030", "E031", "E032"].includes(e.code) ? Night : General}, '2024-01-01') on conflict do nothing`);

  // 30 days of attendance (skip today and weekends/holidays), derived with the same rules the API uses
  const hol = new Set((await q<{ date: string }>(db, sql`select date from holidays`)).map((h) => h.date));
  const shiftDefs: Record<string, ShiftDef & { id: string }> = {
    [General]: { id: General, startTime: "09:00", endTime: "18:00", timezone: "Asia/Kolkata", graceMinutes: 10 },
    [Night]: { id: Night, startTime: "22:00", endTime: "06:00", timezone: "Asia/Kolkata", graceMinutes: 10 },
  };
  for (const e of active.slice(0, 26)) {
    const sid = ["E030", "E031", "E032"].includes(e.code) ? Night : General;
    const s = shiftDefs[sid];
    for (let back = 30; back >= 1; back--) {
      const wd = addDays(today, -back);
      if (isWeekend(wd) || hol.has(wd) || wd < e.hireDate) continue;
      if (rnd(100) < 6) continue; // absent
      const w = shiftWindow(wd, s);
      const cin = new Date(w.start.getTime() + (rnd(100) < 25 ? rnd(30) : -rnd(10)) * 60000);
      const cout = new Date(w.end.getTime() + (rnd(100) < 20 ? rnd(90) : rnd(15)) * 60000);
      const c = computeAttendance(cin, cout, wd, s, false);
      await db.execute(sql`insert into attendance_records (employee_id, work_date, shift_id, check_in, check_out, worked_minutes, late_minutes, overtime_minutes, status) values (${e.id}, ${wd}, ${sid}, ${cin.toISOString()}, ${cout.toISOString()}, ${c.workedMinutes}, ${c.lateMinutes}, ${c.overtimeMinutes}, 'closed')`);
    }
  }
  // historic approved leave (keeps balances consistent)
  const types = [al, sl, ul];
  for (const e of active.slice(0, 18)) {
    const t = types[rnd(3)];
    let start = addDays(today, -(15 + rnd(100)));
    while (isWeekend(start)) start = addDays(start, 1);
    const days = 1;
    if (start.slice(0, 4) !== String(year) || hol.has(start)) continue;
    await db.execute(sql`insert into leave_requests (employee_id, leave_type_id, start_date, end_date, days, status, decided_at) values (${e.id}, ${t}, ${start}, ${start}, ${days}, 'approved', now())`);
    await db.execute(sql`update leave_balances set used = used + ${days} where employee_id = ${e.id} and leave_type_id = ${t} and year = ${year}`);
  }
}
});

// make sure demo accounts have balances/shift even if the extended block already ran
for (const id of Object.values(ids)) {
  await db.execute(sql`insert into leave_balances (employee_id, leave_type_id, year, entitled) select ${id}, id, ${year}, annual_entitlement from leave_types on conflict do nothing`);
  await db.execute(sql`insert into shift_assignments (employee_id, shift_id, effective_from) values (${id}, ${General}, '2024-01-01') on conflict do nothing`);
}
console.log("seed complete (synthetic users: admin/hr/payroll/manager/employee@peoplecore.test; 40 employees)");
await pool.end();
