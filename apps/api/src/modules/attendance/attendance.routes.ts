import { Router } from "express";
import { z } from "zod";
import type { Db, Exec } from "../../db/client.js";
import { HttpError } from "../../errors.js";
import { requireRole } from "../../middleware/auth.js";
import { HR, isDirectManagerOf, isHr, me, myEmployeeId, requireUuid, assertCanAccessEmployee } from "../../lib/access.js";
import { audit } from "../../lib/audit.js";
import { computeAttendance, isIsoDate, workDateFor, type ShiftDef } from "../../lib/dates.js";
import { offset, pageQuery, paged } from "../../lib/pagination.js";
import { isUniqueViolation, pgCode, q, q1, sql } from "../../lib/sql.js";

const isoDate = z.string().refine(isIsoDate, "Expected a valid YYYY-MM-DD date");
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM");
// Fallback when an employee has no assigned shift.
const DEFAULT_SHIFT: ShiftDef & { id: null } = { id: null, startTime: "09:00", endTime: "18:00", timezone: "Asia/Kolkata", graceMinutes: 10 };

export async function shiftFor(ex: Exec, employeeId: string, onDate: string) {
  const s = await q1<ShiftDef & { id: string }>(ex, sql`select s.id, to_char(s.start_time,'HH24:MI') as start_time, to_char(s.end_time,'HH24:MI') as end_time, s.timezone, s.grace_minutes from shift_assignments a join shifts s on s.id = a.shift_id where a.employee_id = ${employeeId} and a.effective_from <= ${onDate} order by a.effective_from desc limit 1`);
  return s ?? DEFAULT_SHIFT;
}
export async function isHoliday(ex: Exec, date: string) {
  return !!(await q1(ex, sql`select 1 as ok from holidays where date = ${date}`));
}

