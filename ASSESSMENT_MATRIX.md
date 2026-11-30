# Assessment Matrix (status after the final-verification repair round)

Source of truth: `project 7.docx` (kept local, git-ignored). Requirement-level tracking: `PeopleCore_Requirement_Traceability_Matrix.csv` (430 rows; PENDING / IMPLEMENTED / VERIFIED / BLOCKED with evidence paths per row; regenerate with `python scripts/update-matrix.py`). **No scores or completion percentages are claimed.**

Row counts (430): **VERIFIED 259 · IMPLEMENTED 119 · PENDING 36 · BLOCKED 16**. These are rule-based labels tied to named tests/logs/artifacts, not independent acceptance counts. VERIFIED rows cite local runs or the green GitHub Actions run 46356993457; rows that need human review, deployment or governance enforcement stay PENDING/BLOCKED.

| # | Assessment | What exists | Evidence | Not done / blocked |
|---|---|---|---|---|
| 01 | Frontend | 11 API-backed role screens + admin role-assignment card; validation, loading/empty/error states, responsive | Playwright 29 (HTTP) + 18 (HTTPS proxy), 24 RTL, screenshots | recording, live URL, human explanation |
| 02 | Backend APIs | 61 versioned operations; admin-only role management; durable retry intents | 214 API tests, typed OpenAPI, Newman 70 requests / 129 assertions / 0 failures | – |
| 03 | DB model | 26 tables, 5 tracked migrations, exclusion/partial-unique/check constraints, restricted runtime roles, sequence allocator, deterministic recoverable seed | migrations applied in CI + locally; `evidence/ops/seed-determinism.log` | – |
| 04 | Data security | HR escalation closed; salary/documents restricted; runtime non-superuser roles; immediate token revocation (logout/disable/role change) | rbac, remediation, reliability tests | MFA, CSP (not mandated) |
| 05 | Payroll engine | Decimal, rounding modes, deterministic hash, batch API, service token | 22 pytest, benchmark | – |
| 06 | Analytics | headcount/attendance/leave/hiring/attrition/summary on a read-only DB role | 20 pytest, live UI test | – |
| 07 | Attendance & leave | shift-aware, overnight, IANA zones, **DST policy tested**, holidays, overlap constraint, approval chain, corrections, honest auto-close | dates/leave/attendance/reliability tests | half-days |
| 08 | Integrations | outbox + claim fencing + atomic webhook + retries; **real SMTP/ICS to a local sandbox**; mock bank export (permitted) | `reliability.int.test.ts`, `evidence/ops/worker-restart-drill.log` | sandbox is not a production provider — **evaluator acceptance required** |
| 09 | Docker | 9 services incl. SMTP sandbox, healthchecks incl. worker heartbeat, prod override | stack healthy; CI smoke | staging |
| 10 | Git governance | repo pushed (private); CODEOWNERS, PR template, CONTRIBUTING, CHANGELOG | GitHub | **BLOCKED**: branch protection 403 on this plan (visibility unchanged), no real reviews |
| 11 | CI/CD | CI (lint, tests, migrations/roles, audits, gitleaks, Docker smoke) + `deploy-production.yml` gated by a `production` environment reviewer | CI runs; deploy workflow not yet run | **BLOCKED**: needs `VERCEL_TOKEN`, merge of PR #1 and a human approval to exercise |
| 12 | Payroll & HR testing | rounding, leap year, overnight, overlap, duplicate/concurrent payroll, salary visibility, corrections, DST | tests in `docs/TESTING.md` | – |
| 13 | API docs | typed OpenAPI request/response schemas, strict Postman (success / 403 / placeholder / negative) | `docs/openapi.json`, `postman/`, Newman log | – |
| 14 | Secure deployment | **production live on Vercel** (HTTPS/HSTS, Neon with restricted roles, daemon worker), daily encrypted Neon backups with automated decrypt+restore verification, 15-min health monitor with issue alerts | `evidence/deploy/`, `evidence/ops/github-ops-workflows-run.txt`, `docs/OPERATIONS.md` | schedules start only after PR #1 merge; failure alert path not exercised; no custom DNS; Hobby eligibility unconfirmed |
| 15 | Incident simulation | 5 drills + live Redis-outage/worker-restart/stale-claim drill | `incidents.int.test.ts`, runbook, `evidence/ops/` | real `kill -9` mid-payroll; human live-debug |

Capstone (idempotent payroll per period, fenced lease recovery): `docs/PAYROLL_ENGINE.md`, `AUDIT_REMEDIATION.md`.

## External blockers (explicit)
1. GitHub branch protection / approvals: plan-blocked (403); owner/evaluator decision needed; repository visibility is not changed by this project.
2. Public hosting: Vercel Hobby eligibility for an employer assessment unconfirmed; no verified ₹0 always-on worker host.
3. Evaluator approvals: SMTP-sandbox email/calendar acceptance; any hosting substitution (doc §13).
4. Human demonstration / live review.
