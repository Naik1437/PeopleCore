# Deployment

## What is verified today
* **Local production-like stack** (`docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile proxy up -d --build`, or `bash scripts/deploy.sh`): only Caddy is published (`https://localhost:8471`, HTTP 8470); Postgres, Redis, API, web, payroll, analytics and worker are on the private compose network. Verified 2026-11-30: `/health` via proxy OK, web 200, security headers present, **Postgres host port refused**, and all 17 Playwright workflows pass through `https://localhost:8471` (`evidence/e2e/playwright-https-proxy-results.json`).
* Certificate is Caddy's **internal CA** (locally trusted only). With a real domain set `SITE_ADDRESS=your.domain` and Caddy obtains Let's Encrypt certificates automatically — **not yet exercised**.
* Encrypted backup + restore verification: `scripts/backup.sh`, `scripts/restore-verify.sh` (AES-256, scratch-DB restore, row-count check, `BACKUP_KEEP` retention = 7 newest).
* `scripts/deploy.sh` refuses placeholder secrets, builds with limited concurrency, migrates (one-shot `migrate` service), waits for health and smoke-tests through the proxy.

## Environments
| | local dev | production-like (compose) | public free tier |
|---|---|---|---|
| Config | `.env` (from `.env.example`) | `.env` + `docker-compose.prod.yml` | provider secrets — **not provisioned** |
| Web → API | absolute `NEXT_PUBLIC_API_URL` (build arg) | same-origin via Caddy (empty arg, no CORS) | – |

## Public free-tier status — see `DEPLOYMENT_CHECKLIST.md` (authoritative)
Nothing has been provisioned and nothing pushed. Hosting, persistent worker, branch protection and approval-gated deployment are **BLOCKED** until verified (details and reasons in the checklist).

## Environment variables
See `.env.example` (all placeholders). Required in production: `DATABASE_URL`, `REDIS_URL`, `JWT_ACCESS_SECRET` (≥32), `INTERNAL_SERVICE_TOKEN` (≥16), `WEBHOOK_SECRET` (≥16), `CORS_ORIGINS`, `POSTGRES_*`, `BACKUP_PASSPHRASE`, optional `SITE_ADDRESS`, `LOGIN_RATE_LIMIT_PER_MIN`. The API refuses to start on an invalid environment (tested).
