import { afterAll, describe, expect, it } from "vitest";
import { api, app, as, bearer, closeAll, db, makeEmployee, request, roles } from "./helpers.js";
import { q, sql } from "../src/lib/sql.js";

afterAll(closeAll);
const typeId = async (code: string) => (await q<{ id: string }>(db, sql`select id from leave_types where code = ${code}`))[0].id;
const balance = async (empId: string, code: string, year: number) => (await q<{ used: string; entitled: string }>(db, sql`select b.used, b.entitled from leave_balances b join leave_types t on t.id = b.leave_type_id where b.employee_id = ${empId} and t.code = ${code} and b.year = ${year}`))[0] ?? { used: "0", entitled: "0" };
const ask = (token: string, leaveTypeId: string, startDate: string, endDate: string) => request(app).post(api("/leave/requests")).set("authorization", token).send({ leaveTypeId, startDate, endDate });
const decide = (token: string, id: string, decision: "approve" | "reject") => request(app).post(api(`/leave/requests/${id}/decision`)).set("authorization", token).send({ decision });

describe("leave requests: validation, working days, overlap", () => {
  it("counts only working days, across the leap day (Mon 2028-02-28 → Wed 2028-03-01 = 3)", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager, hireDate: "2024-01-01" });
    await request(app).post(api("/employees")).set("authorization", await as("hr")).send({}); // noop validation call
    // ensure a 2028 balance exists
    await db.execute(sql`insert into leave_balances (employee_id, leave_type_id, year, entitled) select ${e.id}, id, 2028, annual_entitlement from leave_types on conflict do nothing`);
    const r = await ask(e.auth, await typeId("AL"), "2028-02-28", "2028-03-01");
    expect(r.status).toBe(201);
    expect(r.body.data.days).toBe("3.0");
  });
  it("excludes weekends and holidays; weekend-only range is rejected", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const al = await typeId("AL");
    expect((await ask(e.auth, al, "2027-03-06", "2027-03-07")).status).toBe(400); // Sat-Sun
    await db.execute(sql`insert into holidays (date, name) values ('2027-03-10', 'IT test holiday') on conflict do nothing`);
    const r = await ask(e.auth, al, "2027-03-08", "2027-03-12"); // Mon-Fri minus Wed holiday = 4
    expect(r.body.data.days).toBe("4.0");
    await db.execute(sql`delete from holidays where name = 'IT test holiday'`);
  });
  it("rejects bad input: reversed dates, impossible dates, past dates, year-spanning, unknown type", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const al = await typeId("AL");
    expect((await ask(e.auth, al, "2027-03-10", "2027-03-09")).status).toBe(400);
    expect((await ask(e.auth, al, "2027-02-29", "2027-03-01")).status).toBe(400);
    expect((await ask(e.auth, al, "2020-01-06", "2020-01-06")).status).toBe(400);
    expect((await ask(e.auth, al, "2027-12-30", "2028-01-03")).status).toBe(400);
    expect((await ask(e.auth, "00000000-0000-4000-8000-000000000000", "2027-03-10", "2027-03-10")).status).toBe(400);
  });
  it("prevents overlapping leave (pending or approved) but allows the same dates after rejection", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const al = await typeId("AL");
    const first = await ask(e.auth, al, "2027-04-05", "2027-04-07");
    expect(first.status).toBe(201);
    const overlap = await ask(e.auth, al, "2027-04-07", "2027-04-09");
    expect(overlap.status).toBe(409);
    expect(overlap.body.error.code).toBe("LEAVE_OVERLAP");
    expect((await decide(await as("manager"), first.body.data.id, "reject")).status).toBe(200);
    expect((await ask(e.auth, al, "2027-04-07", "2027-04-09")).status).toBe(201);
  });
  it("overlap is enforced by the DATABASE under concurrency (parallel identical requests → one wins)", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const al = await typeId("AL");
    const rs = await Promise.all(Array.from({ length: 5 }, () => ask(e.auth, al, "2027-05-10", "2027-05-11")));
    expect(rs.filter((r) => r.status === 201).length).toBe(1);
    expect(rs.filter((r) => r.status === 409).length).toBe(4);
  });
  it("rejects insufficient balance (pending requests count too)", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const al = await typeId("AL"); // 20 days
    expect((await ask(e.auth, al, "2027-06-01", "2027-06-18")).status).toBe(201); // 14 days
    const r = await ask(e.auth, al, "2027-06-21", "2027-06-29"); // 7 more → 21 > 20
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("INSUFFICIENT_BALANCE");
  });
});

