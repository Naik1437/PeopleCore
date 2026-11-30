// Vercel serverless entry for the Express API (request/response only; the BullMQ worker is NOT hosted on Vercel).
import { Redis } from "ioredis";
import { loadConfig } from "../src/config.js";
import { createDb } from "../src/db/client.js";
import { createApp } from "../src/app.js";
import { makeQueue } from "../src/queue.js";

const cfg = loadConfig();
const { pool, db } = createDb(cfg.DATABASE_URL);
const tls = cfg.REDIS_URL.startsWith("rediss://") ? {} : undefined;
const redis = new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: 1, lazyConnect: true, tls });
const queue = makeQueue(new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: true, tls }));
export default createApp({ cfg, db, pool, redis, queue });
