import { afterAll, describe, expect, it } from "vitest";
import { api, app, as, closeAll, db, makeEmployee, request, roles } from "./helpers.js";
import { q, sql } from "../src/lib/sql.js";

afterAll(closeAll);
const post = (t: string, p: string, b: object = {}) => request(app).post(api(p)).set("authorization", t).send(b);

describe("check-in / check-out", () => {
  it("records a shift-aware attendance span; duplicate check-in and stray check-out are rejected", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    expect((await post(e.auth, "/attendance/check-out")).status).toBe(409); // not checked in
    const ci = await post(e.auth, "/attendance/check-in");
    expect(ci.status).toBe(201);
    expect((await post(e.auth, "/attendance/check-in")).status).toBe(409); // already open (partial unique index)
    const co = await post(e.auth, "/attendance/check-out");
    expect(co.status).toBe(200);
    expect(co.body.data.status).toBe("closed");
    expect(co.body.data.workedMinutes).toBe(0); // immediate checkout
    expect((await post(e.auth, "/attendance/check-in")).status).toBe(409); // same shift-day record exists
  });
  it("parallel check-ins create exactly one record", async () => {
    const e = await makeEmployee();
    const rs = await Promise.all(Array.from({ length: 6 }, () => post(e.auth, "/attendance/check-in")));
    expect(rs.filter((r) => r.status === 201).length).toBe(1);
    expect((await q(db, sql`select 1 as x from attendance_records where employee_id = ${e.id}`)).length).toBe(1);
  });
  it("onboarding (not yet active) employees cannot record attendance", async () => {
    const hr = await as("hr");
    const c = await request(app).post(api("/employees")).set("authorization", hr).send({ fullName: "Not Yet", email: `it-new-${Date.now()}@peoplecore.test`, hireDate: "2026-12-01", account: { role: "employee", initialPassword: "Long-Enough-Pass-1" } });
    const login = await request(app).post(api("/auth/login")).send({ email: c.body.data.email, password: "Long-Enough-Pass-1" });
    expect((await post(`Bearer ${login.body.accessToken}`, "/attendance/check-in")).status).toBe(409);
  });
  it("history is private: self + manager of report + HR; others get 404", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const other = await makeEmployee();
    const url = api(`/attendance?employeeId=${e.id}`);
    expect((await request(app).get(url).set("authorization", e.auth)).status).toBe(200);
    expect((await request(app).get(url).set("authorization", await as("manager"))).status).toBe(200);
    expect((await request(app).get(url).set("authorization", await as("hr"))).status).toBe(200);
    expect((await request(app).get(url).set("authorization", other.auth)).status).toBe(404);
    expect((await request(app).get(url).set("authorization", await as("payroll"))).status).toBe(404);
    expect((await request(app).get(api("/attendance?from=2026-02-30")).set("authorization", e.auth)).status).toBe(400);
  });
});

