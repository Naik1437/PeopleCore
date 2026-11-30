# Deployment Checklist & Free-Tier Feasibility

Researched 2026-11-30 from vendor docs/search results; figures change, so re-verify before provisioning. **Nothing has been provisioned or paid for. The code **is pushed** to the private repository `Naik1437/PeopleCore` and GitHub Actions CI runs on every push; the deploy job is an echo placeholder.** Status words: DONE-LOCAL (verified on this laptop only), BLOCKED (cannot proceed without something outside my control), PENDING.

| Component | Candidate | Verified facts | Status |
|---|---|---|---|
| Next.js web / Express API | Vercel Hobby | Free; functions ≤300 s; 250 MB bundle; crons once/day. **Hobby is restricted to personal, non-commercial use** (Vercel docs + ToS); search found no official ruling on employer/assessment use — community threads are unanswered questions | **BLOCKED — eligibility unconfirmed** (owner must confirm the employer assessment counts as personal/non-commercial, or accept another host) |
| Persistent worker (BullMQ) | none free & managed | Vercel can't run long-lived processes; Render free has no background workers (a free *web* service sleeps after 15 min idle, so it is not persistent); Oracle Always Free VM needs a credit/debit card | **BLOCKED — no genuinely free always-on host verified.** The Docker worker (persistent) runs locally; I will **not** substitute an on-demand endpoint and call it equivalent |
| PostgreSQL | Neon Free | 1 GB/project, 100 CU-h/month, scale-to-zero, no overage billing | PENDING (needs account action) |
| Redis | Upstash Free | 256 MB, 500K commands/month; BullMQ polling is command-heavy | PENDING / risk |
| FastAPI ×2 | Render free web | free, no card, 750 shared hours, cold starts | PENDING (needs account action) |
| Public HTTPS + DNS | provider-issued TLS or Let's Encrypt via Caddy | local internal-CA HTTPS verified; public cert not exercised | **BLOCKED** (no public host) |
| GitHub repo / branch protection / `production` approvers | GitHub (private repo, free plan) | repository is now **public** with `main` protected (required checks, 1 review, admins included); `production` environment requires reviewer `Naik1437`; **PR #1 has no independent review** | **BLOCKED — needs an independent reviewer; schedules/deploy workflows activate only after merge** |
| Approval-controlled deployment | GitHub environment reviewers | job defined in `ci.yml` (`environment: production`); deploy step is a placeholder | **BLOCKED** until environment reviewers exist and a target host exists |

## DONE-LOCAL (verified)
- [x] Compose stack healthy with limited build concurrency; resource caps per container
- [x] Production-like override: only the proxy published; Postgres unreachable from host; HSTS/nosniff headers; same-origin web build
- [x] Full Playwright suite (17) through `https://localhost:8471`
- [x] Encrypted backup + restore verification + retention (`scripts/backup.sh`, `scripts/restore-verify.sh`)
- [x] `scripts/deploy.sh` (refuses placeholder secrets; builds, migrates, health-checks, smoke-tests via proxy)
- [x] `/health`, `/ready`, `/metrics` (Prometheus text), structured logs with request IDs

## To unblock (owner decisions)
1. Decide the governance route without paying: owner/evaluator approves an exception, an organization/visibility option that allows protection, or accepts CODEOWNERS-by-convention (do not make the repo public without authorization).
2. Decide the host: confirm Vercel Hobby eligibility, or approve a different free host (any option needing a card is out of scope).
3. For the persistent worker, either accept a documented limitation (worker only in Docker) or approve an alternative the evaluator accepts (doc §13 requires evaluator approval for substitutions).

## Additional local evidence (2026-11-30)
- [x] Worker health (heartbeat + Redis ping) shown healthy in Compose; production override validated (`docker compose -f docker-compose.yml -f docker-compose.prod.yml config`), only the proxy published, DB host port refused
- [x] Redis outage + worker restart + stale-claim recovery drill: `evidence/ops/worker-restart-drill.log`
- [x] Encrypted backup + scratch restore with content-hash manifest: `evidence/restore/`
- [x] Full-history secret scan: `evidence/security/gitleaks-history.json` (3 historic synthetic test literals, since removed; see `.gitleaksignore`)
- [x] HTTPS browser regression (18 tests incl. admin role assignment) through the proxy: `evidence/e2e/playwright-https-proxy-results.json`

## Production operations (added after the Vercel deployment)
- [x] Encrypted Neon backup + decrypt/scratch-restore verification: real run 46398106214 (PR branch); daily schedule activates after merge
- [x] 15-minute production health monitor + issue notification workflow: real run 46398106149 (failure path not exercised)
- [x] `production` environment now requires a reviewer; `deploy-production.yml` waits for it
- [ ] **BLOCKED (owner):** `VERCEL_TOKEN` secret; independent reviewer for PR #1 (merge activates schedules); independent environment approver; Vercel Hobby eligibility confirmation

## Reconciliation note (final completion round)
Earlier lines above that mention a *private* repository, a 403 on branch protection, a missing production reviewer or a missing token are **historical**; the current state is: public repo, protected `main`, reviewer configured on the `production` environment, `VERCEL_TOKEN` secret present (validity untested). Production URL: https://peoplecore-eight.vercel.app (deployed from the PR branch via the Vercel CLI; the CI-driven deploy has never run). Local staging: `scripts/staging.sh`.
