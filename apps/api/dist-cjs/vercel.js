"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// Vercel serverless entry for the Express API (request/response only; the BullMQ worker is NOT hosted on Vercel).
const ioredis_1 = require("ioredis");
const config_js_1 = require("./config.js");
const client_js_1 = require("./db/client.js");
const app_js_1 = require("./app.js");
const queue_js_1 = require("./queue.js");
const cfg = (0, config_js_1.loadConfig)();
const { pool, db } = (0, client_js_1.createDb)(cfg.DATABASE_URL);
const tls = cfg.REDIS_URL.startsWith("rediss://") ? {} : undefined;
const redis = new ioredis_1.Redis(cfg.REDIS_URL, { maxRetriesPerRequest: 1, lazyConnect: true, tls });
const queue = (0, queue_js_1.makeQueue)(new ioredis_1.Redis(cfg.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: true, tls }));
exports.default = (0, app_js_1.createApp)({ cfg, db, pool, redis, queue });
