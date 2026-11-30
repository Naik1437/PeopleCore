"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.calculateBatch = calculateBatch;
const errors_js_1 = require("../errors.js");
const logger_js_1 = require("../logger.js");
/**
 * Calls the Python engine. The calculation is a pure function, so retrying on network/5xx is safe
 * (never retried on 4xx validation errors). Hard timeout per attempt.
 */
async function calculateBatch(baseUrl, token, items, opts = { timeoutMs: 10_000, retries: 2 }) {
    let lastErr;
    for (let attempt = 0; attempt <= opts.retries; attempt++) {
        try {
            const res = await fetch(`${baseUrl}/v1/calculate-batch`, {
                method: "POST",
                headers: { "content-type": "application/json", "x-service-token": token },
                body: JSON.stringify({ items }),
                signal: AbortSignal.timeout(opts.timeoutMs),
            });
            if (res.status >= 400 && res.status < 500) {
                const body = (await res.json().catch(() => ({})));
                logger_js_1.logger.warn({ status: res.status }, "payroll engine rejected input");
                throw new errors_js_1.HttpError(422, "PAYROLL_INPUT_INVALID", "Payroll engine rejected the input", typeof body.detail === "string" ? body.detail : undefined);
            }
            if (!res.ok)
                throw new Error(`engine status ${res.status}`);
            return (await res.json()).results;
        }
        catch (e) {
            if (e instanceof errors_js_1.HttpError)
                throw e;
            lastErr = e;
            logger_js_1.logger.warn({ attempt, err: e.message }, "payroll engine call failed");
            await new Promise((r) => setTimeout(r, 200 * 2 ** attempt));
        }
    }
    throw new errors_js_1.HttpError(502, "PAYROLL_ENGINE_UNAVAILABLE", "Payroll engine unavailable; run marked failed and can be retried", { cause: lastErr?.name });
}
