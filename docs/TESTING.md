# Testing (commands and latest local results — final-verification repair run)

Prerequisites: `docker compose up -d` (stack healthy incl. the SMTP sandbox), `npm run db:migrate && npm run db:roles && npm run db:seed`. One command: `bash scripts/verify-all.sh` (raw logs in `evidence/tests/`).

| Framework | Command | Result | Scope |
|---|---|---|---|
| Vitest + Supertest (API) | `npm test -w apps/api` | **224 passed / 0 failed / 0 skipped** (15 files) | dates incl. DST gap/overlap, RBAC + 61-route contract, leave, attendance, payroll (exact totals, concurrency, outage, versioned snapshot), documents, performance, jobs/webhook/outbox, 5 incident drills, audit-remediation (F1–F14), reliability (retry intent, Redis outage, atomic webhook, claim fencing, SMTP sandbox) |
| API coverage | `npx vitest run --coverage` (apps/api) | statements 86.6 %, branches 79.7 %, functions 79.9 %, lines 89.6 % | `evidence/tests/api-coverage.txt` |
| Vitest + RTL (web) | `npm test -w apps/web` | **24 passed** | login, validation, safe errors, role navigation, forms |
| pytest (payroll / analytics) | `pytest` in each service | **22 / 20 passed** (fastapi 0.165, starlette 1.10) | rounding, validation, token, reports |
| Playwright (HTTP :3070) | `cd apps/web && npx playwright test` | **29 passed** (18 workflows incl. admin role assignment + 11 screenshots) | `evidence/e2e/playwright-results.json` |
| Playwright (HTTPS via proxy, production override) | same with `E2E_BASE_URL=https://localhost:8471` | **18 passed** | `evidence/e2e/playwright-https-proxy-results.json` — local internal-CA TLS, **not** a public deployment |
| Newman | `npx newman run postman/PeopleCore.postman_collection.json` | 90 requests, 162 assertions, 0 failures (incl. 20 positive workflow items) | strict per-operation expectations: success / forbidden(403) / placeholder-negative / 9 explicit negative tests; `evidence/tests/newman-postman.log` |
| Operational drills | `scripts/worker-restart-drill.sh`, `scripts/seed-determinism.sh`, `scripts/backup.sh` + `restore-verify.sh` | all passed | `evidence/ops/`, `evidence/restore/` |
| Secret scan (full history) | gitleaks docker image | 3 findings, all synthetic test literals from commit f69de85, removed in a69f8c6 | `evidence/security/gitleaks-history.json` (values redacted); `.gitleaksignore` |
| Dependency audit | `npm audit` / `--omit=dev`, `pip-audit` | prod: 0; dev: 4 moderate (one esbuild chain in drizzle-kit, accepted); Python: none | see KNOWN_LIMITATIONS |

GitHub Actions: run 46356993457 (success) validated `a69f8c6`; the run for the final repair commit is checked after push.
