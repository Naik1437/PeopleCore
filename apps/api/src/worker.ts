import "./env.js";
import { Worker, Queue } from "bullmq";
import { Redis } from "ioredis";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { jobFailures } from "./db/schema.js";
import { logger } from "./logger.js";

export const QUEUE_NAME = "peoplecore-jobs";
export const defaultJobOptions = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 2000 },
  removeOnComplete: 1000,
  removeOnFail: false,
};

// Handlers must be idempotent: jobs may be retried or redelivered after restarts.
const handlers: Record<string, (data: unknown) => Promise<void>> = {
  noop: async () => {},
  // payroll-run, email, export handlers are registered in later phases.
};

const cfg = loadConfig();
const { pool, db } = createDb(cfg.DATABASE_URL);
const connection = new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: null });

const worker = new Worker(
  QUEUE_NAME,
  async (job) => {
    const h = handlers[job.name];
    if (!h) throw new Error(`No handler for job ${job.name}`);
    await h(job.data);
  },
  { connection, concurrency: 2, drainDelay: 30 },
);

// Failed (retries exhausted) jobs are persisted for controlled recovery.
worker.on("failed", async (job, err) => {
  if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
  await db.insert(jobFailures).values({ queue: QUEUE_NAME, jobId: String(job.id), attempts: job.attemptsMade, error: err.message.slice(0, 1000), payload: { name: job.name } });
  logger.error({ jobId: job.id, name: job.name }, "job permanently failed");
});
worker.on("ready", () => logger.info("worker ready"));

export const jobQueue = new Queue(QUEUE_NAME, { connection: new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: null }), defaultJobOptions });

async function shutdown() {
  await worker.close();
  await Promise.allSettled([pool.end(), connection.quit(), jobQueue.close()]);
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
