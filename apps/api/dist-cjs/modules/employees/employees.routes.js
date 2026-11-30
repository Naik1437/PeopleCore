"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.canTransition = exports.TRANSITIONS = void 0;
exports.employeesRouter = employeesRouter;
exports.getEmployee = getEmployee;
const express_1 = require("express");
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const zod_1 = require("zod");
const errors_js_1 = require("../../errors.js");
const auth_js_1 = require("../../middleware/auth.js");
const access_js_1 = require("../../lib/access.js");
const audit_js_1 = require("../../lib/audit.js");
const pagination_js_1 = require("../../lib/pagination.js");
const sql_js_1 = require("../../lib/sql.js");
const dates_js_1 = require("../../lib/dates.js");
const isoDate = zod_1.z.string().refine(dates_js_1.isIsoDate, "Expected a valid YYYY-MM-DD date");
const roles = ["employee", "manager", "hr_officer", "payroll_specialist", "administrator"];
// Explicit lifecycle state machine.
exports.TRANSITIONS = {
    onboarding: ["active", "terminated"],
    active: ["offboarding"],
    offboarding: ["terminated", "active"],
    terminated: [],
};
const canTransition = (from, to) => (exports.TRANSITIONS[from] ?? []).includes(to);
exports.canTransition = canTransition;
const ONBOARDING = ["Collect ID documents", "Create accounts and equipment", "Complete policy acknowledgements", "Assign shift and manager"];
const OFFBOARDING = ["Return equipment", "Revoke access", "Exit interview", "Final settlement review"];
const createBody = zod_1.z.object({
    fullName: zod_1.z.string().trim().min(2).max(120),
    email: zod_1.z.string().email().max(254).transform((s) => s.toLowerCase()),
    departmentId: zod_1.z.string().uuid().nullable().optional(),
    managerId: zod_1.z.string().uuid().nullable().optional(),
    hireDate: isoDate,
    jobTitle: zod_1.z.string().trim().min(2).max(80).default("Employee"),
    account: zod_1.z.object({ role: zod_1.z.enum(roles), initialPassword: zod_1.z.string().min(12).max(100) }).optional(),
});
function employeesRouter(db) {
    const r = (0, express_1.Router)();
    r.get("/departments", async (_req, res) => {
        res.json({ data: await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select d.id, d.name, (select count(*)::int from employees e where e.department_id = d.id and e.status <> 'terminated') as headcount from departments d order by d.name`) });
    });
    r.post("/departments", (0, auth_js_1.requireRole)(...access_js_1.HR), async (req, res) => {
        const { name } = zod_1.z.object({ name: zod_1.z.string().trim().min(2).max(80) }).parse(req.body);
        try {
            const d = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `insert into departments (name) values (${name}) returning id, name`);
            await (0, audit_js_1.audit)(db, req, { action: "department.create", resource: "department", resourceId: d.id });
            res.status(201).json({ data: d });
        }
        catch (e) {
            if ((0, sql_js_1.isUniqueViolation)(e))
                throw new errors_js_1.HttpError(409, "DUPLICATE", "Department already exists");
            throw e;
        }
    });
    // Minimal directory: every authenticated user, non-sensitive fields only.
    r.get("/employees/directory", async (req, res) => {
        const p = pagination_js_1.pageQuery.parse(req.query);
        const term = zod_1.z.string().max(80).optional().parse(req.query.q);
        const like = term ? `%${term.replace(/[%_\\]/g, "\\$&")}%` : null;
        const where = (0, sql_js_1.sql) `e.status <> 'terminated' and (${like}::text is null or e.full_name ilike ${like} or e.job_title ilike ${like})`;
        const [{ total }] = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select count(*)::int as total from employees e where ${where}`);
        const data = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select e.id, e.code, e.full_name, e.job_title, e.email, d.name as department from employees e left join departments d on d.id = e.department_id where ${where} order by e.full_name limit ${p.pageSize} offset ${(0, pagination_js_1.offset)(p)}`);
        res.json((0, pagination_js_1.paged)(data, total, p));
    });
    // Org chart (reporting hierarchy) via recursive CTE; names/titles only.
    r.get("/org/chart", async (_req, res) => {
        const data = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `
      with recursive tree as (
        select id, full_name, job_title, manager_id, 0 as depth, array[full_name] as path from employees where manager_id is null and status <> 'terminated'
        union all
        select e.id, e.full_name, e.job_title, e.manager_id, t.depth + 1, t.path || e.full_name
        from employees e join tree t on e.manager_id = t.id where e.status <> 'terminated' and t.depth < 10
      ) select id, full_name, job_title, manager_id, depth from tree order by path`);
        res.json({ data });
    });
    // Full records: HR/admin = everyone; manager = direct reports (+self); employees use /employees/me.
    r.get("/employees", (0, auth_js_1.requireRole)("hr_officer", "administrator", "manager"), async (req, res) => {
        const a = (0, access_js_1.me)(req);
        const p = pagination_js_1.pageQuery.parse(req.query);
        const f = zod_1.z.object({ q: zod_1.z.string().max(80).optional(), status: zod_1.z.enum(["onboarding", "active", "offboarding", "terminated"]).optional(), departmentId: zod_1.z.string().uuid().optional() }).parse(req.query);
        const like = f.q ? `%${f.q.replace(/[%_\\]/g, "\\$&")}%` : null;
        const scope = (0, access_js_1.isHr)(a.role) ? (0, sql_js_1.sql) `true` : (0, sql_js_1.sql) `(e.manager_id = ${a.employeeId} or e.id = ${a.employeeId})`;
        const where = (0, sql_js_1.sql) `${scope} and (${like}::text is null or e.full_name ilike ${like} or e.code ilike ${like}) and (${f.status ?? null}::text is null or e.status::text = ${f.status ?? null}) and (${f.departmentId ?? null}::uuid is null or e.department_id = ${f.departmentId ?? null}::uuid)`;
        const [{ total }] = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select count(*)::int as total from employees e where ${where}`);
        const data = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select e.id, e.code, e.full_name, e.email, e.job_title, e.status, e.hire_date, e.terminated_at, e.department_id, d.name as department, e.manager_id, m.full_name as manager_name
      from employees e left join departments d on d.id = e.department_id left join employees m on m.id = e.manager_id where ${where} order by e.code limit ${p.pageSize} offset ${(0, pagination_js_1.offset)(p)}`);
        res.json((0, pagination_js_1.paged)(data, total, p));
    });
    r.get("/employees/me", async (req, res) => {
        const id = (0, access_js_1.myEmployeeId)(req);
        res.json({ data: await getEmployee(db, id) });
    });
    r.post("/employees", (0, auth_js_1.requireRole)(...access_js_1.HR), async (req, res) => {
        const b = createBody.parse(req.body);
        // Privilege-escalation guard: HR may only provision ordinary accounts. Roles with salary/HR/admin power need an administrator.
        if (b.account && !["employee", "manager"].includes(b.account.role) && (0, access_js_1.me)(req).role !== "administrator")
            throw new errors_js_1.HttpError(403, "FORBIDDEN", "Only administrators can assign privileged roles");
        const hash = b.account ? await bcryptjs_1.default.hash(b.account.initialPassword, 10) : null;
        try {
            const created = await db.transaction(async (tx) => {
                let code = "";
                for (let i = 0; i < 50; i++) { // atomic allocator; skip codes already taken by seeded rows
                    const [{ n }] = await (0, sql_js_1.q)(tx, (0, sql_js_1.sql) `select nextval('employee_code_seq')::text as n`);
                    code = `E${String(n).padStart(3, "0")}`;
                    if (!(await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `select 1 as ok from employees where code = ${code}`)))
                        break;
                }
                if (b.managerId) {
                    const m = await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `select 1 as ok from employees where id = ${b.managerId} and status <> 'terminated'`);
                    if (!m)
                        throw new errors_js_1.HttpError(400, "VALIDATION_ERROR", "managerId does not reference an active employee");
                }
                const e = await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `insert into employees (code, full_name, email, department_id, manager_id, hire_date, job_title, status) values (${code}, ${b.fullName}, ${b.email}, ${b.departmentId ?? null}, ${b.managerId ?? null}, ${b.hireDate}, ${b.jobTitle}, 'onboarding') returning id`);
                for (const t of ONBOARDING)
                    await tx.execute((0, sql_js_1.sql) `insert into onboarding_tasks (employee_id, kind, title) values (${e.id}, 'onboarding', ${t})`);
                const year = Number(b.hireDate.slice(0, 4));
                await tx.execute((0, sql_js_1.sql) `insert into leave_balances (employee_id, leave_type_id, year, entitled) select ${e.id}, id, ${year}, annual_entitlement from leave_types on conflict do nothing`);
                if (b.account)
                    await tx.execute((0, sql_js_1.sql) `insert into users (email, password_hash, role, employee_id) values (${b.email}, ${hash}, ${b.account.role}::role, ${e.id})`);
                await (0, audit_js_1.audit)(tx, req, { action: "employee.create", resource: "employee", resourceId: e.id, metadata: { code, accountCreated: !!b.account } });
                return e.id;
            });
            res.status(201).json({ data: await getEmployee(db, created) });
        }
        catch (e) {
            if ((0, sql_js_1.isUniqueViolation)(e))
                throw new errors_js_1.HttpError(409, "DUPLICATE", "An employee or account with this email already exists");
            throw e;
        }
    });
    // Administrator-only role management (audited; existing tokens are rejected on next use and refresh tokens revoked).
    r.patch("/accounts/:employeeId/role", (0, auth_js_1.requireRole)("administrator"), async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.employeeId, "employeeId");
        const { role } = zod_1.z.object({ role: zod_1.z.enum(roles) }).parse(req.body);
        await db.transaction(async (tx) => {
            const u = await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `select id, role from users where employee_id = ${id} for update`);
            if (!u)
                throw new errors_js_1.HttpError(404, "NOT_FOUND", "Account not found");
            if (u.id === (0, access_js_1.me)(req).userId)
                throw new errors_js_1.HttpError(409, "SELF_ROLE_CHANGE", "Administrators cannot change their own role");
            await tx.execute((0, sql_js_1.sql) `update users set role = ${role}::role where id = ${u.id}`);
            await tx.execute((0, sql_js_1.sql) `update refresh_tokens set revoked_at = now() where user_id = ${u.id} and revoked_at is null`);
            await (0, audit_js_1.audit)(tx, req, { action: "account.role.change", resource: "employee", resourceId: id, metadata: { from: u.role, to: role } });
        });
        res.json({ data: { employeeId: id, role } });
    });
    r.get("/employees/:id", async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        await (0, access_js_1.assertCanAccessEmployee)(db, req, id);
        const e = await getEmployee(db, id);
        if (!e)
            throw new errors_js_1.HttpError(404, "NOT_FOUND", "Employee not found");
        res.json({ data: e });
    });
    r.patch("/employees/:id", (0, auth_js_1.requireRole)(...access_js_1.HR), async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const b = zod_1.z.object({ jobTitle: zod_1.z.string().trim().min(2).max(80).optional(), departmentId: zod_1.z.string().uuid().nullable().optional(), managerId: zod_1.z.string().uuid().nullable().optional(), fullName: zod_1.z.string().trim().min(2).max(120).optional() }).strict().parse(req.body);
        if (b.managerId === id)
            throw new errors_js_1.HttpError(400, "VALIDATION_ERROR", "An employee cannot manage themselves");
        if (b.managerId) {
            // prevent reporting cycles
            const cyc = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `with recursive up as (select id, manager_id from employees where id = ${b.managerId} union all select e.id, e.manager_id from employees e join up on e.id = up.manager_id) select 1 as hit from up where id = ${id} limit 1`);
            if (cyc)
                throw new errors_js_1.HttpError(400, "REPORTING_CYCLE", "That reporting line would create a cycle");
        }
        const cur = await getEmployee(db, id);
        if (!cur)
            throw new errors_js_1.HttpError(404, "NOT_FOUND", "Employee not found");
        await db.transaction(async (tx) => {
            await tx.execute((0, sql_js_1.sql) `update employees set full_name = ${b.fullName ?? cur.fullName}, job_title = ${b.jobTitle ?? cur.jobTitle}, department_id = ${b.departmentId === undefined ? cur.departmentId : b.departmentId}, manager_id = ${b.managerId === undefined ? cur.managerId : b.managerId} where id = ${id}`);
            await (0, audit_js_1.audit)(tx, req, { action: "employee.update", resource: "employee", resourceId: id, metadata: { fields: Object.keys(b) } });
        });
        res.json({ data: await getEmployee(db, id) });
    });
    // Lifecycle transition with state machine, task seeding and (on exit) account deactivation.
    r.post("/employees/:id/transition", (0, auth_js_1.requireRole)(...access_js_1.HR), async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const { to } = zod_1.z.object({ to: zod_1.z.enum(["active", "offboarding", "terminated"]) }).parse(req.body);
        await db.transaction(async (tx) => {
            const cur = await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `select status from employees where id = ${id} for update`);
            if (!cur)
                throw new errors_js_1.HttpError(404, "NOT_FOUND", "Employee not found");
            if (!(0, exports.canTransition)(cur.status, to))
                throw new errors_js_1.HttpError(409, "INVALID_TRANSITION", `Cannot move from ${cur.status} to ${to}`);
            if (to === "terminated") {
                await tx.execute((0, sql_js_1.sql) `update employees set status = 'terminated', terminated_at = current_date where id = ${id}`);
                await tx.execute((0, sql_js_1.sql) `update users set active = false where employee_id = ${id}`);
                await tx.execute((0, sql_js_1.sql) `update refresh_tokens set revoked_at = now() where revoked_at is null and user_id in (select id from users where employee_id = ${id})`);
                await tx.execute((0, sql_js_1.sql) `update leave_requests set status = 'cancelled' where employee_id = ${id} and status in ('pending_manager','pending_hr')`);
            }
            else {
                await tx.execute((0, sql_js_1.sql) `update employees set status = ${to}::employee_status where id = ${id}`);
                if (to === "offboarding")
                    for (const t of OFFBOARDING)
                        await tx.execute((0, sql_js_1.sql) `insert into onboarding_tasks (employee_id, kind, title) select ${id}, 'offboarding', ${t} where not exists (select 1 from onboarding_tasks where employee_id = ${id} and kind = 'offboarding' and title = ${t})`);
            }
            await (0, audit_js_1.audit)(tx, req, { action: "employee.transition", resource: "employee", resourceId: id, metadata: { from: cur.status, to } });
        });
        res.json({ data: await getEmployee(db, id) });
    });
    r.get("/employees/:id/onboarding", async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        await (0, access_js_1.assertCanAccessEmployee)(db, req, id);
        res.json({ data: await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select id, kind, title, done, completed_at from onboarding_tasks where employee_id = ${id} order by kind, title`) });
    });
    r.patch("/onboarding-tasks/:id", (0, auth_js_1.requireRole)(...access_js_1.HR), async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const { done } = zod_1.z.object({ done: zod_1.z.boolean() }).parse(req.body);
        const t = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `update onboarding_tasks set done = ${done}, completed_at = ${done ? (0, sql_js_1.sql) `now()` : (0, sql_js_1.sql) `null`} where id = ${id} returning id, kind, title, done, completed_at`);
        if (!t)
            throw new errors_js_1.HttpError(404, "NOT_FOUND", "Task not found");
        await (0, audit_js_1.audit)(db, req, { action: "onboarding.task", resource: "onboarding_task", resourceId: id, metadata: { done } });
        res.json({ data: t });
    });
    return r;
}
async function getEmployee(db, id) {
    return (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `select e.id, e.code, e.full_name, e.email, e.job_title, e.status, e.hire_date, e.terminated_at, e.department_id, d.name as department, e.manager_id, m.full_name as manager_name
    from employees e left join departments d on d.id = e.department_id left join employees m on m.id = e.manager_id where e.id = ${id}`);
}
