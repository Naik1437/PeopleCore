# Assessment Matrix (status after Message 2)

Source of truth: `project 7.docx` (read in full). Requirement-level tracking: `PeopleCore_Requirement_Traceability_Matrix.csv` (430 rows; statuses PENDING / IMPLEMENTED / VERIFIED / BLOCKED, with evidence paths in each row; regenerate with `python scripts/update-matrix.py` after changing evidence). **No scores or completion percentages are claimed** — evaluators assign scores.

Row counts (all 430): **VERIFIED 254 · IMPLEMENTED 108 · PENDING 36 · BLOCKED 32**. Rule: VERIFIED only where an executed automated test/log/artifact exists locally; nothing is VERIFIED by CI because CI has never run.

| # | Assessment | What exists (verified locally unless noted) | Evidence | Not done / blocked |
|---|---|---|---|---|
| 01 | HRMS frontend | 11 API-backed role screens (self-service, HR admin, approvals, attendance, leave, payroll summary, payslip, performance, documents, analytics, admin); loading/empty/error states; zod validation; responsive | 17 Playwright (HTTP + HTTPS), 24 RTL, 11 screenshots | recording, live URL; learner explanation |
| 02 | Backend APIs | 60 versioned REST operations: lifecycle, departments, shifts, attendance, leave, payroll runs, payslips, performance, documents, audit | 185 API tests; OpenAPI; Postman/Newman | role-change endpoint |
| 03 | DB model | 26 tables, 3 tracked migrations, exclusion/partial-unique/check constraints, indexes, synthetic seed (40 employees) | migrations applied; ER diagram; integration tests | – |
| 04 | HR data security | RBAC + resource-level rules; salary fields in a separate table, HR/manager denied; private documents; audit incl. denials; least privilege | `rbac.int.test.ts`, `people.int.test.ts`, Incident 4, `docs/SECURITY.md` | MFA, CSP |
| 05 | Python payroll engine | Decimal engine, 4 rounding modes, configurable, deterministic hash, batch API, service token | 22 pytest, benchmark (10k payslips ≈0.4 s), `docs/PAYROLL_ENGINE.md` | tax slabs (by design) |
| 06 | FastAPI analytics | headcount, attendance, leave utilization, hiring, attrition, summary; read-only DB; proxied + role-gated; UI page | 20 pytest, live Playwright, screenshot, `docs/ANALYTICS.md` | – |
| 07 | Attendance & leave engine | shift-aware check-in/out, overnight, IANA zones (+DST test), holidays, overlap exclusion constraint, 2-step approval chain, corrections, transactional balances | dates/leave/attendance tests incl. concurrency | half-days, cross-year leave |
| 08 | Integrations | outbox email/calendar (**mock**), private documents, mock bank CSV (**mock**), HMAC webhook, retries, idempotency, failure persistence + recovery, schedulers in persistent worker | `jobs.int.test.ts`, worker processed 35 jobs live, `docs/INTEGRATIONS.md` | real providers (not permitted) |
| 09 | Docker stack | 8 services + proxy profile, limited RAM, dev + prod override, health checks, one-shot migrate | stack healthy; HTTPS e2e | staging env |
| 10 | Git/payroll governance | CODEOWNERS (payroll, migrations, CI), PR template, CONTRIBUTING, CHANGELOG | files in repo | **BLOCKED**: push, branch protection, real peer review |
| 11 | CI/CD | `ci.yml`: lint/typecheck/tests (+engine), migration twice + drizzle-kit check, pytest matrix, audit/pip-audit/gitleaks, docker build + stack smoke, approval-gated deploy job | YAML valid | **BLOCKED**: never run; no approvers; deploy is a placeholder |
| 12 | Payroll & HR testing | rounding, leap-year (Feb 2028), overnight, overlap, duplicate/concurrent payroll, salary visibility, corrections | tests named in `docs/TESTING.md` | – |
| 13 | API documentation | OpenAPI (generated from route registry, `/docs`), Postman collection, error cases per operation | `docs/openapi.json`, Newman 60/0 failed | Postman asserts only "no 5xx" |
| 14 | Secure deployment | prod override (only proxy published, DB private), HSTS, encrypted backup + scratch-restore verification, retention, metrics | local HTTPS e2e, backup/restore run | **BLOCKED**: public deployment, public TLS, hosted monitoring |
| 15 | Incident simulation | 5 drills (incorrect pay, duplicate payroll, attendance discrepancy, unauthorized salary access, failed job) with root cause, fix, regression test; void-and-rerun path | `incidents.int.test.ts`, `INCIDENT_RUNBOOK.md` | – |

Capstone (idempotent payroll per period): VERIFIED locally — `docs/PAYROLL_ENGINE.md`.

## External blockers (unchanged, explicit)
1. GitHub push/settings (branch protection, reviewers, `production` environment) — needs your authorization.
2. Public hosting — Vercel Hobby eligibility for an employer assessment unconfirmed; no free always-on host for the persistent worker verified; no card-based options.
3. Evaluator approval is needed if any required technology/hosting is substituted (doc §13).
