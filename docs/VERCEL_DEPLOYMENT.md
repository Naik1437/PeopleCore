# Vercel deployment (Services + Daemon) — DEPLOYED and verified 2026-11-30

**Public URL:** https://peoplecore-eight.vercel.app (Vercel project `peoplecore`, Hobby team; no existing project touched). Branch `deploy/vercel-services` (PR #1, awaiting the required review — merging is not bypassed). The deployment was made with the Vercel CLI from this branch's working tree.

## Architecture on Vercel (`vercel.json`)
| Service | Config |
|---|---|
| web | Next.js, `NEXT_PUBLIC_API_URL=same-origin` (relative `/api/v1`) |
| api | Express, root `deploy/api` (CommonJS entry `api/index.js` requiring `bundle.cjs`, an esbuild bundle of `apps/api/src/vercel.ts` produced by `npm run build:vercel`; the ESM source cannot be loaded directly because Vercel ships the files without `package.json`) |
| payroll, analytics | FastAPI (`app.main:app`), bound to the API via `PAYROLL_SERVICE_URL` / `ANALYTICS_SERVICE_URL` |
| worker | **Vercel Daemon** (`apps/api/Dockerfile`, `node dist/worker.js`, 1 instance iad1) — logs show `worker ready`; it delivered the outbox and generated the bank export |
| Postgres | Neon (Marketplace, free) — migrations, restricted roles (`peoplecore_app`, `peoplecore_analytics`) and the synthetic seed were applied with the owner URL from the laptop; the API uses `APP_DATABASE_URL` (non-superuser), analytics uses `ANALYTICS_DATABASE_URL` |
| Redis | existing **shared** Upstash free DB (approved by the owner); checked: `noeviction`, 64 MB, only MarketSphere's `bull:marketsphere-*` keys present. PeopleCore is isolated with `BULLMQ_PREFIX=peoplecore` and its own queue name |
| Email | free **Ethereal** SMTP sandbox (`nodemailer.createTestAccount()`, no signup, synthetic recipients only, never delivers to real mailboxes) |

Secrets live only in Vercel env (production) and the git-ignored `.env.vercel.local` (seed password for the demo accounts is in that file). No `.env`, backups, evidence or DOCX are uploaded (`.vercelignore`).

## Verified against the public URL (`evidence/deploy/vercel-verification.txt`)
HTTPS (HSTS) 200; `/health` 200; `/ready` postgres+redis ok; five role logins; employee list 403; HR salary read 403; analytics via FastAPI (HR) 200 with live numbers; payroll run 2025-01 → 5 payslips, gross 371,600.00, net 365,600.00 (via the payroll service), replay 200 `replayed=true`; employee payslip 65,600.00; leave request → approval → outbox rows (2 emails + 1 calendar) **sent by the daemon** (attempts=1) through the SMTP sandbox; daemon-generated mock bank export (5 rows, MOCK-labelled); browser Playwright navigation for all five roles + wrong-password path pass (one cold-start failure, rerun passed).

## Limits and caveats (honest)
- **Hobby eligibility:** Hobby is personal/non-commercial; no explicit ruling for an employer assessment was found. Deployment succeeded on the Hobby plan; confirm acceptability.
- **Daemon quota (Hobby):** 5 h Active CPU and 420 GB-h memory per month, hard caps; real consumption over a full month is **unverified**. The worker is tuned for the free Redis (`SWEEP_EVERY_MS=900000`, `BULLMQ_STALLED_MS=120000`). Upstash free is 500K commands/month **shared with MarketSphere**; heavy use could exhaust it for both projects.
- Cold starts (Lambda + Neon scale-to-zero) can exceed 10 s on the first request.
- The Ethereal sandbox has no dedupe API (idempotency relies on the outbox claim/Message-ID only), and messages are viewable only via Ethereal's preview URLs.
- Neon free: 1 GB, 100 CU-h/month; Vercel function logs are the only monitoring; no alerting, no scheduled backups of the Neon database.
- GitHub: branch protection and approvals are preserved; PR #1 has not been merged. Deployed code equals this branch, not `main`.
- Local Docker, tests and the 40 local demo employees are unchanged.

## Operations
Backups, monitoring and the approval-gated deploy workflow are described in `docs/OPERATIONS.md` (scheduled triggers activate only after PR #1 is merged by an independent reviewer; `VERCEL_TOKEN` is still needed for CI deploys).

## Redeploy
`npx vercel deploy --prod --yes` from the repo root (project linked via `.vercel/`, git-ignored).
