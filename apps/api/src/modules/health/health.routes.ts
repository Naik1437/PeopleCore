import { Router } from "express";
import type { Pool } from "pg";
import type { Redis } from "ioredis";

const withTimeout = <T>(p: Promise<T>, ms = 2000) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

export function healthRouter(pool: Pool, redis: Redis | null) {
  const r = Router();
  // Liveness: process is up.
  r.get("/health", (_req, res) => res.json({ status: "ok", service: "peoplecore-api", revision: process.env.APP_REVISION ?? "unknown", uptime: Math.round(process.uptime()) }));
  // Readiness: dependencies reachable.
  r.get("/ready", async (_req, res) => {
    const checks: Record<string, "ok" | "fail"> = {};
    try { await withTimeout(pool.query("select 1")); checks.postgres = "ok"; } catch { checks.postgres = "fail"; }
    if (redis) {
      try { await withTimeout(redis.ping()); checks.redis = "ok"; } catch { checks.redis = "fail"; }
    }
    const ready = Object.values(checks).every((v) => v === "ok");
    res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "not_ready", checks });
  });
  // Worker + queue health for the production monitor. Public but contains counts/ages only (no data).
  r.get("/health/worker", async (_req, res) => {
    const prefix = process.env.BULLMQ_PREFIX ?? "bull";
    const base = `${prefix}:peoplecore-jobs`;
    try {
      const hb = redis ? await withTimeout(redis.get(`${prefix}:peoplecore:worker:heartbeat`)) : null;
      const [wait, delayed, failed] = redis ? await withTimeout(Promise.all([redis.llen(`${base}:wait`), redis.zcard(`${base}:delayed`), redis.zcard(`${base}:failed`)])) : [0, 0, 0];
      const ob = await withTimeout(pool.query("select coalesce(extract(epoch from now() - min(created_at)), 0)::int as age from outbox where status = 'pending'"));
      const jf = await withTimeout(pool.query("select count(*)::int as n from job_failures where resolved_at is null"));
      const heartbeatAgeSeconds = hb ? Math.round((Date.now() - Number(hb)) / 1000) : null;
      const outboxOldestPendingSeconds = ob.rows[0].age as number;
      const healthy = heartbeatAgeSeconds !== null && heartbeatAgeSeconds < 1200 && outboxOldestPendingSeconds < 1800;
      res.status(healthy ? 200 : 503).json({ status: healthy ? "ok" : "degraded", heartbeatAgeSeconds, queue: { waiting: wait, delayed, failed }, outboxOldestPendingSeconds, openJobFailures: jf.rows[0].n });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });
  return r;
}
