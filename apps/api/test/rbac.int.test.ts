import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OPS } from "../src/apiSpec.js";
import { api, app, as, closeAll, db, empId, makeEmployee, request, roles } from "./helpers.js";
import { q, sql } from "../src/lib/sql.js";

afterAll(closeAll);

describe("route contract: every documented route exists and is authenticated", () => {
  const PUBLIC = new Set(["/auth/login", "/auth/refresh", "/auth/logout", "/integrations/webhooks/delivery"]);
  const sample = "00000000-0000-4000-8000-000000000000";
  for (const o of OPS) {
    it(`${o.m.toUpperCase()} ${o.p}`, async () => {
      const path = api(o.p.replace(/\{(\w+)\}/g, sample).replace("{report}", "summary"));
      const r = await (request(app) as any)[o.m](path).send(o.body ?? {}); // eslint-disable-line @typescript-eslint/no-explicit-any
      if (PUBLIC.has(o.p)) expect(r.status).not.toBe(404);
      else expect(r.status, `${o.m} ${o.p}`).toBe(401);
    });
  }
});

describe("salary visibility (field-level restriction)", () => {
  let esha: string, manoj: string, harish: string;
  beforeAll(async () => { esha = await empId(roles.employee); manoj = await empId(roles.manager); harish = await empId(roles.hr); });

  it("employee can read OWN salary", async () => {
    const r = await request(app).get(api(`/employees/${esha}/salary`)).set("authorization", await as("employee"));
    expect(r.status).toBe(200);
    expect(r.body.data.salary.baseMonthly).toBe("50000.00");
  });
  it("employee cannot read a colleague's/manager's salary", async () => {
    expect((await request(app).get(api(`/employees/${manoj}/salary`)).set("authorization", await as("employee"))).status).toBe(403);
  });
  it("manager cannot read a direct report's salary", async () => {
    expect((await request(app).get(api(`/employees/${esha}/salary`)).set("authorization", await as("manager"))).status).toBe(403);
  });
  it("HR officer cannot read salary (least privilege) and the attempt is audited", async () => {
    const r = await request(app).get(api(`/employees/${esha}/salary`)).set("authorization", await as("hr"));
    expect(r.status).toBe(403);
    const a = await q(db, sql`select 1 as ok from audit_logs where action = 'salary.read.denied' and resource_id = ${esha} and created_at > now() - interval '1 minute'`);
    expect(a.length).toBeGreaterThan(0);
  });
  it("payroll specialist and administrator can read", async () => {
    for (const w of ["payroll", "admin"] as const) expect((await request(app).get(api(`/employees/${esha}/salary`)).set("authorization", await as(w))).status).toBe(200);
  });
  it("employee/HR/manager cannot set salary; payroll can; invalid values rejected", async () => {
    const e = await makeEmployee();
    for (const w of ["employee", "hr", "manager"] as const) expect((await request(app).put(api(`/employees/${e.id}/salary`)).set("authorization", await as(w)).send({ baseMonthly: "1000.00" })).status).toBe(403);
    const pay = await as("payroll");
    expect((await request(app).put(api(`/employees/${e.id}/salary`)).set("authorization", pay).send({ baseMonthly: "40000.50" })).status).toBe(200);
    for (const bad of ["-5", "abc", "0.00", "1e9", "12.345"]) expect((await request(app).put(api(`/employees/${e.id}/salary`)).set("authorization", pay).send({ baseMonthly: bad })).status).toBe(400);
    expect((await request(app).put(api(`/employees/${e.id}/salary`)).set("authorization", pay).send({ baseMonthly: 40000.5 })).status).toBe(400); // numbers rejected: strings only
  });
  it("no salary field leaks through employee/directory/org endpoints", async () => {
    const hr = await as("hr");
    const bodies = [
      (await request(app).get(api("/employees?pageSize=100")).set("authorization", hr)).text,
      (await request(app).get(api(`/employees/${esha}`)).set("authorization", hr)).text,
      (await request(app).get(api("/employees/directory?pageSize=100")).set("authorization", await as("employee"))).text,
      (await request(app).get(api("/org/chart")).set("authorization", await as("employee"))).text,
    ];
    for (const b of bodies) expect(b).not.toMatch(/salary|base_?monthly|gross|net/i);
    void harish;
  });
});