describe("attendance corrections", () => {
  const body = (d: string, i: string, o: string) => ({ workDate: d, checkIn: i, checkOut: o, reason: "Forgot to punch" });
  it("overnight correction: 22:05 → 06:10 IST is 485 worked, 5 overtime, not late; applied only after approval", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager, shift: "Night" });
    const r = await post(e.auth, "/attendance/corrections", body("2026-11-02", "2026-11-02T16:35:00Z", "2026-11-03T00:40:00Z"));
    expect(r.status).toBe(201);
    expect((await q(db, sql`select 1 as x from attendance_records where employee_id = ${e.id}`)).length).toBe(0);
    const d = await post(await as("manager"), `/attendance/corrections/${r.body.data.id}/decision`, { decision: "approved" });
    expect(d.status).toBe(200);
    const rec = (await q<{ workedMinutes: number; lateMinutes: number; overtimeMinutes: number; status: string; workDate: string }>(db, sql`select worked_minutes, late_minutes, overtime_minutes, status, work_date from attendance_records where employee_id = ${e.id}`))[0];
    expect(rec).toMatchObject({ workedMinutes: 485, lateMinutes: 0, overtimeMinutes: 5, status: "corrected", workDate: "2026-11-02" });
  });
  it("day-shift correction overwrites an existing record and recomputes late minutes", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    await db.execute(sql`insert into attendance_records (employee_id, work_date, check_in, check_out, worked_minutes, status) values (${e.id}, '2026-11-03', '2026-11-03T04:00:00Z', '2026-11-03T04:30:00Z', 30, 'closed')`);
    const r = await post(e.auth, "/attendance/corrections", body("2026-11-03", "2026-11-03T03:55:00Z", "2026-11-03T12:30:00Z")); // 09:25 → 18:00 IST
    await post(await as("hr"), `/attendance/corrections/${r.body.data.id}/decision`, { decision: "approved" });
    const rec = (await q<{ workedMinutes: number; lateMinutes: number }>(db, sql`select worked_minutes, late_minutes from attendance_records where employee_id = ${e.id}`))[0];
    expect(rec).toMatchObject({ workedMinutes: 515, lateMinutes: 15 });
  });
  it("validation: reversed times, >20h, future date, short reason; duplicate pending rejected", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    expect((await post(e.auth, "/attendance/corrections", body("2026-11-04", "2026-11-04T10:00:00Z", "2026-11-04T09:00:00Z"))).status).toBe(400);
    expect((await post(e.auth, "/attendance/corrections", body("2026-11-04", "2026-11-04T00:00:00Z", "2026-11-05T01:00:00Z"))).status).toBe(400);
    expect((await post(e.auth, "/attendance/corrections", body("2999-01-01", "2999-01-01T03:00:00Z", "2999-01-01T12:00:00Z"))).status).toBe(400);
    expect((await post(e.auth, "/attendance/corrections", { ...body("2026-11-04", "2026-11-04T03:30:00Z", "2026-11-04T12:30:00Z"), reason: "x" })).status).toBe(400);
    expect((await post(e.auth, "/attendance/corrections", body("2026-11-04", "2026-11-04T03:30:00Z", "2026-11-04T12:30:00Z"))).status).toBe(201);
    expect((await post(e.auth, "/attendance/corrections", body("2026-11-04", "2026-11-04T03:31:00Z", "2026-11-04T12:30:00Z"))).status).toBe(409);
  });
  it("authorization: no self-approval, only the report's manager/HR decides, double decision blocked, concurrent decisions apply once", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const r = await post(e.auth, "/attendance/corrections", body("2026-11-05", "2026-11-05T03:30:00Z", "2026-11-05T12:30:00Z"));
    const id = r.body.data.id;
    expect((await post(e.auth, `/attendance/corrections/${id}/decision`, { decision: "approved" })).status).toBe(403);
    const otherMgr = await makeEmployee({ role: "manager" });
    expect((await post(otherMgr.auth, `/attendance/corrections/${id}/decision`, { decision: "approved" })).status).toBe(404);
    const rs = await Promise.all([post(await as("manager"), `/attendance/corrections/${id}/decision`, { decision: "approved" }), post(await as("hr"), `/attendance/corrections/${id}/decision`, { decision: "approved" }), post(await as("admin"), `/attendance/corrections/${id}/decision`, { decision: "rejected" })]);
    expect(rs.filter((x) => x.status === 200).length).toBe(1);
    expect(rs.filter((x) => x.status === 409).length).toBe(2);
  });
  it("manager's own correction needs someone else (HR) to approve", async () => {
    const m = await makeEmployee({ role: "manager", managerEmail: roles.hr });
    const r = await post(m.auth, "/attendance/corrections", body("2026-11-06", "2026-11-06T03:30:00Z", "2026-11-06T12:30:00Z"));
    expect((await post(m.auth, `/attendance/corrections/${r.body.data.id}/decision`, { decision: "approved" })).status).toBe(403);
    expect((await post(await as("hr"), `/attendance/corrections/${r.body.data.id}/decision`, { decision: "approved" })).status).toBe(200);
  });
});

describe("shifts and holidays administration", () => {
  it("HR can create overnight shift; validates timezone/times; employees cannot", async () => {
    const name = `IT shift ${Date.now()}`;
    const hr = await as("hr");
    expect((await post(await as("employee"), "/shifts", { name, startTime: "20:00", endTime: "04:00", timezone: "Asia/Kolkata" })).status).toBe(403);
    expect((await post(hr, "/shifts", { name, startTime: "20:00", endTime: "04:00", timezone: "Mars/Olympus" })).status).toBe(400);
    expect((await post(hr, "/shifts", { name, startTime: "25:00", endTime: "04:00", timezone: "Asia/Kolkata" })).status).toBe(400);
    expect((await post(hr, "/shifts", { name, startTime: "20:00", endTime: "20:00", timezone: "Asia/Kolkata" })).status).toBe(400);
    expect((await post(hr, "/shifts", { name, startTime: "20:00", endTime: "04:00", timezone: "Asia/Kolkata" })).status).toBe(201);
    expect((await post(hr, "/shifts", { name, startTime: "20:00", endTime: "04:00", timezone: "Asia/Kolkata" })).status).toBe(409);
    await db.execute(sql`delete from shifts where name = ${name}`);
  });
  it("holiday on a date is unique and validated", async () => {
    const hr = await as("hr");
    expect((await post(hr, "/holidays", { date: "2027-02-30", name: "bad" })).status).toBe(400);
    expect((await post(hr, "/holidays", { date: "2031-05-05", name: "IT holiday" })).status).toBe(201);
    expect((await post(hr, "/holidays", { date: "2031-05-05", name: "IT holiday 2" })).status).toBe(409);
    await db.execute(sql`delete from holidays where date = '2031-05-05'`);
  });
});
