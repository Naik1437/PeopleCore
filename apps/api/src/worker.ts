import "./env.js";
import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { logger } from "./logger.js";
import { QUEUE_NAME, makeQueue } from "./queue.js";
import { autoCloseStaleAttendance, deliverOutbox, exportPayroll, pendingOutbox, recordJobFailure, runsMissingExport } from "./jobs/handlers.js";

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
  { connection, concurrency: 2, drainDelay: 30 },
);

// Retries exhausted → persist for authorized recovery (POST /admin/job-failures/:id/retry).
worker.on("failed", async (job, err) => {
  if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
  const created = await recordJobFailure(db, { queue: QUEUE_NAME, jobId: String(job.id), name: job.name, attempts: job.attemptsMade, error: err.message, data: job.data });
  logger.error({ jobId: job.id, name: job.name, recorded: created }, "job permanently failed");
});
worker.on("ready", () => logger.info("worker ready"));

// Scheduled processing (idempotent upserts survive restarts).
await queue.upsertJobScheduler("outbox-sweep", { every: 60_000 }, { name: "outbox.sweep", data: { minAgeSeconds: 30 } });
await queue.upsertJobScheduler("attendance-autoclose", { every: 60 * 60_000 }, { name: "attendance.autoclose", data: {} });

async function shutdown() {
  await worker.close();
  await Promise.allSettled([pool.end(), connection.quit(), queue.close()]);
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
