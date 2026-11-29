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

## Data ownership
| Entity | Owner | Others |
|--------|-------|--------|
| users, refresh_tokens, employees, departments, audit_logs, job_failures (+ all later business tables) | Express API (writes) | Analytics: read-only via API/DB read role; Payroll: no DB access — receives inputs, returns computed results; API persists |
No authoritative data is duplicated across services.

## Decisions & trade-offs
- **Drizzle over Prisma/TypeORM:** SQL-first, tiny runtime (fits 256 MB containers and Vercel serverless), schema-in-TS gives typed queries, generated SQL migrations are reviewable (governance requirement). Trade-off: fewer conveniences than Prisma.
- **Auth:** short-lived HS256 access JWT (15 min) + opaque 48-byte refresh token stored as SHA-256 hash; rotation on every refresh, atomic claim (`UPDATE … WHERE revoked_at IS NULL`) so concurrent replays lose, reuse revokes the entire token family; logout revokes family. Login rate-limited, constant-time-ish unknown-user path. RBAC via `requireRole`; resource-level via `canAccessEmployee` (self / direct manager / HR+admin; payroll role intentionally denied generic employee-record access).
- **Errors:** `{error:{code,message,details?,requestId}}`; no stack traces; zod errors mapped to 400.
- **Jobs:** BullMQ (3 attempts, exponential backoff); handlers must be idempotent; permanently failed jobs persisted to `job_failures` for controlled recovery. Worker `drainDelay` raised to limit Redis commands (matters on Upstash's 500K/month free quota).
- **Observability:** pino JSON logs with redaction, `x-request-id` propagated, `/health` (liveness), `/ready` (Postgres+Redis), `/metrics` (Prometheus text), graceful SIGTERM shutdown.
- **Payroll in Python, orchestration in Node:** API calls the engine with timeouts; payroll runs keyed by (period) unique constraint for idempotency (implemented in Message 2).

## Free-tier deployment target (see DEPLOYMENT_CHECKLIST.md)
Vercel Hobby (Next.js + Express as serverless function) · Neon Postgres · Upstash Redis · Render free web service (FastAPI). Persistent worker has no free managed host → job draining via on-demand/cron endpoint on Vercel plus the Docker worker locally; disclosed as a limitation.
