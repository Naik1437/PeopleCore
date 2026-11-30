import { Router } from "express";
import { z } from "zod";
import type { Db } from "../../db/client.js";
import { HttpError } from "../../errors.js";
import { assertCanAccessEmployee, isDirectManagerOf, isHr, me, myEmployeeId, requireUuid } from "../../lib/access.js";
import { audit } from "../../lib/audit.js";
import { offset, pageQuery, paged } from "../../lib/pagination.js";
import { isUniqueViolation, q, q1, sql } from "../../lib/sql.js";

// ================= Performance reviews =================
export function performanceRouter(db: Db) {
  const r = Router();
  const create = z.object({ employeeId: z.string().uuid(), period: z.string().regex(/^\d{4}-(H1|H2|Q[1-4])$/, "Use e.g. 2026-H1 or 2026-Q2"), rating: z.number().int().min(1).max(5), comments: z.string().trim().min(5).max(2000) });

  r.post("/performance/reviews", async (req, res) => {
    const a = me(req);
    if (a.role !== "manager" && !isHr(a.role)) throw new HttpError(403, "FORBIDDEN", "Only managers or HR can write reviews"); // authorize before validating
    const b = create.parse(req.body);
    if (b.employeeId === a.employeeId) throw new HttpError(403, "SELF_REVIEW", "You cannot review yourself");
    if (!isHr(a.role) && !(await isDirectManagerOf(db, a.employeeId, b.employeeId))) throw new HttpError(404, "NOT_FOUND", "Employee not found");
    try {
      const v = await q1<{ id: string }>(db, sql`insert into performance_reviews (employee_id, reviewer_id, period, rating, comments) values (${b.employeeId}, ${a.employeeId}, ${b.period}, ${b.rating}, ${b.comments}) returning id, employee_id, period, rating, status`);
      await audit(db, req, { action: "review.create", resource: "performance_review", resourceId: v!.id });
      res.status(201).json({ data: v });
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, "DUPLICATE", "A review already exists for that employee and period");
      throw e;
    }
  });
  r.get("/performance/reviews", async (req, res) => {
    const a = me(req);
    const p = pageQuery.parse(req.query);
    const f = z.object({ scope: z.enum(["mine", "team"]).default("mine") }).parse(req.query);
    let where = sql`v.employee_id = ${a.employeeId} and v.status <> 'draft'`; // employees never see drafts
    if (f.scope === "team") {
      if (isHr(a.role)) where = sql`true`;
      else if (a.role === "manager") where = sql`e.manager_id = ${a.employeeId}`;
      else throw new HttpError(403, "FORBIDDEN", "Insufficient role");
    }
    const [{ total }] = await q<{ total: number }>(db, sql`select count(*)::int as total from performance_reviews v join employees e on e.id = v.employee_id where ${where}`);
    const data = await q(db, sql`select v.id, v.employee_id, e.full_name as employee_name, rv.full_name as reviewer_name, v.period, v.rating, v.comments, v.status, v.created_at from performance_reviews v join employees e on e.id = v.employee_id join employees rv on rv.id = v.reviewer_id where ${where} order by v.created_at desc limit ${p.pageSize} offset ${offset(p)}`);
    res.json(paged(data, total, p));
  });
  r.post("/performance/reviews/:id/submit", async (req, res) => {
    const id = requireUuid(req.params.id);
    const a = me(req);
    const v = await q1<{ reviewerId: string; status: string }>(db, sql`select reviewer_id, status from performance_reviews where id = ${id}`);
    if (!v || (v.reviewerId !== a.employeeId && !isHr(a.role))) throw new HttpError(404, "NOT_FOUND", "Review not found");
    if (v.status !== "draft") throw new HttpError(409, "INVALID_STATE", "Only drafts can be submitted");
    await db.execute(sql`update performance_reviews set status = 'submitted' where id = ${id} and status = 'draft'`);
    await audit(db, req, { action: "review.submit", resource: "performance_review", resourceId: id });
    res.json({ data: { id, status: "submitted" } });
  });
  r.post("/performance/reviews/:id/acknowledge", async (req, res) => {
    const id = requireUuid(req.params.id);
    const empId = myEmployeeId(req);
    const u = await q1(db, sql`update performance_reviews set status = 'acknowledged' where id = ${id} and employee_id = ${empId} and status = 'submitted' returning id`);
    if (!u) throw new HttpError(409, "INVALID_STATE", "Review not found or not awaiting acknowledgement");
    await audit(db, req, { action: "review.acknowledge", resource: "performance_review", resourceId: id });
    res.json({ data: { id, status: "acknowledged" } });
  });
  return r;
}

// ================= Documents (private) =================
export const ALLOWED_MIME = ["application/pdf", "image/png", "image/jpeg", "text/plain"];
export const MAX_DOC_BYTES = 1_048_576;

