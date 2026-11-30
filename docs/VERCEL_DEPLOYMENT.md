# Vercel Services + Daemon deployment (prepared; NOT deployed)

Corrects the earlier "no worker host" conclusion: Vercel Daemons (public beta, 2026-10-15) run persistent workers such as BullMQ from a Dockerfile. Hobby includes **5 h Active CPU and 420 GB-hrs provisioned memory per month** for daemons (pricing page); no HTTP, no persistent disk; hard caps on Hobby (no overage purchases). An idle BullMQ worker should fit, but this is unproven until deployed.

## Prepared in this branch (`deploy/vercel-services`)
- `vercel.json`: services `web` (Next.js), `api` (Express, `apps/api/api/index.ts`), `payroll` and `analytics` (FastAPI, `app.main:app`), service bindings for `PAYROLL_SERVICE_URL`/`ANALYTICS_SERVICE_URL`, same-origin rewrites (`/api/v1`, `/health`, `/ready`, `/docs` → api; rest → web), and daemon `worker` (`apps/api/Dockerfile`, `node dist/worker.js`, 1 instance in iad1). Modelled on the ClientSphere/MarketSphere service configs.
- Analytics prefers `ANALYTICS_DATABASE_URL` (least-privilege role) over `DATABASE_URL`; sweep interval configurable (`SWEEP_EVERY_MS`, use 300000 on Upstash free).
- Free SMTP sandbox: Ethereal (`nodemailer.createTestAccount()`; no signup) via `SMTP_HOST/PORT/USER/PASS`; adapter supports auth.
- Empty Vercel project `peoplecore` created and linked locally (nothing deployed; `.vercel/` and `.env.local` are git-ignored and never uploaded).

## Provisioning status
| Resource | Result |
|---|---|
| Neon (Marketplace) | **BLOCKED**: the team has not accepted Neon's marketplace legal terms. `vercel integration accept-terms neon` (or the browser link) is a legal acceptance that only the account owner should give |
| Redis (Upstash Marketplace) | **BLOCKED**: Vercel reports *no free plan available for this team — the free tier is already in use* (the `marketsphere-redis` resource). Only a paid plan is offered, which is out of scope. Existing resources (`marketsphere-redis`, `clientsphere-redis`) were not touched or reused |
| Free SMTP sandbox | feasible (Ethereal), not yet provisioned |
| Hobby eligibility | personal/non-commercial wording unresolved for an employer assessment (no explicit clause found on the pricing page) |
| GitHub | repo has branch protection: changes go through a PR; nothing is pushed to `main`; the PR needs the required approval/checks |

## Owner decisions needed
1. Accept Neon terms (`npx vercel integration accept-terms neon`) — or choose another free Postgres.
2. Redis at ₹0: either approve a key-prefixed share of the existing free Upstash DB (affects another project's quota), or create a standalone free Redis (Upstash console or Redis Cloud free) and give its `rediss://` URL.
3. Confirm Hobby use is acceptable.

## Commands once unblocked
```bash
npx vercel integration add neon --name peoplecore-db          # then: npx vercel env pull (never commit it)
DATABASE_URL='<owner url>' APP_DB_PASSWORD=... ANALYTICS_DB_PASSWORD=... npm run db:migrate && npm run db:roles
for v in REDIS_URL JWT_ACCESS_SECRET INTERNAL_SERVICE_TOKEN WEBHOOK_SECRET APP_ENV SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASS SWEEP_EVERY_MS PG_POOL_MAX NEXT_PUBLIC_API_URL; do npx vercel env add $v production; done
# DATABASE_URL = peoplecore_app role URL; ANALYTICS_DATABASE_URL = peoplecore_analytics role URL
npx vercel deploy --prod      # then verify /health, login, payroll run, outbox sent via the daemon
```
