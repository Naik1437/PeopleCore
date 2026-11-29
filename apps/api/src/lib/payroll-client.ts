import { HttpError } from "../errors.js";
import { logger } from "../logger.js";

export interface EngineItem {
  employee_id: string;
  period: { year: number; month: number; working_days: number };
  base_monthly: string;
  components: { name: string; kind: "allowance" | "deduction"; calc: "fixed" | "percent_of_base"; value: string }[];
  overtime_minutes: number;
  unpaid_leave_days: string;
  config?: { rounding?: string; scale?: number; overtime_multiplier?: string; hours_per_day?: string };
}
export interface EngineResult {
  employee_id: string;
  gross: string;
  total_deductions: string;
  net: string;
  lines: { name: string; kind: string; amount: string }[];
  calc_hash: string;
}

/**
 * Calls the Python engine. The calculation is a pure function, so retrying on network/5xx is safe
 * (never retried on 4xx validation errors). Hard timeout per attempt.
 */
export async function calculateBatch(baseUrl: string, token: string, items: EngineItem[], opts = { timeoutMs: 10_000, retries: 2 }): Promise<EngineResult[]> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= opts.retries; attempt++) {
    try {
      const res = await fetch(`${baseUrl}/v1/calculate-batch`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-service-token": token },
        body: JSON.stringify({ items }),
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
      if (res.status >= 400 && res.status < 500) {
        const body = (await res.json().catch(() => ({}))) as { detail?: unknown };
        logger.warn({ status: res.status }, "payroll engine rejected input");
        throw new HttpError(422, "PAYROLL_INPUT_INVALID", "Payroll engine rejected the input", typeof body.detail === "string" ? body.detail : undefined);
      }
      if (!res.ok) throw new Error(`engine status ${res.status}`);
      return ((await res.json()) as { results: EngineResult[] }).results;
    } catch (e) {
      if (e instanceof HttpError) throw e;
      lastErr = e;
      logger.warn({ attempt, err: (e as Error).message }, "payroll engine call failed");
      await new Promise((r) => setTimeout(r, 200 * 2 ** attempt));
    }
  }
  throw new HttpError(502, "PAYROLL_ENGINE_UNAVAILABLE", "Payroll engine unavailable; run marked failed and can be retried", { cause: (lastErr as Error)?.name });
}
