# Vercel deployment preparation (nothing is deployed; stopped before provisioning)

Checked 2026-11-30. Vercel CLI works via `npx vercel` (authenticated as the personal account; five unrelated projects exist — `edusphere`, `clientsphere`, `marketsphere`, `marketsphere-api`, `marketsphere-python-engine` — and are **not touched**: use new names `peoplecore-*` and never run `vercel link` in an existing project folder).

## Compatibility
| Component | Vercel fit | Prepared |
|---|---|---|
| Next.js web | native | `apps/web/vercel.json` (root dir `apps/web`, installs from monorepo root) |
| Express API | function (request/response) | `apps/api/api/index.ts` + `apps/api/vercel.json` (rewrite all → `/api`); set `PG_POOL_MAX=3` |
| FastAPI payroll / analytics | Vercel Python (zero-config `app/main.py`, `requirements.txt`) | `services/*/vercel.json`; two separate projects |
| BullMQ **worker** | **not possible** (no long-lived process) | – |
| PostgreSQL | external: Neon Free (1 GB, scale-to-zero) | `npm run db:migrate && npm run db:roles` against Neon owner URL |
| Redis | external: Upstash Free (500K cmds/month; BullMQ *Queue.add* from the API is cheap, a polling worker is not) | `rediss://` supported |
| Email sandbox | hosted free SMTP sandbox (Ethereal or Mailtrap free) via `SMTP_HOST/PORT/USER/PASS/SECURE`; Mailpit itself needs a host | adapter supports auth; dedupe-by-API only works with Mailpit |

## Blockers (mandatory services that cannot be hosted genuinely at ₹0 today) — STOP
1. **Persistent worker:** no verified ₹0 always-on host. Koyeb and Oracle require a card; Render free sleeps and has no workers; Northflank/Hostless free tiers look possible but are **unverified third-party claims** — confirm on their official pricing pages and that no card is needed. Serverless cron is not equivalent (Hobby cron: once/day).
2. **Vercel Hobby eligibility:** Hobby is personal/non-commercial; no official ruling covers an employer assessment → owner/evaluator must confirm.
3. **Governance:** branch protection/approvals are plan-blocked (403); the deploy job stays a placeholder until a protected `production` environment is possible. Nothing here changes repo visibility or protection.
4. Account actions (Neon/Upstash sign-up, Marketplace terms, SMTP sandbox credentials) require the owner in a browser; secrets are entered with `vercel env add` (prompted, never from files).

## Commands (run only after the blockers above are cleared)
```bash
# 0. never upload secrets: .vercelignore excludes .env*, backups/, evidence/, *.docx
# 1. database (owner URL typed into the shell, not stored)
DATABASE_URL='<neon owner url>' APP_DB_PASSWORD='<16+ chars>' ANALYTICS_DB_PASSWORD='<16+ chars>' npm run db:migrate && npm run db:roles
# 2. Python services (new projects)
cd services/payroll   && npx vercel link --yes --project peoplecore-payroll   && npx vercel env add INTERNAL_SERVICE_TOKEN production && npx vercel env add APP_ENV production && npx vercel deploy --prod
cd ../analytics       && npx vercel link --yes --project peoplecore-analytics && npx vercel env add DATABASE_URL production   # peoplecore_analytics role URL
                         npx vercel env add INTERNAL_SERVICE_TOKEN production && npx vercel env add APP_ENV production && npx vercel deploy --prod
# 3. API
cd ../../apps/api     && npx vercel link --yes --project peoplecore-api
for v in DATABASE_URL REDIS_URL JWT_ACCESS_SECRET INTERNAL_SERVICE_TOKEN WEBHOOK_SECRET CORS_ORIGINS PAYROLL_SERVICE_URL ANALYTICS_SERVICE_URL PG_POOL_MAX NODE_ENV; do npx vercel env add $v production; done   # DATABASE_URL = peoplecore_app role
npx vercel deploy --prod
# 4. Web (NEXT_PUBLIC_API_URL must be set before the build)
cd ../web             && npx vercel link --yes --project peoplecore-web && npx vercel env add NEXT_PUBLIC_API_URL production && npx vercel deploy --prod
```
Set the API's `CORS_ORIGINS` to the web URL. Worker: host the existing `apps/api/Dockerfile` (`node dist/worker.js`) on a verified ₹0 always-on host with `DATABASE_URL`, `REDIS_URL`, SMTP vars — until one exists, deployed behaviour has **no background processing** and must not be described as equivalent.
