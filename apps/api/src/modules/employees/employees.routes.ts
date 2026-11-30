import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { Db } from "../../db/client.js";
import { HttpError } from "../../errors.js";
import { requireRole } from "../../middleware/auth.js";
import { HR, assertCanAccessEmployee, isHr, me, myEmployeeId, requireUuid } from "../../lib/access.js";
import { audit } from "../../lib/audit.js";
import { offset, pageQuery, paged } from "../../lib/pagination.js";
import { isUniqueViolation, q, q1, sql } from "../../lib/sql.js";
import { isIsoDate } from "../../lib/dates.js";

const isoDate = z.string().refine(isIsoDate, "Expected a valid YYYY-MM-DD date");
const roles = ["employee", "manager", "hr_officer", "payroll_specialist", "administrator"] as const;

// Explicit lifecycle state machine.
export const TRANSITIONS: Record<string, string[]> = {
  onboarding: ["active", "terminated"],
  active: ["offboarding"],
  offboarding: ["terminated", "active"],
  terminated: [],
};
export const canTransition = (from: string, to: string) => (TRANSITIONS[from] ?? []).includes(to);

const ONBOARDING = ["Collect ID documents", "Create accounts and equipment", "Complete policy acknowledgements", "Assign shift and manager"];
const OFFBOARDING = ["Return equipment", "Revoke access", "Exit interview", "Final settlement review"];

const createBody = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().email().max(254).transform((s) => s.toLowerCase()),
  departmentId: z.string().uuid().nullable().optional(),
  managerId: z.string().uuid().nullable().optional(),
  hireDate: isoDate,
  jobTitle: z.string().trim().min(2).max(80).default("Employee"),
  account: z.object({ role: z.enum(roles), initialPassword: z.string().min(12).max(100) }).optional(),
});

