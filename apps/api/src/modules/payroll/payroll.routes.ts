import { Router } from "express";
import type { Queue } from "bullmq";
import { z } from "zod";
import type { Config } from "../../config.js";
import type { Db } from "../../db/client.js";
import { HttpError } from "../../errors.js";
import { requireRole } from "../../middleware/auth.js";
import { PAYROLL, canSeeSalary, me, myEmployeeId, requireUuid } from "../../lib/access.js";
import { audit } from "../../lib/audit.js";
import { offset, pageQuery, paged } from "../../lib/pagination.js";
import { isUniqueViolation, q, q1, sql } from "../../lib/sql.js";
import { getRun, runPayroll } from "./payroll.service.js";

const money = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, "Expected a decimal string with up to 2 places");

export function payrollRouter(db: Db, cfg: Config, queue: Queue | null) {
  const r = Router();

  // ---- salary (restricted: self-read, payroll specialist, administrator) ----
  r.get("/employees/:id/salary", async (req, res) => {
    const id = requireUuid(req.params.id);
    const a = me(req);
    if (!canSeeSalary(a.role) && a.employeeId !== id) {
      await audit(db, req, { action: "salary.read.denied", resource: "employee_salary", resourceId: id });
      throw new HttpError(403, "FORBIDDEN", "You are not allowed to view salary information");
    }
    const s = await q1(db, sql`select employee_id, base_monthly, currency, updated_at from employee_salaries where employee_id = ${id}`);
    const components = await q(db, sql`select id, name, kind, calc, value from salary_components where employee_id = ${id} order by kind, name`);
    await audit(db, req, { action: "salary.read", resource: "employee_salary", resourceId: id });
    res.json({ data: { salary: s ?? null, components } });
  });
  r.put("/employees/:id/salary", requireRole(...PAYROLL), async (req, res) => {
    const id = requireUuid(req.params.id);
    const { baseMonthly } = z.object({ baseMonthly: money }).parse(req.body);
    if (Number(baseMonthly) <= 0) throw new HttpError(400, "VALIDATION_ERROR", "baseMonthly must be positive");
    if (!(await q1(db, sql`select 1 as ok from employees where id = ${id}`))) throw new HttpError(404, "NOT_FOUND", "Employee not found");
    await db.transaction(async (tx) => {
      await tx.execute(sql`insert into employee_salaries (employee_id, base_monthly) values (${id}, ${baseMonthly}) on conflict (employee_id) do update set base_monthly = excluded.base_monthly, updated_at = now()`);
      await audit(tx, req, { action: "salary.set", resource: "employee_salary", resourceId: id }); // amount intentionally not logged
    });
    res.json({ data: { employeeId: id, updated: true } });
  });
  r.post("/employees/:id/salary-components", requireRole(...PAYROLL), async (req, res) => {
    const id = requireUuid(req.params.id);
    const b = z.object({ name: z.string().trim().min(2).max(60), kind: z.enum(["allowance", "deduction"]), calc: z.enum(["fixed", "percent_of_base"]), value: z.string().regex(/^\d{1,10}(\.\d{1,4})?$/) }).parse(req.body);
    if (b.calc === "percent_of_base" && Number(b.value) > 100) throw new HttpError(400, "VALIDATION_ERROR", "Percent value must be <= 100");
    try {
      const c = await q1(db, sql`insert into salary_components (employee_id, name, kind, calc, value) values (${id}, ${b.name}, ${b.kind}::component_kind, ${b.calc}::component_calc, ${b.value}) returning id, name, kind, calc, value`);
      await audit(db, req, { action: "salary.component.add", resource: "employee_salary", resourceId: id });
      res.status(201).json({ data: c });
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, "DUPLICATE", "Component name already exists for this employee");
      throw e;
    }
  });
  r.delete("/salary-components/:id", requireRole(...PAYROLL), async (req, res) => {
    const id = requireUuid(req.params.id);
    const d = await q1(db, sql`delete from salary_components where id = ${id} returning employee_id`);
    if (!d) throw new HttpError(404, "NOT_FOUND", "Component not found");
    await audit(db, req, { action: "salary.component.remove", resource: "employee_salary", resourceId: String(d.employeeId) });
    res.status(204).end();
  });

  // ---- payroll runs (payroll specialist / administrator only) ----
  r.post("/payroll/runs", requireRole(...PAYROLL), async (req, res) => {
    const b = z.object({ year: z.number().int().min(2000).max(2100), month: z.number().int().min(1).max(12) }).parse(req.body);
    const key = z.string().min(8).max(100).optional().parse(req.header("idempotency-key"));
    const out = await runPayroll({ db, cfg, queue }, { ...b, idempotencyKey: key }, { id: String(req.id), auth: req.auth });
    res.status(out.replayed ? 200 : 201).json({ data: out.run, meta: { replayed: out.replayed } });
  });
  r.get("/payroll/runs", requireRole(...PAYROLL), async (req, res) => {
    const p = pageQuery.parse(req.query);
    const [{ total }] = await q<{ total: number }>(db, sql`select count(*)::int as total from payroll_runs`);
    const data = await q(db, sql`select r.id, r.status, p.year, p.month, r.employee_count, r.total_gross, r.total_deductions, r.total_net, r.error, r.completed_at from payroll_runs r join payroll_periods p on p.id = r.period_id order by p.year desc, p.month desc limit ${p.pageSize} offset ${offset(p)}`);
    res.json(paged(data, total, p));
  });
  r.get("/payroll/runs/:id", requireRole(...PAYROLL), async (req, res) => {
    const id = requireUuid(req.params.id);
    const run = await getRun(db, id);
    if (!run) throw new HttpError(404, "NOT_FOUND", "Run not found");
    const slips = await q(db, sql`select s.id, e.code, e.full_name, s.gross, s.total_deductions, s.net, py.status as payment_status from payslips s join employees e on e.id = s.employee_id left join payments py on py.payslip_id = s.id where s.run_id = ${id} order by e.code`);
    res.json({ data: { ...run, payslips: slips } });
  });
  // Controlled correction path for a wrong run: void (administrator only), then re-run the period.
  // Refused once a bank file has been generated - those need manual reconciliation (documented in the runbook).
  r.post("/payroll/runs/:id/void", requireRole("administrator"), async (req, res) => {
    const id = requireUuid(req.params.id);
    const { reason } = z.object({ reason: z.string().trim().min(10).max(300) }).parse(req.body);
    await db.transaction(async (tx) => {
      const run = await q1<{ status: string }>(tx, sql`select status from payroll_runs where id = ${id} for update`);
      if (!run) throw new HttpError(404, "NOT_FOUND", "Run not found");
      if (run.status !== "completed") throw new HttpError(409, "INVALID_STATE", "Only completed runs can be voided");
      if (await q1(tx, sql`select 1 as ok from bank_exports where run_id = ${id}`)) throw new HttpError(409, "ALREADY_EXPORTED", "A bank file was already generated; reconcile manually");
      await tx.execute(sql`delete from payments where payslip_id in (select id from payslips where run_id = ${id})`);
      await tx.execute(sql`delete from payslips where run_id = ${id}`);
      await tx.execute(sql`update payroll_runs set status = 'failed', inputs_snapshot = null, error = ${"voided: " + reason}, employee_count = 0, total_gross = 0, total_deductions = 0, total_net = 0, completed_at = null where id = ${id}`);
      await audit(tx, req, { action: "payroll.void", resource: "payroll_run", resourceId: id, metadata: { reason } });
    });
    res.json({ data: { id, status: "failed", note: "voided; re-run the period to recompute" } });
  });
  r.get("/payroll/runs/:id/export", requireRole(...PAYROLL), async (req, res) => {
    const id = requireUuid(req.params.id);
    const f = await q1<{ filename: string; content: string; checksum: string }>(db, sql`select filename, content, checksum from bank_exports where run_id = ${id}`);
    if (!f) throw new HttpError(404, "EXPORT_NOT_READY", "Bank export not generated yet (worker pending) - retry shortly");
    await audit(db, req, { action: "payroll.export.download", resource: "payroll_run", resourceId: id });
    res.setHeader("content-type", "text/csv; charset=utf-8");
    res.setHeader("content-disposition", `attachment; filename="${f.filename}"`);
    res.setHeader("x-content-sha256", f.checksum);
    res.send(f.content);
  });

  // ---- payslips: own, or payroll/admin ----
  r.get("/payslips", async (req, res) => {
    const a = me(req);
    const p = pageQuery.parse(req.query);
    const f = z.object({ employeeId: z.string().uuid().optional() }).parse(req.query);
    const target = f.employeeId ?? myEmployeeId(req);
    if (target !== a.employeeId && !canSeeSalary(a.role)) throw new HttpError(403, "FORBIDDEN", "You can only view your own payslips");
    const [{ total }] = await q<{ total: number }>(db, sql`select count(*)::int as total from payslips where employee_id = ${target}`);
    const data = await q(db, sql`select s.id, pp.year, pp.month, s.gross, s.total_deductions, s.net from payslips s join payroll_periods pp on pp.id = s.period_id where s.employee_id = ${target} order by pp.year desc, pp.month desc limit ${p.pageSize} offset ${offset(p)}`);
    res.json(paged(data, total, p));
  });
  r.get("/payslips/:id", async (req, res) => {
    const id = requireUuid(req.params.id);
    const a = me(req);
    const s = await q1<{ employeeId: string }>(db, sql`select s.id, s.employee_id, pp.year, pp.month, e.code, e.full_name, s.gross, s.total_deductions, s.net, s.breakdown, s.calc_hash from payslips s join payroll_periods pp on pp.id = s.period_id join employees e on e.id = s.employee_id where s.id = ${id}`);
    if (!s || (s.employeeId !== a.employeeId && !canSeeSalary(a.role))) {
      if (s) await audit(db, req, { action: "payslip.read.denied", resource: "payslip", resourceId: id });
      throw new HttpError(404, "NOT_FOUND", "Payslip not found"); // 404 for foreign payslips: no existence leak
    }
    await audit(db, req, { action: "payslip.read", resource: "payslip", resourceId: id });
    res.json({ data: s });
  });

  // Payroll summary: payroll/admin = company wide; others get 403.
  r.get("/payroll/summary", requireRole(...PAYROLL), async (_req, res) => {
    res.json({ data: await q(db, sql`select pp.year, pp.month, r.status, r.employee_count, r.total_gross, r.total_deductions, r.total_net from payroll_runs r join payroll_periods pp on pp.id = r.period_id order by pp.year desc, pp.month desc limit 12`) });
  });
  return r;
}