/** Pure rule: may `a` read a document of `ownerEmployeeId` with `visibility`? */
export function canReadDocument(a: { role: string; employeeId: string | null }, doc: { employeeId: string; visibility: "employee" | "hr_only" }) {
  if (a.role === "hr_officer" || a.role === "administrator") return true;
  return a.employeeId === doc.employeeId && doc.visibility === "employee"; // managers/payroll never read others' documents
}

export function documentsRouter(db: Db) {
  const r = Router();
  r.post("/documents", async (req, res) => {
    const a = me(req);
    const b = z.object({ employeeId: z.string().uuid().optional(), name: z.string().trim().min(1).max(120).regex(/^[^\\/\0]+$/, "Invalid file name"), mime: z.enum(ALLOWED_MIME as [string, ...string[]]), contentBase64: z.string().min(1), visibility: z.enum(["employee", "hr_only"]).default("employee") }).parse(req.body);
    const owner = b.employeeId ?? a.employeeId;
    if (!owner) throw new HttpError(403, "NO_EMPLOYEE_PROFILE", "Account has no employee profile");
    if (owner !== a.employeeId && !isHr(a.role)) throw new HttpError(403, "FORBIDDEN", "Only HR can upload documents for others");
    if (!isHr(a.role) && b.visibility === "hr_only") throw new HttpError(403, "FORBIDDEN", "Only HR can mark documents HR-only");
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b.contentBase64)) throw new HttpError(400, "VALIDATION_ERROR", "contentBase64 is not valid base64");
    const buf = Buffer.from(b.contentBase64, "base64");
    if (buf.length === 0 || buf.length > MAX_DOC_BYTES) throw new HttpError(413, "FILE_TOO_LARGE", `Documents must be 1 byte to ${MAX_DOC_BYTES} bytes`);
    if (b.mime === "application/pdf" && buf.subarray(0, 4).toString() !== "%PDF") throw new HttpError(400, "VALIDATION_ERROR", "File content does not match declared type");
    if (b.mime === "image/png" && buf.subarray(1, 4).toString() !== "PNG") throw new HttpError(400, "VALIDATION_ERROR", "File content does not match declared type");
    const d = await q1<{ id: string }>(db, sql`insert into documents (employee_id, name, mime, size, content, visibility, uploaded_by) values (${owner}, ${b.name}, ${b.mime}, ${buf.length}, ${buf}, ${b.visibility}::doc_visibility, ${a.userId}) returning id, employee_id, name, mime, size, visibility, created_at`);
    await audit(db, req, { action: "document.upload", resource: "document", resourceId: d!.id, metadata: { employeeId: owner, size: buf.length } });
    res.status(201).json({ data: d });
  });
  r.get("/documents", async (req, res) => {
    const a = me(req);
    const f = z.object({ employeeId: z.string().uuid().optional() }).parse(req.query);
    const p = pageQuery.parse(req.query);
    const target = f.employeeId ?? a.employeeId;
    if (!target) throw new HttpError(403, "NO_EMPLOYEE_PROFILE", "Account has no employee profile");
    if (target !== a.employeeId) {
      if (!isHr(a.role)) throw new HttpError(404, "NOT_FOUND", "Employee not found");
    } else await assertCanAccessEmployee(db, req, target);
    const vis = isHr(a.role) ? sql`true` : sql`visibility = 'employee'`;
    const [{ total }] = await q<{ total: number }>(db, sql`select count(*)::int as total from documents where employee_id = ${target} and ${vis}`);
    const data = await q(db, sql`select id, employee_id, name, mime, size, visibility, created_at from documents where employee_id = ${target} and ${vis} order by created_at desc limit ${p.pageSize} offset ${offset(p)}`);
    res.json(paged(data, total, p));
  });
  r.get("/documents/:id/download", async (req, res) => {
    const id = requireUuid(req.params.id);
    const a = me(req);
    const d = await q1<{ employeeId: string; visibility: "employee" | "hr_only"; name: string; mime: string; content: Buffer }>(db, sql`select employee_id, visibility, name, mime, content from documents where id = ${id}`);
    if (!d || !canReadDocument(a, d)) {
      if (d) await audit(db, req, { action: "document.read.denied", resource: "document", resourceId: id });
      throw new HttpError(404, "NOT_FOUND", "Document not found");
    }
    await audit(db, req, { action: "document.download", resource: "document", resourceId: id });
    res.setHeader("content-type", d.mime);
    res.setHeader("content-disposition", `attachment; filename="${d.name.replace(/"/g, "")}"`);
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("cache-control", "private, no-store");
    res.send(d.content);
  });
  r.delete("/documents/:id", async (req, res) => {
    const id = requireUuid(req.params.id);
    const a = me(req);
    if (!isHr(a.role)) throw new HttpError(403, "FORBIDDEN", "Only HR can delete documents");
    const d = await q1(db, sql`delete from documents where id = ${id} returning id`);
    if (!d) throw new HttpError(404, "NOT_FOUND", "Document not found");
    await audit(db, req, { action: "document.delete", resource: "document", resourceId: id });
    res.status(204).end();
  });
  return r;
}
