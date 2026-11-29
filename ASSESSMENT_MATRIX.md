# Assessment Matrix

Source of truth: `project 7.docx` (extracted programmatically, 430 paragraphs, read in full). Detailed requirement-level tracking (430 rows, incl. 3 added in reconciliation: GLOBAL-073..075) lives in `PeopleCore_Requirement_Traceability_Matrix.csv`. Statuses: PENDING / IMPLEMENTED / VERIFIED / BLOCKED.

All 15 assessments are **mandatory**. Every assessment shares the same checklist: module boundaries, input validation + safe errors, tests (success, invalid input, authorization/boundary, failure path), documentation, and evidence (code + commits, README, tests/CI run, screenshots/recording/API collection/live URL). Acceptance: runnable from docs, backend-enforced behavior, passing tests, safe errors, explainable + modifiable in review.

| # | Assessment | Objective (condensed) | Extra obligations from doc | Depends on | Foundation state |
|---|-----------|-----------------------|----------------------------|-----------|------------------|
| 01 | HRMS frontend | Self-service, HR admin, manager approvals, attendance, leave, payroll summary, payslip, performance UIs | Accessibility, loading/empty/error states, responsive | 02, 04 | Shell + login only |
| 02 | HRMS backend APIs | Employee lifecycle, departments, roles, attendance, shifts, leave, payroll runs, payslips, performance | Pagination, filtering, versioning, request IDs | 03, 04 | Auth, health, error envelope |
| 03 | HR database model | Employees, reporting lines, salary components, attendance events, leave balances, payroll periods, deductions, payslips | Concurrency, duplicates, transactions, retry safety | — | users/employees/departments/audit/jobs/refresh tokens |
| 04 | HR data security | Role access, salary field restriction, secure documents, audit logs, least privilege | Concurrency/retry considerations | 02, 03 | RBAC + resource rule primitives |
| 05 | Python payroll engine | Decimal gross/allowances/deductions/overtime/unpaid leave, explicit rounding | Sample I/O, validation, benchmark | 03 | FastAPI skeleton |
| 06 | FastAPI workforce analytics | Headcount, attendance, leave utilization, hiring, attrition (synthetic, transparent) | Sample I/O, validation, benchmark | 03 | FastAPI skeleton |
| 07 | Attendance & leave engine | Shifts, overnight, time zones, holidays, overlap, approval chains, corrections, transactional balances | Concurrency/duplicates | 03 | — |
| 08 | HR third-party integrations | Email/calendar, secure document storage, mock bank-file export (no real instructions) | Timeouts, retries, webhook verification, idempotency; mocks labelled | 02 | Queue infra |
| 09 | Docker HRMS stack | Containerize web, API, payroll, analytics, Postgres, Redis, scheduled workers | Local/staging/prod-like config, no secrets | — | **Done locally, verified healthy** |
| 10 | Git & payroll governance | Peer review for payroll rules, protected branches, migration review, release notes | — | GitHub push | CODEOWNERS, PR template, CONTRIBUTING, CHANGELOG (branch protection needs GitHub) |
| 11 | HRMS CI/CD | Payroll tests, API tests, security scans, Docker builds, migration validation, approval-gated deploy | Reproducible config | 09 | ci.yml authored, not yet run on GitHub |
| 12 | Payroll & HR testing | Rounding, leap-year, overnight, leave overlap, duplicate payroll, salary visibility, corrections | Concurrency/duplicates | 05, 07, 04 | — |
| 13 | API documentation | Document employee/attendance/leave/payroll/payslip/performance/export APIs with validation + errors | — | 02 | OpenAPI for auth/health |
| 14 | Secure HRMS deployment | HTTPS, private DB, secret mgmt, encrypted backups, restore verification, monitoring, retention | Reproducible config | 09, 11 | Backup/restore verified locally; public deploy pending |
| 15 | HRMS incident simulation | Investigate wrong pay totals, duplicate payroll, attendance discrepancies, unauthorized salary access, failed jobs | Capstone: payroll run idempotent per period; reproduce → root cause → fix → regression test → prevention | 05, 07, 04, queue | failed-job table |

## Cross-cutting (doc §5, §7, §8, §9, §11–13)
Server-side validation; transactions + documented concurrency; consistent responses/pagination/versioning; secrets out of git; idempotent retry-safe jobs with failed-job recovery; health/metrics/graceful shutdown; tradeoff documentation; capstone idempotent payroll run; submission package (repo, live URLs, README, 3 diagrams, OpenAPI + Postman, tests + coverage, Docker, CI evidence, deployment/backup evidence, demo + limitations); live review readiness; synthetic data only; mocks identified; equivalent tech only with evaluator approval.

## Scoring (doc §10)
100/assessment = functional 30 + architecture 25 + code quality 15 + testing/errors 15 + docs/demo 15; 1,500 total; critical security/data-integrity failures are not waived by a high total.

## External blockers
- GitHub push / repo settings (branch protection, `production` environment reviewers): needs owner authorization.
- Public HTTPS deployment: needs account actions on Vercel/Neon/Upstash/Render (free, no card expected; Oracle VM requires a card → excluded).
- Evaluator approval needed if any required technology is substituted (doc §13); none substituted so far.
