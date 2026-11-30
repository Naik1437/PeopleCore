"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.healthRouter = healthRouter;
const express_1 = require("express");
const withTimeout = (p, ms = 2000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
function healthRouter(pool, redis) {
    const r = (0, express_1.Router)();
    // Liveness: process is up.
    r.get("/health", (_req, res) => res.json({ status: "ok", service: "peoplecore-api", uptime: Math.round(process.uptime()) }));
    // Readiness: dependencies reachable.
    r.get("/ready", async (_req, res) => {
        const checks = {};
        try {
            await withTimeout(pool.query("select 1"));
            checks.postgres = "ok";
        }
        catch {
            checks.postgres = "fail";
        }
        if (redis) {
            try {
                await withTimeout(redis.ping());
                checks.redis = "ok";
            }
            catch {
                checks.redis = "fail";
            }
        }
        const ready = Object.values(checks).every((v) => v === "ok");
        res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "not_ready", checks });
    });
    return r;
}
