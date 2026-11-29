# Payroll engine (Assessment 05) and payroll runs (A02/A12/A15)

`services/payroll` (FastAPI + Pydantic v2, Python 3.11). A **stateless, pure** calculation service: the Express API reads authoritative inputs from PostgreSQL, calls the engine over HTTP (shared service token, 10 s timeout, retry only on network/5xx because the call is pure), and persists results in one transaction. No JavaScript floating-point arithmetic touches pay.

## Formulae (all `Decimal`, context precision 40)
```
daily_rate        = base / working_days
hourly_rate       = base / (working_days * hours_per_day)          # hours_per_day default 8
unpaid_deduction  = daily_rate * unpaid_leave_days
overtime_pay      = hourly_rate * (overtime_minutes / 60) * overtime_multiplier   # default 1.5
allowance/deduction = value (fixed)  |  base * value / 100 (percent_of_base)
gross = base + Σ allowances + overtime_pay − unpaid_deduction
net   = gross − Σ deductions          (net < 0 ⇒ 422 "deductions exceed gross pay")
```
Every monetary line is rounded **once** with the configured mode (`HALF_UP` default, `HALF_EVEN`, `DOWN`, `UP`) to `scale` places (default 2, 0–4); totals are sums of rounded lines, so a payslip always adds up exactly. Money inputs must be strings/integers — JSON floats are rejected. `calc_hash` = SHA-256 of the canonical input, stored with each payslip, so any payslip can be re-computed and compared (see Incident 1).

## Sample (verified by `test_sample_payslip_exact`)
Input: base `50000.00`, 20 working days, HRA 40% + Transport 1600 fixed (allowances), PF 12% (deduction), 150 overtime minutes, 2 unpaid days.
Output: overtime `1171.88` (312.5 × 2.5 h × 1.5 = 1171.875 → HALF_UP), unpaid `−5000.00`, **gross `67771.88`**, deductions `6000.00`, **net `61771.88`**.

## Inputs the API supplies (`payroll.service.ts`)
* base + components: `employee_salaries`, `salary_components`
* working days: weekdays in the month minus `holidays` (leap years handled by calendar arithmetic; tested for Feb 2028)
* overtime: Σ `attendance_records.overtime_minutes` for **closed** records in the month (open/forgotten check-ins never count)
* unpaid leave: approved leave of unpaid types, counted in working days within the month (SQL `generate_series`)
* eligibility: status active/offboarding, hired on/before month end, has a salary

## Idempotent, concurrency-safe runs (capstone challenge)
| Layer | Control |
|---|---|
| Claim | `payroll_runs UNIQUE(period_id)`; `INSERT … ON CONFLICT DO NOTHING` — only one request can start a period |
| Losers | completed → `200 replayed:true`; processing → `409 RUN_IN_PROGRESS`; failed → atomically re-claimed (`UPDATE … WHERE status='failed'`) |
| Entries | `payslips UNIQUE(run_id, employee_id)` **and** `UNIQUE(period_id, employee_id)`; `payments UNIQUE(payslip_id)` |
| Atomicity | all payslips + payments + totals in one transaction under `SELECT … FOR UPDATE` on the run; any failure ⇒ nothing persisted, run marked `failed`, safe message |
| Retries | optional `Idempotency-Key` header (unique; reuse for another period ⇒ 409); engine calls retried only because they are pure |
| Correction | administrator `POST /payroll/runs/{id}/void` (reason required, refused after a bank file exists) then re-run |
| Payments | **MOCK only**: `payments` rows + a labelled CSV "bank file"; nothing is transmitted anywhere |

Evidence: `apps/api/test/payroll.int.test.ts` (exact totals 371,600.00 / 6,000.00 / 365,600.00; 6 concurrent requests ⇒ 1 run), `incidents.int.test.ts`, `services/payroll/tests/test_engine.py` (22 tests), `evidence/benchmarks/payroll-benchmark.json` (10,000 payslips in ≈0.4 s, net identity holds, deterministic re-run).
