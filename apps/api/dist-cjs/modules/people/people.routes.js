"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_DOC_BYTES = exports.ALLOWED_MIME = void 0;
exports.performanceRouter = performanceRouter;
exports.canReadDocument = canReadDocument;
exports.documentsRouter = documentsRouter;
const express_1 = require("express");
const zod_1 = require("zod");
const errors_js_1 = require("../../errors.js");
const access_js_1 = require("../../lib/access.js");
const audit_js_1 = require("../../lib/audit.js");
const pagination_js_1 = require("../../lib/pagination.js");
const sql_js_1 = require("../../lib/sql.js");
// ================= Performance reviews =================
function performanceRouter(db) {
    const r = (0, express_1.Router)();
    const create = zod_1.z.object({ employeeId: zod_1.z.string().uuid(), period: zod_1.z.string().regex(/^\d{4}-(H1|H2|Q[1-4])$/, "Use e.g. 2026-H1 or 2026-Q2"), rating: zod_1.z.number().int().min(1).max(5), comments: zod_1.z.string().trim().min(5).max(2000) });
    r.post("/performance/reviews", async (req, res) => {
        const a = (0, access_js_1.me)(req);
        if (a.role !== "manager" && !(0, access_js_1.isHr)(a.role))
            throw new errors_js_1.HttpError(403, "FORBIDDEN", "Only managers or HR can write reviews"); // authorize before validating
        const b = create.parse(req.body);
        if (b.employeeId === a.employeeId)
            throw new errors_js_1.HttpError(403, "SELF_REVIEW", "You cannot review yourself");
        if (!(0, access_js_1.isHr)(a.role) && !(await (0, access_js_1.isDirectManagerOf)(db, a.employeeId, b.employeeId)))
            throw new errors_js_1.HttpError(404, "NOT_FOUND", "Employee not found");
        try {
            const v = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `insert into performance_reviews (employee_id, reviewer_id, period, rating, comments) values (${b.employeeId}, ${a.employeeId}, ${b.period}, ${b.rating}, ${b.comments}) returning id, employee_id, period, rating, status`);
            await (0, audit_js_1.audit)(db, req, { action: "review.create", resource: "performance_review", resourceId: v.id });
            res.status(201).json({ data: v });
        }
        catch (e) {
            if ((0, sql_js_1.isUniqueViolation)(e))
                throw new errors_js_1.HttpError(409, "DUPLICATE", "A review already exists for that employee and period");
            throw e;
        }
    });
    r.get("/performance/reviews", async (req, res) => {
        const a = (0, access_js_1.me)(req);
        const p = pagination_js_1.pageQuery.parse(req.query);
        const f = zod_1.z.object({ scope: zod_1.z.enum(["mine", "team"]).default("mine") }).parse(req.query);
        let where = (0, sql_js_1.sql) `v.employee_id = ${a.employeeId} and v.status <> 'draft'`; // employees never see drafts
        if (f.scope === "team") {
            if ((0, access_js_1.isHr)(a.role))
                where = (0, sql_js_1.sql) `true`;
            else if (a.role === "manager")
                where = (0, sql_js_1.sql) `e.manager_id = ${a.employeeId}`;
            else
                throw new errors_js_1.HttpError(403, "FORBIDDEN", "Insufficient role");
        }
        const [{ total }] = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select count(*)::int as total from performance_reviews v join employees e on e.id = v.employee_id where ${where}`);
        const data = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select v.id, v.employee_id, e.full_name as employee_name, rv.full_name as reviewer_name, v.period, v.rating, v.comments, v.status, v.created_at from performance_reviews v join employees e on e.id = v.employee_id join employees rv on rv.id = v.reviewer_id where ${where} order by v.created_at desc limit ${p.pageSize} offset ${(0, pagination_js_1.offset)(p)}`);
        res.json((0, pagination_js_1.paged)(data, total, p));
    });
    r.post("/performance/reviews/:id/submit", async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const a = (0, access_js_1.me)(req);
        const v = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `select reviewer_id, status from performance_reviews where id = ${id}`);
        if (!v || (v.reviewerId !== a.employeeId && !(0, access_js_1.isHr)(a.role)))
            throw new errors_js_1.HttpError(404, "NOT_FOUND", "Review not found");
        if (v.status !== "draft")
            throw new errors_js_1.HttpError(409, "INVALID_STATE", "Only drafts can be submitted");
        await db.execute((0, sql_js_1.sql) `update performance_reviews set status = 'submitted' where id = ${id} and status = 'draft'`);
        await (0, audit_js_1.audit)(db, req, { action: "review.submit", resource: "performance_review", resourceId: id });
        res.json({ data: { id, status: "submitted" } });
    });
    r.post("/performance/reviews/:id/acknowledge", async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const empId = (0, access_js_1.myEmployeeId)(req);
        const u = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `update performance_reviews set status = 'acknowledged' where id = ${id} and employee_id = ${empId} and status = 'submitted' returning id`);
        if (!u)
            throw new errors_js_1.HttpError(409, "INVALID_STATE", "Review not found or not awaiting acknowledgement");
        await (0, audit_js_1.audit)(db, req, { action: "review.acknowledge", resource: "performance_review", resourceId: id });
        res.json({ data: { id, status: "acknowledged" } });
    });
    return r;
}
// ================= Documents (private) =================
exports.ALLOWED_MIME = ["application/pdf", "image/png", "image/jpeg", "text/plain"];
exports.MAX_DOC_BYTES = 1_048_576;
/** Pure rule: may `a` read a document of `ownerEmployeeId` with `visibility`? */
function canReadDocument(a, doc) {
    if (a.role === "hr_officer" || a.role === "administrator")
        return true;
    return a.employeeId === doc.employeeId && doc.visibility === "employee"; // managers/payroll never read others' documents
}
function documentsRouter(db) {
    const r = (0, express_1.Router)();
    r.post("/documents", async (req, res) => {
        const a = (0, access_js_1.me)(req);
        const b = zod_1.z.object({ employeeId: zod_1.z.string().uuid().optional(), name: zod_1.z.string().trim().min(1).max(120).regex(/^[^\\/\0]+$/, "Invalid file name"), mime: zod_1.z.enum(exports.ALLOWED_MIME), contentBase64: zod_1.z.string().min(1), visibility: zod_1.z.enum(["employee", "hr_only"]).default("employee") }).parse(req.body);
        const owner = b.employeeId ?? a.employeeId;
        if (!owner)
            throw new errors_js_1.HttpError(403, "NO_EMPLOYEE_PROFILE", "Account has no employee profile");
        if (owner !== a.employeeId && !(0, access_js_1.isHr)(a.role))
            throw new errors_js_1.HttpError(403, "FORBIDDEN", "Only HR can upload documents for others");
        if (!(0, access_js_1.isHr)(a.role) && b.visibility === "hr_only")
            throw new errors_js_1.HttpError(403, "FORBIDDEN", "Only HR can mark documents HR-only");
        if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b.contentBase64))
            throw new errors_js_1.HttpError(400, "VALIDATION_ERROR", "contentBase64 is not valid base64");
        const buf = Buffer.from(b.contentBase64, "base64");
        if (buf.length === 0 || buf.length > exports.MAX_DOC_BYTES)
            throw new errors_js_1.HttpError(413, "FILE_TOO_LARGE", `Documents must be 1 byte to ${exports.MAX_DOC_BYTES} bytes`);
        if (b.mime === "application/pdf" && buf.subarray(0, 4).toString() !== "%PDF")
            throw new errors_js_1.HttpError(400, "VALIDATION_ERROR", "File content does not match declared type");
        if (b.mime === "image/png" && buf.subarray(1, 4).toString() !== "PNG")
            throw new errors_js_1.HttpError(400, "VALIDATION_ERROR", "File content does not match declared type");
        const d = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `insert into documents (employee_id, name, mime, size, content, visibility, uploaded_by) values (${owner}, ${b.name}, ${b.mime}, ${buf.length}, ${buf}, ${b.visibility}::doc_visibility, ${a.userId}) returning id, employee_id, name, mime, size, visibility, created_at`);
        await (0, audit_js_1.audit)(db, req, { action: "document.upload", resource: "document", resourceId: d.id, metadata: { employeeId: owner, size: buf.length } });
        res.status(201).json({ data: d });
    });
    r.get("/documents", async (req, res) => {
        const a = (0, access_js_1.me)(req);
        const f = zod_1.z.object({ employeeId: zod_1.z.string().uuid().optional() }).parse(req.query);
        const p = pagination_js_1.pageQuery.parse(req.query);
        const target = f.employeeId ?? a.employeeId;
        if (!target)
            throw new errors_js_1.HttpError(403, "NO_EMPLOYEE_PROFILE", "Account has no employee profile");
        if (target !== a.employeeId) {
            if (!(0, access_js_1.isHr)(a.role))
                throw new errors_js_1.HttpError(404, "NOT_FOUND", "Employee not found");
        }
        else
            await (0, access_js_1.assertCanAccessEmployee)(db, req, target);
        const vis = (0, access_js_1.isHr)(a.role) ? (0, sql_js_1.sql) `true` : (0, sql_js_1.sql) `visibility = 'employee'`;
        const [{ total }] = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select count(*)::int as total from documents where employee_id = ${target} and ${vis}`);
        const data = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select id, employee_id, name, mime, size, visibility, created_at from documents where employee_id = ${target} and ${vis} order by created_at desc limit ${p.pageSize} offset ${(0, pagination_js_1.offset)(p)}`);
        res.json((0, pagination_js_1.paged)(data, total, p));
    });
    r.get("/documents/:id/download", async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const a = (0, access_js_1.me)(req);
        const d = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `select employee_id, visibility, name, mime, content from documents where id = ${id}`);
        if (!d || !canReadDocument(a, d)) {
            if (d)
                await (0, audit_js_1.audit)(db, req, { action: "document.read.denied", resource: "document", resourceId: id });
            throw new errors_js_1.HttpError(404, "NOT_FOUND", "Document not found");
        }
        await (0, audit_js_1.audit)(db, req, { action: "document.download", resource: "document", resourceId: id });
        res.setHeader("content-type", d.mime);
        res.setHeader("content-disposition", `attachment; filename="${d.name.replace(/"/g, "")}"`);
        res.setHeader("x-content-type-options", "nosniff");
        res.setHeader("cache-control", "private, no-store");
        res.send(d.content);
    });
    r.delete("/documents/:id", async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const a = (0, access_js_1.me)(req);
        if (!(0, access_js_1.isHr)(a.role))
            throw new errors_js_1.HttpError(403, "FORBIDDEN", "Only HR can delete documents");
        const d = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `delete from documents where id = ${id} returning id`);
        if (!d)
            throw new errors_js_1.HttpError(404, "NOT_FOUND", "Document not found");
        await (0, audit_js_1.audit)(db, req, { action: "document.delete", resource: "document", resourceId: id });
        res.status(204).end();
    });
    return r;
}