describe("approval chain and transactional balance updates", () => {
  it("short leave: manager approval finalises and deducts balance exactly once", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const before = await balance(e.id, "AL", 2027);
    const r = await ask(e.auth, await typeId("AL"), "2027-07-05", "2027-07-06");
    const d = await decide(await as("manager"), r.body.data.id, "approve");
    expect(d.body.data.status).toBe("approved");
    expect(Number((await balance(e.id, "AL", 2027)).used) - Number(before.used)).toBe(2);
    const again = await decide(await as("manager"), r.body.data.id, "approve");
    expect(again.status).toBe(409);
    expect(Number((await balance(e.id, "AL", 2027)).used) - Number(before.used)).toBe(2);
  });
  it("long leave (>5 days): manager → pending_hr (no deduction yet) → HR approves → deduction", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const r = await ask(e.auth, await typeId("AL"), "2027-08-02", "2027-08-10"); // 7 working days
    const m = await decide(await as("manager"), r.body.data.id, "approve");
    expect(m.body.data.status).toBe("pending_hr");
    expect(Number((await balance(e.id, "AL", 2027)).used)).toBe(0);
    expect((await decide(await as("manager"), r.body.data.id, "approve")).status).toBe(403); // manager cannot do the HR step
    const h = await decide(await as("hr"), r.body.data.id, "approve");
    expect(h.body.data.status).toBe("approved");
    expect(Number((await balance(e.id, "AL", 2027)).used)).toBe(7);
  });
  it("CONCURRENT approvals: two approvers racing → exactly one succeeds, balance deducted once", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const r = await ask(e.auth, await typeId("AL"), "2027-09-06", "2027-09-08");
    const results = await Promise.all([decide(await as("manager"), r.body.data.id, "approve"), decide(await as("hr"), r.body.data.id, "approve"), decide(await as("admin"), r.body.data.id, "approve"), decide(await as("manager"), r.body.data.id, "approve")]);
    expect(results.filter((x) => x.status === 200).length).toBe(1);
    expect(results.filter((x) => x.status === 409).length).toBe(3);
    expect(Number((await balance(e.id, "AL", 2027)).used)).toBe(3);
  });
  it("CONCURRENT approvals across requests cannot over-draw the balance (CHECK + row lock)", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const al = await typeId("AL");
    // two requests of 11 days each cannot both be requested (20 entitled), so craft state directly: both pending, 11 days each
    await db.execute(sql`insert into leave_balances (employee_id, leave_type_id, year, entitled) values (${e.id}, ${al}, 2027, 20) on conflict do nothing`);
    await db.execute(sql`insert into leave_requests (employee_id, leave_type_id, start_date, end_date, days, status) values (${e.id}, ${al}, '2027-10-01', '2027-10-15', 11, 'pending_manager'), (${e.id}, ${al}, '2027-11-01', '2027-11-15', 11, 'pending_manager')`);
    const ids = (await q<{ id: string }>(db, sql`select id from leave_requests where employee_id = ${e.id}`)).map((x) => x.id);
    const mg = await as("manager");
    const rs = await Promise.all(ids.map((id) => request(app).post(api(`/leave/requests/${id}/decision`)).set("authorization", mg).send({ decision: "approve" })));
    // 11 days > 5 → manager only moves to pending_hr; use HR to finalise both concurrently
    expect(rs.every((x) => x.status === 200)).toBe(true);
    const hr = await as("hr");
    const fin = await Promise.all(ids.map((id) => request(app).post(api(`/leave/requests/${id}/decision`)).set("authorization", hr).send({ decision: "approve" })));
    expect(fin.filter((x) => x.status === 200).length).toBe(1);
    expect(fin.filter((x) => x.status === 409).length).toBe(1);
    expect(Number((await balance(e.id, "AL", 2027)).used)).toBe(11);
  });
  it("no self-approval, no cross-team approval, employees cannot decide", async () => {
    const mgrEmp = await makeEmployee({ role: "manager", managerEmail: roles.hr });
    const r = await ask(mgrEmp.auth, await typeId("AL"), "2027-03-15", "2027-03-15");
    expect((await decide(mgrEmp.auth, r.body.data.id, "approve")).status).toBe(403); // own request
    const outsider = await makeEmployee({ managerEmail: roles.manager });
    const r2 = await ask(outsider.auth, await typeId("AL"), "2027-03-16", "2027-03-16");
    const otherMgr = await makeEmployee({ role: "manager" });
    expect((await decide(otherMgr.auth, r2.body.data.id, "approve")).status).toBe(404); // not their report
    expect((await decide(outsider.auth, r2.body.data.id, "approve")).status).toBe(403);
    expect((await decide(await as("payroll"), r2.body.data.id, "approve")).status).toBe(403);
  });
  it("cancel restores balance for approved future leave; only the owner may cancel", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const r = await ask(e.auth, await typeId("AL"), "2027-03-22", "2027-03-23");
    await decide(await as("manager"), r.body.data.id, "approve");
    expect(Number((await balance(e.id, "AL", 2027)).used)).toBe(2);
    expect((await request(app).post(api(`/leave/requests/${r.body.data.id}/cancel`)).set("authorization", await as("manager"))).status).toBe(404);
    expect((await request(app).post(api(`/leave/requests/${r.body.data.id}/cancel`)).set("authorization", e.auth)).status).toBe(200);
    expect(Number((await balance(e.id, "AL", 2027)).used)).toBe(0);
    expect((await request(app).post(api(`/leave/requests/${r.body.data.id}/cancel`)).set("authorization", e.auth)).status).toBe(409);
  });
  it("history, approvals queue scoping and filters", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    await ask(e.auth, await typeId("AL"), "2027-03-29", "2027-03-29");
    const mine = await request(app).get(api("/leave/requests?status=pending_manager")).set("authorization", e.auth);
    expect(mine.body.data.length).toBe(1);
    const queue = await request(app).get(api("/leave/requests?scope=approvals")).set("authorization", await as("manager"));
    expect(queue.body.data.some((x: { employeeId: string }) => x.employeeId === e.id)).toBe(true);
    expect((await request(app).get(api("/leave/requests?scope=approvals")).set("authorization", e.auth)).status).toBe(403);
    const other = await makeEmployee({ role: "manager" });
    const q2 = await request(app).get(api("/leave/requests?scope=approvals")).set("authorization", bearer(other.token));
    expect(q2.body.data.some((x: { employeeId: string }) => x.employeeId === e.id)).toBe(false);
  });
  it("approval writes outbox rows (email + calendar) transactionally", async () => {
    const e = await makeEmployee({ managerEmail: roles.manager });
    const r = await ask(e.auth, await typeId("AL"), "2027-04-26", "2027-04-26");
    await decide(await as("manager"), r.body.data.id, "approve");
    const rows = await q<{ kind: string }>(db, sql`select kind from outbox where idempotency_key like ${"%:" + r.body.data.id}`);
    expect(rows.map((x) => x.kind).sort()).toEqual(["calendar", "email", "email"]);
  });
});
