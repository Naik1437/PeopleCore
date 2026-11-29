import { Router } from "express";
import { z } from "zod";
import type { Config } from "../../config.js";
import { HttpError } from "../../errors.js";
import { requireRole } from "../../middleware/auth.js";

export const REPORTS = ["summary", "headcount", "attendance-trends", "leave-utilization", "hiring-trends", "attrition"] as const;

/** Authorization lives here (HR/admin only); the analytics service trusts only this API via a shared service token. */
export function analyticsRouter(cfg: Config) {
  const r = Router();
  r.get("/analytics/:report", requireRole("hr_officer", "administrator"), async (req, res) => {
    const report = z.enum(REPORTS).parse(req.params.report);
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(req.query)) if (typeof v === "string" && /^[\w-]{1,20}$/.test(v)) qs.set(k, v);
    try {
      const up = await fetch(`${cfg.ANALYTICS_SERVICE_URL}/v1/${report}?${qs}`, { headers: { "x-service-token": cfg.INTERNAL_SERVICE_TOKEN, "x-request-id": String(req.id) }, signal: AbortSignal.timeout(8000) });
      const body = await up.json().catch(() => ({}));
      if (up.status >= 400 && up.status < 500) throw new HttpError(up.status === 422 ? 400 : 502, up.status === 422 ? "VALIDATION_ERROR" : "ANALYTICS_ERROR", "Invalid analytics query", (body as { detail?: unknown }).detail);
      if (!up.ok) throw new Error("upstream " + up.status);
      res.json(body);
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, "ANALYTICS_UNAVAILABLE", "Analytics service unavailable");
    }
  });
  return r;
}
