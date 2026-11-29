# Deployment Checklist & Free-Tier Feasibility

Researched 2026-11-30 from vendor docs/search results; figures change, so re-verify before provisioning. **Nothing has been provisioned, pushed or paid for.** Status words: DONE-LOCAL (verified on this laptop only), BLOCKED (cannot proceed without something outside my control), PENDING.

| Component | Candidate | Verified facts | Status |
|---|---|---|---|
| Next.js web / Express API | Vercel Hobby | Free; functions ≤300 s; 250 MB bundle; crons once/day. **Hobby is restricted to personal, non-commercial use** (Vercel docs + ToS); search found no official ruling on employer/assessment use — community threads are unanswered questions | **BLOCKED — eligibility unconfirmed** (owner must confirm the employer assessment counts as personal/non-commercial, or accept another host) |
| Persistent worker (BullMQ) | none free & managed | Vercel can't run long-lived processes; Render free has no background workers (a free *web* service sleeps after 15 min idle, so it is not persistent); Oracle Always Free VM needs a credit/debit card | **BLOCKED — no genuinely free always-on host verified.** The Docker worker (persistent) runs locally; I will **not** substitute an on-demand endpoint and call it equivalent |
| PostgreSQL | Neon Free | 1 GB/project, 100 CU-h/month, scale-to-zero, no overage billing | PENDING (needs account action) |
| Redis | Upstash Free | 256 MB, 500K commands/month; BullMQ polling is command-heavy | PENDING / risk |
| FastAPI ×2 | Render free web | free, no card, 750 shared hours, cold starts | PENDING (needs account action) |
| Public HTTPS + DNS | provider-issued TLS or Let's Encrypt via Caddy | local internal-CA HTTPS verified; public cert not exercised | **BLOCKED** (no public host) |
| GitHub repo, branch protection, required reviews, `production` environment approvers | GitHub | `gh` is authenticated, but pushing/creating settings is an outward-facing action needing your authorization; free private-repo branch-protection availability must be re-checked for the chosen visibility | **BLOCKED — awaiting authorization** |
| Approval-controlled deployment | GitHub environment reviewers | job defined in `ci.yml` (`environment: production`); deploy step is a placeholder | **BLOCKED** until environment reviewers exist and a target host exists |

## DONE-LOCAL (verified)
- [x] Compose stack healthy with limited build concurrency; resource caps per container
- [x] Production-like override: only the proxy published; Postgres unreachable from host; HSTS/nosniff headers; same-origin web build
- [x] Full Playwright suite (17) through `https://localhost:8471`
- [x] Encrypted backup + restore verification + retention (`scripts/backup.sh`, `scripts/restore-verify.sh`)
- [x] `scripts/deploy.sh` (refuses placeholder secrets; builds, migrates, health-checks, smoke-tests via proxy)
- [x] `/health`, `/ready`, `/metrics` (Prometheus text), structured logs with request IDs

## To unblock (owner decisions)
1. Authorize creating a GitHub repo and pushing (the DOCX is git-ignored and will not be published).
2. Decide the host: confirm Vercel Hobby eligibility, or approve a different free host (any option needing a card is out of scope).
3. For the persistent worker, either accept a documented limitation (worker only in Docker) or approve an alternative the evaluator accepts (doc §13 requires evaluator approval for substitutions).