describe("employee records: scoping and resource-level authorization", () => {
  it("employee cannot list employee records (403) but can use directory", async () => {
    const t = await as("employee");
    expect((await request(app).get(api("/employees")).set("authorization", t)).status).toBe(403);
    const d = await request(app).get(api("/employees/directory")).set("authorization", t);
    expect(d.status).toBe(200);
    expect(d.body.meta.total).toBeGreaterThan(30);
  });
  it("manager sees only direct reports (+self)", async () => {
    const r = await request(app).get(api("/employees?pageSize=100")).set("authorization", await as("manager"));
    const mgr = await empId(roles.manager);
    expect(r.status).toBe(200);
    for (const e of r.body.data) expect(e.id === mgr || e.managerId === mgr).toBe(true);
  });
  it("employee cannot read another employee's record (404, no existence leak); can read self", async () => {
    const other = await empId(roles.hr);
    const t = await as("employee");
    expect((await request(app).get(api(`/employees/${other}`)).set("authorization", t)).status).toBe(404);
    expect((await request(app).get(api(`/employees/${await empId(roles.employee)}`)).set("authorization", t)).status).toBe(200);
  });
  it("HR create validates input and duplicates; employee cannot create", async () => {
    const hr = await as("hr");
    expect((await request(app).post(api("/employees")).set("authorization", await as("employee")).send({})).status).toBe(403);
    expect((await request(app).post(api("/employees")).set("authorization", hr).send({ fullName: "x", email: "bad", hireDate: "2026-02-30" })).status).toBe(400);
    const dup = await request(app).post(api("/employees")).set("authorization", hr).send({ fullName: "Dup Person", email: roles.employee, hireDate: "2026-01-01" });
    expect(dup.status).toBe(409);
  });
  it("only administrators may create administrator accounts", async () => {
    const r = await request(app).post(api("/employees")).set("authorization", await as("hr")).send({ fullName: "Evil Admin", email: `it-evil-${Date.now()}@peoplecore.test`, hireDate: "2026-01-01", account: { role: "administrator", initialPassword: "Long-Enough-Pass-1" } });
    expect(r.status).toBe(403);
  });
  it("reporting cycle is rejected; lifecycle transitions are enforced; termination disables the account", async () => {
    const hr = await as("hr");
    const a = await makeEmployee({ managerEmail: roles.manager });
    const b = await makeEmployee({ managerEmail: a.email });
    // a reports to manager; b reports to a → making a report to b is a cycle
    expect((await request(app).patch(api(`/employees/${a.id}`)).set("authorization", hr).send({ managerId: b.id })).status).toBe(400);
    expect((await request(app).post(api(`/employees/${a.id}/transition`)).set("authorization", hr).send({ to: "terminated" })).status).toBe(409); // active → terminated not allowed
    expect((await request(app).post(api(`/employees/${a.id}/transition`)).set("authorization", hr).send({ to: "offboarding" })).status).toBe(200);
    const tasks = await request(app).get(api(`/employees/${a.id}/onboarding`)).set("authorization", hr);
    expect(tasks.body.data.filter((t: { kind: string }) => t.kind === "offboarding").length).toBe(4);
    expect((await request(app).post(api(`/employees/${a.id}/transition`)).set("authorization", hr).send({ to: "terminated" })).status).toBe(200);
    expect((await request(app).post(api("/auth/login")).send({ email: a.email, password: a.password })).status).toBe(401);
    expect((await request(app).get(api("/auth/me")).set("authorization", a.auth)).status).toBe(200); // access token short-lived; refresh already revoked
  });
  it("pagination, filtering and org chart work", async () => {
    const hr = await as("hr");
    const p1 = await request(app).get(api("/employees?pageSize=10&page=2&status=active")).set("authorization", hr);
    expect(p1.body.data.length).toBe(10);
    expect(p1.body.meta.page).toBe(2);
    expect((await request(app).get(api("/employees?pageSize=1000")).set("authorization", hr)).status).toBe(400);
    const s = await request(app).get(api("/employees?q=Esha")).set("authorization", hr);
    expect(s.body.data.length).toBe(1);
    const org = await request(app).get(api("/org/chart")).set("authorization", await as("employee"));
    expect(org.body.data.some((n: { depth: number }) => n.depth >= 2)).toBe(true);
  });
  it("SQL-injection-style search input is treated as data", async () => {
    const r = await request(app).get(api("/employees?q=" + encodeURIComponent("'; drop table employees;--"))).set("authorization", await as("hr"));
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual([]);
    expect((await q(db, sql`select count(*)::int as n from employees`))[0].n).toBeGreaterThan(30);
  });
});

describe("admin-only surfaces", () => {
  it("audit logs and job failures are administrator-only", async () => {
    for (const w of ["employee", "manager", "hr", "payroll"] as const) {
      expect((await request(app).get(api("/audit-logs")).set("authorization", await as(w))).status).toBe(403);
      expect((await request(app).get(api("/admin/job-failures")).set("authorization", await as(w))).status).toBe(403);
    }
    const a = await request(app).get(api("/audit-logs?pageSize=5")).set("authorization", await as("admin"));
    expect(a.status).toBe(200);
    expect(a.body.meta.total).toBeGreaterThan(0);
  });
  it("analytics proxy is HR/admin only", async () => {
    for (const w of ["employee", "manager", "payroll"] as const) expect((await request(app).get(api("/analytics/summary")).set("authorization", await as(w))).status).toBe(403);
  });
});
