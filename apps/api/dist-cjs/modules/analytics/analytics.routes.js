"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.REPORTS = void 0;
exports.analyticsRouter = analyticsRouter;
const express_1 = require("express");
const zod_1 = require("zod");
const errors_js_1 = require("../../errors.js");
const auth_js_1 = require("../../middleware/auth.js");
exports.REPORTS = ["summary", "headcount", "attendance-trends", "leave-utilization", "hiring-trends", "attrition"];
/** Authorization lives here (HR/admin only); the analytics service trusts only this API via a shared service token. */
function analyticsRouter(cfg) {
    const r = (0, express_1.Router)();
    r.get("/analytics/:report", (0, auth_js_1.requireRole)("hr_officer", "administrator"), async (req, res) => {
        const report = zod_1.z.enum(exports.REPORTS).parse(req.params.report);
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(req.query))
            if (typeof v === "string" && /^[\w-]{1,20}$/.test(v))
                qs.set(k, v);
        try {
            const up = await fetch(`${cfg.ANALYTICS_SERVICE_URL}/v1/${report}?${qs}`, { headers: { "x-service-token": cfg.INTERNAL_SERVICE_TOKEN, "x-request-id": String(req.id) }, signal: AbortSignal.timeout(8000) });
            const body = await up.json().catch(() => ({}));
            if (up.status >= 400 && up.status < 500)
                throw new errors_js_1.HttpError(up.status === 422 ? 400 : 502, up.status === 422 ? "VALIDATION_ERROR" : "ANALYTICS_ERROR", "Invalid analytics query", body.detail);
            if (!up.ok)
                throw new Error("upstream " + up.status);
            res.json(body);
        }
        catch (e) {
            if (e instanceof errors_js_1.HttpError)
                throw e;
            throw new errors_js_1.HttpError(502, "ANALYTICS_UNAVAILABLE", "Analytics service unavailable");
        }
    });
    return r;
}
