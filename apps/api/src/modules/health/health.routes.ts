import { Router } from "express";
import type { Pool } from "pg";
import type { Redis } from "ioredis";

const withTimeout = <T>(p: Promise<T>, ms = 2000) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

export function healthRouter(pool: Pool, redis: Redis | null) {
  const r = Router();
  // Liveness: process is up.
  r.get("/health", (_req, res) => res.json({ status: "ok", service: "peoplecore-api", uptime: Math.round(process.uptime()) }));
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
  return r;
}
