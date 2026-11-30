import "./env.js";
import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { logger } from "./logger.js";
import { sql } from "./lib/sql.js";
import { QUEUE_NAME, makeQueue } from "./queue.js";
import { writeFileSync } from "node:fs";
import { markFailureResolved, markRetryEnqueued, pendingRetryIntents, reconcileResolvedFailures, autoCloseStaleAttendance, deliverOutbox, exportPayroll, pendingOutbox, recordJobFailure, runsMissingExport } from "./jobs/handlers.js";

const cfg = loadConfig();
const { pool, db } = createDb(cfg.DATABASE_URL);
const connection = new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: null });
const queue = makeQueue(new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: null }));

// All handlers are idempotent: BullMQ is at-least-once, and jobs are retried / redelivered after restarts.
const worker = new Worker(
  QUEUE_NAME,
  async (job) => {
    switch (job.name) {
      case "outbox.deliver":
        return deliverOutbox(db, String(job.data.id));
      case "outbox.sweep": {
        const rows = await pendingOutbox(db, Number(job.data.minAgeSeconds ?? 0));
        for (const i of await pendingRetryIntents(db)) { // durable retry intents whose enqueue was lost
          await queue.add(i.payload?.name ?? "outbox.sweep", { ...(i.payload?.data ?? {}), __failureId: i.id }, { attempts: 3, backoff: { type: "exponential", delay: 2000 } });
          await markRetryEnqueued(db, i.id);
        }
        await reconcileResolvedFailures(db).catch((e) => logger.error({ err: e.message }, "reconcile failed"));
        const missing = await runsMissingExport(db);
        for (const id of missing) await queue.add("payroll.export", { runId: id }, { jobId: `payroll-export-${id}-r` });
        for (const r of rows) await queue.add("outbox.deliver", { id: r.id }, { jobId: `deliver-${r.id}-${r.attempts}` });
        return { enqueued: rows.length, exportsReconciled: missing.length };
      }
      case "payroll.export":
        return exportPayroll(db, String(job.data.runId));
      case "attendance.autoclose":
        return { closed: await autoCloseStaleAttendance(db) };
      default:
        throw new Error(`No handler for job ${job.name}`);
    }
  },
  { connection, concurrency: 2, drainDelay: 30, prefix: process.env.BULLMQ_PREFIX ?? "bull", stalledInterval: Number(process.env.BULLMQ_STALLED_MS ?? 30_000) },
);

// Retries exhausted → persist for authorized recovery (POST /admin/job-failures/:id/retry).
// A replayed job succeeded -> only now is the original failure resolved.
worker.on("completed", async (job) => {
  const fid = job.data?.__failureId;
  if (typeof fid === "string") await markFailureResolved(db, fid).catch((e) => logger.error({ err: e.message }, "could not resolve failure"));
});
worker.on("failed", async (job, err) => {
  if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
  const fid = job.data?.__failureId;
  if (typeof fid === "string") { // replay failed again: keep the ORIGINAL failure open and retryable
    await db.execute(sql`update job_failures set retry_requested_at = null, retry_enqueued_at = null, error = ${err.message.slice(0, 1000)} where id = ${fid} and resolved_at is null`);
    return;
  }
  const created = await recordJobFailure(db, { queue: QUEUE_NAME, jobId: String(job.id), name: job.name, attempts: job.attemptsMade, error: err.message, data: job.data });
  logger.error({ jobId: job.id, name: job.name, recorded: created }, "job permanently failed");
});
worker.on("ready", () => logger.info("worker ready"));
// Liveness heartbeat for the container healthcheck (file mtime must be < 60 s old).
const beat = () => { try { writeFileSync("/tmp/worker.hb", String(Date.now())); } catch { /* non-container dev */ } };
setInterval(async () => { if (worker.isRunning() && (await connection.ping().catch(() => "")) === "PONG") beat(); }, 15_000).unref();
beat();
// Cross-instance heartbeat for monitoring (read by /health/worker). 5-minute cadence keeps Redis command use tiny.
const HB_KEY = `${process.env.BULLMQ_PREFIX ?? "bull"}:peoplecore:worker:heartbeat`;
const redisBeat = () => connection.set(HB_KEY, String(Date.now()), "EX", 3600).catch(() => undefined);
void redisBeat();
setInterval(() => void redisBeat(), 300_000).unref();

// Scheduled processing (idempotent upserts survive restarts).
await queue.upsertJobScheduler("outbox-sweep", { every: Number(process.env.SWEEP_EVERY_MS ?? 60_000) }, { name: "outbox.sweep", data: { minAgeSeconds: 30 } });
await queue.upsertJobScheduler("attendance-autoclose", { every: 60 * 60_000 }, { name: "attendance.autoclose", data: {} });

async function shutdown() {
  await worker.close();
  await Promise.allSettled([pool.end(), connection.quit(), queue.close()]);
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