export function employeesRouter(db: Db) {
  const r = Router();

  r.get("/departments", async (_req, res) => {
    res.json({ data: await q(db, sql`select d.id, d.name, (select count(*)::int from employees e where e.department_id = d.id and e.status <> 'terminated') as headcount from departments d order by d.name`) });
  });
  r.post("/departments", requireRole(...HR), async (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(2).max(80) }).parse(req.body);
    try {
      const d = await q1(db, sql`insert into departments (name) values (${name}) returning id, name`);
      await audit(db, req, { action: "department.create", resource: "department", resourceId: d!.id });
      res.status(201).json({ data: d });
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, "DUPLICATE", "Department already exists");
      throw e;
    }
  });

  // Minimal directory: every authenticated user, non-sensitive fields only.
  r.get("/employees/directory", async (req, res) => {
    const p = pageQuery.parse(req.query);
    const term = z.string().max(80).optional().parse(req.query.q);
    const like = term ? `%${term.replace(/[%_\\]/g, "\\$&")}%` : null;
    const where = sql`e.status <> 'terminated' and (${like}::text is null or e.full_name ilike ${like} or e.job_title ilike ${like})`;
    const [{ total }] = await q<{ total: number }>(db, sql`select count(*)::int as total from employees e where ${where}`);
    const data = await q(db, sql`select e.id, e.code, e.full_name, e.job_title, e.email, d.name as department from employees e left join departments d on d.id = e.department_id where ${where} order by e.full_name limit ${p.pageSize} offset ${offset(p)}`);
    res.json(paged(data, total, p));
  });

  // Org chart (reporting hierarchy) via recursive CTE; names/titles only.
  r.get("/org/chart", async (_req, res) => {
    const data = await q(db, sql`
      with recursive tree as (
        select id, full_name, job_title, manager_id, 0 as depth, array[full_name] as path from employees where manager_id is null and status <> 'terminated'
        union all
        select e.id, e.full_name, e.job_title, e.manager_id, t.depth + 1, t.path || e.full_name
        from employees e join tree t on e.manager_id = t.id where e.status <> 'terminated' and t.depth < 10
      ) select id, full_name, job_title, manager_id, depth from tree order by path`);
    res.json({ data });
  });

  // Full records: HR/admin = everyone; manager = direct reports (+self); employees use /employees/me.
  r.get("/employees", requireRole("hr_officer", "administrator", "manager"), async (req, res) => {
    const a = me(req);
    const p = pageQuery.parse(req.query);
    const f = z.object({ q: z.string().max(80).optional(), status: z.enum(["onboarding", "active", "offboarding", "terminated"]).optional(), departmentId: z.string().uuid().optional() }).parse(req.query);
    const like = f.q ? `%${f.q.replace(/[%_\\]/g, "\\$&")}%` : null;
    const scope = isHr(a.role) ? sql`true` : sql`(e.manager_id = ${a.employeeId} or e.id = ${a.employeeId})`;
    const where = sql`${scope} and (${like}::text is null or e.full_name ilike ${like} or e.code ilike ${like}) and (${f.status ?? null}::text is null or e.status::text = ${f.status ?? null}) and (${f.departmentId ?? null}::uuid is null or e.department_id = ${f.departmentId ?? null}::uuid)`;
    const [{ total }] = await q<{ total: number }>(db, sql`select count(*)::int as total from employees e where ${where}`);
    const data = await q(db, sql`select e.id, e.code, e.full_name, e.email, e.job_title, e.status, e.hire_date, e.terminated_at, e.department_id, d.name as department, e.manager_id, m.full_name as manager_name
      from employees e left join departments d on d.id = e.department_id left join employees m on m.id = e.manager_id where ${where} order by e.code limit ${p.pageSize} offset ${offset(p)}`);
    res.json(paged(data, total, p));
  });

  r.get("/employees/me", async (req, res) => {
    const id = myEmployeeId(req);
    res.json({ data: await getEmployee(db, id) });
  });

  r.post("/employees", requireRole(...HR), async (req, res) => {
    const b = createBody.parse(req.body);
    // Privilege-escalation guard: HR may only provision ordinary accounts. Roles with salary/HR/admin power need an administrator.
    if (b.account && !["employee", "manager"].includes(b.account.role) && me(req).role !== "administrator") throw new HttpError(403, "FORBIDDEN", "Only administrators can assign privileged roles");
    const hash = b.account ? await bcrypt.hash(b.account.initialPassword, 10) : null;
    try {
      const created = await db.transaction(async (tx) => {
        let code = "";
        for (let i = 0; i < 50; i++) { // atomic allocator; skip codes already taken by seeded rows
          const [{ n }] = await q<{ n: string }>(tx, sql`select nextval('employee_code_seq')::text as n`);
          code = `E${String(n).padStart(3, "0")}`;
          if (!(await q1(tx, sql`select 1 as ok from employees where code = ${code}`))) break;
        }
        if (b.managerId) {
          const m = await q1(tx, sql`select 1 as ok from employees where id = ${b.managerId} and status <> 'terminated'`);
          if (!m) throw new HttpError(400, "VALIDATION_ERROR", "managerId does not reference an active employee");
        }
        const e = await q1<{ id: string }>(tx, sql`insert into employees (code, full_name, email, department_id, manager_id, hire_date, job_title, status) values (${code}, ${b.fullName}, ${b.email}, ${b.departmentId ?? null}, ${b.managerId ?? null}, ${b.hireDate}, ${b.jobTitle}, 'onboarding') returning id`);
        for (const t of ONBOARDING) await tx.execute(sql`insert into onboarding_tasks (employee_id, kind, title) values (${e!.id}, 'onboarding', ${t})`);
        const year = Number(b.hireDate.slice(0, 4));
        await tx.execute(sql`insert into leave_balances (employee_id, leave_type_id, year, entitled) select ${e!.id}, id, ${year}, annual_entitlement from leave_types on conflict do nothing`);
        if (b.account) await tx.execute(sql`insert into users (email, password_hash, role, employee_id) values (${b.email}, ${hash}, ${b.account.role}::role, ${e!.id})`);
        await audit(tx, req, { action: "employee.create", resource: "employee", resourceId: e!.id, metadata: { code, accountCreated: !!b.account } });
        return e!.id;
      });
      res.status(201).json({ data: await getEmployee(db, created) });
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, "DUPLICATE", "An employee or account with this email already exists");
      throw e;
    }
  });

  // Administrator-only role management (audited; existing tokens are rejected on next use and refresh tokens revoked).
  r.patch("/accounts/:employeeId/role", requireRole("administrator"), async (req, res) => {
    const id = requireUuid(req.params.employeeId, "employeeId");
    const { role } = z.object({ role: z.enum(roles) }).parse(req.body);
    await db.transaction(async (tx) => {
      const u = await q1<{ id: string; role: string }>(tx, sql`select id, role from users where employee_id = ${id} for update`);
      if (!u) throw new HttpError(404, "NOT_FOUND", "Account not found");
      if (u.id === me(req).userId) throw new HttpError(409, "SELF_ROLE_CHANGE", "Administrators cannot change their own role");
      await tx.execute(sql`update users set role = ${role}::role where id = ${u.id}`);
      await tx.execute(sql`update refresh_tokens set revoked_at = now() where user_id = ${u.id} and revoked_at is null`);
      await audit(tx, req, { action: "account.role.change", resource: "employee", resourceId: id, metadata: { from: u.role, to: role } });
    });
    res.json({ data: { employeeId: id, role } });
  });

  r.get("/employees/:id", async (req, res) => {
    const id = requireUuid(req.params.id);
    await assertCanAccessEmployee(db, req, id);
    const e = await getEmployee(db, id);
    if (!e) throw new HttpError(404, "NOT_FOUND", "Employee not found");
    res.json({ data: e });
  });

  r.patch("/employees/:id", requireRole(...HR), async (req, res) => {
    const id = requireUuid(req.params.id);
    const b = z.object({ jobTitle: z.string().trim().min(2).max(80).optional(), departmentId: z.string().uuid().nullable().optional(), managerId: z.string().uuid().nullable().optional(), fullName: z.string().trim().min(2).max(120).optional() }).strict().parse(req.body);
    if (b.managerId === id) throw new HttpError(400, "VALIDATION_ERROR", "An employee cannot manage themselves");
    if (b.managerId) {
      // prevent reporting cycles
      const cyc = await q1(db, sql`with recursive up as (select id, manager_id from employees where id = ${b.managerId} union all select e.id, e.manager_id from employees e join up on e.id = up.manager_id) select 1 as hit from up where id = ${id} limit 1`);
      if (cyc) throw new HttpError(400, "REPORTING_CYCLE", "That reporting line would create a cycle");
    }
    const cur = await getEmployee(db, id);
    if (!cur) throw new HttpError(404, "NOT_FOUND", "Employee not found");
    await db.transaction(async (tx) => {
      await tx.execute(sql`update employees set full_name = ${b.fullName ?? cur.fullName}, job_title = ${b.jobTitle ?? cur.jobTitle}, department_id = ${b.departmentId === undefined ? cur.departmentId : b.departmentId}, manager_id = ${b.managerId === undefined ? cur.managerId : b.managerId} where id = ${id}`);
      await audit(tx, req, { action: "employee.update", resource: "employee", resourceId: id, metadata: { fields: Object.keys(b) } });
    });
    res.json({ data: await getEmployee(db, id) });
  });

  // Lifecycle transition with state machine, task seeding and (on exit) account deactivation.
  r.post("/employees/:id/transition", requireRole(...HR), async (req, res) => {
    const id = requireUuid(req.params.id);
    const { to } = z.object({ to: z.enum(["active", "offboarding", "terminated"]) }).parse(req.body);
    await db.transaction(async (tx) => {
      const cur = await q1<{ status: string }>(tx, sql`select status from employees where id = ${id} for update`);
      if (!cur) throw new HttpError(404, "NOT_FOUND", "Employee not found");
      if (!canTransition(cur.status, to)) throw new HttpError(409, "INVALID_TRANSITION", `Cannot move from ${cur.status} to ${to}`);
      if (to === "terminated") {
        await tx.execute(sql`update employees set status = 'terminated', terminated_at = current_date where id = ${id}`);
        await tx.execute(sql`update users set active = false where employee_id = ${id}`);
        await tx.execute(sql`update refresh_tokens set revoked_at = now() where revoked_at is null and user_id in (select id from users where employee_id = ${id})`);
        await tx.execute(sql`update leave_requests set status = 'cancelled' where employee_id = ${id} and status in ('pending_manager','pending_hr')`);
      } else {
        await tx.execute(sql`update employees set status = ${to}::employee_status where id = ${id}`);
        if (to === "offboarding") for (const t of OFFBOARDING) await tx.execute(sql`insert into onboarding_tasks (employee_id, kind, title) select ${id}, 'offboarding', ${t} where not exists (select 1 from onboarding_tasks where employee_id = ${id} and kind = 'offboarding' and title = ${t})`);
      }
      await audit(tx, req, { action: "employee.transition", resource: "employee", resourceId: id, metadata: { from: cur.status, to } });
    });
    res.json({ data: await getEmployee(db, id) });
  });

  r.get("/employees/:id/onboarding", async (req, res) => {
    const id = requireUuid(req.params.id);
    await assertCanAccessEmployee(db, req, id);
    res.json({ data: await q(db, sql`select id, kind, title, done, completed_at from onboarding_tasks where employee_id = ${id} order by kind, title`) });
  });
  r.patch("/onboarding-tasks/:id", requireRole(...HR), async (req, res) => {
    const id = requireUuid(req.params.id);
    const { done } = z.object({ done: z.boolean() }).parse(req.body);
    const t = await q1(db, sql`update onboarding_tasks set done = ${done}, completed_at = ${done ? sql`now()` : sql`null`} where id = ${id} returning id, kind, title, done, completed_at`);
    if (!t) throw new HttpError(404, "NOT_FOUND", "Task not found");
    await audit(db, req, { action: "onboarding.task", resource: "onboarding_task", resourceId: id, metadata: { done } });
    res.json({ data: t });
  });
  return r;
}

export async function getEmployee(db: Db, id: string) {
  return q1<{ id: string; fullName: string; jobTitle: string; departmentId: string | null; managerId: string | null }>(db, sql`select e.id, e.code, e.full_name, e.email, e.job_title, e.status, e.hire_date, e.terminated_at, e.department_id, d.name as department, e.manager_id, m.full_name as manager_name
    from employees e left join departments d on d.id = e.department_id left join employees m on m.id = e.manager_id where e.id = ${id}`);
}