export function attendanceRouter(db: Db) {
  const r = Router();

  // --- shifts & holidays ---
  r.get("/shifts", async (_req, res) => res.json({ data: await q(db, sql`select id, name, to_char(start_time,'HH24:MI') as start_time, to_char(end_time,'HH24:MI') as end_time, timezone, grace_minutes from shifts order by name`) }));
  r.post("/shifts", requireRole(...HR), async (req, res) => {
    const b = z.object({ name: z.string().trim().min(2).max(60), startTime: hhmm, endTime: hhmm, timezone: z.string().max(60), graceMinutes: z.number().int().min(0).max(120).default(10) }).parse(req.body);
    if (b.startTime === b.endTime) throw new HttpError(400, "VALIDATION_ERROR", "Shift start and end must differ");
    try { new Intl.DateTimeFormat("en-US", { timeZone: b.timezone }); } catch { throw new HttpError(400, "VALIDATION_ERROR", "Unknown IANA timezone"); }
    try {
      const s = await q1(db, sql`insert into shifts (name, start_time, end_time, timezone, grace_minutes) values (${b.name}, ${b.startTime}, ${b.endTime}, ${b.timezone}, ${b.graceMinutes}) returning id, name`);
      await audit(db, req, { action: "shift.create", resource: "shift", resourceId: s!.id });
      res.status(201).json({ data: s });
    } catch (e) { if (isUniqueViolation(e)) throw new HttpError(409, "DUPLICATE", "Shift name exists"); throw e; }
  });
  r.post("/shifts/assignments", requireRole(...HR), async (req, res) => {
    const b = z.object({ employeeId: z.string().uuid(), shiftId: z.string().uuid(), effectiveFrom: isoDate }).parse(req.body);
    try {
      await db.execute(sql`insert into shift_assignments (employee_id, shift_id, effective_from) values (${b.employeeId}, ${b.shiftId}, ${b.effectiveFrom}) on conflict (employee_id, effective_from) do update set shift_id = excluded.shift_id`);
    } catch (e) { if (pgCode(e) === "23503") throw new HttpError(400, "VALIDATION_ERROR", "Unknown employee or shift"); throw e; }
    await audit(db, req, { action: "shift.assign", resource: "employee", resourceId: b.employeeId, metadata: { shiftId: b.shiftId } });
    res.status(201).json({ data: { ok: true } });
  });
  r.get("/holidays", async (req, res) => {
    const year = z.coerce.number().int().min(2000).max(2100).optional().parse(req.query.year);
    res.json({ data: await q(db, sql`select id, date, name from holidays where (${year ?? null}::int is null or extract(year from date) = ${year ?? null}) order by date`) });
  });
  r.post("/holidays", requireRole(...HR), async (req, res) => {
    const b = z.object({ date: isoDate, name: z.string().trim().min(2).max(80) }).parse(req.body);
    try {
      const h = await q1(db, sql`insert into holidays (date, name) values (${b.date}, ${b.name}) returning id, date, name`);
      await audit(db, req, { action: "holiday.create", resource: "holiday", resourceId: h!.id });
      res.status(201).json({ data: h });
    } catch (e) { if (isUniqueViolation(e)) throw new HttpError(409, "DUPLICATE", "Holiday already exists for that date"); throw e; }
  });

  // --- check in / out (self only; server clock is authoritative) ---
  r.post("/attendance/check-in", async (req, res) => {
    const empId = myEmployeeId(req);
    const now = new Date();
    const emp = await q1<{ status: string }>(db, sql`select status from employees where id = ${empId}`);
    if (emp?.status !== "active" && emp?.status !== "offboarding") throw new HttpError(409, "NOT_ACTIVE", "Only active employees can record attendance");
    const shift0 = await shiftFor(db, empId, now.toISOString().slice(0, 10));
    const workDate = workDateFor(now, shift0);
    const shift = await shiftFor(db, empId, workDate);
    try {
      const rec = await q1(db, sql`insert into attendance_records (employee_id, work_date, shift_id, check_in, is_holiday, status) values (${empId}, ${workDate}, ${shift.id}, ${now.toISOString()}, ${await isHoliday(db, workDate)}, 'open') returning id, work_date, check_in, status`);
      res.status(201).json({ data: rec });
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, "ALREADY_CHECKED_IN", "You already have an open or completed attendance record for this shift-day");
      throw e;
    }
  });
  r.post("/attendance/check-out", async (req, res) => {
    const empId = myEmployeeId(req);
    const now = new Date();
    const out = await db.transaction(async (tx) => {
      const rec = await q1<{ id: string; workDate: string; checkIn: Date; shiftId: string | null; isHoliday: boolean }>(tx, sql`select id, work_date, check_in, shift_id, is_holiday from attendance_records where employee_id = ${empId} and check_out is null for update`);
      if (!rec) throw new HttpError(409, "NOT_CHECKED_IN", "No open check-in found");
      const shift = await shiftFor(tx, empId, rec.workDate);
      const c = computeAttendance(new Date(rec.checkIn), now, rec.workDate, shift, rec.isHoliday);
      return q1(tx, sql`update attendance_records set check_out = ${now.toISOString()}, worked_minutes = ${c.workedMinutes}, late_minutes = ${c.lateMinutes}, overtime_minutes = ${c.overtimeMinutes}, status = 'closed' where id = ${rec.id} returning id, work_date, check_in, check_out, worked_minutes, late_minutes, overtime_minutes, status`);
    });
    res.json({ data: out });
  });

  r.get("/attendance", async (req, res) => {
    const a = me(req);
    const p = pageQuery.parse(req.query);
    const f = z.object({ employeeId: z.string().uuid().optional(), from: isoDate.optional(), to: isoDate.optional() }).parse(req.query);
    const target = f.employeeId ?? a.employeeId;
    if (!target) throw new HttpError(403, "NO_EMPLOYEE_PROFILE", "Account has no employee profile");
    await assertCanAccessEmployee(db, req, target);
    const where = sql`employee_id = ${target} and (${f.from ?? null}::date is null or work_date >= ${f.from ?? null}::date) and (${f.to ?? null}::date is null or work_date <= ${f.to ?? null}::date)`;
    const [{ total }] = await q<{ total: number }>(db, sql`select count(*)::int as total from attendance_records where ${where}`);
    const data = await q(db, sql`select id, work_date, check_in, check_out, worked_minutes, late_minutes, overtime_minutes, is_holiday, status from attendance_records where ${where} order by work_date desc limit ${p.pageSize} offset ${offset(p)}`);
    res.json(paged(data, total, p));
  });

  // --- corrections: employee requests; manager (direct report) or HR decides; never self-approve ---
  r.post("/attendance/corrections", async (req, res) => {
    const empId = myEmployeeId(req);
    const b = z.object({ workDate: isoDate, checkIn: z.string().datetime(), checkOut: z.string().datetime(), reason: z.string().trim().min(5).max(500) }).parse(req.body);
    if (new Date(b.checkOut) <= new Date(b.checkIn)) throw new HttpError(400, "VALIDATION_ERROR", "checkOut must be after checkIn");
    if (new Date(b.checkOut).getTime() - new Date(b.checkIn).getTime() > 20 * 3600_000) throw new HttpError(400, "VALIDATION_ERROR", "Corrected span cannot exceed 20 hours");
    if (b.workDate > new Date().toISOString().slice(0, 10)) throw new HttpError(400, "VALIDATION_ERROR", "Cannot correct a future date");
    if (new Date(b.checkOut) > new Date()) throw new HttpError(400, "VALIDATION_ERROR", "Corrected times cannot be in the future");
    const shift = await shiftFor(db, empId, b.workDate);
    const anchor = workDateFor(new Date(b.checkIn), shift);
    if (anchor !== b.workDate) throw new HttpError(400, "WORKDATE_MISMATCH", `Check-in belongs to shift-day ${anchor}, not ${b.workDate}`);
    try {
      const c = await q1(db, sql`insert into attendance_corrections (employee_id, work_date, requested_check_in, requested_check_out, reason) values (${empId}, ${b.workDate}, ${b.checkIn}, ${b.checkOut}, ${b.reason}) returning id, work_date, status`);
      await audit(db, req, { action: "attendance.correction.request", resource: "attendance_correction", resourceId: c!.id });
      res.status(201).json({ data: c });
    } catch (e) { if (isUniqueViolation(e)) throw new HttpError(409, "ALREADY_PENDING", "A correction is already pending for that date"); throw e; }
  });
  r.get("/attendance/corrections", async (req, res) => {
    const a = me(req);
    const scope = z.enum(["mine", "approvals"]).default("mine").parse(req.query.scope);
    const p = pageQuery.parse(req.query);
    let where = sql`c.employee_id = ${a.employeeId}`;
    if (scope === "approvals") {
      if (isHr(a.role)) where = sql`c.status = 'pending'`;
      else if (a.role === "manager") where = sql`c.status = 'pending' and e.manager_id = ${a.employeeId}`;
      else throw new HttpError(403, "FORBIDDEN", "Insufficient role");
    }
    const [{ total }] = await q<{ total: number }>(db, sql`select count(*)::int as total from attendance_corrections c join employees e on e.id = c.employee_id where ${where}`);
    const data = await q(db, sql`select c.id, c.employee_id, e.full_name as employee_name, c.work_date, c.requested_check_in, c.requested_check_out, c.reason, c.status, c.decided_at from attendance_corrections c join employees e on e.id = c.employee_id where ${where} order by c.created_at desc limit ${p.pageSize} offset ${offset(p)}`);
    res.json(paged(data, total, p));
  });
  r.post("/attendance/corrections/:id/decision", requireRole("manager", "hr_officer", "administrator"), async (req, res) => {
    const id = requireUuid(req.params.id);
    const a = me(req);
    const { decision } = z.object({ decision: z.enum(["approved", "rejected"]) }).parse(req.body);
    const out = await db.transaction(async (tx) => {
      const c = await q1<{ id: string; employeeId: string; workDate: string; requestedCheckIn: Date; requestedCheckOut: Date; status: string }>(tx, sql`select * from attendance_corrections where id = ${id} for update`);
      if (!c) throw new HttpError(404, "NOT_FOUND", "Correction not found");
      if (c.employeeId === a.employeeId) throw new HttpError(403, "SELF_APPROVAL", "You cannot decide your own correction");
      if (!isHr(a.role) && !(await isDirectManagerOf(tx, a.employeeId, c.employeeId))) throw new HttpError(404, "NOT_FOUND", "Correction not found");
      if (c.status !== "pending") throw new HttpError(409, "ALREADY_DECIDED", `Correction already ${c.status}`);
      await tx.execute(sql`update attendance_corrections set status = ${decision}::decision_status, decided_by = ${a.userId}, decided_at = now() where id = ${id}`);
      if (decision === "approved") {
        const shift = await shiftFor(tx, c.employeeId, c.workDate);
        const hol = await isHoliday(tx, c.workDate);
        const m = computeAttendance(new Date(c.requestedCheckIn), new Date(c.requestedCheckOut), c.workDate, shift, hol);
        await tx.execute(sql`insert into attendance_records (employee_id, work_date, shift_id, check_in, check_out, worked_minutes, late_minutes, overtime_minutes, is_holiday, status)
          values (${c.employeeId}, ${c.workDate}, ${shift.id}, ${new Date(c.requestedCheckIn).toISOString()}, ${new Date(c.requestedCheckOut).toISOString()}, ${m.workedMinutes}, ${m.lateMinutes}, ${m.overtimeMinutes}, ${hol}, 'corrected')
          on conflict (employee_id, work_date) do update set check_in = excluded.check_in, check_out = excluded.check_out, worked_minutes = excluded.worked_minutes, late_minutes = excluded.late_minutes, overtime_minutes = excluded.overtime_minutes, status = 'corrected'`);
      }
      await audit(tx, req, { action: `attendance.correction.${decision}`, resource: "attendance_correction", resourceId: id, metadata: { employeeId: c.employeeId, workDate: c.workDate } });
      return { id, status: decision };
    });
    res.json({ data: out });
  });
  return r;
}
