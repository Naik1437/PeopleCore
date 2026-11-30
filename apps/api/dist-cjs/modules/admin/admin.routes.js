"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.verifySignature = verifySignature;
exports.adminRouter = adminRouter;
exports.webhookRouter = webhookRouter;
const node_crypto_1 = require("node:crypto");
const express_1 = require("express");
const zod_1 = require("zod");
const errors_js_1 = require("../../errors.js");
const auth_js_1 = require("../../middleware/auth.js");
const access_js_1 = require("../../lib/access.js");
const audit_js_1 = require("../../lib/audit.js");
const outbox_js_1 = require("../../lib/outbox.js");
const pagination_js_1 = require("../../lib/pagination.js");
const sql_js_1 = require("../../lib/sql.js");
const handlers_js_1 = require("../../jobs/handlers.js");
function verifySignature(secret, rawBody, signature) {
    if (!signature?.startsWith("sha256="))
        return false;
    const expected = (0, node_crypto_1.createHmac)("sha256", secret).update(rawBody).digest("hex");
    const given = signature.slice(7);
    return given.length === expected.length && (0, node_crypto_1.timingSafeEqual)(Buffer.from(given), Buffer.from(expected));
}
function adminRouter(db, cfg, queue) {
    const r = (0, express_1.Router)();
    r.get("/audit-logs", (0, auth_js_1.requireRole)("administrator"), async (req, res) => {
        const p = pagination_js_1.pageQuery.parse(req.query);
        const f = zod_1.z.object({ action: zod_1.z.string().max(80).optional(), resource: zod_1.z.string().max(80).optional() }).parse(req.query);
        const where = (0, sql_js_1.sql) `(${f.action ?? null}::text is null or action = ${f.action ?? null}) and (${f.resource ?? null}::text is null or resource = ${f.resource ?? null})`;
        const [{ total }] = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select count(*)::int as total from audit_logs where ${where}`);
        const data = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select a.id, a.action, a.resource, a.resource_id, a.request_id, a.metadata, a.created_at, u.email as actor from audit_logs a left join users u on u.id = a.actor_user_id where ${where} order by a.created_at desc limit ${p.pageSize} offset ${(0, pagination_js_1.offset)(p)}`);
        res.json((0, pagination_js_1.paged)(data, total, p));
    });
    // ---- failed jobs: list + authorized recovery ----
    r.get("/admin/job-failures", (0, auth_js_1.requireRole)("administrator"), async (req, res) => {
        const p = pagination_js_1.pageQuery.parse(req.query);
        const [{ total }] = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select count(*)::int as total from job_failures`);
        res.json((0, pagination_js_1.paged)(await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select id, queue, job_id, attempts, error, payload, resolved_at, created_at from job_failures order by created_at desc limit ${p.pageSize} offset ${(0, pagination_js_1.offset)(p)}`), total, p));
    });
    r.post("/admin/job-failures/:id/retry", (0, auth_js_1.requireRole)("administrator"), async (req, res) => {
        const id = (0, access_js_1.requireUuid)(req.params.id);
        const f = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `select id, payload, resolved_at from job_failures where id = ${id}`);
        if (!f)
            throw new errors_js_1.HttpError(404, "NOT_FOUND", "Failure not found");
        if (f.resolvedAt)
            throw new errors_js_1.HttpError(409, "ALREADY_RESOLVED", "Failure already resolved");
        const name = f.payload?.name;
        if (!queue || !name || !["outbox.deliver", "payroll.export", "outbox.sweep"].includes(name))
            throw new errors_js_1.HttpError(422, "NOT_RECOVERABLE", "This failure cannot be replayed automatically");
        // Durable retry INTENT first (atomic claim). The failure is NOT resolved here: the worker marks it resolved only after the replayed job
        // succeeds, and the scheduled sweep re-enqueues any intent whose enqueue was lost (Redis outage / crash).
        const claimed = await (0, sql_js_1.q1)(db, (0, sql_js_1.sql) `update job_failures set retry_requested_at = now(), retry_enqueued_at = null where id = ${id} and resolved_at is null and retry_requested_at is null returning id`);
        if (!claimed)
            throw new errors_js_1.HttpError(409, "RETRY_ALREADY_REQUESTED", "A retry is already requested or the failure is resolved");
        await (0, audit_js_1.audit)(db, req, { action: "job.retry.requested", resource: "job_failure", resourceId: id, metadata: { name } });
        try {
            await queue.add(name, { ...(f.payload?.data ?? {}), __failureId: id }, { attempts: 3, backoff: { type: "exponential", delay: 2000 } });
            await db.execute((0, sql_js_1.sql) `update job_failures set retry_enqueued_at = now() where id = ${id}`);
        }
        catch {
            throw new errors_js_1.HttpError(503, "QUEUE_UNAVAILABLE", "Retry recorded; it will be queued automatically when the queue is available");
        }
        res.status(202).json({ data: { id, requeued: name, state: "retry_enqueued" } });
    });
    r.get("/admin/outbox", (0, auth_js_1.requireRole)("administrator"), async (req, res) => {
        const p = pagination_js_1.pageQuery.parse(req.query);
        const [{ total }] = await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select count(*)::int as total from outbox`);
        res.json((0, pagination_js_1.paged)(await (0, sql_js_1.q)(db, (0, sql_js_1.sql) `select id, kind, recipient, subject, status, attempts, delivery_status, last_error, created_at, sent_at from outbox order by created_at desc limit ${p.pageSize} offset ${(0, pagination_js_1.offset)(p)}`), total, p));
    });
    r.post("/admin/outbox/sweep", (0, auth_js_1.requireRole)("administrator"), async (_req, res) => {
        await (0, outbox_js_1.enqueue)(queue, "outbox.sweep", {});
        res.status(202).json({ data: { queued: !!queue } });
    });
    void access_js_1.me;
    return r;
}
function webhookRouter(db, cfg) {
    const r = (0, express_1.Router)();
    // ---- delivery webhook (MOCK provider callback): HMAC-verified, idempotent by event id ----
    r.post("/integrations/webhooks/delivery", async (req, res) => {
        const body = req.rawBody ?? "";
        if (!verifySignature(cfg.WEBHOOK_SECRET, body, req.header("x-signature") ?? undefined))
            throw new errors_js_1.HttpError(401, "INVALID_SIGNATURE", "Invalid webhook signature");
        let evt;
        try {
            evt = zod_1.z.object({ eventId: zod_1.z.string().min(8).max(100), outboxId: zod_1.z.string().uuid(), status: zod_1.z.enum(["delivered", "bounced"]) }).parse(JSON.parse(body));
        }
        catch {
            throw new errors_js_1.HttpError(400, "VALIDATION_ERROR", "Invalid webhook payload");
        }
        res.status(200).json({ data: await (0, handlers_js_1.applyDeliveryEvent)(db, evt) });
    });
    return r;
}
