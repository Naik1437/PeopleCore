import "./env.js";
import { Redis } from "ioredis";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { createApp } from "./app.js";
import { logger } from "./logger.js";
import { makeQueue } from "./queue.js";

const cfg = loadConfig();
const { pool, db } = createDb(cfg.DATABASE_URL);
const redis = new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: 1, lazyConnect: false });
redis.on("error", (e) => logger.warn({ err: e.message }, "redis error"));

const queueConn = new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: null });
queueConn.on("error", (e) => logger.warn({ err: e.message }, "queue redis error"));
const queue = makeQueue(queueConn);
const server = createApp({ cfg, db, pool, redis, queue }).listen(cfg.PORT, () => logger.info({ port: cfg.PORT }, "api listening"));

// Graceful shutdown: stop accepting, drain, close dependencies.
let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  logger.info({ signal }, "shutting down");
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  server.close(async () => {
    await Promise.allSettled([pool.end(), redis.quit(), queue.close()]);
    process.exit(0);
  });
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
