import { createHmac, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import type { Queue } from "bullmq";
import { z } from "zod";
import type { Config } from "../../config.js";
import type { Db } from "../../db/client.js";
import { HttpError } from "../../errors.js";
import { requireRole } from "../../middleware/auth.js";
import { me, requireUuid } from "../../lib/access.js";
import { audit } from "../../lib/audit.js";
import { enqueue } from "../../lib/outbox.js";
import { offset, pageQuery, paged } from "../../lib/pagination.js";
import { q, q1, sql } from "../../lib/sql.js";
import { applyDeliveryEvent } from "../../jobs/handlers.js";

export function verifySignature(secret: string, rawBody: string, signature: string | undefined): boolean {
  if (!signature?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const given = signature.slice(7);
  return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

export function adminRouter(db: Db, cfg: Config, queue: Queue | null) {
  const r = Router();

  r.get("/audit-logs", requireRole("administrator"), async (req, res) => {
    const p = pageQuery.parse(req.query);
    const f = z.object({ action: z.string().max(80).optional(), resource: z.string().max(80).optional() }).parse(req.query);
    const where = sql`(${f.action ?? null}::text is null or action = ${f.action ?? null}) and (${f.resource ?? null}::text is null or resource = ${f.resource ?? null})`;
    const [{ total }] = await q<{ total: number }>(db, sql`select count(*)::int as total from audit_logs where ${where}`);
    const data = await q(db, sql`select a.id, a.action, a.resource, a.resource_id, a.request_id, a.metadata, a.created_at, u.email as actor from audit_logs a left join users u on u.id = a.actor_user_id where ${where} order by a.created_at desc limit ${p.pageSize} offset ${offset(p)}`);
    res.json(paged(data, total, p));
  });

  // ---- failed jobs: list + authorized recovery ----
  r.get("/admin/job-failures", requireRole("administrator"), async (req, res) => {
    const p = pageQuery.parse(req.query);
    const [{ total }] = await q<{ total: number }>(db, sql`select count(*)::int as total from job_failures`);
    res.json(paged(await q(db, sql`select id, queue, job_id, attempts, error, payload, resolved_at, created_at from job_failures order by created_at desc limit ${p.pageSize} offset ${offset(p)}`), total, p));
  });
  r.post("/admin/job-failures/:id/retry", requireRole("administrator"), async (req, res) => {
    const id = requireUuid(req.params.id);
    const f = await q1<{ id: string; payload: { name?: string; data?: Record<string, unknown> } | null; resolvedAt: Date | null }>(db, sql`select id, payload, resolved_at from job_failures where id = ${id}`);
    if (!f) throw new HttpError(404, "NOT_FOUND", "Failure not found");
    if (f.resolvedAt) throw new HttpError(409, "ALREADY_RESOLVED", "Failure already resolved");
    const name = f.payload?.name;
    if (!queue || !name || !["outbox.deliver", "payroll.export", "outbox.sweep"].includes(name)) throw new HttpError(422, "NOT_RECOVERABLE", "This failure cannot be replayed automatically");
    // Durable retry INTENT first (atomic claim). The failure is NOT resolved here: the worker marks it resolved only after the replayed job
    // succeeds, and the scheduled sweep re-enqueues any intent whose enqueue was lost (Redis outage / crash).
    const claimed = await q1(db, sql`update job_failures set retry_requested_at = now(), retry_enqueued_at = null where id = ${id} and resolved_at is null and retry_requested_at is null returning id`);
    if (!claimed) throw new HttpError(409, "RETRY_ALREADY_REQUESTED", "A retry is already requested or the failure is resolved");
    await audit(db, req, { action: "job.retry.requested", resource: "job_failure", resourceId: id, metadata: { name } });
    try {
      await queue.add(name, { ...(f.payload?.data ?? {}), __failureId: id }, { attempts: 3, backoff: { type: "exponential", delay: 2000 } });
      await db.execute(sql`update job_failures set retry_enqueued_at = now() where id = ${id}`);
    } catch {
      throw new HttpError(503, "QUEUE_UNAVAILABLE", "Retry recorded; it will be queued automatically when the queue is available");
    }
    res.status(202).json({ data: { id, requeued: name, state: "retry_enqueued" } });
  });

  r.get("/admin/outbox", requireRole("administrator"), async (req, res) => {
    const p = pageQuery.parse(req.query);
    const [{ total }] = await q<{ total: number }>(db, sql`select count(*)::int as total from outbox`);
    res.json(paged(await q(db, sql`select id, kind, recipient, subject, status, attempts, delivery_status, last_error, created_at, sent_at from outbox order by created_at desc limit ${p.pageSize} offset ${offset(p)}`), total, p));
  });
  r.post("/admin/outbox/sweep", requireRole("administrator"), async (_req, res) => {
    await enqueue(queue, "outbox.sweep", {});
    res.status(202).json({ data: { queued: !!queue } });
  });

  void me;
  return r;
}

export function webhookRouter(db: Db, cfg: Config) {
  const r = Router();
  // ---- delivery webhook (MOCK provider callback): HMAC-verified, idempotent by event id ----
  r.post("/integrations/webhooks/delivery", async (req, res) => {
    const body = req.rawBody ?? "";
    if (!verifySignature(cfg.WEBHOOK_SECRET, body, req.header("x-signature") ?? undefined)) throw new HttpError(401, "INVALID_SIGNATURE", "Invalid webhook signature");
    let evt: { eventId: string; outboxId: string; status: string };
    try { evt = z.object({ eventId: z.string().min(8).max(100), outboxId: z.string().uuid(), status: z.enum(["delivered", "bounced"]) }).parse(JSON.parse(body)); } catch { throw new HttpError(400, "VALIDATION_ERROR", "Invalid webhook payload"); }
    res.status(200).json({ data: await applyDeliveryEvent(db, evt) });
  });

  return r;
}

