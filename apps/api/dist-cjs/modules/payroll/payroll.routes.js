"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.payrollRouter = payrollRouter;
const express_1 = require("express");
const zod_1 = require("zod");
const errors_js_1 = require("../../errors.js");
const auth_js_1 = require("../../middleware/auth.js");
const access_js_1 = require("../../lib/access.js");
const audit_js_1 = require("../../lib/audit.js");
const pagination_js_1 = require("../../lib/pagination.js");
const sql_js_1 = require("../../lib/sql.js");
const payroll_service_js_1 = require("./payroll.service.js");
const money = zod_1.z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, "Expected a decimal string with up to 2 places");
function payrollRouter(db, cfg, queue) {
    const r = (0, express_1.Router)();
    // ---- salary (restricted: self-read, payroll specialist, administrator) ----
    r.get("/employees/:id/salary", async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const a = (0, access_js_1.me)(req);
        if (!(0, access_js_1.canSeeSalary)(a.role) && a.employeeId !== id) {
            await (0, audit_js_1.audit)(db, req, { action: "salary.read.denied", resource: "employee_salary", resourceId: id });
            throw new errors_js_1.HttpError(403, "FORBIDDEN", "You are not allowed to view salary information");
        }
        const s = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `select employee_id, base_monthly, currency, updated_at from employee_salaries where employee_id = ${id}`);
        const components = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select id, name, kind, calc, value from salary_components where employee_id = ${id} order by kind, name`);
        await (0, audit_js_1.audit)(db, req, { action: "salary.read", resource: "employee_salary", resourceId: id });
        res.json({ data: { salary: s ?? null, components } });
    });
    r.put("/employees/:id/salary", (0, auth_js_1.requireRole)(...access_js_1.PAYROLL), async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const { baseMonthly } = zod_1.z.object({ baseMonthly: money }).parse(req.body);
        if (Number(baseMonthly) <= 0)
            throw new errors_js_1.HttpError(400, "VALIDATION_ERROR", "baseMonthly must be positive");
        if (!(await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `select 1 as ok from employees where id = ${id}`)))
            throw new errors_js_1.HttpError(404, "NOT_FOUND", "Employee not found");
        await db.transaction(async (tx) => {
            await tx.execute((0, sql_js_1.sql) `insert into employee_salaries (employee_id, base_monthly) values (${id}, ${baseMonthly}) on conflict (employee_id) do update set base_monthly = excluded.base_monthly, updated_at = now()`);
            await (0, audit_js_1.audit)(tx, req, { action: "salary.set", resource: "employee_salary", resourceId: id }); // amount intentionally not logged
        });
        res.json({ data: { employeeId: id, updated: true } });
    });
    r.post("/employees/:id/salary-components", (0, auth_js_1.requireRole)(...access_js_1.PAYROLL), async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const b = zod_1.z.object({ name: zod_1.z.string().trim().min(2).max(60), kind: zod_1.z.enum(["allowance", "deduction"]), calc: zod_1.z.enum(["fixed", "percent_of_base"]), value: zod_1.z.string().regex(/^\d{1,10}(\.\d{1,4})?$/) }).parse(req.body);
        if (b.calc === "percent_of_base" && Number(b.value) > 100)
            throw new errors_js_1.HttpError(400, "VALIDATION_ERROR", "Percent value must be <= 100");
        try {
            const c = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `insert into salary_components (employee_id, name, kind, calc, value) values (${id}, ${b.name}, ${b.kind}::component_kind, ${b.calc}::component_calc, ${b.value}) returning id, name, kind, calc, value`);
            await (0, audit_js_1.audit)(db, req, { action: "salary.component.add", resource: "employee_salary", resourceId: id });
            res.status(201).json({ data: c });
        }
        catch (e) {
            if ((0, sql_js_1.isUniqueViolation)(e))
                throw new errors_js_1.HttpError(409, "DUPLICATE", "Component name already exists for this employee");
            throw e;
        }
    });
    r.delete("/salary-components/:id", (0, auth_js_1.requireRole)(...access_js_1.PAYROLL), async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const d = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `delete from salary_components where id = ${id} returning employee_id`);
        if (!d)
            throw new errors_js_1.HttpError(404, "NOT_FOUND", "Component not found");
        await (0, audit_js_1.audit)(db, req, { action: "salary.component.remove", resource: "employee_salary", resourceId: String(d.employeeId) });
        res.status(204).end();
    });
    // ---- payroll runs (payroll specialist / administrator only) ----
    r.post("/payroll/runs", (0, auth_js_1.requireRole)(...access_js_1.PAYROLL), async (req, res) => {
        const b = zod_1.z.object({ year: zod_1.z.number().int().min(2000).max(2100), month: zod_1.z.number().int().min(1).max(12) }).parse(req.body);
        const key = zod_1.z.string().min(8).max(100).optional().parse(req.header("idempotency-key"));
        const out = await (0, payroll_service_js_1.runPayroll)({ db, cfg, queue }, { ...b, idempotencyKey: key }, { id: String(req.id), auth: req.auth });
        res.status(out.replayed ? 200 : 201).json({ data: out.run, meta: { replayed: out.replayed } });
    });
    r.get("/payroll/runs", (0, auth_js_1.requireRole)(...access_js_1.PAYROLL), async (req, res) => {
        const p = pagination_js_1.pageQuery.parse(req.query);
        const [{ total }] = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select count(*)::int as total from payroll_runs`);
        const data = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select r.id, r.status, p.year, p.month, r.employee_count, r.total_gross, r.total_deductions, r.total_net, r.error, r.completed_at from payroll_runs r join payroll_periods p on p.id = r.period_id order by p.year desc, p.month desc limit ${p.pageSize} offset ${(0, pagination_js_1.offset)(p)}`);
        res.json((0, pagination_js_1.paged)(data, total, p));
    });
    r.get("/payroll/runs/:id", (0, auth_js_1.requireRole)(...access_js_1.PAYROLL), async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const run = await (0, payroll_service_js_1.getRun)(db, id);
        if (!run)
            throw new errors_js_1.HttpError(404, "NOT_FOUND", "Run not found");
        const slips = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select s.id, e.code, e.full_name, s.gross, s.total_deductions, s.net, py.status as payment_status from payslips s join employees e on e.id = s.employee_id left join payments py on py.payslip_id = s.id where s.run_id = ${id} order by e.code`);
        res.json({ data: { ...run, payslips: slips } });
    });
    // Controlled correction path for a wrong run: void (administrator only), then re-run the period.
    // Refused once a bank file has been generated - those need manual reconciliation (documented in the runbook).
    r.post("/payroll/runs/:id/void", (0, auth_js_1.requireRole)("administrator"), async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const { reason } = zod_1.z.object({ reason: zod_1.z.string().trim().min(10).max(300) }).parse(req.body);
        await db.transaction(async (tx) => {
            const run = await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `select status from payroll_runs where id = ${id} for update`);
            if (!run)
                throw new errors_js_1.HttpError(404, "NOT_FOUND", "Run not found");
            if (run.status !== "completed")
                throw new errors_js_1.HttpError(409, "INVALID_STATE", "Only completed runs can be voided");
            if (await (0, sql_js_1.q1)(tx, (0, sql_js_1.sql) `select 1 as ok from bank_exports where run_id = ${id}`))
                throw new errors_js_1.HttpError(409, "ALREADY_EXPORTED", "A bank file was already generated; reconcile manually");
            await tx.execute((0, sql_js_1.sql) `delete from payments where payslip_id in (select id from payslips where run_id = ${id})`);
            await tx.execute((0, sql_js_1.sql) `delete from payslips where run_id = ${id}`);
            await tx.execute((0, sql_js_1.sql) `update payroll_runs set status = 'failed', inputs_snapshot = null, error = ${"voided: " + reason}, employee_count = 0, total_gross = 0, total_deductions = 0, total_net = 0, completed_at = null where id = ${id}`);
            await (0, audit_js_1.audit)(tx, req, { action: "payroll.void", resource: "payroll_run", resourceId: id, metadata: { reason } });
        });
        res.json({ data: { id, status: "failed", note: "voided; re-run the period to recompute" } });
    });
    r.get("/payroll/runs/:id/export", (0, auth_js_1.requireRole)(...access_js_1.PAYROLL), async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const f = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `select filename, content, checksum from bank_exports where run_id = ${id}`);
        if (!f)
            throw new errors_js_1.HttpError(404, "EXPORT_NOT_READY", "Bank export not generated yet (worker pending) - retry shortly");
        await (0, audit_js_1.audit)(db, req, { action: "payroll.export.download", resource: "payroll_run", resourceId: id });
        res.setHeader("content-type", "text/csv; charset=utf-8");
        res.setHeader("content-disposition", `attachment; filename="${f.filename}"`);
        res.setHeader("x-content-sha256", f.checksum);
        res.send(f.content);
    });
    // ---- payslips: own, or payroll/admin ----
    r.get("/payslips", async (req, res) => {
        const a = (0, access_js_1.me)(req);
        const p = pagination_js_1.pageQuery.parse(req.query);
        const f = zod_1.z.object({ employeeId: zod_1.z.string().uuid().optional() }).parse(req.query);
        const target = f.employeeId ?? (0, access_js_1.myEmployeeId)(req);
        if (target !== a.employeeId && !(0, access_js_1.canSeeSalary)(a.role))
            throw new errors_js_1.HttpError(403, "FORBIDDEN", "You can only view your own payslips");
        const [{ total }] = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select count(*)::int as total from payslips where employee_id = ${target}`);
        const data = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select s.id, pp.year, pp.month, s.gross, s.total_deductions, s.net from payslips s join payroll_periods pp on pp.id = s.period_id where s.employee_id = ${target} order by pp.year desc, pp.month desc limit ${p.pageSize} offset ${(0, pagination_js_1.offset)(p)}`);
        res.json((0, pagination_js_1.paged)(data, total, p));
    });
    r.get("/payslips/:id", async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const a = (0, access_js_1.me)(req);
        const s = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `select s.id, s.employee_id, pp.year, pp.month, e.code, e.full_name, s.gross, s.total_deductions, s.net, s.breakdown, s.calc_hash from payslips s join payroll_periods pp on pp.id = s.period_id join employees e on e.id = s.employee_id where s.id = ${id}`);
        if (!s || (s.employeeId !== a.employeeId && !(0, access_js_1.canSeeSalary)(a.role))) {
            if (s)
                await (0, audit_js_1.audit)(db, req, { action: "payslip.read.denied", resource: "payslip", resourceId: id });
            throw new errors_js_1.HttpError(404, "NOT_FOUND", "Payslip not found"); // 404 for foreign payslips: no existence leak
        }
        await (0, audit_js_1.audit)(db, req, { action: "payslip.read", resource: "payslip", resourceId: id });
        res.json({ data: s });
    });
    // Payroll summary: payroll/admin = company wide; others get 403.
    r.get("/payroll/summary", (0, auth_js_1.requireRole)(...access_js_1.PAYROLL), async (_req, res) => {
        res.json({ data: await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select pp.year, pp.month, r.status, r.employee_count, r.total_gross, r.total_deductions, r.total_net from payroll_runs r join payroll_periods pp on pp.id = r.period_id order by pp.year desc, pp.month desc limit 12`) });
    });
    return r;
}
