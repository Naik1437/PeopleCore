# Architecture

## Runtime versions (verified in this environment)
| Item | Version | Notes |
|------|---------|-------|
| Node.js | **22 LTS** pinned (`.nvmrc`, Docker `node:22-alpine`, CI) | Laptop has Node 26.13.1; everything also runs there (tests/builds executed on 26), global install untouched. `engines: >=22 <27`. |
| Next.js / React | 16.4 / 19 | App Router, TS, Tailwind 4 |
| Express | 5.3 | Async errors handled natively |
| ORM | Drizzle 0.45 + drizzle-kit | see below |
| Vitest | 5.1 | |
| Python | 3.11 (Docker `python:3.11-slim`) | FastAPI 0.115, Pydantic 2.10 |
| PostgreSQL / Redis | 16 / 7 | alpine images |

## Diagram (service/data flow)
```
Browser ──HTTPS──▶ Caddy ─┬─▶ Next.js web (3070)
                          └─▶ Express API (4070) ──▶ PostgreSQL (system of record)
                                   │  ├──▶ Redis ◀── BullMQ worker (same image)
                                   │  ├──▶ FastAPI payroll engine (8071)    [stateless calc]
                                   │  └──▶ FastAPI analytics (8070)         [read-only reports]
```
Local ports (isolated from other projects on this machine): web 3070, api 4070, analytics 8070, payroll 8071, postgres 5470, redis 6370 (DB/Redis bound to 127.0.0.1), proxy 8470/8471 (profile `proxy`). Compose project name `peoplecore`, own volumes.

## Data ownership (system of record: PostgreSQL, written only by the Express API)
| Entity group | Tables | Owner (writes) | Other services |
|---|---|---|---|
| Identity | users, refresh_tokens | API | – |
| Organization | departments, employees, onboarding_tasks | API | analytics: read-only |
| Time | shifts, shift_assignments, holidays, attendance_records, attendance_corrections | API | analytics: read-only |
| Leave | leave_types, leave_balances, leave_requests | API | analytics: read-only |
| Pay | employee_salaries, salary_components, payroll_periods, payroll_runs, payslips, payments, bank_exports | API | **payroll engine: no DB access** (receives inputs, returns numbers); analytics: no access to pay tables |
| People | performance_reviews, documents | API | – |
| Integration/ops | outbox, webhook_events, job_failures, audit_logs | API + worker | – |
Authoritative business data is never duplicated across services.

## ER diagram
```mermaid
erDiagram
  departments ||--o{ employees : has
  employees ||--o{ employees : "manager_id (reports to)"
  employees ||--o| users : "login account"
  users ||--o{ refresh_tokens : owns
  employees ||--o| employee_salaries : "restricted"
  employees ||--o{ salary_components : has
  employees ||--o{ shift_assignments : works
  shifts ||--o{ shift_assignments : assigned
  employees ||--o{ attendance_records : "UNIQUE(emp,work_date)"
  employees ||--o{ attendance_corrections : requests
  employees ||--o{ leave_balances : "UNIQUE(emp,type,year)"
  leave_types ||--o{ leave_balances : defines
  employees ||--o{ leave_requests : "EXCLUDE overlap"
  payroll_periods ||--|| payroll_runs : "UNIQUE(period)"
  payroll_runs ||--o{ payslips : "UNIQUE(run,emp) UNIQUE(period,emp)"
  employees ||--o{ payslips : receives
  payslips ||--|| payments : "UNIQUE(payslip) MOCK"
  payroll_runs ||--o| bank_exports : "UNIQUE(run) MOCK"
  employees ||--o{ performance_reviews : "UNIQUE(emp,period)"
  employees ||--o{ documents : "private bytea"
  employees ||--o{ onboarding_tasks : checklist
```
Key constraints: `leave_no_overlap` (gist exclusion on employee + daterange for live statuses), `attendance_one_open` (partial unique), `correction_one_pending`, `used <= entitled`, `net >= 0`, rating 1–5, document size ≤ 1 MiB, all money `NUMERIC`.

## Service / data flow (payroll run, one important journey)
```
Browser(payroll user) → Caddy(HTTPS) → Next.js page → fetch /api/v1/payroll/runs (Bearer JWT)
  → Express: authenticate → requireRole(payroll|admin) → zod
  → PG tx1: claim period (UNIQUE) → read salaries/components/overtime/unpaid-leave
  → FastAPI payroll: Decimal calc (batch, service token, timeout, safe retry)
  → PG tx2 (FOR UPDATE on run): payslips + payments + totals + audit, COMMIT
  → enqueue payroll.export → Redis/BullMQ → worker: bank_exports (mock) + payments=exported
  ← 201 {run} → TanStack Query cache → UI summary
```

## Decisions & trade-offs
- **Drizzle over Prisma/TypeORM:** SQL-first, tiny runtime (fits 256 MB containers and Vercel serverless), schema-in-TS gives typed queries, generated SQL migrations are reviewable (governance requirement). Trade-off: fewer conveniences than Prisma.
- **Auth:** short-lived HS256 access JWT (15 min) + opaque 48-byte refresh token stored as SHA-256 hash; rotation on every refresh, atomic claim (`UPDATE … WHERE revoked_at IS NULL`) so concurrent replays lose, reuse revokes the entire token family; logout revokes family. Login rate-limited, constant-time-ish unknown-user path. RBAC via `requireRole`; resource-level via `canAccessEmployee` (self / direct manager / HR+admin; payroll role intentionally denied generic employee-record access).
- **Errors:** `{error:{code,message,details?,requestId}}`; no stack traces; zod errors mapped to 400.
- **Jobs:** BullMQ (3 attempts, exponential backoff); handlers must be idempotent; permanently failed jobs persisted to `job_failures` for controlled recovery. Worker `drainDelay` raised to limit Redis commands (matters on Upstash's 500K/month free quota).
- **Observability:** pino JSON logs with redaction, `x-request-id` propagated, `/health` (liveness), `/ready` (Postgres+Redis), `/metrics` (Prometheus text), graceful SIGTERM shutdown.
- **Payroll in Python, orchestration in Node:** API calls the engine with timeouts; payroll runs keyed by a UNIQUE(period) claim for idempotency (see docs/PAYROLL_ENGINE.md).

## Hosting plan (see DEPLOYMENT_CHECKLIST.md — BLOCKED items are listed there, not assumed solved)
Candidates: Vercel Hobby (web/API; eligibility for an employer assessment **unconfirmed**), Neon (Postgres), Upstash (Redis), Render free (FastAPI). The **persistent BullMQ worker is preserved as a Docker service**; no free managed always-on host has been verified, so public deployment of the worker is BLOCKED rather than replaced by an on-demand endpoint.
