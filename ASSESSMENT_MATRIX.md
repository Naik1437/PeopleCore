# Assessment Matrix (status after the final-verification repair round)

Source of truth: `project 7.docx` (kept local, git-ignored). Requirement-level tracking: `PeopleCore_Requirement_Traceability_Matrix.csv` (430 rows; PENDING / IMPLEMENTED / VERIFIED / BLOCKED with evidence paths per row; regenerate with `python scripts/update-matrix.py`). **No scores or completion percentages are claimed.**

Row counts (430): **VERIFIED 260 · IMPLEMENTED 120 · PENDING 36 · BLOCKED 14**. Rule-generated labels, not independent acceptance counts; PR-triggered workflow runs are not scheduled history.

| # | Assessment | What exists | Evidence | Not done / blocked |
|---|---|---|---|---|
| 01 | Frontend | 11 API-backed role screens + admin role-assignment card; validation, loading/empty/error states, responsive | Playwright 29 (HTTP) + 18 (HTTPS proxy), 24 RTL, screenshots | recording, live URL, human explanation |
| 02 | Backend APIs | 61 versioned operations; admin-only role management; durable retry intents | 214 API tests, typed OpenAPI, Newman 70 requests / 129 assertions / 0 failures | – |
| 03 | DB model | 26 tables, 5 tracked migrations, exclusion/partial-unique/check constraints, restricted runtime roles, sequence allocator, deterministic recoverable seed | migrations applied in CI + locally; `evidence/ops/seed-determinism.log` | – |
| 04 | Data security | HR escalation closed; salary/documents restricted; runtime non-superuser roles; immediate token revocation (logout/disable/role change) | rbac, remediation, reliability tests | MFA, CSP (not mandated) |
| 05 | Payroll engine | Decimal, rounding modes, deterministic hash, batch API, service token | 22 pytest, benchmark | – |
| 06 | Analytics | headcount/attendance/leave/hiring/attrition/summary on a read-only DB role | 20 pytest, live UI test | – |
| 07 | Attendance & leave | shift-aware, overnight, IANA zones, **DST policy tested**, holidays, overlap constraint, approval chain, corrections, honest auto-close | dates/leave/attendance/reliability tests | half-days |
| 08 | Integrations | outbox + claim fencing + atomic webhook + retries; **real SMTP + structured all-day ICS (DTSTART/DTEND, organizer, attendee)** to a sandbox; **at-least-once** delivery; mock bank export (permitted) | `ics.int.test.ts` (ical.js import), `reliability.int.test.ts`, `evidence/ops/worker-restart-drill.log` | sandbox is not a production provider — **evaluator acceptance required** |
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

## Final completion round - what changed (evidence in `evidence/ops/`, tests in `apps/api/test/`)
| Area | Change | Evidence |
|---|---|---|
| Calendar | structured all-day ICS with organizer/attendee, validated by a real parser | `ics.int.test.ts` (6 tests) |
| Deploy pinning | tested SHA checked out, ancestor-of-main check, revision verified via `/health` (not yet executed) | `deploy-production.yml` |
| Backup recovery | fails on payroll invariant/duplicates; restricted roles recreated and permissions proven | `scripts/ops/*.sql`, `neon-backup.yml` |
| Monitoring | worker heartbeat + queue health endpoint; alert/recovery self-test | `/health/worker`, `prod-monitor.yml` |
| Job reliability | completed retries with lost resolution are reconciled from authoritative state | `reliability.int.test.ts` |
| API docs | typed success response for every operation; Postman 90 requests / 162 assertions incl. 20 positive workflow items | `rules.test.ts`, `evidence/tests/newman-postman.log` |
| Crash test | real `kill -9` mid-payroll, lease expiry, fenced recovery, no duplicates | `crash.int.test.ts` |
| Cold start | Playwright warm-up + 45 s sign-in budget (assertions unchanged) | `apps/web/e2e/global-setup.ts` |
| Staging | isolated compose project, verified then torn down | `evidence/ops/staging-verify.log` |
| Docs | KNOWN_LIMITATIONS, DEPLOYMENT_CHECKLIST, OPERATIONS, INTEGRATIONS reconciled | - |

Still open: independent review of PR #1 (also unlocks schedules and the deploy workflow), first approved deploy, evaluator acceptances (sandbox email/calendar, hosting, private-DB interpretation), Hobby eligibility, human demo.
