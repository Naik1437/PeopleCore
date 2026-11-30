// Vercel serverless entry for the Express API (request/response only; the BullMQ worker is NOT hosted on Vercel).
import { Redis } from "ioredis";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { createApp } from "./app.js";
import { makeQueue } from "./queue.js";

const cfg = loadConfig();
const { pool, db } = createDb(cfg.DATABASE_URL);
const tls = cfg.REDIS_URL.startsWith("rediss://") ? {} : undefined;
const redis = new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: 1, lazyConnect: true, tls });
const queueRedis = new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: true, tls });
for (const r of [redis, queueRedis]) r.on("error", () => { /* readiness reports Redis state; never crash the function on a socket error */ });
const queue = makeQueue(queueRedis);
export default createApp({ cfg, db, pool, redis, queue });
