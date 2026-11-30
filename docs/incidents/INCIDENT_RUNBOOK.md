# Incident runbook and reproducible drills (Assessment 15)

Each drill is an executable regression test in `apps/api/test/incidents.int.test.ts` (run `npm test -w apps/api -- incidents`, needs the local stack). Output is captured in `evidence/tests/api-vitest.log`. General first steps: take the `x-request-id` from the user's error → search structured logs (`docker compose logs api worker | grep <id>`) → look up `audit_logs` by `request_id`/`resource_id`.

## 1. Incorrect pay totals
* **Reproduce:** employee's *Provident fund* entered as `fixed 12` instead of `percent_of_base 12` → payslip net `49,988.00` instead of `44,000.00` (overpaid 5,988.00).
* **Detect:** every payslip stores its exact `inputs` and `calc_hash`; re-run the engine on the stored inputs and compare (`calculateBatch` in the drill) — identical ⇒ engine is right, inputs are wrong (the inputs show `calc: fixed, value: 12`). A tampered payslip row fails the same comparison. DB invariant `net = gross − total_deductions` checked for all rows.
* **Root cause:** misconfigured salary component (data-entry), not arithmetic.
* **Fix:** administrator `POST /payroll/runs/{id}/void` (reason ≥ 10 chars; refused after a bank file exists) → correct the component → re-run the same period (the failed/voided run is re-claimed, same run id) → net `44,000.00`.
* **Regression/prevention:** drill asserts both numbers; percent > 100 rejected at API and engine; payroll specialists cannot void (admin-only, audited).

## 2. Duplicate payroll
* **Reproduce:** concurrent runs, client retries with the same `Idempotency-Key`, and direct SQL attempts to insert a second run / payslip / payment for the same period.
* **Detect:** `select period_id, count(*) from payroll_runs group by 1 having count(*)>1` (must be empty); same for `payslips (period_id, employee_id)` and `payments (payslip_id)`.
* **Root cause class:** missing atomic claim + constraints. **Fix (in place):** unique constraints + `ON CONFLICT` claim + replay semantics (see PAYROLL_ENGINE.md).
* **Regression:** `payroll.int.test.ts` (6 parallel ⇒ 1 run) and drill 2 (DB rejects duplicates even when app logic is bypassed).

## 3. Attendance discrepancy (forgotten check-out)
* **Reproduce:** open record with bogus overtime, 20 h old.
* **Detect:** `select * from attendance_records where status in ('open','auto_closed')`; hourly job `attendance.autoclose` flags records open > 16 h as `auto_closed` (closed at the scheduled shift end, no overtime).
* **Fix:** employee files a correction → manager/HR approves → record becomes `corrected` with recomputed worked/late/overtime; payroll for the month is re-run (void + re-run if already processed). Auto-close closes at the real shift end with 0 overtime; a check-in made after the scheduled end stays **open** (needs a correction — no invented minutes).
* **Prevention/regression:** payroll ignores open records (checked in the drill: 120 overtime minutes ⇒ gross `21,375.00`).

## 4. Unauthorized salary access
* **Reproduce:** HR officer and a peer employee call `GET /employees/{id}/salary`; employee requests a colleague's payslip id.
* **Detect:** `audit_logs` rows `salary.read.denied` / `payslip.read.denied` with actor email and request id (`select … where action like '%denied'`).
* **Root cause/fix:** none needed — control held (403/404). Had access leaked: revoke the actor's tokens (terminate/disable user), review `salary.read` rows, rotate secrets if needed.
* **Regression:** drill asserts 403, audit attribution and that no amounts appear in responses or audit metadata.

## 5. Failed scheduled job
* **Reproduce:** mock provider fails 3× (`simulate_failures=3`) → BullMQ attempts exhausted.
* **Detect:** `GET /admin/job-failures` (UI: Admin → Failed background jobs) or `select * from job_failures where resolved_at is null`; outbox row `status='failed'`.
* **Fix:** `POST /admin/job-failures/{id}/retry` (administrator) records a **durable retry intent** and enqueues; the failure is marked resolved **only when the replayed job completes** (worker `completed` event). If Redis is down the call returns 503 but the intent persists and the scheduled sweep enqueues it. A second request while a retry is pending ⇒ 409. A replay that fails again re-opens the original failure.
* **Prevention:** retries with backoff, failure persistence, audit of recovery, monitoring query above.

## Operational checklists
* Restore from backup: `bash scripts/restore-verify.sh backups/<file>` (restores into a scratch DB and checks counts) — production restore = same command with `-d` target changed by the operator.
* Stuck `processing` payroll run (process died mid-run): **do not edit rows by hand** — the atomic transaction leaves no partial data and the run carries a lease (`PAYROLL_LEASE_SECONDS`, default 300 s) and a rotating `claim_token` fence. After the lease expires, call `POST /payroll/runs` again; the new claim supersedes the dead one (a late zombie write is rejected by the fence). A failed (engine outage) retry reuses the persisted input snapshot; void discards it.
* Outbox rows claimed by a dead worker are re-claimed after 60 s; completion/failure writes are fenced by `claim_token`.
