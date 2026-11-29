# Workforce analytics (Assessment 06)

`services/analytics` (FastAPI). **Read-only** against PostgreSQL (`default_transaction_read_only=on` on every connection, parameterised SQL). The browser never calls it: `GET /api/v1/analytics/{report}` on the Express API authorises (HR officer / administrator only) and forwards with the internal service token. The Analytics page in the web app renders the results.

| Report | Query params | Definition returned with the payload |
|---|---|---|
| `headcount` | `as_of` | employees hired on/before and not terminated on/before the date, by department and status |
| `attendance-trends` | `from`, `to` (≤ 366 days) | `present / expected × 100` per working day (weekdays minus holidays); avg worked minutes; overtime |
| `leave-utilization` | `year` | `used_days / entitled_days × 100` per leave type (non-terminated employees) |
| `hiring-trends` | `months` 1–36 | hires per month |
| `attrition` | `months` 1–36 | `terminations / ((headcount_start + headcount_end)/2) × 100` per month and for the period |
| `summary` | – | headcount, 30-day attendance, leave utilization, 12-month attrition, hires |

Percentages are `Decimal`, HALF_UP to 2 places; division by zero ⇒ `0.00`. Invalid input ⇒ 422 (mapped to 400 by the API).

Sample (`GET /v1/attrition`, fake repository in `tests/test_analytics.py`): months with (terminations, start, end) = (1,20,21), (2,21,22) ⇒ rates `4.88%` (1/20.5) and period `14.29%` (3/21).

Evidence: 20 pytest tests (formulae, validation, token enforcement, benchmark: 20,000 rows in <0.1 s), live Playwright test `HR sees database-backed analytics`, screenshot `evidence/screenshots/hr-analytics.png`.
Synthetic data note: the seed gives attendance history to ~26 of the ~37 current employees, so the demo's attendance rate (~66%) reflects that seed choice, not a calculation fault.
